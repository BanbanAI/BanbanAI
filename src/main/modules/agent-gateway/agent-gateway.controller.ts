import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Request, Response } from "express";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_SCOPE,
  AGENT_GATEWAY_TASK_TOOL,
  AGENT_RUN_KIND,
  type AgentApprovalMode,
  type AgentDelegationAppScope,
  type AgentGatewayIgnoredScope,
  type AgentGatewayRequestContext,
  type AgentGatewayScope,
  type AgentGatewayWriteRiskLevel,
  type AgentRunEvent,
} from "@common/types/agentGateway";
import {
  AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES,
  compareAgentApprovalModes,
  hasAgentGatewayScopes,
  isAgentGatewayWriteScopeRequested,
  normalizeAgentApprovalMode,
  resolveAgentGatewayDefaultScopes,
} from "@common/utils/agentGateway";
import { AGENT_GATEWAY_GRANTABLE_TOOL_OPTIONS } from "@common/utils/agentGatewayToolCatalog";
import { NoLocalAuthGuard } from "../auth/guards/local-auth.guard";
import { resolveAgentAppKey } from "./agent-app-identity";
import { AgentAuditService } from "./agent-audit.service";
import { AgentAppBuilderService } from "./agent-app-builder.service";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import {
  AgentEmployeeAccessService,
  type AgentAuthorizationUpdateInput,
  type AgentDelegationNarrowing,
} from "./agent-employee-access.service";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentGatewayTestDataService } from "./agent-gateway-test-data.service";
import { getGatewayOAuthBaseUrl, getGatewayPublicBaseUrl, isLocalGatewayRequest } from "./agent-gateway-url";
import { AgentOAuthService } from "./agent-oauth.service";
import { AgentRunEventService } from "./agent-run-event.service";
import { AgentRunService } from "./agent-run.service";
import { AgentScopes } from "./agent-scope.decorator";
import type { AgentAudit, AgentRun } from "./entities";
import { AgentTempFileService } from "./agent-temp-file.service";
import { AgentDaemonManager } from "./daemon/agent-daemon.manager";
import { AgentWriteCapabilityService } from "./agent-write-capability.service";
import { AgentGatewayAdminOrTokenGuard, AgentGatewayUserOrTokenGuard } from "./agent-gateway-admin-or-token.guard";
import { agentGatewayErrorToHttpException, AgentGatewayAuthGuard } from "./agent-token.guard";
import { AgentTokenService } from "./agent-token.service";
import { AgentUsageService } from "./agent-usage.service";

type AgentRequest = Request & { account?: Account };

const firstValue = (value: unknown): string => {
  if (Array.isArray(value)) return String(value[0] ?? "");
  return value === undefined || value === null ? "" : String(value);
};

const escapeHtml = (value: string): string => (
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
);

const formatConsentTime = (value?: number | null): string => (
  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "未使用"
);

const formatConsentDate = (value: number): string => {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
};

const describeRedirectTargets = (uris: string[]): string => (
  Array.from(new Set(uris.map(uri => {
    try {
      const parsed = new URL(uri);
      return parsed.host || parsed.protocol;
    } catch {
      return "invalid";
    }
  }))).join(",")
);


const OAUTH_NARROWING_QUERY_KEYS = [
  "narrowed",
  "app_scope",
  "app_ids",
  "tools",
  "write_tools",
  "risk_ceiling",
  "approval_mode",
  "expires_in_days",
];

const parseScopes = (value: unknown): AgentGatewayScope[] => (
  firstValue(value)
    .split(/\s+/)
    .map(item => item.trim())
    .filter(Boolean) as AgentGatewayScope[]
);

const parseList = (value: unknown): string[] => (
  (Array.isArray(value) ? value : [value])
    .flatMap(item => String(item ?? "").split(","))
    .map(item => item.trim())
    .filter(Boolean)
);

const readNarrowing = (
  read: (key: string) => unknown,
  options: { advanced?: boolean } = {},
): AgentDelegationNarrowing => {
  const appMode = firstValue(read("app_scope") || read("appScope"));
  const appIds = parseList(read("app_ids") || read("appIds"));
  const tools = parseList(read("tools"));
  const writeTools = parseList(read("write_tools") || read("writeTools"));
  const riskCeiling = firstValue(read("risk_ceiling") || read("riskCeiling"));
  const approvalMode = firstValue(read("approval_mode") || read("approvalMode"));
  const days = Number(firstValue(read("expires_in_days") || read("expiresInDays")));
  return {
    appScope: appMode === "selected"
      ? { mode: "selected", appIds }
      : appMode === "all_visible" ? { mode: "all_visible" } : undefined,
    
    tools: tools.length ? tools : options.advanced ? [] : undefined,
    writeTools: writeTools.length ? writeTools : undefined,
    riskCeiling: riskCeiling === "L1" || riskCeiling === "L2" ? riskCeiling : undefined,
    approvalMode: approvalMode ? approvalMode as AgentApprovalMode : undefined,
    expiresInDays: Number.isFinite(days) && days > 0 ? days : undefined,
  };
};

const DAY_MS = 24 * 60 * 60 * 1000;

const OAUTH_ERROR_CODE: Partial<Record<string, string>> = {
  AUTH_CLIENT_REVOKED: "invalid_client",
  AUTH_TOKEN_INVALID: "invalid_grant",
  AUTH_TOKEN_EXPIRED: "invalid_grant",
  AUTH_TOKEN_REVOKED: "invalid_grant",
  AUTH_SCOPE_DENIED: "invalid_scope",
  AUTH_PRINCIPAL_DENIED: "access_denied",
};

const getOAuthErrorStatus = (oauthError: string, error: AgentGatewayError): number => {
  if (oauthError === "invalid_client") return 401;
  return error.statusCode === 403 ? 403 : 400;
};

@Controller()
export class AgentGatewayController {
  private readonly logger = new Logger("AgentGatewayController");

  constructor(
    private readonly oauthService: AgentOAuthService,
    private readonly tokenService: AgentTokenService,
    private readonly runService: AgentRunService,
    private readonly runEventService: AgentRunEventService,
    private readonly builder: AgentAppBuilderService,
    private readonly auditService: AgentAuditService,
    private readonly configService: AgentGatewayConfigService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly daemon: AgentDaemonManager,
    private readonly writeCapability: AgentWriteCapabilityService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly testDataService: AgentGatewayTestDataService,
    private readonly tempFileService: AgentTempFileService,
    private readonly usageService: AgentUsageService,
  ) {}

