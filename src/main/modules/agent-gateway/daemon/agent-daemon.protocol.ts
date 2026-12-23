import { deserialize, serialize } from "v8";
import type { AgentGatewayErrorCode, AgentGatewayRequestContext } from "@common/types/agentGateway";
import type { AgentGatewayConfig } from "@main/config";
import { AgentGatewayError } from "../agent-gateway.error";

// 阶段 1（协议 v10/v11）：付费操作由执行器签发 Ed25519 permit 放行，字段与签名规则见
// docs/agent-quota-permit-v9.md；v11 起 daemon<->broker 通道双向认证加密，broker 对外仅 get/add。
// 版本不匹配一律拒绝启动，禁止回退到旧流程。
export const AGENT_DAEMON_PROTOCOL_VERSION = 10;
export const AGENT_BROKER_PROTOCOL_VERSION = 11;

export const AGENT_DAEMON_HOST_CALL_TIMEOUT_MS = 240_000;
export const AGENT_DAEMON_MCP_ROUNDTRIP_TIMEOUT_MS = 290_000;
export const AGENT_DAEMON_REQUEST_TIMEOUT_MS = 300_000;
export const AGENT_DAEMON_MAX_ENVELOPE_CHARS = 64 * 1024 * 1024;

// ---- 额度 permit 协议（v2）----
// v2 在 v1 基础上绑定签发时的账本状态（ledgerSeq / stateHead），防旧账本前缀回放。

export const AGENT_QUOTA_PERMIT_VERSION = 2;
export const AGENT_QUOTA_PERMIT_ALG = "ed25519";
// 签名输入为 ASCII 域前缀 ∥ canonical payload 字节，防止签名跨协议复用。
export const AGENT_QUOTA_PERMIT_SIGN_CONTEXT = "banban-agent-quota-permit:v2\n";
export const AGENT_QUOTA_PERMIT_TTL_MS = 600_000;
export const AGENT_QUOTA_PERMIT_CLOCK_SKEW_MS = 60_000;

export type AgentQuotaPermitPayload = {
  v: typeof AGENT_QUOTA_PERMIT_VERSION;
  operationId: string;
  deploymentId: string;
  tool: string;
  hostAction: string;
  inputHash: string;
  accountId: string;
  principal: string;
  clientId: string;
  grantId: string;
  estimate: number;
  issuedAt: number;
  expiresAt: number;
  // permit 所属预扣事件的账本序号，以及该事件的前序链头 MAC（创世为 64 位 0）。
  ledgerSeq: number;
  stateHead: string;
};

export type AgentQuotaPermit = {
  kid: string;
  alg: typeof AGENT_QUOTA_PERMIT_ALG;
  // base64url（无填充）编码的 canonical JSON 载荷字节。
  payload: string;
  // base64url（无填充）编码的 64 字节 Ed25519 签名。
  sig: string;
};

export type AgentDaemonOp = "ping" | "tools.call" | "capabilities.describe" | "mcp.handle" | "quota.describe" | "quota.reconcile";

export type AgentDaemonCapabilitiesOptions = {
  detail?: "compact" | "full";
  tools?: string[];
};

export type AgentDaemonAccountFlags = {
  isWriteEnabled: boolean;
  isBuildEnabled: boolean;
  isTaskActionsEnabled: boolean;
};

// 协议 v3：请求不再携带 runtime 路径，daemon 启动后数据根不可变（防请求间路径切换清空计数）。
// 协议 v3.1（兼容）：配额根由 daemon 自持推导，宿主不再传递任何数据根环境变量。
export type AgentDaemonRequestPayloads = {
  ping: { config?: AgentGatewayConfig };
  "tools.call": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    body: Record<string, unknown>;
    ip?: string;
    config: AgentGatewayConfig;
  };
  "capabilities.describe": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    options?: AgentDaemonCapabilitiesOptions;
    config: AgentGatewayConfig;
  };
  "mcp.handle": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    message: unknown;
    ip?: string;
    config: AgentGatewayConfig;
  };
  "quota.reconcile": { config?: AgentGatewayConfig };
  "quota.describe": {
    context: AgentGatewayRequestContext;
    config?: AgentGatewayConfig;
  };
};

