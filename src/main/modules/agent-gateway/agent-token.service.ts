import { createHash, randomBytes } from "crypto";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import {
  AGENT_GATEWAY_BUILDER_SCOPE_LIST,
  AGENT_GATEWAY_SCOPE_LIST,
  hasAgentGatewayScopes,
  isAgentGatewayDataScopeRequested,
  isAgentGatewayWriteScopeRequested,
  resolveEffectiveAgentApprovalMode,
} from "@common/utils/agentGateway";
import type {
  AgentGatewayRequestContext,
  AgentGatewayScope,
  AgentGatewayTokenType,
} from "@common/types/agentGateway";
import {
  AGENT_GATEWAY_ACCOUNT_LOADER,
  type AgentGatewayAccountLoader,
} from "./agent-account-loader";
import {
  AGENT_GATEWAY_ACCESS_TOKEN_PREFIX,
  AGENT_GATEWAY_ACCESS_TOKEN_TTL_MS,
  AGENT_GATEWAY_REFRESH_TOKEN_PREFIX,
  AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS,
  AGENT_GATEWAY_TOKEN_PEPPER_ENV,
} from "./agent-gateway.constants";
import { AgentClient, AgentDelegationGrant, AgentSession, AgentToken } from "./entities";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";

export type AgentGatewayVerifiedToken = AgentGatewayRequestContext & {
  account: Account;
};

const getPepper = (): string => process.env[AGENT_GATEWAY_TOKEN_PEPPER_ENV] || "banban-agent-gateway-v1";

export const hashAgentGatewaySecret = (secret: string, pepper = getPepper()): string => (
  createHash("sha256").update(`${pepper}:${secret}`).digest("hex")
);

export const getAgentGatewayTokenPrefix = (tokenType: AgentGatewayTokenType): string => (
  tokenType === "refresh" ? AGENT_GATEWAY_REFRESH_TOKEN_PREFIX : AGENT_GATEWAY_ACCESS_TOKEN_PREFIX
);

export const generateAgentGatewayRawToken = (tokenType: AgentGatewayTokenType): string => (
  `${getAgentGatewayTokenPrefix(tokenType)}${randomBytes(32).toString("base64url")}`
);

export const parseAgentGatewayTokenType = (rawToken: string): AgentGatewayTokenType | undefined => {
  if (!rawToken || typeof rawToken !== "string") {
    return undefined;
  }
  if (rawToken.startsWith(AGENT_GATEWAY_ACCESS_TOKEN_PREFIX)) {
    return "access";
  }
  if (rawToken.startsWith(AGENT_GATEWAY_REFRESH_TOKEN_PREFIX)) {
    return "refresh";
  }
  return undefined;
};

