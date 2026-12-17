import { quotaContext } from "./agent-quota-receipts";
import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_SCOPE,
  AGENT_GATEWAY_TOOL,
  AGENT_GATEWAY_WRITE_TOOL,
  AGENT_RUN_STATUS,
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  AGENT_WRITE_PROPOSAL_STATUS,
  type AgentApprovalMode,
  type AgentGatewayConfirmedBy,
  type AgentGatewayRequestContext,
  type AgentGatewayRiskLevel,
  type AgentGatewayWriteRiskLevel,
  type AgentWriteAction,
  type AgentWriteItemReceipt,
  type AgentWriteItemStatus,
  type AgentWriteProposalError,
  type AgentWriteProposalResult,
  type AgentWriteProposalStatus,
  type AgentWriteReceipt,
  type AgentWriteUndoSnapshot,
  type AgentWriteVerification,
  type AgentWriteVerificationIssue,
} from "@common/types/agentGateway";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import { normalizeAgentApprovalMode, resolveEffectiveAgentApprovalMode } from "@common/utils/agentGateway";
import type { NocodeFormData, NocodeBody, ViewActionFieldId } from "@common/types/nocode";
import { FormTableRuntime } from "@common/types/nocode";
import type { Field, OptionFieldUID, ProcessFlow, Row, Table, TableUID } from "@common/types/project";
import type { ExcelFormColMap, ExcelSubformColMaps } from "@common/types/excel";
import { ProcessNodeType } from "@common/types/project";
import { SystemField } from "@common/types/system-field";
import { getUUIDSystemField, FormDataStage, collectTableFormulaFields, isDefaultFormulaField } from "@common/utils";
import { getFlows } from "@common/utils/flow";
import {
  getCreateOwnerSystemField,
  getNocodeDataSourceTableByUID,
  isSystemField,
} from "@common/utils/connection";
import { resolveNocodeEditorFieldEnumOptions } from "@common/utils/nocodeEditorFieldEnumOptions";
import { unique } from "@common/utils/unique";
import { RequestStorage } from "@main/middleware/request.middleware";
import { FormDataService, type UniqueValidationError } from "@main/modules/formData/form-data.service";
import { FormDataAuditService } from "@main/modules/formData/form-data-audit.service";
import { FormFlowService } from "@main/modules/formData/form-flow.service";
import { ProjectService } from "@main/modules/project/project.services";
import { NocodeService } from "@main/modules/nocode/nocode.service";
import {
  findAgentOperation,
  resolveAgentOperationConfirmation,
} from "./agent-operation.registry";
import { AgentAdminService } from "./agent-admin.service";
import { AgentAppBuilderService } from "./agent-app-builder.service";
import { AgentAppChangeService, type AgentAppChangeProposalInput } from "./agent-app-change.service";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentAppReferenceValueService, ATTACHMENT_WIDGET_TYPES, resolveFieldWidgetType } from "./agent-app-reference-value.service";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentGrantService } from "./agent-grant.service";
import { AgentPrintService } from "./agent-print.service";
import { AgentRunService } from "./agent-run.service";
import { AgentSessionService } from "./agent-session.service";
import { AgentTaskService, type AgentTaskProposalInput } from "./agent-task.service";
import { AgentTokenService } from "./agent-token.service";
import {
  AGENT_GATEWAY_DIRECT_BATCH_WRITE_LIMIT,
  AGENT_GATEWAY_MAX_BATCH_FIELD_CHANGES,
  AGENT_GATEWAY_MAX_RELATED_RECORDS,
  AGENT_GATEWAY_MAX_SUBTABLE_ROWS,
  AGENT_GATEWAY_MAX_UPDATE_FIELDS,
  AGENT_GATEWAY_UNDO_WINDOW_MS,
  AGENT_GATEWAY_MAX_UPLOAD_BYTES,
  AGENT_GATEWAY_MAX_IMPORT_ROWS,
} from "./agent-gateway.constants";
import {
  decodeAgentUploadBase64,
  removeStagedAgentUpload,
  stageAgentUpload,
  verifyAgentStagedUpload,
  type AgentStagedUpload,
} from "./agent-upload-staging";
import {
  AgentWriteProposalService,
  computeAgentAppRollbackProposalHash,
  computeAgentAppUpdateProposalHash,
  computeAgentFlowActivationProposalHash,
  computeAgentRecordImportProposalHash,
  computeAgentWritePayloadHash,
} from "./agent-write-proposal.service";
import { AgentAppBinding, type AgentRun, type AgentWriteProposal } from "./entities";

const SELECT_WIDGET_TYPES = new Set(["widget.form.radioGroup", "widget.form.treeSelect"]);
const RELATED_DATA_WIDGET_TYPE = "widget.form.relatedData";

const RELATED_RECORD_ID_PATTERN = /^[a-z0-9]{12,32}$/i;

const RISK_RANK: Record<AgentGatewayRiskLevel, number> = { L0: 0, L1: 1, L2: 2 };
const PROPOSAL_STATUSES = new Set<string>(Object.values(AGENT_WRITE_PROPOSAL_STATUS));
const DEFAULT_PROPOSAL_LIMIT = 50;
const MAX_PROPOSAL_LIMIT = 100;

export const AGENT_WRITE_ACTION_RISK: Record<AgentWriteAction, AgentGatewayWriteRiskLevel> = {
  [AGENT_WRITE_ACTION.CREATE_DRAFT]: "L1",
  [AGENT_WRITE_ACTION.CREATE_RECORD]: "L1",
  [AGENT_WRITE_ACTION.UPDATE_RECORD]: "L2",
  [AGENT_WRITE_ACTION.DELETE_RECORDS]: "L2",
  [AGENT_WRITE_ACTION.RESTORE_RECORDS]: "L2",
  [AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_APP]: "L1",
  [AGENT_WRITE_ACTION.UPDATE_PERMISSIONS]: "L2",
  [AGENT_WRITE_ACTION.PUBLISH_INTERNAL]: "L2",
  [AGENT_WRITE_ACTION.PUBLISH_PUBLIC]: "L2",
  [AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC]: "L2",
  [AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY]: "L2",
  [AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY]: "L2",
  [AGENT_WRITE_ACTION.CREATE_ROW_SHARE]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_ROW_SHARE]: "L2",
  [AGENT_WRITE_ACTION.DELETE_FORM]: "L2",
  [AGENT_WRITE_ACTION.DELETE_PAGE]: "L2",
  [AGENT_WRITE_ACTION.DELETE_APP]: "L2",
  [AGENT_WRITE_ACTION.RESTORE_APP]: "L1",
  [AGENT_WRITE_ACTION.COPY_APP]: "L1",
  [AGENT_WRITE_ACTION.CREATE_GROUP]: "L1",
  [AGENT_WRITE_ACTION.RENAME_GROUP]: "L1",
  [AGENT_WRITE_ACTION.DELETE_GROUP]: "L1",
  [AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP]: "L1",
  [AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP]: "L1",
  [AGENT_WRITE_ACTION.SORT_GROUPS]: "L1",
  [AGENT_WRITE_ACTION.SORT_APPS]: "L1",
  [AGENT_WRITE_ACTION.TASK_DECIDE]: "L2",
  [AGENT_WRITE_ACTION.ADD_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.SET_MEMBER_DISABLED]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.IMPORT_MEMBERS]: "L2",
  [AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE]: "L2",
  [AGENT_WRITE_ACTION.ADD_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT]: "L2",
  [AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS]: "L2",
  [AGENT_WRITE_ACTION.ADD_ROLE]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_ROLE]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_ROLE]: "L2",
  [AGENT_WRITE_ACTION.GRANT_ADMIN]: "L2",
  [AGENT_WRITE_ACTION.REVOKE_ADMIN]: "L2",
  [AGENT_WRITE_ACTION.RENDER_PRINT]: "L1",
  [AGENT_WRITE_ACTION.IMPORT_RECORDS]: "L1",
  [AGENT_WRITE_ACTION.IMPORT_APP]: "L2",
  [AGENT_WRITE_ACTION.ACTIVATE_FLOW]: "L1",
  [AGENT_WRITE_ACTION.ROLLBACK_APP]: "L1",
};

const DATA_WRITE_ACTIONS = new Set<AgentWriteAction>([
  AGENT_WRITE_ACTION.CREATE_DRAFT,
  AGENT_WRITE_ACTION.CREATE_RECORD,
  AGENT_WRITE_ACTION.UPDATE_RECORD,
  AGENT_WRITE_ACTION.DELETE_RECORDS,
  AGENT_WRITE_ACTION.RESTORE_RECORDS,
  AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS,
]);


const SINGLE_RECORD_SUMMARY_ACTIONS = new Set<AgentWriteAction>([
  AGENT_WRITE_ACTION.UPDATE_RECORD,
  AGENT_WRITE_ACTION.DELETE_RECORDS,
  AGENT_WRITE_ACTION.RESTORE_RECORDS,
]);


const DATA_TITLE_WIDGET_TYPES = new Set([
  "widget.form.textInput",
  "widget.form.radioGroup",
  "widget.form.treeSelect",
  "widget.form.memberSelect",
]);

const PROPOSE_INPUT_KEYS = new Set([
  "action",
  "idempotencyKey",
  "appId",
  "tableId",
  "recordUuid",
  "recordUuids",
  "flowId",
  "fields",
  "items",
]);

export type AgentWriteProposalInput = {
  action?: unknown;
  idempotencyKey?: unknown;
  appId?: unknown;
  tableId?: unknown;
  recordUuid?: unknown;
  recordUuids?: unknown;
  flowId?: unknown;
  fields?: unknown;
  items?: unknown;
};

export type AgentRecordImportProposalInput = {
  appId?: unknown;
  tableId?: unknown;
  idempotencyKey?: unknown;
  fileName?: unknown;
  contentBase64?: unknown;
  worksheet?: unknown;
  titleRowIndex?: unknown;
  importMode?: unknown;
  identifierField?: unknown;
  fillDefaultValue?: unknown;
  mapping?: unknown;
  subformMapping?: unknown;
};

export type AgentWriteProposalView = {
  proposal: AgentWriteProposal;
  reused: boolean;
};

export type AgentWriteExecutionOutcome = {
  action: AgentWriteAction;
  targetUuid: string;
  recordCreated: boolean;
  recordUpdated: boolean;
  recordDeleted?: boolean;
  recordsRestored?: boolean;
  flowTriggeredByProposal: boolean;
  verified: boolean;
  verification?: AgentWriteVerification;
  partial: boolean;
  fieldCount: number;
  computedFields?: Record<string, unknown>;
  receipt?: AgentWriteReceipt;
  undoSnapshot?: AgentWriteUndoSnapshot | null;
  recordsImported?: boolean;
  importedCount?: number;
  importFailedCount?: number;
  importErrorCount?: number;
  error?: AgentWriteProposalError | null;
};

export type AgentWriteProposalCreatedView = {
  proposalId: string;
  kind: AgentWriteProposal["kind"];
  status: string;
  action: AgentWriteAction;
  riskLevel: AgentGatewayWriteRiskLevel;
  appId: string;
  tableId: string;
  recordUuid: string | null;
  targetUuid: string;
  fieldIds: string[];
  flowId: string | null;
  payloadHash: string;
  baseSign: string | null;
  diffSummary: string | null;
  operationMeta: Record<string, unknown> | null;
  expiresAt: number;
  reused: boolean;
  approvalMode: AgentApprovalMode;
  confirmedBy: AgentGatewayConfirmedBy | null;
  requiresConfirmation: boolean;
  confirmLocation: "workbench" | "none";
  executed: boolean;
  result: AgentWriteProposalResult | null;
  error: AgentWriteProposalError | null;
  nextAction: string;
};

export type AgentWriteProposalStatusView = {
  proposalId: string;
  kind: AgentWriteProposal["kind"];
  status: string;
  action: AgentWriteAction;
  riskLevel: AgentGatewayWriteRiskLevel;
  appId: string;
  tableId: string;
  recordUuid: string | null;
  targetUuid: string;
  fieldIds: string[];
  flowId: string | null;
  payloadHash: string;
  baseSign: string | null;
  diffSummary: string | null;
  operationMeta: Record<string, unknown> | null;
  createdAt: number;
  expiresAt: number;
  approvedAt: number | null;
  confirmedBy: AgentGatewayConfirmedBy | null;
  executedAt: number | null;
  result: AgentWriteProposal["result"];
  error: AgentWriteProposal["error"];
  runId: string | null;
};

export type AgentWriteProposalDisplayField = {
  fieldId: string;
  fieldName: string;
  value: unknown;
};

export type AgentWriteProposalDisplayItem = {
  recordUuid: string;
  recordSummary: string | null;
  fields: AgentWriteProposalDisplayField[];
  receiptStatus?: AgentWriteItemStatus;
  receiptErrorCode?: string;
};

export type AgentWriteProposalDisplayView = AgentWriteProposalStatusView & {
  agentName: string;
  appName: string;
  tableName: string;
  flowName: string | null;
  recordSummary: string | null;
  fields: AgentWriteProposalDisplayField[];
  items: AgentWriteProposalDisplayItem[];
  operationSummary: {
    itemCount: number;
    fieldChangeCount: number;
  };
  undoable: boolean;
  undoExpiresAt: number | null;
  undoneAt: number | null;
  confirmable: boolean;
};

export type AgentWriteUndoView = {
  proposalId: string;
  action: AgentWriteAction;
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordUuid: string;
  recordSummary: string | null;
  executedAt: number | null;
  undoExpiresAt: number;
};

export type AgentWriteProposalActionResult = {
  proposal: AgentWriteProposal;
  view: AgentWriteProposalDisplayView;
  executed: boolean;
};

export type AgentWriteProposalQuery = {
  status?: unknown;
  limit?: unknown;
  offset?: unknown;
};

type ProposalDisplayMeta = {
  appName: string;
  table: Table | null;
  tableName: string;
  formData: NocodeFormData | null;
};

type WriteContext = {
  account: Account;
  grantId: string;
  approvalMode: AgentApprovalMode;
};

type ResolvedWriteTarget = {
  formData: NocodeFormData;
  table: Table;
  appId: string;
  tableId: TableUID;
};

type NormalizedWritePayload = {
  action: AgentWriteAction;
  appId: string;
  tableId: string;
  recordUuid?: string;
  recordUuids?: string[];
  flowId?: string;
  fields: Record<string, unknown>;
  items?: Array<{ recordUuid: string; fields: Record<string, unknown> }>;
};

type WriteItemOutcome = {
  recordUuid: string;
  status: AgentWriteItemStatus;
  errorCode?: string;
  computedFields?: Record<string, unknown>;
};

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const toProposalResult = (outcome: AgentWriteExecutionOutcome): AgentWriteProposalResult => ({
  recordCreated: outcome.recordCreated,
  recordUpdated: outcome.recordUpdated,
  flowTriggeredByProposal: outcome.flowTriggeredByProposal,
  verified: outcome.verified,
  ...(outcome.verification ? { verification: outcome.verification } : {}),
  partial: outcome.partial,
  fieldCount: outcome.fieldCount,
  ...(outcome.recordDeleted !== undefined ? { recordDeleted: outcome.recordDeleted } : {}),
  ...(outcome.recordsRestored !== undefined ? { recordsRestored: outcome.recordsRestored } : {}),
  ...(outcome.receipt ? { receipt: outcome.receipt } : {}),
  ...(outcome.computedFields ? { computedFields: outcome.computedFields } : {}),
  ...(outcome.recordsImported !== undefined ? { recordsImported: outcome.recordsImported } : {}),
  ...(outcome.importedCount !== undefined ? { importedCount: outcome.importedCount } : {}),
  ...(outcome.importFailedCount !== undefined ? { importFailedCount: outcome.importFailedCount } : {}),
  ...(outcome.importErrorCount !== undefined ? { importErrorCount: outcome.importErrorCount } : {}),
});

const buildReceipt = (items: WriteItemOutcome[]): AgentWriteReceipt => {
  const receipts: AgentWriteItemReceipt[] = items.map(item => ({
    recordUuid: item.recordUuid,
    status: item.status,
    ...(item.errorCode ? { errorCode: item.errorCode } : {}),
    ...(item.computedFields ? { computedFields: item.computedFields } : {}),
  }));
  return {
    items: receipts,
    summary: {
      total: receipts.length,
      succeeded: receipts.filter(item => item.status === "succeeded").length,
      failed: receipts.filter(item => item.status === "failed").length,
      skipped: receipts.filter(item => item.status === "skipped").length,
    },
  };
};

const isSameWriteValue = (actual: unknown, expected: unknown): boolean => {
  if (actual === expected) return true;
  if (actual === null || actual === undefined || expected === null || expected === undefined) {
    return (actual ?? null) === (expected ?? null);
  }
  return String(actual) === String(expected);
};

@Injectable()
export class AgentWriteCapabilityService {
  constructor(
    private readonly sessionService: AgentSessionService,
    private readonly grantService: AgentGrantService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly configService: AgentGatewayConfigService,
    private readonly proposalService: AgentWriteProposalService,
    private readonly runService: AgentRunService,
    private readonly projectService: ProjectService,
    private readonly formDataService: FormDataService,
    private readonly formDataAuditService: FormDataAuditService,
    private readonly formFlowService: FormFlowService,
    private readonly tokenService: AgentTokenService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly builder: AgentAppBuilderService,
    private readonly appChange: AgentAppChangeService,
    private readonly taskService: AgentTaskService,
    private readonly adminService: AgentAdminService,
    private readonly printService: AgentPrintService,
    private readonly nocodeService: NocodeService,
    private readonly entityManager: EntityManager,
    private readonly referenceValue: AgentAppReferenceValueService,
  ) {}