export type SerializedAgentError = {
  name: string;
  code?: string;
  message: string;
  details?: unknown;
  stack?: string;
};

export type AgentDaemonEnvelope =
  | { kind: "ready"; protocolVersion: number; pid: number; endpoint?: string }
  | { kind: "daemon-request"; id: number; op: AgentDaemonOp; payload: string }
  | { kind: "daemon-response"; id: number; ok: boolean; payload?: string; error?: SerializedAgentError }
  | { kind: "host-request"; scope?: AgentQuotaScope; id: number; service: string; method: string; payload: string }
  | { kind: "host-response"; id: number; ok: boolean; payload?: string; error?: SerializedAgentError };

export const encodeDaemonPayload = (value: unknown): string => {
  const encoded = serialize(value).toString("base64");
  if (encoded.length > AGENT_DAEMON_MAX_ENVELOPE_CHARS) {
    throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程通信载荷超出大小限制。", {
      details: { bytes: encoded.length, limit: AGENT_DAEMON_MAX_ENVELOPE_CHARS },
    });
  }
  return encoded;
};

export const decodeDaemonPayload = <T = unknown>(payload: string | undefined): T => {
  if (!payload) return undefined as T;
  return deserialize(Buffer.from(payload, "base64")) as T;
};

export const serializeAgentError = (error: unknown): SerializedAgentError => {
  if (error instanceof AgentGatewayError) {
    return {
      name: error.name,
      code: error.code,
      message: error.message,
      details: error.details,
      stack: error.stack,
    };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { name: "Error", message: String(error) };
};

export const deserializeAgentError = (error: SerializedAgentError | undefined): Error => {
  if (!error) return new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程返回了未知错误。");
  if (error.code) {
    return new AgentGatewayError(error.code as AgentGatewayErrorCode, error.message, {
      ...(error.details && typeof error.details === "object"
        ? { details: error.details as Record<string, unknown> }
        : {}),
    });
  }
  const instance = new Error(error.message);
  instance.name = error.name || "Error";
  return instance;
};

export type AgentQuotaScope = {
  operationId: string; deploymentId: string; accountId: string; principal: string;
  clientId: string; grantId: string; tool: string; estimate: number; inputHash: string;
  action: string; resource: string; hostAction: string; manual?: boolean;
  // 付费操作必带（estimate > 0）；免费工具与 dryRun 预演不携带。
  permit?: AgentQuotaPermit;
};

// ---- permit 载荷 canonical 序列化 ----

// 键按 UTF-8 字节序升序；规则必须与 Rust native/quota-store/src/permit.rs 的 canonical_payload 一致。
const AGENT_QUOTA_PERMIT_PAYLOAD_KEYS = [
  "accountId", "clientId", "deploymentId", "estimate", "expiresAt", "grantId",
  "hostAction", "inputHash", "issuedAt", "ledgerSeq", "operationId", "principal",
  "stateHead", "tool", "v",
] as const;

const escapePermitJsonString = (value: string): string => {
  let out = "\"";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x22) out += "\\\"";
    else if (code === 0x5c) out += "\\\\";
    else if (code === 0x08) out += "\\b";
    else if (code === 0x0c) out += "\\f";
    else if (code === 0x0a) out += "\\n";
    else if (code === 0x0d) out += "\\r";
    else if (code === 0x09) out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += value[i];
  }
  return `${out}"`;
};

const AGENT_QUOTA_PERMIT_NUMERIC_KEYS = new Set<string>(["v", "estimate", "issuedAt", "expiresAt", "ledgerSeq"]);

export const canonicalizeAgentQuotaPermitPayload = (payload: AgentQuotaPermitPayload): string => {
  const parts: string[] = [];
  for (const key of AGENT_QUOTA_PERMIT_PAYLOAD_KEYS) {
    const value = payload[key];
    if (AGENT_QUOTA_PERMIT_NUMERIC_KEYS.has(key)) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
        throw new AgentGatewayError("AGENT_PERMIT_INVALID", `额度凭据字段 ${key} 必须是非负安全整数。`);
      }
      parts.push(`"${key}":${value}`);
    } else {
      if (typeof value !== "string") {
        throw new AgentGatewayError("AGENT_PERMIT_INVALID", `额度凭据字段 ${key} 必须为字符串。`);
      }
      parts.push(`"${key}":${escapePermitJsonString(value)}`);
    }
  }
  return `{${parts.join(",")}}`;
};

