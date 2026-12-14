import { Injectable } from "@nestjs/common";
import {
  AGENT_GATEWAY_DATA_TOOL,
  AGENT_GATEWAY_SCOPE,
  type AgentExecutionSummary,
  type AgentGatewayDataToolName,
  type AgentGatewayRequestContext,
} from "@common/types/agentGateway";
import { isSystemAdminAccount } from "@common/types/account";
import type { Account } from "@common/types/account";
import { AGENT_GATEWAY_LOCAL_DATA_TOOL_NAMES } from "@common/utils/agentGateway";
import type { AiToolExecutionContext } from "@main/modules/ai/ai.types";
import { AiLocalToolService } from "@main/modules/ai/tools/local-tool.service";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentGrantService } from "./agent-grant.service";
import {
  projectAgentGetAppMemoryOutput,
  projectAgentReadAppDataOutput,
  projectAgentSearchAppsOutput,
  type AgentReadProjectionOptions,
} from "./agent-read-projection";
import { AgentSessionService } from "./agent-session.service";
import {
  AGENT_GATEWAY_DEFAULT_TRASH_READ_LIMIT,
  AGENT_GATEWAY_MAX_TRASH_READ_LIMIT,
} from "./agent-gateway.constants";

export type AgentReadInvocationResult = {
  result: Record<string, any>;
  permission: AgentExecutionSummary;
  warnings: Array<{ code: string; message: string; details?: Record<string, unknown> }>;
  redactedTextCount: number;
  appId?: string;
};

const READ_TOOL_NAMES = new Set<string>(AGENT_GATEWAY_LOCAL_DATA_TOOL_NAMES);

const uniqueIds = (values: any[]): string[] => Array.from(new Set(
  values.map(item => String(item || "").trim()).filter(Boolean),
));

@Injectable()
export class AgentReadCapabilityService {
  constructor(
    private readonly localToolService: AiLocalToolService,
    private readonly sessionService: AgentSessionService,
    private readonly grantService: AgentGrantService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly configService: AgentGatewayConfigService,
  ) {}

  async invoke(
    tool: AgentGatewayDataToolName,
    context: AgentGatewayRequestContext,
    input: Record<string, unknown> = {},
  ): Promise<AgentReadInvocationResult> {
    if (!READ_TOOL_NAMES.has(tool)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "该工具不属于数据读取能力。");
    }
    const { account, accountId, isAdmin, grant } = await this.resolveDataContext(context);
    this.grantService.assertToolAllowed(grant, tool);

    const executionContext = this.buildExecutionContext(account, accountId, isAdmin, grant, context);

    const appId = await this.assertAppAccess(tool, input, grant.appScope, executionContext);
    const allowedSourceIds = await this.resolveAllowedSourceIds(tool, input, appId, executionContext);
    this.assertRequestedSourcesAllowed(tool, input, allowedSourceIds);
    const normalizedInput = this.normalizeInput(tool, input);

    let output: any;
    try {
      output = await this.callLocalTool(tool, executionContext, normalizedInput);
    } catch (error) {
      throw this.normalizeToolError(error);
    }

    const safetyTokens = isAdmin
      ? { hiddenFieldTokens: [], internalTableTokens: [] }
      : await this.localToolService.resolveReadSafetyTokens(
        executionContext,
        this.resolveOutputAppIds(tool, output, appId),
      ).catch(() => ({ hiddenFieldTokens: [], internalTableTokens: [] }));
    const options: AgentReadProjectionOptions = {
      isAdmin,
      maxRows: this.configService.get().maxRowsPerRead,
      ...safetyTokens,
    };

    const projected = tool === AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS
      ? projectAgentSearchAppsOutput(output, options)
      : tool === AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY
        ? projectAgentGetAppMemoryOutput(output, options)
        : projectAgentReadAppDataOutput(output, options);