  private getAdminAccount(req: AgentRequest): Account {
    if (!req.account) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录管理员账号。");
    }
    if (!isSystemAdminAccount(req.account) || req.account.resigned) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "只有系统管理员可以管理 Agent 接入。");
    }
    return req.account;
  }

  private serializeRun(run: AgentRun, operationCount?: number) {
    return {
      runId: run.id,
      kind: run.kind,
      appId: run.appId || null,
      status: run.status,
      currentStep: run.currentStep || null,
      attempt: run.attempt,
      idempotencyKey: run.idempotencyKey,
      error: run.error,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      completedAt: run.completedAt || null,
      ...(operationCount === undefined ? {} : { operationCount }),
    };
  }

  private async serializeRuns(runs: AgentRun[], auditScope: { principalAccountId?: string; agentClientIds?: string[] } = {}) {
    const counts = await this.auditService.countByRunIds(runs.map(run => run.id), auditScope);
    return runs.map(run => this.serializeRun(run, counts[run.id] || 0));
  }

  private async serializeAuditRows(records: AgentAudit[]) {
    const runs = await this.runService.findSummariesByIds(records.map(record => record.runId));
    const runMap = new Map(runs.map(run => [run.id, run]));
    return records.map(record => {
      const run = record.runId ? runMap.get(record.runId) : undefined;
      return {
        ...this.serializeAudit(record),
        runKind: run?.kind || null,
        runCreatedAt: run?.createdAt || null,
      };
    });
  }

  private serializeAudit(record: AgentAudit) {
    return {
      id: record.id,
      accountId: record.accountId,
      agentClientId: record.agentClientId,
      tokenId: record.tokenId,
      runId: record.runId,
      toolName: record.toolName,
      appId: record.appId,
      planHash: record.planHash,
      resultStatus: record.resultStatus,
      errorCode: record.errorCode,
      durationMs: record.durationMs,
      ip: record.ip,
      inputSummary: record.inputSummary,
      createdAt: record.createdAt,
    };
  }

  private sendOAuthError(res: Response, error: unknown, fallback = "invalid_request") {
    if (error instanceof AgentGatewayError) {
      const oauthError = OAUTH_ERROR_CODE[error.code] || fallback;
      res.status(getOAuthErrorStatus(oauthError, error)).json({
        error: oauthError,
        error_description: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
      return;
    }
    this.logger.warn(`oauth error: ${error instanceof Error ? error.message : String(error)}`);
    res.status(500).json({ error: "server_error", error_description: "授权服务暂时不可用。" });
  }

  private renderPage(res: Response, status: number, title: string, body: string, cardWidth = 560) {
    res.status(status).type("html").send(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f5f6f8; color: #1f2329; font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; }
  .card { width: min(${cardWidth}px, 94vw); padding: 28px; background: #fff; border-radius: 12px; box-shadow: 0 8px 28px rgba(15, 23, 42, .08); }
  h1 { margin: 0 0 8px; font-size: 20px; }
  p { margin: 0 0 16px; color: #646a73; }
  ul { margin: 0 0 16px; padding-left: 20px; color: #646a73; }
  li { margin-bottom: 4px; }
  label { display: block; margin-bottom: 12px; }
  input { width: 100%; box-sizing: border-box; height: 36px; margin-top: 6px; padding: 0 10px; border: 1px solid #d0d3d6; border-radius: 6px; }
  .field { margin-bottom: 16px; }
  .field-label { display: block; margin-bottom: 6px; font-weight: 600; color: #1f2329; }
  .app-tools { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .app-tools .app-search { flex: 1; margin-top: 0; }
  .app-tools button.link { width: auto; height: auto; padding: 0; border: 0; background: none; color: #3370ff; font-size: 13px; line-height: 1.6; }
  .app-tools .hint { margin: 0; white-space: nowrap; }
  .app-list { max-height: 240px; overflow-y: auto; border: 1px solid #e5e6eb; border-radius: 8px; padding: 4px 12px; }
  .app-item { display: flex; align-items: center; gap: 8px; margin: 0; padding: 8px 0; border-bottom: 1px solid #f2f3f5; color: #1f2329; }
  .app-item:last-child { border-bottom: 0; }
  .app-item input { width: auto; height: auto; margin: 0; }
  .app-item[hidden] { display: none; }
  .hint { margin: 0 0 12px; color: #8f959e; font-size: 13px; }
  .section-label { margin: 20px 0 8px; font-weight: 600; color: #1f2329; }
  .grant-summary { margin: 6px 0 14px; padding: 10px 12px; border-radius: 8px; background: #f5f6f8; font-size: 13px; }
  .grant-summary div { display: flex; gap: 10px; padding: 2px 0; }
  .grant-summary span { flex: 0 0 64px; color: #8f959e; }
  .grant-summary strong { color: #1f2329; font-weight: 600; }
  button, .button { display: inline-block; width: 100%; box-sizing: border-box; height: 38px; border: 0; border-radius: 6px;
    background: #3370ff; color: #fff; font-size: 14px; text-align: center; line-height: 38px; cursor: pointer; text-decoration: none; }
  .meta { margin: 0 0 16px; padding: 12px; background: #f5f6f8; border-radius: 8px; word-break: break-all; }
  .error { min-height: 20px; margin: 8px 0 0; color: #d83931; }
  details { margin: 16px 0; }
  summary { cursor: pointer; color: #3370ff; }
  select { width: 100%; box-sizing: border-box; height: 36px; margin-top: 6px; padding: 0 10px; border: 1px solid #d0d3d6; border-radius: 6px; }
  .tools { margin-bottom: 12px; color: #646a73; }
  .inline { display: inline-flex; align-items: center; gap: 4px; width: auto; margin: 4px 12px 0 0; color: #1f2329; }
  .inline input { width: auto; height: auto; margin: 0; }
  .inline[hidden] { display: none; }
  .expires-field { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-bottom: 12px; }
  .expires-field .field-label { margin-bottom: 0; }
  .expires-field input { width: 96px; margin-top: 0; }
  .expires-field .hint { flex: 1 1 260px; margin: 0; }
  .cancel { display: block; margin-top: 10px; color: #646a73; text-align: center; text-decoration: none; }
  .account { display: flex; align-items: center; gap: 8px; }
  .account a { color: #3370ff; text-decoration: none; }
</style>
</head>
<body><div class="card">${body}</div></body>
</html>`);
  }

  private renderLoginPage(res: Response, returnUrl: string) {
    this.renderPage(res, 401, "登录斑斑", `
<h1>登录斑斑</h1>
<p>请登录斑斑工作台账号进行授权请求确认。</p>
<form id="login-form">
  <label>账号<input id="username" autocomplete="username" autocapitalize="off" /></label>
  <label>密码<input id="password" type="password" autocomplete="current-password" /></label>
  <button type="submit">登录并继续</button>
  <p class="error" id="login-error"></p>
</form>
<script>
  const form = document.getElementById('login-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = document.getElementById('login-error');
    error.textContent = '';
    try {
      const response = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          username: document.getElementById('username').value,
          password: document.getElementById('password').value,
        }),
      });
      if (!response.ok) {
        error.textContent = '账号或密码错误。';
        return;
      }
      location.href = ${JSON.stringify(returnUrl)};
    } catch (e) {
      error.textContent = '登录请求失败，请重试。';
    }
  });
</script>`);
  }

  private renderConsentPage(
    res: Response,
    input: {
      clientName: string;
      scopes: AgentGatewayScope[];
      ignoredScopes: AgentGatewayIgnoredScope[];
      isAdmin: boolean;
      accountLabel: string;
      selectableApps: Array<{ id: string; name: string }>;
      expiresInDays: number;
      maxExpiresInDays: number;
      wantsWrite: boolean;
      taskActionsEnabled: boolean;
      approvalMode: AgentApprovalMode;
      approvalModesEnabled: boolean;
      maxApprovalMode: AgentApprovalMode;
      allowWriteOptIn?: boolean;
      existingAuthorization?: {
        clientName: string;
        lastSeenAt: number | null;
        createdAt: number;
      } | null;
      confirmUrl: string;
      cancelUrl: string;
      hiddenFields: Array<[string, string]>;
      formAction: string;
    },
  ) {
    const scopeLabels: Record<AgentGatewayScope, string> = {
      "app:read": "查看应用列表、运行状态和可用能力",
      "app:build": input.isAdmin
        ? "创建应用，并编辑表单和页面"
        : "编辑你有权限的应用",
      "app:data:read": "查看你有权限的应用里的数据和待办",
      "app:data:write": "在你可访问的应用里新增或修改数据（应用范围与写入范围由下方决定）",
      "app:admin": "查看组织架构，并维护成员、部门与角色",
      "app:audit": "查询登录、组织与应用的操作记录",
    };
    const includesData = input.scopes.some(scope => scope.startsWith("app:data:"));
    const wantsBuild = input.scopes.includes("app:build");
    const taskCapable = includesData && input.taskActionsEnabled;
    const modeCapable = input.wantsWrite || wantsBuild || taskCapable;
    const toolOptions: Array<[string, string, boolean]> = AGENT_GATEWAY_GRANTABLE_TOOL_OPTIONS
      .filter(option => option.name !== AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION)
      .map(option => [
        option.name,
        option.label,
        AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES.includes(option.name),
      ] as [string, string, boolean]);
    
    const taskToolField = taskCapable ? `
    <div class="tools">
      <span class="field-label">允许审批待办</span>
      <label class="inline"><input type="checkbox" name="tools" value="${AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION}" /> 代为处理当前账号的待办</label>
    </div>
    <p class="hint">默认不勾选。勾选后，AI Agent 可代你同意、驳回、转交、催办或撤销待办；审核方式见下方。</p>` : "";
    const appListHtml = input.selectableApps.length ? `
      <div class="app-tools">
        <input class="app-search" type="search" placeholder="搜索应用名称" />
        <button type="button" class="link" data-app-select-all>全选</button>
        <button type="button" class="link" data-app-clear>清空</button>
        <span class="hint">已选 <b data-app-count>${input.selectableApps.length}</b> 个</span>
      </div>
      <div class="app-list">${input.selectableApps.map(app => `
        <label class="app-item" data-app-name="${escapeHtml(app.name.toLowerCase())}">
          <input type="checkbox" name="app_ids" value="${escapeHtml(app.id)}" checked />
          <span>${escapeHtml(app.name)}</span>
        </label>`).join("")}
      </div>
      <p class="error" data-app-error hidden>请至少选择一个应用。</p>` : `
      <label>应用 ID（逗号分隔）
        <input name="app_ids" placeholder="应用 ID 列表" disabled />
      </label>`;
    const appPicker = `<div class="field">
      <span class="field-label">可访问的应用</span>
      <label class="inline"><input type="radio" name="app_scope" value="all_visible" checked /> 全部可访问的应用（含以后新建）</label>
      <label class="inline"><input type="radio" name="app_scope" value="selected" /> 指定应用</label>
      <div class="app-picker" data-app-picker hidden>${appListHtml}</div>
    </div>`;
    
    const approvalModeOptions: Array<[AgentApprovalMode, string]> = [
      [AGENT_APPROVAL_MODE.ASK, "每次都要我确认（默认）"],
      [AGENT_APPROVAL_MODE.AUTO, "自动确认"],
      [AGENT_APPROVAL_MODE.FULL, "无需确认"],
    ];
    const approvalModeSummaryLabel: Record<AgentApprovalMode, string> = {
      [AGENT_APPROVAL_MODE.ASK]: "每次都要我确认",
      [AGENT_APPROVAL_MODE.AUTO]: "自动确认",
      [AGENT_APPROVAL_MODE.FULL]: "无需确认",
    };
    
    const writeAutoHint = wantsBuild
      ? "自动确认：创建、修改应用，新增、修改数据都直接执行，删除、回收站恢复和批量操作数据仍需在工作台确认"
      : "自动确认：新增、修改数据都直接执行，删除、回收站恢复和批量操作数据仍需在工作台确认";
    const writeApprovalModeHintText: Record<AgentApprovalMode, string> = {
      [AGENT_APPROVAL_MODE.ASK]: "每次都要我确认：除了查看和读取，其他操作都需要在工作台确认",
      [AGENT_APPROVAL_MODE.AUTO]: writeAutoHint,
      [AGENT_APPROVAL_MODE.FULL]: "无需确认：新增、修改、删除、回收站恢复和批量操作数据都直接执行，单批超过 50 条仍需确认，删除应用、权限管理和发布仍需确认",
    };
    const nonWriteApprovalModeHintText: Partial<Record<AgentApprovalMode, string>> = wantsBuild
      ? {
        [AGENT_APPROVAL_MODE.ASK]: "每次都要我确认：除了查看和读取，其他操作都需要在工作台确认",
        [AGENT_APPROVAL_MODE.AUTO]: "自动确认：修改直接执行，权限管理和发布仍需确认",
      }
      : {
        [AGENT_APPROVAL_MODE.ASK]: "每次都要我确认：除了查看和读取，其他操作都需要在工作台确认",
        [AGENT_APPROVAL_MODE.AUTO]: "自动确认：自动处理待办，权限管理和发布仍需确认",
      };
    const allowedApprovalModes = input.approvalModesEnabled
      ? approvalModeOptions.filter(([mode]) => compareAgentApprovalModes(mode, input.maxApprovalMode) <= 0)
      : approvalModeOptions.filter(([mode]) => mode === AGENT_APPROVAL_MODE.ASK);
    
    const fullModeRenderable = input.wantsWrite
      && allowedApprovalModes.some(([mode]) => mode === AGENT_APPROVAL_MODE.FULL);
    const initialApprovalModes = allowedApprovalModes.filter(([mode]) => mode !== AGENT_APPROVAL_MODE.FULL);
    const effectiveApprovalMode = initialApprovalModes.some(([mode]) => mode === input.approvalMode)
      ? input.approvalMode
      : initialApprovalModes.some(([mode]) => mode === AGENT_APPROVAL_MODE.AUTO)
        ? AGENT_APPROVAL_MODE.AUTO
        : AGENT_APPROVAL_MODE.ASK;
    const joinApprovalHints = (texts: Partial<Record<AgentApprovalMode, string>>) => (
      initialApprovalModes.map(([mode]) => texts[mode]).filter(Boolean).join("；")
    );
    const defaultApprovalHint = joinApprovalHints(nonWriteApprovalModeHintText);
    const writeApprovalHint = joinApprovalHints(writeApprovalModeHintText);
    const fullHintText = fullModeRenderable ? writeApprovalModeHintText[AGENT_APPROVAL_MODE.FULL] : undefined;
    const initialApprovalHint = input.wantsWrite ? writeApprovalHint : defaultApprovalHint;
    
    const hintToggleAttributes = input.allowWriteOptIn
      ? ` data-default-hint="${escapeHtml(defaultApprovalHint)}" data-write-hint="${escapeHtml(writeApprovalHint)}"`
      : "";
    const approvalHintHtml = initialApprovalModes.length > 1
      ? `<p class="hint" data-approval-hint${hintToggleAttributes}><span data-approval-hint-text>${escapeHtml(initialApprovalHint)}</span>${fullHintText ? `<span data-approval-full-hint hidden>；${escapeHtml(fullHintText)}</span>` : ""}。</p>`
      : "";
    
    const taskDecisionHintHtml = taskCapable && initialApprovalModes.length > 1
      ? `<p class="hint" data-task-decision-hint hidden>审批待办只在“每次都要我确认”时需要进工作台；自动确认和无需确认下直接执行。</p>`
      : "";
    const approvalModeFields = modeCapable ? `
    <div class="tools">
      <span class="field-label">审核方式</span>
      ${initialApprovalModes.map(([mode, label]) => `<label class="inline"><input type="radio" name="approval_mode" value="${mode}"${mode === effectiveApprovalMode ? " checked" : ""} /> ${label}</label>`).join("")}${fullModeRenderable ? `<label class="inline" data-approval-full hidden><input type="radio" name="approval_mode" value="${AGENT_APPROVAL_MODE.FULL}" disabled /> ${approvalModeSummaryLabel[AGENT_APPROVAL_MODE.FULL]}</label>` : ""}
    </div>
    ${approvalHintHtml}
    ${taskDecisionHintHtml}
    ${input.approvalModesEnabled ? "" : `<p class="hint">当前部署只支持“每次都要我确认”。</p>`}` : "";
    const writeFields = input.wantsWrite ? `
    <div class="tools" data-write-range>
      <span class="field-label">写入范围</span>
      <label class="inline"><input type="radio" name="risk_ceiling" value="L1" checked /> 仅新增数据</label>
      <label class="inline"><input type="radio" name="risk_ceiling" value="L2" /> 可新增、修改、删除、恢复和批量修改已有数据</label>
    </div>` : "";
    
    const writeOptInHint = input.wantsWrite
      ? "已含写入，取消勾选会去掉这项权限；风险上限和审核方式见下方。"
      : "默认不勾选，勾选后本次按写入授权处理：风险上限默认仅新增，审核方式见下方。";
    const writeOptInField = input.allowWriteOptIn ? `
    <div class="tools">
      <span class="field-label">允许写入数据</span>
      <label class="inline"><input type="checkbox" name="allow_write" value="1"${input.wantsWrite ? " checked" : ""} /> 允许新增或修改数据</label>
    </div>
    <p class="hint">${writeOptInHint}</p>` : "";
    const expiresField = `
    <div class="expires-field">
      <span class="field-label">有效期（天）</span>
      <input name="expires_in_days" type="number" min="1" max="${input.maxExpiresInDays}" value="${input.expiresInDays}" />
      <span class="hint">最多 ${input.maxExpiresInDays} 天；登录后自动顺延，有效期内重连沿用本次授权、不再重复确认；撤销或到期后需重新授权。</span>
    </div>`;
    
    const summaryRows: Array<[string, string]> = [
      ["可访问", "全部可访问的应用（含以后新建）"],
    ];
    if (includesData) {
      summaryRows.push(["读操作", `${toolOptions.filter(([, , checked]) => checked).length} 项`]);
    }
    if (input.wantsWrite) summaryRows.push(["写入", "仅新增数据"]);
    if (taskCapable) summaryRows.push(["代办", "不代处理"]);
    if (modeCapable) summaryRows.push(["审核方式", approvalModeSummaryLabel[effectiveApprovalMode]]);
    summaryRows.push(["有效期", `${input.expiresInDays} 天（至 ${formatConsentDate(Date.now() + input.expiresInDays * DAY_MS)}）`]);
    const summaryHtml = summaryRows
      .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`)
      .join("");
    const advanced = includesData ? `
<details open>
  <summary>${input.wantsWrite ? "授权范围" : "可选：限制应用、操作和有效期"}</summary>
  <form method="get" action="${escapeHtml(input.formAction)}" data-app-form>
    ${input.hiddenFields.map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}" />`).join("")}
    <input type="hidden" name="narrowed" value="1" />
    ${appPicker}${taskToolField}${writeOptInField}${writeFields}${approvalModeFields}
    <div class="tools">
      <span class="field-label">允许读取数据</span>
      ${toolOptions.map(([value, label, checked]) => `<label class="inline"><input type="checkbox" name="tools" value="${value}"${checked ? " checked" : ""} /> ${label}</label>`).join("")}
    </div>
    ${expiresField}
    <div class="tools">
      <span class="field-label">本次将授予</span>
      <div class="grant-summary" data-grant-summary>${summaryHtml}</div>
    </div>
    <button type="submit">同意并继续</button>
  </form>
</details>` : "";
    const buildAdvanced = wantsBuild && !includesData && !input.wantsWrite ? `
<details open>
  <summary>设置它可以编辑哪些应用、如何确认</summary>
  <form method="get" action="${escapeHtml(input.formAction)}" data-app-form>
    ${input.hiddenFields.map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}" />`).join("")}
    ${appPicker}
    ${approvalModeFields}
    ${expiresField}
    <div class="tools">
      <span class="field-label">本次将授予</span>
      <div class="grant-summary" data-grant-summary>${summaryHtml}</div>
    </div>
    <button type="submit">同意并继续</button>
  </form>
</details>` : "";
    const hasRangeForm = includesData || (wantsBuild && !input.wantsWrite);
    const hasAdminScope = input.scopes.includes(AGENT_GATEWAY_SCOPE.ADMIN);
    const existingHtml = input.existingAuthorization ? `
<div class="existing-authorization">
  <p><strong>你已有 ${escapeHtml(input.existingAuthorization.clientName)} 的有效授权</strong></p>
  <p class="hint">最近使用：${escapeHtml(formatConsentTime(input.existingAuthorization.lastSeenAt))} · 授权时间：${escapeHtml(formatConsentTime(input.existingAuthorization.createdAt))}</p>
  <p>本次授权会更新这条授权；授权内容有变化时，原连接会立即失效，需要用新连接重新接入。</p>
</div>` : "";
    
    const capabilityLines = [
      ...input.scopes.map(scope => ({
        text: scopeLabels[scope] || scope,
        note: scope === AGENT_GATEWAY_SCOPE.DATA_READ && toolOptions.length
          ? `下方可逐项收紧，共 ${toolOptions.length} 项`
          : "",
      })),
      ...(taskCapable ? [{ text: "代为处理待办", note: "默认关闭，可在下方开启" }] : []),
      ...(input.allowWriteOptIn && !input.wantsWrite ? [{ text: "新增或修改数据", note: "默认关闭，可在下方开启" }] : []),
    ];
    const describeIgnoredScopes = (reason: AgentGatewayIgnoredScope["reason"]) => input.ignoredScopes
      .filter(item => item.reason === reason)
      .map(item => escapeHtml(scopeLabels[item.scope] || item.scope))
      .join("、");
    const deploymentIgnored = describeIgnoredScopes("deployment");
    const roleIgnored = describeIgnoredScopes("role");
    const requestedHtml = `
<p class="section-label">AI Agent 可以用你的身份做这些事</p>
<ul>${capabilityLines.map(({ text, note }) => `<li>${escapeHtml(text)}${note ? `<span class="hint">（${escapeHtml(note)}）</span>` : ""}</li>`).join("")}</ul>
${deploymentIgnored ? `<p class="hint">当前部署未开启：${deploymentIgnored}；本次已跳过。</p>` : ""}
${roleIgnored ? `<p class="hint">以下权限仅系统管理员可授予，本次已跳过：${roleIgnored}；如需使用，请改用系统管理员账号授权。</p>` : ""}
${hasRangeForm ? `<p class="hint">以上都能在下方进一步收紧；标「默认关闭」的项勾选后才生效。</p>` : ""}`;
    const boundaryLines: string[] = [];
    if (includesData) boundaryLines.push("能读、能改的数据，始终以你在斑斑里已有的权限为准。");
    if (wantsBuild || hasAdminScope) {
      boundaryLines.push("修改应用、调整权限和发布，都要回到工作台由你确认。");
    }
    boundaryLines.push("所有操作都记在你的账号名下；可随时撤销，撤销后原连接失效，你原本的权限不受影响。");
    const boundaryHtml = `
<p class="section-label">以下不会因这次授权改变</p>
<ul>${boundaryLines.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`;
    this.renderPage(res, 200, "授权访问斑斑", `
<h1>授权访问斑斑工作台</h1>
<p><strong>${escapeHtml(input.clientName)}</strong> 想以你的身份使用斑斑工作台。</p>
<p class="account">当前账号：<strong>${escapeHtml(input.accountLabel)}</strong><a href="#" id="switch-account">切换账号</a></p>
${existingHtml}
${requestedHtml}
${boundaryHtml}
${hasRangeForm ? `<p class="section-label">请确认授权范围</p>
<p class="hint">以下已按推荐值填好，可直接同意；需要收紧再改。</p>` : ""}
${advanced}${buildAdvanced}
${hasRangeForm ? "" : `<a class="button" href="${escapeHtml(input.confirmUrl)}">同意并继续</a>`}
<a class="cancel" href="${escapeHtml(input.cancelUrl)}">拒绝</a>
<script>
  const switchAccount = document.getElementById('switch-account');
  switchAccount.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      const response = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) throw new Error('logout failed');
      location.replace(window.location.pathname + window.location.search);
    } catch (error) {
      switchAccount.textContent = '切换失败，请稍后重试';
    }
  });
  document.querySelectorAll('[data-app-form]').forEach((form) => {
    const picker = form.querySelector('[data-app-picker]');
    const manualInput = form.querySelector('input[name="app_ids"]:not([type="checkbox"])');
    const checkboxes = () => Array.from(form.querySelectorAll('input[name="app_ids"][type="checkbox"]'));
    const count = form.querySelector('[data-app-count]');
    const appError = form.querySelector('[data-app-error]');
    const needsPickedApps = () => {
      const radios = form.querySelectorAll('input[name="app_scope"][type="radio"]');
      if (!radios.length) return true;
      const checked = form.querySelector('input[name="app_scope"][type="radio"]:checked');
      return checked?.value === 'selected';
    };
    const syncApps = () => {
      const enabled = needsPickedApps();
      if (picker) picker.hidden = !enabled;
      checkboxes().forEach((item) => { item.disabled = !enabled; });
      if (manualInput) {
        manualInput.disabled = !enabled;
        manualInput.required = enabled;
      }
      if (count) count.textContent = String(checkboxes().filter(item => item.checked).length);
      if (!enabled && appError) appError.hidden = true;
    };
    const summary = form.querySelector('[data-grant-summary]');
    const allowWriteBox = form.querySelector('input[name="allow_write"]');
    const labelOf = (item) => (item.closest('label')?.textContent || '').trim();
    const fullLabel = form.querySelector('[data-approval-full]');
    const fullInput = fullLabel?.querySelector('input');
    const syncFullMode = () => {
      const writeIncluded = !allowWriteBox || allowWriteBox.checked;
      const risk = form.querySelector('input[name="risk_ceiling"]:checked');
      const available = Boolean(writeIncluded && risk && risk.value === 'L2');
      const hintBox = form.querySelector('[data-approval-hint]');
      const hintText = hintBox && hintBox.querySelector('[data-approval-hint-text]');
      const writeHint = hintBox && hintBox.getAttribute('data-write-hint');
      if (hintText && writeHint) {
        hintText.textContent = writeIncluded
          ? writeHint
          : hintBox.getAttribute('data-default-hint');
      }
      const taskHint = form.querySelector('[data-task-decision-hint]');
      const taskBox = form.querySelector('input[name="tools"][value=propose_task_decision]');
      if (taskHint) taskHint.hidden = !taskBox?.checked;
      const fullHint = form.querySelector('[data-approval-full-hint]');
      if (fullHint) fullHint.hidden = !available;
      if (!fullInput) return;
      fullLabel.hidden = !available;
      fullInput.disabled = !available;
      if (!available && fullInput.checked) {
        fullInput.checked = false;
        const fallback = form.querySelector('input[name="approval_mode"][value="auto"]')
          || form.querySelector('input[name="approval_mode"][value="ask"]');
        if (fallback) fallback.checked = true;
      }
    };
    const syncSummary = () => {
      if (!summary) return;
      const rows = [];
      const appRadios = Array.from(form.querySelectorAll('input[name="app_scope"][type="radio"]'));
      const appChecks = checkboxes().filter(item => item.checked);
      if (appRadios.length) {
        const checked = appRadios.find(item => item.checked);
        rows.push(['可访问', checked && checked.value === 'selected'
          ? '已选 ' + appChecks.length + ' 个应用'
          : '全部可访问的应用（含以后新建）']);
      } else if (checkboxes().length) {
        rows.push(['可访问', '已选 ' + appChecks.length + ' 个应用']);
      } else {
        rows.push(['可访问', '按应用 ID 指定']);
      }
      const toolBoxes = Array.from(form.querySelectorAll('input[name="tools"][type="checkbox"]'));
      const readTools = toolBoxes.filter(item => item.value !== 'propose_task_decision');
      if (readTools.length) rows.push(['读操作', readTools.filter(item => item.checked).length + ' 项']);
      const writeIncluded = !allowWriteBox || allowWriteBox.checked;
      const risk = form.querySelector('input[name="risk_ceiling"]:checked');
      if (risk) {
        if (writeIncluded) rows.push(['写入', labelOf(risk)]);
      } else if (allowWriteBox && allowWriteBox.checked) {
        rows.push(['写入', '仅新增数据']);
      }
      const task = toolBoxes.find(item => item.value === 'propose_task_decision');
      if (task) rows.push(['代办', task.checked ? '代处理当前账号的待办' : '不代处理']);
      const approval = form.querySelector('input[name="approval_mode"]:checked');
      if (approval) rows.push(['审核方式', labelOf(approval).replace('（默认）', '')]);
      const daysInput = form.querySelector('input[name="expires_in_days"]');
      if (daysInput) {
        const maxDays = Number(daysInput.getAttribute('max')) || 0;
        const rawDays = Math.floor(Number(daysInput.value) || 0);
        const days = Math.max(1, maxDays ? Math.min(rawDays, maxDays) : rawDays);
        const end = new Date(Date.now() + days * 86400000);
        const pad = (value) => String(value).padStart(2, '0');
        rows.push(['有效期', days + ' 天（至 ' + end.getFullYear() + '/' + pad(end.getMonth() + 1) + '/' + pad(end.getDate()) + '）']);
      }
      summary.replaceChildren(...rows.map(([key, value]) => {
        const row = document.createElement('div');
        const label = document.createElement('span');
        label.textContent = key;
        const content = document.createElement('strong');
        content.textContent = value;
        row.append(label, content);
        return row;
      }));
    };
    form.querySelectorAll('input[name="app_scope"][type="radio"]').forEach((radio) => {
      radio.addEventListener('change', syncApps);
    });
    checkboxes().forEach((item) => item.addEventListener('change', () => {
      if (appError && checkboxes().some(box => box.checked)) appError.hidden = true;
      syncApps();
    }));
    form.querySelector('[data-app-select-all]')?.addEventListener('click', (event) => {
      event.preventDefault();
      checkboxes().forEach((item) => {
        if (item.disabled) return;
        const row = item.closest('[data-app-name]');
        if (row?.hidden) return;
        item.checked = true;
      });
      if (appError) appError.hidden = true;
      syncApps();
    });
    form.querySelector('[data-app-clear]')?.addEventListener('click', (event) => {
      event.preventDefault();
      checkboxes().forEach((item) => { if (!item.disabled) item.checked = false; });
      syncApps();
    });
    form.querySelector('.app-search')?.addEventListener('input', (event) => {
      const keyword = String(event.target.value || '').trim().toLowerCase();
      form.querySelectorAll('[data-app-name]').forEach((item) => {
        item.hidden = Boolean(keyword) && !item.getAttribute('data-app-name').includes(keyword);
      });
    });
    form.addEventListener('submit', (event) => {
      if (!needsPickedApps() || !checkboxes().length) return;
      if (!checkboxes().some(item => item.checked)) {
        event.preventDefault();
        if (appError) appError.hidden = false;
      }
    });
    const expireDaysInput = form.querySelector('input[name="expires_in_days"]');
    allowWriteBox?.addEventListener('change', () => {
      const writeRange = form.querySelector('[data-write-range]');
      if (writeRange) writeRange.hidden = !allowWriteBox.checked;
      syncSummary();
    });
    expireDaysInput?.addEventListener('blur', () => {
      const maxDays = Number(expireDaysInput.getAttribute('max')) || 0;
      const rawDays = Math.floor(Number(expireDaysInput.value) || 0);
      if (!rawDays) return;
      const days = Math.max(1, maxDays ? Math.min(rawDays, maxDays) : rawDays);
      if (String(days) !== expireDaysInput.value) expireDaysInput.value = String(days);
      syncSummary();
    });
    form.addEventListener('change', () => {
      syncFullMode();
      syncSummary();
    });
    form.addEventListener('input', () => {
      syncFullMode();
      syncSummary();
    });
    syncApps();
    syncFullMode();
    syncSummary();
  });
</script>`, 960);
  }

  @Get(".well-known/oauth-protected-resource")
  @NoLocalAuthGuard()
  getProtectedResourceMetadata(@Req() req: Request) {
    const baseUrl = getGatewayOAuthBaseUrl(req);
    return {
      resource: `${baseUrl}/mcp`,
      resource_name: "斑斑 App Builder",
      authorization_servers: [baseUrl],
      scopes_supported: this.employeeAccess.getOAuthSupportedScopes(),
      bearer_methods_supported: ["header"],
    };
  }

  @Get(".well-known/oauth-authorization-server")
  @NoLocalAuthGuard()
  getAuthorizationServerMetadata(@Req() req: Request) {
    const baseUrl = getGatewayOAuthBaseUrl(req);
    return {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/agent/v1/oauth/authorize`,
      token_endpoint: `${baseUrl}/agent/v1/oauth/token`,
      registration_endpoint: `${baseUrl}/agent/v1/oauth/register`,
      revocation_endpoint: `${baseUrl}/agent/v1/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: this.employeeAccess.getOAuthSupportedScopes(),
    };
  }

  @Post("agent/v1/oauth/register")
  @NoLocalAuthGuard()
  async registerClient(@Req() req: Request, @Body() body: Record<string, unknown>, @Res() res: Response) {
    const clientName = firstValue(body.client_name ?? body.clientName);
    try {
      const client = await this.oauthService.registerClient({
        clientName,
        redirectUris: (body.redirect_uris ?? body.redirectUris) as string[],
      });
      
      this.logger.log(
        `oauth client registered: clientId=${client.id} name=${JSON.stringify(client.name)} `
        + `redirectHosts=${describeRedirectTargets(client.redirectUris)} ip=${req.ip || ""}`,
      );
      res.json({
        client_id: client.id,
        client_name: client.name,
        redirect_uris: client.redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        code_challenge_methods_supported: ["S256"],
        client_id_issued_at: Math.floor(client.createdAt / 1000),
      });
    } catch (error) {
      this.sendOAuthError(res, error, "invalid_client_metadata");
    }
  }

  @Get("agent/v1/oauth/authorize")
  @NoLocalAuthGuard()
  async authorize(@Req() req: AgentRequest, @Res() res: Response) {
    const startedAt = Date.now();
    const query = req.query;
    const clientId = firstValue(query.client_id);
    const redirectUri = firstValue(query.redirect_uri);
    const state = firstValue(query.state);
    let validated: Awaited<ReturnType<AgentOAuthService["validateAuthorizationRequest"]>>;
    try {
      validated = await this.oauthService.validateAuthorizationRequest({
        clientId,
        redirectUri,
        responseType: firstValue(query.response_type),
        codeChallenge: firstValue(query.code_challenge),
        codeChallengeMethod: firstValue(query.code_challenge_method),
        scopes: parseScopes(query.scope),
      });
    } catch (error) {
      const message = error instanceof AgentGatewayError ? error.message : "授权请求不合法。";
      this.renderPage(res, 400, "授权失败", `<h1>授权失败</h1><p>${escapeHtml(message)}</p>`);
      return;
    }

    if (!req.account) {
      this.renderLoginPage(res, `${getGatewayOAuthBaseUrl(req)}${req.originalUrl}`);
      return;
    }
    let account: Account;
    let resolvedScopes: { isAdmin: boolean; scopes: AgentGatewayScope[] };
    let ignoredScopes: AgentGatewayIgnoredScope[] = [];
    let scopeOmitted = false;
    try {
      account = await this.employeeAccess.loadEligibleAccount(req.account.id);
      
      scopeOmitted = !validated.scopes.length;
      
      const writeOptIn = scopeOmitted && firstValue(query.allow_write) === "1";
      const requestedScopes = scopeOmitted
        ? Array.from(new Set<AgentGatewayScope>([
          ...resolveAgentGatewayDefaultScopes(isSystemAdminAccount(account)),
          AGENT_GATEWAY_SCOPE.DATA_READ,
          ...(writeOptIn ? [AGENT_GATEWAY_SCOPE.DATA_WRITE] : []),
        ]))
        : validated.scopes;
      const allowed = this.employeeAccess.filterGrantableScopes(account, requestedScopes);
      if (!allowed.scopes.length) {
        const ignoredSummary = allowed.ignoredScopes
          .map(item => `${item.scope}（${item.reason === "role" ? "仅系统管理员可授予" : "当前部署未开启"}）`)
          .join("、");
        throw new AgentGatewayError(
          "AUTH_SCOPE_DENIED",
          `客户端申请的权限当前不可授予（${ignoredSummary}），`
          + `支持的权限：${this.employeeAccess.getOAuthSupportedScopes().join(" ")}。`,
        );
      }
      ignoredScopes = allowed.ignoredScopes;
      resolvedScopes = this.employeeAccess.resolveAuthorizationScopes(account, allowed.scopes);
    } catch (error) {
      const code = error instanceof AgentGatewayError ? error.code : "";
      const message = error instanceof AgentGatewayError ? error.message : "当前账号无法授权。";
      this.renderPage(res, 403, "无权限", `
<h1>无权限</h1><p>${escapeHtml(message)}</p>${code ? `<p class="meta">错误码：${escapeHtml(code)}</p>` : ""}`);
      return;
    }

    const config = this.configService.get();
    const narrowed = firstValue(query.narrowed) === "1";
    const narrowing = readNarrowing(key => query[key], { advanced: narrowed });
    const wantsWrite = isAgentGatewayWriteScopeRequested(resolvedScopes.scopes);
    const taskCapable = resolvedScopes.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      && this.employeeAccess.isTaskActionsEnabled(account);
    const maxApprovalMode = normalizeAgentApprovalMode(config.agentMaxApprovalMode);
    const requestedApprovalMode = normalizeAgentApprovalMode(narrowing.approvalMode);
    const approvalMode = compareAgentApprovalModes(requestedApprovalMode, maxApprovalMode) > 0
      ? maxApprovalMode
      : requestedApprovalMode;
    const defaultDays = Math.round(config.grantTtlMs / DAY_MS);
    const maxDays = Math.round(config.maxGrantTtlMs / DAY_MS);
    const expiresInDays = Math.min(
      Math.max(1, Math.floor(narrowing.expiresInDays || defaultDays)),
      maxDays,
    );
    const requestEntries = Object.entries(query).flatMap(([key, raw]) => (
      (Array.isArray(raw) ? raw : [raw])
        .filter(value => value !== undefined && value !== null)
        .map(value => [key, String(value)] as [string, string])
    ));
    const baseEntries = requestEntries.filter(([key]) => ![
      "confirm",
      "allow_write",
      ...OAUTH_NARROWING_QUERY_KEYS,
    ].includes(key));
    const confirmUrl = `${getGatewayOAuthBaseUrl(req)}/agent/v1/oauth/authorize?${new URLSearchParams([
      ...requestEntries.filter(([key]) => key !== "confirm"),
      ["confirm", "1"],
    ]).toString()}`;
    const cancelUrl = new URL(validated.redirectUri);
    cancelUrl.searchParams.set("error", "access_denied");
    if (state) cancelUrl.searchParams.set("state", state);

    if (firstValue(query.confirm) !== "1") {
      const requiresConfirmation = firstValue(query.prompt) === "consent"
        || OAUTH_NARROWING_QUERY_KEYS.some(key => firstValue(query[key]) !== "");
      const reusable = requiresConfirmation
        ? null
        : await this.employeeAccess.findReusableAccess(account.id, validated.client.id, resolvedScopes.scopes);
      if (reusable) {
        await this.finishAuthorization(res, {
          clientName: validated.client.name,
          clientId: validated.client.id,
          redirectUri: validated.redirectUri,
          scopes: resolvedScopes.scopes,
          codeChallenge: validated.codeChallenge,
          principalAccountId: account.id,
          sessionId: reusable.session.id,
          grantId: reusable.grant?.id,
          state,
        });
        return;
      }
      const accountName = account.realname || account.user || account.id || "-";
      const accountLabel = account.realname && account.user && account.realname !== account.user
        ? `${account.realname}（${account.user}）`
        : accountName;
      const selectableApps = await this.appPermission.listSelectableApps(account.id).catch(() => []);
      const existing = await this.employeeAccess.findExistingAuthorization({
        principalAccountId: account.id,
        clientName: validated.client.name,
        clientType: validated.client.clientType === "token" ? "token" : "oauth",
        redirectUri: validated.redirectUri,
      }).catch(() => null);
      this.renderConsentPage(res, {
        clientName: validated.client.name,
        scopes: resolvedScopes.scopes,
        ignoredScopes,
        isAdmin: resolvedScopes.isAdmin,
        accountLabel,
        selectableApps,
        expiresInDays,
        maxExpiresInDays: maxDays,
        wantsWrite,
        taskActionsEnabled: taskCapable,
        approvalMode: wantsWrite || resolvedScopes.scopes.includes("app:build") || taskCapable
          ? approvalMode
          : AGENT_APPROVAL_MODE.ASK,
        approvalModesEnabled: config.agentApprovalModesEnabled,
        maxApprovalMode,
        allowWriteOptIn: scopeOmitted && this.employeeAccess.isWriteEnabled(account),
        existingAuthorization: existing
          ? {
            clientName: validated.client.name,
            lastSeenAt: existing.session.lastSeenAt || null,
            createdAt: existing.grant.createdAt,
          }
          : null,
        confirmUrl,
        cancelUrl: cancelUrl.toString(),
        hiddenFields: [...baseEntries, ["confirm", "1"]],
        formAction: `${getGatewayOAuthBaseUrl(req)}/agent/v1/oauth/authorize`,
      });
      return;
    }

    let prepared: Awaited<ReturnType<AgentEmployeeAccessService["prepareAccess"]>>;
    try {
      prepared = await this.employeeAccess.prepareAccess({
        account,
        agentClientId: validated.client.id,
        authMethod: "oauth",
        clientName: validated.client.name,
        clientType: "oauth",
        clientRedirectUri: validated.redirectUri,
        scopes: resolvedScopes.scopes,
        narrowing: { ...narrowing, expiresInDays },
        sourceIp: req.ip || "",
        userAgent: firstValue(req.headers["user-agent"]),
      });
    } catch (error) {
      const code = error instanceof AgentGatewayError ? error.code : "";
      const message = error instanceof AgentGatewayError ? error.message : "授权失败，请重试。";
      this.renderPage(res, 400, "授权失败", `
<h1>授权失败</h1><p>${escapeHtml(message)}</p>${code ? `<p class="meta">错误码：${escapeHtml(code)}</p>` : ""}`);
      return;
    }

    if (prepared.replacement) {
      await this.auditService.record({
        accountId: account.id,
        agentClientId: validated.client.id,
        sessionId: prepared.session.id,
        grantId: prepared.grant?.id,
        toolName: "auth.authorization.replace",
        inputSummary: {
          clientName: validated.client.name,
          previousSessionId: prepared.replacement.previousSessionId,
          newSessionId: prepared.replacement.newSessionId,
          clientChanged: prepared.replacement.clientChanged,
          revokedTokens: prepared.replacement.revokedTokens,
          revokedDuplicateAuthorizations: prepared.replacement.revokedDuplicateAuthorizations,
          widened: prepared.replacement.widened,
          version: prepared.grant?.version,
          previous: prepared.replacement.previous,
          current: prepared.grant
            ? {
              scopes: prepared.grant.scopes,
              appScope: prepared.grant.appScope,
              tools: prepared.grant.toolScope?.tools || [],
              writeTools: prepared.grant.toolScope?.writeTools || [],
              riskCeiling: prepared.grant.riskCeiling,
              approvalMode: normalizeAgentApprovalMode(prepared.grant.approvalMode),
              expiresAt: prepared.grant.expiresAt,
            }
            : null,
        },
        resultStatus: "success",
        durationMs: Date.now() - startedAt,
        ip: req.ip || "",
      });
    }

    await this.finishAuthorization(res, {
      clientName: validated.client.name,
      clientId: validated.client.id,
      redirectUri: validated.redirectUri,
      scopes: prepared.scopes,
      codeChallenge: validated.codeChallenge,
      principalAccountId: account.id,
      sessionId: prepared.session.id,
      grantId: prepared.grant?.id,
      state,
    });
  }

  private async finishAuthorization(
    res: Response,
    input: {
      clientName: string;
      clientId: string;
      redirectUri: string;
      scopes: AgentGatewayScope[];
      codeChallenge: string;
      principalAccountId: string;
      sessionId: string;
      grantId?: string;
      state?: string;
    },
  ): Promise<void> {
    const issued = await this.oauthService.createAuthorizationCode({
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      scopes: input.scopes,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      principalAccountId: input.principalAccountId,
      sessionId: input.sessionId,
      grantId: input.grantId,
    });
    const target = new URL(input.redirectUri);
    target.searchParams.set("code", issued.code);
    if (input.state) target.searchParams.set("state", input.state);
    const targetUrl = target.toString();
    if (target.protocol === "http:" || target.protocol === "https:") {
      res.redirect(302, targetUrl);
      return;
    }
    
    
    const clientName = escapeHtml(input.clientName);
    this.renderPage(res, 200, "授权完成", `
<h1>授权已完成</h1>
<p>已授权 <strong>${clientName}</strong> 使用斑斑工作台。</p>
<p class="hint">请回到 ${clientName} 继续。如果它没有自动打开，请点击下面的按钮。</p>
<a class="button" href="${escapeHtml(targetUrl)}">打开 ${clientName}</a>
<p class="hint">本页面可以关闭；关闭后也可以直接在 ${clientName} 里继续操作。</p>
<script>
  setTimeout(() => { window.location.href = ${JSON.stringify(targetUrl).replace(/</g, "\\u003c")}; }, 300);
</script>`);
  }

  @Post("agent/v1/oauth/token")
  @HttpCode(200)
  @NoLocalAuthGuard()
  async token(@Body() body: Record<string, unknown>, @Res() res: Response) {
    const grantType = firstValue(body.grant_type);
    const clientId = firstValue(body.client_id);
    try {
      if (grantType === "authorization_code") {
        const result = await this.oauthService.exchangeAuthorizationCode({
          code: firstValue(body.code),
          clientId,
          redirectUri: firstValue(body.redirect_uri),
          codeVerifier: firstValue(body.code_verifier),
        });
        res.json({
          access_token: result.accessToken,
          token_type: "Bearer",
          expires_in: Math.max(0, Math.floor((result.expiresAt - Date.now()) / 1000)),
          refresh_token: result.refreshToken,
          scope: result.scopes.join(" "),
        });
        return;
      }
      if (grantType === "refresh_token") {
        const result = await this.oauthService.exchangeRefreshToken({
          refreshToken: firstValue(body.refresh_token),
          clientId,
          scopes: parseScopes(body.scope),
        });
        res.json({
          access_token: result.accessToken,
          token_type: "Bearer",
          expires_in: Math.max(0, Math.floor((result.expiresAt - Date.now()) / 1000)),
          refresh_token: result.refreshToken,
          scope: result.scopes.join(" "),
        });
        return;
      }
      res.status(400).json({ error: "unsupported_grant_type", error_description: "不支持的 grant_type。" });
    } catch (error) {
      this.sendOAuthError(res, error, grantType === "refresh_token" ? "invalid_grant" : "invalid_request");
    }
  }

  @Post("agent/v1/oauth/revoke")
  @HttpCode(200)
  @NoLocalAuthGuard()
  async revokeOAuthToken(@Body() body: Record<string, unknown>, @Res() res: Response) {
    await this.oauthService.revokeToken({
      token: firstValue(body.token),
      clientId: firstValue(body.client_id) || undefined,
    }).catch(() => undefined);
    res.json({});
  }

  
  @Get("agent/v1/me/connect-options")
  async getMyConnectOptions(@Req() req: AgentRequest) {
    if (!req.account) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录后再查看 Agent 授权选项。");
    }
    const account = await this.employeeAccess.loadEligibleAccount(req.account.id);
    const connection = this.configService.toPublicConfig(undefined, getGatewayPublicBaseUrl(req), isLocalGatewayRequest(req));
    const isAdmin = isSystemAdminAccount(account);
    const options = {
      accessEnabled: connection.enabled && (isAdmin || connection.employeeAccessEnabled),
      writeEnabled: this.employeeAccess.isWriteEnabled(account),
      buildEnabled: this.employeeAccess.isBuildEnabled(account),
      taskActionsEnabled: this.employeeAccess.isTaskActionsEnabled(req.account),
      approvalModesEnabled: connection.agentApprovalModesEnabled,
      maxApprovalMode: connection.agentMaxApprovalMode,
      maxGrantTtlDays: connection.maxGrantTtlDays,
      mcpUrl: connection.mcpUrl,
      isLocalAddress: connection.isLocalAddress,
    };
    
    return isAdmin ? { ...options, employeeAccessEnabled: connection.employeeAccessEnabled } : options;
  }

  @Get("agent/v1/me/quota")
  async getMyAgentQuota(@Req() req: AgentRequest) {
    if (!req.account) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录后再查看 Agent 用量额度。");
    }
    const accountId = String(req.account.id || "");
    return await this.daemon.request("quota.describe", {
      context: {
        principalAccountId: accountId,
        runAsAccountId: accountId,
      } as AgentGatewayRequestContext,
    });
  }

  @Get("agent/v1/sessions/current")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  async getCurrentSession(@Req() req: Request) {
    const context = req.agentGateway;
    const token = context ? await this.tokenService.getTokenById(context.tokenId) : null;
    const client = context ? await this.tokenService.getClient(context.clientId) : null;
    return {
      tokenId: context?.tokenId,
      clientId: context?.clientId,
      clientName: client?.name || "",
      clientType: client?.clientType || "",
      principalAccountId: context?.principalAccountId,
      runAsAccountId: context?.runAsAccountId,
      sessionId: context?.sessionId || null,
      grantId: context?.grantId || null,
      executionMode: context?.executionMode || null,
      runAsAccountType: context?.runAsAccountType || null,
      scopes: context?.scopes || [],
      tokenType: context?.tokenType,
      expiresAt: token?.expiresAt || null,
      createdAt: token?.createdAt || null,
      lastUsedAt: token?.lastUsedAt || null,
    };
  }

  @Get("agent/v1/capabilities")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  async getCapabilities(@Req() req: Request, @Query() query: Record<string, unknown>) {
    const context = req.agentGateway;
    if (!context) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
    }
    const requestedTools = Array.isArray(query.tool)
      ? query.tool.map(item => String(item || ""))
      : query.tool === undefined ? [] : [String(query.tool)];
    return await this.daemon.request("capabilities.describe", {
      authorization: req.headers.authorization,
      context,
      options: {
        detail: firstValue(query.detail) === "full" ? "full" : "compact",
        tools: requestedTools,
      },
    });
  }

  @Post("agent/v1/tools/call")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  async callTool(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const context = req.agentGateway;
    if (!context) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
    }
    try {
      return await this.daemon.request("tools.call", {
        authorization: req.headers.authorization,
        context,
        body: body || {},
        ip: req.ip || "",
      });
    } catch (error) {
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  @Delete("agent/v1/tokens/:tokenId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async revokeToken(@Req() req: Request, @Param("tokenId") tokenId: string) {
    const context = req.agentGateway;
    await this.tokenService.revokeToken(tokenId, context.principalAccountId);
    return { revoked: true };
  }

  @Get("agent/v1/tokens")
  async listTokens(@Req() req: AgentRequest) {
    const account = this.getAdminAccount(req);
    const tokens = await this.tokenService.listTokens(account.id);
    return tokens.map(token => ({
      id: token.id,
      clientId: token.clientId,
      tokenType: token.tokenType,
      tokenHint: token.tokenHint,
      scopes: token.scopes,
      expiresAt: token.expiresAt,
      revokedAt: token.revokedAt,
      lastUsedAt: token.lastUsedAt,
      createdAt: token.createdAt,
    }));
  }

  @Get("agent/v1/clients")
  async listClients(@Req() req: AgentRequest) {
    const account = this.getAdminAccount(req);
    const clients = await this.tokenService.listClientConnections(account.id);
    return clients.map(({ client, connected, lastUsedAt }) => ({
      id: client.id,
      name: client.name,
      clientType: client.clientType,
      redirectUris: client.redirectUris,
      createdAt: client.createdAt,
      lastSeenAt: client.lastSeenAt,
      revokedAt: client.revokedAt,
      connected,
      lastUsedAt,
    }));
  }

  
  @Get("agent/v1/clients/usage")
  async listClientUsage(@Req() req: AgentRequest) {
    this.getAdminAccount(req);
    const usage = await this.tokenService.listClientUsage();
    return usage.map(({ client, accountIds, lastUsedAt }) => ({
      id: client.id,
      appKey: resolveAgentAppKey(client),
      name: client.name,
      clientType: client.clientType,
      redirectUris: client.redirectUris,
      createdAt: client.createdAt,
      revokedAt: client.revokedAt,
      accountIds,
      lastUsedAt,
    }));
  }

  @Delete("agent/v1/clients/:clientId")
  async revokeClient(@Req() req: AgentRequest, @Param("clientId") clientId: string) {
    const account = this.getAdminAccount(req);
    await this.tokenService.revokeClient(clientId, account.id);
    return { revoked: true };
  }

  private getPrincipalId(req: Request): string {
    const accountId = req.agentGateway?.principalAccountId || req.account?.id;
    if (!accountId) {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "缺少明确的账号上下文。");
    }
    return accountId;
  }

  private async resolveUsageClientIds(appKey?: string): Promise<string[]> {
    const key = firstValue(appKey).trim();
    if (!key) return [];
    return this.usageService.resolveClientIds(key);
  }

  private serializeAuthorization(
    view: Awaited<ReturnType<AgentEmployeeAccessService["listAuthorizations"]>>[number],
    now = Date.now(),
  ) {
    const { session, grant } = view;
    return {
      sessionId: session.id,
      authMethod: session.authMethod,
      scopes: session.scopes,
      status: session.status,
      expired: session.expiresAt <= now,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      lastSeenAt: session.lastSeenAt || null,
      revokedAt: session.revokedAt || null,
      grant: grant
        ? {
          grantId: grant.id,
          status: grant.status,
          expired: grant.expiresAt <= now,
          appScope: grant.appScope,
          toolScope: grant.toolScope,
          fieldScope: grant.fieldScope,
          dataScope: grant.dataScope,
          riskCeiling: grant.riskCeiling,
          approvalMode: normalizeAgentApprovalMode(grant.approvalMode),
          version: grant.version,
          consentSnapshot: grant.consentSnapshot,
          createdAt: grant.createdAt,
          expiresAt: grant.expiresAt,
          revokedAt: grant.revokedAt || null,
        }
        : null,
    };
  }

  private async serializeAuthorizations(
    views: Awaited<ReturnType<AgentEmployeeAccessService["listAuthorizations"]>>,
    now = Date.now(),
  ) {
    const clientIds = Array.from(new Set(views.map(view => view.session.agentClientId).filter(Boolean)));
    const clients = await Promise.all(
      clientIds.map(clientId => this.tokenService.getClient(clientId).catch(() => null)),
    );
    const clientMap = new Map(clientIds.map((clientId, index) => [clientId, clients[index]]));
    return views.map(view => {
      const client = clientMap.get(view.session.agentClientId);
      return {
        ...this.serializeAuthorization(view, now),
        agentClientId: view.session.agentClientId,
        clientName: client?.name || "",
        clientType: client?.clientType || "",
        revokeReason: view.session.revokeReason || null,
      };
    });
  }

  
  @Get("agent-app-preview/view")
  @NoLocalAuthGuard()
  async viewAgentAppPreview(
    @Req() req: AgentRequest,
    @Query("token") token: string,
    @Query("renderToken") renderToken: string,
  ) {
    if (renderToken) {
      return await this.mapAgentErrors(() => this.builder.getAppPreviewRenderView(renderToken));
    }
    const accountId = String(req.account?.id || "");
    if (!accountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录后查看预览。");
    }
    return await this.mapAgentErrors(() => this.builder.getAppPreviewViewer(token, accountId));
  }

  @Get("agent/v1/me/authorizations")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async listMyAuthorizations(@Req() req: Request) {
    const views = await this.employeeAccess.listAuthorizations(this.getPrincipalId(req));
    return this.serializeAuthorizations(views);
  }

  @Delete("agent/v1/me/sessions/:sessionId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async revokeMySession(@Req() req: Request, @Param("sessionId") sessionId: string) {
    const principalAccountId = this.getPrincipalId(req);
    const session = await this.employeeAccess.revokeSession(sessionId, principalAccountId);
    return { revoked: true, sessionId: session.id };
  }

  @Delete("agent/v1/me/grants/:grantId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async revokeMyGrant(@Req() req: Request, @Param("grantId") grantId: string) {
    const principalAccountId = this.getPrincipalId(req);
    const grant = await this.employeeAccess.revokeGrant(grantId, principalAccountId);
    return { revoked: true, grantId: grant.id };
  }

  
  @Patch("agent/v1/me/grants/:grantId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async updateMyGrant(
    @Req() req: Request,
    @Param("grantId") grantId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const startedAt = Date.now();
    const account = this.getWorkbenchAccount(req as AgentRequest);
    const result = await this.mapAgentErrors(async () => {
      const immutableKeys = ["scopes", "writeTools", "fieldScope", "dataScope"]
        .filter(key => body[key] !== undefined);
      if (immutableKeys.length) {
        throw new AgentGatewayError(
          "OPERATION_NOT_SUPPORTED",
          "授权的读写能力和写工具不能在这里修改，请重新授权。",
          { details: { keys: immutableKeys } },
        );
      }
      const input: AgentAuthorizationUpdateInput = {
        appScope: body.appScope as AgentDelegationAppScope | undefined,
        tools: body.tools === undefined
          ? undefined
          : Array.isArray(body.tools) ? body.tools.map(item => String(item)) : [String(body.tools)],
        riskCeiling: body.riskCeiling as AgentGatewayWriteRiskLevel | undefined,
        approvalMode: body.approvalMode as AgentApprovalMode | undefined,
        expiresInDays: body.expiresInDays === undefined ? undefined : Number(body.expiresInDays),
      };
      return this.employeeAccess.updateAuthorization(grantId, account.id || "", input);
    });
    const approvalMode = normalizeAgentApprovalMode(result.grant.approvalMode);
    await this.auditService.record({
      accountId: account.id,
      agentClientId: result.grant.agentClientId,
      sessionId: result.grant.sessionId,
      grantId: result.grant.id,
      toolName: "auth.authorization.update",
      inputSummary: {
        changedFields: result.changedFields,
        widened: result.widened,
        appScope: result.grant.appScope,
        tools: result.grant.toolScope?.tools || [],
        riskCeiling: result.grant.riskCeiling,
        approvalMode,
        expiresAt: result.grant.expiresAt,
      },
      resultStatus: "success",
      durationMs: Date.now() - startedAt,
      ip: req.ip || "",
    });
    return {
      grantId: result.grant.id,
      version: result.grant.version,
      widened: result.widened,
      changedFields: result.changedFields,
      grant: {
        appScope: result.grant.appScope,
        toolScope: result.grant.toolScope,
        riskCeiling: result.grant.riskCeiling,
        approvalMode,
        expiresAt: result.grant.expiresAt,
      },
    };
  }

  private getWorkbenchAccount(req: AgentRequest): Account {
    const context = req.agentGateway;
    if (!context || context.tokenId !== "session" || context.clientId) {
      throw new AgentGatewayError("WRITE_CONFIRM_REQUIRED", "操作确认只能在斑斑工作台由本人完成。");
    }
    if (!req.account || req.account.resigned) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录本人账号。");
    }
    return req.account;
  }

  private async mapAgentErrors<T>(factory: () => Promise<T>): Promise<T> {
    try {
      return await factory();
    } catch (error) {
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  private async recordWriteAudit(
    req: AgentRequest,
    account: Account,
    toolName: string,
    result: Awaited<ReturnType<AgentWriteCapabilityService["confirmProposal"]>>,
    startedAt: number,
    resultStatus: "success" | "failed",
  ) {
    const { proposal, view } = result;
    const meta = (proposal.operationMeta || {}) as Record<string, unknown>;
    await this.auditService.record({
      accountId: account.id,
      agentClientId: proposal.agentClientId,
      sessionId: proposal.sessionId,
      grantId: proposal.grantId,
      toolName,
      appId: proposal.appId,
      inputSummary: {
        proposalId: proposal.id,
        kind: proposal.kind,
        action: proposal.action,
        ...(proposal.kind === "app_update"
          ? { diffSummary: proposal.diffSummary || "" }
          : proposal.kind === "flow_activate"
            ? {
              formKey: typeof meta.formKey === "string" ? meta.formKey : undefined,
              flowKey: typeof meta.flowKey === "string" ? meta.flowKey : undefined,
              version: typeof meta.targetVersion === "number" ? meta.targetVersion : undefined,
              previousVersion: typeof meta.previousVersion === "number" ? meta.previousVersion : null,
              precheck: Array.isArray(meta.precheck) ? meta.precheck : [],
              diffSummary: proposal.diffSummary || "",
            }
            : proposal.kind === "app_access"
            ? {
              permissionType: typeof meta.permissionType === "string" ? meta.permissionType : undefined,
              diffSummary: proposal.diffSummary || "",
            }
            : proposal.kind === "app_publish"
              ? {
                pageCount: Array.isArray(meta.pageIds) ? meta.pageIds.length : 0,
                tableCount: Array.isArray(meta.tableIds) ? meta.tableIds.length : 0,
                diffSummary: proposal.diffSummary || "",
              }
              : proposal.kind === "task_decision"
                ? {
                  todoId: typeof meta.todoId === "string" ? meta.todoId : undefined,
                  decision: typeof meta.decision === "string" ? meta.decision : undefined,
                  diffSummary: proposal.diffSummary || "",
                }
                : {
                  tableId: proposal.tableId,
                  ...(proposal.recordUuid ? { recordUuid: proposal.recordUuid } : {}),
                  fieldCount: proposal.fieldIds.length,
                  ...(view.result?.receipt
                    ? {
                      itemCount: view.result.receipt.summary.total,
                      succeededCount: view.result.receipt.summary.succeeded,
                      failedCount: view.result.receipt.summary.failed,
                    }
                    : {}),
                }),
      },
      resultStatus,
      errorCode: view.error?.code || undefined,
      durationMs: Date.now() - startedAt,
      ip: req.ip || "",
    });
  }

  private async recordWriteFailure(
    req: AgentRequest,
    account: Account,
    toolName: string,
    proposalId: string,
    error: unknown,
    startedAt: number,
  ) {
    await this.auditService.record({
      accountId: account.id,
      toolName,
      inputSummary: { proposalId },
      resultStatus: "denied",
      errorCode: error instanceof AgentGatewayError ? error.code : "WRITE_EXECUTION_FAILED",
      durationMs: Date.now() - startedAt,
      ip: req.ip || "",
    });
  }

  @Get("agent/v1/me/proposals")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async listMyWriteProposals(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: Response,
    @Query("status") status?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const account = this.getWorkbenchAccount(req);
    const query = {
      status: firstValue(status),
      limit: firstValue(limit),
      offset: firstValue(offset),
    };
    const [proposals, total] = await Promise.all([
      this.mapAgentErrors(
        () => this.writeCapability.listProposalsForAccount(account.id || "", query),
      ),
      this.mapAgentErrors(
        () => this.writeCapability.countProposalsForAccount(account.id || "", query),
      ),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return proposals;
  }

  @Get("agent/v1/me/proposals/undoable")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async listMyUndoableProposals(@Req() req: AgentRequest) {
    const account = this.getWorkbenchAccount(req);
    return await this.mapAgentErrors(
      () => this.writeCapability.listUndoableProposals(account.id || ""),
    );
  }

  @Get("agent/v1/me/proposals/:proposalId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async getMyWriteProposal(
    @Req() req: AgentRequest,
    @Param("proposalId") proposalId: string,
  ) {
    const account = this.getWorkbenchAccount(req);
    return await this.mapAgentErrors(
      () => this.writeCapability.getProposalForAccount(account.id || "", proposalId),
    );
  }

  @Post("agent/v1/me/proposals/:proposalId/undo")
  @HttpCode(200)
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async createMyUndoProposal(
    @Req() req: AgentRequest,
    @Param("proposalId") proposalId: string,
  ) {
    const account = this.getWorkbenchAccount(req);
    const startedAt = Date.now();
    try {
      const result = await this.writeCapability.createUndoProposal(account.id || "", proposalId);
      await this.auditService.record({
        accountId: account.id,
        toolName: "write.undo.propose",
        inputSummary: { proposalId, undoProposalId: result.proposal.id },
        resultStatus: "success",
        durationMs: Date.now() - startedAt,
        ip: req.ip || "",
      });
      return result.view;
    } catch (error) {
      await this.recordWriteFailure(req, account, "write.undo.propose", proposalId, error, startedAt);
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  @Post("agent/v1/me/proposals/:proposalId/confirm")
  @HttpCode(200)
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async confirmMyWriteProposal(
    @Req() req: AgentRequest,
    @Param("proposalId") proposalId: string,
  ) {
    const account = this.getWorkbenchAccount(req);
    const startedAt = Date.now();
    try {
      const result = await this.writeCapability.confirmProposal(account.id || "", proposalId);
      await this.recordWriteAudit(
        req,
        account,
        "write.confirm",
        result,
        startedAt,
        result.view.status === "succeeded" ? "success" : "failed",
      );
      return result.view;
    } catch (error) {
      await this.recordWriteFailure(req, account, "write.confirm", proposalId, error, startedAt);
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  @Post("agent/v1/me/proposals/:proposalId/reject")
  @HttpCode(200)
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async rejectMyWriteProposal(
    @Req() req: AgentRequest,
    @Param("proposalId") proposalId: string,
  ) {
    const account = this.getWorkbenchAccount(req);
    const startedAt = Date.now();
    try {
      const result = await this.writeCapability.rejectProposal(account.id || "", proposalId);
      await this.recordWriteAudit(req, account, "write.reject", result, startedAt, "success");
      return result.view;
    } catch (error) {
      await this.recordWriteFailure(req, account, "write.reject", proposalId, error, startedAt);
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  
  @Get("agent/v1/files/:token")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async downloadTempFile(
    @Req() req: Request,
    @Param("token") token: string,
    @Res() res: Response,
  ) {
    try {
      const file = await this.tempFileService.resolve(token, this.getPrincipalId(req));
      res.download(file.filePath, file.fileName);
    } catch (error) {
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }

  @Get("agent/v1/employees/:accountId/proposals")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async listEmployeeWriteProposals(
    @Req() req: AgentRequest,
    @Param("accountId") accountId: string,
    @Query("status") status?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    this.getAdminAccount(req);
    return await this.mapAgentErrors(() => this.writeCapability.listProposalsForAdmin(accountId, {
      status: firstValue(status),
      limit: firstValue(limit),
      offset: firstValue(offset),
    }));
  }

  @Get("agent/v1/employees/:accountId/authorizations")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async listEmployeeAuthorizations(@Req() req: Request, @Param("accountId") accountId: string) {
    this.getAdminAccount(req);
    const targetAccountId = await this.employeeAccess.resolveEmployeeAccountId(accountId);
    const views = await this.employeeAccess.listAuthorizations(targetAccountId);
    return this.serializeAuthorizations(views);
  }

  @Delete("agent/v1/employees/:accountId/sessions/:sessionId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async revokeEmployeeSession(
    @Req() req: Request,
    @Param("accountId") accountId: string,
    @Param("sessionId") sessionId: string,
  ) {
    const admin = this.getAdminAccount(req);
    const targetAccountId = await this.employeeAccess.resolveEmployeeAccountId(accountId);
    const session = await this.employeeAccess.revokeSession(sessionId, targetAccountId, "admin_revoked", admin.id);
    await this.auditService.record({
      accountId: admin.id,
      agentClientId: req.agentGateway?.clientId || "",
      tokenId: req.agentGateway?.tokenId || "",
      toolName: "employee.authorizations.revoke_session",
      resultStatus: "success",
      ip: req.ip || "",
      inputSummary: { targetAccountId, sessionId: session.id },
    });
    return { revoked: true, sessionId: session.id };
  }

  @Delete("agent/v1/employees/:accountId/authorizations")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async revokeEmployeeAuthorizations(@Req() req: Request, @Param("accountId") accountId: string) {
    const admin = this.getAdminAccount(req);
    const targetAccountId = await this.employeeAccess.resolveEmployeeAccountId(accountId);
    const count = await this.employeeAccess.revokeAllForPrincipal(targetAccountId, admin.id, "admin_revoked");
    await this.auditService.record({
      accountId: admin.id,
      agentClientId: req.agentGateway?.clientId || "",
      tokenId: req.agentGateway?.tokenId || "",
      toolName: "employee.authorizations.revoke",
      resultStatus: "success",
      ip: req.ip || "",
      inputSummary: { targetAccountId, revokedSessions: count },
    });
    return { revoked: true, revokedSessions: count };
  }

  @Get("agent/v1/runs")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  @AgentScopes(AGENT_GATEWAY_SCOPE.APP_READ)
  async listRuns(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("status") status?: string,
    @Query("appId") appId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const context = req.agentGateway;
    const statuses = firstValue(status)
      .split(",")
      .map(item => item.trim())
      .filter(Boolean) as never[];
    const filters = {
      principalAccountId: context.principalAccountId,
      appId: firstValue(appId) || undefined,
      statuses: statuses.length ? statuses : undefined,
    };
    const [runs, total] = await Promise.all([
      this.runService.listRuns({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.runService.countRuns(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return runs.map(run => this.serializeRun(run));
  }

  @Get("agent/v1/runs/:runId")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async getRun(@Req() req: Request, @Param("runId") runId: string) {
    const context = req.agentGateway;
    if (!context) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
    }
    const run = await this.runService.getRunForPrincipal(runId, context.principalAccountId);
    if (run.kind === AGENT_RUN_KIND.APP_READ || run.kind === AGENT_RUN_KIND.APP_WRITE) {
      return this.runEventService.getSummary(context, run);
    }
    if (!hasAgentGatewayScopes(context.scopes, [AGENT_GATEWAY_SCOPE.APP_READ])) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "访问令牌缺少所需权限。", {
        details: {
          requiredScopes: [AGENT_GATEWAY_SCOPE.APP_READ],
          grantedScopes: context.scopes,
        },
      });
    }
    return this.builder.getRunStatus(context, runId);
  }

  @Get("agent/v1/runs/:runId/events")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAuthGuard)
  async streamRunEvents(
    @Req() req: Request,
    @Res() res: Response,
    @Param("runId") runId: string,
    @Headers("last-event-id") lastEventId?: string,
  ) {
    const context = req.agentGateway;
    if (!context) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "访问令牌无效。");
    }
    let run: Awaited<ReturnType<AgentRunService["getRunForPrincipal"]>>;
    let events: AgentRunEvent[];
    try {
      run = await this.runService.getRunForPrincipal(runId, context.principalAccountId);
      events = this.runEventService.replay(context, run, lastEventId);
    } catch (error) {
      if (error instanceof AgentGatewayError) {
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let lastSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
    for (const event of events) {
      res.write(this.runEventService.formatEvent(event));
    }
    if (this.runEventService.isTerminal(run)) {
      res.end();
      return;
    }

    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const latest = await this.runService.getRunForPrincipal(runId, context.principalAccountId);
        const nextEvents = this.runEventService
          .projectEvents(latest)
          .filter(event => event.seq > lastSeq);
        for (const event of nextEvents) {
          res.write(this.runEventService.formatEvent(event));
          lastSeq = Math.max(lastSeq, event.seq);
        }
        if (this.runEventService.isTerminal(latest)) {
          clearInterval(timer);
          res.end();
          return;
        }
        res.write(this.runEventService.formatHeartbeat());
      } catch (error) {
        clearInterval(timer);
        res.write(this.runEventService.formatError(error));
        res.end();
      } finally {
        polling = false;
      }
    }, this.runEventService.getHeartbeatMs());
    res.on("close", () => clearInterval(timer));
  }

  @Post("agent/v1/runs/:runId/cancel")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  @AgentScopes(AGENT_GATEWAY_SCOPE.APP_BUILD)
  async cancelRun(@Req() req: Request, @Param("runId") runId: string) {
    const run = await this.runService.cancelRun(runId, req.agentGateway.principalAccountId);
    await this.auditService.record({
      accountId: req.agentGateway.principalAccountId,
      agentClientId: req.agentGateway.clientId,
      tokenId: req.agentGateway.tokenId,
      runId: run.id,
      toolName: "runs.cancel",
      appId: run.appId || "",
      resultStatus: "success",
      ip: req.ip || "",
    });
    return this.builder.getRunStatus(req.agentGateway, runId);
  }

  @Get("agent/v1/me/runs")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async listMyRuns(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("status") status?: string,
    @Query("appId") appId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const statuses = firstValue(status)
      .split(",")
      .map(item => item.trim())
      .filter(Boolean) as never[];
    const filters = {
      principalAccountId: this.getPrincipalId(req),
      appId: firstValue(appId) || undefined,
      statuses: statuses.length ? statuses : undefined,
    };
    const [runs, total] = await Promise.all([
      this.runService.listRuns({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.runService.countRuns(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return this.serializeRuns(runs, { principalAccountId: filters.principalAccountId });
  }

  @Post("agent/v1/me/runs/:runId/cancel")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async cancelMyRun(@Req() req: Request, @Param("runId") runId: string) {
    const accountId = this.getPrincipalId(req);
    const run = await this.runService.cancelRun(runId, accountId);
    const context = req.agentGateway;
    await this.auditService.record({
      accountId,
      agentClientId: context?.clientId || "",
      tokenId: context?.tokenId || "",
      runId: run.id,
      toolName: "runs.cancel",
      appId: run.appId || "",
      resultStatus: "success",
      ip: req.ip || "",
    });
    return this.serializeRun(run);
  }

  @Get("agent/v1/me/audits")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayUserOrTokenGuard)
  async listMyAudits(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("runId") runId?: string,
    @Query("appId") appId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const filters = {
      principalAccountId: this.getPrincipalId(req),
      runId: firstValue(runId) || undefined,
      appId: firstValue(appId) || undefined,
    };
    const [records, total] = await Promise.all([
      this.auditService.list({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.auditService.count(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return this.serializeAuditRows(records);
  }

  @Get("agent/v1/audits")
  async listAudits(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: Response,
    @Query("agentClientId") agentClientId?: string,
    @Query("appId") appId?: string,
    @Query("runId") runId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const account = this.getAdminAccount(req);
    const filters = {
      principalAccountId: account.id,
      agentClientId: firstValue(agentClientId) || undefined,
      appId: firstValue(appId) || undefined,
      runId: firstValue(runId) || undefined,
      from: Number(firstValue(from)) || undefined,
      to: Number(firstValue(to)) || undefined,
    };
    const [records, total] = await Promise.all([
      this.auditService.list({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.auditService.count(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return records.map(record => this.serializeAudit(record));
  }

  @Post("agent/v1/admin/quota/reconcile")
  async reconcileAgentQuota(@Req() req: AgentRequest) {
    this.getAdminAccount(req);
    return this.daemon.request("quota.reconcile", {});
  }

  @Get("agent/v1/admin/usage/overview")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async adminUsageOverview(@Req() req: AgentRequest, @Query("days") days?: string) {
    this.getAdminAccount(req);
    return this.usageService.getOverview(Number(firstValue(days)) || undefined);
  }

  @Get("agent/v1/admin/usage/members")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async adminUsageMembers(
    @Req() req: AgentRequest,
    @Query("appKey") appKey?: string,
    @Query("days") days?: string,
  ) {
    this.getAdminAccount(req);
    const key = firstValue(appKey).trim();
    if (!key) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "未指定 Agent。");
    }
    return this.usageService.getMembers(key, Number(firstValue(days)) || undefined);
  }

  @Get("agent/v1/admin/usage/members/:accountId/runs")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async adminUsageMemberRuns(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: Response,
    @Param("accountId") accountId: string,
    @Query("appKey") appKey?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    this.getAdminAccount(req);
    const clientIds = await this.resolveUsageClientIds(appKey);
    if (!clientIds.length) {
      res.setHeader("X-Total-Count", "0");
      return [];
    }
    const filters = {
      principalAccountId: firstValue(accountId).trim(),
      agentClientIds: clientIds,
    };
    const [runs, total] = await Promise.all([
      this.runService.listRuns({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.runService.countRuns(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return this.serializeRuns(runs, filters);
  }

  @Get("agent/v1/admin/usage/members/:accountId/audits")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async adminUsageMemberAudits(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: Response,
    @Param("accountId") accountId: string,
    @Query("appKey") appKey?: string,
    @Query("runId") runId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    this.getAdminAccount(req);
    const clientIds = await this.resolveUsageClientIds(appKey);
    if (!clientIds.length) {
      res.setHeader("X-Total-Count", "0");
      return [];
    }
    const filters = {
      principalAccountId: firstValue(accountId).trim(),
      agentClientIds: clientIds,
      runId: firstValue(runId) || undefined,
    };
    const [records, total] = await Promise.all([
      this.auditService.list({
        ...filters,
        limit: Number(firstValue(limit)) || undefined,
        offset: Number(firstValue(offset)) || undefined,
      }),
      this.auditService.count(filters),
    ]);
    res.setHeader("X-Total-Count", String(total));
    return this.serializeAuditRows(records);
  }

  @Get("agent/v1/config")
  async getConfig(@Req() req: AgentRequest) {
    this.getAdminAccount(req);
    return this.configService.toPublicConfig(undefined, getGatewayPublicBaseUrl(req), isLocalGatewayRequest(req));
  }

  @Put("agent/v1/config")
  async updateConfig(@Req() req: AgentRequest, @Body() body: Record<string, unknown>) {
    this.getAdminAccount(req);
    const patch: Record<string, unknown> = {};
    if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
    if (typeof body.employeeAccessEnabled === "boolean") patch.employeeAccessEnabled = body.employeeAccessEnabled;
    if (typeof body.employeeWriteEnabled === "boolean") patch.employeeWriteEnabled = body.employeeWriteEnabled;
    if (typeof body.agentEmployeeBuildEnabled === "boolean") {
      patch.agentEmployeeBuildEnabled = body.agentEmployeeBuildEnabled;
    }
    if (typeof body.agentTaskActionsEnabled === "boolean") {
      patch.agentTaskActionsEnabled = body.agentTaskActionsEnabled;
    }
    if (body.maxConcurrentRuns !== undefined) patch.maxConcurrentRuns = Number(firstValue(body.maxConcurrentRuns));
    if (body.writeProposalTtlMinutes !== undefined) {
      patch.writeProposalTtlMinutes = Number(firstValue(body.writeProposalTtlMinutes));
    }
    if (body.maxWriteProposalsPerHour !== undefined) {
      patch.maxWriteProposalsPerHour = Number(firstValue(body.maxWriteProposalsPerHour));
    }
    const updated = await this.configService.update(patch);
    return this.configService.toPublicConfig(updated, getGatewayPublicBaseUrl(req), isLocalGatewayRequest(req));
  }

  @Get("agent/v1/maintenance/test-data")
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async previewTestData(@Req() req: AgentRequest) {
    this.getAdminAccount(req);
    return await this.testDataService.preview();
  }

  @Post("agent/v1/maintenance/test-data/backup")
  @HttpCode(200)
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async backupTestData(@Req() req: AgentRequest) {
    this.getAdminAccount(req);
    return await this.testDataService.backup();
  }

  @Post("agent/v1/maintenance/test-data/reset")
  @HttpCode(200)
  @NoLocalAuthGuard()
  @UseGuards(AgentGatewayAdminOrTokenGuard)
  async resetTestData(@Req() req: AgentRequest) {
    const admin = this.getAdminAccount(req);
    const result = await this.testDataService.reset();
    this.logger.log(
      `agent gateway test data reset by ${admin.id}: agent=${result.agent.total}, auditLogs=${result.auditLogs.total}, total=${result.total}`,
    );
    return result;
  }

  @Get("agent/v1/health")
  @NoLocalAuthGuard()
  health() {
    return { status: "ok" };
  }
}
