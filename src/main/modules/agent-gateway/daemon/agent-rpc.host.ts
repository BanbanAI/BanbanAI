import { randomUUID } from "crypto";
import { AgentTokenService } from "../agent-token.service";
import { AgentGatewayConfigService } from "../agent-gateway-config.service";
import { Injectable, Logger, type Type } from "@nestjs/common";
import { AgentQuotaHost, type AgentPermitVerifier } from "./agent-quota.host";
import type { AgentQuotaScope } from "./agent-daemon.protocol";
import { isSystemAdminAccount } from "@common/types/account";
import { EntityManager } from "@mikro-orm/core";
import { ModuleRef } from "@nestjs/core";
import type { Account } from "@common/types/account";
import type { AgentGatewayRole, AgentGatewayScope } from "@common/types/agentGateway";
import { AgentAdminService } from "../agent-admin.service";
import { AgentAppBuilderService } from "../agent-app-builder.service";
import { AgentAppPermissionService } from "../agent-app-permission.service";
import { AgentAppRegistryService } from "../agent-app-registry.service";
import { AgentAppRuntimeVerifierService } from "../agent-app-runtime-verifier.service";
import { AgentAuditService } from "../agent-audit.service";
import { AgentEmployeeAccessService } from "../agent-employee-access.service";
import { AgentFileService } from "../agent-file.service";
import { AgentGatewayError } from "../agent-gateway.error";
import { AgentGrantService } from "../agent-grant.service";
import { AgentReadCapabilityService } from "../agent-read-capability.service";
import { AgentRecordInsightService } from "../agent-record-insight.service";
import { AgentRunService } from "../agent-run.service";
import { AgentSessionService } from "../agent-session.service";
import { AgentViewReadService } from "../agent-view-read.service";
import { AgentWriteCapabilityService } from "../agent-write-capability.service";
import { OrganizeCacheService } from "../../workbench/organize-cache.service";
import { AGENT_DAEMON_HOST_METHODS } from "./agent-daemon.host-methods";

const SERVICE_CLASSES: Record<string, Type<unknown>> = {
  builder: AgentAppBuilderService,
  runtimeVerifier: AgentAppRuntimeVerifierService,
  auditService: AgentAuditService,
  organizeCache: OrganizeCacheService,
  readCapability: AgentReadCapabilityService,
  runService: AgentRunService,
  writeCapability: AgentWriteCapabilityService,
  employeeAccess: AgentEmployeeAccessService,
  appPermission: AgentAppPermissionService,
  appRegistry: AgentAppRegistryService,
  recordInsight: AgentRecordInsightService,
  viewRead: AgentViewReadService,
  adminService: AgentAdminService,
  fileService: AgentFileService,
  sessionService: AgentSessionService,
  grantService: AgentGrantService,
};

@Injectable()
export class AgentRpcHost {
  private readonly logger = new Logger("AgentRpcHost");
  private readonly instances = new Map<string, unknown>();

  readonly quota: AgentQuotaHost;

  constructor(private readonly moduleRef: ModuleRef, em: EntityManager) {
    this.quota = new AgentQuotaHost(em, (id, attempt) => (this.getInstance("builder") as AgentAppBuilderService).executeRun(id, attempt));
    this.quota.setAccessChecker((scope, context) => this.assertScopeAccess(scope, context));
  }

  setPermitVerifier(verifier: AgentPermitVerifier | undefined): void {
    this.quota.setPermitVerifier(verifier);
  }