// ---- 付费动作策略表（阶段 1）：主进程 host-request 闸门的唯一分类来源 ----

export type AgentHostActionPolicy =
  | { class: "free"; tools?: readonly string[] }
  | { class: "paid"; tools: readonly string[]; preview?: boolean }
  | { class: "mixed"; paidTools: readonly string[]; freeTools: readonly string[] }
  | { class: "followup"; tools: readonly string[] }
  | { class: "control" };

// 与 Rust executor.rs estimate() 的免费表保持一致（21 个）。
export const AGENT_QUOTA_FREE_TOOLS: readonly string[] = [
  "get_capabilities", "validate_app_plan", "validate_app_runtime", "get_run_status",
  "get_app_summary", "get_app_preview", "get_app_versions", "search_apps", "get_app_memory",
  "get_write_proposal", "get_app_settings", "list_deleted_apps", "list_app_groups",
  "list_print_templates", "export_app_package", "get_task", "list_flow_entrypoints",
  "search_org_members", "get_org_structure", "get_audit_logs", "export_audit_logs",
];

// 预演：实参 input.dryRun === true 时 estimate = 0，不签发 permit。
export const AGENT_QUOTA_PREVIEW_TOOLS: readonly string[] = ["update_app", "activate_flow", "rollback_app"];

// readCapability.invoke 混合动作中的免费读工具（其余为付费）。
export const AGENT_QUOTA_FREE_READS: readonly string[] = ["get_app_memory", "search_apps"];

// 经 runService.createReadRun / completeReadRun 记录读任务的 6 个工具。
export const AGENT_QUOTA_READ_TOOLS: readonly string[] = [
  "read_app_data", "get_app_memory", "search_apps", "get_record_history", "read_view_data", "get_flow_records",
];

// tool → 主 hostAction，与 Rust executor.rs host_action() 一致（付费 20 工具 + 免费读 2 工具）。
export const AGENT_QUOTA_TOOL_HOST_ACTIONS: Readonly<Record<string, string>> = {
  create_app: "builder.createApp",
  update_app: "builder.updateApp",
  rollback_app: "builder.rollbackApp",
  activate_flow: "builder.activateFlow",
  upload_attachment: "fileService.uploadAttachment",
  get_attachment: "fileService.getAttachment",
  export_records_excel: "fileService.exportRecordsExcel",
  propose_write: "writeCapability.propose",
  propose_app_change: "writeCapability.proposeAppChange",
  import_app_package: "writeCapability.proposeAppChange",
  manage_app_group: "writeCapability.proposeAppGroupChange",
  manage_org: "writeCapability.proposeOrgChange",
  render_print_pdf: "writeCapability.proposePrintRender",
  import_records_excel: "writeCapability.proposeRecordImport",
  propose_task_decision: "writeCapability.proposeTaskDecision",
  list_tasks: "writeCapability.listTasks",
  get_flow_records: "recordInsight.getFlowRecords",
  get_record_history: "recordInsight.getRecordHistory",
  read_view_data: "viewRead.readViewData",
  read_app_data: "readCapability.invoke",
  search_apps: "readCapability.invoke",
  get_app_memory: "readCapability.invoke",
};