  async propose(
    context: AgentGatewayRequestContext,
    input: AgentWriteProposalInput,
  ): Promise<AgentWriteProposalView> {
    this.assertInputKeys(input);
    const action = this.resolveAction(input.action);
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    if (!appId || !tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入申请必须包含应用与表标识。");
    }
    const writeContext = await this.assertWriteContext(context, appId, action);
    const { target, payload } = await this.runWithAccount(writeContext.account, async () => {
      const resolvedTarget = await this.resolveWriteTarget(writeContext.account, appId, tableId);
      const resolvedPayload = await this.resolvePayload(writeContext.account, resolvedTarget, action, input);
      return { target: resolvedTarget, payload: resolvedPayload };
    });
    const operation = findAgentOperation(AGENT_GATEWAY_WRITE_TOOL.PROPOSE_WRITE, action);
    const operationConfirmation = operation
      ? resolveAgentOperationConfirmation(operation, writeContext.approvalMode)
      : "workbench";
    const itemCount = payload.recordUuids?.length || payload.items?.length || 1;
    const policyConfirmed = operationConfirmation === "policy"
      && this.canExecuteDirectly(action, writeContext.approvalMode, itemCount);
    const scope = quotaContext.getStore();
    if (scope) scope.manual = !policyConfirmed;
    const { proposal, reused } = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: context.sessionId!,
      grantId: writeContext.grantId,
      action,
      riskLevel: AGENT_WRITE_ACTION_RISK[action],
      appId: target.appId,
      tableId: target.tableId,
      recordUuid: payload.recordUuid
        || (payload.recordUuids?.length === 1 ? payload.recordUuids[0] : undefined),
      recordUuids: payload.recordUuids,
      flowId: payload.flowId,
      fieldIds: this.collectPayloadFieldIds(payload),
      fields: payload.fields,
      batchItems: payload.items,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: writeContext.approvalMode,
    });
    if (!policyConfirmed || reused) {
      return { proposal, reused };
    }
    const executed = await this.executePolicyProposal(proposal, writeContext.account);
    return { proposal: executed, reused };
  }

  
  async proposeRecordImport(
    context: AgentGatewayRequestContext,
    input: AgentRecordImportProposalInput,
  ): Promise<AgentWriteProposalView> {
    const action = AGENT_WRITE_ACTION.IMPORT_RECORDS;
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    if (!appId || !tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入必须包含应用与表标识。");
    }
    const importMode = normalizeText(input.importMode) || "addData";
    if (importMode !== "addData" && importMode !== "overwrite") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "导入模式只能是 addData 或 overwrite。");
    }
    const isOverwrite = importMode === "overwrite";
    const riskLevel = isOverwrite ? "L2" : AGENT_WRITE_ACTION_RISK[action];
    const writeContext = await this.assertWriteContext(
      context,
      appId,
      action,
      isOverwrite ? { riskLevel, riskSubject: "按唯一字段覆盖导入" } : undefined,
    );
    const fileName = normalizeText(input.fileName);
    if (!fileName) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入必须提供 Excel 文件名。");
    }
    const buffer = decodeAgentUploadBase64(
      input.contentBase64,
      AGENT_GATEWAY_MAX_UPLOAD_BYTES,
      "导入文件",
    );
    const staged = await stageAgentUpload(fileName, buffer);
    try {
      const { target, workbook } = await this.runWithAccount(writeContext.account, async () => {
        const resolvedTarget = await this.resolveWriteTarget(writeContext.account, appId, tableId);
        const parsed = await this.nocodeService.readExcelFile(staged.stagedPath);
        if (!parsed.success || !parsed.data) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", parsed.error || "Excel 文件解析失败。");
        }
        return { target: resolvedTarget, workbook: parsed.data };
      });
      const worksheet = normalizeText(input.worksheet) || String(workbook.sheets[0] || "");
      if (!worksheet || !workbook.sheets.includes(worksheet)) {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          `工作表不存在，可选工作表：${workbook.sheets.join("、") || "无"}。`,
        );
      }
      const sheet = workbook.originSheetsData[worksheet];
      if (!sheet) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "工作表内容无法读取。");
      }
      const titleRowIndex = input.titleRowIndex === undefined ? 0 : Number(input.titleRowIndex);
      if (!Number.isInteger(titleRowIndex) || titleRowIndex < 0 || titleRowIndex >= sheet.rows.length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "标题行位置超出工作表范围。");
      }
      const rowCount = Math.max(sheet.rows.length - titleRowIndex - 1, 0);
      if (rowCount > AGENT_GATEWAY_MAX_IMPORT_ROWS) {
        throw new AgentGatewayError(
          "BATCH_LIMIT_EXCEEDED",
          `单次导入最多支持 ${AGENT_GATEWAY_MAX_IMPORT_ROWS} 行数据。`,
        );
      }
      const mapping = this.normalizeImportMapping(input.mapping, target.table, sheet, titleRowIndex);
      const subformMappings = this.normalizeImportSubformMappings(
        input.subformMapping, target, mapping, sheet, titleRowIndex,
      );
      const identifierField = this.resolveImportIdentifierField(
        normalizeText(input.identifierField), importMode, mapping, sheet, titleRowIndex, target.table,
      );
      const recordImport = {
        ...staged,
        worksheet,
        titleRowIndex,
        importMode,
        identifierField,
        fillDefaultValue: input.fillDefaultValue === true,
        mapping,
        subformMappings,
      };
      const operation = findAgentOperation(AGENT_GATEWAY_TOOL.IMPORT_RECORDS_EXCEL);
      const confirmation = operation
        ? resolveAgentOperationConfirmation(operation, writeContext.approvalMode)
        : "workbench";
      const scope = quotaContext.getStore();
      if (scope) scope.manual = confirmation !== "policy";
      const created = await this.proposalService.create({
        tokenId: context.tokenId,
        traceId: context.traceId,
        principalAccountId: context.principalAccountId,
        agentClientId: context.clientId,
        sessionId: context.sessionId!,
        grantId: writeContext.grantId,
        action,
        riskLevel,
        appId: target.appId,
        tableId: target.tableId,
        recordImport,
        diffSummary: `导入工作表「${worksheet}」到「${target.table.alias || target.table.uid}」，共 ${rowCount} 行`,
        operationMeta: {
          fileName: staged.fileName,
          size: staged.size,
          worksheet,
          importMode,
          rowCount,
          mappingFieldCount: Object.keys(mapping).length,
        },
        idempotencyKey: normalizeText(input.idempotencyKey),
        approvalMode: writeContext.approvalMode,
      });
      if (created.reused) {
        await removeStagedAgentUpload(staged.stagedPath);
        return created;
      }
      if (confirmation !== "policy") {
        return created;
      }
      const executed = await this.executePolicyProposal(created.proposal, writeContext.account);
      return { proposal: executed, reused: created.reused };
    } catch (error) {
      await removeStagedAgentUpload(staged.stagedPath);
      throw error;
    }
  }

  
  async assertDirectDataWriteContext(
    context: AgentGatewayRequestContext,
    appId: string,
    riskSubject: string,
  ): Promise<Account> {
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    const writeContext = await this.assertWriteContext(
      context,
      appId,
      AGENT_WRITE_ACTION.CREATE_DRAFT,
      { riskLevel: "L1", riskSubject },
    );
    return writeContext.account;
  }

  
  async preparePhysicalRows(
    formData: NocodeFormData,
    table: Table,
    rows: Array<Record<string, unknown>>,
  ): Promise<Array<Record<string, unknown>>> {
    return await Promise.all(rows.map((row, index) => (
      this.resolvePhysicalRow(formData, table, row, index)
    )));
  }

  
  async executeRuntimeSampleWrite(input: {
    account: Account;
    appId: string;
    tableId: string;
    rows: Array<Record<string, unknown>>;
    runId?: string;
  }): Promise<{ recordUuids: string[] }> {
    const { account, appId } = input;
    if (!appId) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "缺少应用 ID。");
    }
    return await this.runWithAccount(account, async () => {
      const target = await this.resolveWriteTarget(account, appId, input.tableId);
      const uuidField = getUUIDSystemField(target.table.fields);
      if (!uuidField?.uid) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单缺少记录标识。");
      }
      const preparedRows: Array<Record<string, unknown>> = [];
      for (const raw of input.rows) {
        const row: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw || {})) {
          if (key === uuidField.uid || key === uuidField.meta?.name) continue;
          row[key] = value;
        }
        const recordUuid = normalizeText(raw?.[uuidField.uid]) || unique();
        await this.assertRequiredFieldsPresent(target, row);
        row[uuidField.uid] = recordUuid;
        preparedRows.push(row);
      }
      this.formDataService.calculateFormulaFieldsForRows(
        target.formData,
        target.table,
        preparedRows as Row[],
        { preserveProvidedDefaultFormula: true },
      );
      const result = await this.formDataAuditService.execute(
        "addData",
        {
          formData: target.formData,
          nocodeId: target.appId,
          tableUID: target.tableId,
          auditMetadata: {
            source: "agent_runtime_verify" as const,
            ...(input.runId ? { agentRunId: input.runId } : {}),
          },
        },
        () => this.formDataService.addData(
          target.formData,
          target.appId,
          target.tableId,
          preparedRows,
          { triggerTodo: true },
        ),
      );
      if (!result?.success) {
        throw new Error((result as { errorMessage?: string })?.errorMessage || "样例行写入失败。");
      }
      return { recordUuids: preparedRows.map(row => String(row[uuidField.uid] || "")) };
    });
  }

  
  async executeRuntimeSampleCleanup(input: {
    account: Account;
    appId: string;
    tableId: string;
    recordUuids: string[];
  }): Promise<{ deleted: number; purged: number; skipped: string[] }> {
    const recordUuids = (input.recordUuids || []).map(item => normalizeText(item)).filter(Boolean);
    if (!recordUuids.length) return { deleted: 0, purged: 0, skipped: [] };
    return await this.runWithAccount(input.account, async () => {
      const target = await this.resolveWriteTarget(input.account, input.appId, input.tableId);
      const uuidField = getUUIDSystemField(target.table.fields);
      if (!uuidField?.uid) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单缺少记录标识。");
      }
      const keys: OptionFieldUID[] = [[target.formData.uid, target.tableId, uuidField.uid]];
      let deleted = 0;
      let purged = 0;
      const skipped: string[] = [];
      const purgeRows: Array<Record<string, unknown>> = [];
      for (const recordUuid of recordUuids) {
        const rows = [{ [uuidField.uid]: recordUuid }];
        try {
          const result = await this.formDataAuditService.execute(
            "deleteData",
            {
              formData: target.formData,
              nocodeId: target.appId,
              tableUID: target.tableId,
              rows,
              keys,
              auditMetadata: { source: "agent_runtime_verify" as const },
            },
            () => this.formDataService.tryDeleteData(
              target.formData,
              target.appId,
              target.tableId,
              rows,
              keys,
              {},
            ),
          );
          if ((result?.successCount || 0) > 0) {
            deleted += 1;
            purgeRows.push(rows[0]);
          } else {
            skipped.push(recordUuid);
          }
        } catch {
          skipped.push(recordUuid);
        }
      }
      if (purgeRows.length) {
        try {
          const purgeResult = await this.formDataService.purgeDeletedData(
            target.formData,
            target.appId,
            target.tableId,
            purgeRows,
            keys,
          );
          purged = purgeResult?.data?.length ?? purgeRows.length;
        } catch {
          purged = 0;
        }
      }
      return { deleted, purged, skipped };
    });
  }

  private async resolvePhysicalRow(
    formData: NocodeFormData,
    table: Table,
    row: Record<string, unknown>,
    rowIndex: number,
  ): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      const field = this.findField(table, key);
      if (!field?.uid) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `rows[${rowIndex}] 字段不存在：${key}`, {
          details: { rowIndex, fieldKey: key },
        });
      }
      if (isSystemField(field)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `不允许写入系统字段：${key}`, {
          details: { rowIndex, fieldKey: key },
        });
      }
      this.assertWritableComputeField(field);
      const subTable = this.resolveSubTable(formData, field);
      result[field.uid] = subTable
        ? await this.resolvePhysicalSubTableRows(formData, subTable, value, rowIndex)
        : await this.referenceValue.normalizeFieldValue(field, value, {
          errorCode: "WRITE_PAYLOAD_INVALID",
          fieldKey: key,
          fieldName: field.alias || field.meta?.name,
          details: { rowIndex },
        });
    }
    const uuidField = getUUIDSystemField(table.fields);
    if (uuidField?.uid && !result[uuidField.uid]) {
      result[uuidField.uid] = unique();
    }
    return result;
  }

  private async resolvePhysicalSubTableRows(
    formData: NocodeFormData,
    subTable: Table,
    value: unknown,
    rowIndex: number,
  ): Promise<Array<Record<string, unknown>>> {
    if (!Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `rows[${rowIndex}] 子表字段必须是数组。`, {
        details: { rowIndex },
      });
    }
    if (value.length > AGENT_GATEWAY_MAX_SUBTABLE_ROWS) {
      throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "子表行数超过上限。", {
        details: { rowIndex, limit: AGENT_GATEWAY_MAX_SUBTABLE_ROWS },
      });
    }
    return await Promise.all(value.map(async (entry, subIndex) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `rows[${rowIndex}] 子表行必须是对象。`, {
          details: { rowIndex, subRowIndex: subIndex },
        });
      }
      return await this.resolvePhysicalRow(
        formData,
        subTable,
        entry as Record<string, unknown>,
        rowIndex,
      );
    }));
  }

  private normalizeImportMapping(
    value: unknown,
    table: Table,
    sheet: { rows: unknown[][] },
    titleRowIndex: number,
  ): Record<string, string> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入必须提供列与字段的映射。");
    }
    const fieldUids = new Set<string>((table.fields || []).map(field => field.uid as string));
    const mapping: Record<string, string> = {};
    for (const [column, fieldUid] of Object.entries(value as Record<string, unknown>)) {
      const key = this.resolveImportColumnKey(normalizeText(column), sheet, titleRowIndex);
      const uid = normalizeText(fieldUid);
      if (!uid) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "列映射的值必须是字段标识。");
      }
      if (!fieldUids.has(uid)) {
        throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", `字段 ${uid} 不属于目标表。`, {
          details: { fieldUid: uid },
        });
      }
      mapping[key] = uid;
    }
    if (!Object.keys(mapping).length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量导入必须提供列与字段的映射。");
    }
    return mapping;
  }

  
  private resolveImportColumnKey(
    key: string,
    sheet: { rows: unknown[][] },
    titleRowIndex: number,
  ): string {
    if (!key) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "列映射的键不能为空。");
    }
    if (/^col-\d+$/.test(key)) return key;
    const headerRows = sheet.rows.slice(titleRowIndex, titleRowIndex + 3);
    const matchedColumns: number[] = [];
    for (const row of headerRows) {
      (row || []).forEach((cell, index) => {
        if (cell !== null && cell !== undefined && String(cell).trim() === key
          && !matchedColumns.includes(index)) {
          matchedColumns.push(index);
        }
      });
    }
    if (matchedColumns.length === 1) return `col-${matchedColumns[0]}`;
    if (matchedColumns.length > 1) {
      throw new AgentGatewayError(
        "WRITE_PAYLOAD_INVALID",
        `表头「${key}」对应多列，请改用 col-N 指定列号。`,
      );
    }
    const headers = (headerRows[0] || [])
      .map(cell => (cell === null || cell === undefined ? "" : String(cell).trim()))
      .filter(Boolean);
    throw new AgentGatewayError(
      "WRITE_PAYLOAD_INVALID",
      `未找到表头「${key}」，可用表头：${headers.join("、") || "无"}；也可以直接使用 col-N。`,
    );
  }

  private normalizeImportSubformMappings(
    value: unknown,
    target: ResolvedWriteTarget,
    mapping: Record<string, string>,
    sheet: { rows: unknown[][] },
    titleRowIndex: number,
  ): Record<string, Record<string, string>> {
    if (value === undefined || value === null) return {};
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表映射必须是对象。");
    }
    const result: Record<string, Record<string, string>> = {};
    for (const [column, subValue] of Object.entries(value as Record<string, unknown>)) {
      const key = this.resolveImportColumnKey(normalizeText(column), sheet, titleRowIndex);
      if (!mapping[key]) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表映射必须对应已映射的父列。");
      }
      const parentField = (target.table.fields || []).find(field => field.uid === mapping[key]);
      const subTableUID = parentField?.meta?.extra?.subTableUID?.at(-1);
      const subTable = subTableUID
        ? (target.formData.tables || []).find(table => table.uid === subTableUID)
        : undefined;
      if (!subTable) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `列 ${key} 不是子表单字段，不能配置子表映射。`);
      }
      if (!subValue || typeof subValue !== "object" || Array.isArray(subValue)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表列映射必须是对象。");
      }
      const inner: Record<string, string> = {};
      for (const [subColumn, fieldUid] of Object.entries(subValue as Record<string, unknown>)) {
        const subKey = this.resolveImportColumnKey(normalizeText(subColumn), sheet, titleRowIndex);
        const uid = normalizeText(fieldUid);
        if (!uid) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表列映射的值必须是字段标识。");
        }
        if (!(subTable.fields || []).some(field => field.uid === uid)) {
          throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", `字段 ${uid} 不属于子表「${subTable.alias || subTable.uid}」。`, {
            details: { fieldUid: uid, subTableUID },
          });
        }
        inner[subKey] = uid;
      }
      if (!Object.keys(inner).length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表映射不能为空。");
      }
      result[key] = inner;
    }
    return result;
  }

  private resolveImportIdentifierField(
    identifierField: string,
    importMode: string,
    mapping: Record<string, string>,
    sheet: { rows: unknown[][] },
    titleRowIndex: number,
    table: Table,
  ): string {
    if (importMode !== "overwrite") return "";
    if (!identifierField) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "覆盖更新必须指定唯一标识字段。");
    }
    if ((table.fields || []).some(field => field.uid === identifierField)) {
      if (!Object.values(mapping).includes(identifierField)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "唯一标识字段必须包含在 mapping 中。", {
          details: { identifierField },
        });
      }
      return identifierField;
    }
    const columnKey = this.resolveImportColumnKey(identifierField, sheet, titleRowIndex);
    const mappedUid = mapping[columnKey];
    if (mappedUid) return mappedUid;
    throw new AgentGatewayError(
      "WRITE_FIELD_NOT_ALLOWED",
      "唯一标识字段必须是目标表字段 UID，或 mapping 中已映射的列键。",
      { details: { identifierField } },
    );
  }

  async proposeAppChange(
    context: AgentGatewayRequestContext,
    input: AgentAppChangeProposalInput,
  ): Promise<AgentWriteProposalView> {
    const action = normalizeText(input.action);
    const isImport = action === AGENT_WRITE_ACTION.IMPORT_APP;
    const account = isImport
      ? (await this.assertAppChangeActor(context)).account
      : await this.assertAppChangeContext(context, normalizeText(input.appId));
    const operation = findAgentOperation(
      AGENT_GATEWAY_TOOL.PROPOSE_APP_CHANGE,
      action,
    );
    const confirmation = operation
      ? resolveAgentOperationConfirmation(operation, context.approvalMode)
      : "workbench";

    const restoreNeedsWorkbench = action === AGENT_WRITE_ACTION.RESTORE_APP
      && normalizeAgentApprovalMode(context.approvalMode) !== AGENT_APPROVAL_MODE.FULL;
    const scope = quotaContext.getStore();
    if (scope) scope.manual = confirmation !== "policy" || restoreNeedsWorkbench;
    const created = await this.appChange.propose(context, account, input);
    if (created.reused) return created;
    if (confirmation !== "policy" || restoreNeedsWorkbench) return created;
    const executed = await this.confirmManagedProposal(created.proposal, account, "app", "policy");
    return { proposal: executed.proposal, reused: created.reused };
  }

  async proposeAppGroupChange(
    context: AgentGatewayRequestContext,
    input: AgentAppChangeProposalInput,
  ): Promise<AgentWriteProposalView> {
    const { account } = await this.assertAppChangeActor(context);
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "仅系统管理员可以管理应用分组。");
    }
    const operation = findAgentOperation(
      AGENT_GATEWAY_TOOL.MANAGE_APP_GROUP,
      normalizeText(input.action),
    );
    const confirmation = operation
      ? resolveAgentOperationConfirmation(operation, context.approvalMode)
      : "workbench";
    const scope = quotaContext.getStore();
    if (scope) scope.manual = confirmation !== "policy";
    const created = await this.appChange.proposeGroupChange(context, account, input);
    if (created.reused) return created;
    if (confirmation !== "policy") return created;
    const executed = await this.confirmManagedProposal(created.proposal, account, "app", "policy");
    return { proposal: executed.proposal, reused: created.reused };
  }

  
  async proposeOrgChange(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ): Promise<AgentWriteProposalView> {
    const principalAccountId = normalizeText(context.principalAccountId);
    const account = await this.employeeAccess.loadEligibleAccount(principalAccountId);
    const scope = quotaContext.getStore();
    if (scope) scope.manual = true;
    return await this.adminService.proposeOrgChange(context, account, input);
  }

  async getAppSettings(
    context: AgentGatewayRequestContext,
    input: { appId?: unknown },
  ): Promise<unknown> {
    const appId = normalizeText(input.appId);
    const account = await this.assertAppChangeContext(context, appId);
    return await this.appChange.getSettings(account, appId);
  }

  async listPrintTemplates(
    context: AgentGatewayRequestContext,
    input: { appId?: unknown; tableId?: unknown },
  ): Promise<unknown> {
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    const account = await this.assertAppChangeContext(context, appId);
    await this.appPermission.assertCanEditApp(account.id!, appId);
    return await this.printService.listTemplates(account, appId, tableId);
  }

  
  async proposePrintRender(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ): Promise<AgentWriteProposalView> {
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    const { account, grant } = await this.assertAppChangeTarget(context, appId);
    await this.appPermission.assertCanEditApp(account.id!, appId);
    const printTemplateUID = normalizeText(input.printTemplateUID);
    if (!tableId || !printTemplateUID) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请必须包含表单与打印模板标识。");
    }
    const recordUuids = Array.isArray(input.recordUuids)
      ? Array.from(new Set(input.recordUuids.map(item => normalizeText(item)).filter(Boolean)))
      : [];
    if (!recordUuids.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "打印申请必须指定记录。");
    }
    const template = await this.printService.describeTemplate(
      account,
      appId,
      tableId,
      printTemplateUID,
    );
    const operation = findAgentOperation(AGENT_GATEWAY_TOOL.RENDER_PRINT_PDF);
    const confirmation = operation
      ? resolveAgentOperationConfirmation(operation, context.approvalMode)
      : "workbench";
    const scope = quotaContext.getStore();
    if (scope) scope.manual = confirmation !== "policy";
    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: context.sessionId!,
      grantId: grant.id,
      action: AGENT_WRITE_ACTION.RENDER_PRINT,
      riskLevel: AGENT_WRITE_ACTION_RISK[AGENT_WRITE_ACTION.RENDER_PRINT],
      appId,
      tableId,
      recordUuids,
      print: {
        printTemplateUID,
        ...(typeof input.excelPrintSheetName === "string" || Array.isArray(input.excelPrintSheetName)
          ? { excelPrintSheetName: input.excelPrintSheetName }
          : {}),
      },
      operationMeta: {
        printTemplateUID,
        printTemplateName: template.name,
        printTemplateType: template.type,
        printMode: template.mode,
        recordCount: recordUuids.length,
      },
      diffSummary: `按打印模板「${template.name}」生成 ${recordUuids.length} 条记录的打印 PDF`,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode,
    });
    if (created.reused) return created;
    if (confirmation !== "policy") return created;
    const executed = await this.confirmManagedProposal(created.proposal, account, "print", "policy");
    return { proposal: executed.proposal, reused: created.reused };
  }

  async listTasks(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    return await this.taskService.listTasks(context, account, input);
  }

  async getTask(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    return await this.taskService.getTask(context, account, input);
  }

  async listFlowEntrypoints(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    return await this.taskService.listFlowEntrypoints(context, account, input);
  }

  async proposeTaskDecision(
    context: AgentGatewayRequestContext,
    input: AgentTaskProposalInput,
  ): Promise<AgentWriteProposalView> {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    const operation = findAgentOperation(
      AGENT_GATEWAY_TOOL.PROPOSE_TASK_DECISION,
      AGENT_WRITE_ACTION.TASK_DECIDE,
    );
    const confirmation = operation
      ? resolveAgentOperationConfirmation(operation, context.approvalMode)
      : "workbench";
    const scope = quotaContext.getStore();
    if (scope) scope.manual = confirmation !== "policy";
    const created = await this.taskService.propose(context, account, input);
    if (created.reused) return created;
    if (confirmation !== "policy") return created;
    const executed = await this.confirmManagedProposal(created.proposal, account, "task", "policy");
    return { proposal: executed.proposal, reused: created.reused };
  }

  
  private async assertAppChangeContext(
    context: AgentGatewayRequestContext,
    appId: string,
  ): Promise<Account> {
    return (await this.assertAppChangeTarget(context, appId)).account;
  }

  private async assertAppChangeTarget(
    context: AgentGatewayRequestContext,
    appId: string,
  ): Promise<{ account: Account; grant: Awaited<ReturnType<AgentGrantService["getValidGrant"]>> }> {
    const actor = await this.assertAppChangeActor(context);
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    if (actor.grant.appScope.mode === "selected" && !actor.grant.appScope.appIds.includes(appId)) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
        details: { appId },
      });
    }
    return actor;
  }

  private async assertAppChangeActor(
    context: AgentGatewayRequestContext,
  ): Promise<{ account: Account; grant: Awaited<ReturnType<AgentGrantService["getValidGrant"]>> }> {
    const principalAccountId = normalizeText(context.principalAccountId);
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少明确的账号上下文，已拒绝执行。");
    }
    if (normalizeText(context.runAsAccountId) !== principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "执行主体必须与授权主体一致。");
    }
    if (context.runAsAccountType !== "human" || context.executionMode !== "interactive") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少交互式人工执行上下文，已拒绝执行。");
    }
    if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_READ)
      || !context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_BUILD)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含应用构建权限。");
    }
    const now = Date.now();
    const session = await this.sessionService.getValidSession(normalizeText(context.sessionId), now);
    if (session.principalAccountId !== principalAccountId
      || session.agentClientId !== context.clientId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    const grant = await this.grantService.getValidGrant(
      normalizeText(context.grantId),
      principalAccountId,
      context.clientId,
      now,
    );
    if (grant.sessionId && grant.sessionId !== session.id) {
      throw new AgentGatewayError("GRANT_REVOKED", "授权与会话不匹配，请重新授权。");
    }
    const account = await this.employeeAccess.loadEligibleAccount(principalAccountId);
    return { account, grant };
  }

  
  private canExecuteDirectly(
    action: AgentWriteAction,
    approvalMode: AgentApprovalMode,
    itemCount: number,
  ): boolean {
    if (approvalMode === AGENT_APPROVAL_MODE.ASK) return false;
    if (action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS
      || action === AGENT_WRITE_ACTION.DELETE_RECORDS
      || action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      return approvalMode === AGENT_APPROVAL_MODE.FULL
        && itemCount <= AGENT_GATEWAY_DIRECT_BATCH_WRITE_LIMIT;
    }
    return true;
  }

  
  private async executePolicyProposal(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposal> {
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE
      && proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) {
      throw new AgentGatewayError("OPERATION_CONFIRM_REQUIRED", "该申请只能由本人在工作台确认。");
    }
    const now = Date.now();
    await this.proposalService.approve(proposal.id, account.id!, now, { confirmedBy: "policy" });
    const started = await this.proposalService.startExecution(proposal.id, account.id!, now);
    if (!started.started) {
      return started.proposal;
    }
    const result = await this.runProposalExecution(started.proposal, account, "write.policy");
    return result.proposal;
  }

  async executeByProposal(
    proposal: AgentWriteProposal,
    accountId: string,
  ): Promise<AgentWriteExecutionOutcome> {
    const principalAccountId = normalizeText(accountId);
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前写入缺少明确的账号上下文，已拒绝执行。");
    }
    if (proposal.principalAccountId !== principalAccountId) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在或不属于当前账号。");
    }
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE
      && proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) {
      throw new AgentGatewayError("OPERATION_CONFIRM_REQUIRED", "该申请只能由本人在工作台确认。");
    }
    if (!proposal.payload) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已清理，不能再次执行。");
    }
    await this.assertProposalAuthorization(proposal);
    const account = await this.employeeAccess.loadEligibleAccount(principalAccountId);
    this.employeeAccess.assertWriteEnabled(account);
    return await this.runWithAccount(account, async () => {
      if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) {
        return await this.executeRecordImport(proposal, account);
      }
      const target = await this.resolveWriteTarget(account, proposal.appId, proposal.tableId);
      const payload = this.readProposalPayload(proposal);
      await this.assertPayloadWritable(target, proposal.action, payload);
      await this.assertDataPermission(target, proposal);
      const undoSnapshot = await this.captureUndoSnapshot(target, proposal, payload);
      const outcome = await this.dispatchWrite(target, proposal, payload);
      outcome.undoSnapshot = undoSnapshot;
      return await this.verifyWrite(target, proposal, payload, account, outcome);
    });
  }

  
  private async executeRecordImport(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteExecutionOutcome> {
    const recordImport = this.readRecordImportPayload(proposal);
    const target = await this.resolveWriteTarget(account, proposal.appId, proposal.tableId);
    await this.assertDataPermission(target, proposal);
    await verifyAgentStagedUpload(
      recordImport.stagedPath,
      { size: recordImport.size, fileMd5: recordImport.fileMd5 },
      "导入文件",
    );
    try {
      const result = await this.nocodeService.importExcelData(
        proposal.appId,
        target.tableId,
        // FORM_EDITOR 会跳过数据变更流程；与数据管理页一致改用 BOARD_EDITOR 触发（后台队列异步派发）。
        FormTableRuntime.BOARD_EDITOR,
        {
          fullPath: recordImport.stagedPath.replace(/\\/g, "/"),
          worksheet: recordImport.worksheet,
          importMode: recordImport.importMode,
          identifierField: recordImport.identifierField,
          fillDefaultValue: recordImport.fillDefaultValue,
        },
        recordImport.mapping as ExcelFormColMap,
        recordImport.subformMappings as ExcelSubformColMaps,
        recordImport.titleRowIndex,
      );
      const addedCount = Math.max(Number(result?.addedCount) || 0, 0);
      const updatedCount = Math.max(Number(result?.updatedCount) || 0, 0);
      const importedCount = Math.max(Number(result?.successImportCount) || 0, 0);
      const failedCount = Math.max((Number(result?.total) || 0) - importedCount, 0);
      return {
        action: proposal.action,
        targetUuid: proposal.targetUuid,
        recordCreated: addedCount > 0,
        recordUpdated: updatedCount > 0,
        flowTriggeredByProposal: false,
        verified: importedCount > 0 && failedCount === 0,
        partial: failedCount > 0,
        fieldCount: 0,
        recordsImported: importedCount > 0,
        importedCount,
        importFailedCount: failedCount,
        importErrorCount: result?.errorReport ? failedCount : 0,
      };
    } finally {
      await removeStagedAgentUpload(recordImport.stagedPath);
    }
  }

  private readRecordImportPayload(proposal: AgentWriteProposal): AgentStagedUpload & {
    worksheet: string;
    titleRowIndex: number;
    importMode: "addData" | "overwrite";
    identifierField: string;
    fillDefaultValue: boolean;
    mapping: Record<string, string>;
    subformMappings: Record<string, Record<string, string>>;
  } {
    const payload = proposal.payload as { recordImport?: unknown } | null;
    const value = payload?.recordImport;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const source = value as Record<string, unknown>;
    const mapping = source.mapping;
    const subformMappings = source.subformMappings;
    const titleRowIndex = Number(source.titleRowIndex);
    const size = Number(source.size);
    if (typeof source.stagedPath !== "string" || !source.stagedPath
      || typeof source.fileMd5 !== "string" || !source.fileMd5
      || typeof source.worksheet !== "string" || !source.worksheet
      || !Number.isFinite(size) || size <= 0
      || !Number.isInteger(titleRowIndex) || titleRowIndex < 0
      || (source.importMode !== "addData" && source.importMode !== "overwrite")
      || !mapping || typeof mapping !== "object" || Array.isArray(mapping)
      || !subformMappings || typeof subformMappings !== "object" || Array.isArray(subformMappings)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return {
      fileName: String(source.fileName || ""),
      size,
      fileMd5: source.fileMd5,
      stagedPath: source.stagedPath,
      worksheet: source.worksheet,
      titleRowIndex,
      importMode: source.importMode,
      identifierField: typeof source.identifierField === "string" ? source.identifierField : "",
      fillDefaultValue: source.fillDefaultValue === true,
      mapping: mapping as Record<string, string>,
      subformMappings: subformMappings as Record<string, Record<string, string>>,
    };
  }

  async getProposal(
    context: AgentGatewayRequestContext,
    input: { proposalId?: unknown },
  ): Promise<AgentWriteProposalStatusView> {
    const principalAccountId = normalizeText(context.principalAccountId);
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前查询缺少明确的账号上下文。");
    }
    const account = await this.employeeAccess.loadEligibleAccount(principalAccountId);
    const now = Date.now();
    const session = await this.sessionService.getValidSession(normalizeText(context.sessionId), now);
    if (session.principalAccountId !== principalAccountId
      || session.agentClientId !== context.clientId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    const proposal = await this.proposalService.getProposal(
      normalizeText(input.proposalId),
      principalAccountId,
      context.clientId,
      now,
    );
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK) {
      if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_READ)
        || !context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_BUILD)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.APP_READ)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.APP_BUILD)) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含应用构建权限。");
      }
      if (proposal.sessionId !== session.id) {
        throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在或不属于当前会话。");
      }
      return this.toProposalStatusView(proposal);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER) {
      if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_READ)
        || !context.scopes.includes(AGENT_GATEWAY_SCOPE.APP_BUILD)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.APP_READ)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.APP_BUILD)) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含应用构建权限。");
      }
      if (proposal.sessionId !== session.id) {
        throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "申请不存在或不属于当前会话。");
      }
      return this.toProposalStatusView(proposal);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION) {
      if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含待办读取权限。");
      }
      const taskGrant = await this.grantService.getValidGrant(
        normalizeText(context.grantId),
        principalAccountId,
        context.clientId,
        now,
      );
      if (taskGrant.sessionId && taskGrant.sessionId !== session.id) {
        throw new AgentGatewayError("GRANT_REVOKED", "授权与会话不匹配，请重新授权。");
      }
      if (!taskGrant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)) {
        throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不包含待办读取权限。");
      }
      if (taskGrant.appScope.mode === "selected"
        && !taskGrant.appScope.appIds.includes(proposal.appId)) {
        throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
          details: { appId: proposal.appId },
        });
      }
      if (proposal.sessionId !== session.id || proposal.grantId !== taskGrant.id) {
        throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "申请不存在或不属于当前会话。");
      }
      return this.toProposalStatusView(proposal);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE) {
      if (!context.scopes.includes(AGENT_GATEWAY_SCOPE.ADMIN)
        || !session.scopes.includes(AGENT_GATEWAY_SCOPE.ADMIN)) {
        throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含管理员权限。");
      }
      if (proposal.sessionId !== session.id) {
        throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "申请不存在或不属于当前会话。");
      }
      return this.toProposalStatusView(proposal);
    }
    this.employeeAccess.assertWriteEnabled(account);
    const grant = await this.grantService.getValidGrant(
      normalizeText(context.grantId),
      principalAccountId,
      context.clientId,
      now,
    );
    if (grant.sessionId && grant.sessionId !== session.id) {
      throw new AgentGatewayError("GRANT_REVOKED", "写入授权与会话不匹配，请重新授权。");
    }
    if (!grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      || !grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_WRITE)) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不包含数据写入权限。");
    }
    this.grantService.assertWriteToolAllowed(grant, AGENT_GATEWAY_WRITE_TOOL.GET_WRITE_PROPOSAL);
    if (proposal.sessionId !== session.id || proposal.grantId !== grant.id) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在或不属于当前会话。");
    }
    return this.toProposalStatusView(proposal);
  }

  async listProposalsForAccount(
    accountId: string,
    query: AgentWriteProposalQuery = {},
  ): Promise<AgentWriteProposalDisplayView[]> {
    const account = await this.resolveProposalAccount(accountId);
    const proposals = await this.proposalService.list(account.id!, {
      status: this.parseStatus(query.status),
      limit: this.parseLimit(query.limit),
      offset: this.parseOffset(query.offset),
    });
    return await this.toDisplayViews(proposals, { includeValues: true });
  }

  async countProposalsForAccount(
    accountId: string,
    query: AgentWriteProposalQuery = {},
  ): Promise<number> {
    const account = await this.resolveProposalAccount(accountId);
    return await this.proposalService.count(account.id!, {
      status: this.parseStatus(query.status),
    });
  }

  async getProposalForAccount(
    accountId: string,
    proposalId: string,
  ): Promise<AgentWriteProposalDisplayView> {
    const account = await this.resolveProposalAccount(accountId);
    const proposal = await this.proposalService.getProposal(
      normalizeText(proposalId),
      account.id!,
    );
    return await this.toDisplayView(proposal, { includeValues: true });
  }

  async listUndoableProposals(accountId: string): Promise<AgentWriteUndoView[]> {
    const account = await this.resolveProposalAccount(accountId);
    const proposals = await this.proposalService.listUndoable(account.id!);
    const cache = new Map<string, Promise<ProposalDisplayMeta>>();
    const views: AgentWriteUndoView[] = [];
    for (const proposal of proposals) {
      const record = proposal.undoSnapshot?.records[0];
      if (!record) continue;
      const meta = await this.resolveProposalMeta(proposal, cache);
      views.push({
        proposalId: proposal.id,
        action: proposal.action,
        appId: proposal.appId,
        appName: meta.appName,
        tableId: proposal.tableId,
        tableName: meta.tableName,
        recordUuid: record.recordUuid,
        recordSummary: record.summary || null,
        executedAt: proposal.executedAt || null,
        undoExpiresAt: proposal.undoExpiresAt || 0,
      });
    }
    return views;
  }

  
  async createUndoProposal(
    accountId: string,
    proposalId: string,
  ): Promise<AgentWriteProposalActionResult> {
    const account = await this.resolveProposalAccount(accountId);
    this.employeeAccess.assertWriteEnabled(account);
    const original = await this.proposalService.getProposal(
      normalizeText(proposalId),
      account.id!,
    );
    const now = Date.now();
    const snapshot = original.undoSnapshot;
    const unavailable = () => new AgentGatewayError(
      "UNDO_UNAVAILABLE",
      "该操作已超过可撤销窗口或不支持撤销。",
    );
    if (original.status !== AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || original.confirmedBy !== "policy"
      || original.undoneAt
      || original.undoOfProposalId
      || !snapshot
      || snapshot.records.length !== 1
      || !original.undoExpiresAt
      || original.undoExpiresAt <= now) {
      throw unavailable();
    }
    if (original.action !== AGENT_WRITE_ACTION.UPDATE_RECORD
      && original.action !== AGENT_WRITE_ACTION.DELETE_RECORDS) {
      throw unavailable();
    }
    if (original.undoProposalId) {
      const pending = await this.proposalService.findProposalById(original.undoProposalId);
      if (pending && (pending.status === AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL
        || pending.status === AGENT_WRITE_PROPOSAL_STATUS.APPROVED
        || pending.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING)) {
        return {
          proposal: pending,
          view: await this.toDisplayView(pending, { includeValues: true }),
          executed: false,
        };
      }
    }
    const record = snapshot.records[0];
    const isUpdate = original.action === AGENT_WRITE_ACTION.UPDATE_RECORD;
    const { proposal } = await this.proposalService.create({
      tokenId: original.tokenId,
      traceId: original.traceId || undefined,
      principalAccountId: original.principalAccountId,
      agentClientId: original.agentClientId,
      sessionId: original.sessionId,
      grantId: original.grantId,
      action: isUpdate ? AGENT_WRITE_ACTION.UPDATE_RECORD : AGENT_WRITE_ACTION.RESTORE_RECORDS,
      riskLevel: AGENT_WRITE_ACTION_RISK[isUpdate
        ? AGENT_WRITE_ACTION.UPDATE_RECORD
        : AGENT_WRITE_ACTION.RESTORE_RECORDS],
      appId: original.appId,
      tableId: original.tableId,
      ...(isUpdate
        ? {
          recordUuid: record.recordUuid,
          fields: (snapshot as Extract<AgentWriteUndoSnapshot, { kind: "update_record" }>)
            .records[0].previousFields,
        }
        : { recordUuid: record.recordUuid, recordUuids: [record.recordUuid] }),
      fieldIds: isUpdate
        ? Object.keys((snapshot as Extract<AgentWriteUndoSnapshot, { kind: "update_record" }>)
          .records[0].previousFields)
        : [],
      idempotencyKey: `undo:${original.id}:${now}`,
      approvalMode: AGENT_APPROVAL_MODE.ASK,
      undoOfProposalId: original.id,
      now,
    });
    await this.proposalService.markUndoProposalCreated(original.id, proposal.id);
    return {
      proposal,
      view: await this.toDisplayView(proposal, { includeValues: true }),
      executed: false,
    };
  }


  async listProposalsForAdmin(
    accountId: string,
    query: AgentWriteProposalQuery = {},
  ): Promise<AgentWriteProposalDisplayView[]> {
    const targetAccountId = normalizeText(accountId);
    if (!targetAccountId || targetAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "缺少明确的员工账号。");
    }
    const proposals = await this.proposalService.list(targetAccountId, {
      status: this.parseStatus(query.status),
      limit: this.parseLimit(query.limit),
      offset: this.parseOffset(query.offset),
    });
    return await this.toDisplayViews(proposals, { includeValues: false });
  }

  async confirmProposal(
    accountId: string,
    proposalId: string,
  ): Promise<AgentWriteProposalActionResult> {
    const account = await this.resolveProposalAccount(accountId);
    const proposal = await this.proposalService.getProposal(
      normalizeText(proposalId),
      account.id!,
    );
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE) {
      return await this.confirmAppUpdateProposal(proposal, account);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE) {
      return await this.confirmFlowActivationProposal(proposal, account);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK) {
      return await this.confirmAppRollbackProposal(proposal, account);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE
      || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) {
      return await this.confirmManagedProposal(proposal, account, "app");
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER) {
      return await this.confirmManagedProposal(proposal, account, "print");
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION) {
      return await this.confirmManagedProposal(proposal, account, "task");
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE) {
      return await this.confirmManagedProposal(proposal, account, "org");
    }
    this.employeeAccess.assertWriteEnabled(account);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      return await this.recoverExecutingProposal(proposal, account.id!);
    }
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return {
        proposal,
        view: await this.toDisplayView(proposal, { includeValues: true }),
        executed: false,
      };
    }
    await this.assertProposalAuthorization(proposal);
    await this.proposalService.approve(proposal.id, account.id!);
    const started = await this.proposalService.startExecution(proposal.id, account.id!);
    if (!started.started) {
      return {
        proposal: started.proposal,
        view: await this.toDisplayView(started.proposal, { includeValues: true }),
        executed: false,
      };
    }
    return await this.runProposalExecution(started.proposal, account, "write.confirm");
  }

  
  private async confirmAppUpdateProposal(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalActionResult> {
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return {
        proposal,
        view: await this.toDisplayView(proposal, { includeValues: true }),
        executed: false,
      };
    }
    await this.assertBuildProposalAuthorization(
      proposal,
      account,
      item => this.assertAppUpdateProposalFresh(item),
    );
    await this.appPermission.assertCanEditApp(account.id!, proposal.appId);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      return await this.runAppUpdateExecution(proposal);
    }
    await this.proposalService.approve(proposal.id, account.id!);
    const started = await this.proposalService.startExecution(proposal.id, account.id!);
    if (!started.started) {
      return {
        proposal: started.proposal,
        view: await this.toDisplayView(started.proposal, { includeValues: true }),
        executed: false,
      };
    }
    return await this.runAppUpdateExecution(started.proposal);
  }

  private async runAppUpdateExecution(
    proposal: AgentWriteProposal,
  ): Promise<AgentWriteProposalActionResult> {
    try {
      const result = await this.builder.confirmAppUpdateProposal(proposal);
      const failed = result.status !== AGENT_RUN_STATUS.COMPLETED || !result.resultSign;
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: failed ? AGENT_WRITE_PROPOSAL_STATUS.FAILED : AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
        result: {
          recordCreated: false,
          recordUpdated: false,
          flowTriggeredByProposal: false,
          verified: !failed,
          partial: false,
          fieldCount: 0,
          appUpdated: !failed,
          runId: result.runId,
          appId: result.appId,
          baseSign: result.baseSign,
        },
        error: failed
          ? { code: "APPLY_WRITE_FAILED", message: "应用结构更新未完成，请查看更新运行状态。" }
          : null,
        runId: result.runId ?? null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    } catch (error) {
      const normalized = this.toExecutionError(error);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.FAILED,
        error: normalized,
        runId: null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    }
  }

  
  private async confirmFlowActivationProposal(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalActionResult> {
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return {
        proposal,
        view: await this.toDisplayView(proposal, { includeValues: true }),
        executed: false,
      };
    }
    await this.assertBuildProposalAuthorization(
      proposal,
      account,
      item => this.assertFlowActivationProposalFresh(item),
    );
    await this.appPermission.assertCanEditApp(account.id!, proposal.appId);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      return await this.runFlowActivationExecution(proposal);
    }
    await this.proposalService.approve(proposal.id, account.id!);
    const started = await this.proposalService.startExecution(proposal.id, account.id!);
    if (!started.started) {
      return {
        proposal: started.proposal,
        view: await this.toDisplayView(started.proposal, { includeValues: true }),
        executed: false,
      };
    }
    return await this.runFlowActivationExecution(started.proposal);
  }

  private async runFlowActivationExecution(
    proposal: AgentWriteProposal,
  ): Promise<AgentWriteProposalActionResult> {
    try {
      const result = await this.builder.confirmFlowActivation(proposal);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
        result: {
          recordCreated: false,
          recordUpdated: false,
          flowTriggeredByProposal: false,
          verified: true,
          partial: false,
          fieldCount: 0,
          flowActivated: true,
          activatedFlowVersion: result.version,
          appId: result.appId,
          baseSign: result.baseSign,
        },
        error: null,
        runId: null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    } catch (error) {
      const normalized = this.toExecutionError(error);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.FAILED,
        error: normalized,
        runId: null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    }
  }

  
  private async confirmAppRollbackProposal(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalActionResult> {
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return {
        proposal,
        view: await this.toDisplayView(proposal, { includeValues: true }),
        executed: false,
      };
    }
    await this.assertBuildProposalAuthorization(
      proposal,
      account,
      item => this.assertAppRollbackProposalFresh(item),
    );
    await this.appPermission.assertCanEditApp(account.id!, proposal.appId);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      return await this.runAppRollbackExecution(proposal);
    }
    await this.proposalService.approve(proposal.id, account.id!);
    const started = await this.proposalService.startExecution(proposal.id, account.id!);
    if (!started.started) {
      return {
        proposal: started.proposal,
        view: await this.toDisplayView(started.proposal, { includeValues: true }),
        executed: false,
      };
    }
    return await this.runAppRollbackExecution(started.proposal);
  }

  private async runAppRollbackExecution(
    proposal: AgentWriteProposal,
  ): Promise<AgentWriteProposalActionResult> {
    try {
      const result = await this.builder.confirmAppRollback(proposal);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
        result: {
          recordCreated: false,
          recordUpdated: false,
          flowTriggeredByProposal: false,
          verified: true,
          partial: false,
          fieldCount: 0,
          appRolledBack: true,
          restoredAppVersion: result.version,
          appId: result.appId,
          baseSign: result.sign,
        },
        error: null,
        runId: null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    } catch (error) {
      const normalized = this.toExecutionError(error);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.FAILED,
        error: normalized,
        runId: null,
      });
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    }
  }

  
  private async confirmManagedProposal(
    proposal: AgentWriteProposal,
    account: Account,
    handler: "app" | "task" | "org" | "print",
    confirmedBy: AgentGatewayConfirmedBy = "human",
  ): Promise<AgentWriteProposalActionResult> {
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED) {
      return {
        proposal,
        view: await this.toDisplayView(proposal, { includeValues: true }),
        executed: false,
      };
    }
    await this.assertManagedProposalAuthorization(proposal, account);
    if (proposal.status === AGENT_WRITE_PROPOSAL_STATUS.EXECUTING) {
      return await this.runManagedExecution(proposal, account, handler, confirmedBy);
    }
    await this.proposalService.approve(proposal.id, account.id!, Date.now(), { confirmedBy });
    const started = await this.proposalService.startExecution(proposal.id, account.id!);
    if (!started.started) {
      return {
        proposal: started.proposal,
        view: await this.toDisplayView(started.proposal, { includeValues: true }),
        executed: false,
      };
    }
    return await this.runManagedExecution(started.proposal, account, handler, confirmedBy);
  }

  private async assertManagedProposalAuthorization(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<void> {
    if (proposal.expiresAt <= Date.now()) {
      throw new AgentGatewayError("WRITE_PROPOSAL_EXPIRED", "写入申请已过期，确认窗口已结束；内容不变时可用原幂等键重新提交，改动后请使用新的幂等键。");
    }
    if (proposal.principalAccountId !== account.id) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "申请不存在或不属于当前账号。");
    }
    const session = await this.sessionService.getValidSession(
      normalizeText(proposal.sessionId),
      Date.now(),
    );
    if (session.principalAccountId !== proposal.principalAccountId
      || session.agentClientId !== proposal.agentClientId) {
      throw new AgentGatewayError("SESSION_REVOKED", "申请所属会话已失效，请重新授权。");
    }
  }

  private async runManagedExecution(
    proposal: AgentWriteProposal,
    account: Account,
    handler: "app" | "task" | "org" | "print",
    confirmedBy: AgentGatewayConfirmedBy,
  ): Promise<AgentWriteProposalActionResult> {
    const startedAt = Date.now();
    let run: AgentRun | null = null;
    try {
      run = await this.runService.createWriteRun({
        tokenId: proposal.tokenId,
        principalAccountId: account.id!,
        agentClientId: proposal.agentClientId,
        sessionId: proposal.sessionId,
        grantId: proposal.grantId,
        traceId: proposal.traceId,
        proposalId: proposal.id,
        appId: proposal.appId,
        requestSummary: {
          tool: handler === "app"
            ? "app.proposal.confirm"
            : handler === "task"
              ? "task.proposal.confirm"
              : handler === "print"
                ? "print.proposal.confirm"
                : "org.proposal.confirm",
          proposalId: proposal.id,
          kind: proposal.kind,
          action: proposal.action,
          appId: proposal.appId,
          ...(handler === "task"
            ? {
              todoId: (proposal.operationMeta as { todoId?: string } | null)?.todoId,
              decision: (proposal.operationMeta as { decision?: string } | null)?.decision,
            }
            : {}),
          ...(handler === "org"
            ? {
              memberId: (proposal.operationMeta as { memberId?: string } | null)?.memberId,
              departmentId: (proposal.operationMeta as { departmentId?: string } | null)?.departmentId,
              roleId: (proposal.operationMeta as { roleId?: string } | null)?.roleId,
            }
            : {}),
          confirmation: confirmedBy,
        },
      });
      const result = handler === "app"
        ? await this.appChange.execute(proposal, account)
        : handler === "task"
          ? await this.taskService.execute(proposal, account)
          : handler === "print"
            ? await this.printService.execute(proposal, account)
            : await this.adminService.execute(proposal, account);
      if (handler === "org") {
        const orgTargetId = normalizeText(result.orgTargetId);
        if (orgTargetId && orgTargetId !== proposal.targetUuid) {
          await this.proposalService.setTargetUuid(proposal.id, orgTargetId);
          proposal.targetUuid = orgTargetId;
        }
      }
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
        result,
        error: null,
        runId: run.id,
      });
      await this.runService.completeWriteRun(run, {
        status: "completed",
        resultSummary: {
          proposalId: proposal.id,
          kind: proposal.kind,
          action: proposal.action,
          verified: result.verified,
        },
        events: [
          {
            seq: 2,
            type: "tool.completed",
            at: Date.now(),
            data: { status: "success", durationMs: Date.now() - startedAt },
          },
          {
            seq: 3,
            type: "run.completed",
            at: Date.now(),
            data: {
              status: "completed",
              summary: {
                proposalId: proposal.id,
                kind: proposal.kind,
                action: proposal.action,
              },
              durationMs: Date.now() - startedAt,
            },
          },
        ],
      }).catch(() => undefined);
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    } catch (error) {
      const normalized = this.toExecutionError(error);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.FAILED,
        error: normalized,
        runId: run?.id ?? null,
      });
      if (run) {
        await this.runService.completeWriteRun(run, {
          status: "failed",
          error: { ...normalized, retryable: false },
          events: [
            {
              seq: 2,
              type: "error",
              at: Date.now(),
              data: { errorCode: normalized.code, message: normalized.message },
            },
            {
              seq: 3,
              type: "run.completed",
              at: Date.now(),
              data: {
                status: "failed",
                summary: {
                  proposalId: proposal.id,
                  kind: proposal.kind,
                  action: proposal.action,
                },
                durationMs: Date.now() - startedAt,
              },
            },
          ],
        }).catch(() => undefined);
      }
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    }
  }

  private async runProposalExecution(
    proposal: AgentWriteProposal,
    account: Account,
    tool: "write.confirm" | "write.policy",
  ): Promise<AgentWriteProposalActionResult> {
    const startedAt = Date.now();
    let run: AgentRun | null = null;
    try {
      run = await this.runService.createWriteRun({
        tokenId: proposal.tokenId,
        principalAccountId: account.id!,
        agentClientId: proposal.agentClientId,
        sessionId: proposal.sessionId,
        grantId: proposal.grantId,
        traceId: proposal.traceId,
        proposalId: proposal.id,
        appId: proposal.appId,
        requestSummary: {
          tool,
          proposalId: proposal.id,
          action: proposal.action,
          appId: proposal.appId,
          tableId: proposal.tableId,
          targetUuid: proposal.targetUuid,
          fieldCount: proposal.fieldIds.length,
          flowId: proposal.flowId || null,
          confirmation: proposal.confirmedBy || "human",
        },
      });
      const outcome = await this.executeByProposal(proposal, account.id!);
      const failed = !outcome.verified || outcome.partial || Boolean(outcome.error);
      const error = this.resolveProposalError(outcome);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: failed ? AGENT_WRITE_PROPOSAL_STATUS.FAILED : AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
        result: this.toProposalResult(outcome),
        error,
        runId: run.id,
        ...(this.resolveUndoWriteback(proposal, outcome, failed)),
      });
      await this.completeWriteRun(run, proposal, outcome, Date.now() - startedAt);
      await this.settleUndoProposal(proposal, completed);
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    } catch (error) {
      const normalized = this.toExecutionError(error);
      const completed = await this.proposalService.completeExecution(proposal.id, {
        status: AGENT_WRITE_PROPOSAL_STATUS.FAILED,
        error: normalized,
        runId: run?.id ?? null,
      });
      await this.settleUndoProposal(proposal, completed);
      if (run) {
        await this.failWriteRun(run, proposal, normalized, Date.now() - startedAt);
      }
      return {
        proposal: completed,
        view: await this.toDisplayView(completed, { includeValues: true }),
        executed: true,
      };
    }
  }

  private resolveUndoWriteback(
    proposal: AgentWriteProposal,
    outcome: AgentWriteExecutionOutcome,
    failed: boolean,
  ): { undoSnapshot?: AgentWriteUndoSnapshot | null; undoExpiresAt?: number | null } {
    if (failed || proposal.confirmedBy !== "policy" || proposal.undoOfProposalId) {
      return {};
    }
    if (!outcome.undoSnapshot) {
      return {};
    }
    return {
      undoSnapshot: outcome.undoSnapshot,
      undoExpiresAt: Date.now() + AGENT_GATEWAY_UNDO_WINDOW_MS,
    };
  }

  private async settleUndoProposal(
    proposal: AgentWriteProposal,
    completed: AgentWriteProposal,
  ): Promise<void> {
    if (!proposal.undoOfProposalId) return;
    if (completed.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED) {
      await this.proposalService.markUndone(proposal.undoOfProposalId, proposal.id);
      return;
    }
    await this.proposalService.clearUndoProposal(proposal.undoOfProposalId, proposal.id);
  }

  async rejectProposal(
    accountId: string,
    proposalId: string,
  ): Promise<AgentWriteProposalActionResult> {
    const account = await this.resolveProposalAccount(accountId);
    const proposal = await this.proposalService.reject(
      normalizeText(proposalId),
      account.id!,
    );
    if (proposal.undoOfProposalId) {
      await this.proposalService.clearUndoProposal(proposal.undoOfProposalId, proposal.id);
    }
    return {
      proposal,
      view: await this.toDisplayView(proposal, { includeValues: true }),
      executed: false,
    };
  }

  private async recoverExecutingProposal(
    proposal: AgentWriteProposal,
    accountId: string,
  ): Promise<AgentWriteProposalActionResult> {
    const account = await this.employeeAccess.loadEligibleAccount(accountId);
    const startedAt = Date.now();
    let outcome: AgentWriteExecutionOutcome;
    try {
      outcome = await this.runWithAccount(account, async () => {
        const target = await this.resolveWriteTarget(account, proposal.appId, proposal.tableId);
        const payload = this.readProposalPayload(proposal);
        return await this.verifyWrite(
          target,
          proposal,
          payload,
          account,
          this.buildRecoveryOutcome(proposal, payload),
        );
      });
    } catch (error) {
      outcome = {
        action: proposal.action,
        targetUuid: proposal.targetUuid,
        recordCreated: false,
        recordUpdated: false,
        flowTriggeredByProposal: false,
        verified: false,
        partial: false,
        fieldCount: this.collectPayloadFieldIds(proposal.payload as NormalizedWritePayload | null).length,
        error: this.toExecutionError(error),
      };
    }
    const failed = !outcome.verified || outcome.partial || Boolean(outcome.error);
    const error = this.resolveProposalError(outcome);
    const completed = await this.proposalService.completeExecution(proposal.id, {
      status: failed ? AGENT_WRITE_PROPOSAL_STATUS.FAILED : AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
      result: this.toProposalResult(outcome),
      error,
      runId: proposal.runId,
    });
    const run = await this.runService.findWriteRun(
      proposal.id,
      proposal.principalAccountId,
      proposal.agentClientId,
    ).catch(() => null);
    if (run && (run.status === AGENT_RUN_STATUS.RUNNING || run.status === AGENT_RUN_STATUS.QUEUED)) {
      if (failed) {
        await this.failWriteRun(run, proposal, error, Date.now() - startedAt);
      } else {
        await this.completeWriteRun(run, proposal, outcome, Date.now() - startedAt);
      }
    }
    return {
      proposal: completed,
      view: await this.toDisplayView(completed, { includeValues: true }),
      executed: true,
    };
  }

  private buildWriteRunSummary(
    proposal: AgentWriteProposal,
    outcome: AgentWriteExecutionOutcome,
  ): Record<string, unknown> {
    return {
      proposalId: proposal.id,
      action: proposal.action,
      appId: proposal.appId,
      tableId: proposal.tableId,
      targetUuid: proposal.targetUuid,
      fieldCount: outcome.fieldCount,
      recordCreated: outcome.recordCreated,
      recordUpdated: outcome.recordUpdated,
      flowTriggeredByProposal: outcome.flowTriggeredByProposal,
      verified: outcome.verified,
      partial: outcome.partial,
    };
  }

  private async completeWriteRun(
    run: AgentRun,
    proposal: AgentWriteProposal,
    outcome: AgentWriteExecutionOutcome,
    durationMs: number,
  ): Promise<void> {
    const now = Date.now();
    const failed = !outcome.verified || outcome.partial || Boolean(outcome.error);
    const summary = this.buildWriteRunSummary(proposal, outcome);
    await this.runService.completeWriteRun(run, {
      status: failed ? "failed" : "completed",
      resultSummary: summary,
      error: outcome.error ? { ...outcome.error, retryable: false } : null,
      events: [
        {
          seq: 2,
          type: "tool.completed",
          at: now,
          data: {
            status: failed ? "failed" : "success",
            rowCount: outcome.recordCreated || outcome.recordUpdated ? 1 : 0,
            fieldCount: outcome.fieldCount,
            durationMs,
          },
        },
        {
          seq: 3,
          type: "run.completed",
          at: now,
          data: { status: failed ? "failed" : "completed", summary, durationMs },
        },
      ],
    }).catch(() => undefined);
  }

  private async failWriteRun(
    run: AgentRun,
    proposal: AgentWriteProposal,
    error: AgentWriteProposalError,
    durationMs: number,
  ): Promise<void> {
    const now = Date.now();
    await this.runService.completeWriteRun(run, {
      status: "failed",
      error: { ...error, retryable: false },
      events: [
        {
          seq: 2,
          type: "error",
          at: now,
          data: { errorCode: error.code, message: error.message },
        },
        {
          seq: 3,
          type: "run.completed",
          at: now,
          data: {
            status: "failed",
            summary: {
              proposalId: proposal.id,
              action: proposal.action,
              fieldCount: proposal.fieldIds.length,
            },
            durationMs,
          },
        },
      ],
    }).catch(() => undefined);
  }

  toProposalCreatedView(view: AgentWriteProposalView): AgentWriteProposalCreatedView {
    const { proposal, reused } = view;
    const requiresConfirmation = proposal.status === AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL;
    const executed = proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
      || proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED;
    return {
      proposalId: proposal.id,
      kind: proposal.kind,
      status: proposal.status,
      action: proposal.action,
      riskLevel: proposal.riskLevel,
      appId: proposal.appId,
      tableId: proposal.tableId,
      recordUuid: proposal.recordUuid || null,
      targetUuid: proposal.targetUuid,
      fieldIds: proposal.fieldIds,
      flowId: proposal.flowId || null,
      payloadHash: proposal.payloadHash,
      baseSign: proposal.baseSign || null,
      diffSummary: proposal.diffSummary || null,
      operationMeta: this.projectOperationMeta(proposal.operationMeta),
      expiresAt: proposal.expiresAt,
      reused,
      approvalMode: proposal.approvalMode || AGENT_APPROVAL_MODE.ASK,
      confirmedBy: proposal.confirmedBy || null,
      requiresConfirmation,
      confirmLocation: requiresConfirmation ? "workbench" : "none",
      executed,
      result: proposal.result || null,
      error: proposal.error || null,
      nextAction: requiresConfirmation
        ? "请在斑斑工作台“Agent 操作确认”中由本人确认。"
        : proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
          ? "已按授权审批方式执行完成，可用 get_write_proposal 回读状态。"
          : proposal.status === AGENT_WRITE_PROPOSAL_STATUS.FAILED
            ? `执行失败：${proposal.error?.message || "未知原因"}；可用 get_write_proposal 回读状态，修正后请使用新的幂等键重新提交。`
            : "申请已提交，可用 get_write_proposal 查询状态。",
    };
  }

  toProposalStatusView(proposal: AgentWriteProposal): AgentWriteProposalStatusView {
    return {
      proposalId: proposal.id,
      kind: proposal.kind,
      status: proposal.status,
      action: proposal.action,
      riskLevel: proposal.riskLevel,
      appId: proposal.appId,
      tableId: proposal.tableId,
      recordUuid: proposal.recordUuid || null,
      targetUuid: proposal.targetUuid,
      fieldIds: proposal.fieldIds,
      flowId: proposal.flowId || null,
      payloadHash: proposal.payloadHash,
      baseSign: proposal.baseSign || null,
      diffSummary: proposal.diffSummary || null,
      operationMeta: this.projectOperationMeta(proposal.operationMeta),
      createdAt: proposal.createdAt,
      expiresAt: proposal.expiresAt,
      approvedAt: proposal.approvedAt || null,
      confirmedBy: proposal.confirmedBy || null,
      executedAt: proposal.executedAt || null,
      result: proposal.result || null,
      error: proposal.error || null,
      runId: proposal.runId || null,
    };
  }

  toProposalResult(outcome: AgentWriteExecutionOutcome): AgentWriteProposalResult {
    return toProposalResult(outcome);
  }

  
  private projectOperationMeta(meta: Record<string, unknown> | null | undefined) {
    if (!meta) return null;
    const projected = { ...meta };
    delete projected.stagedPath;
    return projected;
  }

  
  private async resolveProposalAccount(accountId: string): Promise<Account> {
    const normalized = normalizeText(accountId);
    if (!normalized || normalized === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少明确的账号上下文。");
    }
    return await this.employeeAccess.loadEligibleAccount(normalized);
  }

  private parseStatus(value: unknown): AgentWriteProposalStatus | undefined {
    const status = normalizeText(value);
    return PROPOSAL_STATUSES.has(status) ? status as AgentWriteProposalStatus : undefined;
  }

  private parseLimit(value: unknown): number {
    const limit = Number(value);
    if (!Number.isFinite(limit) || limit <= 0) return DEFAULT_PROPOSAL_LIMIT;
    return Math.min(Math.floor(limit), MAX_PROPOSAL_LIMIT);
  }

  private parseOffset(value: unknown): number {
    const offset = Number(value);
    return Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  }

  private async toDisplayViews(
    proposals: AgentWriteProposal[],
    options: { includeValues: boolean },
  ): Promise<AgentWriteProposalDisplayView[]> {
    const cache = new Map<string, Promise<ProposalDisplayMeta>>();
    return await Promise.all(proposals.map(proposal => this.toDisplayView(proposal, options, cache)));
  }

  private async toDisplayView(
    proposal: AgentWriteProposal,
    options: { includeValues: boolean },
    cache?: Map<string, Promise<ProposalDisplayMeta>>,
  ): Promise<AgentWriteProposalDisplayView> {
    const meta = await this.resolveProposalMeta(proposal, cache);
    const isRecordWrite = proposal.kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE;
    const isTableScoped = isRecordWrite || proposal.kind === AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER;
    const payload = this.tryReadProposalPayload(proposal);
    const [agentName, recordSummary] = await Promise.all([
      this.resolveAgentName(proposal.agentClientId),
      isRecordWrite && options.includeValues
        ? this.resolveRecordSummary(proposal, meta)
        : Promise.resolve(null),
    ]);
    const items = isRecordWrite && options.includeValues
      ? await this.buildDisplayItems(proposal, meta, payload)
      : [];
    const now = Date.now();
    return {
      ...this.toProposalStatusView(proposal),
      agentName,
      appName: meta.appName,
      tableName: isTableScoped ? meta.tableName : "",
      flowName: isRecordWrite && proposal.flowId
        ? this.resolveFlowName(meta.formData, proposal.tableId, proposal.flowId)
        : null,
      recordSummary,
      fields: isRecordWrite ? this.buildFieldViews(proposal, meta, options.includeValues) : [],
      items,
      operationSummary: this.buildOperationSummary(proposal, payload),
      undoable: this.isUndoable(proposal, now),
      undoExpiresAt: proposal.undoExpiresAt || null,
      undoneAt: proposal.undoneAt || null,
      confirmable: proposal.status === AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL
        && proposal.expiresAt > now,
    };
  }

  private isUndoable(proposal: AgentWriteProposal, now: number): boolean {
    if (proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED) return false;
    if (proposal.confirmedBy !== "policy" || proposal.undoneAt || proposal.undoOfProposalId) {
      return false;
    }
    if (proposal.action !== AGENT_WRITE_ACTION.UPDATE_RECORD
      && proposal.action !== AGENT_WRITE_ACTION.DELETE_RECORDS) {
      return false;
    }
    if (!proposal.undoExpiresAt || proposal.undoExpiresAt <= now) return false;
    return (proposal.undoSnapshot?.records.length || 0) === 1;
  }

  private buildOperationSummary(
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload | null,
  ): { itemCount: number; fieldChangeCount: number } {
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.RECORD_WRITE) {
      return { itemCount: 0, fieldChangeCount: 0 };
    }
    if (!payload) {
      const receipt = proposal.result?.receipt;
      return {
        itemCount: receipt?.summary.total || (proposal.recordUuid ? 1 : 0),
        fieldChangeCount: proposal.result?.fieldCount || proposal.fieldIds.length,
      };
    }
    const itemCount = payload.recordUuids?.length || payload.items?.length || 1;
    const fieldChangeCount = payload.items?.length
      ? payload.items.reduce((sum, item) => sum + Object.keys(item.fields || {}).length, 0)
      : Object.keys(payload.fields || {}).length;
    return { itemCount, fieldChangeCount };
  }

  private async buildDisplayItems(
    proposal: AgentWriteProposal,
    meta: ProposalDisplayMeta,
    payload: NormalizedWritePayload | null,
  ): Promise<AgentWriteProposalDisplayItem[]> {
    const receipt = proposal.result?.receipt;
    const receiptOf = (recordUuid: string) => {
      const item = receipt?.items.find(entry => entry.recordUuid === recordUuid);
      return item
        ? {
          receiptStatus: item.status,
          ...(item.errorCode ? { receiptErrorCode: item.errorCode } : {}),
        }
        : {};
    };
    if (!payload) {
      const receiptItems = receipt?.items || [];
      if (!receiptItems.length) return [];
      const summaries = await this.resolveRecordSummaries(
        proposal,
        meta,
        receiptItems.map(item => item.recordUuid),
      );
      return receiptItems.map(item => ({
        recordUuid: item.recordUuid,
        recordSummary: summaries.get(item.recordUuid) || null,
        fields: [],
        ...receiptOf(item.recordUuid),
      }));
    }
    if (payload.recordUuids?.length) {
      const summaries = await this.resolveRecordSummaries(proposal, meta, payload.recordUuids);
      return payload.recordUuids.map(recordUuid => ({
        recordUuid,
        recordSummary: summaries.get(recordUuid) || null,
        fields: [],
        ...receiptOf(recordUuid),
      }));
    }
    if (payload.items?.length) {
      const summaries = await this.resolveRecordSummaries(
        proposal,
        meta,
        payload.items.map(item => item.recordUuid),
      );
      return payload.items.map(item => ({
        recordUuid: item.recordUuid,
        recordSummary: summaries.get(item.recordUuid) || null,
        fields: Object.entries(item.fields).map(([fieldId, value]) => ({
          fieldId,
          fieldName: this.findField(meta.table, fieldId)?.alias || fieldId,
          value,
        })),
        ...receiptOf(item.recordUuid),
      }));
    }
    return [];
  }

  private async resolveRecordSummaries(
    proposal: AgentWriteProposal,
    meta: ProposalDisplayMeta,
    recordUuids: string[],
  ): Promise<Map<string, string>> {
    const summaries = new Map<string, string>();
    if (!meta.table || !recordUuids.length) return summaries;
    const uuidField = getUUIDSystemField(meta.table.fields);
    if (!uuidField?.uid) return summaries;
    const stage = this.resolveRecordStage(proposal);
    const buckets = await this.formDataService.getData(proposal.appId, [meta.table.uid], {
      filters: {
        [meta.table.uid]: [{ [uuidField.uid]: { $in: recordUuids } }],
      },
      pageSize: recordUuids.length,
      ...(stage ? { stage } : {}),
    }).catch(() => []);
    for (const bucket of buckets || []) {
      for (const row of bucket?.rows || []) {
        const recordUuid = String((row as Record<string, unknown>)?.[uuidField.uid] || "").trim();
        const summary = recordUuid
          ? this.buildRecordSummary(meta.table, row as Record<string, unknown>)
          : null;
        if (recordUuid && summary) summaries.set(recordUuid, summary);
      }
    }
    return summaries;
  }

  
  private resolveRecordStage(proposal: AgentWriteProposal): FormDataStage | null {
    if (proposal.action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      return proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED
        ? FormDataStage.NORMAL
        : FormDataStage.DELETED;
    }
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_RECORDS
      && proposal.status === AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED) {
      return FormDataStage.DELETED;
    }
    return null;
  }

  private async resolveProposalMeta(
    proposal: AgentWriteProposal,
    cache?: Map<string, Promise<ProposalDisplayMeta>>,
  ): Promise<ProposalDisplayMeta> {
    const key = `${proposal.appId}:${proposal.tableId}`;
    const cached = cache?.get(key);
    if (cached) return await cached;
    const pending = (async (): Promise<ProposalDisplayMeta> => {
      const [meta, body] = await Promise.all([
        this.projectService.getNocodeMeta(proposal.appId).catch(() => null),
        this.projectService.getNocodeBody(proposal.appId).catch(() => null),
      ]);
      const formData = body?.formData || null;
      const table = (formData?.tables || []).find(item => item.uid === proposal.tableId) || null;
      return {
        appName: normalizeText(meta?.name) || proposal.appId,
        table,
        tableName: normalizeText(table?.alias) || proposal.tableId,
        formData,
      };
    })();
    cache?.set(key, pending);
    return await pending;
  }

  private async resolveAgentName(clientId: string): Promise<string> {
    if (!clientId) return "";
    const client = await this.tokenService.getClient(clientId).catch(() => null);
    return client?.name || "";
  }

  private buildFieldViews(
    proposal: AgentWriteProposal,
    meta: ProposalDisplayMeta,
    includeValues: boolean,
  ): AgentWriteProposalDisplayField[] {
    if (!includeValues || proposal.status !== AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL) {
      return [];
    }
    const fields = (proposal.payload as { fields?: unknown } | null)?.fields;
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) return [];
    return Object.entries(fields as Record<string, unknown>).map(([fieldId, value]) => ({
      fieldId,
      fieldName: this.findField(meta.table, fieldId)?.alias || fieldId,
      value,
    }));
  }

  private async resolveRecordSummary(
    proposal: AgentWriteProposal,
    meta: ProposalDisplayMeta,
  ): Promise<string | null> {
    if (!SINGLE_RECORD_SUMMARY_ACTIONS.has(proposal.action) || !meta.table) return null;
    const recordUuid = this.resolveSummaryRecordUuid(proposal);
    if (!recordUuid) return null;
    const summaries = await this.resolveRecordSummaries(proposal, meta, [recordUuid]);
    return summaries.get(recordUuid) || null;
  }

  
  private resolveSummaryRecordUuid(proposal: AgentWriteProposal): string | null {
    if (proposal.recordUuid) return proposal.recordUuid;
    const payload = this.tryReadProposalPayload(proposal);
    return payload?.recordUuids?.length === 1 ? payload.recordUuids[0] : null;
  }

  private isSummaryValue(value: unknown): boolean {
    if (typeof value === "number") return true;
    return typeof value === "string" && value.trim() !== "";
  }

  private resolveFlowName(
    formData: NocodeFormData | null,
    tableId: string,
    flowId: string,
  ): string | null {
    const process = formData?.formOptions?.[tableId]?.process;
    if (!process) return null;
    const flows = process.flowsByVersion?.[`v${process.version}`] || process.flows || [];
    const node = this.findFlowNode(flows, flowId);
    return normalizeText(node?.options?.name) || null;
  }

  private findFlowNode(flows: ProcessFlow[] | undefined, flowId: string): ProcessFlow | null {
    for (const node of flows || []) {
      if (node.uid === flowId) return node;
      for (const branch of node.branches || []) {
        const found = this.findFlowNode(branch.flows, flowId);
        if (found) return found;
      }
    }
    return null;
  }

  private toExecutionError(error: unknown): AgentWriteProposalError {
    if (error instanceof AgentGatewayError) {
      return { code: error.code, message: error.message };
    }
    const duplicateIssues = (error as UniqueValidationError | undefined)?.duplicateIssues;
    if (duplicateIssues?.length) {
      const fields = [...new Set(duplicateIssues
        .map(issue => normalizeText(issue.fieldTitle) || normalizeText(issue.fieldId))
        .filter(Boolean))];
      return {
        code: "WRITE_UNIQUE_VIOLATION",
        message: fields.length
          ? `字段值重复，写入未执行：${fields.join("、")}。`
          : "字段值重复，写入未执行。",
      };
    }
    return { code: "WRITE_EXECUTION_FAILED", message: "写入执行失败，请稍后重试。" };
  }

  
  private resolveProposalError(outcome: AgentWriteExecutionOutcome): AgentWriteProposalError | null {
    if (outcome.error) return outcome.error;
    if (!outcome.verified) {
      return { code: "WRITE_VERIFY_FAILED", message: "写入后回读与预期不一致。" };
    }
    if (outcome.partial) {
      return { code: "WRITE_EXECUTION_FAILED", message: "部分记录执行失败，未成功的记录可重试。" };
    }
    return null;
  }

  private assertInputKeys(input: AgentWriteProposalInput) {
    for (const key of Object.keys(input)) {
      if (!PROPOSE_INPUT_KEYS.has(key)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入请求包含不支持的参数。", {
          details: { key },
        });
      }
    }
  }

  private resolveAction(value: unknown): AgentWriteAction {
    const action = normalizeText(value) as AgentWriteAction;
    if (!DATA_WRITE_ACTIONS.has(action)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "propose_write 只支持记录写入动作。");
    }
    return action;
  }

  private async assertWriteContext(
    context: AgentGatewayRequestContext,
    appId: string,
    action: AgentWriteAction,
    options: {
      riskLevel?: AgentGatewayWriteRiskLevel;
      riskSubject?: string;
    } = {},
  ): Promise<WriteContext> {
    const principalAccountId = normalizeText(context.principalAccountId);
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前写入缺少明确的账号上下文，已拒绝执行。");
    }
    if (normalizeText(context.runAsAccountId) !== principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "写入执行主体必须与授权主体一致。");
    }
    if (context.runAsAccountType !== "human" || context.executionMode !== "interactive") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前写入缺少交互式人工执行上下文，已拒绝执行。");
    }

    const account = await this.employeeAccess.loadEligibleAccount(principalAccountId);
    this.employeeAccess.assertWriteEnabled(account);

    const now = Date.now();
    const sessionId = normalizeText(context.sessionId);
    if (!sessionId || !context.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      || !context.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_WRITE)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "访问令牌缺少数据写入所需的读+写权限。");
    }
    const session = await this.sessionService.getValidSession(sessionId, now);
    if (session.principalAccountId !== principalAccountId || session.agentClientId !== context.clientId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    const grantId = normalizeText(context.grantId);
    if (!grantId) {
      throw new AgentGatewayError("GRANT_REQUIRED", "数据写入必须绑定员工授权。");
    }
    const grant = await this.grantService.getValidGrant(
      grantId,
      principalAccountId,
      context.clientId,
      now,
    );
    if (grant.sessionId && grant.sessionId !== session.id) {
      throw new AgentGatewayError("GRANT_REVOKED", "数据写入授权与会话不匹配，请重新授权。");
    }
    if (!grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      || !grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_WRITE)) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不包含数据写入权限。");
    }
    if (grant.appScope.mode === "selected") {
      if (!grant.appScope.appIds.length) {
        throw new AgentGatewayError("WRITE_APP_SCOPE_INVALID", "写入授权必须显式选择应用范围。");
      }
      if (!grant.appScope.appIds.includes(appId)) {
        throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
          details: { appId },
        });
      }
    }
    const riskLevel = grant.riskCeiling as AgentGatewayRiskLevel | undefined;
    const requiredRisk = options.riskLevel || AGENT_WRITE_ACTION_RISK[action];
    const riskSubject = options.riskSubject || action;
    if (!riskLevel || RISK_RANK[riskLevel] < RISK_RANK[requiredRisk]) {
      throw new AgentGatewayError(
        "WRITE_RISK_DENIED",
        `当前授权上限为 ${riskLevel || "未设置"}，${riskSubject} 需要 ${requiredRisk}。请告知用户在「我的授权 → 调整授权」中把风险上限提高到 ${requiredRisk} 后重试，不要改用新建记录代替修改或删除。`,
        { details: { action, requiredRisk, ceiling: riskLevel } },
      );
    }
    this.grantService.assertWriteToolAllowed(grant, AGENT_GATEWAY_WRITE_TOOL.PROPOSE_WRITE);
    const config = this.configService.get();
    const approvalMode = resolveEffectiveAgentApprovalMode({
      approvalMode: grant.approvalMode,
      modesEnabled: config.agentApprovalModesEnabled,
      maxApprovalMode: config.agentMaxApprovalMode,
    });

    return {
      account,
      grantId,
      approvalMode,
    };
  }

  private assertProposalFresh(proposal: AgentWriteProposal, now: number) {
    if (proposal.expiresAt <= now) {
      throw new AgentGatewayError("WRITE_PROPOSAL_EXPIRED", "写入申请已过期，确认窗口已结束；内容不变时可用原幂等键重新提交，改动后请使用新的幂等键。");
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.RECORD_IMPORT) {
      const recordImport = this.readRecordImportPayload(proposal);
      const importHash = computeAgentRecordImportProposalHash({
        appId: proposal.appId,
        tableId: proposal.tableId || "",
        fileMd5: recordImport.fileMd5,
        worksheet: recordImport.worksheet,
        titleRowIndex: recordImport.titleRowIndex,
        importMode: recordImport.importMode,
        identifierField: recordImport.identifierField,
        fillDefaultValue: recordImport.fillDefaultValue,
        mapping: recordImport.mapping,
        subformMappings: recordImport.subformMappings,
      });
      if (importHash !== proposal.payloadHash) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
      }
      return;
    }
    const payload = this.readProposalPayload(proposal);
    const hash = computeAgentWritePayloadHash({
      action: proposal.action,
      appId: proposal.appId,
      tableId: proposal.tableId,
      recordUuid: payload.recordUuid
        || (payload.recordUuids?.length === 1 ? payload.recordUuids[0] : undefined),
      recordUuids: payload.recordUuids,
      flowId: payload.flowId,
      fields: payload.fields,
      items: payload.items,
    });
    if (hash !== proposal.payloadHash) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
    }
  }

  private assertAppUpdateProposalFresh(proposal: AgentWriteProposal) {
    const payload = proposal.payload as {
      baseSign?: unknown;
      patch?: unknown;
    } | null;
    const baseSign = normalizeText(payload?.baseSign) || normalizeText(proposal.baseSign);
    const patch = payload?.patch;
    if (!baseSign || !patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const hash = computeAgentAppUpdateProposalHash({
      appId: proposal.appId,
      baseSign,
      patch: patch as Record<string, unknown>,
    });
    if (hash !== proposal.payloadHash) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
    }
  }

  private assertFlowActivationProposalFresh(proposal: AgentWriteProposal) {
    const payload = proposal.payload as {
      baseSign?: unknown;
      formKey?: unknown;
      flowKey?: unknown;
      flowId?: unknown;
      tableId?: unknown;
      targetVersion?: unknown;
    } | null;
    const baseSign = normalizeText(payload?.baseSign) || normalizeText(proposal.baseSign);
    const formKey = normalizeText(payload?.formKey);
    const flowKey = normalizeText(payload?.flowKey);
    const flowId = normalizeText(payload?.flowId);
    const tableId = normalizeText(payload?.tableId);
    const targetVersion = Number(payload?.targetVersion);
    if (!baseSign || !formKey || !flowKey || !flowId || !tableId
      || !Number.isInteger(targetVersion) || targetVersion <= 0) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const hash = computeAgentFlowActivationProposalHash({
      appId: proposal.appId,
      baseSign,
      formKey,
      flowKey,
      flowId,
      tableId,
      targetVersion,
    });
    if (hash !== proposal.payloadHash) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
    }
  }

  private assertAppRollbackProposalFresh(proposal: AgentWriteProposal) {
    const payload = proposal.payload as {
      baseSign?: unknown;
      targetVersion?: unknown;
      targetSign?: unknown;
      pageSigns?: unknown;
    } | null;
    const baseSign = normalizeText(payload?.baseSign) || normalizeText(proposal.baseSign);
    const targetVersion = Number(payload?.targetVersion);
    const targetSign = normalizeText(payload?.targetSign);
    if (!baseSign || !targetSign
      || !Number.isInteger(targetVersion) || targetVersion <= 0) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const pageSigns: Record<string, string> = {};
    const rawSigns = payload?.pageSigns;
    if (rawSigns && typeof rawSigns === "object" && !Array.isArray(rawSigns)) {
      for (const [key, sign] of Object.entries(rawSigns as Record<string, unknown>)) {
        const normalizedKey = normalizeText(key);
        const normalizedSign = normalizeText(sign);
        if (normalizedKey && normalizedSign) {
          pageSigns[normalizedKey] = normalizedSign;
        }
      }
    }
    const hash = computeAgentAppRollbackProposalHash({
      appId: proposal.appId,
      baseSign,
      targetVersion,
      targetSign,
      pageSigns,
    });
    if (hash !== proposal.payloadHash) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
    }
  }

  private async assertBuildProposalAuthorization(
    proposal: AgentWriteProposal,
    account: Account,
    assertFresh: (proposal: AgentWriteProposal) => void,
  ) {
    if (proposal.expiresAt <= Date.now()) {
      throw new AgentGatewayError("WRITE_PROPOSAL_EXPIRED", "写入申请已过期，确认窗口已结束；内容不变时可用原幂等键重新提交，改动后请使用新的幂等键。");
    }
    if (proposal.principalAccountId !== account.id) {
      throw new AgentGatewayError("WRITE_PROPOSAL_NOT_FOUND", "写入申请不存在或不属于当前账号。");
    }
    assertFresh(proposal);
    const session = await this.sessionService.getValidSession(
      normalizeText(proposal.sessionId),
      Date.now(),
    );
    if (session.principalAccountId !== proposal.principalAccountId
      || session.agentClientId !== proposal.agentClientId) {
      throw new AgentGatewayError("SESSION_REVOKED", "申请所属会话已失效，请重新授权。");
    }
  }

  private async assertProposalAuthorization(proposal: AgentWriteProposal) {
    const now = Date.now();
    this.assertProposalFresh(proposal, now);
    const account = await this.employeeAccess.loadEligibleAccount(proposal.principalAccountId);
    this.employeeAccess.assertWriteEnabled(account);
    
    if (proposal.undoOfProposalId) {
      return;
    }
    const session = await this.sessionService.getValidSession(proposal.sessionId, now);
    if (session.principalAccountId !== proposal.principalAccountId
      || session.agentClientId !== proposal.agentClientId) {
      throw new AgentGatewayError("SESSION_REVOKED", "申请所属会话已失效，请重新授权。");
    }
    const grant = await this.grantService.getValidGrant(
      proposal.grantId,
      proposal.principalAccountId,
      proposal.agentClientId,
      now,
    );
    if (!grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      || !grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_WRITE)) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不再包含数据写入权限。");
    }
    if (grant.appScope.mode === "selected") {
      if (!grant.appScope.appIds.includes(proposal.appId)) {
        throw new AgentGatewayError("WRITE_APP_SCOPE_INVALID", "应用已不在当前写入授权范围内。");
      }
    }
    const riskLevel = grant.riskCeiling as AgentGatewayRiskLevel | undefined;
    const requiredRisk = AGENT_WRITE_ACTION_RISK[proposal.action];
    if (!riskLevel || RISK_RANK[riskLevel] < RISK_RANK[requiredRisk]) {
      throw new AgentGatewayError(
        "WRITE_RISK_DENIED",
        `当前授权上限为 ${riskLevel || "未设置"}，${proposal.action} 需要 ${requiredRisk}。请让账号本人在「我的授权 → 调整授权」中把风险上限提高到 ${requiredRisk} 后再确认执行。`,
        { details: { action: proposal.action, requiredRisk, ceiling: riskLevel } },
      );
    }
  }

  private async resolveWriteTarget(
    account: Account,
    appId: string,
    tableId: string,
  ): Promise<ResolvedWriteTarget> {
    const readable = await this.projectService.canReadNocodeByAccount(appId, account).catch(() => false);
    if (!readable) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    const body: NocodeBody | null = await this.projectService.getNocodeBody(appId).catch(() => null);
    const formData = body?.formData;
    if (!formData) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    const table = (formData.tables || []).find(item => (
      item.uid === tableId || item.meta?.uid === tableId
    ));
    if (!table) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表不属于该应用。", {
        details: { tableId },
      });
    }
    if (table.meta?.extra?.primaryTable) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "v1 只允许写入主表，不支持子表。", {
        details: { tableId },
      });
    }
    return { formData, table, appId, tableId: table.uid };
  }

  private async resolvePayload(
    account: Account,
    target: ResolvedWriteTarget,
    action: AgentWriteAction,
    input: AgentWriteProposalInput,
  ): Promise<NormalizedWritePayload> {
    const recordUuid = normalizeText(input.recordUuid);
    const flowId = normalizeText(input.flowId);
    if (action === AGENT_WRITE_ACTION.UPDATE_RECORD) {
      if (!recordUuid) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "更新动作必须指定记录。");
      }
      if (flowId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "更新动作不能指定流程。");
      }
      const fields = this.resolveFieldsObject(input.fields);
      const normalizedFields = await this.assertFieldsWritable(target, action, fields);
      await this.assertRecordUpdatable(target, recordUuid);
      return {
        action,
        appId: target.appId,
        tableId: target.tableId,
        recordUuid,
        fields: normalizedFields,
      };
    }
    if (action === AGENT_WRITE_ACTION.CREATE_DRAFT || action === AGENT_WRITE_ACTION.CREATE_RECORD) {
      if (recordUuid || input.recordUuids || input.items) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "创建动作不能指定已有记录。");
      }
      if (flowId && action !== AGENT_WRITE_ACTION.CREATE_RECORD) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有创建记录动作可以指定流程。");
      }
      const fields = this.resolveFieldsObject(input.fields);
      const normalizedFields = await this.assertFieldsWritable(target, action, fields);
      const triggerNodeId = flowId ? await this.assertFlowTriggerable(target, flowId) : undefined;
      await this.assertAddPermitted(target);
      return {
        action,
        appId: target.appId,
        tableId: target.tableId,
        flowId: triggerNodeId,
        fields: normalizedFields,
      };
    }
    if (action === AGENT_WRITE_ACTION.DELETE_RECORDS || action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      if (flowId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作不能指定流程。");
      }
      if (input.fields && typeof input.fields === "object" && Object.keys(input.fields).length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作不能包含字段。");
      }
      if (input.items) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作只接受记录列表。");
      }
      const recordUuids = this.resolveRecordUuids(input);
      this.assertBatchSize(recordUuids.length);
      await this.assertRecordsInStage(
        target,
        recordUuids,
        action === AGENT_WRITE_ACTION.RESTORE_RECORDS
          ? FormDataStage.DELETED
          : FormDataStage.NORMAL,
        recordUuids.length === 1,
      );
      return {
        action,
        appId: target.appId,
        tableId: target.tableId,
        recordUuids,
        fields: {},
      };
    }
    if (action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      if (flowId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新不能指定流程。");
      }
      if (recordUuid || input.recordUuids) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新必须把记录放在 items 中。");
      }
      const items = await this.resolveBatchUpdateItems(target, input.items);
      return {
        action,
        appId: target.appId,
        tableId: target.tableId,
        fields: {},
        items,
      };
    }
    throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "不支持的记录写入动作。");
  }

  private resolveRecordUuids(input: AgentWriteProposalInput): string[] {
    const single = normalizeText(input.recordUuid);
    const raw = input.recordUuids;
    if (single && raw !== undefined) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "recordUuid 与 recordUuids 只能传一个。");
    }
    const values = single ? [single] : raw;
    if (!Array.isArray(values) || !values.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除/恢复动作必须提供记录列表。");
    }
    const recordUuids = values.map(item => String(item || "").trim());
    if (recordUuids.some(item => !item) || new Set(recordUuids).size !== recordUuids.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "记录列表不能包含空值或重复项。");
    }
    return recordUuids;
  }

  private async resolveBatchUpdateItems(
    target: ResolvedWriteTarget,
    value: unknown,
  ): Promise<Array<{ recordUuid: string; fields: Record<string, unknown> }>> {
    if (!Array.isArray(value) || !value.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新必须提供 items。");
    }
    this.assertBatchSize(value.length);
    const seen = new Set<string>();
    const rawItems: Array<{ recordUuid: string; fields: Record<string, unknown> }> = [];
    let fieldChangeCount = 0;
    for (const entry of value) {
      const recordUuid = normalizeText((entry as { recordUuid?: unknown })?.recordUuid);
      if (!recordUuid || seen.has(recordUuid)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量更新记录不能为空或重复。");
      }
      seen.add(recordUuid);
      const fields = this.resolveFieldsObject((entry as { fields?: unknown })?.fields);
      const fieldCount = Object.keys(fields).length;
      if (!fieldCount || fieldCount > AGENT_GATEWAY_MAX_UPDATE_FIELDS) {
        throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "批量更新每条记录字段数必须在 1 到 20 之间。", {
          details: { recordUuid, fieldCount, limit: AGENT_GATEWAY_MAX_UPDATE_FIELDS },
        });
      }
      fieldChangeCount += fieldCount;
      rawItems.push({ recordUuid, fields });
    }
    if (fieldChangeCount > AGENT_GATEWAY_MAX_BATCH_FIELD_CHANGES) {
      throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "批量更新的字段变更总数超过上限。", {
        details: {
          fieldChangeCount,
          limit: AGENT_GATEWAY_MAX_BATCH_FIELD_CHANGES,
        },
      });
    }
    const items: Array<{ recordUuid: string; fields: Record<string, unknown> }> = [];
    for (const item of rawItems) {
      items.push({
        recordUuid: item.recordUuid,
        fields: await this.assertFieldsWritable(
          target,
          AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS,
          item.fields,
        ),
      });
    }
    return items;
  }

  private assertBatchSize(count: number) {
    const limit = this.configService.get().maxBatchWriteRecords;
    if (count < 1) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "批量操作至少需要一条记录。");
    }
    if (count > limit) {
      throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "批量操作记录数超过上限。", {
        details: { count, limit },
      });
    }
  }

  private async assertRecordsInStage(
    target: ResolvedWriteTarget,
    recordUuids: string[],
    stage: FormDataStage | null,
    rejectMissing: boolean,
  ): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.loadRecordsByUuids(target, recordUuids, stage);
    if (rejectMissing && rows.size < recordUuids.length) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标记录不存在或当前账号不可见。", {
        details: { recordUuids },
      });
    }
    return rows;
  }

  private async loadRecordsByUuids(
    target: ResolvedWriteTarget,
    recordUuids: string[],
    stage: FormDataStage | null,
    skipReadPermission = false,
  ): Promise<Map<string, Record<string, unknown>>> {
    const uuidField = getUUIDSystemField(target.table.fields);
    if (!uuidField?.uid) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表缺少记录标识。");
    }
    if (!recordUuids.length) return new Map();
    const buckets = await this.formDataService.getData(target.appId, [target.tableId], {
      filters: {
        [target.tableId]: [{ [uuidField.uid]: { $in: recordUuids } }],
      },
      ...(stage === null ? {} : { stage }),
    }, skipReadPermission ? { skipReadPermission: true } : undefined).catch(() => []);
    const result = new Map<string, Record<string, unknown>>();
    for (const bucket of buckets || []) {
      for (const row of bucket?.rows || []) {
        const uuid = String((row as Record<string, unknown>)?.[uuidField.uid] || "").trim();
        if (uuid) result.set(uuid, row as Record<string, unknown>);
      }
    }
    return result;
  }

  
  private async loadSubTableRowsByParent(
    target: ResolvedWriteTarget,
    subTable: Table,
    parentUuid: string,
  ): Promise<Record<string, unknown>[]> {
    const keyField = subTable.fields.find(field => field.meta?.name === SystemField.KEY);
    if (!keyField?.uid || !parentUuid) return [];
    const buckets = await this.formDataService.getData(target.appId, [subTable.uid], {
      filters: {
        [subTable.uid]: [{ [keyField.uid]: { $in: [parentUuid] } }],
      },
    }, { skipReadPermission: true }).catch(() => []);
    return (buckets || []).flatMap(bucket => (bucket?.rows || []) as Record<string, unknown>[]);
  }

  private resolveFieldsObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入字段必须是对象。");
    }
    const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => key.trim());
    if (!entries.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "写入字段不能为空。");
    }
    return Object.fromEntries(entries);
  }

  private async assertPayloadWritable(
    target: ResolvedWriteTarget,
    action: AgentWriteAction,
    payload: NormalizedWritePayload,
  ): Promise<void> {
    if (action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      const items = payload.items || [];
      this.assertBatchSize(items.length);
      let fieldChangeCount = 0;
      for (const item of items) {
        const normalized = await this.assertFieldsWritable(target, action, item.fields);
        item.fields = normalized;
        fieldChangeCount += Object.keys(normalized).length;
      }
      if (fieldChangeCount > AGENT_GATEWAY_MAX_BATCH_FIELD_CHANGES) {
        throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "批量更新的字段变更总数超过上限。", {
          details: { fieldChangeCount, limit: AGENT_GATEWAY_MAX_BATCH_FIELD_CHANGES },
        });
      }
      return;
    }
    if (action === AGENT_WRITE_ACTION.DELETE_RECORDS
      || action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      this.assertBatchSize((payload.recordUuids || []).length);
      return;
    }
    await this.assertFieldsWritable(target, action, payload.fields);
  }

  private async assertFieldsWritable(
    target: ResolvedWriteTarget,
    action: AgentWriteAction,
    fields: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const requestedKeys = Object.keys(fields);
    if (action === AGENT_WRITE_ACTION.UPDATE_RECORD) {
      if (!requestedKeys.length || requestedKeys.length > AGENT_GATEWAY_MAX_UPDATE_FIELDS) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "单次更新字段数必须在 1 到 20 之间。", {
          details: { fieldCount: requestedKeys.length, limit: AGENT_GATEWAY_MAX_UPDATE_FIELDS },
        });
      }
    } else if (action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      if (!requestedKeys.length || requestedKeys.length > AGENT_GATEWAY_MAX_UPDATE_FIELDS) {
        throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", "批量更新每条记录字段数必须在 1 到 20 之间。", {
          details: { fieldCount: requestedKeys.length, limit: AGENT_GATEWAY_MAX_UPDATE_FIELDS },
        });
      }
    }
    if (!requestedKeys.length) {
      if (action === AGENT_WRITE_ACTION.CREATE_RECORD) {
        await this.assertRequiredFieldsPresent(target, {});
      }
      return {};
    }
    const resolved = new Map<string, Field>();
    for (const key of requestedKeys) {
      const field = this.findField(target.table, key);
      if (field) resolved.set(key, field);
    }
    if (resolved.size < requestedKeys.length) {
      
      const planFieldIds = await this.loadPlanFieldKeyMap(target.appId, target.tableId);
      for (const key of requestedKeys) {
        if (resolved.has(key)) continue;
        const fieldId = planFieldIds.get(key);
        const field = fieldId ? this.findField(target.table, fieldId) : undefined;
        if (!field) {
          throw new AgentGatewayError(
            "WRITE_FIELD_NOT_ALLOWED",
            `字段不存在：${key}。请传编辑器字段 ID（f_xxxx）或 App Plan 字段 key。`,
            { details: { fieldId: key, tableId: target.tableId } },
          );
        }
        resolved.set(key, field);
      }
    }
    for (const [key, field] of resolved) {
      if (isSystemField(field)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "不允许写入系统字段。", {
          details: { fieldId: key },
        });
      }
    }
    try {
      await this.formDataService.assertApiFieldsEditable(
        target.appId,
        target.table.uid,
        Array.from(new Set(Array.from(resolved.values()).map(field => field.uid))),
      );
    } catch {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "字段不存在或当前账号不可编辑。");
    }
    const normalized: Record<string, unknown> = {};
    for (const [key, field] of resolved) {
      normalized[field.uid] = await this.normalizeFieldWriteValue(target, action, field, fields[key]);
    }
    
    if (action === AGENT_WRITE_ACTION.CREATE_RECORD) {
      await this.assertRequiredFieldsPresent(target, normalized);
    }
    return normalized;
  }

  private async assertRequiredFieldsPresent(
    target: ResolvedWriteTarget,
    fields: Record<string, unknown>,
  ) {
    const candidates = (target.table.fields || []).filter(field => {
      if (isSystemField(field) || field.meta?.extra?.internalField) return false;
      const extra = field.meta?.extra;
      const requiredMode = extra?.requiredMode;
      const isRequired = requiredMode ? requiredMode === "on" : Boolean(extra?.isRequired);
      if (!isRequired) return false;
      
      if (extra?.defaultValueType || extra?.formula) return false;
      return this.isBlankRequiredValue(fields[field.uid]);
    });
    const editable: Field[] = [];
    for (const field of candidates) {
      try {
        await this.formDataService.assertApiFieldsEditable(target.appId, target.table.uid, [field.uid]);
        editable.push(field);
      } catch {}
    }
    if (!editable.length) return;
    throw new AgentGatewayError(
      "WRITE_PAYLOAD_INVALID",
      `缺少必填字段：${editable.map(field => field.alias || field.meta?.name || field.uid).join("、")}。`,
      { details: { fieldIds: editable.map(field => field.uid) } },
    );
  }

  private isBlankRequiredValue(value: unknown) {
    if (value === undefined || value === null) return true;
    if (typeof value === "string") return !value.trim();
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  private async normalizeFieldWriteValue(
    target: ResolvedWriteTarget,
    action: AgentWriteAction,
    field: Field,
    value: unknown,
  ): Promise<unknown> {
    this.assertWritableComputeField(field);
    const subTable = this.resolveSubTable(target.formData, field);
    if (subTable) {
      return await this.normalizeSubTableValue(target, action, field, subTable, value);
    }
    if (this.resolveWidgetType(field) === RELATED_DATA_WIDGET_TYPE) {
      return await this.normalizeRelatedDataValue(target, field, value);
    }
    const normalizedValue = await this.referenceValue.normalizeFieldValue(field, value, {
      errorCode: "WRITE_PAYLOAD_INVALID",
      fieldKey: field.uid,
      fieldName: field.alias || field.meta?.name,
      details: { fieldId: field.uid },
    });
    const normalized = this.normalizeSingleSelectValue(field, normalizedValue);
    if (action === AGENT_WRITE_ACTION.UPDATE_RECORD || action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      this.assertUpdateValue(field, normalized);
    } else {
      this.assertCreateValue(field, normalized);
    }
    return normalized;
  }

  private resolveSubTable(formData: NocodeFormData, field: Field): Table | undefined {
    const subTableUID = field.meta?.extra?.subTableUID?.[1];
    if (!subTableUID) return undefined;
    return (formData.tables || []).find(table => table.uid === subTableUID);
  }

  private async normalizeSubTableValue(
    target: ResolvedWriteTarget,
    action: AgentWriteAction,
    parentField: Field,
    subTable: Table,
    value: unknown,
  ): Promise<Array<Record<string, unknown>>> {
    if (!Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "子表字段的值必须是行数组，传空数组表示清空。", {
        details: { fieldId: parentField.uid },
      });
    }
    if (value.length > AGENT_GATEWAY_MAX_SUBTABLE_ROWS) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表行数超过上限。", {
        details: {
          fieldId: parentField.uid,
          rowCount: value.length,
          limit: AGENT_GATEWAY_MAX_SUBTABLE_ROWS,
        },
      });
    }
    const uuidField = getUUIDSystemField(subTable.fields);
    const rows: Array<Record<string, unknown>> = [];
    const editableFieldUids = new Set<Field["uid"]>();
    const seenUuids = new Set<string>();
    const planSubFieldIds = await this.loadPlanSubFieldKeyMap(target.appId, target.tableId, parentField);
    for (const entry of value) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表行必须是对象。", {
          details: { fieldId: parentField.uid },
        });
      }
      const normalizedRow: Record<string, unknown> = {};
      for (const [rowKey, rawValue] of Object.entries(entry as Record<string, unknown>)) {
        if (rowKey.includes(".")) {
          throw new AgentGatewayError(
            "WRITE_FIELD_NOT_ALLOWED",
            "子表字段标识不支持点号路径，请把子字段直接写在行对象里。",
            { details: { fieldId: parentField.uid, subFieldId: rowKey } },
          );
        }
        
        const subField = this.findField(subTable, rowKey)
          || this.findField(subTable, planSubFieldIds.get(rowKey) || "");
        if (!subField) {
          throw new AgentGatewayError(
            "WRITE_FIELD_NOT_ALLOWED",
            `子表字段不存在：${rowKey}。请传子字段 ID（f_xxxx）或 App Plan 字段 key。`,
            { details: { fieldId: parentField.uid, subFieldId: rowKey } },
          );
        }
        if (subField.meta?.name === SystemField.UUID) {
          const rowUuid = typeof rawValue === "string" ? rawValue.trim() : "";
          if (!uuidField || subField.uid !== uuidField.uid || !RELATED_RECORD_ID_PATTERN.test(rowUuid)) {
            throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表行标识无效。", {
              details: { fieldId: parentField.uid },
            });
          }
          if (seenUuids.has(rowUuid)) {
            throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表行标识重复。", {
              details: { fieldId: parentField.uid, rowUuid },
            });
          }
          seenUuids.add(rowUuid);
          normalizedRow[subField.uid] = rowUuid;
          continue;
        }
        if (isSystemField(subField)) {
          throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "不允许写入系统字段。", {
            details: { fieldId: subField.uid },
          });
        }
        if (this.resolveSubTable(target.formData, subField)) {
          throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "暂不支持嵌套子表写入。", {
            details: { fieldId: parentField.uid, subFieldId: subField.uid },
          });
        }
        normalizedRow[subField.uid] = this.resolveWidgetType(subField) === RELATED_DATA_WIDGET_TYPE
          ? await this.normalizeRelatedDataValue(target, subField, rawValue)
          : await this.normalizeInlineWriteValue(action, subField, rawValue);
        editableFieldUids.add(subField.uid);
      }
      if (!Object.keys(normalizedRow).length) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表行不能为空。", {
          details: { fieldId: parentField.uid },
        });
      }
      rows.push(normalizedRow);
    }
    if (editableFieldUids.size) {
      try {
        await this.formDataService.assertApiFieldsEditable(
          target.appId,
          subTable.uid,
          Array.from(editableFieldUids),
        );
      } catch {
        throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "子表字段不存在或当前账号不可编辑。", {
          details: { fieldId: parentField.uid },
        });
      }
    }
    return rows;
  }

  private async normalizeInlineWriteValue(
    action: AgentWriteAction,
    field: Field,
    value: unknown,
  ): Promise<unknown> {
    this.assertWritableComputeField(field);
    const normalizedValue = await this.referenceValue.normalizeFieldValue(field, value, {
      errorCode: "WRITE_PAYLOAD_INVALID",
      fieldKey: field.uid,
      fieldName: field.alias || field.meta?.name,
      details: { fieldId: field.uid },
    });
    const normalized = this.normalizeSingleSelectValue(field, normalizedValue);
    if (action === AGENT_WRITE_ACTION.UPDATE_RECORD || action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      this.assertUpdateValue(field, normalized);
    } else {
      this.assertCreateValue(field, normalized);
    }
    return normalized;
  }

  
  private normalizeSingleSelectValue(field: Field, value: unknown): unknown {
    if (!Array.isArray(value) || value.length !== 1) return value;
    return SELECT_WIDGET_TYPES.has(this.resolveWidgetType(field)) ? value[0] : value;
  }

  private async normalizeRelatedDataValue(
    target: ResolvedWriteTarget,
    field: Field,
    value: unknown,
  ): Promise<string[]> {
    if (!Array.isArray(value)) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "关联字段需要记录 UUID 数组。", {
        details: { fieldId: field.uid },
      });
    }
    if (value.length > AGENT_GATEWAY_MAX_RELATED_RECORDS) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "关联记录数超过上限。", {
        details: {
          fieldId: field.uid,
          count: value.length,
          limit: AGENT_GATEWAY_MAX_RELATED_RECORDS,
        },
      });
    }
    const recordIds: string[] = [];
    for (const entry of value) {
      const recordId = typeof entry === "string" ? entry.trim() : "";
      if (!RELATED_RECORD_ID_PATTERN.test(recordId)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "关联记录 ID 无效。", {
          details: { fieldId: field.uid },
        });
      }
      if (recordIds.includes(recordId)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "关联记录不能重复。", {
          details: { fieldId: field.uid, recordId },
        });
      }
      recordIds.push(recordId);
    }
    if (field.meta?.extra?.relatedDataMode === "single" && recordIds.length > 1) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "该关联字段只允许关联 1 条记录。", {
        details: { fieldId: field.uid },
      });
    }
    if (recordIds.length) {
      await this.assertRelatedRecordsVisible(target, field, recordIds);
    }
    return recordIds;
  }

  private async assertRelatedRecordsVisible(
    target: ResolvedWriteTarget,
    field: Field,
    recordIds: string[],
  ): Promise<void> {
    const relatedTableUID = field.meta?.extra?.relatedTableUID?.[1];
    const relatedTable = relatedTableUID
      ? await this.resolveRelatedTable(target, relatedTableUID)
      : undefined;
    const uuidField = getUUIDSystemField(relatedTable?.fields || []);
    if (!relatedTableUID || !uuidField?.uid) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "关联表不存在或缺少记录标识。", {
        details: { fieldId: field.uid },
      });
    }
    const visibleCount = await this.formDataService.count(target.appId, relatedTableUID, {
      filters: {
        [relatedTableUID]: [{ [uuidField.uid]: { $in: recordIds } }],
      },
    }).catch(() => 0);
    if (visibleCount < recordIds.length) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "关联记录不存在或当前账号不可见。", {
        details: { fieldId: field.uid },
      });
    }
  }

  private async resolveRelatedTable(target: ResolvedWriteTarget, tableUID: string): Promise<Table | undefined> {
    const localTable = (target.formData.tables || []).find(table => table.uid === tableUID);
    if (localTable) return localTable;
    const body = await this.projectService
      .getNocodeBodyWithOtherDataSources(target.appId)
      .catch(() => undefined);
    return getNocodeDataSourceTableByUID(body, tableUID as TableUID, { nocodeId: target.appId })?.table;
  }

  private assertUpdateValue(field: Field, value: unknown) {
    if (value === undefined) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "字段值只支持标量。", {
        details: { fieldId: field.uid },
      });
    }
    this.assertScalarFieldValue(field, value);
    if (value === null) return;
    if (!SELECT_WIDGET_TYPES.has(this.resolveWidgetType(field))) return;
    this.assertSelectValue(field, value);
  }

  private assertCreateValue(field: Field, value: unknown) {
    if (value === undefined) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "字段值不能为 undefined。", {
        details: { fieldId: field.uid },
      });
    }
    this.assertScalarFieldValue(field, value);
    if (value === null) return;
    if (!SELECT_WIDGET_TYPES.has(this.resolveWidgetType(field))) return;
    this.assertSelectValue(field, value);
  }

  private assertScalarFieldValue(field: Field, value: unknown) {
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value) && this.isReferenceArrayField(field)) return;
    if (Array.isArray(value) && ATTACHMENT_WIDGET_TYPES.has(resolveFieldWidgetType(field))) return;
    const widgetType = this.resolveWidgetType(field);
    if (Array.isArray(value) && SELECT_WIDGET_TYPES.has(widgetType)) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "单选字段只接受标量，请直接传所选值。", {
        details: { fieldId: field.uid, widgetType },
      });
    }
    throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "字段值只支持标量。", {
      details: { fieldId: field.uid },
    });
  }

  private isReferenceArrayField(field: Field): boolean {
    const widgetType = resolveFieldWidgetType(field);
    const subType = field.meta?.subType;
    return widgetType === "widget.form.memberSelect"
      || widgetType === "widget.form.departmentSelect"
      || widgetType === "widget.form.dateRangePicker"
      || subType === "account"
      || subType === "department";
  }

  private assertSelectValue(field: Field, value: unknown) {
    if (value === null || value === undefined || typeof value === "object") {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "状态字段的值必须是标量。", {
        details: { fieldId: field.uid },
      });
    }
    const widgetType = this.resolveWidgetType(field);
    if (!SELECT_WIDGET_TYPES.has(widgetType)) {
      throw new AgentGatewayError("WRITE_FIELD_NOT_ALLOWED", "v1 只允许更新单选类字段。", {
        details: { fieldId: field.uid, widgetType },
      });
    }
    const options = this.collectSelectOptions(field);
    if (!options.length && this.isForeignSelectField(field)) return;
    const expected = String(value);
    if (!options.some(option => String(option) === expected)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "字段值不在可选项范围内。", {
        details: { fieldId: field.uid, allowedValues: options },
      });
    }
  }

  private async assertAddPermitted(target: ResolvedWriteTarget) {
    try {
      await this.formDataService.assertAddPermission(target.appId, target.tableId);
    } catch {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "当前账号无权向目标表新增数据。", {
        details: { appId: target.appId, tableId: target.tableId },
      });
    }
  }

  private async assertRecordUpdatable(target: ResolvedWriteTarget, recordUuid: string) {
    const uuidField = getUUIDSystemField(target.table.fields);
    if (!uuidField?.uid) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表缺少记录标识。");
    }
    const buckets = await this.formDataService.getData(target.appId, [target.tableId], {
      filters: {
        [target.tableId]: [{ [uuidField.uid]: recordUuid }],
      },
    }).catch(() => []);
    const rows = (buckets || []).flatMap(bucket => bucket?.rows || []);
    if (!rows.length) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标记录不存在或当前账号不可见。", {
        details: { recordUuid },
      });
    }
    try {
      await this.formDataService.assertUpdateRecordPermission(
        target.appId,
        target.tableId,
        recordUuid,
      );
    } catch {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "当前账号无权更新目标记录。", {
        details: { recordUuid },
      });
    }
  }

  private async assertDataPermission(target: ResolvedWriteTarget, proposal: AgentWriteProposal) {
    if (proposal.action === AGENT_WRITE_ACTION.UPDATE_RECORD) {
      await this.assertRecordUpdatable(target, String(proposal.recordUuid || ""));
      return;
    }
    if (proposal.action === AGENT_WRITE_ACTION.CREATE_DRAFT
      || proposal.action === AGENT_WRITE_ACTION.CREATE_RECORD) {
      await this.assertAddPermitted(target);
    }
  }

  private async assertFlowTriggerable(target: ResolvedWriteTarget, flowId: string): Promise<string> {
    const triggerNodeId = this.resolveTriggerNodeId(target, flowId) || flowId;
    try {
      await this.formFlowService.assertOperationTriggerConfiguration({
        nocodeId: target.appId,
        tableId: target.tableId,
        processId: target.tableId,
        triggerNodeId,
      });
      return triggerNodeId;
    } catch {
      throw new AgentGatewayError("WRITE_FLOW_INVALID", "流程不存在、未启用或不是可发起的操作分支。", {
        details: { flowId },
      });
    }
  }

  private resolveTriggerNodeId(target: ResolvedWriteTarget, flowId: string): string | null {
    const process = target.formData?.formOptions?.[target.tableId]?.process;
    const flows = getFlows(process);
    for (const branch of flows?.[0]?.branches || []) {
      const triggerNode = branch.flows?.[0];
      if (triggerNode?.type === ProcessNodeType.TRIGGER_OPERATION && triggerNode.nocodeId === flowId) {
        return triggerNode.uid;
      }
    }
    return null;
  }

  private readProposalPayload(proposal: AgentWriteProposal): NormalizedWritePayload {
    const payload = proposal.payload as {
      recordUuid?: string | null;
      recordUuids?: unknown;
      flowId?: string | null;
      fields?: unknown;
      items?: unknown;
    } | null;
    if (!payload || typeof payload !== "object") {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const base = {
      action: proposal.action,
      appId: proposal.appId,
      tableId: proposal.tableId,
    };
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_RECORDS
      || proposal.action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      const recordUuids = Array.isArray(payload.recordUuids)
        ? payload.recordUuids.map(item => String(item || "").trim()).filter(Boolean)
        : [];
      if (!recordUuids.length) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      return { ...base, recordUuids, fields: {} };
    }
    if (proposal.action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      const items = Array.isArray(payload.items)
        ? payload.items as Array<{ recordUuid: string; fields: Record<string, unknown> }>
        : [];
      if (!items.length || items.some(item => !item?.recordUuid || !item.fields || typeof item.fields !== "object")) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      return { ...base, fields: {}, items };
    }
    const fields = payload.fields;
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return {
      ...base,
      recordUuid: payload.recordUuid || undefined,
      flowId: payload.flowId || undefined,
      fields: fields as Record<string, unknown>,
    };
  }

  private tryReadProposalPayload(
    proposal: AgentWriteProposal,
  ): NormalizedWritePayload | null {
    try {
      return this.readProposalPayload(proposal);
    } catch {
      return null;
    }
  }

  private collectPayloadFieldIds(payload: NormalizedWritePayload | null | undefined): string[] {
    if (!payload) return [];
    if (payload.items?.length) {
      return Array.from(new Set(payload.items.flatMap(item => Object.keys(item.fields || {}))));
    }
    return Object.keys(payload.fields || {});
  }

  
  private async captureUndoSnapshot(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteUndoSnapshot | null> {
    if (proposal.confirmedBy !== "policy" || proposal.undoOfProposalId) {
      return null;
    }
    if (proposal.action === AGENT_WRITE_ACTION.UPDATE_RECORD && payload.recordUuid) {
      const rows = await this.loadRecordsByUuids(
        target,
        [payload.recordUuid],
        FormDataStage.NORMAL,
      ).catch(() => new Map<string, Record<string, unknown>>());
      const row = rows.get(payload.recordUuid);
      if (!row) return null;
      const previousFields: Record<string, unknown> = {};
      for (const fieldId of Object.keys(payload.fields)) {
        const field = this.findField(target.table, fieldId);
        const subTable = field ? this.resolveSubTable(target.formData, field) : undefined;
        const value = subTable
          ? await this.loadSubTableRowsByParent(target, subTable, payload.recordUuid)
          : row[fieldId];
        previousFields[fieldId] = this.buildUndoFieldValue(
          target.formData,
          target.table,
          fieldId,
          value,
        );
      }
      const summary = this.buildRecordSummary(target.table, row);
      return {
        kind: "update_record",
        records: [{ recordUuid: payload.recordUuid, previousFields, ...(summary ? { summary } : {}) }],
      };
    }
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_RECORDS && payload.recordUuids?.length === 1) {
      const recordUuid = payload.recordUuids[0];
      const rows = await this.loadRecordsByUuids(
        target,
        [recordUuid],
        FormDataStage.NORMAL,
      ).catch(() => new Map<string, Record<string, unknown>>());
      const summary = this.buildRecordSummary(target.table, rows.get(recordUuid));
      return {
        kind: "delete_records",
        records: [{ recordUuid, ...(summary ? { summary } : {}) }],
      };
    }
    return null;
  }

  
  private buildUndoFieldValue(
    formData: NocodeFormData,
    table: Table,
    fieldId: string,
    value: unknown,
  ): unknown {
    const field = this.findField(table, fieldId);
    const subTable = field ? this.resolveSubTable(formData, field) : undefined;
    if (!subTable) return value ?? null;
    if (!Array.isArray(value)) return [];
    const uuidField = getUUIDSystemField(subTable.fields);
    return value
      .map(row => {
        const next: Record<string, unknown> = {};
        const source = (row || {}) as Record<string, unknown>;
        if (uuidField?.uid && source[uuidField.uid]) {
          next[uuidField.uid] = String(source[uuidField.uid]);
        }
        for (const subField of subTable.fields) {
          if (isSystemField(subField) || !Object.prototype.hasOwnProperty.call(source, subField.uid)) continue;
          if (source[subField.uid] === undefined) continue;
          next[subField.uid] = source[subField.uid];
        }
        return next;
      })
      .filter(row => Object.keys(row).length > 0);
  }

  private buildRecordSummary(
    table: Table,
    row: Record<string, unknown> | undefined,
  ): string | null {
    if (!row) return null;
    
    const titleField = (table.fields || [])
      .find(item => item.meta?.name === SystemField.DATA_TITLE);
    const rawTitle = titleField ? row[titleField.uid] : undefined;
    const title = typeof rawTitle === "number"
      ? String(rawTitle)
      : typeof rawTitle === "string" ? rawTitle.trim() : "";
    if (title) {
      const sourceField = this.resolveDataTitleSourceField(table);
      return sourceField ? `${sourceField.alias || sourceField.uid}：${title}` : title;
    }
    const field = (table.fields || []).find(item => (
      !isSystemField(item) && this.isSummaryValue(row[item.uid])
    ));
    return field ? `${field.alias || field.uid}：${String(row[field.uid])}` : null;
  }

  
  private resolveDataTitleSourceField(table: Table): Field | null {
    if (table.meta?.extra?.dataTitle?.value) return null;
    const fields = (table.fields || []).filter(item => !isSystemField(item));
    const widgetType = (field: Field) => String(field.meta?.extra?.widgetType || "");
    
    return fields.find(item => DATA_TITLE_WIDGET_TYPES.has(widgetType(item)))
      || fields.find(item => widgetType(item) === "widget.form.serialNumber")
      || fields[0]
      || null;
  }

  private buildRecoveryOutcome(
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): AgentWriteExecutionOutcome {
    return {
      action: proposal.action,
      targetUuid: proposal.targetUuid,
      recordCreated: proposal.action === AGENT_WRITE_ACTION.CREATE_RECORD
        || proposal.action === AGENT_WRITE_ACTION.CREATE_DRAFT,
      recordUpdated: proposal.action === AGENT_WRITE_ACTION.UPDATE_RECORD,
      
      flowTriggeredByProposal: false,
      verified: false,
      partial: false,
      fieldCount: this.collectPayloadFieldIds(payload).length,
    };
  }

  private async dispatchWrite(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteExecutionOutcome> {
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_RECORDS) {
      return await this.dispatchDelete(target, proposal, payload);
    }
    if (proposal.action === AGENT_WRITE_ACTION.RESTORE_RECORDS) {
      return await this.dispatchRestore(target, proposal, payload);
    }
    if (proposal.action === AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      return await this.dispatchBatchUpdate(target, proposal, payload);
    }
    return await this.dispatchRecordWrite(target, proposal, payload);
  }

  private async dispatchRecordWrite(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteExecutionOutcome> {
    const fields = payload.fields;
    const fieldCount = Object.keys(fields).length;
    if (proposal.action === AGENT_WRITE_ACTION.UPDATE_RECORD) {
      const uuidField = getUUIDSystemField(target.table.fields);
      const row = { ...fields, [uuidField.uid]: proposal.recordUuid };
      const updateFieldIds = await this.recalculateFormulaFieldsForUpdate(
        target,
        proposal.recordUuid,
        row,
      );
      const keys: OptionFieldUID[] = [[target.formData.uid, target.tableId, uuidField.uid]];
      await this.formDataAuditService.execute(
        "updateData",
        {
          formData: target.formData,
          nocodeId: target.appId,
          tableUID: target.tableId,
          rows: [row],
          keys,
          auditMetadata: this.buildAgentAuditMetadata(proposal),
        },
        () => this.formDataService.tryUpdateData(
          target.formData,
          target.appId,
          target.tableId,
          [row],
          keys,
          null,
          { triggerTodo: true },
          {},
          updateFieldIds,
        ),
      );
      return {
        action: proposal.action,
        targetUuid: proposal.targetUuid,
        recordCreated: false,
        recordUpdated: true,
        flowTriggeredByProposal: false,
        verified: false,
        partial: false,
        fieldCount,
        ...this.withComputedFields(target, row),
      };
    }

    const uuidField = getUUIDSystemField(target.table.fields);
    const row = { ...fields, [uuidField.uid]: proposal.targetUuid };
    this.formDataService.calculateFormulaFieldsForRows(
      target.formData,
      target.table,
      [row],
      { preserveProvidedDefaultFormula: true },
    );
    if (proposal.action === AGENT_WRITE_ACTION.CREATE_DRAFT) {
      const result = await this.formDataService.addDraftData(
        target.formData,
        target.appId,
        target.tableId,
        [row],
      );
      if (!result?.success) {
        throw new Error((result as { errorMessage?: string })?.errorMessage || "草稿创建失败。");
      }
      return {
        action: proposal.action,
        targetUuid: proposal.targetUuid,
        recordCreated: true,
        recordUpdated: false,
        flowTriggeredByProposal: false,
        verified: false,
        partial: false,
        fieldCount,
        ...this.withComputedFields(target, row),
      };
    }

    const result = await this.formDataAuditService.execute(
      "addData",
      {
        formData: target.formData,
        nocodeId: target.appId,
        tableUID: target.tableId,
        auditMetadata: this.buildAgentAuditMetadata(proposal),
      },
      () => this.formDataService.addData(
        target.formData,
        target.appId,
        target.tableId,
        [row],
        // 指定 flowId 时仍照常触发数据变更流程，操作流程另行通过 triggerOperation 启动。
        { triggerTodo: true },
      ),
    );
    if (!result?.success) {
      throw new Error((result as { errorMessage?: string })?.errorMessage || "记录创建失败。");
    }
    let flowTriggeredByProposal = false;
    let error: AgentWriteProposalError | null = null;
    if (proposal.flowId) {
      try {
        await this.formFlowService.triggerOperation({
          nocodeId: target.appId,
          tableId: target.tableId,
          uuid: proposal.targetUuid,
          processId: target.tableId,
          triggerNodeId: proposal.flowId,
          operationId: "agent_write",
        });
        flowTriggeredByProposal = true;
      } catch {
        error = { code: "WRITE_EXECUTION_FAILED", message: "记录已创建，但流程启动失败。" };
      }
    }
    return {
      action: proposal.action,
      targetUuid: proposal.targetUuid,
      recordCreated: true,
      recordUpdated: false,
      flowTriggeredByProposal,
      verified: false,
      partial: Boolean(error),
      fieldCount,
      error,
      ...this.withComputedFields(target, row),
    };
  }

  private async dispatchDelete(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteExecutionOutcome> {
    const recordUuids = payload.recordUuids || [];
    const existing = await this.loadRecordsByUuids(target, recordUuids, FormDataStage.NORMAL);
    const items = await this.runPerRecord(recordUuids, existing, async recordUuid => {
      const uuidField = getUUIDSystemField(target.table.fields);
      const rows = [{ [uuidField.uid]: recordUuid }];
      const keys: OptionFieldUID[] = [[target.formData.uid, target.tableId, uuidField.uid]];
      const result = await this.formDataAuditService.execute(
        "deleteData",
        {
          formData: target.formData,
          nocodeId: target.appId,
          tableUID: target.tableId,
          rows,
          keys,
          auditMetadata: this.buildAgentAuditMetadata(proposal),
        },
        () => this.formDataService.tryDeleteData(
          target.formData,
          target.appId,
          target.tableId,
          rows,
          keys,
          {},
        ),
      );
      return (result?.successCount || 0) > 0 ? null : "WRITE_EXECUTION_FAILED";
    });
    return this.buildBatchOutcome(proposal, items, {
      recordDeleted: true,
      recordUpdated: false,
      fieldCount: 0,
    });
  }

  private async dispatchRestore(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteExecutionOutcome> {
    const recordUuids = payload.recordUuids || [];
    const existing = await this.loadRecordsByUuids(target, recordUuids, FormDataStage.DELETED);
    const items = await this.runPerRecord(recordUuids, existing, async recordUuid => {
      const uuidField = getUUIDSystemField(target.table.fields);
      const rows = [{ [uuidField.uid]: recordUuid }];
      const keys: OptionFieldUID[] = [[target.formData.uid, target.tableId, uuidField.uid]];
      const result = await this.formDataAuditService.execute(
        "restoreData",
        {
          formData: target.formData,
          nocodeId: target.appId,
          tableUID: target.tableId,
          auditMetadata: this.buildAgentAuditMetadata(proposal),
        },
        () => this.formDataService.restoreDeletedData(
          target.formData,
          target.appId,
          target.tableId,
          rows,
          keys,
        ),
      );
      const restored = Array.isArray(result?.data) && result.data.length > 0;
      return restored ? null : "WRITE_EXECUTION_FAILED";
    });
    return this.buildBatchOutcome(proposal, items, {
      recordDeleted: false,
      recordUpdated: false,
      recordsRestored: true,
      fieldCount: 0,
    });
  }

  private async dispatchBatchUpdate(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
  ): Promise<AgentWriteExecutionOutcome> {
    const batchItems = payload.items || [];
    const recordUuids = batchItems.map(item => item.recordUuid);
    const existing = await this.loadRecordsByUuids(target, recordUuids, FormDataStage.NORMAL);
    const computedByUuid = new Map<string, Record<string, unknown>>();
    const items = await this.runPerRecord(recordUuids, existing, async recordUuid => {
      const item = batchItems.find(entry => entry.recordUuid === recordUuid);
      if (!item) return "WRITE_EXECUTION_FAILED";
      const uuidField = getUUIDSystemField(target.table.fields);
      const rows = [{ ...item.fields, [uuidField.uid]: recordUuid }];
      const updateFieldIds = await this.recalculateFormulaFieldsForUpdate(
        target,
        recordUuid,
        rows[0],
        existing.get(recordUuid),
      );
      const computedFields = this.collectComputedFormulaFields(target, rows[0]);
      if (computedFields) computedByUuid.set(recordUuid, computedFields);
      const keys: OptionFieldUID[] = [[target.formData.uid, target.tableId, uuidField.uid]];
      await this.formDataAuditService.execute(
        "updateData",
        {
          formData: target.formData,
          nocodeId: target.appId,
          tableUID: target.tableId,
          rows,
          keys,
          auditMetadata: this.buildAgentAuditMetadata(proposal),
        },
        () => this.formDataService.tryUpdateData(
          target.formData,
          target.appId,
          target.tableId,
          rows,
          keys,
          null,
          { triggerTodo: true },
          {},
          updateFieldIds,
        ),
      );
      return null;
    });
    for (const item of items) {
      const computedFields = computedByUuid.get(item.recordUuid);
      if (computedFields) item.computedFields = computedFields;
    }
    const fieldCount = batchItems.reduce((sum, item) => sum + Object.keys(item.fields).length, 0);
    return this.buildBatchOutcome(proposal, items, {
      recordDeleted: false,
      recordUpdated: true,
      fieldCount,
    });
  }

  private buildAgentAuditMetadata(proposal: AgentWriteProposal) {
    return {
      source: "agent_proposal" as const,
      agentProposalId: proposal.id,
    };
  }

  
  private async recalculateFormulaFieldsForUpdate(
    target: ResolvedWriteTarget,
    recordUuid: string,
    row: Record<string, unknown>,
    storedRow?: Record<string, unknown> | null,
  ): Promise<ViewActionFieldId[]> {
    const uuidFieldUID = getUUIDSystemField(target.table.fields)?.uid;
    const updateFieldIds = Object.keys(row)
      .filter(fieldId => fieldId !== uuidFieldUID)
      .map(fieldId => fieldId as ViewActionFieldId);
    const formulaFields = collectTableFormulaFields(target.formData, target.table);
    if (!formulaFields.length) return updateFieldIds;
    const stored = await this.loadStoredRowForFormula(target, recordUuid, storedRow);
    if (!stored) return updateFieldIds;
    const recalculated: Record<string, unknown> = { ...stored, ...row };
    for (const field of target.table.fields) {
      if (!this.resolveSubTable(target.formData, field)) continue;
      recalculated[field.uid] = this.mergeSubTableRowsForFormula(
        target,
        field,
        row[field.uid],
        stored[field.uid],
      );
    }
    this.formDataService.calculateFormulaFieldsForRows(
      target.formData,
      target.table,
      [recalculated],
      { preserveProvidedDefaultFormula: true },
    );
    for (const field of formulaFields) {
      const separator = field.uid.indexOf(".");
      if (separator > 0) {
        this.applySubTableFormulaValues(field, row, recalculated);
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(recalculated, field.uid)) continue;
      
      if (
        isDefaultFormulaField(field)
        && !Object.prototype.hasOwnProperty.call(row, field.uid)
        && !this.isBlankFormulaValue(stored[field.uid])
      ) {
        row[field.uid] = recalculated[field.uid];
        continue;
      }
      row[field.uid] = recalculated[field.uid];
      if (!updateFieldIds.includes(field.uid as ViewActionFieldId)) {
        updateFieldIds.push(field.uid as ViewActionFieldId);
      }
    }
    return updateFieldIds;
  }

  private isBlankFormulaValue(value: unknown) {
    return Array.isArray(value)
      ? value.length === 0
      : value === undefined || value === null || value === "";
  }

  
  private withComputedFields(
    target: ResolvedWriteTarget,
    row: Record<string, unknown>,
  ): { computedFields?: Record<string, unknown> } {
    const computedFields = this.collectComputedFormulaFields(target, row);
    return computedFields ? { computedFields } : {};
  }

  
  private collectComputedFormulaFields(
    target: ResolvedWriteTarget,
    row: Record<string, unknown>,
  ): Record<string, unknown> | undefined {
    const result: Record<string, unknown> = {};
    for (const field of collectTableFormulaFields(target.formData, target.table)) {
      const separator = field.uid.indexOf(".");
      if (separator < 0) {
        if (Object.prototype.hasOwnProperty.call(row, field.uid)) {
          result[field.uid] = row[field.uid];
        }
        continue;
      }
      const parentUid = field.uid.slice(0, separator);
      const subFieldUid = field.uid.slice(separator + 1);
      const rows = row[parentUid];
      if (!Array.isArray(rows)) continue;
      result[field.uid] = rows.map((item) => (
        item && typeof item === "object" && !Array.isArray(item)
          ? (item as Record<string, unknown>)[subFieldUid]
          : undefined
      ));
    }
    return Object.keys(result).length ? result : undefined;
  }

  private async loadStoredRowForFormula(
    target: ResolvedWriteTarget,
    recordUuid: string,
    knownRow?: Record<string, unknown> | null,
  ): Promise<Record<string, unknown> | null> {
    let stored = knownRow || null;
    if (!stored) {
      const uuidFieldUID = getUUIDSystemField(target.table.fields)?.uid;
      if (!uuidFieldUID) return null;
      const buckets = await this.formDataService.getData(target.appId, [target.tableId], {
        filters: {
          [target.tableId]: [{ [uuidFieldUID]: recordUuid }],
        },
      }, { skipReadPermission: true }).catch(() => []);
      stored = (buckets || [])
        .flatMap(bucket => (bucket?.rows || []) as Record<string, unknown>[])[0] || null;
    }
    if (!stored) return null;
    const merged: Record<string, unknown> = { ...stored };
    for (const field of target.table.fields) {
      const subTable = this.resolveSubTable(target.formData, field);
      if (!subTable) continue;
      merged[field.uid] = await this.loadSubTableRowsByParent(target, subTable, recordUuid);
    }
    return merged;
  }

  
  private mergeSubTableRowsForFormula(
    target: ResolvedWriteTarget,
    parentField: Field,
    incoming: unknown,
    stored: unknown,
  ): unknown {
    if (!Array.isArray(incoming)) return stored;
    const subTable = this.resolveSubTable(target.formData, parentField);
    const uuidFieldUID = getUUIDSystemField(subTable?.fields || [])?.uid;
    if (!uuidFieldUID || !Array.isArray(stored)) return incoming;
    const storedByUuid = new Map<string, Record<string, unknown>>();
    for (const storedRow of stored) {
      if (!storedRow || typeof storedRow !== "object" || Array.isArray(storedRow)) continue;
      const uuid = String((storedRow as Record<string, unknown>)[uuidFieldUID] ?? "");
      if (uuid) storedByUuid.set(uuid, storedRow as Record<string, unknown>);
    }
    return incoming.map((incomingRow) => {
      if (!incomingRow || typeof incomingRow !== "object" || Array.isArray(incomingRow)) {
        return incomingRow;
      }
      const uuid = String((incomingRow as Record<string, unknown>)[uuidFieldUID] ?? "");
      const storedRow = uuid ? storedByUuid.get(uuid) : undefined;
      return storedRow ? { ...storedRow, ...(incomingRow as Record<string, unknown>) } : incomingRow;
    });
  }

  private applySubTableFormulaValues(
    field: Field,
    row: Record<string, unknown>,
    recalculated: Record<string, unknown>,
  ) {
    const separator = field.uid.indexOf(".");
    const parentUid = field.uid.slice(0, separator);
    const subFieldUid = field.uid.slice(separator + 1);
    const incomingRows = row[parentUid];
    const recalculatedRows = recalculated[parentUid];
    if (!Array.isArray(incomingRows) || !Array.isArray(recalculatedRows)) return;
    incomingRows.forEach((incoming, index) => {
      const computed = recalculatedRows[index];
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return;
      if (!computed || typeof computed !== "object" || Array.isArray(computed)) return;
      if (!Object.prototype.hasOwnProperty.call(computed, subFieldUid)) return;
      (incoming as Record<string, unknown>)[subFieldUid] = (computed as Record<string, unknown>)[subFieldUid];
    });
  }

  
  private async runPerRecord(
    recordUuids: string[],
    existing: Map<string, Record<string, unknown>>,
    run: (recordUuid: string) => Promise<string | null>,
  ): Promise<WriteItemOutcome[]> {
    const items: WriteItemOutcome[] = [];
    for (const recordUuid of recordUuids) {
      if (!existing.has(recordUuid)) {
        items.push({ recordUuid, status: "failed", errorCode: "WRITE_TARGET_NOT_FOUND" });
        continue;
      }
      try {
        const errorCode = await run(recordUuid);
        items.push(errorCode
          ? { recordUuid, status: "failed", errorCode }
          : { recordUuid, status: "succeeded" });
      } catch (error) {
        items.push({
          recordUuid,
          status: "failed",
          errorCode: error instanceof AgentGatewayError ? error.code : "WRITE_EXECUTION_FAILED",
        });
      }
    }
    return items;
  }

  private buildBatchOutcome(
    proposal: AgentWriteProposal,
    items: WriteItemOutcome[],
    flags: {
      recordCreated?: boolean;
      recordUpdated?: boolean;
      recordDeleted?: boolean;
      recordsRestored?: boolean;
      fieldCount: number;
    },
  ): AgentWriteExecutionOutcome {
    const receipt = buildReceipt(items);
    const succeeded = receipt.summary.succeeded;
    const failed = receipt.summary.failed;
    const isSingle = receipt.summary.total === 1;
    const error = isSingle && failed === 1
      ? {
        code: items[0]?.errorCode || "WRITE_EXECUTION_FAILED",
        message: "目标记录不存在、无权限或执行失败。",
      }
      : succeeded === 0
        ? { code: "WRITE_EXECUTION_FAILED", message: "批量操作没有任何记录成功。" }
        : null;
    return {
      action: proposal.action,
      targetUuid: proposal.targetUuid,
      recordCreated: flags.recordCreated ?? false,
      recordUpdated: flags.recordUpdated ?? false,
      ...(flags.recordDeleted !== undefined ? { recordDeleted: flags.recordDeleted } : {}),
      ...(flags.recordsRestored !== undefined ? { recordsRestored: flags.recordsRestored } : {}),
      flowTriggeredByProposal: false,
      verified: false,
      partial: !isSingle && succeeded > 0 && failed > 0,
      fieldCount: flags.fieldCount,
      receipt,
      error,
    };
  }

  private async verifyWrite(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
    account: Account,
    outcome: AgentWriteExecutionOutcome,
  ): Promise<AgentWriteExecutionOutcome> {
    const verification = await this.verifyPayload(target, proposal, payload, account, outcome)
      .catch((): AgentWriteVerification => ({
        valueMatched: false,
        referencesResolved: true,
        unresolved: [],
      }));
    const recordVerified = verification.valueMatched && verification.referencesResolved;
    let flowVerified = true;
    if (proposal.flowId) {
      flowVerified = outcome.flowTriggeredByProposal
        ? await this.formFlowService.hasOperationTriggerExecution({
          nocodeId: target.appId,
          tableId: target.tableId,
          uuid: proposal.targetUuid,
          processId: target.tableId,
          triggerNodeId: proposal.flowId,
        }).catch(() => false)
        : false;
    }
    const partial = outcome.partial || Boolean(outcome.recordCreated && proposal.flowId && !flowVerified);
    const verified = recordVerified && flowVerified;
    const error = outcome.error
      || (!flowVerified
        ? { code: "WRITE_VERIFY_FAILED", message: "回读未找到对应的流程执行记录。" }
        : !verification.valueMatched
          ? { code: "WRITE_VERIFY_FAILED", message: "写入后回读与预期不一致。" }
          : !verification.referencesResolved
            ? { code: "WRITE_VERIFY_FAILED", message: "写入后回读值一致，但成员/部门/关联引用未能解析。" }
            : null);
    return {
      ...outcome,
      flowTriggeredByProposal: proposal.flowId ? flowVerified : outcome.flowTriggeredByProposal,
      verified,
      verification,
      partial,
      error,
    };
  }

  private buildVerification(
    valueMatched: boolean,
    unresolved: AgentWriteVerificationIssue[] = [],
  ): AgentWriteVerification {
    return { valueMatched, referencesResolved: !unresolved.length, unresolved };
  }

  private async verifyPayload(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    payload: NormalizedWritePayload,
    account: Account,
    outcome: AgentWriteExecutionOutcome,
  ): Promise<AgentWriteVerification> {
    if (proposal.action === AGENT_WRITE_ACTION.UPDATE_RECORD
      || proposal.action === AGENT_WRITE_ACTION.CREATE_DRAFT
      || proposal.action === AGENT_WRITE_ACTION.CREATE_RECORD) {
      return await this.verifyRecordValues(target, proposal, payload.fields, account);
    }
    const expected = outcome.receipt
      ? outcome.receipt.items
        .filter(item => item.status === "succeeded")
        .map(item => item.recordUuid)
      : (payload.recordUuids || payload.items?.map(item => item.recordUuid) || []);
    if (!expected.length) {
      return this.buildVerification(false);
    }
    const stage = proposal.action === AGENT_WRITE_ACTION.DELETE_RECORDS
      ? FormDataStage.DELETED
      : FormDataStage.NORMAL;
    const items = payload.items || [];
    const rows = await this.loadRecordsByUuids(target, expected, stage, true);
    if (expected.some(recordUuid => !rows.has(recordUuid))) {
      return this.buildVerification(false);
    }
    if (proposal.action !== AGENT_WRITE_ACTION.BATCH_UPDATE_RECORDS) {
      return this.buildVerification(true);
    }
    for (const recordUuid of expected) {
      const item = items.find(entry => entry.recordUuid === recordUuid);
      const row = rows.get(recordUuid);
      if (!item || !row) return this.buildVerification(false);
      for (const [fieldId, value] of Object.entries(item.fields)) {
        const field = this.findField(target.table, fieldId);
        const subTable = field ? this.resolveSubTable(target.formData, field) : undefined;
        const actual = subTable
          ? await this.loadSubTableRowsByParent(target, subTable, recordUuid)
          : row[fieldId];
        if (!this.isSameFieldWriteValue(target.formData, target.table, fieldId, actual, value)) {
          return this.buildVerification(false);
        }
      }
    }
    const unresolved = await this.collectWriteReferenceIssues(target, items.map(item => item.fields));
    return this.buildVerification(true, unresolved);
  }

  private async verifyRecordValues(
    target: ResolvedWriteTarget,
    proposal: AgentWriteProposal,
    fields: Record<string, unknown>,
    account: Account,
  ): Promise<AgentWriteVerification> {
    const uuidField = getUUIDSystemField(target.table.fields);
    if (!uuidField?.uid) {
      return this.buildVerification(false);
    }
    let row: Record<string, unknown> | null = null;
    if (proposal.action === AGENT_WRITE_ACTION.CREATE_DRAFT) {
      const rows = await this.formDataService.getDrafts(target.appId, target.tableId);
      row = (rows || []).find(item => (
        String(item?.[uuidField.uid] || "") === proposal.targetUuid
      )) || null;
    } else {
      const buckets = await this.formDataService.getData(target.appId, [target.tableId], {
        filters: {
          [target.tableId]: [{ [uuidField.uid]: proposal.targetUuid }],
        },
      }, { skipReadPermission: true });
      const rows = (buckets || []).flatMap(bucket => bucket?.rows || []);
      row = rows[0] || null;
    }
    if (!row) {
      return this.buildVerification(false);
    }
    if (proposal.action !== AGENT_WRITE_ACTION.UPDATE_RECORD) {
      const ownerField = getCreateOwnerSystemField(target.table.fields);
      if (ownerField?.uid && String(row[ownerField.uid] || "") !== String(account.id || "")) {
        return this.buildVerification(false);
      }
    }
    for (const [fieldId, expected] of Object.entries(fields)) {
      const field = this.findField(target.table, fieldId);
      const subTable = field ? this.resolveSubTable(target.formData, field) : undefined;
      
      const actual = subTable && proposal.action !== AGENT_WRITE_ACTION.CREATE_DRAFT
        ? await this.loadSubTableRowsByParent(target, subTable, proposal.targetUuid)
        : row[fieldId];
      if (!this.isSameFieldWriteValue(target.formData, target.table, fieldId, actual, expected)) {
        return this.buildVerification(false);
      }
    }
    const unresolved = await this.collectWriteReferenceIssues(target, [fields]);
    return this.buildVerification(true, unresolved);
  }

  private async collectWriteReferenceIssues(
    target: ResolvedWriteTarget,
    fieldSets: Array<Record<string, unknown>>,
  ): Promise<AgentWriteVerificationIssue[]> {
    const issues = new Map<string, AgentWriteVerificationIssue>();
    const pushIssue = (
      fieldId: string,
      fieldName: string,
      kind: AgentWriteVerificationIssue["kind"],
      values: string[],
    ) => {
      const key = `${fieldId}:${kind}`;
      const existing = issues.get(key);
      if (!existing) {
        issues.set(key, { fieldId, fieldName, kind, values: Array.from(new Set(values)) });
        return;
      }
      for (const value of values) {
        if (!existing.values.includes(value)) existing.values.push(value);
      }
    };
    for (const fields of fieldSets) {
      for (const [fieldId, value] of Object.entries(fields)) {
        const field = this.findField(target.table, fieldId);
        if (!field || this.resolveSubTable(target.formData, field)) continue;
        const widgetType = resolveFieldWidgetType(field);
        if (!widgetType) continue;
        const fieldName = normalizeText(field.alias) || fieldId;
        if (widgetType === RELATED_DATA_WIDGET_TYPE) {
          const missing = await this.findMissingRelatedRecordIds(target, field, value);
          if (missing.length) pushIssue(fieldId, fieldName, "related", missing);
          continue;
        }
        const unresolved = await this.referenceValue
          .findUnresolvedReferences(field, value)
          .catch(() => null);
        if (!unresolved || unresolved.kind === "shape" || !unresolved.values.length) continue;
        pushIssue(fieldId, fieldName, unresolved.kind, unresolved.values);
      }
    }
    return Array.from(issues.values());
  }

  private async findMissingRelatedRecordIds(
    target: ResolvedWriteTarget,
    field: Field,
    value: unknown,
  ): Promise<string[]> {
    const recordIds = (Array.isArray(value) ? value : [value])
      .map(entry => (typeof entry === "string" ? entry.trim() : ""))
      .filter(recordId => RELATED_RECORD_ID_PATTERN.test(recordId));
    if (!recordIds.length) return [];
    const relatedTableUID = field.meta?.extra?.relatedTableUID?.[1];
    const relatedTable = relatedTableUID
      ? await this.resolveRelatedTable(target, relatedTableUID).catch(() => undefined)
      : undefined;
    const uuidField = getUUIDSystemField(relatedTable?.fields || []);
    if (!relatedTableUID || !uuidField?.uid) return [];
    const uuidFieldUID = uuidField.uid;
    const buckets = await this.formDataService.getData(target.appId, [relatedTableUID], {
      filters: {
        [relatedTableUID]: [{ [uuidFieldUID]: { $in: recordIds } }],
      },
    }, { skipReadPermission: true }).catch(() => null);
    
    if (!buckets) return [];
    const existing = new Set(
      buckets.flatMap(bucket => bucket?.rows || [])
        .map(row => String(row?.[uuidFieldUID] || "")),
    );
    return recordIds.filter(recordId => !existing.has(recordId));
  }

  private isSameFieldWriteValue(
    formData: NocodeFormData,
    table: Table,
    fieldId: string,
    actual: unknown,
    expected: unknown,
  ): boolean {
    const field = this.findField(table, fieldId);
    if (!field) return isSameWriteValue(actual, expected);
    const subTable = this.resolveSubTable(formData, field);
    if (subTable) {
      return this.isSameSubTableValue(formData, subTable, actual, expected);
    }
    if (this.resolveWidgetType(field) === RELATED_DATA_WIDGET_TYPE) {
      return this.isSameRecordIdSet(actual, expected);
    }
    return isSameWriteValue(actual, expected);
  }

  
  private isSameSubTableValue(
    formData: NocodeFormData,
    subTable: Table,
    actual: unknown,
    expected: unknown,
  ): boolean {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length > expected.length) return false;
    const uuidField = getUUIDSystemField(subTable.fields);
    const usedIndexes = new Set<number>();
    return expected.every(expectedRow => {
      const index = actual.findIndex((actualRow, actualIndex) => (
        !usedIndexes.has(actualIndex)
        && this.isSameSubTableRow(formData, subTable, uuidField?.uid, actualRow, expectedRow)
      ));
      if (index < 0) return false;
      usedIndexes.add(index);
      return true;
    });
  }

  private isSameSubTableRow(
    formData: NocodeFormData,
    subTable: Table,
    uuidFieldUID: string | undefined,
    actualRow: unknown,
    expectedRow: unknown,
  ): boolean {
    if (!actualRow || typeof actualRow !== "object" || Array.isArray(actualRow)) return false;
    if (!expectedRow || typeof expectedRow !== "object" || Array.isArray(expectedRow)) return false;
    const actual = actualRow as Record<string, unknown>;
    const expected = expectedRow as Record<string, unknown>;
    const expectedEntries = Object.entries(expected);
    if (!expectedEntries.length) return false;
    if (uuidFieldUID && expected[uuidFieldUID] !== undefined
      && String(actual[uuidFieldUID] ?? "") !== String(expected[uuidFieldUID])) {
      return false;
    }
    return expectedEntries.every(([fieldId, value]) => (
      this.isSameFieldWriteValue(formData, subTable, fieldId, actual[fieldId], value)
    ));
  }

  private isSameRecordIdSet(actual: unknown, expected: unknown): boolean {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    const actualIds = new Set(actual.map(item => String(item)));
    const expectedIds = new Set(expected.map(item => String(item)));
    if (actualIds.size !== expectedIds.size) return false;
    return Array.from(expectedIds).every(recordId => actualIds.has(recordId));
  }

  private findField(table: Table | null | undefined, key: string): Field | undefined {
    return (table?.fields || []).find(field => field.uid === key || field.meta?.uid === key);
  }

  
  private async loadPlanFieldKeyMap(appId: string, tableId: string): Promise<Map<string, string>> {
    const bindings = await this.entityManager.getRepository(AgentAppBinding).find({ appId });
    const formKeys = new Set(
      bindings
        .filter(item => item.objectType === "form" && item.objectId === tableId)
        .map(item => item.objectKey),
    );
    const result = new Map<string, string>();
    if (!formKeys.size) return result;
    for (const item of bindings) {
      if (item.objectType !== "field") continue;
      const separator = item.objectKey.indexOf(".");
      if (separator <= 0) continue;
      if (!formKeys.has(item.objectKey.slice(0, separator))) continue;
      result.set(item.objectKey.slice(separator + 1), item.objectId);
    }
    return result;
  }

  
  private async loadPlanSubFieldKeyMap(
    appId: string,
    tableId: string,
    parentField: Field,
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const bindings = await this.entityManager.getRepository(AgentAppBinding).find({ appId });
    const formKeys = new Set(
      bindings
        .filter(item => item.objectType === "form" && item.objectId === tableId)
        .map(item => item.objectKey),
    );
    if (!formKeys.size) return result;
    const parentKeys = new Set(
      bindings
        .filter(item => item.objectType === "field" && item.objectId === parentField.uid && !item.parentKey)
        .map(item => item.objectKey)
        .filter(key => {
          const separator = key.indexOf(".");
          return separator > 0 && formKeys.has(key.slice(0, separator));
        }),
    );
    if (!parentKeys.size) return result;
    for (const item of bindings) {
      if (item.objectType !== "field" || !item.parentKey || !parentKeys.has(item.parentKey)) continue;
      const separator = item.objectKey.indexOf(".");
      if (separator <= 0) continue;
      const fieldKey = item.objectKey.slice(separator + 1);
      if (fieldKey) result.set(fieldKey, item.objectId);
    }
    return result;
  }

  private resolveWidgetType(field: Field): string {
    return normalizeText(field.meta?.extra?.widgetType || field.meta?.subType);
  }

  
  private assertWritableComputeField(field: Field) {
    const extra = field.meta?.extra as Record<string, unknown> | undefined;
    if (
      this.resolveWidgetType(field) !== "widget.form.autoCompute"
      || normalizeText(extra?.computeType) !== "quickCompute"
      || normalizeText(extra?.formula)
    ) {
      return;
    }
    const name = field.alias || field.meta?.name || field.uid;
    throw new AgentGatewayError(
      "WRITE_FIELD_NOT_ALLOWED",
      `字段「${name}」是快捷计算，没有持久值；请写它汇总的明细字段（如入库金额/数量）。`,
      { details: { fieldId: field.uid, computeType: "quickCompute" } },
    );
  }

  private collectSelectOptions(field: Field): Array<string | number> {
    return resolveNocodeEditorFieldEnumOptions(field).map(option => option.value);
  }

  
  private isForeignSelectField(field: Field): boolean {
    const extra = (field.meta?.extra || {}) as Record<string, unknown>;
    return Boolean(normalizeText(extra["other-table-field"]))
      || normalizeText(extra["select-choices-type"]) === "from-table";
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