  private async assertScopeAccess(scope: AgentQuotaScope, context?: any): Promise<void> {
    if (!scope.principal || scope.accountId !== scope.principal) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "执行账号必须与授权主体一致。");
    }
    const employeeAccess = this.getInstance("employeeAccess") as AgentEmployeeAccessService;
    const account = await employeeAccess.loadEligibleAccount(scope.principal);
    const grantService = this.getInstance("grantService") as AgentGrantService;
    const sessionService = this.getInstance("sessionService") as AgentSessionService;
    let sessionId = "";
    let grantScopes: string[] = [];
    if (scope.grantId) {
      const grant = await grantService.getValidGrant(scope.grantId, scope.principal, scope.clientId);
      if (!grant.sessionId) {
        throw new AgentGatewayError("SESSION_REQUIRED", "授权未绑定有效会话，请重新授权。");
      }
      const session = await sessionService.getValidSession(grant.sessionId);
      if (session.principalAccountId !== scope.principal
        || session.agentClientId !== scope.clientId
        || session.grantId !== grant.id) {
        throw new AgentGatewayError("SESSION_REVOKED", "授权会话与当前身份不匹配，请重新授权。");
      }
      sessionId = session.id;
      grantScopes = [...(grant.scopes || [])];
    } else {
      if (!isSystemAdminAccount(account)) {
        throw new AgentGatewayError("GRANT_REQUIRED", "付费操作需要有效授权，请重新授权。");
      }
      const session = await sessionService.findActiveByClient(scope.principal, scope.clientId);
      if (!session || session.status !== "active" || session.revokedAt || session.expiresAt <= Date.now()) {
        throw new AgentGatewayError("SESSION_REQUIRED", "授权会话不可用，请重新授权。");
      }
      sessionId = session.id;
    }
    if (!context || typeof context !== "object") return;
    const requestedSessionId = String(context.sessionId || "");
    if (requestedSessionId && sessionId && requestedSessionId !== sessionId) {
      throw new AgentGatewayError("SESSION_REVOKED", "请求会话与授权会话不匹配，请重新授权。");
    }
    const requestedRunAs = String(context.runAsAccountId || context.principalAccountId || "");
    if (requestedRunAs !== scope.principal) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "执行账号必须与授权主体一致。");
    }
    if (!context.tokenId) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "缺少访问令牌上下文，请重新授权。");
    }
    const tokenService = this.moduleRef.get(AgentTokenService, { strict: false });
    const token = await tokenService.getTokenById(String(context.tokenId));
    if (!token || token.revokedAt || (token.expiresAt && token.expiresAt <= Date.now())) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌不可用，请重新授权。");
    }
    if (token.principalAccountId !== scope.principal
      || token.clientId !== scope.clientId
      || String(token.grantId || "") !== scope.grantId
      || (sessionId && String(token.sessionId || "") && String(token.sessionId) !== sessionId)) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌与当前授权不匹配，请重新授权。");
    }
    if (Array.isArray(context.scopes)) {
      const tokenScopes = token.scopes || [];
      if (context.scopes.some((item: unknown) => !tokenScopes.includes(String(item) as AgentGatewayScope))) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "请求权限超出访问令牌范围。");
      }
      // grant 只保存构建/数据域权限，token 还可能包含 app:admin / app:audit；仅校验 grant 管辖的 scope。
      const grantBoundScopes = new Set(["app:read", "app:build", "app:data:read", "app:data:write"]);
      if (grantScopes.length && context.scopes.some((item: unknown) => (
        grantBoundScopes.has(String(item)) && !grantScopes.includes(String(item))
      ))) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "请求权限超出当前授权。");
      }
    }
  }

  async call(service: string, method: string, args: unknown[], scope?: AgentQuotaScope): Promise<unknown> {
    return this.quota.call(scope, service, method, args, () => this.invoke(service, method, args));
  }

  private async invoke(service: string, method: string, args: unknown[]): Promise<unknown> {
    const allowed = Object.prototype.hasOwnProperty.call(AGENT_DAEMON_HOST_METHODS, service)
      ? AGENT_DAEMON_HOST_METHODS[service]
      : undefined;
    if (!allowed || !allowed.includes(method)) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `Agent 进程请求了未授权的宿主方法：${service}.${method}`);
    }
    const argv = Array.isArray(args) ? args : [];
    if (service === "access" && method === "authorize") {
      const config = this.moduleRef.get(AgentGatewayConfigService, { strict: false }).get();
      if (!config.enabled || argv.length !== 1 || typeof argv[0] !== "string" || !argv[0] || argv[0].length > 8192) {
        throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
      }
      const verified = await this.moduleRef.get(AgentTokenService, { strict: false }).verifyToken(argv[0], { tokenType: "access" });
      const { tokenId, clientId, principalAccountId, runAsAccountId, sessionId, grantId, scopes, tokenType,
        executionMode, runAsAccountType, riskLevel, approvalMode } = verified;
      return { context: { tokenId, clientId, principalAccountId, runAsAccountId, sessionId, grantId, scopes, tokenType,
        executionMode, runAsAccountType, riskLevel, approvalMode, traceId: randomUUID() }, config };
    }
    if (service === "employeeAccess" && method === "loadEligibleAccountSnapshot") {
      const employeeAccess = this.getInstance("employeeAccess") as AgentEmployeeAccessService;
      const account = await employeeAccess.loadEligibleAccount(String(argv[0] || ""));
      return { account, flags: this.buildAccountFlags(employeeAccess, account) };
    }
    if (service === "employeeAccess" && method === "resolveRole") {
      const employeeAccess = this.getInstance("employeeAccess") as AgentEmployeeAccessService;
      const result = await employeeAccess.resolveRole(
        String(argv[0] || ""),
        (Array.isArray(argv[1]) ? argv[1] : []) as AgentGatewayScope[],
      );
      return { ...result, flags: this.buildAccountFlags(employeeAccess, result.account) };
    }
    if (service === "runService" && method === "completeReadRun") {
      const runService = this.getInstance("runService") as AgentRunService;
      const runRef = argv[0] as { id?: unknown } | undefined;
      const runId = runRef && typeof runRef.id === "string" ? runRef.id : "";
      const managedRun = runId ? await runService.getRun(runId) : null;
      if (!managedRun) {
        throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "运行记录不可用。", {
          details: { runId },
        });
      }
      return await runService.completeReadRun(managedRun, argv[1] as never);
    }
    const instance = this.getInstance(service);
    const target = (instance as Record<string, unknown>)[method];
    if (typeof target !== "function") {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `宿主服务缺少方法：${service}.${method}`);
    }
    return await (target as (...callArgs: unknown[]) => unknown).apply(instance, argv);
  }

  private buildAccountFlags(employeeAccess: AgentEmployeeAccessService, account: Account) {
    return {
      isWriteEnabled: employeeAccess.isWriteEnabled(account),
      isBuildEnabled: employeeAccess.isBuildEnabled(account),
      isTaskActionsEnabled: employeeAccess.isTaskActionsEnabled(account),
    };
  }

  private getInstance(service: string): unknown {
    const cached = this.instances.get(service);
    if (cached) return cached;
    const ctor = SERVICE_CLASSES[service];
    if (!ctor) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `未知的宿主服务：${service}`);
    }
    let instance: unknown;
    try {
      instance = this.moduleRef.get(ctor, { strict: false });
    } catch (error) {
      this.logger.warn(`resolve host service failed: ${service}`, error);
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `宿主服务不可用：${service}`);
    }
    this.instances.set(service, instance);
    return instance;
  }
}