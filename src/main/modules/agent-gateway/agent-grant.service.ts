import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import {
  AGENT_GATEWAY_BUILDER_SCOPE_LIST,
  AGENT_GATEWAY_DATA_SCOPE_LIST,
  AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES,
  AGENT_GATEWAY_GRANTABLE_TOOL_NAMES,
  AGENT_GATEWAY_SCOPE_LIST,
  AGENT_GATEWAY_WRITE_TOOL_NAMES,
  intersectAgentGatewayScopes,
  intersectAgentGatewayTools,
  intersectAgentGatewayWriteTools,
  normalizeAgentApprovalMode,
} from "@common/utils/agentGateway";
import { AGENT_APPROVAL_MODE, AGENT_GATEWAY_TASK_TOOL } from "@common/types/agentGateway";
import type {
  AgentApprovalMode,
  AgentDelegationAppScope,
  AgentDelegationConsentSnapshot,
  AgentDelegationToolScope,
  AgentGatewayGrantableToolName,
  AgentGatewayRiskLevel,
  AgentGatewayScope,
  AgentGatewayWriteToolName,
} from "@common/types/agentGateway";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentDelegationGrant, AgentToken } from "./entities";

export type CreateAgentDelegationGrantInput = {
  principalAccountId: string;
  agentClientId: string;
  sessionId: string;
  scopes: ReadonlyArray<string>;
  appScope?: AgentDelegationAppScope;
  toolScope?: AgentDelegationToolScope;
  riskCeiling?: AgentGatewayRiskLevel;
  approvalMode?: AgentApprovalMode;
  ttlMs: number;
  now?: number;
};

export type ReplaceAgentDelegationGrantInput = {
  agentClientId: string;
  sessionId: string;
  scopes: ReadonlyArray<string>;
  appScope?: AgentDelegationAppScope;
  toolScope?: AgentDelegationToolScope;
  riskCeiling?: AgentGatewayRiskLevel;
  approvalMode?: AgentApprovalMode;
  ttlMs: number;
  now?: number;
};

type ResolvedGrantContent = {
  scopes: AgentGatewayScope[];
  appScope: AgentDelegationAppScope;
  toolScope: AgentDelegationToolScope;
  riskCeiling: AgentGatewayRiskLevel;
  approvalMode: AgentApprovalMode;
  expiresAt: number;
  consentSnapshot: AgentDelegationConsentSnapshot;
};

const normalizeAppScope = (scope?: AgentDelegationAppScope): AgentDelegationAppScope => {
  if (!scope || scope.mode === "all_visible") {
    return { mode: "all_visible" };
  }
  const appIds = Array.from(new Set((scope.appIds || []).map(id => String(id || "").trim()).filter(Boolean)));
  if (!appIds.length) {
    throw new AgentGatewayError("GRANT_APP_DENIED", "授权应用范围不能为空。");
  }
  return { mode: "selected", appIds };
};

@Injectable()
export class AgentGrantService {
  constructor(private readonly entityManager: EntityManager) {}

  private get repository() {
    return this.entityManager.getRepository(AgentDelegationGrant);
  }

  async create(input: CreateAgentDelegationGrantInput): Promise<AgentDelegationGrant> {
    const now = input.now ?? Date.now();
    const content = this.resolveContent(input, now);

    const grant = new AgentDelegationGrant();
    grant.principalAccountId = input.principalAccountId;
    grant.agentClientId = input.agentClientId;
    grant.sessionId = input.sessionId;
    grant.scopes = content.scopes;
    grant.appScope = content.appScope;
    grant.toolScope = content.toolScope;
    grant.fieldScope = { mode: "all_readable" };
    grant.dataScope = { mode: "inherit" };
    grant.riskCeiling = content.riskCeiling;
    grant.approvalMode = content.approvalMode;
    grant.status = "active";
    grant.version = 1;
    grant.consentSnapshot = content.consentSnapshot;
    grant.expiresAt = content.expiresAt;
    grant.createdAt = now;
    grant.updatedAt = now;
    await this.repository.persistAndFlush(grant);
    return grant;
  }

  
  async replaceContent(
    grant: AgentDelegationGrant,
    input: ReplaceAgentDelegationGrantInput,
  ): Promise<AgentDelegationGrant> {
    const now = input.now ?? Date.now();
    const content = this.resolveContent(input, now);
    grant.agentClientId = input.agentClientId;
    grant.sessionId = input.sessionId;
    grant.scopes = content.scopes;
    grant.appScope = content.appScope;
    grant.toolScope = content.toolScope;
    grant.riskCeiling = content.riskCeiling;
    grant.approvalMode = content.approvalMode;
    grant.status = "active";
    grant.version += 1;
    grant.consentSnapshot = content.consentSnapshot;
    grant.expiresAt = content.expiresAt;
    grant.updatedAt = now;
    await this.repository.flush();
    return grant;
  }