export const extractAgentGatewayToken = (authorization?: string | string[]): string | undefined => {
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  if (!header) {
    return undefined;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
};

export const normalizeAgentGatewayScopes = (scopes: ReadonlyArray<AgentGatewayScope>): AgentGatewayScope[] => (
  Array.from(new Set(scopes.filter(scope => AGENT_GATEWAY_SCOPE_LIST.includes(scope))))
);

@Injectable()
export class AgentTokenService {
  private readonly logger = new Logger(AgentTokenService.name);

  constructor(
    private readonly entityManager: EntityManager,
    @Inject(AGENT_GATEWAY_ACCOUNT_LOADER)
    private readonly accountLoader: AgentGatewayAccountLoader,
    @Optional()
    private readonly configService?: AgentGatewayConfigService,
  ) {}

  private get tokenRepository() {
    return this.entityManager.getRepository(AgentToken);
  }

  private get clientRepository() {
    return this.entityManager.getRepository(AgentClient);
  }

  async issueToken(input: {
    clientId: string;
    principalAccountId: string;
    runAsAccountId?: string;
    sessionId?: string;
    grantId?: string;
    tokenType?: AgentGatewayTokenType;
    scopes: ReadonlyArray<AgentGatewayScope>;
    ttlMs?: number;
    rotatedFromTokenId?: string;
    now?: number;
  }): Promise<{ token: string; entity: AgentToken }> {
    const now = input.now ?? Date.now();
    const client = await this.clientRepository.findOne({ id: input.clientId });
    if (!client) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "Agent 客户端不存在。");
    }
    if (client.revokedAt) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "Agent 客户端已撤销。");
    }

    const tokenType = input.tokenType || "access";
    const rawToken = generateAgentGatewayRawToken(tokenType);
    const ttlMs = input.ttlMs ?? (tokenType === "refresh"
      ? AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS
      : AGENT_GATEWAY_ACCESS_TOKEN_TTL_MS);
    const scopes = normalizeAgentGatewayScopes(input.scopes);
    if (isAgentGatewayWriteScopeRequested(scopes)) {
      if (!hasAgentGatewayScopes(scopes, ["app:data:read", "app:data:write"])) {
        throw new AgentGatewayError("WRITE_SCOPE_REQUIRED", "写入令牌必须同时包含 app:data:read 与 app:data:write。");
      }
      if (!input.grantId) {
        throw new AgentGatewayError("GRANT_REQUIRED", "写入令牌必须绑定显式授权。");
      }
    }

    const entity = new AgentToken();
    entity.clientId = input.clientId;
    entity.principalAccountId = input.principalAccountId;
    entity.runAsAccountId = input.runAsAccountId || input.principalAccountId;
    entity.sessionId = input.sessionId || null;
    entity.grantId = input.grantId || null;
    entity.tokenType = tokenType;
    entity.tokenHash = hashAgentGatewaySecret(rawToken);
    entity.tokenHint = rawToken.slice(0, getAgentGatewayTokenPrefix(tokenType).length + 6);
    entity.scopes = scopes;
    entity.expiresAt = now + ttlMs;
    entity.createdAt = now;
    if (input.rotatedFromTokenId) {
      entity.rotatedFromTokenId = input.rotatedFromTokenId;
    }

    await this.tokenRepository.persistAndFlush(entity);
    return { token: rawToken, entity };
  }

  async issueTokenPair(input: {
    clientId: string;
    principalAccountId: string;
    runAsAccountId?: string;
    sessionId?: string;
    grantId?: string;
    scopes: ReadonlyArray<AgentGatewayScope>;
    now?: number;
  }): Promise<{ accessToken: string; refreshToken: string; access: AgentToken; refresh: AgentToken }> {
    const access = await this.issueToken({
      ...input,
      tokenType: "access",
      ttlMs: AGENT_GATEWAY_ACCESS_TOKEN_TTL_MS,
    });
    const refresh = await this.issueToken({
      ...input,
      tokenType: "refresh",
      ttlMs: AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS,
    });
    return {
      accessToken: access.token,
      refreshToken: refresh.token,
      access: access.entity,
      refresh: refresh.entity,
    };
  }

  async rotateRefreshToken(input: {
    refreshToken: string;
    clientId?: string;
    scopes?: ReadonlyArray<AgentGatewayScope>;
    now?: number;
  }): Promise<{ accessToken: string; refreshToken: string; access: AgentToken; refresh: AgentToken }> {
    const now = input.now ?? Date.now();
    const verified = await this.verifyToken(input.refreshToken, {
      tokenType: "refresh",
      requiredScopes: input.scopes || [],
      now,
      touch: false,
    });
    const current = await this.tokenRepository.findOne({ id: verified.tokenId });
    if (!current) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "刷新令牌不存在。");
    }
    if (input.clientId && current.clientId !== input.clientId) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "刷新令牌与客户端不匹配。");
    }
    if (current.revokedAt) {
      throw new AgentGatewayError("AUTH_TOKEN_REVOKED", "刷新令牌已撤销。");
    }
    current.revokedAt = now;

    const access = await this.issueToken({
      clientId: current.clientId,
      principalAccountId: current.principalAccountId,
      runAsAccountId: current.runAsAccountId,
      sessionId: current.sessionId || undefined,
      grantId: current.grantId || undefined,
      tokenType: "access",
      scopes: current.scopes,
      now,
    });
    const refresh = await this.issueToken({
      clientId: current.clientId,
      principalAccountId: current.principalAccountId,
      runAsAccountId: current.runAsAccountId,
      sessionId: current.sessionId || undefined,
      grantId: current.grantId || undefined,
      tokenType: "refresh",
      scopes: current.scopes,
      rotatedFromTokenId: current.id,
      now,
    });
    await this.tokenRepository.flush();

    
    if (current.sessionId && !current.grantId) {
      const ttlMs = this.configService?.get().refreshTokenTtlMs ?? AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS;
      try {
        await this.entityManager.getRepository(AgentSession).nativeUpdate(
          { id: current.sessionId },
          { expiresAt: now + ttlMs, updatedAt: now },
        );
      } catch (error) {
        this.logger.warn(`agent gateway session renew failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return {
      accessToken: access.token,
      refreshToken: refresh.token,
      access: access.entity,
      refresh: refresh.entity,
    };
  }

  async verifyToken(
    rawToken: string | undefined,
    options: {
      tokenType?: AgentGatewayTokenType;
      requiredScopes?: ReadonlyArray<AgentGatewayScope>;
      now?: number;
      touch?: boolean;
    } = {},
  ): Promise<AgentGatewayVerifiedToken> {
    const now = options.now ?? Date.now();
    if (!rawToken || typeof rawToken !== "string") {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "缺少访问令牌。");
    }

    const tokenType = parseAgentGatewayTokenType(rawToken);
    if (!tokenType) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌格式不正确。");
    }
    if (options.tokenType && options.tokenType !== tokenType) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "令牌类型不匹配。");
    }

    const entity = await this.tokenRepository.findOne({ tokenHash: hashAgentGatewaySecret(rawToken) });
    if (!entity) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
    }
    const client = await this.clientRepository.findOne({ id: entity.clientId });
    if (!client || client.revokedAt) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "Agent 客户端已撤销。");
    }
    if (entity.revokedAt) {
      throw new AgentGatewayError("AUTH_TOKEN_REVOKED", "访问令牌已撤销。");
    }
    if (entity.expiresAt <= now) {
      throw new AgentGatewayError("AUTH_TOKEN_EXPIRED", "访问令牌已过期。");
    }

    let account: Account;
    try {
      account = await this.accountLoader.loadAccount(entity.principalAccountId);
    } catch (error) {
      this.logger.warn(`agent gateway principal load failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号不可用，请重新授权或联系管理员。");
    }
    if (account.resigned || account.disabled) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号已离职或已禁用，请联系管理员。");
    }
    const isAdmin = isSystemAdminAccount(account);
    const config = this.configService?.get();
    const writeRequested = isAgentGatewayWriteScopeRequested(entity.scopes || []);
    if (!isAdmin) {
      
      if ((entity.scopes || []).some(scope => AGENT_GATEWAY_BUILDER_SCOPE_LIST.includes(scope))
        && !(config?.employeeAccessEnabled && config.agentEmployeeBuildEnabled)) {
        throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "当前账号无权使用应用构建权限。");
      }
      if (!config?.employeeAccessEnabled) {
        throw new AgentGatewayError("EMP_ACCESS_DISABLED", "当前部署未开启成员 Agent 访问。");
      }
      if (!entity.sessionId) {
        throw new AgentGatewayError("SESSION_REQUIRED", "访问令牌未绑定授权会话，请重新授权。");
      }
    }
    if (entity.runAsAccountId && entity.runAsAccountId !== entity.principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "不允许以其他账号身份执行。");
    }
    if (!isAdmin && writeRequested && !config?.employeeWriteEnabled) {
      throw new AgentGatewayError("EMP_WRITE_DISABLED", "当前部署未开启 Agent 数据写入。");
    }

    const session = entity.sessionId
      ? await this.entityManager.getRepository(AgentSession).findOne({ id: entity.sessionId })
      : null;
    if (entity.sessionId) {
      if (!session) {
        throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在，请重新授权。");
      }
      if (session.principalAccountId !== entity.principalAccountId || session.agentClientId !== entity.clientId) {
        throw new AgentGatewayError("SESSION_REVOKED", "授权会话与当前身份不匹配，请重新授权。");
      }
      if (session.status === "revoked" || session.revokedAt) {
        throw new AgentGatewayError("SESSION_REVOKED", "授权会话已撤销，请重新授权。");
      }
      if (session.expiresAt <= now) {
        throw new AgentGatewayError("SESSION_EXPIRED", "授权会话已过期，请重新授权。");
      }
    }

    let grant: AgentDelegationGrant | null = null;
    if (entity.grantId) {
      grant = await this.entityManager.getRepository(AgentDelegationGrant).findOne({ id: entity.grantId });
      if (!grant) {
        throw new AgentGatewayError("GRANT_REQUIRED", "数据读取授权不存在，请重新授权。");
      }
      if (grant.principalAccountId !== entity.principalAccountId || grant.agentClientId !== entity.clientId) {
        throw new AgentGatewayError("GRANT_REVOKED", "数据读取授权与当前身份不匹配，请重新授权。");
      }
      if (grant.status === "revoked" || grant.revokedAt) {
        throw new AgentGatewayError("GRANT_REVOKED", "数据读取授权已撤销，请重新授权。");
      }
      if (grant.status === "expired" || grant.expiresAt <= now) {
        throw new AgentGatewayError("GRANT_EXPIRED", "数据读取授权已过期，请重新授权。");
      }
    }

    const tokenScopes = entity.scopes || [];
    if (isAgentGatewayWriteScopeRequested(tokenScopes)) {
      if (!tokenScopes.includes("app:data:read")) {
        throw new AgentGatewayError("WRITE_SCOPE_REQUIRED", "写入令牌必须同时包含 app:data:read 与 app:data:write。");
      }
      if (!grant) {
        throw new AgentGatewayError("GRANT_REQUIRED", "写入令牌必须绑定显式授权。");
      }
      if (!grant.scopes?.includes("app:data:read") || !grant.scopes?.includes("app:data:write")) {
        throw new AgentGatewayError("WRITE_SCOPE_REQUIRED", "授权未同时包含数据读写权限。");
      }
      const appScopeValid = grant.appScope?.mode === "all_visible"
        || (grant.appScope?.mode === "selected" && Boolean(grant.appScope.appIds?.length));
      if (!appScopeValid) {
        throw new AgentGatewayError("WRITE_APP_SCOPE_INVALID", "写入授权未限定应用范围。");
      }
      if (grant.riskCeiling !== "L1" && grant.riskCeiling !== "L2") {
        throw new AgentGatewayError("WRITE_RISK_DENIED", "写入授权的风险上限无效。");
      }
    }

    const requiredScopes = options.requiredScopes || [];
    if (isAgentGatewayDataScopeRequested(tokenScopes) && !entity.grantId) {
      throw new AgentGatewayError("GRANT_REQUIRED", "数据读取需要成员显式授权，请重新授权。");
    }
    if (!hasAgentGatewayScopes(tokenScopes, requiredScopes)) {
      throw new AgentGatewayError(
        "AUTH_SCOPE_DENIED",
        "访问令牌缺少所需权限。",
        { details: { requiredScopes, grantedScopes: entity.scopes || [] } },
      );
    }

    if (options.touch !== false) {
      try {
        entity.lastUsedAt = now;
        client.lastSeenAt = now;
        if (session) {
          session.lastSeenAt = now;
        }
        await this.tokenRepository.flush();
      } catch (error) {
        this.logger.warn(`agent gateway token touch failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return {
      tokenId: entity.id,
      clientId: entity.clientId,
      principalAccountId: entity.principalAccountId,
      runAsAccountId: entity.runAsAccountId || entity.principalAccountId,
      sessionId: entity.sessionId || undefined,
      grantId: entity.grantId || undefined,
      scopes: [...(entity.scopes || [])],
      tokenType: entity.tokenType,
      executionMode: "interactive",
      runAsAccountType: "human",
      riskLevel: grant?.riskCeiling ?? "L0",
      ...(grant
        ? {
          approvalMode: resolveEffectiveAgentApprovalMode({
            approvalMode: grant.approvalMode,
            modesEnabled: config?.agentApprovalModesEnabled !== false,
            maxApprovalMode: config?.agentMaxApprovalMode || "full",
          }),
        }
        : {}),
      account,
    };
  }

  async getTokenById(tokenId: string): Promise<AgentToken | null> {
    return this.tokenRepository.findOne({ id: tokenId });
  }

  async getClient(clientId: string): Promise<AgentClient | null> {
    return this.clientRepository.findOne({ id: clientId });
  }

  async revokeRawToken(rawToken: string, clientId?: string, now = Date.now()): Promise<boolean> {
    if (!rawToken) return false;
    const entity = await this.tokenRepository.findOne({
      tokenHash: hashAgentGatewaySecret(rawToken),
    });
    if (!entity) return false;
    if (clientId && entity.clientId !== clientId) return false;
    if (!entity.revokedAt) {
      entity.revokedAt = now;
      await this.tokenRepository.flush();
    }
    return true;
  }

  async revokeToken(tokenId: string, principalAccountId: string, now = Date.now()): Promise<AgentToken> {
    const entity = await this.tokenRepository.findOne({ id: tokenId, principalAccountId });
    if (!entity) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌不存在。");
    }
    if (!entity.revokedAt) {
      entity.revokedAt = now;
      await this.tokenRepository.flush();
    }
    return entity;
  }

  
  async revokeTokensByGrant(grantId: string, now = Date.now()): Promise<number> {
    return this.tokenRepository.nativeUpdate({ grantId, revokedAt: null }, { revokedAt: now });
  }

  async revokeClient(clientId: string, principalAccountId: string, now = Date.now()): Promise<void> {
    const client = await this.clientRepository.findOne({
      id: clientId,
      $or: [
        { ownerAccountId: principalAccountId },
        { ownerAccountId: "" },
      ],
    });
    if (!client) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "Agent 客户端不存在。");
    }
    client.revokedAt = now;
    client.updatedAt = now;
    await this.tokenRepository.nativeUpdate(
      { clientId, revokedAt: null },
      { revokedAt: now },
    );
    await this.clientRepository.flush();
  }

  async listTokens(principalAccountId: string): Promise<AgentToken[]> {
    return this.tokenRepository.find({ principalAccountId }, { orderBy: { createdAt: "desc" } });
  }

  
  async listClients(principalAccountId: string): Promise<AgentClient[]> {
    return this.clientRepository.find({
      ownerAccountId: principalAccountId,
    }, { orderBy: { createdAt: "desc" } });
  }

  async listClientConnections(
    principalAccountId: string,
    now = Date.now(),
  ): Promise<Array<{ client: AgentClient; connected: boolean; lastUsedAt: number | null }>> {
    const clients = await this.listClients(principalAccountId);
    const tokens = await this.tokenRepository.find({});
    return clients.map(client => {
      if (client.revokedAt) {
        return { client, connected: false, lastUsedAt: null };
      }
      const activeTokens = tokens.filter(token => (
        token.clientId === client.id
        && !token.revokedAt
        && token.expiresAt > now
      ));
      const lastUsedAt = activeTokens.reduce<number | null>((latest, token) => {
        const usedAt = token.lastUsedAt || 0;
        return usedAt > (latest || 0) ? usedAt : latest;
      }, null);
      return { client, connected: activeTokens.length > 0, lastUsedAt };
    });
  }

  
  async listClientMemberUsage(
    clientId: string,
    now = Date.now(),
  ): Promise<Array<{ accountId: string; lastUsedAt: number | null }>> {
    const tokens = await this.tokenRepository.find({ clientId });
    const members = new Map<string, { active: boolean; lastUsedAt: number | null }>();
    for (const token of tokens) {
      if (!token.principalAccountId) continue;
      const member = members.get(token.principalAccountId) || { active: false, lastUsedAt: null };
      const usedAt = token.lastUsedAt || 0;
      if (usedAt > (member.lastUsedAt || 0)) member.lastUsedAt = usedAt;
      if (!token.revokedAt && token.expiresAt > now) member.active = true;
      members.set(token.principalAccountId, member);
    }
    return Array.from(members.entries())
      .filter(([, member]) => member.active)
      .map(([accountId, member]) => ({ accountId, lastUsedAt: member.lastUsedAt }))
      .sort((left, right) => (right.lastUsedAt || 0) - (left.lastUsedAt || 0));
  }

  async listClientUsage(
    now = Date.now(),
  ): Promise<Array<{ client: AgentClient; accountIds: string[]; lastUsedAt: number | null }>> {
    const [clients, tokens] = await Promise.all([
      this.clientRepository.find({ ownerAccountId: { $ne: "" } }),
      this.tokenRepository.find({}),
    ]);
    return clients.map(client => {
      const clientTokens = tokens.filter(token => token.clientId === client.id);
      const activeTokens = client.revokedAt
        ? []
        : clientTokens.filter(token => !token.revokedAt && token.expiresAt > now);
      return {
        client,
        accountIds: Array.from(new Set(activeTokens.map(token => token.principalAccountId).filter(Boolean))),
        
        lastUsedAt: clientTokens.reduce<number | null>((latest, token) => {
          const usedAt = token.lastUsedAt || 0;
          return usedAt > (latest || 0) ? usedAt : latest;
        }, null),
      };
    });
  }
}
