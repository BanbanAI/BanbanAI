import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import type {
  AgentGatewayScope,
  AgentSessionAuthMethod,
} from "@common/types/agentGateway";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentDelegationGrant, AgentSession, AgentToken } from "./entities";

export type CreateAgentSessionInput = {
  principalAccountId: string;
  agentClientId: string;
  authMethod: AgentSessionAuthMethod;
  grantId?: string;
  scopes: ReadonlyArray<AgentGatewayScope>;
  ttlMs: number;
  sourceIp?: string;
  userAgent?: string;
  now?: number;
};

@Injectable()
export class AgentSessionService {
  constructor(private readonly entityManager: EntityManager) {}

  private get repository() {
    return this.entityManager.getRepository(AgentSession);
  }

  async create(input: CreateAgentSessionInput): Promise<AgentSession> {
    const now = input.now ?? Date.now();
    const session = new AgentSession();
    session.principalAccountId = input.principalAccountId;
    session.agentClientId = input.agentClientId;
    session.authMethod = input.authMethod;
    session.grantId = input.grantId || null;
    session.scopes = [...input.scopes];
    session.status = "active";
    session.createdAt = now;
    session.updatedAt = now;
    session.expiresAt = now + input.ttlMs;
    session.sourceIp = input.sourceIp || null;
    session.userAgent = input.userAgent || null;
    await this.repository.persistAndFlush(session);
    return session;
  }

  async getSession(sessionId: string): Promise<AgentSession | null> {
    if (!sessionId) return null;
    return this.repository.findOne({ id: sessionId });
  }

  async getValidSession(sessionId: string | undefined, now = Date.now()): Promise<AgentSession> {
    if (!sessionId) {
      throw new AgentGatewayError("SESSION_REQUIRED", "访问令牌未绑定授权会话，请重新授权。");
    }
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在，请重新授权。");
    }
    if (session.status === "revoked" || session.revokedAt) {
      throw new AgentGatewayError("SESSION_REVOKED", "授权会话已撤销，请重新授权。");
    }
    if (session.expiresAt <= now) {
      throw new AgentGatewayError("SESSION_EXPIRED", "授权会话已过期，请重新授权。");
    }
    return session;
  }

  async findActiveByClient(principalAccountId: string, agentClientId: string): Promise<AgentSession | null> {
    return this.repository.findOne({
      principalAccountId,
      agentClientId,
      status: "active",
    }, { orderBy: { createdAt: "desc" } });
  }

  async attachGrant(sessionId: string, grantId: string, now = Date.now()): Promise<AgentSession> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在。");
    }
    session.grantId = grantId;
    session.updatedAt = now;
    await this.repository.flush();
    return session;
  }

  async updateExpiry(sessionId: string, expiresAt: number, now = Date.now()): Promise<AgentSession> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在。");
    }
    session.expiresAt = expiresAt;
    session.updatedAt = now;
    await this.repository.flush();
    return session;
  }

  
  async updateAuthorization(
    sessionId: string,
    input: { scopes: ReadonlyArray<AgentGatewayScope>; expiresAt: number },
    now = Date.now(),
  ): Promise<AgentSession> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在。");
    }
    session.scopes = [...input.scopes];
    session.expiresAt = input.expiresAt;
    session.updatedAt = now;
    await this.repository.flush();
    return session;
  }

  
  
  async revokeSupersededSession(
    sessionId: string,
    now = Date.now(),
  ): Promise<{ session: AgentSession; revokedTokens: number }> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在。");
    }
    if (!session.revokedAt) {
      session.status = "revoked";
      session.revokedAt = now;
      session.revokeReason = "reauthorized";
      session.updatedAt = now;
      await this.repository.flush();
    }
    const revokedTokens = await this.entityManager.getRepository(AgentToken).nativeUpdate(
      { sessionId, revokedAt: null },
      { revokedAt: now },
    );
    return { session, revokedTokens };
  }

  async list(principalAccountId: string): Promise<AgentSession[]> {
    return this.repository.find({ principalAccountId }, { orderBy: { createdAt: "desc" } });
  }

  async touch(sessionId: string, now = Date.now()): Promise<void> {
    await this.repository.nativeUpdate({ id: sessionId }, { lastSeenAt: now });
  }

  async revoke(
    sessionId: string,
    revokedByAccountId: string,
    reason: string,
    now = Date.now(),
  ): Promise<AgentSession> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在。");
    }
    if (!session.revokedAt) {
      session.status = "revoked";
      session.revokedAt = now;
      session.revokeReason = reason;
      session.updatedAt = now;
      await this.repository.flush();
    }
    if (session.grantId) {
      const grant = await this.entityManager.getRepository(AgentDelegationGrant)
        .findOne({ id: session.grantId });
      if (grant && !grant.revokedAt) {
        grant.status = "revoked";
        grant.revokedAt = now;
        grant.revokedByAccountId = revokedByAccountId;
        grant.updatedAt = now;
        await this.entityManager.getRepository(AgentDelegationGrant).flush();
      }
    }
    await this.entityManager.getRepository(AgentToken).nativeUpdate(
      { sessionId, revokedAt: null },
      { revokedAt: now },
    );
    return session;
  }

  async revokeAllForPrincipal(
    principalAccountId: string,
    revokedByAccountId: string,
    reason: string,
    now = Date.now(),
  ): Promise<number> {
    const sessions = await this.list(principalAccountId);
    for (const session of sessions) {
      if (!session.revokedAt) {
        await this.revoke(session.id, revokedByAccountId, reason, now);
      }
    }
    const grants = await this.entityManager.getRepository(AgentDelegationGrant)
      .find({ principalAccountId, revokedAt: null });
    for (const grant of grants) {
      grant.status = "revoked";
      grant.revokedAt = now;
      grant.revokedByAccountId = revokedByAccountId;
      grant.updatedAt = now;
    }
    if (grants.length) {
      await this.entityManager.getRepository(AgentDelegationGrant).flush();
    }
    await this.entityManager.getRepository(AgentToken).nativeUpdate(
      { principalAccountId, revokedAt: null },
      { revokedAt: now },
    );
    return sessions.length;
  }
}
