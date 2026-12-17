import { AgentQuotaReceipt } from "./entities";
import { bindQuota } from "./agent-quota-receipts";
import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import md5 from "md5";
import { unique } from "@common/utils/unique";
import {
  canTransitionAgentWriteProposalStatus,
  isAgentWriteTerminalStatus,
} from "@common/utils/agentGateway";
import {
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  AGENT_WRITE_PROPOSAL_STATUS,
  type AgentAppPermissionProposalType,
  type AgentApprovalMode,
  type AgentGatewayConfirmedBy,
  type AgentGatewayWriteRiskLevel,
  type AgentTaskDecision,
  type AgentWriteAction,
  type AgentWriteProposalError,
  type AgentWriteProposalKind,
  type AgentWriteProposalResult,
  type AgentWriteProposalStatus,
  type AgentWriteUndoSnapshot,
} from "@common/types/agentGateway";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AGENT_GATEWAY_MAX_UNDO_ENTRIES } from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentWriteProposal } from "./entities";

const HOUR_MS = 60 * 60 * 1000;
const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
const WRITE_ACTIONS = new Set<string>(Object.values(AGENT_WRITE_ACTION));
const APP_LIFECYCLE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.DELETE_APP,
  AGENT_WRITE_ACTION.RESTORE_APP,
  AGENT_WRITE_ACTION.COPY_APP,
  AGENT_WRITE_ACTION.IMPORT_APP,
  AGENT_WRITE_ACTION.CREATE_GROUP,
  AGENT_WRITE_ACTION.RENAME_GROUP,
  AGENT_WRITE_ACTION.DELETE_GROUP,
  AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP,
  AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP,
  AGENT_WRITE_ACTION.SORT_GROUPS,
  AGENT_WRITE_ACTION.SORT_APPS,
]);

const GROUP_ONLY_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.CREATE_GROUP,
  AGENT_WRITE_ACTION.RENAME_GROUP,
  AGENT_WRITE_ACTION.DELETE_GROUP,
  AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP,
  AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP,
  AGENT_WRITE_ACTION.SORT_GROUPS,
  AGENT_WRITE_ACTION.SORT_APPS,
]);
const SHARE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.PUBLISH_PUBLIC,
  AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC,
  AGENT_WRITE_ACTION.CREATE_ROW_SHARE,
  AGENT_WRITE_ACTION.UPDATE_ROW_SHARE,
  AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY,
  AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY,
]);
const STRUCTURE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.DELETE_FORM,
  AGENT_WRITE_ACTION.DELETE_PAGE,
]);

const ORG_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.ADD_MEMBER,
  AGENT_WRITE_ACTION.UPDATE_MEMBER,
  AGENT_WRITE_ACTION.SET_MEMBER_DISABLED,
  AGENT_WRITE_ACTION.REMOVE_MEMBER,
  AGENT_WRITE_ACTION.IMPORT_MEMBERS,
  AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT,
  AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE,
  AGENT_WRITE_ACTION.ADD_DEPARTMENT,
  AGENT_WRITE_ACTION.UPDATE_DEPARTMENT,
  AGENT_WRITE_ACTION.REMOVE_DEPARTMENT,
  AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT,
  AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS,
  AGENT_WRITE_ACTION.ADD_ROLE,
  AGENT_WRITE_ACTION.UPDATE_ROLE,
  AGENT_WRITE_ACTION.REMOVE_ROLE,
  AGENT_WRITE_ACTION.GRANT_ADMIN,
  AGENT_WRITE_ACTION.REVOKE_ADMIN,
]);
const MAX_PRINT_RECORDS = 200;

export type CreateAgentWriteProposalInput = {
  tokenId: string;
  traceId?: string;
  principalAccountId: string;
  agentClientId: string;
  sessionId: string;
  grantId: string;
  kind?: AgentWriteProposalKind;
  action: AgentWriteAction;
  riskLevel: AgentGatewayWriteRiskLevel;
  appId: string;
  tableId?: string;
  recordUuid?: string;
  recordUuids?: string[];
  flowId?: string;
  fieldIds?: string[];
  fields?: Record<string, unknown>;
  batchItems?: Array<{ recordUuid: string; fields: Record<string, unknown> }>;
  
  appPatch?: Record<string, unknown>;
  
  baseSign?: string;
  
  flowActivation?: Record<string, unknown>;
  
  appRollback?: Record<string, unknown>;
  
  permissionType?: AgentAppPermissionProposalType;
  permissions?: Record<string, unknown>;
  
  publishPages?: string[];
  publishTables?: string[];
  
  lifecycle?: Record<string, unknown>;
  
  share?: Record<string, unknown>;
  
  structure?: Record<string, unknown>;
  
  org?: Record<string, unknown>;
  
  print?: Record<string, unknown>;
  
  recordImport?: Record<string, unknown>;
  
  taskId?: string;
  taskDecision?: AgentTaskDecision;
  taskComment?: string | null;
  taskTransferOwner?: string | null;
  taskTargetNodeId?: string | null;
  diffSummary?: string;
  operationMeta?: Record<string, unknown>;
  targetType?: string;
  idempotencyKey: string;
  approvalMode?: AgentApprovalMode;
  confirmedBy?: AgentGatewayConfirmedBy;
  undoSnapshot?: AgentWriteUndoSnapshot | null;
  undoExpiresAt?: number | null;
  undoOfProposalId?: string | null;
  ttlMs?: number;
  now?: number;
};

export type AgentWriteProposalListOptions = {
  status?: AgentWriteProposalStatus;
  agentClientId?: string;
  limit?: number;
  offset?: number;
  now?: number;
};

export type CompleteAgentWriteProposalInput = {
  status: typeof AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED | typeof AGENT_WRITE_PROPOSAL_STATUS.FAILED;
  result?: AgentWriteProposalResult | null;
  error?: AgentWriteProposalError | null;
  runId?: string | null;
  undoSnapshot?: AgentWriteUndoSnapshot | null;
  undoExpiresAt?: number | null;
  now?: number;
};

const normalizeStringValue = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        result[key] = canonicalize((value as Record<string, unknown>)[key]);
        return result;
      }, {});
  }
  return value;
};

export const computeAgentWritePayloadHash = (input: {
  action: AgentWriteAction;
  appId: string;
  tableId: string;
  recordUuid?: string;
  recordUuids?: string[];
  flowId?: string;
  fields?: Record<string, unknown>;
  items?: Array<{ recordUuid: string; fields: Record<string, unknown> }>;
}): string => md5(JSON.stringify(canonicalize({
  action: input.action,
  appId: input.appId,
  tableId: input.tableId,
  recordUuid: input.recordUuid || null,
  flowId: input.flowId || null,
  fields: input.fields || {},
  ...(input.recordUuids ? { recordUuids: input.recordUuids } : {}),
  ...(input.items ? { items: input.items } : {}),
})));

export const computeAgentAppUpdateProposalHash = (input: {
  appId: string;
  baseSign: string;
  patch: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE,
  action: AGENT_WRITE_ACTION.UPDATE_APP,
  appId: input.appId,
  baseSign: input.baseSign,
  patch: input.patch,
})));