  private resolveContent(
    input: {
      scopes: ReadonlyArray<string>;
      appScope?: AgentDelegationAppScope;
      toolScope?: AgentDelegationToolScope;
      riskCeiling?: AgentGatewayRiskLevel;
      approvalMode?: AgentApprovalMode;
      ttlMs: number;
    },
    now: number,
  ): ResolvedGrantContent {
    const requestedScopes = intersectAgentGatewayScopes(
      input.scopes as ReadonlyArray<AgentGatewayScope>,
      AGENT_GATEWAY_SCOPE_LIST,
    );
    const wantsData = requestedScopes.some(scope => AGENT_GATEWAY_DATA_SCOPE_LIST.includes(scope));
    const wantsBuild = requestedScopes.includes("app:build");
    if (!wantsData && !wantsBuild) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "授权至少需要应用构建或数据权限。");
    }
    const scopes = wantsData
      ? requestedScopes.filter(scope => (
        AGENT_GATEWAY_DATA_SCOPE_LIST.includes(scope)
        || AGENT_GATEWAY_BUILDER_SCOPE_LIST.includes(scope)
      ))
      : requestedScopes;
    if (wantsData && !scopes.includes("app:data:read")) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "数据授权必须包含 app:data:read。");
    }
    const wantsWrite = scopes.includes("app:data:write");
    const tools = wantsData
      ? intersectAgentGatewayTools(
        input.toolScope?.tools?.length
          ? input.toolScope.tools
          : AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES,
        AGENT_GATEWAY_GRANTABLE_TOOL_NAMES,
      )
      : [];
    if (wantsData && !tools.length) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "授权工具范围不能为空。");
    }

    let appScope: AgentDelegationAppScope;
    let riskCeiling: AgentGatewayRiskLevel = "L0";
    let writeTools: AgentGatewayWriteToolName[] = [];
    let approvalMode: AgentApprovalMode = AGENT_APPROVAL_MODE.ASK;
    if (wantsWrite) {
      appScope = normalizeAppScope(input.appScope);
      riskCeiling = input.riskCeiling ?? "L1";
      if (riskCeiling !== "L1" && riskCeiling !== "L2") {
        throw new AgentGatewayError("WRITE_RISK_DENIED", "写入授权的风险上限只能是 L1 或 L2。");
      }
      writeTools = intersectAgentGatewayWriteTools(
        input.toolScope?.writeTools === undefined
          ? AGENT_GATEWAY_WRITE_TOOL_NAMES
          : input.toolScope.writeTools,
        AGENT_GATEWAY_WRITE_TOOL_NAMES,
      );
      if (!writeTools.length) {
        throw new AgentGatewayError("GRANT_TOOL_DENIED", "写入工具范围不能为空。", {
          details: { allowedWriteTools: AGENT_GATEWAY_WRITE_TOOL_NAMES },
        });
      }
    } else {
      appScope = normalizeAppScope(input.appScope);
    }
    if (wantsWrite || wantsBuild
      || tools.includes(AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION)) {
      approvalMode = normalizeAgentApprovalMode(input.approvalMode);
    }

    const consentSnapshot: AgentDelegationConsentSnapshot = {
      appScope,
      tools,
      writeTools,
      riskCeiling,
      approvalMode,
      fieldScope: { mode: "all_readable" },
      dataScope: { mode: "inherit" },
      expiresAt: now + input.ttlMs,
      ttlMs: input.ttlMs,
    };

    return {
      scopes,
      appScope,
      toolScope: { tools, writeTools },
      riskCeiling,
      approvalMode,
      expiresAt: consentSnapshot.expiresAt,
      consentSnapshot,
    };
  }

  async getGrant(grantId: string | undefined): Promise<AgentDelegationGrant | null> {
    if (!grantId) return null;
    return this.repository.findOne({ id: grantId });
  }

  async getValidGrant(
    grantId: string | undefined,
    principalAccountId: string,
    agentClientId: string,
    now = Date.now(),
  ): Promise<AgentDelegationGrant> {
    if (!grantId) {
      throw new AgentGatewayError("GRANT_REQUIRED", "该操作需要显式数据读取授权。");
    }
    const grant = await this.repository.findOne({ id: grantId }, { refresh: true });
    if (!grant) {
      throw new AgentGatewayError("GRANT_REQUIRED", "数据读取授权不存在，请重新授权。");
    }
    if (grant.principalAccountId !== principalAccountId || grant.agentClientId !== agentClientId) {
      throw new AgentGatewayError("GRANT_REVOKED", "数据读取授权与当前账号或客户端不匹配。");
    }
    if (grant.status === "revoked" || grant.revokedAt) {
      throw new AgentGatewayError("GRANT_REVOKED", "数据读取授权已撤销，请重新授权。");
    }
    if (grant.status === "expired" || grant.expiresAt <= now) {
      throw new AgentGatewayError("GRANT_EXPIRED", "数据读取授权已过期，请重新授权。");
    }
    return grant;
  }

  async findActiveGrant(
    principalAccountId: string,
    agentClientId: string,
    now = Date.now(),
  ): Promise<AgentDelegationGrant | null> {
    const grant = await this.repository.findOne({
      principalAccountId,
      agentClientId,
      status: "active",
    }, { orderBy: { createdAt: "desc" } });
    return grant && grant.expiresAt > now ? grant : null;
  }

  assertToolAllowed(grant: AgentDelegationGrant, tool: AgentGatewayGrantableToolName): void {
    if (!grant.toolScope?.tools?.includes(tool)) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "当前授权不包含该工具。", {
        details: { tool },
      });
    }
  }

  assertWriteToolAllowed(grant: AgentDelegationGrant, tool: AgentGatewayWriteToolName): void {
    if (!grant.toolScope?.writeTools?.includes(tool)) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "当前授权不包含该写入工具。", {
        details: { tool },
      });
    }
  }

  async list(principalAccountId: string): Promise<AgentDelegationGrant[]> {
    return this.repository.find({ principalAccountId }, { orderBy: { createdAt: "desc" } });
  }

  async flushGrant(grant: AgentDelegationGrant): Promise<void> {
    await this.repository.flush();
  }

  async revoke(
    grantId: string,
    revokedByAccountId: string,
    now = Date.now(),
  ): Promise<AgentDelegationGrant> {
    const grant = await this.repository.findOne({ id: grantId });
    if (!grant) {
      throw new AgentGatewayError("GRANT_REQUIRED", "数据读取授权不存在。");
    }
    if (!grant.revokedAt) {
      grant.status = "revoked";
      grant.revokedAt = now;
      grant.revokedByAccountId = revokedByAccountId;
      grant.updatedAt = now;
      await this.repository.flush();
    }
    await this.entityManager.getRepository(AgentToken).nativeUpdate(
      { grantId, revokedAt: null },
      { revokedAt: now },
    );
    return grant;
  }

  async revokeAllForPrincipal(
    principalAccountId: string,
    revokedByAccountId: string,
    now = Date.now(),
  ): Promise<number> {
    const grants = await this.repository.find({ principalAccountId, revokedAt: null });
    for (const grant of grants) {
      await this.revoke(grant.id, revokedByAccountId, now);
    }
    return grants.length;
  }
}
