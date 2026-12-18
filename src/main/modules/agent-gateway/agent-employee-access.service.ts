import { Inject, Injectable } from "@nestjs/common";
import AsyncLock from "async-lock";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_TASK_TOOL,
  type AgentApprovalMode,
  type AgentDelegationAppScope,
  type AgentDelegationToolScope,
  type AgentGatewayGrantableToolName,
  type AgentGatewayIgnoredScope,
  type AgentGatewayRole,
  type AgentGatewayScope,
  type AgentGatewayWriteRiskLevel,
  type AgentGatewayWriteToolName,
  type AgentSessionAuthMethod,
} from "@common/types/agentGateway";
import {
  AGENT_GATEWAY_BUILDER_SCOPE_LIST,
  AGENT_GATEWAY_DATA_SCOPE_LIST,
  AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES,
  AGENT_GATEWAY_GRANTABLE_TOOL_NAMES,
  AGENT_GATEWAY_SCOPE_LIST,
  AGENT_GATEWAY_WRITE_TOOL_NAMES,
  compareAgentApprovalModes,
  findAgentGatewayDisallowedScopes,
  intersectAgentGatewayTools,
  intersectAgentGatewayWriteTools,
  isAgentApprovalMode,
  isAgentGatewayDataScopeRequested,
  isAgentGatewayWriteScopeRequested,
  normalizeAgentApprovalMode,
  resolveAgentGatewayDefaultScopes,
  resolveAgentGatewayEmployeeScopeList,
  resolveAgentGatewayRole,
} from "@common/utils/agentGateway";
import {
  AGENT_GATEWAY_ACCOUNT_LOADER,
  type AgentGatewayAccountLoader,
} from "./agent-account-loader";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentGrantService } from "./agent-grant.service";
import { AgentSessionService } from "./agent-session.service";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentWriteProposalService } from "./agent-write-proposal.service";
import { AgentTokenService, normalizeAgentGatewayScopes } from "./agent-token.service";
import { resolveAgentAppName } from "./agent-app-identity";
import { AgentDelegationGrant, AgentSession } from "./entities";

const DAY_MS = 24 * 60 * 60 * 1000;

export type AgentDelegationNarrowing = {
  appScope?: AgentDelegationAppScope;
  tools?: string[];
  writeTools?: string[];
  riskCeiling?: AgentGatewayWriteRiskLevel;
  approvalMode?: AgentApprovalMode;
  expiresInDays?: number;
};

export type PrepareAgentAccessInput = {
  account: Account;
  agentClientId: string;
  authMethod: AgentSessionAuthMethod;
  scopes: ReadonlyArray<AgentGatewayScope>;
  narrowing?: AgentDelegationNarrowing;
  
  clientName?: string;
  clientType?: "oauth" | "token";
  clientRedirectUri?: string;
  sourceIp?: string;
  userAgent?: string;
  now?: number;
};

export type AgentGrantAuditSnapshot = {
  scopes: AgentGatewayScope[];
  appScope: AgentDelegationAppScope;
  tools: string[];
  writeTools: string[];
  riskCeiling: string;
  approvalMode: AgentApprovalMode;
  expiresAt: number;
};

export type AgentAccessReplacement = {
  grantId: string;
  previousSessionId: string;
  previousClientId: string;
  newSessionId: string;
  newClientId: string;
  clientChanged: boolean;
  revokedTokens: number;
  
  revokedDuplicateAuthorizations: number;
  widened: boolean;
  previous: AgentGrantAuditSnapshot;
};

export type PreparedAgentAccess = {
  isAdmin: boolean;
  session: AgentSession;
  grant: AgentDelegationGrant | null;
  scopes: AgentGatewayScope[];
  toolScope: AgentDelegationToolScope | null;
  replacement?: AgentAccessReplacement | null;
};

export type AgentAccessPlan = {
  isAdmin: boolean;
  scopes: AgentGatewayScope[];
  narrowing: AgentDelegationNarrowing;
  wantsWrite: boolean;
  wantsBuild: boolean;
  wantsTaskDecision: boolean;
  wantsGrant: boolean;
  toolScope: AgentDelegationToolScope | null;
  grantTtlMs: number;
  sessionTtlMs: number;
};

type AgentAppIdentity = {
  key: string;
  principalAccountId: string;
  clientType: "oauth" | "token";
  appName: string;
};

type ActiveAuthorization = {
  session: AgentSession;
  grant: AgentDelegationGrant;
};

export type { ActiveAuthorization };

export type AgentAuthorizationView = {
  session: AgentSession;
  grant: AgentDelegationGrant | null;
};

export type AgentAuthorizationUpdateInput = {
  appScope?: AgentDelegationAppScope;
  tools?: string[];
  riskCeiling?: AgentGatewayWriteRiskLevel;
  approvalMode?: AgentApprovalMode;
  expiresInDays?: number;
};

export type AgentAuthorizationUpdateResult = {
  grant: AgentDelegationGrant;
  widened: boolean;
  changedFields: string[];
};

const sameStringSet = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean => (
  left.length === right.length && left.every(item => right.includes(item))
);

const isSameAppScope = (left: AgentDelegationAppScope, right: AgentDelegationAppScope): boolean => {
  if (left.mode === "all_visible" || right.mode === "all_visible") {
    return left.mode === right.mode;
  }
  return sameStringSet(left.appIds, right.appIds);
};