export const computeAgentFlowActivationProposalHash = (input: {
  appId: string;
  baseSign: string;
  formKey: string;
  flowKey: string;
  flowId: string;
  tableId: string;
  targetVersion: number;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE,
  action: AGENT_WRITE_ACTION.ACTIVATE_FLOW,
  appId: input.appId,
  baseSign: input.baseSign,
  formKey: input.formKey,
  flowKey: input.flowKey,
  flowId: input.flowId,
  tableId: input.tableId,
  targetVersion: input.targetVersion,
})));

export const computeAgentAppRollbackProposalHash = (input: {
  appId: string;
  baseSign: string;
  targetVersion: number;
  targetSign: string;
  pageSigns: Record<string, string>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK,
  action: AGENT_WRITE_ACTION.ROLLBACK_APP,
  appId: input.appId,
  baseSign: input.baseSign,
  targetVersion: input.targetVersion,
  targetSign: input.targetSign,
  pageSigns: input.pageSigns,
})));

export const computeAgentAppAccessProposalHash = (input: {
  appId: string;
  baseSign: string;
  permissionType: AgentAppPermissionProposalType;
  permissions: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS,
  action: AGENT_WRITE_ACTION.UPDATE_PERMISSIONS,
  appId: input.appId,
  baseSign: input.baseSign,
  permissionType: input.permissionType,
  permissions: input.permissions,
})));

export const computeAgentAppPublishProposalHash = (input: {
  appId: string;
  baseSign: string;
  pages: string[];
  tables: string[];
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH,
  action: AGENT_WRITE_ACTION.PUBLISH_INTERNAL,
  appId: input.appId,
  baseSign: input.baseSign,
  pages: input.pages,
  tables: input.tables,
})));

export const computeAgentAppShareProposalHash = (input: {
  action: AgentWriteAction;
  appId: string;
  baseSign: string;
  share: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_SHARE,
  action: input.action,
  appId: input.appId,
  baseSign: input.baseSign,
  share: input.share,
})));

export const computeAgentAppStructureProposalHash = (input: {
  action: AgentWriteAction;
  appId: string;
  structure: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE,
  action: input.action,
  appId: input.appId,
  structure: input.structure,
})));

export const computeAgentAppLifecycleProposalHash = (input: {
  action: AgentWriteAction;
  appId: string;
  lifecycle: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE,
  action: input.action,
  appId: input.appId,
  lifecycle: input.lifecycle,
})));

export const computeAgentTaskDecisionProposalHash = (input: {
  appId: string;
  taskId: string;
  decision: AgentTaskDecision;
  comment: string | null;
  transferOwner: string | null;
  targetNodeId: string | null;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION,
  action: AGENT_WRITE_ACTION.TASK_DECIDE,
  appId: input.appId,
  taskId: input.taskId,
  decision: input.decision,
  comment: input.comment,
  transferOwner: input.transferOwner,
  targetNodeId: input.targetNodeId,
})));

export const computeAgentOrgProposalHash = (input: {
  action: AgentWriteAction;
  org: Record<string, unknown>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE,
  action: input.action,
  org: input.org,
})));

export const computeAgentPrintRenderProposalHash = (input: {
  appId: string;
  tableId: string;
  printTemplateUID: string;
  recordUuids: string[];
  excelPrintSheetName?: string | string[];
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER,
  action: AGENT_WRITE_ACTION.RENDER_PRINT,
  appId: input.appId,
  tableId: input.tableId,
  printTemplateUID: input.printTemplateUID,
  recordUuids: input.recordUuids,
  excelPrintSheetName: input.excelPrintSheetName || null,
})));

export const computeAgentRecordImportProposalHash = (input: {
  appId: string;
  tableId: string;
  fileMd5: string;
  worksheet: string;
  titleRowIndex: number;
  importMode: string;
  identifierField: string;
  fillDefaultValue: boolean;
  mapping: Record<string, string>;
  subformMappings: Record<string, Record<string, string>>;
}): string => md5(JSON.stringify(canonicalize({
  kind: AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT,
  action: AGENT_WRITE_ACTION.IMPORT_RECORDS,
  appId: input.appId,
  tableId: input.tableId,
  fileMd5: input.fileMd5,
  worksheet: input.worksheet,
  titleRowIndex: input.titleRowIndex,
  importMode: input.importMode,
  identifierField: input.identifierField,
  fillDefaultValue: input.fillDefaultValue,
  mapping: input.mapping,
  subformMappings: input.subformMappings,
})));

const invalidState = (proposal: AgentWriteProposal): AgentGatewayError => (
  proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXPIRED
    ? new AgentGatewayError("WRITE_PROPOSAL_EXPIRED", "写入申请已过期，确认窗口已结束；内容不变时可用原幂等键重新提交，改动后请使用新的幂等键。")
    : new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "当前状态不允许该操作。", {
      details: { status: proposal.status },
    })
);

@Injectable()
export class AgentWriteProposalService {
  constructor(
    private readonly entityManager: EntityManager,
    private readonly configService: AgentGatewayConfigService,
  ) {}

  private get repository() {
    return this.entityManager.getRepository(AgentWriteProposal);
  }