// 必须与宿主 AGENT_DAEMON_HOST_METHODS 的白名单一一对应（quotaHost.* 为扣除 RPC 白名单外的内部服务）。
export const AGENT_HOST_ACTION_POLICY: Readonly<Record<string, AgentHostActionPolicy>> = {
  // 无条件免费：身份、权限、只读、审计（S1-8 将在此层叠加身份复查）。
  "access.authorize": { class: "free" },
  "auditService.record": { class: "free" },
  "organizeCache.getAdmin": { class: "free" },
  "organizeCache.getAllDepartments": { class: "free" },
  "organizeCache.getAllRoles": { class: "free" },
  "organizeCache.getAllUsers": { class: "free" },
  "adminService.exportAuditLogs": { class: "free" },
  "adminService.getAuditLogs": { class: "free" },
  "adminService.getOrgStructure": { class: "free" },
  "employeeAccess.assertAppInGrantScope": { class: "free" },
  "employeeAccess.resolveRole": { class: "free" },
  "employeeAccess.loadEligibleAccountSnapshot": { class: "free" },
  "appPermission.assertCanCreateApp": { class: "free" },
  "appPermission.assertCanEditApp": { class: "free" },
  "appRegistry.listAppGroups": { class: "free" },
  "appRegistry.listDeletedApps": { class: "free" },
  "sessionService.getValidSession": { class: "free" },
  "grantService.getValidGrant": { class: "free" },
  "builder.getAppPreview": { class: "free" },
  "builder.getAppSummary": { class: "free" },
  "builder.getAppVersions": { class: "free" },
  "builder.getRunStatus": { class: "free" },
  "writeCapability.getAppSettings": { class: "free" },
  "writeCapability.getProposal": { class: "free" },
  "writeCapability.getTask": { class: "free" },
  "writeCapability.listFlowEntrypoints": { class: "free" },
  "writeCapability.listPrintTemplates": { class: "free" },
  "writeCapability.toProposalCreatedView": { class: "free" },
  "fileService.exportAppPackage": { class: "free" },
  "runtimeVerifier.validateAppRuntime": { class: "free", tools: ["validate_app_runtime", "create_app", "update_app"] },

  // 付费入口：必须带未过期的有效 permit，estimate 必须 > 0（preview 动作在实参 dryRun === true 时免 permit）。
  "builder.createApp": { class: "paid", tools: ["create_app"] },
  "builder.updateApp": { class: "paid", tools: ["update_app"], preview: true },
  "builder.activateFlow": { class: "paid", tools: ["activate_flow"], preview: true },
  "builder.rollbackApp": { class: "paid", tools: ["rollback_app"], preview: true },
  "fileService.exportRecordsExcel": { class: "paid", tools: ["export_records_excel"] },
  "fileService.uploadAttachment": { class: "paid", tools: ["upload_attachment"] },
  "fileService.getAttachment": { class: "paid", tools: ["get_attachment"] },
  "writeCapability.propose": { class: "paid", tools: ["propose_write"] },
  "writeCapability.proposeAppChange": { class: "paid", tools: ["propose_app_change", "import_app_package"] },
  "writeCapability.proposeAppGroupChange": { class: "paid", tools: ["manage_app_group"] },
  "writeCapability.proposeOrgChange": { class: "paid", tools: ["manage_org"] },
  "writeCapability.proposePrintRender": { class: "paid", tools: ["render_print_pdf"] },
  "writeCapability.proposeRecordImport": { class: "paid", tools: ["import_records_excel"] },
  "writeCapability.proposeTaskDecision": { class: "paid", tools: ["propose_task_decision"] },
  "writeCapability.listTasks": { class: "paid", tools: ["list_tasks"] },
  "recordInsight.getFlowRecords": { class: "paid", tools: ["get_flow_records"] },
  "recordInsight.getRecordHistory": { class: "paid", tools: ["get_record_history"] },
  "viewRead.readViewData": { class: "paid", tools: ["read_view_data"] },

  // 混合：readCapability.invoke（args[0] 为 tool），免费读走 freeTools，付费读必须带 permit。
  "readCapability.invoke": { class: "mixed", paidTools: ["read_app_data"], freeTools: ["get_app_memory", "search_apps"] },

  // 付费操作内跟进：permit 签名有效即可（允许已过期，供 reconcile/重启恢复收尾）。
  "builder.executeRun": { class: "followup", tools: ["create_app", "update_app"] },
  "runService.createReadRun": { class: "followup", tools: AGENT_QUOTA_READ_TOOLS },
  "runService.completeReadRun": { class: "followup", tools: AGENT_QUOTA_READ_TOOLS },
  "fileService.deliverRecordsExcel": { class: "followup", tools: ["export_records_excel"] },

  // 控制面：回执/账本核对，不执行业务；不强制 permit（携带时验签，过期豁免）。
  "quotaHost.register": { class: "control" },
  "quotaHost.observe": { class: "control" },
  "quotaHost.ack": { class: "control" },
  "quotaHost.exportBatch": { class: "control" },
};