const isAppScopeWidened = (
  current: AgentDelegationAppScope,
  next: AgentDelegationAppScope,
): boolean => {
  if (next.mode === "all_visible") return current.mode !== "all_visible";
  if (current.mode === "all_visible") return false;
  return next.appIds.some(appId => !current.appIds.includes(appId));
};

@Injectable()
export class AgentEmployeeAccessService {
  private readonly lock = new AsyncLock({ timeout: 30_000 });

  constructor(
    private readonly sessionService: AgentSessionService,
    private readonly grantService: AgentGrantService,
    private readonly configService: AgentGatewayConfigService,
    private readonly writeProposalService: AgentWriteProposalService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly tokenService: AgentTokenService,
    @Inject(AGENT_GATEWAY_ACCOUNT_LOADER)
    private readonly accountLoader: AgentGatewayAccountLoader,
  ) {}

  async loadEligibleAccount(accountId: string): Promise<Account> {
    let account: Account;
    try {
      account = await this.accountLoader.loadAccount(accountId);
    } catch {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号不可用。");
    }
    if (account.resigned || account.disabled) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号已离职或已禁用。");
    }
    return account;
  }

  async resolveEmployeeAccountId(input: string): Promise<string> {
    const value = String(input || "").trim();
    if (!value) return "";
    return (await this.accountLoader.resolveAccountId(value)) || value;
  }

  async resolveRole(
    accountId: string,
    scopes: ReadonlyArray<AgentGatewayScope>,
  ): Promise<{ account: Account; role: AgentGatewayRole }> {
    const account = await this.loadEligibleAccount(accountId);
    return {
      account,
      role: resolveAgentGatewayRole({
        isAdmin: isSystemAdminAccount(account),
        scopes,
        employeeBuildEnabled: this.isBuildEnabled(account),
      }),
    };
  }

  
  async assertAppInGrantScope(
    appId: string,
    principalAccountId: string,
    agentClientId: string,
    grantId?: string,
  ): Promise<void> {
    if (!grantId) return;
    const grant = await this.grantService.getValidGrant(grantId, principalAccountId, agentClientId);
    if (grant.appScope.mode === "selected" && !grant.appScope.appIds.includes(appId)) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
        details: { appId },
      });
    }
  }

  assertEmployeeAccessEnabled(): void {
    if (!this.configService.get().employeeAccessEnabled) {
      throw new AgentGatewayError("EMP_ACCESS_DISABLED", "当前部署未开启成员 Agent 访问。");
    }
  }

  assertEmployeeWriteEnabled(): void {
    if (!this.configService.get().employeeWriteEnabled) {
      throw new AgentGatewayError("EMP_WRITE_DISABLED", "当前部署未开启成员 Agent 写入。");
    }
  }

  
  isBuildEnabled(account: Account): boolean {
    if (isSystemAdminAccount(account)) return true;
    const config = this.configService.get();
    return Boolean(config.employeeAccessEnabled && config.agentEmployeeBuildEnabled);
  }

  isTaskActionsEnabled(account: Account): boolean {
    if (isSystemAdminAccount(account)) return true;
    const config = this.configService.get();
    return Boolean(config.employeeAccessEnabled && config.agentTaskActionsEnabled);
  }

  assertTaskActionsEnabled(account: Account): void {
    if (!this.isTaskActionsEnabled(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前部署未开启 Agent 审批代办能力。");
    }
  }

  
  isWriteEnabled(account: Account): boolean {
    if (isSystemAdminAccount(account)) return true;
    const config = this.configService.get();
    return config.employeeAccessEnabled && config.employeeWriteEnabled;
  }

  assertWriteEnabled(account: Account): void {
    if (isSystemAdminAccount(account)) return;
    this.assertEmployeeAccessEnabled();
    this.assertEmployeeWriteEnabled();
  }

  assertBuildEnabled(account: Account): void {
    if (isSystemAdminAccount(account)) return;
    const config = this.configService.get();
    if (!config.employeeAccessEnabled) {
      throw new AgentGatewayError("EMP_ACCESS_DISABLED", "当前部署未开启成员 Agent 访问。");
    }
    if (!config.agentEmployeeBuildEnabled) {
      throw new AgentGatewayError("BUILD_SCOPE_REQUIRED", "当前部署未开启成员应用构建。");
    }
  }

  
  getOAuthSupportedScopes(): AgentGatewayScope[] {
    return [...AGENT_GATEWAY_SCOPE_LIST];
  }

  
  filterGrantableScopes(
    account: Account,
    requested: ReadonlyArray<AgentGatewayScope>,
  ): { scopes: AgentGatewayScope[]; ignoredScopes: AgentGatewayIgnoredScope[] } {
    const isAdmin = isSystemAdminAccount(account);
    const config = this.configService.get();
    if (!isAdmin) this.assertEmployeeAccessEnabled();
    const allowed = isAdmin
      ? AGENT_GATEWAY_SCOPE_LIST
      : resolveAgentGatewayEmployeeScopeList(config.agentEmployeeBuildEnabled)
        .filter(scope => scope !== "app:data:write" || config.employeeWriteEnabled);
    const allowedSet = new Set(allowed);
    const isDeploymentDisabled = (scope: AgentGatewayScope): boolean => {
      if (scope === "app:data:write") {
        return !isAdmin && !config.employeeWriteEnabled;
      }
      if (scope === "app:read" || scope === "app:build") {
        return !isAdmin && !config.agentEmployeeBuildEnabled;
      }
      return false;
    };
    return {
      scopes: requested.filter(scope => allowedSet.has(scope)),
      ignoredScopes: requested
        .filter(scope => !allowedSet.has(scope))
        .map((scope): AgentGatewayIgnoredScope => ({
          scope,
          reason: isDeploymentDisabled(scope) ? "deployment" : "role",
        })),
    };
  }

  resolveAuthorizationScopes(
    account: Account,
    requested: ReadonlyArray<AgentGatewayScope>,
  ): { isAdmin: boolean; scopes: AgentGatewayScope[] } {
    const isAdmin = isSystemAdminAccount(account);
    const config = this.configService.get();
    if (!isAdmin) this.assertEmployeeAccessEnabled();
    const scopes = requested.length
      ? normalizeAgentGatewayScopes(requested)
      : resolveAgentGatewayDefaultScopes(isAdmin);
    const unsupported = scopes.filter(scope => !AGENT_GATEWAY_SCOPE_LIST.includes(scope));
    if (unsupported.length) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", `不支持的 scope：${unsupported.join(", ")}。`, {
        details: { unsupportedScopes: unsupported },
      });
    }
    const disallowed = findAgentGatewayDisallowedScopes(scopes, isAdmin, {
      employeeBuildEnabled: config.agentEmployeeBuildEnabled,
    });
    if (disallowed.length) {
      throw new AgentGatewayError(
        isAdmin ? "AUTH_SCOPE_DENIED" : "AUTH_PRINCIPAL_DENIED",
        isAdmin
          ? `不支持的 scope：${disallowed.join(", ")}。`
          : "当前账号不能授权该 scope（编辑者构建需在部署中开启）。",
        { details: { disallowedScopes: disallowed } },
      );
    }
    if (!scopes.length) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "授权至少需要一个 scope。");
    }
    if (!isAdmin && isAgentGatewayWriteScopeRequested(scopes)) {
      if (!scopes.includes("app:data:read")) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "写入授权必须同时包含 app:data:read。");
      }
      if (!config.employeeWriteEnabled) {
        throw new AgentGatewayError("EMP_WRITE_DISABLED", "当前部署未开启成员 Agent 写入。");
      }
    }
    return { isAdmin, scopes };
  }

  resolveGrantTtlMs(expiresInDays?: number): number {
    const config = this.configService.get();
    const defaultDays = Math.round(config.grantTtlMs / DAY_MS);
    const maxDays = Math.round(config.maxGrantTtlMs / DAY_MS);
    const requested = Number.isFinite(expiresInDays) ? Math.floor(Number(expiresInDays)) : defaultDays;
    const days = Math.min(Math.max(1, requested || defaultDays), maxDays);
    return days * DAY_MS;
  }

  normalizeNarrowing(
    input?: AgentDelegationNarrowing,
    options?: {
      write?: boolean;
      build?: boolean;
      task?: boolean;
    },
  ): AgentDelegationNarrowing {
    const write = options?.write === true;
    const build = options?.build === true;
    const task = options?.task === true;
    const modeCapable = write || build || task;
    if (!input) {
      return modeCapable
        ? { appScope: { mode: "all_visible" }, approvalMode: AGENT_APPROVAL_MODE.ASK }
        : {};
    }
    const result: AgentDelegationNarrowing = {};
    if (input.appScope?.mode === "selected") {
      const appIds = Array.from(new Set(
        (input.appScope.appIds || []).map(id => String(id || "").trim()).filter(Boolean),
      ));
      if (!appIds.length) {
        throw new AgentGatewayError("GRANT_APP_DENIED", "授权应用范围不能为空。");
      }
      result.appScope = { mode: "selected", appIds };
    } else if (input.appScope?.mode === "all_visible") {
      result.appScope = { mode: "all_visible" };
    }
    if (input.tools !== undefined) {
      result.tools = this.resolveToolScope(input.tools).tools;
    }
    if (write) {
      result.writeTools = this.resolveWriteToolScope(input.writeTools);
      const riskCeiling = input.riskCeiling ?? "L1";
      if (riskCeiling !== "L1" && riskCeiling !== "L2") {
        throw new AgentGatewayError("WRITE_RISK_DENIED", "写入授权的风险上限只能是 L1 或 L2。");
      }
      result.riskCeiling = riskCeiling;
    } else if (input.writeTools !== undefined) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "只读授权不能包含写入工具。");
    }
    if (modeCapable) {
      result.approvalMode = this.resolveApprovalMode(input.approvalMode);
    }
    if (input.expiresInDays !== undefined) {
      result.expiresInDays = Math.ceil(this.resolveGrantTtlMs(input.expiresInDays) / DAY_MS);
    }
    return result;
  }

  private resolveToolScope(tools?: string[]): AgentDelegationToolScope {
    if (tools === undefined) return { tools: [...AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES] };
    const narrowed = intersectAgentGatewayTools(
      tools as AgentGatewayGrantableToolName[],
      AGENT_GATEWAY_GRANTABLE_TOOL_NAMES,
    );
    if (!narrowed.length) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "授权工具范围不能为空。", {
        details: { allowedTools: AGENT_GATEWAY_GRANTABLE_TOOL_NAMES },
      });
    }
    return { tools: narrowed };
  }

  private resolveWriteToolScope(writeTools?: string[]): AgentGatewayWriteToolName[] {
    const narrowed = intersectAgentGatewayWriteTools(
      (writeTools === undefined ? AGENT_GATEWAY_WRITE_TOOL_NAMES : writeTools) as AgentGatewayWriteToolName[],
      AGENT_GATEWAY_WRITE_TOOL_NAMES,
    );
    if (!narrowed.length) {
      throw new AgentGatewayError("GRANT_TOOL_DENIED", "写入工具范围不能为空。", {
        details: { allowedWriteTools: AGENT_GATEWAY_WRITE_TOOL_NAMES },
      });
    }
    return narrowed;
  }

  
  private resolveApprovalMode(requested: unknown): AgentApprovalMode {
    const config = this.configService.get();
    if (!config.agentApprovalModesEnabled) return AGENT_APPROVAL_MODE.ASK;
    if (requested === undefined || requested === null || requested === "") {
      return AGENT_APPROVAL_MODE.ASK;
    }
    if (!isAgentApprovalMode(requested)) {
      throw new AgentGatewayError("APPROVAL_MODE_INVALID", "审批方式只能是 ask、auto 或 full。");
    }
    if (compareAgentApprovalModes(requested, config.agentMaxApprovalMode) > 0) {
      throw new AgentGatewayError(
        "APPROVAL_MODE_DENIED",
        `审批方式不能超过部署上限 ${config.agentMaxApprovalMode}。`,
        { details: { requested, maxApprovalMode: config.agentMaxApprovalMode } },
      );
    }
    return requested;
  }

  
  async updateAuthorization(
    grantId: string,
    principalAccountId: string,
    input: AgentAuthorizationUpdateInput,
    now = Date.now(),
  ): Promise<AgentAuthorizationUpdateResult> {
    const grant = await this.getOwnedGrant(grantId, principalAccountId);
    if (grant.status === "revoked" || grant.revokedAt) {
      throw new AgentGatewayError("GRANT_REVOKED", "授权已撤销，请重新授权。");
    }
    if (grant.status === "expired" || grant.expiresAt <= now) {
      throw new AgentGatewayError("GRANT_EXPIRED", "授权已过期，请重新授权。");
    }
    const session = grant.sessionId ? await this.sessionService.getSession(grant.sessionId) : null;
    if (!session) {
      throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不存在，请重新授权。");
    }
    if (session.status === "revoked" || session.revokedAt) {
      throw new AgentGatewayError("SESSION_REVOKED", "授权会话已撤销，请重新授权。");
    }
    if (session.expiresAt <= now) {
      throw new AgentGatewayError("SESSION_EXPIRED", "授权会话已过期，请重新授权。");
    }

    const account = await this.loadEligibleAccount(principalAccountId);
    const wantsWrite = isAgentGatewayWriteScopeRequested(grant.scopes);
    const wantsBuild = grant.scopes.includes("app:build");
    const wantsData = isAgentGatewayDataScopeRequested(grant.scopes);
    const changedFields: string[] = [];
    let widened = false;

    if (input.appScope !== undefined) {
      const nextAppScope = await this.resolveUpdatedAppScope(input.appScope, {
        accountId: principalAccountId,
      });
      if (!isSameAppScope(grant.appScope, nextAppScope)) {
        changedFields.push("appScope");
        if (isAppScopeWidened(grant.appScope, nextAppScope)) widened = true;
        grant.appScope = nextAppScope;
      }
    }

    let effectiveTools = grant.toolScope?.tools || [];
    if (input.tools !== undefined) {
      if (!wantsData) {
        throw new AgentGatewayError("GRANT_TOOL_DENIED", "当前授权没有可调整的可执行操作。");
      }
      const nextTools = this.resolveToolScope(input.tools).tools;
      if (nextTools.includes(AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION)) {
        this.assertTaskActionsEnabled(account);
      }
      if (!sameStringSet(effectiveTools, nextTools)) {
        changedFields.push("tools");
        if (nextTools.some(tool => !effectiveTools.includes(tool))) widened = true;
        grant.toolScope = { ...(grant.toolScope || { tools: [] }), tools: nextTools };
        effectiveTools = nextTools;
      }
    }

    if (input.riskCeiling !== undefined) {
      if (!wantsWrite) {
        throw new AgentGatewayError("WRITE_RISK_DENIED", "当前授权没有写入能力。");
      }
      if (input.riskCeiling !== "L1" && input.riskCeiling !== "L2") {
        throw new AgentGatewayError("WRITE_RISK_DENIED", "写入授权的风险上限只能是 L1 或 L2。");
      }
      const currentRisk = grant.riskCeiling === "L2" ? "L2" : "L1";
      if (currentRisk !== input.riskCeiling) {
        changedFields.push("riskCeiling");
        if (input.riskCeiling === "L2") widened = true;
        grant.riskCeiling = input.riskCeiling;
      }
    }

    const modeCapable = wantsWrite || wantsBuild
      || effectiveTools.includes(AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION);
    if (input.approvalMode !== undefined) {
      if (!modeCapable) {
        throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前授权没有可调整的确认方式。");
      }
      const nextApprovalMode = this.resolveApprovalMode(input.approvalMode);
      const currentApprovalMode = normalizeAgentApprovalMode(grant.approvalMode);
      if (nextApprovalMode !== currentApprovalMode) {
        changedFields.push("approvalMode");
        if (compareAgentApprovalModes(nextApprovalMode, currentApprovalMode) > 0) widened = true;
        grant.approvalMode = nextApprovalMode;
      }
    }

    let ttlMs: number | undefined;
    let expiryChanged = false;
    if (input.expiresInDays !== undefined) {
      if (!Number.isFinite(Number(input.expiresInDays)) || Number(input.expiresInDays) <= 0) {
        throw new AgentGatewayError("GRANT_TTL_INVALID", "有效期天数必须是正整数。");
      }
      ttlMs = this.resolveGrantTtlMs(input.expiresInDays);
      const nextExpiresAt = now + ttlMs;
      const currentDays = Math.ceil((grant.expiresAt - now) / DAY_MS);
      const nextDays = Math.round(ttlMs / DAY_MS);
      if (nextDays !== currentDays) {
        changedFields.push("expiresInDays");
        if (nextExpiresAt > grant.expiresAt) widened = true;
        grant.expiresAt = nextExpiresAt;
        expiryChanged = true;
      }
    }

    if (!changedFields.length) {
      return { grant, widened: false, changedFields };
    }

    grant.version = (grant.version || 1) + 1;
    grant.updatedAt = now;
    grant.consentSnapshot = {
      ...(grant.consentSnapshot || {}),
      appScope: grant.appScope,
      tools: grant.toolScope?.tools || [],
      writeTools: grant.toolScope?.writeTools || [],
      riskCeiling: grant.riskCeiling,
      approvalMode: normalizeAgentApprovalMode(grant.approvalMode),
      fieldScope: grant.fieldScope,
      dataScope: grant.dataScope,
      expiresAt: grant.expiresAt,
      ...(ttlMs !== undefined ? { ttlMs } : {}),
    };
    await this.grantService.flushGrant(grant);
    if (expiryChanged) {
      await this.sessionService.updateExpiry(session.id, grant.expiresAt, now);
    }
    return { grant, widened, changedFields };
  }

  private async resolveUpdatedAppScope(
    input: AgentDelegationAppScope,
    context: { accountId: string },
  ): Promise<AgentDelegationAppScope> {
    if (input?.mode === "all_visible") {
      return { mode: "all_visible" };
    }
    if (input?.mode !== "selected") {
      throw new AgentGatewayError("GRANT_APP_DENIED", "应用范围只能是全部可见或指定应用。");
    }
    const appIds = Array.from(new Set(
      (input.appIds || []).map(id => String(id || "").trim()).filter(Boolean),
    ));
    if (!appIds.length) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "授权应用范围不能为空。");
    }
    const selectable = await this.appPermission.listSelectableApps(context.accountId);
    if (!selectable.length) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "暂时无法读取可授权应用列表，请稍后重试。");
    }
    const visibleIds = new Set(selectable.map(item => item.id));
    const unknownAppIds = appIds.filter(appId => !visibleIds.has(appId));
    if (unknownAppIds.length) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "选中应用不在当前账号可见范围内。", {
        details: { unknownAppIds },
      });
    }
    return { mode: "selected", appIds };
  }

  
  planAccess(input: {
    account: Account;
    scopes: ReadonlyArray<AgentGatewayScope>;
    narrowing?: AgentDelegationNarrowing;
  }): AgentAccessPlan {
    const isAdmin = isSystemAdminAccount(input.account);
    const scopes = normalizeAgentGatewayScopes(input.scopes);
    const config = this.configService.get();
    if (!isAdmin && scopes.some(scope => AGENT_GATEWAY_BUILDER_SCOPE_LIST.includes(scope))) {
      this.assertBuildEnabled(input.account);
    }
    const wantsWrite = isAgentGatewayWriteScopeRequested(scopes);
    if (wantsWrite) {
      if (!scopes.includes("app:data:read")) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "写入授权必须同时包含 app:data:read。");
      }
      if (!isAdmin) {
        this.assertWriteEnabled(input.account);
      }
    }
    const wantsData = isAgentGatewayDataScopeRequested(scopes);
    const wantsBuild = scopes.includes("app:build");
    const wantsGrant = wantsData || wantsBuild;
    const wantsTaskDecision = Array.isArray(input.narrowing?.tools)
      && input.narrowing!.tools!.includes(AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION);
    if (wantsTaskDecision) {
      if (!scopes.includes("app:data:read")) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "审批代办授权必须包含 app:data:read。");
      }
      this.assertTaskActionsEnabled(input.account);
    }
    const narrowing = this.normalizeNarrowing(input.narrowing, {
      write: wantsWrite,
      build: wantsBuild,
      task: wantsTaskDecision,
    });
    const grantTtlMs = this.resolveGrantTtlMs(narrowing.expiresInDays);
    const sessionTtlMs = wantsGrant ? grantTtlMs : config.refreshTokenTtlMs;
    const toolScope: AgentDelegationToolScope | null = wantsData
      ? {
        ...this.resolveToolScope(narrowing.tools),
        writeTools: wantsWrite ? this.resolveWriteToolScope(narrowing.writeTools) : [],
      }
      : null;
    return {
      isAdmin,
      scopes,
      narrowing,
      wantsWrite,
      wantsBuild,
      wantsTaskDecision,
      wantsGrant,
      toolScope,
      grantTtlMs,
      sessionTtlMs,
    };
  }

  
  async prepareAccess(input: PrepareAgentAccessInput): Promise<PreparedAgentAccess> {
    const now = input.now ?? Date.now();
    const plan = this.planAccess(input);
    const identity = this.resolveIdentity(input);
    if (!identity || !plan.wantsGrant) {
      return this.createAccess(plan, input, now);
    }
    return this.lock.acquire(`agent-access:${identity.key}`, async () => {
      const active = await this.listActiveAuthorizations(identity, now);
      return active.length
        ? this.replaceAccess(active[0], plan, input, now, active.slice(1))
        : this.createAccess(plan, input, now);
    });
  }

  
  async findExistingAuthorization(input: {
    principalAccountId: string;
    clientName: string;
    clientType: "oauth" | "token";
    redirectUri?: string;
    now?: number;
  }): Promise<ActiveAuthorization | null> {
    const identity = this.buildIdentity(
      input.principalAccountId,
      input.clientName,
      input.clientType,
      input.redirectUri,
    );
    return this.findActiveAuthorization(identity, input.now ?? Date.now());
  }

  private async createAccess(
    plan: AgentAccessPlan,
    input: PrepareAgentAccessInput,
    now: number,
  ): Promise<PreparedAgentAccess> {
    const session = await this.sessionService.create({
      principalAccountId: input.account.id,
      agentClientId: input.agentClientId,
      authMethod: input.authMethod,
      scopes: plan.scopes,
      ttlMs: plan.sessionTtlMs,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      now,
    });

    if (!plan.wantsGrant) {
      return {
        isAdmin: plan.isAdmin,
        session,
        grant: null,
        scopes: plan.scopes,
        toolScope: null,
      };
    }

    const toolScope: AgentDelegationToolScope = plan.toolScope ?? { tools: [] };
    const grant = await this.grantService.create({
      principalAccountId: input.account.id,
      agentClientId: input.agentClientId,
      sessionId: session.id,
      scopes: plan.scopes,
      appScope: plan.narrowing.appScope,
      toolScope,
      riskCeiling: plan.wantsWrite ? plan.narrowing.riskCeiling : undefined,
      approvalMode: plan.wantsWrite || plan.wantsBuild || plan.wantsTaskDecision
        ? plan.narrowing.approvalMode
        : undefined,
      ttlMs: plan.grantTtlMs,
      now,
    });
    await this.sessionService.attachGrant(session.id, grant.id, now);
    return {
      isAdmin: plan.isAdmin,
      session,
      grant,
      scopes: plan.scopes,
      toolScope,
    };
  }

  private async replaceAccess(
    existing: ActiveAuthorization,
    plan: AgentAccessPlan,
    input: PrepareAgentAccessInput,
    now: number,
    duplicates: ActiveAuthorization[] = [],
  ): Promise<PreparedAgentAccess> {
    const previous = this.snapshotGrant(existing.grant);
    const clientChanged = existing.session.agentClientId !== input.agentClientId;
    const contentUnchanged = !clientChanged && this.isGrantContentUnchanged(previous, plan);
    const session = clientChanged
      ? await this.sessionService.create({
        principalAccountId: input.account.id,
        agentClientId: input.agentClientId,
        authMethod: input.authMethod,
        scopes: plan.scopes,
        ttlMs: plan.sessionTtlMs,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        now,
      })
      : await this.sessionService.updateAuthorization(existing.session.id, {
        scopes: plan.scopes,
        expiresAt: now + plan.sessionTtlMs,
      }, now);

    let revokedTokens = 0;
    if (clientChanged) {
      revokedTokens = (await this.sessionService.revokeSupersededSession(existing.session.id, now)).revokedTokens;
    } else if (!contentUnchanged) {
      revokedTokens = await this.tokenService.revokeTokensByGrant(existing.grant.id, now);
    }

    const grant = await this.grantService.replaceContent(existing.grant, {
      agentClientId: input.agentClientId,
      sessionId: session.id,
      scopes: plan.scopes,
      appScope: plan.narrowing.appScope,
      toolScope: plan.toolScope ?? { tools: [], writeTools: [] },
      riskCeiling: plan.wantsWrite ? plan.narrowing.riskCeiling : undefined,
      approvalMode: plan.wantsWrite || plan.wantsBuild || plan.wantsTaskDecision
        ? plan.narrowing.approvalMode
        : undefined,
      ttlMs: plan.grantTtlMs,
      now,
    });
    await this.sessionService.attachGrant(session.id, grant.id, now);

    
    let revokedDuplicateAuthorizations = 0;
    for (const duplicate of duplicates) {
      if (duplicate.grant.id === grant.id) {
        await this.sessionService.revokeSupersededSession(duplicate.session.id, now);
      } else {
        revokedTokens += await this.tokenService.revokeTokensByGrant(duplicate.grant.id, now);
        await this.sessionService.revokeSupersededSession(duplicate.session.id, now);
        await this.grantService.revoke(duplicate.grant.id, input.account.id || "", now);
        await this.writeProposalService.cancelForGrant(duplicate.grant.id, "grant_revoked");
      }
      revokedDuplicateAuthorizations += 1;
    }

    return {
      isAdmin: plan.isAdmin,
      session,
      grant,
      scopes: plan.scopes,
      toolScope: grant.toolScope,
      replacement: {
        grantId: grant.id,
        previousSessionId: existing.session.id,
        previousClientId: existing.session.agentClientId,
        newSessionId: session.id,
        newClientId: input.agentClientId,
        clientChanged,
        revokedTokens,
        revokedDuplicateAuthorizations,
        widened: this.isReplacementWidened(previous, plan, now, existing.grant.consentSnapshot?.ttlMs),
        previous,
      },
    };
  }

  private resolveIdentity(input: PrepareAgentAccessInput): AgentAppIdentity | null {
    if (!input.clientName || !input.clientType) return null;
    return this.buildIdentity(
      input.account.id,
      input.clientName,
      input.clientType,
      input.clientRedirectUri,
    );
  }

  private buildIdentity(
    principalAccountId: string,
    clientName: string,
    clientType: "oauth" | "token",
    redirectUri?: string,
  ): AgentAppIdentity {
    const appName = resolveAgentAppName(clientName, redirectUri);
    return {
      key: `${principalAccountId}:${clientType}:${appName}`,
      principalAccountId,
      clientType,
      appName,
    };
  }

  
  private async listActiveAuthorizations(
    identity: AgentAppIdentity,
    now: number,
  ): Promise<ActiveAuthorization[]> {
    const sessions = await this.sessionService.list(identity.principalAccountId);
    const matches: ActiveAuthorization[] = [];
    for (const session of sessions) {
      if (!session.grantId || session.status !== "active" || session.revokedAt || session.expiresAt <= now) {
        continue;
      }
      const client = await this.tokenService.getClient(session.agentClientId);
      if (!client || client.clientType !== identity.clientType) continue;
      if (resolveAgentAppName(client.name, client.redirectUris?.[0]) !== identity.appName) continue;
      const grant = await this.grantService.getGrant(session.grantId);
      if (!grant || grant.status !== "active" || grant.revokedAt || grant.expiresAt <= now) continue;
      matches.push({ session, grant });
    }
    matches.sort((left, right) => (
      (right.session.lastSeenAt || 0) - (left.session.lastSeenAt || 0)
      || right.grant.updatedAt - left.grant.updatedAt
      || right.session.createdAt - left.session.createdAt
    ));
    return matches;
  }

  private async findActiveAuthorization(
    identity: AgentAppIdentity,
    now: number,
  ): Promise<ActiveAuthorization | null> {
    const matches = await this.listActiveAuthorizations(identity, now);
    return matches[0] || null;
  }

  private snapshotGrant(grant: AgentDelegationGrant): AgentGrantAuditSnapshot {
    return {
      scopes: [...(grant.scopes || [])],
      appScope: grant.appScope?.mode === "selected"
        ? { mode: "selected", appIds: [...grant.appScope.appIds] }
        : { mode: "all_visible" },
      tools: [...(grant.toolScope?.tools || [])],
      writeTools: [...(grant.toolScope?.writeTools || [])],
      riskCeiling: grant.riskCeiling || "L0",
      approvalMode: normalizeAgentApprovalMode(grant.approvalMode),
      expiresAt: grant.expiresAt,
    };
  }

  
  private isGrantContentUnchanged(previous: AgentGrantAuditSnapshot, plan: AgentAccessPlan): boolean {
    const wantsData = plan.scopes.some(scope => AGENT_GATEWAY_DATA_SCOPE_LIST.includes(scope));
    const nextScopes = wantsData
      ? plan.scopes.filter(scope => (
        AGENT_GATEWAY_DATA_SCOPE_LIST.includes(scope)
        || AGENT_GATEWAY_BUILDER_SCOPE_LIST.includes(scope)
      ))
      : plan.scopes;
    if (!sameStringSet(previous.scopes, nextScopes)) return false;
    if (!isSameAppScope(previous.appScope, plan.narrowing.appScope || { mode: "all_visible" as const })) return false;
    if (!sameStringSet(previous.tools, plan.toolScope?.tools || [])) return false;
    if (!sameStringSet(previous.writeTools, plan.wantsWrite ? plan.toolScope?.writeTools || [] : [])) return false;
    const nextRiskCeiling = plan.wantsWrite ? plan.narrowing.riskCeiling || "L1" : "L0";
    if (previous.riskCeiling !== nextRiskCeiling) return false;
    const nextApprovalMode = plan.wantsWrite || plan.wantsBuild || plan.wantsTaskDecision
      ? normalizeAgentApprovalMode(plan.narrowing.approvalMode)
      : AGENT_APPROVAL_MODE.ASK;
    return previous.approvalMode === nextApprovalMode;
  }

  private isReplacementWidened(
    previous: AgentGrantAuditSnapshot,
    plan: AgentAccessPlan,
    now: number,
    previousTtlMs?: number,
  ): boolean {
    if (plan.scopes.some(scope => !previous.scopes.includes(scope))) return true;
    const nextAppScope = plan.narrowing.appScope || { mode: "all_visible" as const };
    if (isAppScopeWidened(previous.appScope, nextAppScope)) return true;
    const nextTools = plan.toolScope?.tools || [];
    if (nextTools.some(tool => !previous.tools.includes(tool))) return true;
    if (previous.riskCeiling === "L1" && plan.narrowing.riskCeiling === "L2") return true;
    const nextMode = plan.narrowing.approvalMode || AGENT_APPROVAL_MODE.ASK;
    if (compareAgentApprovalModes(nextMode, previous.approvalMode) > 0) return true;
    if (typeof previousTtlMs === "number" && previousTtlMs > 0) {
      return plan.grantTtlMs > previousTtlMs;
    }
    return now + plan.grantTtlMs > previous.expiresAt;
  }

  
  async findReusableAccess(
    principalAccountId: string,
    agentClientId: string,
    scopes: ReadonlyArray<AgentGatewayScope>,
    now = Date.now(),
  ): Promise<{ session: AgentSession; grant: AgentDelegationGrant | null } | null> {
    const requested = normalizeAgentGatewayScopes(scopes);
    if (!requested.length) return null;
    const session = await this.sessionService.findActiveByClient(principalAccountId, agentClientId);
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    if (!requested.every(scope => (session.scopes || []).includes(scope))) return null;
    if (!session.grantId) {
      return { session, grant: null };
    }
    const grant = await this.grantService.getGrant(session.grantId);
    if (!grant
      || grant.status !== "active"
      || grant.revokedAt
      || grant.expiresAt <= now) {
      return null;
    }
    if (grant.principalAccountId !== principalAccountId || grant.agentClientId !== agentClientId) {
      return null;
    }
    if (!requested.every(scope => (grant.scopes || []).includes(scope))) return null;
    return { session, grant };
  }

  async listAuthorizations(principalAccountId: string): Promise<AgentAuthorizationView[]> {
    const sessions = await this.sessionService.list(principalAccountId);
    const grants = await this.grantService.list(principalAccountId);
    const grantsById = new Map(grants.map(grant => [grant.id, grant]));
    const currentSessionIds = new Set(grants.map(grant => grant.sessionId).filter(Boolean));
    return mergeAuthorizationSessions(sessions, currentSessionIds).map(session => ({
      session,
      grant: session.grantId ? grantsById.get(session.grantId) || null : null,
    }));
  }

  private async getOwnedSession(sessionId: string, principalAccountId: string): Promise<AgentSession> {
    const session = await this.sessionService.getSession(sessionId);
    if (!session || session.principalAccountId !== principalAccountId) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "授权会话不存在。");
    }
    return session;
  }

  private async getOwnedGrant(grantId: string, principalAccountId: string): Promise<AgentDelegationGrant> {
    const grant = await this.grantService.getGrant(grantId);
    if (!grant || grant.principalAccountId !== principalAccountId) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "数据读取授权不存在。");
    }
    return grant;
  }

  async revokeSession(
    sessionId: string,
    principalAccountId: string,
    reason = "self_revoked",
    revokedByAccountId = principalAccountId,
  ): Promise<AgentSession> {
    await this.getOwnedSession(sessionId, principalAccountId);
    const session = await this.sessionService.revoke(sessionId, revokedByAccountId, reason);
    if (session.grantId) {
      await this.writeProposalService.cancelForGrant(session.grantId, reason);
    }
    return session;
  }

  async revokeGrant(grantId: string, principalAccountId: string): Promise<AgentDelegationGrant> {
    await this.getOwnedGrant(grantId, principalAccountId);
    const grant = await this.grantService.revoke(grantId, principalAccountId);
    await this.writeProposalService.cancelForGrant(grantId, "grant_revoked");
    return grant;
  }

  async revokeAllForPrincipal(
    principalAccountId: string,
    revokedByAccountId: string,
    reason: string,
  ): Promise<number> {
    const grants = await this.grantService.list(principalAccountId);
    const count = await this.sessionService.revokeAllForPrincipal(principalAccountId, revokedByAccountId, reason);
    for (const grant of grants) {
      await this.writeProposalService.cancelForGrant(grant.id, reason);
    }
    return count;
  }
}

function mergeAuthorizationSessions(sessions: AgentSession[], currentSessionIds: Set<string>): AgentSession[] {
  const isBetter = (next: AgentSession, current: AgentSession) => {
    const nextIsCurrent = currentSessionIds.has(next.id);
    const currentIsCurrent = currentSessionIds.has(current.id);
    if (nextIsCurrent !== currentIsCurrent) {
      return nextIsCurrent;
    }
    return next.createdAt > current.createdAt;
  };
  const latestByGrant = new Map<string, AgentSession>();
  const standalone: AgentSession[] = [];
  for (const session of sessions) {
    if (!session.grantId) {
      standalone.push(session);
      continue;
    }
    const current = latestByGrant.get(session.grantId);
    if (!current || isBetter(session, current)) {
      latestByGrant.set(session.grantId, session);
    }
  }
  return [...standalone, ...latestByGrant.values()]
    .sort((left, right) => right.createdAt - left.createdAt);
}