  async create(
    input: CreateAgentWriteProposalInput,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const now = input.now ?? Date.now();
    const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
    if (!idempotencyKey || idempotencyKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
      throw new AgentGatewayError("WRITE_IDEMPOTENCY_KEY_INVALID", "幂等键长度必须为 1 到 128 个字符。");
    }
    if (!WRITE_ACTIONS.has(input.action)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入动作不合法。");
    }
    if (!input.appId && input.action !== AGENT_WRITE_ACTION.IMPORT_APP
      && !GROUP_ONLY_ACTIONS.has(input.action) && !ORG_ACTIONS.has(input.action)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入申请必须包含应用标识。");
    }
    if (input.riskLevel !== "L1" && input.riskLevel !== "L2") {
      throw new AgentGatewayError("WRITE_RISK_DENIED", "写入申请的风险等级只能是 L1 或 L2。");
    }

    const kind: AgentWriteProposalKind = this.resolveProposalKind(input.action);
    if (input.kind && input.kind !== kind) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "申请类型与写入动作不一致。");
    }
    if (kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT && input.recordImport) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "该申请不能包含批量导入参数。");
    }

    let payloadHash: string;
    let payload: Record<string, unknown>;
    let targetUuid: string;
    let fieldIds: string[] = [];
    if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE) {
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      const patch = input.appPatch;
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用更新申请必须包含预览基线签名。");
      }
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用更新申请必须包含 patch 对象。");
      }
      if (input.tableId || input.recordUuid || input.flowId
        || input.share || input.structure
        || (input.fields && Object.keys(input.fields).length)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用更新申请不能包含记录写入参数。");
      }
      payloadHash = computeAgentAppUpdateProposalHash({
        appId: input.appId,
        baseSign,
        patch,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        patch,
      };
      targetUuid = input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE) {
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "流程启用申请必须包含预览基线签名。");
      }
      const activation = input.flowActivation;
      if (!activation || typeof activation !== "object" || Array.isArray(activation)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "流程启用申请必须包含流程启用参数。");
      }
      const formKey = normalizeStringValue(activation.formKey);
      const flowKey = normalizeStringValue(activation.flowKey);
      const flowId = normalizeStringValue(input.flowId) || normalizeStringValue(activation.flowId);
      const tableId = normalizeStringValue(input.tableId) || normalizeStringValue(activation.tableId);
      const targetVersion = Number(activation.targetVersion);
      if (!formKey || !flowKey || !flowId || !tableId
        || !Number.isInteger(targetVersion) || targetVersion <= 0) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "流程启用参数不完整。");
      }
      this.assertNoRecordWriteParams(input, "流程启用申请", {
        allowTableId: true,
        allowFlowId: true,
      });
      if (input.appPatch || input.permissionType || input.permissions
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.structure
        || input.print || input.org || input.recordImport || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "流程启用申请包含不相关参数。");
      }
      payloadHash = computeAgentFlowActivationProposalHash({
        appId: input.appId,
        baseSign,
        formKey,
        flowKey,
        flowId,
        tableId,
        targetVersion,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        formKey,
        flowKey,
        flowId,
        tableId,
        targetVersion,
        precheck: activation.precheck || null,
      };
      targetUuid = flowId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK) {
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "版本回滚申请必须包含当前内容基线签名。");
      }
      const rollback = input.appRollback;
      if (!rollback || typeof rollback !== "object" || Array.isArray(rollback)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "版本回滚申请必须包含目标版本信息。");
      }
      const targetVersion = Number(rollback.targetVersion);
      const targetSign = normalizeStringValue(rollback.targetSign);
      const pageSigns = this.normalizeSignatureRecord(rollback.pageSigns);
      const livePageSigns = this.normalizeSignatureRecord(rollback.livePageSigns);
      if (!Number.isInteger(targetVersion) || targetVersion <= 0 || !targetSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "版本回滚目标版本不完整。");
      }
      this.assertNoRecordWriteParams(input, "版本回滚申请");
      if (input.appPatch || input.permissionType || input.permissions
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.structure
        || input.print || input.org || input.recordImport || input.taskId
        || input.flowActivation) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "版本回滚申请包含不相关参数。");
      }
      payloadHash = computeAgentAppRollbackProposalHash({
        appId: input.appId,
        baseSign,
        targetVersion,
        targetSign,
        pageSigns,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        targetVersion,
        targetSign,
        targetCreatedAt: Number(rollback.targetCreatedAt) || null,
        targetSource: normalizeStringValue(rollback.targetSource) || null,
        targetSummary: normalizeStringValue(rollback.targetSummary) || null,
        pageSigns,
        livePageSigns,
      };
      targetUuid = input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS) {
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "权限变更申请必须包含当前权限基线签名。");
      }
      if (input.permissionType !== "application" && input.permissionType !== "page") {
        throw new AgentGatewayError(
          "WRITE_FIELD_NOT_ALLOWED",
          "权限变更申请只支持应用级（application）与页面级（page）权限。",
        );
      }
      const permissions = input.permissions;
      if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "权限变更申请必须包含 permissions 对象。");
      }
      this.assertNoRecordWriteParams(input, "权限变更申请");
      if (input.appPatch || input.publishPages?.length || input.publishTables?.length
        || input.share || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "权限变更申请包含不相关参数。");
      }
      payloadHash = computeAgentAppAccessProposalHash({
        appId: input.appId,
        baseSign,
        permissionType: input.permissionType,
        permissions,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        permissionType: input.permissionType,
        permissions,
      };
      targetUuid = input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH) {
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "内部发布申请必须包含当前发布状态基线签名。");
      }
      const pages = this.normalizeStringList(input.publishPages);
      const tables = this.normalizeStringList(input.publishTables);
      if (!pages.length && !tables.length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "内部发布申请必须指定页面或表单。");
      }
      this.assertNoRecordWriteParams(input, "内部发布申请");
      if (input.appPatch || input.permissionType || input.permissions
        || input.share || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "内部发布申请包含不相关参数。");
      }
      payloadHash = computeAgentAppPublishProposalHash({
        appId: input.appId,
        baseSign,
        pages,
        tables,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        pages,
        tables,
      };
      targetUuid = input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE) {
      if (!SHARE_ACTIONS.has(input.action)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分享动作不合法。");
      }
      const baseSign = typeof input.baseSign === "string" ? input.baseSign.trim() : "";
      if (!baseSign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分享申请必须包含当前分享状态基线签名。");
      }
      const share = input.share;
      if (!share || typeof share !== "object" || Array.isArray(share)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分享申请必须包含 share 对象。");
      }
      this.assertNoRecordWriteParams(input, "分享申请");
      if (input.appPatch || input.permissionType || input.permissions
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分享申请包含不相关参数。");
      }
      payloadHash = computeAgentAppShareProposalHash({
        action: input.action,
        appId: input.appId,
        baseSign,
        share,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        baseSign,
        share,
      };
      targetUuid = this.resolveShareTargetUuid(share) || input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) {
      if (!STRUCTURE_ACTIONS.has(input.action)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "结构删除动作不合法。");
      }
      const structure = input.structure;
      if (!structure || typeof structure !== "object" || Array.isArray(structure)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "结构删除申请必须包含 structure 对象。");
      }
      this.assertNoRecordWriteParams(input, "结构删除申请");
      if (input.appPatch || input.permissionType || input.permissions || input.baseSign
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "结构删除申请包含不相关参数。");
      }
      payloadHash = computeAgentAppStructureProposalHash({
        action: input.action,
        appId: input.appId,
        structure,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        structure,
      };
      targetUuid = normalizeStringValue(structure.tableId)
        || normalizeStringValue(structure.pageId)
        || input.appId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE) {
      if (!APP_LIFECYCLE_ACTIONS.has(input.action)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用生命周期动作不合法。");
      }
      const lifecycle = input.lifecycle;
      if (!lifecycle || typeof lifecycle !== "object" || Array.isArray(lifecycle)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用生命周期申请必须包含 lifecycle 对象。");
      }
      this.assertNoRecordWriteParams(input, "应用生命周期申请");
      if (input.appPatch || input.permissionType || input.permissions
        || input.publishPages?.length || input.publishTables?.length
        || input.share || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用生命周期申请包含不相关参数。");
      }
      payloadHash = computeAgentAppLifecycleProposalHash({
        action: input.action,
        appId: input.appId,
        lifecycle,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        lifecycle,
      };
      targetUuid = typeof lifecycle.targetId === "string" && lifecycle.targetId
        ? lifecycle.targetId
        : (input.appId || unique(32));
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION) {
      const taskId = typeof input.taskId === "string" ? input.taskId.trim() : "";
      if (!taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "任务决定申请必须包含待办标识。");
      }
      const decision = input.taskDecision;
      if (decision !== "approve" && decision !== "reject" && decision !== "transfer"
        && decision !== "urge" && decision !== "cancel"
        && decision !== "rollback" && decision !== "continue" && decision !== "stash") {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "任务决定不合法。");
      }
      const comment = this.normalizeOptionalText(input.taskComment, "意见");
      const transferOwner = this.normalizeOptionalText(input.taskTransferOwner, "转交对象");
      const targetNodeId = this.normalizeOptionalText(input.taskTargetNodeId, "退回目标节点");
      if (decision === "transfer" && !transferOwner) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "转交决定必须指定转交对象。");
      }
      if (decision !== "transfer" && transferOwner) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有转交决定可以指定转交对象。");
      }
      if (decision === "rollback" && !targetNodeId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "退回决定必须指定目标节点。");
      }
      if (decision !== "rollback" && targetNodeId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有退回决定可以指定目标节点。");
      }
      if (comment && decision !== "approve" && decision !== "reject" && decision !== "rollback" && decision !== "stash") {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有通过、驳回、退回与暂存决定支持填写意见。");
      }
      this.assertNoRecordWriteParams(input, "任务决定申请", { allowTableId: true });
      if (input.appPatch || input.permissionType || input.permissions
        || input.publishPages?.length || input.publishTables?.length
        || input.share || input.structure) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "任务决定申请包含不相关参数。");
      }
      payloadHash = computeAgentTaskDecisionProposalHash({
        appId: input.appId,
        taskId,
        decision,
        comment,
        transferOwner,
        targetNodeId,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        taskId,
        decision,
        comment,
        transferOwner,
        targetNodeId,
      };
      targetUuid = taskId;
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE) {
      if (!ORG_ACTIONS.has(input.action)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "组织管理动作不合法。");
      }
      const org = input.org;
      if (!org || typeof org !== "object" || Array.isArray(org)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "组织管理申请必须包含 org 对象。");
      }
      if (input.appId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "组织管理申请不能包含应用标识。");
      }
      this.assertNoRecordWriteParams(input, "组织管理申请");
      if (input.appPatch || input.permissionType || input.permissions || input.baseSign
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "组织管理申请包含不相关参数。");
      }
      payloadHash = computeAgentOrgProposalHash({
        action: input.action,
        org,
      });
      payload = {
        kind,
        action: input.action,
        org,
      };
      targetUuid = this.resolveOrgTargetUuid(org) || unique(32);
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER) {
      if (input.action !== AGENT_WRITE_ACTION.RENDER_PRINT) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印动作不合法。");
      }
      const tableId = normalizeStringValue(input.tableId);
      if (!tableId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请必须包含表单标识。");
      }
      const print = input.print;
      if (!print || typeof print !== "object" || Array.isArray(print)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请必须包含 print 对象。");
      }
      const printTemplateUID = normalizeStringValue(print.printTemplateUID);
      if (!printTemplateUID) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请必须指定打印模板。");
      }
      const recordUuids = this.requireRecordUuids(input.recordUuids);
      if (recordUuids.length > MAX_PRINT_RECORDS) {
        throw new AgentGatewayError(
          "BATCH_LIMIT_EXCEEDED",
          `单次打印最多支持 ${MAX_PRINT_RECORDS} 条记录。`,
        );
      }
      const excelPrintSheetName = this.normalizePrintSheetName(print.excelPrintSheetName);
      if (input.recordUuid || input.flowId || input.batchItems?.length || input.fieldIds?.length
        || (input.fields && Object.keys(input.fields).length)
        || input.appPatch || input.permissionType || input.permissions || input.baseSign
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.structure || input.taskId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请包含不相关参数。");
      }
      payloadHash = computeAgentPrintRenderProposalHash({
        appId: input.appId,
        tableId,
        printTemplateUID,
        recordUuids,
        excelPrintSheetName,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        tableId,
        printTemplateUID,
        recordUuids,
        ...(excelPrintSheetName ? { excelPrintSheetName } : {}),
      };
      targetUuid = recordUuids[0];
    } else if (kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) {
      const tableId = normalizeStringValue(input.tableId);
      if (!tableId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入申请必须包含表单标识。");
      }
      this.assertNoRecordWriteParams(input, "批量导入申请", { allowTableId: true });
      if (input.appPatch || input.permissionType || input.permissions || input.baseSign
        || input.publishPages?.length || input.publishTables?.length
        || input.lifecycle || input.share || input.structure || input.taskId
        || input.print || input.org) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入申请包含不相关参数。");
      }
      const recordImport = this.normalizeRecordImport(input.recordImport);
      payloadHash = computeAgentRecordImportProposalHash({
        appId: input.appId,
        tableId,
        fileMd5: recordImport.fileMd5,
        worksheet: recordImport.worksheet,
        titleRowIndex: recordImport.titleRowIndex,
        importMode: recordImport.importMode,
        identifierField: recordImport.identifierField,
        fillDefaultValue: recordImport.fillDefaultValue,
        mapping: recordImport.mapping,
        subformMappings: recordImport.subformMappings,
      });
      payload = {
        kind,
        action: input.action,
        appId: input.appId,
        tableId,
        recordImport,
      };
      targetUuid = tableId;

    } else {
      if (!input.tableId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入申请必须包含表标识。");
      }
      if (input.flowId && input.action !== AGENT_WRITE_ACTION.CREATE_RECORD) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有创建记录动作可以指定流程。");
      }
      const isDeleteOrRestore = input.action === AGENT_WRITE_ACTION.DELETE_RECORDS
        || input.action === AGENT_WRITE_ACTION.RESTORE_RECORDS;
      const isBatchUpdate = input.action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS;
      let normalizedFields: Record<string, unknown> | undefined;
      let normalizedRecordUuids: string[] | undefined;
      let normalizedItems: Array<{ recordUuid: string; fields: Record<string, unknown> }> | undefined;

      if (input.action === AGENT_WRITE_ACTION.UPDATE_RECORD) {
        if (!input.recordUuid) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "更新动作必须指定记录。");
        }
        if (input.recordUuids?.length || input.batchItems?.length) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "单记录更新不能用批量参数。");
        }
        normalizedFields = this.requireFieldsObject(input.fields);
      } else if (isDeleteOrRestore) {
        normalizedRecordUuids = this.requireRecordUuids(input.recordUuids);
        if (input.recordUuid && !normalizedRecordUuids.includes(input.recordUuid)) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "记录参数不一致。");
        }
        if (input.fields && Object.keys(input.fields).length) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作不能包含字段。");
        }
      } else if (isBatchUpdate) {
        normalizedItems = this.requireBatchItems(input.batchItems);
        if (input.recordUuid || input.recordUuids?.length) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新不能用单记录参数代替 items。");
        }
        if (input.fields && Object.keys(input.fields).length) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新必须把字段放在 items 中。");
        }
      } else {
        if (input.recordUuid || input.recordUuids?.length || input.batchItems?.length) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "创建动作不能指定已有记录。");
        }
        normalizedFields = this.requireFieldsObject(input.fields);
      }

      const singleRecordUuid = input.action === AGENT_WRITE_ACTION.UPDATE_RECORD
        ? input.recordUuid
        : normalizedRecordUuids?.length === 1
          ? normalizedRecordUuids[0]
          : undefined;
      payloadHash = computeAgentWritePayloadHash({
        action: input.action,
        appId: input.appId,
        tableId: input.tableId,
        recordUuid: singleRecordUuid,
        recordUuids: normalizedRecordUuids,
        flowId: input.flowId,
        fields: normalizedFields,
        items: normalizedItems,
      });
      if (isDeleteOrRestore) {
        payload = {
          action: input.action,
          appId: input.appId,
          tableId: input.tableId,
          recordUuids: normalizedRecordUuids,
        };
      } else if (isBatchUpdate) {
        payload = {
          action: input.action,
          appId: input.appId,
          tableId: input.tableId,
          items: normalizedItems,
        };
      } else {
        payload = {
          action: input.action,
          appId: input.appId,
          tableId: input.tableId,
          recordUuid: input.recordUuid || null,
          flowId: input.flowId || null,
          fields: normalizedFields,
        };
      }
      targetUuid = singleRecordUuid || unique();
      fieldIds = Array.from(
        new Set((input.fieldIds || []).map(id => String(id || "").trim()).filter(Boolean)),
      );
    }
    const ttlMs = input.ttlMs ?? this.configService.get().writeProposalTtlMs;
    const existing = await this.repository.findOne({
      principalAccountId: input.principalAccountId,
      agentClientId: input.agentClientId,
      idempotencyKey,
    }, { refresh: true });
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new AgentGatewayError("WRITE_IDEMPOTENCY_CONFLICT", "同一幂等键已用于不同的写入请求。");
      }
      const current = await this.expireIfNeeded(existing, now);
      if (current.status === AGENT_WRITE_PROPOSAL_STATUS.EXPIRED) {
        const proposal = await this.reopenExpiredProposal(current, payload, fieldIds, now, ttlMs);
        await bindQuota(this.entityManager, { proposal }, true);
        return { proposal, reused: true };
      }
      if (current.status === AGENT_WRITE_PROPOSAL_STATUS.REJECTED
        || current.status === AGENT_WRITE_PROPOSAL_STATUS.CANCELLED) {
        throw new AgentGatewayError(
          "WRITE_PROPOSAL_STATE_INVALID",
          "原申请已失效，请使用新的幂等键重新提交。",
          { details: { proposalId: current.id, status: current.status } },
        );
      }
      await bindQuota(this.entityManager, { proposal: current }, true);
      return { proposal: current, reused: true };
    }

    const maxPerHour = this.configService.get().maxWriteProposalsPerHour;
    if (maxPerHour > 0) {
      const windowStart = now - HOUR_MS;
      const recent = await this.repository.count({
        principalAccountId: input.principalAccountId,
        agentClientId: input.agentClientId,
        createdAt: { $gte: windowStart },
      });
      if (recent >= maxPerHour) {
        const oldest = await this.repository.findOne({
          principalAccountId: input.principalAccountId,
          agentClientId: input.agentClientId,
          createdAt: { $gte: windowStart },
        }, { orderBy: { createdAt: "asc" } });
        const retryAfterMs = Math.max(1000, ((oldest?.createdAt ?? now) + HOUR_MS) - now);
        const retryTime = new Date(now + retryAfterMs);
        const retryAt = `${String(retryTime.getHours()).padStart(2, "0")}:${String(retryTime.getMinutes()).padStart(2, "0")}`;
        throw new AgentGatewayError(
          "WRITE_RATE_LIMITED",
          `写入限流：每小时最多 ${maxPerHour} 次写入申请，最近 1 小时已用满（${recent}/${maxPerHour}）。请在 ${retryAt} 之后重试（约 ${Math.ceil(retryAfterMs / 60000)} 分钟后）。`,
          {
            details: {
              limit: maxPerHour,
              used: recent,
              windowSeconds: HOUR_MS / 1000,
              retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
              retryAt,
            },
          },
        );
      }
    }

    const proposal = new AgentWriteProposal();
    proposal.tokenId = input.tokenId;
    proposal.traceId = input.traceId || null;
    proposal.principalAccountId = input.principalAccountId;
    proposal.agentClientId = input.agentClientId;
    proposal.sessionId = input.sessionId;
    proposal.grantId = input.grantId;
    proposal.kind = kind;
    proposal.action = input.action;
    proposal.targetType = input.targetType || this.resolveTargetType(kind);
    proposal.riskLevel = input.riskLevel;
    proposal.appId = input.appId;
    proposal.tableId = input.tableId || "";
    proposal.recordUuid = input.recordUuid || null;
    proposal.targetUuid = targetUuid;
    proposal.fieldIds = fieldIds;
    proposal.flowId = input.flowId || null;
    proposal.payload = payload;
    proposal.payloadHash = payloadHash;
    proposal.baseSign = input.baseSign || null;
    proposal.diffSummary = input.diffSummary || null;
    proposal.operationMeta = input.operationMeta || null;
    proposal.undoSnapshot = input.undoSnapshot || null;
    proposal.undoExpiresAt = input.undoExpiresAt || null;
    proposal.undoOfProposalId = input.undoOfProposalId || null;
    proposal.idempotencyKey = idempotencyKey;
    proposal.status = AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL;
    proposal.approvalMode = input.approvalMode || "ask";
    if (input.confirmedBy) proposal.confirmedBy = input.confirmedBy;
    proposal.expiresAt = now + ttlMs;
    proposal.createdAt = now;
    proposal.updatedAt = now;

    try {
      await bindQuota(this.entityManager, { proposal }, false);
      await this.repository.persistAndFlush(proposal);
    } catch (error) {
      const conflict = await this.repository.findOne({
        principalAccountId: input.principalAccountId,
        agentClientId: input.agentClientId,
        idempotencyKey,
      }, { refresh: true });
      if (conflict?.payloadHash === payloadHash) {
        await bindQuota(this.entityManager.fork(), { proposal: conflict }, true);
        return { proposal: conflict, reused: true };
      }
      throw error;
    }
    return { proposal, reused: false };
  }

  async getProposal(
    proposalId: string,
    principalAccountId: string,
    agentClientId?: string,
    now = Date.now(),
  ): Promise<AgentWriteProposal> {
    if (!proposalId) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在。");
    }
    const proposal = await this.repository.findOne({ id: proposalId }, { refresh: true });
    if (!proposal
      || proposal.principalAccountId !== principalAccountId
      || (agentClientId && proposal.agentClientId !== agentClientId)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在或不属于当前账号。");
    }
    return this.expireIfNeeded(proposal, now);
  }

  async list(
    principalAccountId: string,
    options: AgentWriteProposalListOptions = {},
  ): Promise<AgentWriteProposal[]> {
    const now = options.now ?? Date.now();
    await this.expireOverdue(principalAccountId, now);
    const proposals = await this.repository.find(this.buildListQuery(principalAccountId, options), {
      orderBy: { createdAt: "desc" },
      limit: options.limit,
      offset: options.offset,
    });
    const resolved = await Promise.all(proposals.map(item => this.expireIfNeeded(item, now)));
    return options.status ? resolved.filter(item => item.status === options.status) : resolved;
  }

  async count(
    principalAccountId: string,
    options: AgentWriteProposalListOptions = {},
  ): Promise<number> {
    await this.expireOverdue(principalAccountId, options.now ?? Date.now());
    return await this.repository.count(this.buildListQuery(principalAccountId, options));
  }

  private buildListQuery(
    principalAccountId: string,
    options: AgentWriteProposalListOptions,
  ): Record<string, unknown> {
    const query: Record<string, unknown> = { principalAccountId };
    if (options.agentClientId) query.agentClientId = options.agentClientId;
    if (options.status) query.status = options.status;
    return query;
  }

  private async expireOverdue(principalAccountId: string, now: number): Promise<void> {
    await this.repository.nativeUpdate(
      {
        principalAccountId,
        status: {
          $in: [
            AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL,
            AGENT_WRITE_PROPOSAL_STATUS.APPROVED,
          ],
        },
        expiresAt: { $lte: now },
      },
      {
        status: AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
        payload: null,
        updatedAt: now,
      },
    );
  }

  async approve(
    proposalId: string,
    approvedByAccountId: string,
    now = Date.now(),
    options: { confirmedBy?: AgentGatewayConfirmedBy } = {},
  ): Promise<AgentWriteProposal> {
    const proposal = await this.getProposal(proposalId, approvedByAccountId, undefined, now);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.APPROVED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return proposal;
    }
    if (proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL) {
      throw invalidState(proposal);
    }
    const confirmedBy = options.confirmedBy || "human";
    const changed = await this.transition(proposal, AGENT_WRITE_PROPOSAL_STATUS.APPROVED, {
      approvedAt: now,
      approvedByAccountId: confirmedBy === "policy" ? null : approvedByAccountId,
      confirmedBy,
      updatedAt: now,
    });
    if (!changed) {
      return this.resolveConcurrentState(proposalId, now);
    }
    return this.readProposal(proposalId);
  }

  async reject(
    proposalId: string,
    rejectedByAccountId: string,
    now = Date.now(),
  ): Promise<AgentWriteProposal> {
    const proposal = await this.getProposal(proposalId, rejectedByAccountId, undefined, now);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.REJECTED) {
      return proposal;
    }
    if (proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL) {
      throw invalidState(proposal);
    }
    const changed = await this.transition(proposal, AGENT_WRITE_PROPOSAL_STATUS.REJECTED, {
      rejectedAt: now,
      rejectedByAccountId,
      updatedAt: now,
    });
    if (!changed) {
      return this.resolveConcurrentState(proposalId, now);
    }
    return this.readProposal(proposalId);
  }

  async startExecution(
    proposalId: string,
    principalAccountId: string,
    now = Date.now(),
  ): Promise<{ proposal: AgentWriteProposal; started: boolean }> {
    const proposal = await this.getProposal(proposalId, principalAccountId, undefined, now);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return { proposal, started: false };
    }
    if (proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.APPROVED) {
      throw invalidState(proposal);
    }
    const changed = await this.transition(proposal, AGENT_WRITE_PROPOSAL_STATUS.EXECUTING, {
      executedAt: null,
      updatedAt: now,
    });
    if (!changed) {
      const current = await this.resolveConcurrentState(proposalId, now);
      return { proposal: current, started: false };
    }
    return { proposal: await this.readProposal(proposalId), started: true };
  }

  async completeExecution(
    proposalId: string,
    input: CompleteAgentWriteProposalInput,
  ): Promise<AgentWriteProposal> {
    const now = input.now ?? Date.now();
    const proposal = await this.readProposal(proposalId);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return proposal;
    }
    if (proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      throw invalidState(proposal);
    }
    const changed = await this.transition(proposal, input.status, {
      executedAt: now,
      result: input.result ?? null,
      error: input.error ?? null,
      runId: input.runId ?? null,
      ...(input.undoSnapshot !== undefined ? { undoSnapshot: input.undoSnapshot } : {}),
      ...(input.undoExpiresAt !== undefined ? { undoExpiresAt: input.undoExpiresAt } : {}),
      updatedAt: now,
    });
    if (!changed) {
      return this.resolveConcurrentState(proposalId, now);
    }
    return this.readProposal(proposalId);
  }

  async setTargetUuid(proposalId: string, targetUuid: string, now = Date.now()): Promise<void> {
    await this.repository.nativeUpdate({ id: proposalId }, { targetUuid, updatedAt: now });
  }

  async cancel(
    proposalId: string,
    reason: string,
    now = Date.now(),
  ): Promise<AgentWriteProposal> {
    const proposal = await this.readProposal(proposalId);
    if (isAgentWriteTerminalStatus(proposal.status)) {
      return proposal;
    }
    const changed = await this.transition(proposal, AGENT_WRITE_PROPOSAL_STATUS.CANCELLED, {
      cancelledAt: now,
      cancelReason: reason,
      updatedAt: now,
    });
    if (!changed) {
      return this.resolveConcurrentState(proposalId, now);
    }
    return this.readProposal(proposalId);
  }

  async cancelForGrant(
    grantId: string,
    reason: string,
    now = Date.now(),
  ): Promise<AgentWriteProposal[]> {
    const proposals = await this.repository.find({ grantId }, { orderBy: { createdAt: "desc" } });
    const cancelled: AgentWriteProposal[] = [];
    for (const proposal of proposals) {
      if (!canTransitionAgentWriteProposalStatus(
        proposal.status,
        AGENT_WRITE_PROPOSAL_STATUS.CANCELLED,
      )) {
        continue;
      }
      cancelled.push(await this.cancel(proposal.id, reason, now));
    }
    return cancelled;
  }

  async listUndoable(
    principalAccountId: string,
    now = Date.now(),
  ): Promise<AgentWriteProposal[]> {
    const proposals = await this.repository.find({
      principalAccountId,
      status: AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
      confirmedBy: "policy",
      undoneAt: null,
      undoExpiresAt: { $gt: now },
      action: { $in: [AGENT_WRITE_ACTION.UPDATE_RECORD, AGENT_WRITE_ACTION.DELETE_RECORDS] },
    }, {
      orderBy: { executedAt: "desc" },
      limit: AGENT_GATEWAY_MAX_UNDO_ENTRIES,
    });
    return proposals.filter(proposal => (
      Boolean(proposal.undoSnapshot) && proposal.undoSnapshot!.records.length === 1
    ));
  }

  async markUndoProposalCreated(proposalId: string, undoProposalId: string): Promise<void> {
    await this.repository.nativeUpdate(
      { id: proposalId, undoneAt: null },
      { undoProposalId, updatedAt: Date.now() },
    );
  }

  async markUndone(proposalId: string, undoProposalId: string, now = Date.now()): Promise<void> {
    await this.repository.nativeUpdate(
      { id: proposalId, undoneAt: null },
      { undoneAt: now, undoProposalId, updatedAt: now },
    );
  }

  async clearUndoProposal(proposalId: string, undoProposalId: string): Promise<void> {
    await this.repository.nativeUpdate(
      { id: proposalId, undoProposalId },
      { undoProposalId: null, updatedAt: Date.now() },
    );
  }

  async findProposalById(proposalId: string): Promise<AgentWriteProposal | null> {
    return await this.repository.findOne({ id: proposalId }, { refresh: true });
  }

  private async clearExpiredUndoSnapshot(
    proposal: AgentWriteProposal,
    now: number,
  ): Promise<AgentWriteProposal> {
    if (!proposal.undoSnapshot || (proposal.undoExpiresAt || 0) > now) {
      return proposal;
    }
    await this.repository.nativeUpdate(
      { id: proposal.id },
      { undoSnapshot: null, updatedAt: now },
    );
    proposal.undoSnapshot = null;
    return proposal;
  }

  private requireFieldsObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入字段必须是对象。");
    }
    return value as Record<string, unknown>;
  }

  private requireRecordUuids(value: unknown): string[] {
    if (!Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作必须提供记录列表。");
    }
    const recordUuids = Array.from(new Set(
      value.map(item => String(item || "").trim()).filter(Boolean),
    ));
    if (!recordUuids.length || recordUuids.length !== value.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "记录列表不能为空或包含重复项。");
    }
    return recordUuids;
  }

  private requireBatchItems(value: unknown): Array<{ recordUuid: string; fields: Record<string, unknown> }> {
    if (!Array.isArray(value) || !value.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新必须提供 items。");
    }
    const seen = new Set<string>();
    return value.map(item => {
      const recordUuid = String((item as { recordUuid?: unknown })?.recordUuid || "").trim();
      if (!recordUuid || seen.has(recordUuid)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新记录不能为空或重复。");
      }
      seen.add(recordUuid);
      return {
        recordUuid,
        fields: this.requireFieldsObject((item as { fields?: unknown })?.fields),
      };
    });
  }

  private resolveTargetType(kind: AgentWriteProposalKind): string {
    if (kind === AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION) return "task";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE) return "record";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) return "record_import";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE) return "app_lifecycle";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE) return "app_share";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) return "app_structure";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE) return "org";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER) return "print";
    if (kind === AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE) return "flow";
    return "app";
  }

  private resolveOrgTargetUuid(org: Record<string, unknown>): string {
    return normalizeStringValue(org.targetId)
      || normalizeStringValue(org.memberId)
      || normalizeStringValue(org.departmentId)
      || normalizeStringValue(org.roleId)
      || normalizeStringValue(org.fromUserId)
      || normalizeStringValue(org.toUserId);
  }

  private resolveShareTargetUuid(share: Record<string, unknown>): string {
    return normalizeStringValue(share.token)
      || normalizeStringValue(share.recordUuid)
      || normalizeStringValue(share.tableId);
  }

  private resolveProposalKind(action: AgentWriteAction): AgentWriteProposalKind {
    switch (action) {
    case AGENT_WRITE_ACTION.UPDATE_APP:
      return AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE;
    case AGENT_WRITE_ACTION.UPDATE_PERMISSIONS:
      return AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS;
    case AGENT_WRITE_ACTION.PUBLISH_INTERNAL:
      return AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH;
    case AGENT_WRITE_ACTION.TASK_DECIDE:
      return AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION;
    case AGENT_WRITE_ACTION.PUBLISH_PUBLIC:
    case AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC:
    case AGENT_WRITE_ACTION.CREATE_ROW_SHARE:
    case AGENT_WRITE_ACTION.UPDATE_ROW_SHARE:
    case AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY:
    case AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY:
      return AGENT_WRITE_PROPOSAL_KIND.APP_SHARE;
    case AGENT_WRITE_ACTION.DELETE_FORM:
    case AGENT_WRITE_ACTION.DELETE_PAGE:
      return AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE;
    case AGENT_WRITE_ACTION.DELETE_APP:
    case AGENT_WRITE_ACTION.RESTORE_APP:
    case AGENT_WRITE_ACTION.COPY_APP:
    case AGENT_WRITE_ACTION.IMPORT_APP:
    case AGENT_WRITE_ACTION.CREATE_GROUP:
    case AGENT_WRITE_ACTION.RENAME_GROUP:
    case AGENT_WRITE_ACTION.DELETE_GROUP:
    case AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP:
    case AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP:
    case AGENT_WRITE_ACTION.SORT_GROUPS:
    case AGENT_WRITE_ACTION.SORT_APPS:
      return AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE;
    case AGENT_WRITE_ACTION.ADD_MEMBER:
    case AGENT_WRITE_ACTION.UPDATE_MEMBER:
    case AGENT_WRITE_ACTION.SET_MEMBER_DISABLED:
    case AGENT_WRITE_ACTION.REMOVE_MEMBER:
    case AGENT_WRITE_ACTION.IMPORT_MEMBERS:
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT:
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE:
    case AGENT_WRITE_ACTION.ADD_DEPARTMENT:
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT:
    case AGENT_WRITE_ACTION.REMOVE_DEPARTMENT:
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT:
    case AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS:
    case AGENT_WRITE_ACTION.ADD_ROLE:
    case AGENT_WRITE_ACTION.UPDATE_ROLE:
    case AGENT_WRITE_ACTION.REMOVE_ROLE:
    case AGENT_WRITE_ACTION.GRANT_ADMIN:
    case AGENT_WRITE_ACTION.REVOKE_ADMIN:
      return AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE;
    case AGENT_WRITE_ACTION.RENDER_PRINT:
      return AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER;
    case AGENT_WRITE_ACTION.IMPORT_RECORDS:
      return AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT;
    case AGENT_WRITE_ACTION.ACTIVATE_FLOW:
      return AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE;
    case AGENT_WRITE_ACTION.ROLLBACK_APP:
      return AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK;
    default:
      return AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE;
    }
  }

  private normalizeRecordImport(value: unknown): {
    fileName: string;
    size: number;
    fileMd5: string;
    stagedPath: string;
    worksheet: string;
    titleRowIndex: number;
    importMode: "addData" | "overwrite";
    identifierField: string;
    fillDefaultValue: boolean;
    mapping: Record<string, string>;
    subformMappings: Record<string, Record<string, string>>;
  } {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入申请必须包含导入参数。");
    }
    const source = value as Record<string, unknown>;
    const fileName = normalizeStringValue(source.fileName);
    const fileMd5 = normalizeStringValue(source.fileMd5);
    const stagedPath = normalizeStringValue(source.stagedPath);
    const worksheet = normalizeStringValue(source.worksheet);
    if (!fileName || !fileMd5 || !stagedPath || !worksheet) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入申请缺少文件或工作表信息。");
    }
    const size = Number(source.size);
    if (!Number.isFinite(size) || size <= 0) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入文件大小不合法。");
    }
    const titleRowIndex = Number(source.titleRowIndex);
    if (!Number.isInteger(titleRowIndex) || titleRowIndex < 0) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "标题行位置必须是非负整数。");
    }
    if (source.importMode !== undefined
      && source.importMode !== "addData" && source.importMode !== "overwrite") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "导入模式只能是新增数据或覆盖更新。");
    }
    const importMode = source.importMode === "overwrite" ? "overwrite" : "addData";
    const identifierField = normalizeStringValue(source.identifierField);
    if (importMode === "overwrite" && !identifierField) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "覆盖更新必须指定唯一标识字段。");
    }
    const mapping = this.normalizeStringRecord(source.mapping, "列与字段映射");
    if (!Object.keys(mapping).length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入必须提供列与字段的映射。");
    }
    const rawSubformMappings = this.normalizeObjectRecord(source.subformMappings, "子表映射");
    const subformMappings: Record<string, Record<string, string>> = {};
    for (const [column, subMapping] of Object.entries(rawSubformMappings)) {
      subformMappings[column] = this.normalizeStringRecord(subMapping, "子表列映射");
    }
    return {
      fileName,
      size,
      fileMd5,
      stagedPath,
      worksheet,
      titleRowIndex,
      importMode,
      identifierField,
      fillDefaultValue: source.fillDefaultValue === true,
      mapping,
      subformMappings,
    };
  }

  private normalizeObjectRecord(value: unknown, label: string): Record<string, unknown> {
    if (value === undefined || value === null) return {};
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}必须是对象。`);
    }
    return value as Record<string, unknown>;
  }

  private normalizeStringRecord(value: unknown, label: string): Record<string, string> {
    const source = this.normalizeObjectRecord(value, label);
    const normalized: Record<string, string> = {};
    for (const [key, item] of Object.entries(source)) {
      const text = normalizeStringValue(item);
      if (!normalizeStringValue(key) || !text) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不能包含空值。`);
      }
      normalized[key] = text;
    }
    return normalized;
  }

  private assertNoRecordWriteParams(
    input: CreateAgentWriteProposalInput,
    label: string,
    options: { allowTableId?: boolean; allowFlowId?: boolean } = {},
  ): void {
    if ((!options.allowTableId && input.tableId)
      || input.recordUuid
      || (!options.allowFlowId && input.flowId)
      || input.recordUuids?.length || input.batchItems?.length
      || input.fieldIds?.length || (input.fields && Object.keys(input.fields).length)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不能包含记录写入参数。`);
    }
  }

  private normalizeSignatureRecord(value: unknown): Record<string, string> {
    if (value === undefined || value === null) return {};
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "页面签名必须是对象。");
    }
    const result: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const id = String(key || "").trim();
      const sign = normalizeStringValue(entry);
      if (!id || !sign) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "页面签名包含空值。");
      }
      result[id] = sign;
    }
    return result;
  }

  private normalizeStringList(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "目标列表必须是数组。");
    }
    const normalized = value.map(item => String(item || "").trim()).filter(Boolean);
    if (normalized.length !== value.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "目标列表不能包含空值。");
    }
    return Array.from(new Set(normalized));
  }

  private normalizePrintSheetName(value: unknown): string | string[] | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    if (Array.isArray(value)) {
      const normalized = value.map(item => String(item || "").trim()).filter(Boolean);
      if (!normalized.length || normalized.length !== value.length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印工作表名称不能为空。");
      }
      return Array.from(new Set(normalized));
    }
    if (typeof value !== "string") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印工作表名称必须是字符串或字符串数组。");
    }
    return value.trim() || undefined;
  }

  private normalizeOptionalText(value: unknown, label: string): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}必须是文本。`);
    }
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.length > 1000) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不能超过 1000 个字符。`);
    }
    return trimmed;
  }

  private async readProposal(proposalId: string): Promise<AgentWriteProposal> {
    const proposal = await this.repository.findOne({ id: proposalId }, { refresh: true });
    if (!proposal) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在。");
    }
    return proposal;
  }

  
  private async reopenExpiredProposal(
    proposal: AgentWriteProposal,
    payload: Record<string, unknown>,
    fieldIds: string[],
    now: number,
    ttlMs: number,
  ): Promise<AgentWriteProposal> {
    await this.repository.nativeUpdate(
      {
        id: proposal.id,
        status: AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
      },
      {
        status: AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL,
        payload,
        fieldIds,
        expiresAt: now + ttlMs,
        confirmedBy: null,
        approvedAt: null,
        approvedByAccountId: null,
        updatedAt: now,
      },
    );
    return await this.readProposal(proposal.id);
  }

  private async expireIfNeeded(
    proposal: AgentWriteProposal,
    now: number,
  ): Promise<AgentWriteProposal> {
    if (isAgentWriteTerminalStatus(proposal.status)) {
      return await this.clearExpiredUndoSnapshot(proposal, now);
    }
    if (proposal.expiresAt > now) {
      return proposal;
    }
    if (!canTransitionAgentWriteProposalStatus(proposal.status, AGENT_WRITE_PROPOSAL_STATUS.EXPIRED)) {
      return proposal;
    }
    const changed = await this.repository.nativeUpdate(
      {
        id: proposal.id,
        status: proposal.status,
        expiresAt: { $lte: now },
      },
      {
        status: AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
        payload: null,
        updatedAt: now,
      },
    );
    if (!changed) {
      return (await this.repository.findOne({ id: proposal.id }, { refresh: true })) || proposal;
    }
    return this.readProposal(proposal.id);
  }

  private async transition(
    proposal: AgentWriteProposal,
    to: AgentWriteProposalStatus,
    patch: Record<string, unknown>,
  ): Promise<boolean> {
    if (!canTransitionAgentWriteProposalStatus(proposal.status, to)) {
      throw invalidState(proposal);
    }
    const update = (em: EntityManager) => em.nativeUpdate(AgentWriteProposal,
      { id: proposal.id, status: proposal.status },
      { status: to, ...(isAgentWriteTerminalStatus(to) ? { payload: null } : {}), ...patch },
    );
    if (proposal.confirmedBy !== "policy" || !isAgentWriteTerminalStatus(to)) {
      return (await update(this.entityManager)) > 0;
    }
    return this.entityManager.transactional(async em => {
      if (!await update(em)) return false;
      await em.nativeUpdate(AgentQuotaReceipt, { proposalId: proposal.id, outcome: "" }, {
        outcome: to === "succeeded" ? "completed" : to === "cancelled" ? "cancelled" : "failed",
      });
      return true;
    });
  }

  private async resolveConcurrentState(
    proposalId: string,
    now: number,
  ): Promise<AgentWriteProposal> {
    const proposal = await this.readProposal(proposalId);
    const current = await this.expireIfNeeded(proposal, now);
    if (current.status === AGENT_WRITE_PROPOSAL_STATUS.APPROVED
      || current.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING
      || current.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || current.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED
      || current.status === AGENT_WRITE_PROPOSAL_STATUS.REJECTED
      || current.status === AGENT_WRITE_PROPOSAL_STATUS.CANCELLED) {
      return current;
    }
    throw new AgentGatewayError("WRITE_EXECUTION_CONFLICT", "申请状态已变化，请刷新后重试。", {
      details: { status: current.status },
    });
  }
}