    return {
      result: {
        ...projected.value,
        permission: projected.permission,
        ...(projected.warnings.length ? { warnings: projected.warnings } : {}),
      },
      permission: projected.permission,
      warnings: projected.warnings,
      redactedTextCount: projected.redactedTextCount,
      ...(appId ? { appId } : {}),
    };
  }

  
  async authorizeDataRead(
    context: AgentGatewayRequestContext,
    tool: AgentGatewayDataToolName,
    input: { appId?: unknown } = {},
  ): Promise<{ account: Account; isAdmin: boolean }> {
    const { account, accountId, isAdmin, grant } = await this.resolveDataContext(context);
    this.grantService.assertToolAllowed(grant, tool);
    const appId = String(input.appId || "").trim();
    if (!appId) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "未指定可读取的应用。");
    }
    const executionContext = this.buildExecutionContext(account, accountId, isAdmin, grant, context);
    await this.assertAppAccess(tool, input, grant.appScope, executionContext);
    return { account, isAdmin };
  }

  private async resolveDataContext(context: AgentGatewayRequestContext) {
    this.assertReadContext(context);

    const now = Date.now();
    const account = await this.employeeAccess.loadEligibleAccount(context.principalAccountId);
    const accountId = String(account.id || "").trim();
    if (!accountId || accountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前读取缺少明确的账号上下文，已拒绝执行。");
    }
    const isAdmin = isSystemAdminAccount(account);
    if (!isAdmin) {
      this.employeeAccess.assertEmployeeAccessEnabled();
    }

    const session = await this.sessionService.getValidSession(context.sessionId, now);
    if (
      session.principalAccountId !== context.principalAccountId
      || session.agentClientId !== context.clientId
    ) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    const grant = await this.grantService.getValidGrant(
      context.grantId,
      context.principalAccountId,
      context.clientId,
      now,
    );
    if (grant.sessionId && grant.sessionId !== session.id) {
      throw new AgentGatewayError("GRANT_REVOKED", "数据读取授权与会话不匹配，请重新授权。");
    }
    if (!grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不包含数据读取权限。");
    }
    if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "访问令牌缺少数据读取权限。");
    }
    return { account, accountId, isAdmin, grant };
  }

  private buildExecutionContext(
    account: Account,
    accountId: string,
    isAdmin: boolean,
    grant: { appScope: { mode: "all_visible" } | { mode: "selected"; appIds: string[] } },
    context: AgentGatewayRequestContext,
  ): AiToolExecutionContext {
    return {
      accountId,
      accountName: String(account.realname || account.user || "").trim() || undefined,
      accountUser: account.user,
      accountIsAdmin: isAdmin,
      ...(grant.appScope.mode === "selected" ? { appScope: { appIds: [...grant.appScope.appIds] } } : {}),
      traceId: context.traceId,
    };
  }

  private assertReadContext(context: AgentGatewayRequestContext) {
    const principalAccountId = String(context.principalAccountId || "").trim();
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前读取缺少明确的账号上下文，已拒绝执行。");
    }
    if (String(context.runAsAccountId || "").trim() !== principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "读取执行主体必须与授权主体一致。");
    }
    if (context.runAsAccountType !== "human" || context.executionMode !== "interactive") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前读取缺少交互式人工执行上下文，已拒绝执行。");
    }
  }

  private async assertAppAccess(
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
    appScope: { mode: "all_visible" } | { mode: "selected"; appIds: string[] },
    context: AiToolExecutionContext,
  ): Promise<string | undefined> {
    if (tool === AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS) {
      return undefined;
    }
    const appId = String(input.appId || "").trim();
    if (!appId) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "未指定可读取的应用。");
    }
    if (appScope.mode === "selected" && !appScope.appIds.includes(appId)) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
        details: { appId },
      });
    }
    const apps = await this.localToolService.listAccessibleAppsForContext(context);
    if (!apps.some(app => String(app.id || "").trim() === appId)) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    return appId;
  }

  private async resolveAllowedSourceIds(
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
    appId: string | undefined,
    context: AiToolExecutionContext,
  ): Promise<Set<string> | null> {
    if (!appId || this.collectRequestedSourceIds(tool, input).length === 0) {
      return null;
    }
    const memory = await this.localToolService.getAppMemoryWithContext(context, {
      appId,
      level: "catalog",
    });
    return new Set(uniqueIds((memory?.sources || []).map(source => source.sourceId)));
  }

  private collectRequestedSourceIds(
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
  ): string[] {
    if (tool === AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY) {
      const focus = input.focus as { sourceIds?: unknown } | undefined;
      return uniqueIds(Array.isArray(focus?.sourceIds) ? focus!.sourceIds as any[] : []);
    }
    if (tool !== AGENT_GATEWAY_DATA_TOOL.READ_APP_DATA) {
      return [];
    }
    const targets = Array.isArray(input.targets) ? input.targets : [];
    const legacyTarget = input.target && typeof input.target === "object" ? [input.target] : [];
    return uniqueIds([...targets, ...legacyTarget].map((item: any) => item?.id));
  }

  private assertRequestedSourcesAllowed(
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
    allowedSourceIds: Set<string> | null,
  ) {
    if (!allowedSourceIds) return;
    const requested = this.collectRequestedSourceIds(tool, input);
    const denied = requested.filter(sourceId => !allowedSourceIds.has(sourceId));
    if (denied.length) {
      throw new AgentGatewayError("SOURCE_NOT_ALLOWED", "请求的数据源不在当前可读取范围内。", {
        details: { sourceIds: denied },
      });
    }
  }

  private normalizeInput(
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
  ): Record<string, any> {
    if (tool === AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS) {
      const query = typeof input.query === "string" ? input.query.trim() : "";
      const keywords = Array.isArray(input.keywords)
        ? input.keywords
        : query ? [query] : [];
      return {
        keywords,
        intent: input.intent,
        limit: input.limit,
        offset: input.offset,
      };
    }
    if (tool === AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY) {
      return {
        appId: input.appId,
        level: input.level,
        focus: input.focus,
      };
    }
    const normalized = { ...input };
    const maxRows = this.configService.get().maxRowsPerRead;
    const limit = Number(input.limit);
    if (String(input.mode || "").trim() === "trash") {
      const desired = Number.isFinite(limit) && limit > 0
        ? Math.floor(limit)
        : AGENT_GATEWAY_DEFAULT_TRASH_READ_LIMIT;
      normalized.limit = Math.min(desired, AGENT_GATEWAY_MAX_TRASH_READ_LIMIT, maxRows);
      return normalized;
    }
    if (Number.isFinite(limit) && limit > 0) {
      normalized.limit = Math.min(Math.floor(limit), maxRows);
    }
    return normalized;
  }

  private async callLocalTool(
    tool: AgentGatewayDataToolName,
    context: AiToolExecutionContext,
    input: Record<string, any>,
  ): Promise<any> {
    if (tool === AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS) {
      return await this.localToolService.searchAppsWithContext(context, input);
    }
    if (tool === AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY) {
      return await this.localToolService.getAppMemoryWithContext(context, input);
    }
    return await this.localToolService.readAppDataWithContext(context, input);
  }

  private resolveOutputAppIds(
    tool: AgentGatewayDataToolName,
    output: any,
    appId?: string,
  ): string[] {
    if (tool === AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS) {
      return uniqueIds((output?.apps || []).map((app: any) => app?.appId));
    }
    return uniqueIds([appId, output?.app?.appId, output?.resolved?.appId]);
  }

  private normalizeToolError(error: unknown): Error {
    if (error instanceof AgentGatewayError) {
      return error;
    }
    const candidate = error as {
      code?: string;
      name?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
    const code = String(candidate?.code || "").trim();
    const message = String(candidate?.message || "").trim() || "数据读取失败。";
    if (code === "ACCOUNT_CONTEXT_MISSING") {
      return new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", message, { details: candidate.details });
    }
    if (code === "FIELD_NOT_READABLE") {
      return new AgentGatewayError("FIELD_NOT_READABLE", message, { details: candidate.details });
    }
    if (code === "SOURCE_NOT_ALLOWED") {
      return new AgentGatewayError("SOURCE_NOT_ALLOWED", message, { details: candidate.details });
    }
    if (
      candidate?.name === "AiToolInputValidationError"
      || code.startsWith("READ_APP_DATA_")
      || code === "BATCH_EXECUTION_ALL_TARGETS_FAILED"
      || code === "BATCH_EXECUTION_REQUIRE_ALL_FAILED"
    ) {
      return new AgentGatewayError("PLAN_SCHEMA_INVALID", message, {
        details: { reason: code || "read_input_invalid", ...(candidate.details || {}) },
      });
    }
    if (message.includes("应用 ID") || message.includes("不在当前可访问范围")) {
      return new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "应用不存在或当前账号不可见。");
    }
    if (message.includes("数据源") && message.includes("权限")) {
      return new AgentGatewayError("SOURCE_NOT_ALLOWED", "请求的数据源不在当前可读取范围内。");
    }
    return error instanceof Error ? error : new Error(message);
  }
}
