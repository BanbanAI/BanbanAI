import { bindQuota } from "./agent-quota-receipts";
import { Injectable, Logger } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import AsyncLock from "async-lock";
import md5 from "md5";
import {
  AGENT_APPROVAL_MODE,
  AGENT_RUN_STATUS,
  AGENT_RUN_STEP,
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  type AgentApprovalMode,
  type AgentGatewayErrorCode,
  type AgentGatewayRequestContext,
  type AgentRunError,
  type AgentRunStatus,
  type AgentRunStepId,
} from "@common/types/agentGateway";
import type {
  CrossAppFormSetting,
  FormDataTable,
  FormTableViewMeta,
  NocodeBody,
  NocodeFormData,
  NocodeMeta,
  NocodeStructure,
  OtherDataSource,
} from "@common/types/nocode";
import {
  FormConditionValueType,
  FormWidgetType,
  NocodeStructureType,
  ViewActionBehaviorType,
} from "@common/types/nocode";
import { SystemField } from "@common/types/system-field";
import { PublishCategory } from "@common/types/project";
import type {
  FieldExtra,
  FormOption,
  ProjectBody,
  Table,
  WidgetSoul,
} from "@common/types/project";
import { unique } from "@common/utils/unique";
import { AGENT_RUN_ACTIVE_STATUSES, computeAgentUpdateRequestHash } from "@common/utils/agentGateway";
import {
  AGENT_APP_PLAN_ENUM_OPTION_KEYS,
  AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE,
  agentAppPlanPatchSchema,
  buildAgentAppPlanContent,
  buildAgentAppPlanFieldContent,
  buildAgentAppPlanFormContent,
  buildAgentAppPlanFromStorageIndex,
  buildAgentAppPlanGroupNodeId,
  buildAgentAppPlanPageBody,
  buildAgentAppPlanTableSortFields,
  buildAgentAppPlanViewActionSettings,
  buildAgentAppPlanViewSetting,
  buildAgentAppUpdateSummary,
  buildAgentDashboardVisualSnapshot,
  buildAgentFlowProcess,
  buildAgentFlowRootFlows,
  collectAgentAppPlanCrossAppForms,
  countAgentProcessFlows,
  createAgentAppPlanContentIdGenerator,
  getAgentAppPlanCrossAppTargetKey,
  isAgentAppPlanDataWidgetType,
  createSeededAgentAppPlanIdFactory,
  collectAgentDashboardManualBlockConflicts,
  diffAgentAppPlanStorageUpdate,
  diffAgentDashboardVisualSnapshots,
  extractAgentFlowChangeSummary,
  findAgentAppPlanProcessTrigger,
  flattenAgentDashboardBlocks,
  normalizeAgentAppPlan,
  normalizeAgentAppUpdateFlows,
  readAgentAppPlanFlows,
  readAgentAppPlanStorageIndex,
  resolveAgentAppPlanTriggerBinding,
  toAgentAppPlanPage,
  toNormalizedAgentAppPlanField,
  toNormalizedAgentAppPlanForm,
  validateAgentAppPlan,
  validateAgentAppUpdatePatch,
  type AgentAppPlan,
  type AgentAppPlanBuiltField,
  type AgentAppPlanContent,
  type AgentAppPlanCrossAppTargetMap,
  type AgentAppPlanDegradation,
  type AgentAppPlanFidelityNote,
  type AgentAppPlanFieldSource,
  type AgentAppPlanFilterRule,
  type AgentAppPlanFlowTriggerBinding,
  type AgentAppPlanPatch,
  type AgentAppPlanRequirement,
  type AgentAppPlanStorageField,
  type AgentAppPlanStorageIndex,
  type AgentAppUpdateDiff,
  type AgentAppVisualDiff,
  type AgentAppVisualSnapshot,
  type AgentDashboardBlock,
  type AgentDashboardManualBlockConflict,
  type AgentFlowChangeSummary,
  type AgentFlowPlan,
  type NormalizedAgentAppPlan,
  type NormalizedAgentAppPlanForm,
  type NormalizedAgentAppPlanPage,
  type ValidateAgentAppPlanResult,
} from "@common/utils/agentAppPlan";
import {
  ProcessNodeOwnerType,
  ProcessNodeType,
  ProcessVersionStatus,
  type NocodeProcess,
  type ProcessBranch,
  type ProcessFlow,
  type ProcessNodeOwner,
} from "@common/types/project";
import {
  canEnableProcessVersion,
  getEnabledProcessVersion,
  getFlows,
  getMaxProcessVersion,
  getProcessVersionNumbers,
  getProcessVersionStatus,
  getProcessWorkingVersion,
  inheritProcessAiDeferredConfigItems,
  resolveUnsatisfiedProcessAiDeferredConfigItems,
  setProcessVersionStatus,
} from "@common/utils/flow";
import { DesignLockService } from "../project/design-lock.service";
import { ProjectService } from "../project/project.services";
import { OrganizeCacheService } from "../workbench/organize-cache.service";
import { loadAgentAppPlanOrgContext } from "./agent-organize-context";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import {
  AgentAppPreviewCaptureService,
  type AgentAppPreviewCaptureResult,
} from "./agent-app-preview-capture.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentRunService } from "./agent-run.service";
import {
  AgentWriteProposalService,
  computeAgentFlowActivationProposalHash,
} from "./agent-write-proposal.service";
import { AgentAppBinding, AgentRun, AgentWriteProposal } from "./entities";
import type {
  CreateNocodeAppVersionSnapshotInput,
  NocodeAppVersionMeta,
} from "@main/utils/nocode/app-version";


const APP_PREVIEW_RENDER_TOKEN_TTL_MS = 5 * 60 * 1000;

const BUILD_STEPS: AgentRunStepId[] = [  AGENT_RUN_STEP.VALIDATING,
  AGENT_RUN_STEP.NORMALIZING,
  AGENT_RUN_STEP.CREATING_APP,
  AGENT_RUN_STEP.APPLYING_FORMS,
  AGENT_RUN_STEP.APPLYING_PAGES,
  AGENT_RUN_STEP.APPLYING_FLOWS,
  AGENT_RUN_STEP.VERIFYING,
];

const UPDATE_STEPS: AgentRunStepId[] = [
  AGENT_RUN_STEP.VALIDATING,
  AGENT_RUN_STEP.NORMALIZING,
  AGENT_RUN_STEP.APPLYING_FORMS,
  AGENT_RUN_STEP.APPLYING_PAGES,
  AGENT_RUN_STEP.APPLYING_FLOWS,
  AGENT_RUN_STEP.VERIFYING,
];

const UPDATE_PREVIEW_TTL_MS = 10 * 60 * 1000;
const DEFAULT_APP_ICON_COLOR = "#62cb84";


const proposalExpiryText = (expiresAt: number): string => (
  new Date(expiresAt).toLocaleString("zh-CN", { hour12: false })
);
const UPDATE_FIELD_EXTRA_KEYS = [
  "isRequired",
  "requiredMode",
  "requiredRule",
  "isUnique",
  "isGlobalUnique",
  "isReadonly",
  "readonlyMode",
  "isHidden",
  "validationFormat",
  "wordLimit",
  "wordRange",
  "numberRange",
  "range",
  "choices",
  "defaultValueType",
  "defaultValue",
  "formula",
  "computeType",
  "otherTableFieldUID",
  "aggregateType",
  "dataFilter",
  "other-table-field",
  "relatedTableUID",
  "relatedDataMode",
] as const;
const UPDATE_FIELD_WIDGET_OPTION_KEYS = new Set<string>([
  "required",
  "required-mode",
  "field-required",
  "unique",
  "global-unique",
  "readonly-mode",
  "is-readonly",
  "is-hidden",
  "validation-format",
  "word-count",
  "word-count-range",
  "number-range",
  "range",
  "show-description",
  "placeholder",
  "default-value",
  "select-choices-type",
  "form-data-sort-fields",
  "form-data-sort-orderby",
  "other-table-field",
  "compute-formula",
  "compute-type",
  "aggregate-type",
  "data-filter",
  "result-format",
  "decimal",
  "default-type",
  "default-formula",
  "connectionTable",
  "dataMode",
  "showFields",
  "hidden-fields-uid",
  "form-data-filter",
  "fillRules",
  ...Object.values(AGENT_APP_PLAN_ENUM_OPTION_KEYS),
]);
const hasOwn = (value: object, key: string): boolean => (
  Object.prototype.hasOwnProperty.call(value, key)
);

type UpdatePreviewRecord = {
  token: string;
  principalAccountId: string;
  appId: string;
  baseSign: string;
  patchHash: string;
  expiresAt: number;
};

type UpdateSnapshot = {
  body: NocodeBody;
  meta: { name?: string; description?: string; groupId?: string; buildRunId?: string };
  buildState: string;
  pageBodies: Record<string, ProjectBody | null>;
  pageIds: string[];
};

type UpdateStorage = {
  meta: NocodeMeta;
  body: NocodeBody;
  bindings: Record<string, string>;
  bindingRows: AgentAppBinding[];
  pageBodies: Record<string, ProjectBody | null>;
  pageIds: string[];
  index: AgentAppPlanStorageIndex;
  existingFlows: AgentFlowPlan[];
  otherDataSources: OtherDataSource[];
};

type UpdateExecution = {
  patch: AgentAppPlanPatch;
  requestHash: string;
  baseSign: string;
  currentSign: string;
  failOnWarning: boolean;
  storage: UpdateStorage;
  mergedIndex: AgentAppPlanStorageIndex;
  crossAppTargets: AgentAppPlanCrossAppTargetMap;
  normalizedPlan: NormalizedAgentAppPlan;
  normalizedForms: NormalizedAgentAppPlanForm[];
  normalizedFormsByKey: Map<string, NormalizedAgentAppPlanForm>;
  normalizedPages: NormalizedAgentAppPlanPage[];
  normalizedPagesByKey: Map<string, NormalizedAgentAppPlanPage>;
  patchFlows: NormalizedAgentAppPlan["flows"];
  mergedPlan: AgentAppPlan;
  planHash: string;
  diff: AgentAppUpdateDiff;
  summary: string;
  appFields: string[];
  settingsChanged: boolean;
  fidelity: AgentAppPlanFidelityNote[];
  changedFlowKeys: string[];
  affectedTableUIDs: string[];
  newPageIds: string[];
  manualBlockConflicts: AgentDashboardManualBlockConflict[];
  nextId: () => string;
};

export type UpdateAppInput = {
  appId: string;
  idempotencyKey: string;
  baseSign: string;
  patch: AgentAppPlanPatch;
  dryRun?: boolean;
  previewToken?: string;
  failOnWarning?: boolean;
  retryOfRunId?: string;
  
  overwriteManualBlocks?: boolean;
};

export type UpdateAppResult = {
  runId?: string;
  appId: string;
  status?: AgentRunStatus;
  editUrl?: string;
  baseSign: string;
  
  resultSign?: string | null;
  reused?: boolean;
  retried?: boolean;
  dryRun?: boolean;
  approvalMode?: AgentApprovalMode;
  confirmation?: "workbench" | "preview";
  proposalId?: string;
  proposalStatus?: string;
  diff?: AgentAppUpdateDiff;
  summary?: string;
  previewToken?: string;
  expiresAt?: number;
  next?: string;
  applied?: {
    app: string[];
    forms: string[];
    pages: string[];
    settings: string[];
    flows: string[];
  };
  fidelity?: AgentAppPlanFidelityNote[];
};

export type ActivateFlowInput = {
  appId: string;
  formKey: string;
  flowKey: string;
  dryRun?: boolean;
  idempotencyKey: string;
};

export type ActivateFlowCheck = {
  code: AgentGatewayErrorCode;
  status: "passed" | "failed";
  message: string;
  hint?: string;
};

export type ActivateFlowResult = {
  appId: string;
  formKey: string;
  flowKey: string;
  flowId: string;
  tableId: string;
  flowName: string;
  targetVersion: number;
  currentVersion: number;
  currentEnabled: boolean;
  dryRun: boolean;
  ok: boolean;
  checks: ActivateFlowCheck[];
  confirmation: "workbench";
  proposalId?: string;
  proposalStatus?: string;
  expiresAt?: number;
  next: string;
};

export type FlowActivationConfirmResult = {
  appId: string;
  formKey: string;
  flowKey: string;
  flowId: string;
  tableId: string;
  flowName: string;
  version: number;
  previousVersion: number | null;
  baseSign: string;
  resultSign: string | null;
};

export type GetAppVersionsInput = {
  appId: string;
  limit?: number;
  offset?: number;
  
  compareTo?: number;
  
  compareWith?: number;
};

export type AgentAppVersionSummary = {
  version: number;
  sign: string;
  createdAt: number;
  source: string;
  summary: string | null;
  formCount: number;
  pageCount: number;
  isCurrent: boolean;
};

export type AgentAppVersionVisualCompare = {
  base: { version: number; sign: string };
  target: { kind: "current" | "version"; version: number | null; sign: string };
  visual: AgentAppVisualDiff;
};

export type GetAppVersionsResult = {
  appId: string;
  currentSign: string;
  total: number;
  versions: AgentAppVersionSummary[];
  compare?: AgentAppVersionVisualCompare;
  warnings: string[];
};

export type RollbackAppInput = {
  appId: string;
  baseSign: string;
  idempotencyKey: string;
  targetVersion?: number;
  targetSign?: string;
  dryRun?: boolean;
};

export type RollbackAppCheck = {
  code: AgentGatewayErrorCode;
  status: "passed" | "failed";
  message: string;
  hint?: string;
};

export type RollbackAppResult = {
  appId: string;
  baseSign: string;
  targetVersion: number;
  targetSign: string;
  currentVersion: number;
  dryRun: boolean;
  ok: boolean;
  checks: RollbackAppCheck[];
  confirmation: "workbench";
  proposalId?: string;
  proposalStatus?: string;
  expiresAt?: number;
  warnings: string[];
  next: string;
};

export type AppRollbackConfirmResult = {
  appId: string;
  version: number;
  sign: string;
  previousSign: string;
  pageCount: number;
};

export type GetAppPreviewInput = {
  appId: string;
  pageKey?: string;
  viewport?: "desktop" | "mobile";
  ttlSeconds?: number;
  
  capture?: boolean;
};

export type AgentAppPreviewBlock = {
  type: string;
  title: string;
  formKey?: string;
};

export type AgentAppPreviewScreen = {
  pageKey: string;
  name: string;
  type: string;
  blocks: AgentAppPreviewBlock[];
};

export type AgentAppPreviewCapture = AgentAppPreviewCaptureResult;

export type AgentAppPreviewResult = {
  appId: string;
  previewUrl: string;
  expiresAt: number;
  viewport: "desktop" | "mobile";
  screens: AgentAppPreviewScreen[];
  capture?: AgentAppPreviewCapture;
  warnings: string[];
};

type AgentAppPreviewLink = {
  appId: string;
  pageId: string;
  accountId: string;
  expiresAt: number;
  
  render?: boolean;
};

type FlowActivationTarget = {
  storage: UpdateStorage;
  formName: string;
  tableUID: string;
  flowId: string;
  flowName: string;
  triggerType: string;
  targetVersion: number;
  currentVersion: number;
  currentEnabled: boolean;
  checks: ActivateFlowCheck[];
};

const isSameAppVersionSigns = (
  left: Record<string, string> | undefined,
  right: Record<string, string> | undefined,
) => {
  const leftKeys = Object.keys(left || {});
  const rightKeys = Object.keys(right || {});
  return leftKeys.length === rightKeys.length
    && leftKeys.every(key => left?.[key] && left[key] === right?.[key]);
};


const readVersionTriggerFlows = (process: NocodeProcess, version: number): ProcessFlow[] => {
  const roots = getFlows(process, version) || [];
  const start = roots.find(flow => flow.type === ProcessNodeType.START);
  return (start?.branches || [])
    .map(branch => branch.flows?.[0])
    .filter((flow): flow is ProcessFlow => Boolean(flow));
};

const collectProcessFlows = (flows: ProcessFlow[] = []): ProcessFlow[] => (
  flows.flatMap(flow => [
    flow,
    ...collectProcessFlows(
      (flow.branches || []).flatMap(branch => (branch.flows || []) as ProcessFlow[]),
    ),
  ])
);


const isProcessOwnerEmpty = (owner?: ProcessNodeOwner): boolean => {
  if (!owner || typeof owner !== "object") return true;
  const value = owner as Record<string, unknown>;
  if (value[ProcessNodeOwnerType.SUBMITTER] === true) return false;
  const assignee = value[ProcessNodeOwnerType.ASSIGNEE] as
    | { users?: unknown[]; roles?: unknown[] } | undefined;
  if (assignee) {
    const users = Array.isArray(assignee.users) ? assignee.users : [];
    const roles = Array.isArray(assignee.roles) ? assignee.roles : [];
    if (users.length || roles.length) return false;
  }
  if (value[ProcessNodeOwnerType.DEPARTMENT_MANAGER]) return false;
  if (value[ProcessNodeOwnerType.MULTI_LEVEL_DEPARTMENT_MANAGER]) return false;
  const formMember = value[ProcessNodeOwnerType.FORM_MEMBER];
  if (Array.isArray(formMember) && formMember.length) return false;
  const formDepartment = value[ProcessNodeOwnerType.FORM_DEPARTMENT] as
    | { value?: unknown } | undefined;
  if (formDepartment?.value) return false;
  return true;
};

const NON_RETRYABLE_CODES = new Set([
  "PLAN_SCHEMA_INVALID",
  "PLAN_UNKNOWN_FIELD",
  "PLAN_KEY_INVALID",
  "PLAN_KEY_DUPLICATE",
  "PLAN_NAME_DUPLICATE",
  "PLAN_WIDGET_UNKNOWN",
  "PLAN_WIDGET_UNSUPPORTED",
  "PLAN_WIDGET_REQUIREMENT_MISSING",
  "PLAN_WIDGET_OPTION_UNSUPPORTED",
  "PLAN_WIDGET_CHILDREN_UNSUPPORTED",
  "PLAN_REF_MISSING",
  "PLAN_REF_AMBIGUOUS",
  "PLAN_FORMULA_INVALID",
  "PLAN_FORMULA_CROSS_FORM_UNSUPPORTED",
  "PLAN_FORMULA_TITLE_MISMATCH",
  "PLAN_VIEW_SEMANTIC_INVALID",
  "PLAN_PAGE_TYPOGRAPHY_MISMATCH",
  "PLAN_PAGE_BLOCKS_EMPTY",
  "PLAN_FLOW_UNSUPPORTED",
  "PLAN_FLOW_NODE_UNSUPPORTED",
  "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
  "PLAN_FLOW_TRIGGER_CONFLICT",
  "PLAN_FLOW_BRANCH_INVALID",
  "PLAN_FLOW_CONDITION_INVALID",
  "ORG_ROLE_NOT_FOUND",
  "ORG_DEPARTMENT_NOT_FOUND",
  "ORG_USER_NOT_FOUND",
  "LIMIT_TOO_MANY_FORMS",
  "LIMIT_TOO_MANY_FIELDS",
  "LIMIT_TOO_MANY_FLOWS",
  "LIMIT_PLAN_TOO_LARGE",
  "APPLY_SIGN_CONFLICT",
  "UPDATE_FIELD_STRUCTURE_MISSING",
]);

export type CreateAppInput = {
  idempotencyKey: string;
  plan: unknown;
  failOnWarning?: boolean;
  retryOfRunId?: string;
};

export type AgentAppBindings = Record<string, string>;

export type CreateAppResult = {
  runId: string;
  appId: string;
  status: AgentRunStatus;
  editUrl: string;
  next: string;
  reused: boolean;
  retried: boolean;
  summary?: AgentAppSummary;
  bindings?: AgentAppBindings;
  
  publish?: { internalVisible: boolean };
  fidelity?: AgentAppPlanFidelityNote[];
};

export type AgentAppSummaryReadiness = "ready" | "ready_with_warnings" | "not_ready" | "unknown";

export type AgentAppSummaryField = {
  key: string;
  name: string;
  widgetType: string;
  required: boolean;
  description?: string;
  children?: AgentAppSummaryField[];
};

export type AgentAppSummaryFormDetail = {
  key: string;
  name: string;
  group?: string;
  fields: AgentAppSummaryField[];
  views: Array<{
    key: string;
    name: string;
    type: string;
    columns?: string[];
    hiddenColumns?: string[];
    filters?: AgentAppPlanFilterRule;
  }>;
  flows: Array<{
    key: string;
    name: string;
    trigger: string;
    enabled: boolean;
    version: number;
    status: string;
    draftVersion?: number;
  }>;
};

export type AgentAppPlanSnapshot = {
  meta: NocodeMeta;
  body: NocodeBody;
  bindings: AgentAppBindings;
  pageBodies: Record<string, ProjectBody | null>;
  index: AgentAppPlanStorageIndex;
  plan: AgentAppPlan;
  warnings: string[];
};

export type AgentAppSummaryPageWidget = {
  uid: string;
  type: string;
  name: string;
  tableUID?: string;
  viewReadable?: boolean;
};

export type AgentAppSummary = {
  appId: string;
  name: string;
  buildState: string;
  editUrl: string;
  baseSign: string | null;
  readiness: AgentAppSummaryReadiness;
  plan?: AgentAppPlan;
  planHash?: string;
  forms: Array<{ name: string; fields: number; views: number; flow: boolean }>;
  formDetails?: AgentAppSummaryFormDetail[];
  requirements?: AgentAppPlanRequirement[];
  degradations?: AgentAppPlanDegradation[];
  runtime?: {
    lastVerifyRunId: string | null;
    readiness: AgentAppSummaryReadiness;
    lastVerifiedAt: number | null;
    checks?: { passed: number; failed: number; skipped: number; blocked: number };
    coverage?: { covered: number; partial: number; unverified?: number; uncovered: number };
  };
  truncated?: boolean;
  pages: Array<{
    name: string;
    type: string;
    template?: string;
    blocks?: AgentDashboardBlock[];
    manualWidgetCount?: number;
    manualModifiedBlocks?: string[];
    widgets?: AgentAppSummaryPageWidget[];
  }>;
  bindings: AgentAppBindings;
  warnings: string[];
};

const getEditUrl = (appId: string, publicBaseUrl?: string) => {
  const origin = String(publicBaseUrl || "").trim().replace(/\/+$/, "");
  return origin ? `${origin}/#/app/${appId}/edit/` : `#/app/${appId}/edit/`;
};

const getPreviewUrl = (
  appId: string,
  pageId: string,
  token: string,
  viewport: string,
  publicBaseUrl?: string,
) => {
  const origin = String(publicBaseUrl || "").trim().replace(/\/+$/, "");
  const fragment = `#/preview/page/${appId}/${pageId}?previewToken=${encodeURIComponent(token)}&viewport=${viewport}`;
  return origin ? `${origin}/${fragment}` : fragment;
};

const sortJsonKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      result[key] = sortJsonKeys((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return value;
};

const getErrorCode = (issue: { code: string }): string => issue.code;

const toRunError = (
  error: unknown,
  step: AgentRunStepId,
): AgentRunError => {
  if (error instanceof AgentGatewayError) {
    return {
      code: error.code,
      message: error.message,
      step,
      retryable: !NON_RETRYABLE_CODES.has(error.code),
      ...(error.details ? { details: error.details } : {}),
    };
  }
  const candidate = error as { message?: string; code?: string };
  return {
    code: candidate?.code || "APPLY_WRITE_FAILED",
    message: candidate?.message || String(error),
    step,
    retryable: true,
  };
};

@Injectable()
export class AgentAppBuilderService {
  private readonly logger = new Logger(AgentAppBuilderService.name);
  private readonly runLock = new AsyncLock({ timeout: 5 * 60 * 1000 });
  private readonly updatePreviews = new Map<string, UpdatePreviewRecord>();
  private readonly appPreviewLinks = new Map<string, AgentAppPreviewLink>();

  constructor(
    private readonly entityManager: EntityManager,
    private readonly runService: AgentRunService,
    private readonly projectService: ProjectService,
    private readonly designLock: DesignLockService,
    private readonly organizeCache: OrganizeCacheService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly proposalService: AgentWriteProposalService,
    private readonly previewCapture: AgentAppPreviewCaptureService,
  ) {}

  async createApp(
    context: AgentGatewayRequestContext,
    input: CreateAppInput,
  ): Promise<CreateAppResult> {
    const validation = validateAgentAppPlan(input.plan, {
      strict: input.failOnWarning !== false,
      orgSummary: await loadAgentAppPlanOrgContext(this.organizeCache),
    });
    this.assertPlanValid(validation);

    if (input.retryOfRunId) {
      const original = await this.runService
        .getRunForPrincipal(input.retryOfRunId, context.principalAccountId)
        .catch(() => null);
      if (original) {
        await this.assertManualTakeoverGuard(original);
      }
    }

    const appId = unique();
    const created = await this.runService.createOrGetRun({
      token: context,
      idempotencyKey: input.idempotencyKey,
      plan: validation.plan,
      planHash: validation.planHash as string,
      failOnWarning: input.failOnWarning,
      originalPlan: validation.plan as Record<string, unknown>,
      retryOfRunId: input.retryOfRunId,
      appId,
    });
    const run = created.run;
    if (!created.reused) {
      void this.executeRun(run.id).catch(error => {
        this.logger.warn(`agent app build failed: ${run.id}`, error);
      });
    }

    const completed = run.status === AGENT_RUN_STATUS.COMPLETED && !!run.appId;
    const summary = completed
      ? await this.getAppSummary(context, run.appId as string).catch(() => undefined)
      : undefined;
    const bindings = completed && run.appId
      ? await this.getAppBindings(run.appId)
      : undefined;

    return {
      runId: run.id,
      appId: run.appId || "",
      status: run.status,
      editUrl: run.appId ? getEditUrl(run.appId, context.publicBaseUrl) : "",
      next: this.getNextAction(run.status),
      reused: created.reused,
      retried: created.retried,
      ...(summary ? { summary } : {}),
      ...(bindings ? { bindings } : {}),
      ...(completed ? { publish: { internalVisible: true } } : {}),
      ...(validation.fidelity?.length ? { fidelity: validation.fidelity } : {}),
    };
  }

  async updateApp(
    context: AgentGatewayRequestContext,
    input: UpdateAppInput,
  ): Promise<UpdateAppResult> {
    const appId = String(input.appId || "").trim();
    const baseSign = String(input.baseSign || "").trim();
    if (!appId) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "appId 不能为空。");
    }
    if (!baseSign) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "baseSign 不能为空，请先调用 get_app_summary。");
    }
    const approvalMode = context.approvalMode || AGENT_APPROVAL_MODE.ASK;
    const confirmation = approvalMode === AGENT_APPROVAL_MODE.ASK ? "workbench" : "preview";
    const patch = this.parseUpdatePatch(input.patch);
    const overwriteManualBlocks = input.overwriteManualBlocks === true;
    const requestHash = computeAgentUpdateRequestHash({
      appId,
      baseSign,
      patch,
      failOnWarning: input.failOnWarning,
      overwriteManualBlocks,
    });

    const existing = await this.runService.findRunByIdempotency(
      context.principalAccountId,
      context.clientId,
      input.idempotencyKey,
    );
    if (existing?.requestHash === requestHash && !input.retryOfRunId && input.dryRun !== true) {
      await bindQuota(this.entityManager, { run: existing }, true);
      return {
        ...this.toUpdateResult(existing, { reused: true, retried: false }, context.publicBaseUrl),
        approvalMode,
        confirmation,
      };
    }

    const storage = await this.loadUpdateStorage(appId);
    await this.assertUpdatePreconditions({
      appId,
      baseSign,
      body: storage.body,
      meta: storage.meta,
      storage,
      patch,
    });
    const execution = await this.buildUpdateExecution({
      storage,
      patch,
      baseSign,
      requestHash,
      accountId: context.principalAccountId,
      failOnWarning: input.failOnWarning,
    });

    if (input.dryRun) {
      const preview = this.createUpdatePreview({
        principalAccountId: context.principalAccountId,
        appId,
        baseSign,
        patchHash: requestHash,
      });
      return {
        appId,
        baseSign,
        dryRun: true,
        approvalMode,
        confirmation,
        diff: execution.diff,
        summary: execution.summary,
        applied: this.toAppliedSummary(execution),
        ...(execution.fidelity.length ? { fidelity: execution.fidelity } : {}),
        ...preview,
        next: execution.manualBlockConflicts.length
          ? "diff 中包含用户手改过的块；确认覆盖后再带 overwriteManualBlocks=true 提交更新。"
          : "请把 diff 展示给用户；用户确认后再携带 previewToken 提交更新。",
      };
    }

    this.assertNoManualBlockOverwrite(execution, overwriteManualBlocks);

    if (input.retryOfRunId) {
      const original = await this.runService
        .getRunForPrincipal(input.retryOfRunId, context.principalAccountId)
        .catch(() => null);
      if (
        original
        && (original.objectCheckpoints?.operation !== "update" || original.appId !== appId)
      ) {
        throw new AgentGatewayError(
          "RUN_RETRY_STATE_CONFLICT",
          "retryOfRunId 必须指向同一应用的更新运行。",
          { details: { retryOfRunId: input.retryOfRunId, appId } },
        );
      }
    } else {
      this.assertUpdatePreview(input.previewToken, {
        principalAccountId: context.principalAccountId,
        appId,
        baseSign,
        patchHash: requestHash,
      });
    }

    if (approvalMode === AGENT_APPROVAL_MODE.ASK) {
      const { proposal } = await this.proposalService.create({
        tokenId: context.tokenId,
        traceId: context.traceId,
        principalAccountId: context.principalAccountId,
        agentClientId: context.clientId,
        sessionId: context.sessionId || "",
        grantId: context.grantId || "",
        action: AGENT_WRITE_ACTION.UPDATE_APP,
        riskLevel: "L1",
        appId,
        appPatch: execution.patch as unknown as Record<string, unknown>,
        baseSign,
        diffSummary: execution.summary,
        operationMeta: {
          patchHash: requestHash,
          failOnWarning: input.failOnWarning !== false,
          appFields: execution.appFields,
          flowKeys: execution.changedFlowKeys,
          formKeys: (execution.patch.forms || []).map(form => form.key),
          pageKeys: (execution.patch.pages || []).map(page => page.key),
          settingsChanged: execution.settingsChanged,
          overwriteManualBlocks,
        },
        idempotencyKey: input.idempotencyKey,
        approvalMode,
      });
      if (!input.retryOfRunId && input.previewToken) {
        this.updatePreviews.delete(String(input.previewToken));
      }
      return {
        appId,
        baseSign,
        approvalMode,
        confirmation: "workbench",
        proposalId: proposal.id,
        proposalStatus: proposal.status,
        diff: execution.diff,
        summary: execution.summary,
        applied: this.toAppliedSummary(execution),
        ...(execution.fidelity.length ? { fidelity: execution.fidelity } : {}),
        expiresAt: proposal.expiresAt,
        next: `更新申请已保存，有效至 ${proposalExpiryText(proposal.expiresAt)}；请在本地工作台确认后由服务端执行。过期后内容不变可用原幂等键重新提交。`,
      };
    }

    const created = await this.runService.createOrGetRun({
      token: context,
      idempotencyKey: input.idempotencyKey,
      plan: execution.mergedPlan,
      planHash: execution.planHash,
      requestHash,
      failOnWarning: input.failOnWarning,
      originalPlan: execution.mergedPlan as unknown as Record<string, unknown>,
      retryOfRunId: input.retryOfRunId,
      appId,
      operation: "update",
      updateCheckpoints: this.buildUpdateCheckpoints(undefined, execution),
      normalizedPlan: { flows: execution.patchFlows } as unknown as Record<string, unknown>,
    });
    const run = created.run;
    if (created.reused) {
      return {
        ...this.toUpdateResult(run, { reused: true, retried: false }, context.publicBaseUrl),
        approvalMode,
        confirmation,
      };
    }

    if (!input.retryOfRunId && input.previewToken) {
      this.updatePreviews.delete(String(input.previewToken));
    }

    void this.executeRun(run.id).catch(error => {
      this.logger.warn(`agent app update failed: ${run.id}`, error);
    });

    return {
      runId: run.id,
      appId,
      status: run.status,
      editUrl: getEditUrl(appId, context.publicBaseUrl),
      baseSign,
      resultSign: null,
      reused: false,
      retried: created.retried,
      approvalMode,
      confirmation,
      diff: execution.diff,
      summary: execution.summary,
      applied: this.toAppliedSummary(execution),
      ...(execution.fidelity.length ? { fidelity: execution.fidelity } : {}),
      next: this.getNextAction(run.status, "update"),
    };
  }

  
  async confirmAppUpdateProposal(proposal: AgentWriteProposal): Promise<UpdateAppResult> {
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.APP_UPDATE) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "申请不是应用结构更新。");
    }
    const payload = proposal.payload as {
      baseSign?: unknown;
      patch?: unknown;
    } | null;
    if (!payload) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已清理，不能执行。");
    }
    const appId = String(proposal.appId || "").trim();
    const baseSign = String(payload.baseSign || proposal.baseSign || "").trim();
    const patch = this.parseUpdatePatch(payload.patch);
    const meta = proposal.operationMeta || {};
    const failOnWarning = meta.failOnWarning !== false;
    const overwriteManualBlocks = meta.overwriteManualBlocks === true;
    const requestHash = computeAgentUpdateRequestHash({
      appId,
      baseSign,
      patch,
      failOnWarning,
      overwriteManualBlocks,
    });
    const idempotencyKey = `opv_${proposal.id}`;
    const existing = await this.runService.findRunByIdempotency(
      proposal.principalAccountId,
      proposal.agentClientId,
      idempotencyKey,
    );
    if (existing?.requestHash === requestHash) {
      const completed = await this.executeRun(existing.id);
      return this.toUpdateResult(completed, { reused: true, retried: false });
    }

    const storage = await this.loadUpdateStorage(appId);
    if (String(storage.body.sign || "") !== baseSign) {
      throw new AgentGatewayError("PREVIEW_STALE", "应用在确认前已被修改，请重新预览。", {
        details: {
          appId,
          expected: baseSign,
          actual: storage.body.sign || null,
        },
      });
    }
    const execution = await this.buildUpdateExecution({
      storage,
      patch,
      baseSign,
      requestHash,
      accountId: proposal.principalAccountId,
      failOnWarning,
    });
    this.assertNoManualBlockOverwrite(execution, overwriteManualBlocks);
    const created = await this.runService.createOrGetRun({
      token: this.buildProposalContext(proposal),
      idempotencyKey,
      plan: execution.mergedPlan,
      planHash: execution.planHash,
      requestHash,
      failOnWarning,
      originalPlan: execution.mergedPlan as unknown as Record<string, unknown>,
      appId,
      operation: "update",
      normalizedPlan: { flows: execution.patchFlows } as unknown as Record<string, unknown>,
    });
    if (!created.reused) {
      await this.runService.patchRun(created.run.id, {
        objectCheckpoints: this.buildUpdateCheckpoints(created.run, execution),
      });
    }
    const completed = await this.executeRun(created.run.id);
    return this.toUpdateResult(completed, {
      reused: created.reused,
      retried: created.retried,
    });
  }

  
  async activateFlow(
    context: AgentGatewayRequestContext,
    input: ActivateFlowInput,
  ): Promise<ActivateFlowResult> {
    const appId = String(input.appId || "").trim();
    const formKey = String(input.formKey || "").trim();
    const flowKey = String(input.flowKey || "").trim();
    const idempotencyKey = String(input.idempotencyKey || "").trim();
    if (!appId || !formKey || !flowKey) {
      throw new AgentGatewayError("FLOW_TARGET_INVALID", "appId、formKey 与 flowKey 不能为空。", {
        details: { appId, formKey, flowKey },
      });
    }
    if (!idempotencyKey) {
      throw new AgentGatewayError("WRITE_IDEMPOTENCY_KEY_INVALID", "幂等键不能为空。");
    }
    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const target = await this.precheckFlowActivation({ appId, formKey, flowKey });
    const firstFailed = target.checks.find(check => check.status === "failed");
    const dryRun = input.dryRun === true;
    const result: ActivateFlowResult = {
      appId,
      formKey,
      flowKey,
      flowId: target.flowId,
      tableId: target.tableUID,
      flowName: target.flowName,
      targetVersion: target.targetVersion,
      currentVersion: target.currentVersion,
      currentEnabled: target.currentEnabled,
      dryRun,
      ok: !firstFailed,
      checks: target.checks,
      confirmation: "workbench",
      next: firstFailed
        ? `预检未通过：${firstFailed.message}`
        : "预检通过，可调用 activate_flow（dryRun=false）创建待确认申请。",
    };
    if (dryRun) return result;
    if (firstFailed) {
      throw new AgentGatewayError(firstFailed.code, firstFailed.message, {
        details: {
          appId,
          formKey,
          flowKey,
          checks: target.checks,
          ...(firstFailed.hint ? { hint: firstFailed.hint } : {}),
        },
      });
    }

    const baseSign = this.buildFlowActivationSign(target.storage.body, {
      formKey,
      tableUID: target.tableUID,
      flowKey,
    });
    const approvalMode = context.approvalMode || AGENT_APPROVAL_MODE.ASK;
    const previousVersion = target.currentEnabled ? target.currentVersion : 0;
    const diffSummary = previousVersion && previousVersion !== target.targetVersion
      ? `启用表单「${target.formName}」的流程「${target.flowName}」：版本 v${target.targetVersion} 设为启用，原启用版本 v${previousVersion} 转为历史。`
      : `启用表单「${target.formName}」的流程「${target.flowName}」：版本 v${target.targetVersion} 设为启用。`;
    const { proposal } = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: context.sessionId || "",
      grantId: context.grantId || "",
      action: AGENT_WRITE_ACTION.ACTIVATE_FLOW,
      riskLevel: "L1",
      appId,
      tableId: target.tableUID,
      flowId: target.flowId,
      baseSign,
      flowActivation: {
        formKey,
        flowKey,
        flowId: target.flowId,
        tableId: target.tableUID,
        targetVersion: target.targetVersion,
        precheck: target.checks,
      },
      diffSummary,
      operationMeta: {
        formKey,
        flowKey,
        flowId: target.flowId,
        formName: target.formName,
        flowName: target.flowName,
        tableId: target.tableUID,
        targetVersion: target.targetVersion,
        previousVersion: previousVersion || null,
        triggerType: target.triggerType,
        precheck: target.checks,
      },
      idempotencyKey,
      approvalMode,
    });
    return {
      ...result,
      proposalId: proposal.id,
      proposalStatus: proposal.status,
      expiresAt: proposal.expiresAt,
      next: `流程启用申请已保存，有效至 ${proposalExpiryText(proposal.expiresAt)}；请在本地工作台确认后由服务端切换版本。过期后内容不变可用原幂等键重新提交。`,
    };
  }

  private async precheckFlowActivation(input: {
    appId: string;
    formKey: string;
    flowKey: string;
  }): Promise<FlowActivationTarget> {
    const storage = await this.loadUpdateStorage(input.appId);
    const form = storage.index.forms.find(item => item.key === input.formKey);
    const process = form
      ? storage.body.formData?.formOptions?.[form.tableUID]?.process
      : undefined;
    const binding = storage.bindingRows.find(row => (
      row.objectType === "flow"
      && row.objectKey === input.flowKey
      && (!row.parentKey || row.parentKey === input.formKey)
    ));
    const flowId = binding?.objectId || "";
    const currentVersion = Number(process?.version || 0);
    const currentEnabled = Boolean(process?.enabled);
    const flowRecord = storage.existingFlows.find(flow => flow.key === input.flowKey);
    const target: FlowActivationTarget = {
      storage,
      formName: form?.name || input.formKey,
      tableUID: form?.tableUID || "",
      flowId,
      flowName: flowRecord?.name || input.flowKey,
      triggerType: flowRecord?.trigger.type || "unknown",
      targetVersion: 0,
      currentVersion,
      currentEnabled,
      checks: [],
    };
    if (!form || !process || !flowId) {
      target.checks.push({
        code: "FLOW_NOT_DESIGNING",
        status: "failed",
        message: !form
          ? `表单 ${input.formKey} 不存在。`
          : !process
            ? `表单 ${input.formKey} 还没有流程配置。`
            : `流程 ${input.flowKey} 未绑定到表单 ${input.formKey}。`,
        hint: "先确认 formKey/flowKey 与 get_app_summary 返回一致，并已用 update_app 写入流程。",
      });
      return target;
    }

    const containsFlow = (version: number) => readVersionTriggerFlows(process, version)
      .some(flow => String(flow.nocodeId || "") === flowId);
    const designingVersions = getProcessVersionNumbers(process).filter(version => (
      getProcessVersionStatus(process, version) === ProcessVersionStatus.DESIGNING
      && canEnableProcessVersion(process, version)
      && containsFlow(version)
    ));
    const targetVersion = designingVersions.length
      ? designingVersions[designingVersions.length - 1]
      : 0;
    target.targetVersion = targetVersion;
    if (!targetVersion) {
      const enabledVersion = getEnabledProcessVersion(process);
      const alreadyEnabled = enabledVersion !== null && containsFlow(enabledVersion);
      target.checks.push({
        code: "FLOW_NOT_DESIGNING",
        status: "failed",
        message: alreadyEnabled
          ? `流程已在版本 v${enabledVersion} 启用。`
          : `流程 ${input.flowKey} 没有可启用的设计态版本。`,
        hint: alreadyEnabled
          ? "需要调整流程时先用 update_app 生成新的设计态版本。"
          : "确认流程已写入且触发分支完整。",
      });
      return target;
    }

    const targetFlows = readVersionTriggerFlows(process, targetVersion);
    const flowTriggers = targetFlows.filter(flow => String(flow.nocodeId || "") === flowId);
    const deferred = resolveUnsatisfiedProcessAiDeferredConfigItems(process, targetVersion);
    target.checks.push({
      code: "FLOW_DEFERRED_CONFIG",
      status: deferred.length ? "failed" : "passed",
      message: deferred.length
        ? `版本 v${targetVersion} 还有 ${deferred.length} 项 AI 延期配置未补齐。`
        : "没有未补齐的延期配置。",
      ...(deferred.length
        ? { hint: deferred.map(item => item.summary).filter(Boolean).join("；") }
        : {}),
    });

    const boundTriggerIds = new Set<string>();
    for (const view of storage.body.views?.[form.tableUID] || []) {
      for (const action of view.actions || []) {
        if (action.behavior?.type !== ViewActionBehaviorType.TRIGGER_PROCESS) continue;
        boundTriggerIds.add(String(action.behavior.config?.triggerNodeId || ""));
      }
    }
    const operationTriggers = flowTriggers
      .filter(flow => flow.type === ProcessNodeType.TRIGGER_OPERATION);
    const unboundTriggers = operationTriggers
      .filter(flow => !boundTriggerIds.has(String(flow.uid)));
    target.checks.push({
      code: "FLOW_TRIGGER_UNBOUND",
      status: unboundTriggers.length ? "failed" : "passed",
      message: unboundTriggers.length
        ? `流程「${target.flowName}」有 ${unboundTriggers.length} 个操作触发节点没有绑定视图按钮。`
        : operationTriggers.length
          ? "操作触发节点已绑定视图按钮。"
          : "该流程不需要视图按钮绑定。",
      ...(unboundTriggers.length
        ? { hint: `在 table 视图 actions 中添加 behavior.flowKey=${input.flowKey} 的动作，或改用数据变化触发。` }
        : {}),
    });

    const approvalNodes = collectProcessFlows(targetFlows)
      .filter(flow => flow.type === ProcessNodeType.APPROVAL);
    const emptyApprovers = approvalNodes
      .filter(node => isProcessOwnerEmpty(node.options?.approver));
    target.checks.push({
      code: "FLOW_OWNER_EMPTY",
      status: emptyApprovers.length ? "failed" : "passed",
      message: emptyApprovers.length
        ? `${emptyApprovers.length} 个审批节点没有可解析的审批人。`
        : "审批节点审批人均可解析。",
      ...(emptyApprovers.length ? { hint: "为审批节点补充 approver（成员、角色或表单字段）。" } : {}),
    });

    const runtime = await this.readRuntimeSummary(input.appId);
    const runtimeReady = runtime?.readiness === "ready" || runtime?.readiness === "ready_with_warnings";
    target.checks.push({
      code: "FLOW_RUNTIME_NOT_READY",
      status: runtimeReady ? "passed" : "failed",
      message: runtime
        ? `最近一次运行时验证就绪度为 ${runtime.readiness}。`
        : "应用还没有完成的运行时验证。",
      ...(runtimeReady
        ? {}
        : {
          hint: "先调用 validate_app_runtime，直到 readiness 为 ready 或 ready_with_warnings。"
            + "若失败只来自公式断言（样例期望与实际不符），可先用 mode=read_only 重跑验证恢复就绪度，再启用流程；结构、权限类失败需按检查项修复。",
        }),
    });

    const activeRuns = await this.runService.listRuns({
      appId: input.appId,
      statuses: AGENT_RUN_ACTIVE_STATUSES,
      limit: 1,
    });
    target.checks.push({
      code: "FLOW_ACTIVE_RUN",
      status: activeRuns.length ? "failed" : "passed",
      message: activeRuns.length
        ? "该应用有正在执行的运行，请等待完成或取消。"
        : "没有进行中的运行。",
      ...(activeRuns.length ? { hint: `进行中的运行：${activeRuns[0].id}` } : {}),
    });
    return target;
  }

  
  private buildFlowActivationSign(
    body: NocodeBody,
    input: { formKey: string; tableUID: string; flowKey: string },
  ): string {
    const process = input.tableUID
      ? body.formData?.formOptions?.[input.tableUID]?.process || null
      : null;
    const viewActions = input.tableUID
      ? (body.views?.[input.tableUID] || []).map(view => view.actions || [])
      : [];
    return md5(JSON.stringify({
      formKey: input.formKey,
      tableUID: input.tableUID,
      flowKey: input.flowKey,
      process,
      viewActions,
    }));
  }

  async confirmFlowActivation(
    proposal: AgentWriteProposal,
  ): Promise<FlowActivationConfirmResult> {
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.FLOW_ACTIVATE) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "申请不是表单流程启用。");
    }
    const payload = proposal.payload as {
      baseSign?: unknown;
      formKey?: unknown;
      flowKey?: unknown;
      targetVersion?: unknown;
    } | null;
    if (!payload) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已清理，不能执行。");
    }
    const appId = String(proposal.appId || "").trim();
    const baseSign = String(payload.baseSign || proposal.baseSign || "").trim();
    const formKey = String(payload.formKey || "").trim();
    const flowKey = String(payload.flowKey || "").trim();
    const targetVersion = Number(payload.targetVersion);
    if (!appId || !baseSign || !formKey || !flowKey
      || !Number.isInteger(targetVersion) || targetVersion <= 0) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "流程启用申请内容不完整。");
    }
    const target = await this.precheckFlowActivation({ appId, formKey, flowKey });
    const liveSign = this.buildFlowActivationSign(target.storage.body, {
      formKey,
      tableUID: target.tableUID,
      flowKey,
    });
    if (liveSign !== baseSign) {
      throw new AgentGatewayError("PREVIEW_STALE", "目标表单流程在确认前已被修改，请重新预检。", {
        details: { appId, formKey, flowKey, expected: baseSign, actual: liveSign },
      });
    }
    const firstFailed = target.checks.find(check => check.status === "failed");
    if (firstFailed) {
      throw new AgentGatewayError(firstFailed.code, firstFailed.message, {
        details: { appId, formKey, flowKey, checks: target.checks },
      });
    }
    if (target.targetVersion !== targetVersion) {
      throw new AgentGatewayError("PREVIEW_STALE", "可启用的目标版本已变化，请重新预检。", {
        details: {
          appId,
          formKey,
          flowKey,
          expected: targetVersion,
          actual: target.targetVersion,
        },
      });
    }

    const saved = await this.designLock.withLock(appId, async () => {
      const body = await this.projectService.getNocodeBody(appId);
      const lockedSign = this.buildFlowActivationSign(body, {
        formKey,
        tableUID: target.tableUID,
        flowKey,
      });
      if (lockedSign !== baseSign) {
        throw new AgentGatewayError("PREVIEW_STALE", "目标表单流程在确认前已被修改，请重新预检。", {
          details: { appId, formKey, flowKey, expected: baseSign, actual: lockedSign },
        });
      }
      await this.recordAppVersionSnapshot(appId, {
        source: "activate_flow",
        summary: `流程「${target.flowName}」启用前`,
      });
      const formOptions = { ...(body.formData?.formOptions || {}) };
      const formOption = formOptions[target.tableUID];
      const process = formOption?.process;
      if (!formOption || !process) {
        throw new AgentGatewayError("FLOW_NOT_DESIGNING", "表单流程已不存在，请重新预检。", {
          details: { appId, tableUID: target.tableUID },
        });
      }
      const previousVersion = getEnabledProcessVersion(process);
      if (previousVersion !== null && previousVersion !== targetVersion) {
        setProcessVersionStatus(process, previousVersion, ProcessVersionStatus.HISTORY);
      }
      setProcessVersionStatus(process, targetVersion, ProcessVersionStatus.ENABLED);
      process.version = targetVersion;
      process.enabled = true;
      formOptions[target.tableUID] = { ...formOption, process };
      body.formData = { ...(body.formData as NocodeFormData), formOptions };
      const sign = await this.projectService.saveNocodeBodyById(appId, body);
      await this.recordAppVersionSnapshot(appId, {
        source: "activate_flow",
        summary: `流程「${target.flowName}」启用 v${targetVersion}`,
      });
      return { previousVersion, resultSign: sign || null };
    });

    return {
      appId,
      formKey,
      flowKey,
      flowId: target.flowId,
      tableId: target.tableUID,
      flowName: target.flowName,
      version: targetVersion,
      previousVersion: saved.previousVersion,
      baseSign,
      resultSign: saved.resultSign,
    };
  }

  
  async rollbackApp(
    context: AgentGatewayRequestContext,
    input: RollbackAppInput,
  ): Promise<RollbackAppResult> {
    const appId = String(input.appId || "").trim();
    const baseSign = String(input.baseSign || "").trim();
    const idempotencyKey = String(input.idempotencyKey || "").trim();
    const requestedVersion = input.targetVersion === undefined || input.targetVersion === null
      ? 0
      : Number(input.targetVersion);
    const requestedSign = String(input.targetSign || "").trim();
    if (!appId) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "appId 不能为空。");
    }
    if (!baseSign) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "baseSign 不能为空，请先调用 get_app_summary。");
    }
    if (!idempotencyKey) {
      throw new AgentGatewayError("WRITE_IDEMPOTENCY_KEY_INVALID", "幂等键不能为空。");
    }
    if (!requestedSign && (!Number.isInteger(requestedVersion) || requestedVersion <= 0)) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "targetVersion 或 targetSign 必须提供一个。");
    }
    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APP_NOT_FOUND", "应用不存在。");
    }

    const dryRun = input.dryRun === true;
    const checks: RollbackAppCheck[] = [];
    const pushCheck = (
      code: AgentGatewayErrorCode,
      passed: boolean,
      message: string,
      hint?: string,
    ) => {
      checks.push({ code, status: passed ? "passed" : "failed", message, ...(hint ? { hint } : {}) });
    };

    let liveSign = "";
    let liveBodySign = "";
    let livePageSigns: Record<string, string> = {};
    let liveError = "";
    try {
      const live = await this.projectService.readNocodeLiveVersionState(appId);
      liveSign = live.sign;
      liveBodySign = String(live.body?.sign || "");
      livePageSigns = live.pageSigns;
    } catch (error) {
      liveError = error instanceof Error ? error.message : String(error);
    }
    pushCheck(
      "APP_VERSION_INVALID",
      Boolean(liveSign),
      liveSign ? "已读取当前应用状态。" : `读取当前应用状态失败：${liveError || "未知原因"}`,
      liveSign ? undefined : "请重新调用 get_app_summary 获取 baseSign。",
    );
    const baseSignMatched = Boolean(liveBodySign) && (liveBodySign === baseSign || liveSign === baseSign);
    pushCheck(
      "APPLY_SIGN_CONFLICT",
      baseSignMatched,
      baseSignMatched ? "baseSign 与当前应用一致。" : "baseSign 与当前应用不一致。",
      baseSignMatched ? undefined : "应用可能已被修改，请重新调用 get_app_summary。",
    );

    const metas = await this.projectService.listNocodeAppVersions(appId);
    let target: NocodeAppVersionMeta | undefined;
    if (requestedVersion > 0) {
      target = metas.find(item => item.version === requestedVersion);
    } else {
      target = metas.find(item => item.sign === requestedSign);
    }
    if (target && requestedSign && target.sign !== requestedSign) {
      target = undefined;
    }
    pushCheck(
      "APP_VERSION_NOT_FOUND",
      Boolean(target),
      target
        ? `找到版本 v${target.version}。`
        : `版本 ${requestedVersion > 0 ? `v${requestedVersion}` : requestedSign} 不存在。`,
      target ? undefined : "调用 get_app_versions 查看可用版本。",
    );

    const currentVersion = metas.find(item => (
      Boolean(liveSign)
      && item.sign === liveSign
      && isSameAppVersionSigns(item.pageSigns, livePageSigns)
    ));
    const isTargetCurrent = Boolean(target && currentVersion)
      && target!.version === currentVersion!.version;
    pushCheck(
      "UPDATE_NO_CHANGES",
      Boolean(target) && !isTargetCurrent,
      isTargetCurrent ? "目标版本就是当前版本，无需回滚。" : "目标版本不是当前版本，可以回滚。",
      isTargetCurrent ? "无需回滚。" : undefined,
    );

    if (target) {
      try {
        await this.projectService.readNocodeAppVersion(appId, target.version);
        pushCheck("APP_VERSION_INVALID", true, `版本 v${target.version} 内容完整。`);
      } catch (error) {
        pushCheck(
          "APP_VERSION_INVALID",
          false,
          error instanceof Error ? error.message : String(error),
          "版本快照可能已损坏，请选择其他版本。",
        );
      }
    }

    const activeRuns = await this.runService.listRuns({
      appId,
      statuses: AGENT_RUN_ACTIVE_STATUSES,
      limit: 1,
    });
    pushCheck(
      "FLOW_ACTIVE_RUN",
      !activeRuns.length,
      activeRuns.length
        ? "该应用有正在执行的运行，请等待完成或取消。"
        : "没有进行中的运行。",
      activeRuns.length ? `进行中的运行：${activeRuns[0].id}` : undefined,
    );

    const firstFailed = checks.find(check => check.status === "failed");
    const warnings: string[] = [];
    if (!metas.length) {
      warnings.push("还没有版本记录；create_app、update_app、activate_flow 或 rollback_app 完成后会自动记录。");
    }
    const result: RollbackAppResult = {
      appId,
      baseSign,
      targetVersion: target?.version || requestedVersion || 0,
      targetSign: target?.sign || requestedSign,
      currentVersion: currentVersion?.version || 0,
      dryRun,
      ok: !firstFailed,
      checks,
      confirmation: "workbench",
      warnings,
      next: firstFailed
        ? `预检未通过：${firstFailed.message}`
        : "预检通过，可调用 rollback_app（dryRun=false）创建待确认申请。",
    };
    if (dryRun) {
      return result;
    }
    if (firstFailed || !target) {
      throw new AgentGatewayError(firstFailed!.code, firstFailed!.message, {
        details: { appId, checks, ...(firstFailed!.hint ? { hint: firstFailed!.hint } : {}) },
      });
    }

    const approvalMode = context.approvalMode || AGENT_APPROVAL_MODE.ASK;
    const targetTime = new Date(target.createdAt).toISOString().slice(0, 16).replace("T", " ");
    const targetLabel = target.summary ? `${target.summary}，` : "";
    const diffSummary = `回滚应用「${meta.name}」到版本 v${target.version}（${targetLabel}${targetTime}）。`;
    const { proposal } = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: context.sessionId || "",
      grantId: context.grantId || "",
      action: AGENT_WRITE_ACTION.ROLLBACK_APP,
      riskLevel: "L1",
      appId,
      baseSign,
      appRollback: {
        targetVersion: target.version,
        targetSign: target.sign,
        targetCreatedAt: target.createdAt,
        targetSource: target.source,
        targetSummary: target.summary || "",
        pageSigns: target.pageSigns,
        livePageSigns,
      },
      diffSummary,
      operationMeta: {
        targetVersion: target.version,
        targetSign: target.sign,
        targetCreatedAt: target.createdAt,
        targetSource: target.source,
        targetSummary: target.summary || null,
        currentVersion: currentVersion?.version || null,
        currentSign: liveSign,
        pageCount: target.pageCount,
        formCount: target.formCount,
      },
      idempotencyKey,
      approvalMode,
    });
    return {
      ...result,
      proposalId: proposal.id,
      proposalStatus: proposal.status,
      expiresAt: proposal.expiresAt,
      next: `版本回滚申请已保存，有效至 ${proposalExpiryText(proposal.expiresAt)}；请在本地工作台确认后由服务端恢复该版本。过期后内容不变可用原幂等键重新提交。`,
    };
  }

  async confirmAppRollback(
    proposal: AgentWriteProposal,
  ): Promise<AppRollbackConfirmResult> {
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.APP_ROLLBACK) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "申请不是版本回滚。");
    }
    const payload = proposal.payload as {
      baseSign?: unknown;
      targetVersion?: unknown;
      targetSign?: unknown;
      pageSigns?: unknown;
      livePageSigns?: unknown;
    } | null;
    if (!payload) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已清理，不能执行。");
    }
    const appId = String(proposal.appId || "").trim();
    const baseSign = String(payload.baseSign || proposal.baseSign || "").trim();
    const targetVersion = Number(payload.targetVersion);
    const targetSign = String(payload.targetSign || "").trim();
    const pageSigns = this.normalizeSignRecord(payload.pageSigns);
    const livePageSigns = this.normalizeSignRecord(payload.livePageSigns);
    if (!appId || !baseSign || !targetSign
      || !Number.isInteger(targetVersion) || targetVersion <= 0) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "版本回滚申请内容不完整。");
    }

    const restored = await this.designLock.withLock(appId, async () => {
      const live = await this.projectService.readNocodeLiveVersionState(appId);
      const liveBodySign = String(live.body?.sign || "");
      if ((liveBodySign !== baseSign && String(live.sign || "") !== baseSign)
        || !isSameAppVersionSigns(live.pageSigns, livePageSigns)) {
        throw new AgentGatewayError("PREVIEW_STALE", "应用在确认前已被修改，请重新发起回滚。", {
          details: { appId, expected: baseSign, actual: liveBodySign || live.sign || null },
        });
      }
      if (live.sign === targetSign && isSameAppVersionSigns(live.pageSigns, pageSigns)) {
        throw new AgentGatewayError("UPDATE_NO_CHANGES", "目标版本就是当前版本，无需回滚。", {
          details: { appId, targetVersion },
        });
      }
      const snapshot = await this.projectService.readNocodeAppVersion(appId, targetVersion);
      if (snapshot.meta.sign !== targetSign
        || !isSameAppVersionSigns(snapshot.meta.pageSigns, pageSigns)) {
        throw new AgentGatewayError("APP_VERSION_INVALID", "目标版本内容与申请不一致，请重新发起回滚。", {
          details: { appId, targetVersion },
        });
      }
      await this.recordAppVersionSnapshot(appId, {
        source: "rollback_app",
        summary: `回滚前版本（目标 v${targetVersion}）`,
      }, { strict: true });
      return await this.projectService.restoreNocodeAppVersion(appId, targetVersion);
    });

    return {
      appId,
      version: restored.version,
      sign: restored.sign,
      previousSign: restored.previousSign,
      pageCount: restored.pageIds.length,
    };
  }

  private normalizeSignRecord(value: unknown): Record<string, string> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const result: Record<string, string> = {};
    for (const [key, sign] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = String(key || "").trim();
      const normalizedSign = typeof sign === "string" ? sign.trim() : "";
      if (normalizedKey && normalizedSign) {
        result[normalizedKey] = normalizedSign;
      }
    }
    return result;
  }

  private buildProposalContext(
    proposal: AgentWriteProposal,
  ): AgentGatewayRequestContext {
    return {
      tokenId: proposal.tokenId,
      clientId: proposal.agentClientId,
      principalAccountId: proposal.principalAccountId,
      runAsAccountId: proposal.principalAccountId,
      sessionId: proposal.sessionId || undefined,
      grantId: proposal.grantId || undefined,
      scopes: ["app:read", "app:build"] as AgentGatewayRequestContext["scopes"],
      tokenType: "access",
      approvalMode: proposal.approvalMode || AGENT_APPROVAL_MODE.ASK,
    };
  }

  private buildUpdateCheckpoints(
    run: AgentRun | undefined,
    execution: UpdateExecution,
  ): Record<string, unknown> {
    return {
      ...(run?.objectCheckpoints || {}),
      operation: "update",
      baseSign: execution.baseSign,
      patchHash: execution.requestHash,
      updatePatch: execution.patch as unknown as Record<string, unknown>,
      failOnWarning: execution.failOnWarning,
      affectedFlowKeys: execution.changedFlowKeys,
      appFields: execution.appFields,
      formKeys: (execution.patch.forms || []).map(form => form.key),
      pageKeys: (execution.patch.pages || []).map(page => page.key),
      settingsChanged: execution.settingsChanged,
      newPageIds: execution.newPageIds,
      fidelity: execution.fidelity,
    };
  }

  private toAppliedSummary(execution: UpdateExecution): NonNullable<UpdateAppResult["applied"]> {
    return {
      app: execution.appFields,
      forms: (execution.patch.forms || []).map(form => form.key),
      pages: (execution.patch.pages || []).map(page => page.key),
      settings: execution.settingsChanged ? ["homePageKey"] : [],
      flows: execution.changedFlowKeys,
    };
  }

  private parseUpdatePatch(input: unknown): AgentAppPlanPatch {
    const parsed = agentAppPlanPatchSchema.safeParse(input);
    if (parsed.success) {
      return parsed.data;
    }
    const issues = parsed.error.issues;
    const errors = issues.map(item => ({
      path: item.path.join("."),
      code: item.code,
      message: item.message,
    }));
    const unknownKeyIssues = issues.filter(item => item.code === "unrecognized_keys");
    if (unknownKeyIssues.length) {
      
      const unknownKeys = [...new Set(unknownKeyIssues.flatMap(item => (
        (item as unknown as { keys?: string[] }).keys || []
      )))];
      const path = unknownKeyIssues[0]?.path?.join(".") || "";
      const hint = "只保留 App Plan DSL 声明的字段；从读取/预览结果回写时，先删除归一化字段（如 displayMode）。";
      throw new AgentGatewayError(
        "PLAN_SCHEMA_INVALID",
        `update patch 校验失败：${path || "patch"} 含未声明字段 ${unknownKeys.join("、") || "（未识别）"}。${hint}`,
        { details: { path, unknownKeys, hint, errors } },
      );
    }
    throw new AgentGatewayError(
      "PLAN_SCHEMA_INVALID",
      issues[0]?.message || "update patch 校验失败。",
      {
        details: {
          path: issues[0]?.path?.join(".") || "",
          errors,
        },
      },
    );
  }

  private async loadUpdateStorage(appId: string): Promise<UpdateStorage> {
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "应用不存在。", { details: { appId } });
    }
    const body = await this.projectService.getNocodeBody(appId).catch(() => null);
    if (!body?.formData) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "应用结构不可用，无法更新。", {
        details: { appId },
      });
    }
    const repository = this.entityManager.getRepository(AgentAppBinding);
    const bindingRows = await repository.find({ appId });
    const bindings = bindingRows.reduce<Record<string, string>>((result, row) => {
      result[`${row.objectType}:${row.objectKey}`] = row.objectId;
      return result;
    }, {});
    const pageIds = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page")
      .map(node => String(node.id));
    const pageBodies: Record<string, ProjectBody | null> = {};
    for (const pageId of pageIds) {
      pageBodies[pageId] = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
    }
    const otherDataSources = await this.projectService.getNocodeOtherDataSources(appId);
    const index = readAgentAppPlanStorageIndex({ meta, body, bindings, pageBodies, otherDataSources });
    const flowKeysByFlowId: Record<string, string> = {};
    for (const [key, flowId] of Object.entries(bindings)) {
      if (key.startsWith("flow:")) flowKeysByFlowId[flowId] = key.slice("flow:".length);
    }
    const existingFlows = readAgentAppPlanFlows({
      body,
      forms: index.forms,
      flowKeysByFlowId,
    }).flows;
    return { meta, body, bindings, bindingRows, pageBodies, pageIds, index, existingFlows, otherDataSources };
  }

  private assertNoManualBlockOverwrite(
    execution: UpdateExecution,
    overwriteManualBlocks: boolean,
  ) {
    if (overwriteManualBlocks || !execution.manualBlockConflicts.length) return;
    const conflicts = execution.manualBlockConflicts;
    throw new AgentGatewayError(
      "PLAN_DASHBOARD_BLOCK_MANUALLY_MODIFIED",
      `以下看板块已在编辑器中手改，整页覆盖会丢失修改：${conflicts
        .map(conflict => `${conflict.pageKey}(${conflict.blockKeys.join("、")})`)
        .join("；")}`,
      {
        details: {
          conflicts,
          hint: "确认要覆盖时先向用户说明，再带 overwriteManualBlocks=true 提交；不想覆盖就基于最新 get_app_summary 调整 patch。",
        },
      },
    );
  }

  private async assertUpdatePreconditions(input: {
    appId: string;
    baseSign: string;
    body: NocodeBody;
    meta: NocodeMeta;
    storage: UpdateStorage;
    patch: AgentAppPlanPatch;
  }) {
    if (String(input.body.sign || "") !== input.baseSign) {
      throw new AgentGatewayError(
        "APPLY_SIGN_CONFLICT",
        "应用已被修改，请重新获取摘要并预览。",
        {
          details: {
            appId: input.appId,
            expected: input.baseSign,
            actual: input.body.sign || null,
          },
        },
      );
    }
    if (input.meta.buildState === "building") {
      throw new AgentGatewayError("RUN_ACTIVE_CONFLICT", "应用正在构建中，请等待完成后再更新。", {
        details: { appId: input.appId, buildState: input.meta.buildState },
      });
    }
    const active = await this.runService.listRuns({
      appId: input.appId,
      statuses: AGENT_RUN_ACTIVE_STATUSES,
      limit: 1,
    });
    if (active.length) {
      throw new AgentGatewayError("RUN_ACTIVE_CONFLICT", "该应用有正在执行的运行，请等待完成或取消。", {
        details: { appId: input.appId, runId: active[0].id },
      });
    }

    const flowRows = input.storage.bindingRows.filter(row => row.objectType === "flow");
    const flowParentByKey = new Map(
      flowRows.map(row => [row.objectKey, row.parentKey || ""] as const),
    );
    for (const flow of input.patch.flows || []) {
      const beforeForm = flowParentByKey.get(flow.key);
      if (beforeForm && beforeForm !== flow.formKey) {
        throw new AgentGatewayError("UPDATE_TARGET_INVALID", `流程不能跨表单移动：${flow.key}`, {
          details: {
            path: "flows",
            key: flow.key,
            before: beforeForm,
            after: flow.formKey,
          },
        });
      }
    }
  }

  private async buildUpdateExecution(input: {
    storage: UpdateStorage;
    patch: AgentAppPlanPatch;
    baseSign: string;
    requestHash: string;
    accountId: string;
    failOnWarning?: boolean;
  }): Promise<UpdateExecution> {
    const orgSummary = await loadAgentAppPlanOrgContext(this.organizeCache);
    const idFactory = createSeededAgentAppPlanIdFactory(input.requestHash);
    const validation = validateAgentAppUpdatePatch({
      index: input.storage.index,
      patch: input.patch,
      idFactory,
      existingFlows: input.storage.existingFlows,
      options: {
        strict: input.failOnWarning !== false,
        orgSummary,
      },
    });
    if (!validation.valid || !validation.mergedIndex || !validation.plan) {
      this.assertUpdateValid(validation);
    }
    const mergedIndex = validation.mergedIndex as AgentAppPlanStorageIndex;
    const mergedPlan = validation.plan as AgentAppPlan;
    const planHash = validation.planHash || input.requestHash;
    const normalizedForms = mergedIndex.forms.map(toNormalizedAgentAppPlanForm);
    const normalizedFormsByKey = new Map(normalizedForms.map(form => [form.key, form]));
    const crossAppTargets = await this.resolveCrossAppTargets(
      input.accountId,
      (input.patch.forms || [])
        .map(formPatch => normalizedFormsByKey.get(formPatch.key))
        .filter((form): form is NormalizedAgentAppPlanForm => !!form),
    );

    const flowRows = input.storage.bindingRows.filter(row => row.objectType === "flow");
    const existingFlowIdsByKey = new Map(
      flowRows.map(row => [row.objectKey, row.objectId] as const),
    );

    const admin = await this.organizeCache.getAdmin();
    const patchFlows = (input.patch.flows || []).length
      ? normalizeAgentAppUpdateFlows({
        flows: input.patch.flows || [],
        forms: normalizedForms,
        existingFlowIdsByKey,
        idFactory,
        orgSummary,
        adminUserId: admin?.id,
      })
      : [];
    const storageDiff = diffAgentAppPlanStorageUpdate({
      baseline: input.storage.index,
      next: mergedIndex,
      patch: input.patch,
    });
    const diff: AgentAppUpdateDiff = {
      ...storageDiff,
      flows: this.buildFlowDiff({
        body: input.storage.body,
        patchFlows,
        existingFlowIdsByKey,
      }),
    };
    const manualBlockConflicts = collectAgentDashboardManualBlockConflicts({
      baselinePages: input.storage.index.pages,
      patchPages: input.patch.pages,
    });
    for (const conflict of manualBlockConflicts) {
      const pageDiff = diff.pages.find(page => page.key === conflict.pageKey);
      if (pageDiff) pageDiff.manualModifiedBlocks = [...conflict.blockKeys];
    }
    if (
      !diff.app.length
      && !diff.settings.length
      && !diff.forms.length
      && !diff.pages.length
      && !diff.flows.length
    ) {
      throw new AgentGatewayError("UPDATE_NO_CHANGES", "没有需要更新的内容。");
    }

    const normalizedPages: NormalizedAgentAppPlanPage[] = mergedIndex.pages.map(page => ({
      key: page.key,
      name: page.name,
      ...(page.group ? { group: page.group } : {}),
      typography: page.typography,
      template: page.template,
      pageId: page.pageId,
      ...(page.theme ? { theme: { ...page.theme } } : {}),
      ...(page.blocks?.length
        ? { blocks: page.blocks.map(block => ({ ...block })) }
        : {}),
    }));
    const baselinePageKeys = new Set(input.storage.index.pages.map(page => page.key));
    const newPageIds = normalizedPages
      .filter(page => !baselinePageKeys.has(page.key))
      .map(page => page.pageId);
    const bindings = this.buildUpdateBindings({
      storage: input.storage,
      index: mergedIndex,
      flows: patchFlows,
    });

    const changedFlowKeys = diff.flows.map(item => item.key);
    const affectedTableUIDs = Array.from(new Set(
      patchFlows
        .filter(flow => changedFlowKeys.includes(flow.key))
        .map(flow => flow.formUID),
    ));
    return {
      patch: input.patch,
      requestHash: input.requestHash,
      baseSign: input.baseSign,
      currentSign: input.baseSign,
      failOnWarning: input.failOnWarning !== false,
      storage: input.storage,
      mergedIndex,
      crossAppTargets,
      normalizedPlan: {
        schemaVersion: "1.0",
        planHash,
        app: { ...mergedIndex.app },
        connectionUID: mergedIndex.connectionUID,
        ...(mergedIndex.homePageKey ? { homePageKey: mergedIndex.homePageKey } : {}),
        forms: normalizedForms,
        pages: normalizedPages,
        flows: patchFlows,
        bindings,
      },
      normalizedForms,
      normalizedFormsByKey,
      normalizedPages,
      normalizedPagesByKey: new Map(normalizedPages.map(page => [page.key, page])),
      patchFlows,
      mergedPlan,
      planHash,
      diff,
      summary: buildAgentAppUpdateSummary(diff),
      appFields: diff.app.map(item => item.field),
      settingsChanged: diff.settings.length > 0,
      fidelity: validation.fidelity || [],
      changedFlowKeys,
      affectedTableUIDs,
      newPageIds,
      manualBlockConflicts,
      nextId: createAgentAppPlanContentIdGenerator(input.requestHash),
    };
  }

  private assertUpdateValid(result: ValidateAgentAppPlanResult) {
    
    const issue = result.errors[0] || result.warnings[0];
    throw new AgentGatewayError(
      (issue ? getErrorCode(issue) : "PLAN_SCHEMA_INVALID") as AgentGatewayError["code"],
      issue?.message || "update patch 校验失败。",
      {
        statusCode: 400,
        details: {
          path: issue?.path,
          hint: issue?.hint,
          errors: result.errors,
          warnings: result.warnings,
        },
      },
    );
  }

  private buildUpdateBindings(input: {
    storage: UpdateStorage;
    index: AgentAppPlanStorageIndex;
    flows: NormalizedAgentAppPlan["flows"];
  }): Record<string, string> {
    const bindings = this.buildStorageIndexBindings(input.index);
    for (const [key, value] of Object.entries(input.storage.bindings)) {
      if (key.startsWith("flow:")) bindings[key] = value;
    }
    for (const flow of input.flows) {
      bindings[`flow:${flow.key}`] = flow.flowId;
    }
    return bindings;
  }

  private buildStorageIndexBindings(index: AgentAppPlanStorageIndex): Record<string, string> {
    const bindings: Record<string, string> = {};
    for (const form of index.forms) {
      bindings[`form:${form.key}`] = form.tableUID;
      const visit = (fields: AgentAppPlanStorageField[]) => {
        for (const field of fields) {
          bindings[`field:${form.key}.${field.key}`] = field.fieldId;
          if (field.children?.length) visit(field.children);
        }
      };
      visit(form.fields);
      for (const view of form.views) {
        bindings[`view:${form.key}.${view.key}`] = view.viewUID;
      }
    }
    for (const page of index.pages) {
      bindings[`page:${page.key}`] = page.pageId;
      for (const block of flattenAgentDashboardBlocks(page.blocks || [])) {
        bindings[`block:${page.key}.${block.key}`] = block.widgetUid;
      }
    }
    return bindings;
  }

  private buildFlowDiff(input: {
    body: NocodeBody;
    patchFlows: NormalizedAgentAppPlan["flows"];
    existingFlowIdsByKey: Map<string, string>;
  }): AgentAppUpdateDiff["flows"] {
    const result: AgentAppUpdateDiff["flows"] = [];
    for (const flow of input.patchFlows) {
      const beforeFlowId = input.existingFlowIdsByKey.get(flow.key);
      const process = input.body.formData?.formOptions?.[flow.formUID]?.process;
      const draftVersion = process ? this.resolveFlowWriteVersion(process).version : 1;
      const runningVersion = getEnabledProcessVersion(process);
      const versionInfo = {
        draftVersion,
        ...(runningVersion ? { runningVersion } : {}),
      };
      const beforeBranches = beforeFlowId
        ? this.listProcessTriggerBranches(process, beforeFlowId)
        : [];
      const beforeBranch = beforeBranches[0] || null;
      const after = extractAgentFlowChangeSummary(flow);
      if (!beforeBranch) {
        result.push({
          key: flow.key,
          action: "add",
          formKey: flow.formKey,
          name: flow.name,
          after,
          changedPaths: [],
          ...versionInfo,
        });
        continue;
      }
      const generatedBranches = buildAgentFlowRootFlows([flow])[0]?.branches || [];
      const existingName = String(beforeBranch.flows?.[0]?.options?.name || "");
      if (
        flow.name === existingName
        && this.serializeFlowBranchSemantics(beforeBranches)
          === this.serializeFlowBranchSemantics(generatedBranches)
      ) {
        continue;
      }
      const before = this.describeExistingFlow(beforeBranch);
      const changedPaths: string[] = [];
      if (before.triggerType !== after.triggerType) {
        changedPaths.push(`flows.${flow.key}.trigger.type`);
      }
      if ((before.schedule || "") !== (after.schedule || "")) {
        changedPaths.push(`flows.${flow.key}.trigger.schedule`);
      }
      if (before.changeType.join(",") !== after.changeType.join(",")) {
        changedPaths.push(`flows.${flow.key}.trigger.options.changeType`);
      }
      changedPaths.push(`flows.${flow.key}.triggerBranches`);
      result.push({
        key: flow.key,
        action: "update",
        formKey: flow.formKey,
        name: flow.name,
        before,
        after,
        changedPaths,
        ...versionInfo,
      });
    }
    return result;
  }

  private describeExistingFlow(branch: ProcessBranch): AgentFlowChangeSummary {
    const trigger = branch.flows?.[0] as ProcessFlow | undefined;
    const options = (trigger?.options || {}) as Record<string, unknown>;
    const changeType = Array.isArray(options.changeType)
      ? options.changeType.map(item => String(item))
      : [];
    return {
      triggerType: this.resolveExistingTriggerType(trigger),
      ...(typeof options.triggerTime === "string" ? { schedule: options.triggerTime } : {}),
      changeType,
      nodeCount: this.countProcessNodes(branch.flows || []),
      branchCount: 1 + this.countProcessBranches(branch.flows || []),
    };
  }

  private resolveExistingTriggerType(
    trigger: ProcessFlow | undefined,
  ): AgentFlowChangeSummary["triggerType"] {
    const options = (trigger?.options || {}) as Record<string, unknown>;
    if (trigger?.type === ProcessNodeType.TRIGGER_TIME_TASK) return "schedule";
    if (trigger?.type === ProcessNodeType.TRIGGER_DATA_CHANGE) return "update";
    if (trigger?.type === ProcessNodeType.TRIGGER_OPERATION) {
      return options.allowViewContextOnce === true || options.triggerMode === "view_context_once"
        ? "manual"
        : "submit";
    }
    return "submit";
  }

  private countProcessNodes(flows: ProcessFlow[]): number {
    return flows.reduce((total, flow) => (
      total
      + (flow.type === ProcessNodeType.BRANCH_SETTING ? 0 : 1)
      + (flow.branches || []).reduce(
        (sum, branch) => sum + this.countProcessNodes(branch.flows),
        0,
      )
    ), 0);
  }

  private countProcessBranches(flows: ProcessFlow[]): number {
    return flows.reduce((total, flow) => (
      total
      + (flow.branches?.length || 0)
      + (flow.branches || []).reduce(
        (sum, branch) => sum + this.countProcessBranches(branch.flows),
        0,
      )
    ), 0);
  }

  
  private serializeFlowBranchSemantics(branches: ProcessBranch[]): string {
    const nodePaths = new Map<string, string>();
    const collect = (flows: ProcessFlow[], path: string) => {
      flows.forEach((flow, index) => {
        const nodePath = `${path}.${index}`;
        if (flow.uid) nodePaths.set(String(flow.uid), nodePath);
        (flow.branches || []).forEach((branch, branchIndex) => {
          collect(branch.flows || [], `${nodePath}.b${branchIndex}`);
        });
      });
    };
    branches.forEach((branch, index) => collect(branch.flows || [], `b${index}`));

    const serializeOptions = (options: ProcessFlow["options"]): unknown => {
      const clone = JSON.parse(JSON.stringify(options || {})) as Record<string, unknown>;
      if (Array.isArray(clone.conditions)) {
        clone.conditions = (clone.conditions as unknown[]).map(group => {
          if (!Array.isArray(group)) return group;
          return group.map(condition => {
            if (!condition || typeof condition !== "object") return condition;
            const item = { ...(condition as Record<string, unknown>) };
            if (item.type === FormConditionValueType.NODE) {
              item.uid = nodePaths.get(String(item.uid ?? "")) ?? null;
            }
            return item;
          });
        });
      }
      return clone;
    };
    const serializeFlow = (flow: ProcessFlow): unknown => ({
      type: flow.type,
      ...(flow.nocodeId === undefined ? {} : { nocodeId: flow.nocodeId }),
      options: serializeOptions(flow.options),
      ...(flow.branches?.length
        ? {
          branches: flow.branches.map(branch => ({
            type: branch.type,
            flows: (branch.flows || []).map(serializeFlow),
          })),
        }
        : {}),
    });
    return JSON.stringify(branches.map(branch => ({
      type: branch.type,
      flows: (branch.flows || []).map(serializeFlow),
    })));
  }

  private createUpdatePreview(input: {
    principalAccountId: string;
    appId: string;
    baseSign: string;
    patchHash: string;
  }): { previewToken: string; expiresAt: number } {
    const now = Date.now();
    for (const [token, record] of this.updatePreviews) {
      if (record.expiresAt <= now) {
        this.updatePreviews.delete(token);
      }
    }
    const previewToken = `upv_${unique(24)}`;
    const expiresAt = now + UPDATE_PREVIEW_TTL_MS;
    this.updatePreviews.set(previewToken, {
      token: previewToken,
      principalAccountId: input.principalAccountId,
      appId: input.appId,
      baseSign: input.baseSign,
      patchHash: input.patchHash,
      expiresAt,
    });
    return { previewToken, expiresAt };
  }

  private assertUpdatePreview(
    token: string | undefined,
    input: {
      principalAccountId: string;
      appId: string;
      baseSign: string;
      patchHash: string;
    },
  ) {
    const value = String(token || "");
    if (!value) {
      throw new AgentGatewayError(
        "UPDATE_PREVIEW_REQUIRED",
        "更新前必须先调用 dryRun=true 并把 diff 展示给用户。",
      );
    }
    const record = this.updatePreviews.get(value);
    if (!record) {
      throw new AgentGatewayError(
        "UPDATE_PREVIEW_REQUIRED",
        "previewToken 无效或已被使用，请重新预览。",
      );
    }
    if (record.expiresAt <= Date.now()) {
      this.updatePreviews.delete(value);
      throw new AgentGatewayError("UPDATE_PREVIEW_EXPIRED", "预览已过期，请重新预览。");
    }
    if (
      record.principalAccountId !== input.principalAccountId
      || record.appId !== input.appId
      || record.baseSign !== input.baseSign
      || record.patchHash !== input.patchHash
    ) {
      throw new AgentGatewayError(
        "UPDATE_PREVIEW_REQUIRED",
        "previewToken 与本次应用、版本或 patch 不匹配，请重新预览。",
      );
    }
  }

  private toUpdateResult(
    run: AgentRun,
    flags: { reused?: boolean; retried?: boolean },
    publicBaseUrl?: string,
  ): UpdateAppResult {
    const checkpoints = run.objectCheckpoints || {};
    const operation = checkpoints.operation === "update" ? "update" : "create";
    const affectedFlowKeys = this.readStringArray(checkpoints.affectedFlowKeys);
    const appFields = this.readStringArray(checkpoints.appFields);
    const formKeys = this.readStringArray(checkpoints.formKeys);
    const pageKeys = this.readStringArray(checkpoints.pageKeys);
    const fidelity = Array.isArray(checkpoints.fidelity)
      ? checkpoints.fidelity as AgentAppPlanFidelityNote[]
      : [];
    return {
      runId: run.id,
      appId: run.appId || "",
      status: run.status,
      editUrl: run.appId ? getEditUrl(run.appId, publicBaseUrl) : "",
      baseSign: String(checkpoints.baseSign || ""),
      resultSign: typeof checkpoints.resultSign === "string" ? checkpoints.resultSign : null,
      reused: flags.reused,
      retried: flags.retried,
      applied: {
        app: appFields,
        forms: formKeys,
        pages: pageKeys,
        settings: checkpoints.settingsChanged === true ? ["homePageKey"] : [],
        flows: affectedFlowKeys,
      },
      ...(fidelity.length ? { fidelity } : {}),
      next: this.getNextAction(run.status, operation),
    };
  }

  private readStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map(item => String(item)) : [];
  }

  private getNextAction(
    status: AgentRunStatus,
    operation: "create" | "update" = "create",
  ): string {
    if (status === AGENT_RUN_STATUS.COMPLETED) {
      return operation === "update"
        ? "更新已完成，可使用 editUrl 查看应用，并调用 get_app_summary 复核结果。"
        : "创建已完成，页面与表单已默认内部发布，可直接用 editUrl 进入应用并调用 get_app_summary 复核结果。";
    }
    if (status === AGENT_RUN_STATUS.FAILED) {
      return operation === "update"
        ? "更新失败，已回滚到更新前内容；请修复后使用 retryOfRunId 重试，或重新预览。"
        : "构建失败，请修复后使用 retryOfRunId 恢复，或使用新的 idempotencyKey 新建应用。";
    }
    if (status === AGENT_RUN_STATUS.CANCELLED) {
      return operation === "update"
        ? "运行已取消，如需继续请重新预览后再提交更新。"
        : "运行已取消，如需继续请使用新的 idempotencyKey 新建应用。";
    }
    return "调用 get_run_status 查询进度。";
  }

  private async assertManualTakeoverGuard(run: AgentRun) {
    const guardSign = String(run.objectCheckpoints?.manualGuardSign || "");
    if (!run.appId || !guardSign) return;
    const body = await this.projectService.getNocodeBody(run.appId).catch(() => null);
    if (body?.sign && body.sign !== guardSign) {
      throw new AgentGatewayError(
        "APPLY_SIGN_CONFLICT",
        "应用在构建失败后已被人工修改，不能继续恢复原运行。",
        { details: { runId: run.id, appId: run.appId } },
      );
    }
  }

  private async recordManualTakeoverGuard(runId: string, appId: string) {
    try {
      const body = await this.projectService.getNocodeBody(appId);
      if (!body?.sign) return;
      const run = await this.runService.getRun(runId);
      await this.runService.patchRun(runId, {
        objectCheckpoints: {
          ...(run?.objectCheckpoints || {}),
          manualGuardSign: body.sign,
        },
      });
    } catch (error) {
      this.logger.warn(`record manual takeover guard failed: ${runId}`, error);
    }
  }

  
  private async recordAppVersionSnapshot(
    appId: string,
    input: CreateNocodeAppVersionSnapshotInput,
    options: { strict?: boolean } = {},
  ): Promise<NocodeAppVersionMeta | null> {
    try {
      return await this.projectService.createNocodeAppVersionSnapshot(appId, input);
    } catch (error) {
      if (options.strict) throw error;
      this.logger.warn(`create app version snapshot failed: ${appId}`, error);
      return null;
    }
  }

  private assertPlanValid(result: ValidateAgentAppPlanResult) {
    if (result.valid) return;
    
    const issue = result.errors[0] || result.warnings[0];
    throw new AgentGatewayError(
      (issue ? getErrorCode(issue) : "PLAN_SCHEMA_INVALID") as AgentGatewayError["code"],
      issue?.message || "App Plan 校验失败。",
      {
        statusCode: 400,
        details: {
          path: issue?.path,
          hint: issue?.hint,
          errors: result.errors,
          warnings: result.warnings,
        },
      },
    );
  }

  private async checkResume(run: AgentRun, attempt: number) {
    const cp = run.objectCheckpoints || {};
    const pause = () => new AgentGatewayError("RUN_STATE_INVALID", "应用版本、执行步骤或人工接管状态待核对。");
    if (!run.appId || run.attempt !== attempt || cp.manualTakeover) throw pause();
    const active = run.steps.find(s => s.status === "running")?.step;
    const safe = new Set<string>([AGENT_RUN_STEP.VALIDATING, AGENT_RUN_STEP.NORMALIZING]);
    const meta = await this.projectService.getNocodeMeta(run.appId);
    if (run.status === AGENT_RUN_STATUS.VERIFYING && meta?.buildState === "ready" && meta.buildRunId === run.id) {
      const body = await this.projectService.getNocodeBody(run.appId);
      const sign = cp.operation === "update" ? cp.resultSign : cp.resumeSign;
      if (!sign || body?.sign !== sign || (cp.operation === "update" && !cp.verified)) throw pause();
      if (active === AGENT_RUN_STEP.VERIFYING) await this.runService.completeStep(run.id, active);
      else if (!this.isStepDone(run, AGENT_RUN_STEP.VERIFYING)) throw pause();
      return this.runService.updateStatus(run.id, AGENT_RUN_STATUS.COMPLETED);
    }
    if (cp.operation === "update") {
      if (!meta || !cp.updatePatch || !cp.baseSign || (active && !safe.has(active))
        || run.steps.some(s => s.status === "completed" && !safe.has(s.step))) throw pause();
      const body = await this.projectService.getNocodeBody(run.appId);
      if (body?.sign !== cp.baseSign) throw pause();
      return;
    }
    const marker = active === AGENT_RUN_STEP.APPLYING_FORMS ? "formsApplied"
      : active === AGENT_RUN_STEP.APPLYING_PAGES ? "pagesApplied"
        : active === AGENT_RUN_STEP.APPLYING_FLOWS ? "flowsApplied" : undefined;
    if (active && !safe.has(active) && active !== AGENT_RUN_STEP.CREATING_APP
      && active !== AGENT_RUN_STEP.VERIFYING && !marker) throw pause();
    if (!meta) {
      if (cp.appCreated || marker || this.isStepDone(run, AGENT_RUN_STEP.CREATING_APP)) throw pause();
      return;
    }
    if (meta.buildRunId !== run.id || meta.buildState !== "building") throw pause();
    const body = await this.projectService.getNocodeBody(run.appId);
    if (!body?.sign || (cp.manualGuardSign && cp.manualGuardSign !== body.sign)) throw pause();
    // The intent and the committed body share a unique version. A different
    // version may belong to a person; never overwrite it during recovery.
    if (marker && active && cp.writingStep === active && cp.writingSign === body.sign) {
      if (marker === "pagesApplied" && cp.writingPages && !cp.pagesApplied) throw pause();
      await this.runService.patchRun(run.id, {
        objectCheckpoints: { ...cp, [marker]: true, resumeSign: body.sign },
      });
      await this.runService.completeStep(run.id, active);
      return;
    }
    if (cp.resumeSign && cp.resumeSign !== body.sign) throw pause();
    if (marker && cp[marker]) throw pause();
    if (active === AGENT_RUN_STEP.CREATING_APP) {
      // Creation committed before its step marker: adopt only this run's preallocated object.
      await this.runService.patchRun(run.id, { objectCheckpoints: { ...cp, appCreated: true, resumeSign: body.sign } });
      await this.runService.completeStep(run.id, active, { outputSummary: "app created" });
    } else if (!cp.appCreated || !cp.resumeSign) throw pause();
  }

  async executeRun(runId: string, recoveryAttempt?: number): Promise<AgentRun> {
    return this.runLock.acquire(`agent-run-execute:${runId}`, async () => {
      const run = await this.runService.getRun(runId);
      if (!run) {
        throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
      }
      if (run.status === AGENT_RUN_STATUS.COMPLETED || run.status === AGENT_RUN_STATUS.CANCELLED) {
        return run;
      }
      if (run.status === AGENT_RUN_STATUS.FAILED) {
        throw new AgentGatewayError(
          "RUN_STATE_INVALID",
          "运行已失败，需通过 create_app 传入 retryOfRunId 显式恢复。",
          { details: { runId: run.id, failedStep: run.currentStep } },
        );
      }

      if (recoveryAttempt !== undefined) {
        const finished = await this.checkResume(run, recoveryAttempt);
        if (finished) return finished;
      }
      const operation = run.objectCheckpoints?.operation === "update" ? "update" : "create";
      const steps = operation === "update" ? UPDATE_STEPS : BUILD_STEPS;
      let content: AgentAppPlanContent | undefined;
      let execution: UpdateExecution | undefined;
      let snapshot: UpdateSnapshot | undefined;
      try {
        let normalized: NormalizedAgentAppPlan;
        if (operation === "update") {
          execution = await this.prepareUpdateExecution(run);
          snapshot = await this.snapshotUpdate(run);
          normalized = execution.normalizedPlan;
        } else {
          normalized = await this.prepareNormalizedPlan(run);
          content = buildAgentAppPlanContent(normalized, {
            crossAppTargets: await this.resolveCrossAppTargets(
              run.principalAccountId,
              normalized.forms,
            ),
          });
        }
        if (run.appId) {
          await this.markBuildState(run.appId, "building");
        }

        for (const step of steps) {
          const fresh = await this.runService.getRun(run.id);
          if (fresh && this.isStepDone(fresh, step)) continue;
          await this.runService.startStep(run.id, step);
          const outputSummary = await this.runStep(run.id, step, normalized, {
            operation,
            content,
            execution,
          });
          if (operation === "create" && run.appId && step !== AGENT_RUN_STEP.VERIFYING
            && step !== AGENT_RUN_STEP.VALIDATING && step !== AGENT_RUN_STEP.NORMALIZING) {
            const body = await this.projectService.getNocodeBody(run.appId).catch(() => null);
            if (body?.sign) run.objectCheckpoints = { ...run.objectCheckpoints, resumeSign: body.sign };
          }
          await this.runService.completeStep(run.id, step, { outputSummary });
        }

        await this.runService.updateStatus(run.id, AGENT_RUN_STATUS.COMPLETED);
        if (run.appId) {
          await this.recordAppVersionSnapshot(run.appId, {
            source: operation === "update" ? "update_app" : "create_app",
            summary: operation === "update" ? "更新后版本" : "创建应用",
            runId: run.id,
          });
        }
        return (await this.runService.getRun(run.id)) || run;
      } catch (error) {
        const current = await this.runService.getRun(run.id);
        if (current?.status === AGENT_RUN_STATUS.COMPLETED || current?.status === AGENT_RUN_STATUS.CANCELLED) return current;
        const step = (await this.getCurrentStep(run.id)) || AGENT_RUN_STEP.VALIDATING;
        let finalError = error;
        if (operation === "update" && snapshot) {
          finalError = await this.rollbackUpdate(run, snapshot, execution, error);
        } else if (run.appId) {
          await this.markBuildState(run.appId, "failed");
          await this.recordManualTakeoverGuard(run.id, run.appId);
        }
        await this.runService.failRun(run.id, toRunError(finalError, step));
        throw finalError;
      }
    });
  }

  private async prepareUpdateExecution(run: AgentRun): Promise<UpdateExecution> {
    const appId = run.appId as string;
    if (!appId) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "更新运行缺少应用 ID。");
    }
    const checkpoints = run.objectCheckpoints || {};
    const patch = this.parseUpdatePatch(checkpoints.updatePatch);
    const baseSign = String(checkpoints.baseSign || "");
    const storage = await this.loadUpdateStorage(appId);
    if (String(storage.body.sign || "") !== baseSign) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", "应用已被修改，请重新获取摘要并预览。", {
        details: { appId, expected: baseSign, actual: storage.body.sign || null },
      });
    }
    await this.recordAppVersionSnapshot(appId, {
      source: "update_app",
      summary: "更新前版本",
      runId: run.id,
    });
    const requestHash = String(checkpoints.patchHash || "")
      || computeAgentUpdateRequestHash({
        appId,
        baseSign,
        patch,
        failOnWarning: checkpoints.failOnWarning !== false,
      });
    return await this.buildUpdateExecution({
      storage,
      patch,
      baseSign,
      requestHash,
      accountId: run.principalAccountId,
      failOnWarning: checkpoints.failOnWarning !== false,
    });
  }

  private async getCurrentStep(runId: string): Promise<AgentRunStepId | undefined> {
    const run = await this.runService.getRun(runId);
    const candidate = (run?.currentStep || run?.status) as AgentRunStepId | undefined;
    return candidate
      && (BUILD_STEPS.includes(candidate) || UPDATE_STEPS.includes(candidate))
      ? candidate
      : undefined;
  }

  private isStepDone(run: AgentRun, step: AgentRunStepId): boolean {
    const record = run.steps.find(item => item.step === step);
    return record?.status === "completed" || record?.status === "skipped";
  }

  private collectSourceRefs(
    fields: Array<{ source?: AgentAppPlanFieldSource; children?: any[] }>,
    result: Array<{ appId: string; tableUID: string }> = [],
  ) {
    for (const field of fields) {
      if (field.source?.type === "other-data-source") {
        result.push({ appId: field.source.appId, tableUID: field.source.tableUID });
      }
      if (field.children?.length) {
        this.collectSourceRefs(field.children, result);
      }
    }
    return result;
  }

  
  private async resolveCrossAppTargets(
    accountId: string,
    forms: Array<{ fields: Array<{ source?: AgentAppPlanFieldSource; children?: any[] }> }>,
  ): Promise<AgentAppPlanCrossAppTargetMap> {
    const targets: AgentAppPlanCrossAppTargetMap = new Map();
    const refs = this.collectSourceRefs(forms.flatMap(form => form.fields));
    if (!refs.length) return targets;
    const account = await this.organizeCache.getUserById(accountId).catch(() => null);
    for (const ref of refs) {
      const key = getAgentAppPlanCrossAppTargetKey(ref.appId, ref.tableUID);
      if (targets.has(key)) continue;
      const targetBody = await this.projectService.getNocodeBody(ref.appId).catch(() => null);
      const targetTable = targetBody?.formData?.tables?.find(table => (
        String(table.uid) === ref.tableUID && !table.meta?.extra?.primaryTable
      ));
      if (!targetBody?.formData || !targetTable) {
        throw new AgentGatewayError(
          "PLAN_REF_MISSING",
          `跨应用数据源不存在：${ref.appId}/${ref.tableUID}`,
          {
            details: {
              appId: ref.appId,
              tableUID: ref.tableUID,
              hint: "appId 与 tableUID 可先用 search_apps 与 get_app_memory 获取；source 只能指向目标应用的根表单。",
            },
          },
        );
      }
      if (!await this.projectService.canReadNocodeByAccount(ref.appId, account || undefined)) {
        throw new AgentGatewayError(
          "RESOURCE_NOT_ACCESSIBLE",
          `无权读取跨应用数据源：${ref.appId}`,
          { details: { appId: ref.appId, tableUID: ref.tableUID } },
        );
      }
      targets.set(key, {
        appId: ref.appId,
        tableUID: ref.tableUID,
        connectionUID: String(targetBody.formData.uid),
      });
    }
    return targets;
  }

  private async prepareNormalizedPlan(run: AgentRun): Promise<NormalizedAgentAppPlan> {
    if (run.normalizedPlan) {
      const normalized = run.normalizedPlan as unknown as NormalizedAgentAppPlan;
      if (run.appId) {
        await this.persistBindings(run.id, run.appId, normalized);
      }
      return normalized;
    }
    const orgSummary = await loadAgentAppPlanOrgContext(this.organizeCache);
    
    const validation = validateAgentAppPlan(run.originalPlan, {
      strict: run.objectCheckpoints?.failOnWarning !== false,
      orgSummary,
    });
    this.assertPlanValid(validation);
    const admin = await this.organizeCache.getAdmin();
    let normalized: NormalizedAgentAppPlan;
    try {
      normalized = normalizeAgentAppPlan(validation.plan as NonNullable<typeof validation.plan>, {
        planHash: run.planHash || (validation.planHash as string),
        idFactory: createSeededAgentAppPlanIdFactory(run.planHash || (validation.planHash as string)),
        orgSummary,
        adminUserId: admin?.id,
      });
    } catch (error) {
      
      throw new AgentGatewayError(
        "PLAN_FLOW_UNSUPPORTED",
        error instanceof Error ? error.message : String(error),
        { details: { stage: "normalize" } },
      );
    }
    const content = buildAgentAppPlanContent(normalized, {
      crossAppTargets: await this.resolveCrossAppTargets(
        run.principalAccountId,
        normalized.forms,
      ),
    });
    await this.runService.patchRun(run.id, {
      normalizedPlan: normalized as unknown as Record<string, unknown>,
      expectedDesignSigns: content.signs as unknown as Record<string, unknown>,
    });
    await this.persistBindings(run.id, run.appId as string, normalized);
    return normalized;
  }

  private async persistBindings(
    runId: string,
    appId: string,
    normalized: NormalizedAgentAppPlan,
  ) {
    const repository = this.entityManager.getRepository(AgentAppBinding);
    const rows: Array<{
      objectType: AgentAppBinding["objectType"];
      objectKey: string;
      objectId: string;
      parentKey?: string;
    }> = [];

    for (const form of normalized.forms) {
      rows.push({ objectType: "form", objectKey: form.key, objectId: form.tableUID });
      const visitFields = (
        fields: typeof form.fields,
        parentKey?: string,
      ) => {
        for (const field of fields) {
          const objectKey = `${form.key}.${field.key}`;
          rows.push({
            objectType: "field",
            objectKey,
            objectId: field.fieldId,
            ...(parentKey ? { parentKey } : {}),
          });
          if (field.children?.length) {
            visitFields(field.children, objectKey);
          }
        }
      };
      visitFields(form.fields);
      for (const view of form.views) {
        rows.push({
          objectType: "view",
          objectKey: `${form.key}.${view.key}`,
          objectId: view.viewUID,
          parentKey: form.key,
        });
      }
    }
    for (const page of normalized.pages) {
      rows.push({ objectType: "page", objectKey: page.key, objectId: page.pageId });
    }
    for (const flow of normalized.flows) {
      rows.push({
        objectType: "flow",
        objectKey: flow.key,
        objectId: flow.flowId,
        parentKey: flow.formKey,
      });
    }

    for (const row of rows) {
      const existing = await repository.findOne({
        appId,
        objectType: row.objectType,
        objectKey: row.objectKey,
      });
      if (existing) continue;
      const binding = new AgentAppBinding();
      binding.runId = runId;
      binding.appId = appId;
      binding.objectType = row.objectType;
      binding.objectKey = row.objectKey;
      binding.objectId = row.objectId;
      binding.parentKey = row.parentKey;
      repository.persist(binding);
    }
    await repository.flush();
  }

  private async runStep(
    runId: string,
    step: AgentRunStepId,
    normalized: NormalizedAgentAppPlan,
    input: {
      operation: "create" | "update";
      content?: AgentAppPlanContent;
      execution?: UpdateExecution;
    },
  ): Promise<string | undefined> {
    switch (step) {
    case AGENT_RUN_STEP.VALIDATING:
      return input.operation === "update" ? "update patch validated" : "plan validated";
    case AGENT_RUN_STEP.NORMALIZING:
      return input.operation === "update"
        ? `${input.execution?.patchFlows.length || 0} flows normalized`
        : `${normalized.forms.length} forms normalized`;
    case AGENT_RUN_STEP.CREATING_APP:
      await this.createAppNocode(runId, normalized);
      return "app created";
    case AGENT_RUN_STEP.APPLYING_FORMS:
      if (input.operation === "update") {
        const execution = this.requireExecution(input);
        await this.applyUpdateForms(runId, execution);
        return `${(execution.patch.forms || []).length} forms updated`;
      }
      await this.applyForms(runId, this.requireContent(input));
      return `${this.requireContent(input).signs.tableCount} tables applied`;
    case AGENT_RUN_STEP.APPLYING_PAGES:
      if (input.operation === "update") {
        const execution = this.requireExecution(input);
        await this.applyUpdatePages(runId, execution);
        return `${(execution.patch.pages || []).length} pages updated`;
      }
      await this.applyPages(runId, this.requireContent(input));
      return `${this.requireContent(input).signs.pageCount} pages applied`;
    case AGENT_RUN_STEP.APPLYING_FLOWS:
      if (input.operation === "update") {
        const execution = this.requireExecution(input);
        await this.applyUpdateFlows(runId, execution);
        return `${execution.changedFlowKeys.length} flows updated`;
      }
      await this.applyFlows(runId, this.requireContent(input));
      return `${this.requireContent(input).signs.flowCount} flows applied`;
    case AGENT_RUN_STEP.VERIFYING:
      if (input.operation === "update") {
        await this.verifyUpdate(runId, this.requireExecution(input));
        return "app updated";
      }
      await this.verifyApp(runId, this.requireContent(input));
      return "app verified";
    default:
      throw new AgentGatewayError("RUN_STATE_INVALID", `未知构建步骤：${step}`);
    }
  }

  private requireContent(input: {
    content?: AgentAppPlanContent;
  }): AgentAppPlanContent {
    if (!input.content) {
      throw new AgentGatewayError("RUN_STATE_INVALID", "运行缺少全量构建内容。");
    }
    return input.content;
  }

  private requireExecution(input: {
    execution?: UpdateExecution;
  }): UpdateExecution {
    if (!input.execution) {
      throw new AgentGatewayError("RUN_STATE_INVALID", "运行缺少更新执行内容。");
    }
    return input.execution;
  }

  private async getRunOrThrow(runId: string): Promise<AgentRun> {
    const run = await this.runService.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    return run;
  }

  private async createAppNocode(runId: string, normalized: NormalizedAgentAppPlan) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    if (!appId) {
      throw new AgentGatewayError("APPLY_BUILD_STATE_CONFLICT", "运行缺少预分配的应用 ID。");
    }
    await this.designLock.withLock(appId, async () => {
      const meta = await this.projectService.getNocodeMeta(appId);
      if (!meta) {
        await this.projectService.createNocode({
          id: appId,
          name: normalized.app.name,
          description: normalized.app.description || "",
          groupId: normalized.app.groupId || "",
          parent: "",
          buildState: "building",
          buildRunId: runId,
        });
        return;
      }
      meta.name = normalized.app.name;
      meta.description = normalized.app.description || "";
      meta.groupId = normalized.app.groupId || "";
      meta.buildState = "building";
      meta.buildRunId = runId;
      await this.projectService.setNocodeMeta(meta);
    });
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        appCreated: true,
      },
    });
  }

  private mergeCrossAppForms(
    existing: CrossAppFormSetting[],
    addition: Array<{ nocodeId: string; tableUID: string }>,
  ): CrossAppFormSetting[] {
    const merged = [...existing];
    for (const item of addition) {
      if (merged.some(form => form.nocodeId === item.nocodeId && form.tableUID === item.tableUID)) {
        continue;
      }
      merged.push({ nocodeId: item.nocodeId, tableUID: item.tableUID as CrossAppFormSetting["tableUID"] });
    }
    return merged;
  }

  private async saveBuildStep(run: AgentRun, body: NocodeBody, pages: number) {
    const cp = run.objectCheckpoints || {};
    if (cp.resumeSign && cp.resumeSign !== body.sign) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", "应用版本已变化，构建步骤待核对。");
    }
    const writingSign = `${unique(32)}_${Date.now()}`;
    await this.runService.patchRun(run.id, {
      objectCheckpoints: { ...cp, writingStep: run.currentStep, writingSign, writingPages: pages },
    });
    await this.projectService.saveNocodeBodyById(run.appId as string, body, writingSign);
  }

  private async applyForms(runId: string, content: AgentAppPlanContent) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    await this.designLock.withLock(appId, async () => {
      const body = await this.projectService.getNocodeBody(appId);
      body.formData = content.formData;
      body.views = content.views;
      if (content.permissions) {
        body.permissions = {
          ...(body.permissions || {}),
          ...content.permissions,
        };
      }
      if (content.crossAppForms?.length) {
        body.settings = {
          ...(body.settings || {}),
          crossApp: {
            ...(body.settings?.crossApp || {}),
            forms: this.mergeCrossAppForms(body.settings?.crossApp?.forms || [], content.crossAppForms),
          },
        };
      }
      await this.saveBuildStep(run, body, content.pages.length);
    });
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        formsApplied: true,
        tableCount: content.signs.tableCount,
      },
    });
  }

  private async applyPages(runId: string, content: AgentAppPlanContent) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    await this.designLock.withLock(appId, async () => {
      const body = await this.projectService.getNocodeBody(appId);
      body.structure = content.structure;
      const settings: NocodeBody["settings"] = {
        ...(body.settings || {}),
        ...(content.homePage ? { homePage: content.homePage } : {}),
        ...(content.agentPlan ? { agentPlan: content.agentPlan } : {}),
      };
      body.settings = settings;
      await this.saveBuildStep(run, body, content.pages.length);
      for (const page of content.pages) {
        await this.projectService.saveProjectBody(appId, page.pageId, page.body);
      }
    });
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        pagesApplied: true,
        pageCount: content.signs.pageCount,
      },
    });
  }

  private async applyFlows(runId: string, content: AgentAppPlanContent) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    await this.designLock.withLock(appId, async () => {
      const body = await this.projectService.getNocodeBody(appId);
      if (!body.formData) {
        throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用表单数据缺失，无法写入流程。");
      }
      const formOptions = { ...(body.formData.formOptions || {}) };
      for (const tableUID of content.signs.flowTableUIDs) {
        const formOption = formOptions[tableUID];
        const process = content.formData.formOptions[tableUID]?.process;
        if (!formOption || !process) {
          throw new AgentGatewayError(
            "APPLY_SIGN_CONFLICT",
            `流程所属表单不存在：${tableUID}`,
            { details: { appId, tableUID } },
          );
        }
        formOptions[tableUID] = { ...formOption, process };
      }
      body.formData = { ...body.formData, formOptions };
      await this.saveBuildStep(run, body, content.pages.length);
    });
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        flowsApplied: true,
        flowCount: content.signs.flowCount,
        flowNodeCount: content.signs.flowNodeCount,
        flowBranchCount: content.signs.flowBranchCount,
      },
    });
  }

  private async snapshotUpdate(run: AgentRun): Promise<UpdateSnapshot> {
    const appId = run.appId as string;
    if (!appId) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "更新运行缺少应用 ID。");
    }
    const body = await this.projectService.getNocodeBody(appId).catch(() => null);
    if (!body) {
      throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用内容不存在，无法开始更新。", {
        details: { appId, runId: run.id },
      });
    }
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用元信息不存在，无法开始更新。", {
        details: { appId, runId: run.id },
      });
    }
    const pageIds = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page")
      .map(node => String(node.id));
    const pageBodies: Record<string, ProjectBody | null> = {};
    for (const pageId of pageIds) {
      const pageBody = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
      pageBodies[pageId] = pageBody
        ? JSON.parse(JSON.stringify(pageBody)) as ProjectBody
        : null;
    }
    return {
      body: JSON.parse(JSON.stringify(body)) as NocodeBody,
      meta: {
        name: meta.name,
        description: meta.description,
        groupId: meta.groupId,
        buildRunId: meta.buildRunId,
      },
      buildState: meta.buildState || "ready",
      pageBodies,
      pageIds,
    };
  }

  private async applyUpdateForms(runId: string, execution: UpdateExecution) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    const patchForms = execution.patch.forms || [];
    const iconChanged = execution.appFields.includes("icon");
    if (patchForms.length || iconChanged) {
      await this.designLock.withLock(appId, async () => {
        const body = await this.projectService.getNocodeBody(appId);
        this.assertUpdateBodySign(body, execution, appId);
        const formData = body.formData;
        if (!formData) {
          throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用表单数据缺失，无法写入更新。");
        }
        const tables = [...(formData.tables || [])];
        const optionTables = [...(formData.options?.tables || [])];
        const metas = { ...(formData.metas || {}) };
        const formOptions = { ...(formData.formOptions || {}) };
        const views = { ...(body.views || {}) };
        const structure = [...(body.structure || [])];
        const newWidgetsByTable = new Map<string, WidgetSoul[]>();
        const flowIdByKey = new Map<string, string>();
        for (const row of execution.storage.bindingRows) {
          if (row.objectType === "flow") flowIdByKey.set(row.objectKey, row.objectId);
        }
        const patchFlowByKey = new Map(execution.patchFlows.map(flow => [flow.key, flow]));
        const resolveViewActionFlow = (tableUID: string) => (flowKey: string) => {
          
          
          const existingFlowId = flowIdByKey.get(flowKey);
          if (existingFlowId) {
            const existingBinding = resolveAgentAppPlanTriggerBinding(
              findAgentAppPlanProcessTrigger(formOptions[tableUID]?.process, existingFlowId),
            );
            if (existingBinding) return existingBinding;
          }
          const patchFlow = patchFlowByKey.get(flowKey);
          if (patchFlow?.formUID === tableUID) {
            return resolveAgentAppPlanTriggerBinding(patchFlow.triggerBranches[0]?.trigger);
          }
          return undefined;
        };

        for (const patchForm of patchForms) {
          const normalizedForm = execution.normalizedFormsByKey.get(patchForm.key);
          const mergedForm = execution.mergedIndex.forms.find(form => form.key === patchForm.key);
          const existingForm = execution.storage.index.forms.find(form => form.key === patchForm.key);
          if (!normalizedForm || !mergedForm) continue;

          if (!existingForm) {
            const built = buildAgentAppPlanFormContent({
              form: normalizedForm,
              connectionUID: execution.storage.index.connectionUID,
              formsByKey: execution.normalizedFormsByKey,
              crossAppTargets: execution.crossAppTargets,
              nextId: execution.nextId,
            });
            tables.push(built.table, ...built.subTables.map(sub => sub.table));
            optionTables.push(built.optionTable, ...built.subTables.map(sub => sub.optionTable));
            formOptions[built.form.tableUID] = built.formOption;
            const uuidFieldUID = built.table.fields
              .find(field => field.meta?.name === SystemField.UUID)?.uid;
            const sortFields = buildAgentAppPlanTableSortFields(built.form);
            metas[built.form.tableUID] = {
              ...(metas[built.form.tableUID] || {}),
              hiddenColumns: (uuidFieldUID ? [uuidFieldUID] : []) as FormTableViewMeta["hiddenColumns"],
              ...(sortFields.length ? { sort: sortFields } : {}),
            };
            for (const subTable of built.subTables) {
              metas[subTable.table.uid] = {
                ...(metas[subTable.table.uid] || {}),
                hiddenColumns: (subTable.uuidFieldUID
                  ? [subTable.uuidFieldUID]
                  : []) as FormTableViewMeta["hiddenColumns"],
              };
            }
            const resolveFlow = resolveViewActionFlow(built.form.tableUID);
            views[built.form.tableUID] = built.form.views.map(view => buildAgentAppPlanViewSetting({
              view,
              businessFields: built.form.fields
                .filter(field => isAgentAppPlanDataWidgetType(field.widgetType))
                .map(field => ({
                  key: field.key,
                  fieldId: field.fieldId,
                })),
              actions: buildAgentAppPlanViewActionSettings({
                actions: view.actions,
                tableUID: built.form.tableUID,
                resolveFlow,
              }),
            }));
            structure.push({
              id: built.form.tableUID,
              name: mergedForm.name,
              type: NocodeStructureType.FORM,
            });
            continue;
          }

          const table = tables.find(item => String(item.uid) === mergedForm.tableUID);
          if (!table) {
            throw new AgentGatewayError(
              "APPLY_SIGN_CONFLICT",
              `表单 ${patchForm.key} 的数据表不存在。`,
              { details: { appId, tableUID: mergedForm.tableUID } },
            );
          }
          const optionTable = optionTables.find(
            item => String(item.uid) === String(table.meta?.uid),
          );
          if (!optionTable) {
            throw new AgentGatewayError(
              "APPLY_SIGN_CONFLICT",
              `表单 ${patchForm.key} 的选项表不存在。`,
              { details: { appId, tableUID: mergedForm.tableUID } },
            );
          }
          const formOption = formOptions[mergedForm.tableUID];
          if (!formOption) {
            throw new AgentGatewayError(
              "APPLY_SIGN_CONFLICT",
              `表单 ${patchForm.key} 的表单配置不存在。`,
              { details: { appId, tableUID: mergedForm.tableUID } },
            );
          }

          table.alias = mergedForm.name;
          table.meta = { ...(table.meta || {}), name: mergedForm.name };
          optionTable.tableName = mergedForm.name;
          const structureNode = this.findStructureNode(structure, mergedForm.tableUID);
          if (structureNode) structureNode.name = mergedForm.name;

          for (const fieldPatch of patchForm.fields || []) {
            const mergedEntry = this.findStorageFieldEntry(mergedForm.fields, fieldPatch.key);
            const mergedField = mergedEntry?.field;
            const existingField = this.findStorageFieldEntry(existingForm.fields, fieldPatch.key)?.field;
            if (!mergedField) continue;
            const built = buildAgentAppPlanFieldContent({
              field: toNormalizedAgentAppPlanField(mergedField),
              form: normalizedForm,
              connectionUID: execution.storage.index.connectionUID,
              formsByKey: execution.normalizedFormsByKey,
              crossAppTargets: execution.crossAppTargets,
              nextId: execution.nextId,
            });
            if (existingField) {
              this.mergeExistingFieldContent({
                tables,
                optionTables,
                formOption,
                table,
                optionTable,
                parent: mergedEntry?.parent,
                field: mergedField,
                built,
              });
              continue;
            }
            if (built.dataField) {
              table.fields.push(built.tableField);
              optionTable.columns.push(built.column);
            }
            if (!formOption.widget.widgets) formOption.widget.widgets = [];
            formOption.widget.widgets.push(built.widget);
            const widgets = newWidgetsByTable.get(mergedForm.tableUID) || [];
            widgets.push(built.widget);
            newWidgetsByTable.set(mergedForm.tableUID, widgets);
          }

          const tableViews = [...(views[mergedForm.tableUID] || [])];
          const resolveFlow = resolveViewActionFlow(mergedForm.tableUID);
          for (const viewPatch of patchForm.views || []) {
            const mergedView = mergedForm.views.find(view => view.key === viewPatch.key);
            if (!mergedView) continue;
            const built = buildAgentAppPlanViewSetting({
              view: {
                key: mergedView.key,
                name: mergedView.name,
                type: mergedView.type,
                viewUID: mergedView.viewUID,
                ...(mergedView.columns?.length ? { columns: [...mergedView.columns] } : {}),
                ...(mergedView.hiddenColumns?.length
                  ? { hiddenColumns: [...mergedView.hiddenColumns] }
                  : {}),
                ...(mergedView.columnOrder?.length ? { columnOrder: [...mergedView.columnOrder] } : {}),
                ...(mergedView.filters
                  ? {
                    filters: {
                      logic: mergedView.filters.logic,
                      conditions: mergedView.filters.conditions.map(condition => ({ ...condition })),
                    },
                  }
                  : {}),
              },
              businessFields: mergedForm.fields
                .filter(field => isAgentAppPlanDataWidgetType(field.widgetType))
                .map(field => ({
                  key: field.key,
                  fieldId: field.fieldId,
                })),
              actions: buildAgentAppPlanViewActionSettings({
                actions: mergedView.actions,
                tableUID: mergedForm.tableUID,
                resolveFlow,
              }),
            });
            const existingView = tableViews.find(view => String(view.uid) === mergedView.viewUID);
            if (existingView) {
              existingView.name = built.name;
              existingView.type = built.type;
              if (built.hiddenColumns?.length) {
                existingView.hiddenColumns = built.hiddenColumns;
              } else {
                delete existingView.hiddenColumns;
              }
              if (built.columnOrders) {
                existingView.columnOrders = built.columnOrders;
              } else {
                delete existingView.columnOrders;
              }
              if (built.viewFilterRules) {
                existingView.viewFilterRules = built.viewFilterRules;
              } else {
                delete existingView.viewFilterRules;
              }
              if (hasOwn(viewPatch, "actions")) {
                const preserved = (existingView.actions || []).filter(
                  action => action.behavior?.type !== ViewActionBehaviorType.TRIGGER_PROCESS,
                );
                const mergedActions = [...preserved, ...(built.actions || [])];
                if (mergedActions.length) {
                  existingView.actions = mergedActions;
                } else {
                  delete existingView.actions;
                }
              }
              continue;
            }
            tableViews.push(built);
          }
          views[mergedForm.tableUID] = tableViews;

          if (hasOwn(patchForm, "defaultSort")) {
            const nextMeta = { ...(metas[mergedForm.tableUID] || {}) };
            const sortFields = buildAgentAppPlanTableSortFields(normalizedForm);
            if (sortFields.length) {
              nextMeta.sort = sortFields;
            } else {
              delete nextMeta.sort;
            }
            metas[mergedForm.tableUID] = nextMeta;
          }
        }

        for (const [tableUID, widgets] of newWidgetsByTable) {
          const allWidgets = formOptions[tableUID]?.widget?.widgets || [];
          for (const widget of widgets) {
            const index = allWidgets.indexOf(widget);
            if (index < 0 || index === 0) continue;
            widget.options = {
              ...(widget.options || {}),
              "grid-top": (allWidgets.length - index) * 10,
            };
          }
        }

        const crossAppForms = collectAgentAppPlanCrossAppForms(
          patchForms
            .map(patchForm => execution.normalizedFormsByKey.get(patchForm.key))
            .filter((form): form is NormalizedAgentAppPlanForm => !!form),
        );
        if (crossAppForms?.length) {
          body.settings = {
            ...(body.settings || {}),
            crossApp: {
              ...(body.settings?.crossApp || {}),
              forms: this.mergeCrossAppForms(body.settings?.crossApp?.forms || [], crossAppForms),
            },
          };
        }

        if (iconChanged) {
          body.snapshot = {
            color: body.snapshot?.color || DEFAULT_APP_ICON_COLOR,
            icon: String(execution.mergedIndex.app.icon || ""),
          };
        }
        formData.tables = tables;
        formData.options = { ...(formData.options || { tables: [] }), tables: optionTables };
        formData.metas = metas;
        formData.formOptions = formOptions;
        body.formData = formData;
        body.views = views;
        body.structure = structure;
        execution.currentSign = String(
          await this.projectService.saveNocodeBodyById(appId, body),
        );
      });
    }
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        bodyPatched: true,
        formsApplied: true,
        formCount: patchForms.length,
      },
    });
  }

  private async applyUpdatePages(runId: string, execution: UpdateExecution) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    const patchPages = execution.patch.pages || [];
    if (patchPages.length || execution.settingsChanged) {
      await this.designLock.withLock(appId, async () => {
        const body = await this.projectService.getNocodeBody(appId);
        this.assertUpdateBodySign(body, execution, appId);
        const structure = [...(body.structure || [])];
        const formsByTableUID = new Map(
          execution.normalizedForms.map(form => [form.tableUID, form] as const),
        );
        for (const patchPage of patchPages) {
          const normalizedPage = execution.normalizedPagesByKey.get(patchPage.key);
          if (!normalizedPage) continue;
          const existingPage = execution.storage.index.pages.find(page => page.key === patchPage.key);
          if (existingPage) {
            const node = this.findStructureNode(structure, existingPage.pageId);
            if (!node) {
              throw new AgentGatewayError(
                "APPLY_SIGN_CONFLICT",
                `页面 ${patchPage.key} 的目录节点不存在。`,
                { details: { appId, pageId: existingPage.pageId } },
              );
            }
            if (hasOwn(patchPage, "name")) node.name = normalizedPage.name;
            if (
              hasOwn(patchPage, "group")
              && (this.findStructureParentGroupName(structure, existingPage.pageId) || "")
                !== (normalizedPage.group || "")
            ) {
              const detached = this.detachStructureNode(structure, existingPage.pageId);
              if (detached) this.attachStructureNode(structure, detached, normalizedPage.group);
            }
            const rebuild = hasOwn(patchPage, "typography")
              || hasOwn(patchPage, "template")
              || hasOwn(patchPage, "theme")
              || hasOwn(patchPage, "blocks");
            if (rebuild) {
              await this.projectService.saveProjectBody(
                appId,
                normalizedPage.pageId,
                await this.buildUpdatePageBody({
                  appId,
                  page: normalizedPage,
                  execution,
                  formsByTableUID,
                }),
              );
            } else if (hasOwn(patchPage, "name")) {
              const pageBody = await this.projectService
                .getProjectBody(appId, normalizedPage.pageId)
                .catch(() => null);
              if (pageBody?.boards?.length) {
                pageBody.boards[0].name = normalizedPage.name;
                await this.projectService.saveProjectBody(appId, normalizedPage.pageId, pageBody);
              }
            }
            continue;
          }
          await this.projectService.saveProjectBody(
            appId,
            normalizedPage.pageId,
            buildAgentAppPlanPageBody({
              page: normalizedPage,
              formsByTableUID,
              connectionUID: execution.storage.index.connectionUID,
              nextId: execution.nextId,
            }),
          );
          this.attachStructureNode(structure, {
            id: normalizedPage.pageId,
            name: normalizedPage.name,
            type: NocodeStructureType.PAGE,
          }, normalizedPage.group);
        }
        if (execution.settingsChanged) {
          const homeKey = execution.mergedIndex.homePageKey;
          const home = homeKey
            ? execution.mergedIndex.pages.find(page => page.key === homeKey)
            : undefined;
          body.settings = {
            ...(body.settings || {}),
            homePage: home
              ? { enabled: true, nodeId: home.pageId }
              : { enabled: false },
          };
        }
        body.structure = structure;
        execution.currentSign = String(
          await this.projectService.saveNocodeBodyById(appId, body),
        );
      });
    }
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        bodyPatched: true,
        pagesApplied: true,
        pageCount: patchPages.length,
        settingsChanged: execution.settingsChanged,
      },
    });
  }

  private createUpdateFlowResolver(
    execution: UpdateExecution,
  ): (formKey: string, flowKey: string) => AgentAppPlanFlowTriggerBinding | undefined {
    const flowIdByKey = new Map(
      execution.storage.bindingRows
        .filter(row => row.objectType === "flow")
        .map(row => [row.objectKey, row.objectId] as const),
    );
    const patchFlowByKey = new Map(execution.patchFlows.map(flow => [flow.key, flow] as const));
    return (formKey, flowKey) => {
      const tableUID = execution.mergedIndex.forms.find(form => form.key === formKey)?.tableUID || "";
      const patchFlow = patchFlowByKey.get(flowKey);
      if (patchFlow?.formUID === tableUID) {
        return resolveAgentAppPlanTriggerBinding(patchFlow.triggerBranches[0]?.trigger);
      }
      const flowId = flowIdByKey.get(flowKey);
      if (!flowId) return undefined;
      return resolveAgentAppPlanTriggerBinding(
        findAgentAppPlanProcessTrigger(
          execution.storage.body.formData?.formOptions?.[tableUID]?.process,
          flowId,
        ),
      );
    };
  }

  private async buildUpdatePageBody(input: {
    appId: string;
    page: NormalizedAgentAppPlanPage;
    execution: UpdateExecution;
    formsByTableUID: Map<string, NormalizedAgentAppPlanForm>;
  }): Promise<ProjectBody> {
    const body = buildAgentAppPlanPageBody({
      page: input.page,
      formsByTableUID: input.formsByTableUID,
      connectionUID: input.execution.storage.index.connectionUID,
      nextId: input.execution.nextId,
    });
    const existing = await this.projectService
      .getProjectBody(input.appId, input.page.pageId)
      .catch(() => null);
    const manualWidgets = (existing?.boards || [])
      .flatMap(board => (board.widgets || []).filter(widget => !widget.aiBlueprintBinding));
    const board = body.boards?.[0];
    if (!manualWidgets.length || !board) return body;
    board.widgets = [...(board.widgets || []), ...manualWidgets];
    return body;
  }

  private async applyUpdateFlows(runId: string, execution: UpdateExecution) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    const flowDraftVersions: Record<string, number> = {};
    const changedFlowKeys = new Set(execution.changedFlowKeys);
    const changedFlows = execution.patchFlows.filter(flow => changedFlowKeys.has(flow.key));
    if (changedFlows.length) {
      await this.designLock.withLock(appId, async () => {
        const body = await this.projectService.getNocodeBody(appId);
        this.assertUpdateBodySign(body, execution, appId);
        if (!body.formData) {
          throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用表单数据缺失，无法写入流程。");
        }
        const formOptions = { ...(body.formData.formOptions || {}) };
        const flowsByTableUID = new Map<string, typeof changedFlows>();
        for (const flow of changedFlows) {
          const list = flowsByTableUID.get(flow.formUID) || [];
          list.push(flow);
          flowsByTableUID.set(flow.formUID, list);
        }
        for (const [tableUID, flows] of flowsByTableUID) {
          const formOption = formOptions[tableUID];
          if (!formOption) {
            throw new AgentGatewayError(
              "APPLY_SIGN_CONFLICT",
              `流程所属表单不存在：${tableUID}`,
              { details: { appId, tableUID } },
            );
          }
          const process = formOption.process || buildAgentFlowProcess([]);
          const flowsByVersion = { ...(process.flowsByVersion || {}) };
          const writeVersion = this.resolveFlowWriteVersion(process);
          const sourceVersion = writeVersion.created
            ? (getEnabledProcessVersion(process) || getProcessWorkingVersion(process))
            : writeVersion.version;
          const roots = JSON.parse(JSON.stringify(getFlows(process, sourceVersion) || [])) as ProcessFlow[];
          flowDraftVersions[tableUID] = writeVersion.version;
          if (!roots.some(root => root.type === ProcessNodeType.START)) {
            roots.unshift(buildAgentFlowRootFlows([])[0]);
          }
          if (!roots.some(root => root.type === ProcessNodeType.END)) {
            roots.push(buildAgentFlowRootFlows([])[1]);
          }
          const startRoot = roots.find(root => root.type === ProcessNodeType.START) as ProcessFlow;
          const branches = [...(startRoot.branches || [])];
          for (const flow of flows) {
            const [flowStart] = buildAgentFlowRootFlows([flow]);
            const replacements = flowStart.branches || [];
            const existingIndexes: number[] = [];
            branches.forEach((branch, index) => {
              if (branch.flows?.[0]?.nocodeId === flow.flowId) existingIndexes.push(index);
            });
            if (!existingIndexes.length) {
              branches.push(...replacements);
              continue;
            }
            const insertAt = existingIndexes[0];
            const existingTriggerUid = branches[insertAt]?.flows?.[0]?.uid;
            if (existingTriggerUid && replacements[0]?.flows?.[0]) {
              
              replacements[0].flows[0].uid = existingTriggerUid;
            }
            const kept = branches.filter((_, index) => !existingIndexes.includes(index));
            kept.splice(insertAt, 0, ...replacements);
            branches.length = 0;
            branches.push(...kept);
          }
          startRoot.branches = branches;
          if (writeVersion.created) {
            inheritProcessAiDeferredConfigItems(process, sourceVersion, writeVersion.version);
          }
          const nextProcess: NocodeProcess = {
            ...process,
            flowsByVersion: { ...flowsByVersion, [`v${writeVersion.version}`]: roots },
            versionStatusByVersion: {
              ...(process.versionStatusByVersion || {}),
              [`v${writeVersion.version}`]: ProcessVersionStatus.DESIGNING,
            },
          };
          if (!process.enabled) {
            nextProcess.version = writeVersion.version;
          }
          formOptions[tableUID] = {
            ...formOption,
            process: nextProcess,
          };
        }
        body.formData = { ...body.formData, formOptions };
        execution.currentSign = String(
          await this.projectService.saveNocodeBodyById(appId, body),
        );
      });
    }
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        bodyPatched: true,
        flowsApplied: true,
        affectedTableUIDs: execution.affectedTableUIDs,
        flowCount: changedFlows.length,
        ...(Object.keys(flowDraftVersions).length ? { flowDraftVersions } : {}),
      },
    });
  }

  
  private resolveFlowWriteVersion(process: NocodeProcess): { version: number; created: boolean } {
    const enabledVersion = getEnabledProcessVersion(process);
    const workingVersion = getProcessWorkingVersion(process);
    if (enabledVersion && (!workingVersion || workingVersion === enabledVersion)) {
      return {
        version: Math.max(getMaxProcessVersion(process), enabledVersion) + 1,
        created: true,
      };
    }
    return { version: workingVersion || 1, created: false };
  }

  private assertUpdateBodySign(body: NocodeBody, execution: UpdateExecution, appId: string) {
    const expectedSign = execution.currentSign || execution.baseSign;
    if (String(body.sign || "") !== expectedSign) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", "应用已被修改，请重新获取摘要并预览。", {
        details: { appId, expected: expectedSign, actual: body.sign || null },
      });
    }
  }

  private mergeExistingFieldContent(input: {
    tables: Table[];
    optionTables: FormDataTable[];
    formOption: FormOption;
    table: Table;
    optionTable: FormDataTable;
    parent?: AgentAppPlanStorageField;
    field: AgentAppPlanStorageField;
    built: AgentAppPlanBuiltField;
  }) {
    const { field, built, parent } = input;
    let table = input.table;
    let optionTable = input.optionTable;
    let widgetContainer: WidgetSoul = input.formOption.widget;
    if (parent) {
      const subTable = parent.subTableUID
        ? input.tables.find(item => String(item.uid) === String(parent.subTableUID))
        : undefined;
      const subOptionTable = subTable
        ? input.optionTables.find(item => String(item.uid) === String(subTable.meta?.uid))
        : undefined;
      const subformWidget = (input.formOption.widget.widgets || [])
        .find(item => String(item.uid) === parent.widgetId);
      if (!subTable || !subOptionTable || !subformWidget) {
        throw new AgentGatewayError(
          "UPDATE_FIELD_STRUCTURE_MISSING",
          `字段 ${field.key} 的子表结构缺失。`,
          { details: { fieldId: field.fieldId, widgetId: field.widgetId, parentKey: parent.key } },
        );
      }
      table = subTable;
      optionTable = subOptionTable;
      widgetContainer = subformWidget;
    }
    const widget = (widgetContainer.widgets || [])
      .find(item => String(item.uid) === field.widgetId);
    if (!widget) {
      throw new AgentGatewayError(
        "UPDATE_FIELD_STRUCTURE_MISSING",
        `字段 ${field.key} 的表单结构缺失。`,
        { details: { fieldId: field.fieldId, widgetId: field.widgetId } },
      );
    }
    widget.name = field.name;
    widget.options = this.mergeWidgetOptions(widget.options, built.widget.options);
    if (!isAgentAppPlanDataWidgetType(field.widgetType)) return;
    const tableField = table.fields.find(item => String(item.uid) === field.fieldId);
    const column = optionTable.columns.find(item => String(item.uid) === field.widgetId);
    if (!tableField || !column) {
      throw new AgentGatewayError(
        "UPDATE_FIELD_STRUCTURE_MISSING",
        `字段 ${field.key} 的表单结构缺失。`,
        { details: { fieldId: field.fieldId, widgetId: field.widgetId } },
      );
    }
    tableField.alias = field.name;
    tableField.meta = { ...(tableField.meta || {}), name: field.name };
    column.name = field.name;
    column.alias = field.name;
    tableField.meta.extra = this.mergeFieldExtra(tableField.meta.extra, built.tableField.meta?.extra);
    column.extra = this.mergeFieldExtra(column.extra, built.column.extra);
  }

  private mergeFieldExtra(
    existing: FieldExtra | undefined,
    built: FieldExtra | undefined,
  ): FieldExtra {
    const result: Record<string, unknown> = { ...(existing || {}) };
    for (const key of UPDATE_FIELD_EXTRA_KEYS) delete result[key];
    for (const key of UPDATE_FIELD_EXTRA_KEYS) {
      if (hasOwn(built || {}, key)) result[key] = (built as Record<string, unknown>)[key];
    }
    return result as FieldExtra;
  }

  private mergeWidgetOptions(
    existing: WidgetSoul["options"] | undefined,
    built: WidgetSoul["options"] | undefined,
  ): WidgetSoul["options"] {
    const result: Record<string, unknown> = { ...(existing || {}) } as Record<string, unknown>;
    for (const key of UPDATE_FIELD_WIDGET_OPTION_KEYS) delete result[key];
    return { ...result, ...(built || {}) } as WidgetSoul["options"];
  }

  private findStorageField(
    fields: AgentAppPlanStorageField[],
    key: string,
  ): AgentAppPlanStorageField | undefined {
    return this.findStorageFieldEntry(fields, key)?.field;
  }

  private findStorageFieldEntry(
    fields: AgentAppPlanStorageField[],
    key: string,
  ): { field: AgentAppPlanStorageField; parent?: AgentAppPlanStorageField } | undefined {
    for (const field of fields) {
      if (field.key === key) return { field };
      if (field.children?.length) {
        const nested = this.findStorageFieldEntry(field.children, key);
        if (nested) return { field: nested.field, parent: nested.parent || field };
      }
    }
    return undefined;
  }

  private findStructureNode(
    structure: NocodeStructure[],
    id: string,
  ): NocodeStructure | undefined {
    for (const node of structure) {
      if (String(node.id) === id) return node;
      if (node.children?.length) {
        const nested = this.findStructureNode(node.children, id);
        if (nested) return nested;
      }
    }
    return undefined;
  }

  private findStructureParentGroupName(
    structure: NocodeStructure[],
    id: string,
  ): string | null {
    for (const node of structure) {
      if (node.type !== NocodeStructureType.GROUP) continue;
      if ((node.children || []).some(child => String(child.id) === id)) return node.name;
    }
    return null;
  }

  private detachStructureNode(
    structure: NocodeStructure[],
    id: string,
  ): NocodeStructure | undefined {
    const index = structure.findIndex(node => String(node.id) === id);
    if (index >= 0) return structure.splice(index, 1)[0];
    for (const node of structure) {
      if (!node.children?.length) continue;
      const detached = this.detachStructureNode(node.children, id);
      if (!detached) continue;
      if (node.type === NocodeStructureType.GROUP && !node.children.length) {
        const groupIndex = structure.indexOf(node);
        if (groupIndex >= 0) structure.splice(groupIndex, 1);
      }
      return detached;
    }
    return undefined;
  }

  private attachStructureNode(
    structure: NocodeStructure[],
    node: NocodeStructure,
    group?: string,
  ): void {
    if (!group) {
      const groupIndex = structure.findIndex(item => item.type === NocodeStructureType.GROUP);
      if (groupIndex >= 0) structure.splice(groupIndex, 0, node);
      else structure.push(node);
      return;
    }
    const existing = structure.find(
      item => item.type === NocodeStructureType.GROUP && item.name === group,
    );
    if (existing) {
      existing.children = [...(existing.children || []), node];
      return;
    }
    structure.push({
      id: buildAgentAppPlanGroupNodeId(group),
      name: group,
      type: NocodeStructureType.GROUP,
      children: [node],
    });
  }

  private findProcessTriggerBranch(
    process: NocodeProcess | undefined,
    flowId: string,
  ): ProcessBranch | null {
    return this.listProcessTriggerBranches(process, flowId)[0] || null;
  }

  private getProcessFlowCandidates(process: NocodeProcess | undefined): ProcessFlow[][] {
    if (!process) return [];
    const candidates = getProcessVersionNumbers(process)
      .slice()
      .reverse()
      .map(version => process.flowsByVersion?.[`v${version}`])
      .filter((flows): flows is ProcessFlow[] => Array.isArray(flows));
    if (process.flows?.length) {
      candidates.push(process.flows);
    }
    return candidates;
  }

  private listProcessTriggerBranches(
    process: NocodeProcess | undefined,
    flowId: string,
  ): ProcessBranch[] {
    for (const flows of this.getProcessFlowCandidates(process)) {
      const result: ProcessBranch[] = [];
      for (const root of flows) {
        for (const branch of root.branches || []) {
          if (branch.flows?.[0]?.nocodeId === flowId) result.push(branch);
        }
      }
      if (result.length) return result;
    }
    return [];
  }

  private findProcessTrigger(
    process: NocodeProcess | undefined,
    flowId: string,
  ): ProcessFlow | null {
    for (const flows of this.getProcessFlowCandidates(process)) {
      for (const root of flows) {
        for (const branch of root.branches || []) {
          const trigger = branch.flows?.[0];
          if (trigger?.nocodeId === flowId) return trigger;
        }
      }
    }
    return null;
  }

  private async verifyUpdate(runId: string, execution: UpdateExecution) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    await this.designLock.withLock(appId, async () => {
      const meta = await this.projectService.getNocodeMeta(appId);
      if (!meta) {
        throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用元信息不存在，无法完成回读校验。");
      }
      if (execution.appFields.includes("name")) {
        meta.name = execution.mergedIndex.app.name;
      }
      if (execution.appFields.includes("description")) {
        meta.description = execution.mergedIndex.app.description || "";
      }
      if (execution.appFields.includes("groupId")) {
        meta.groupId = execution.mergedIndex.app.groupId || "";
      }
      meta.buildState = "building";
      meta.buildRunId = runId;
      await this.projectService.setNocodeMeta(meta);
    });

    const body = await this.projectService.getNocodeBody(appId);
    if (!body.sign) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", "回读的 main.json 签名缺失。", {
        details: { appId },
      });
    }
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用元信息不存在，无法完成回读校验。");
    }
    const pageIds = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page")
      .map(node => String(node.id));
    const pageBodies: Record<string, ProjectBody | null> = {};
    for (const pageId of pageIds) {
      pageBodies[pageId] = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
    }
    const otherDataSources = await this.projectService.getNocodeOtherDataSources(appId);
    const readback = readAgentAppPlanStorageIndex({
      meta,
      body,
      bindings: execution.normalizedPlan.bindings,
      pageBodies,
      otherDataSources,
    });
    const mismatch = this.findUpdateVerificationMismatch({ execution, readback, body, meta });
    if (mismatch) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", mismatch, {
        details: { appId, baseSign: execution.baseSign, resultSign: body.sign || null },
      });
    }

    await this.persistBindings(runId, appId, execution.normalizedPlan);
    await this.designLock.withLock(appId, async () => {
      const freshMeta = await this.projectService.getNocodeMeta(appId);
      if (!freshMeta) {
        throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用元信息不存在，无法完成更新。");
      }
      freshMeta.buildState = "ready";
      freshMeta.buildRunId = runId;
      await this.projectService.setNocodeMeta(freshMeta);
    });
    await this.runService.patchRun(runId, {
      objectCheckpoints: {
        ...(run.objectCheckpoints || {}),
        resultSign: body.sign,
        verified: true,
        metaPatched: execution.appFields.length > 0,
      },
    });
  }

  private findUpdateVerificationMismatch(input: {
    execution: UpdateExecution;
    readback: AgentAppPlanStorageIndex;
    body: NocodeBody;
    meta: NocodeMeta;
  }): string | null {
    const { execution, readback } = input;
    const patch = execution.patch;
    const merged = execution.mergedIndex;
    if (patch.app) {
      for (const field of execution.appFields) {
        const expectedValue = String(merged.app[field] ?? "");
        const actualValue = String(readback.app[field] ?? "");
        if (expectedValue !== actualValue) {
          return `应用 ${field} 回读不一致：期望 ${expectedValue}，实际 ${actualValue}。`;
        }
      }
    }
    if (patch.settings && hasOwn(patch.settings, "homePageKey")) {
      if ((readback.homePageKey || null) !== (merged.homePageKey || null)) {
        return `首页设置回读不一致：期望 ${merged.homePageKey || "无"}，实际 ${readback.homePageKey || "无"}。`;
      }
    }
    for (const formPatch of patch.forms || []) {
      const expectedForm = merged.forms.find(form => form.key === formPatch.key);
      const actualForm = readback.forms.find(form => form.key === formPatch.key);
      if (!expectedForm || !actualForm) {
        return `表单 ${formPatch.key} 回读缺失。`;
      }
      if (actualForm.name !== expectedForm.name) {
        return `表单 ${formPatch.key} 名称回读不一致。`;
      }
      for (const fieldPatch of formPatch.fields || []) {
        const expectedField = this.findStorageField(expectedForm.fields, fieldPatch.key);
        const actualField = this.findStorageField(actualForm.fields, fieldPatch.key);
        if (!expectedField || !actualField) {
          return `字段 ${formPatch.key}.${fieldPatch.key} 回读缺失。`;
        }
        if (this.serializeStorageField(expectedField) !== this.serializeStorageField(actualField)) {
          return `字段 ${formPatch.key}.${fieldPatch.key} 回读不一致。`;
        }
      }
      for (const viewPatch of formPatch.views || []) {
        const expectedView = expectedForm.views.find(view => view.key === viewPatch.key);
        const actualView = actualForm.views.find(view => view.key === viewPatch.key);
        if (!expectedView || !actualView) {
          return `视图 ${formPatch.key}.${viewPatch.key} 回读缺失。`;
        }
        
        
        const expectedColumns = [...(expectedView.columns || [])].sort();
        const actualColumns = [...(actualView.columns || [])].sort();
        const expectedOrder = expectedView.columnOrder?.length
          ? expectedView.columnOrder
          : (expectedView.columns || []);
        if (
          expectedView.name !== actualView.name
          || expectedView.type !== actualView.type
          || JSON.stringify(expectedColumns) !== JSON.stringify(actualColumns)
          || JSON.stringify(expectedOrder) !== JSON.stringify(actualView.columnOrder || [])
        ) {
          return `视图 ${formPatch.key}.${viewPatch.key} 回读不一致。`;
        }
        if (
          hasOwn(viewPatch, "actions")
          && JSON.stringify(expectedView.actions || []) !== JSON.stringify(actualView.actions || [])
        ) {
          return `视图 ${formPatch.key}.${viewPatch.key} 动作回读不一致。`;
        }
      }
    }
    for (const pagePatch of patch.pages || []) {
      const expectedPage = merged.pages.find(page => page.key === pagePatch.key);
      const actualPage = readback.pages.find(page => page.key === pagePatch.key);
      if (!expectedPage || !actualPage) {
        return `页面 ${pagePatch.key} 回读缺失。`;
      }
      if (hasOwn(pagePatch, "name") && actualPage.name !== expectedPage.name) {
        return `页面 ${pagePatch.key} 名称回读不一致。`;
      }
      if (hasOwn(pagePatch, "typography") && actualPage.typography !== expectedPage.typography) {
        return `页面 ${pagePatch.key} 排版回读不一致。`;
      }
      if (
        hasOwn(pagePatch, "theme")
        && JSON.stringify(actualPage.theme || null) !== JSON.stringify(expectedPage.theme || null)
      ) {
        return `页面 ${pagePatch.key} 主题回读不一致。`;
      }
      if (hasOwn(pagePatch, "blocks")) {
        const expectedBlocks = expectedPage.blocks || [];
        const actualBlocks = actualPage.blocks || [];
        const mismatched = expectedBlocks.length !== actualBlocks.length
          || expectedBlocks.some((block, index) => (
            block.key !== actualBlocks[index]?.key || block.type !== actualBlocks[index]?.type
          ));
        if (mismatched) {
          return `页面 ${pagePatch.key} 看板块回读不一致。`;
        }
        if (
          (expectedPage.manualWidgetCount || 0) !== (actualPage.manualWidgetCount || 0)
        ) {
          return `页面 ${pagePatch.key} 手工组件回读不一致。`;
        }
      }
    }

    const formOptions = input.body.formData?.formOptions || {};
    const changedFlowKeys = new Set(execution.changedFlowKeys);
    for (const row of execution.storage.bindingRows) {
      if (row.objectType !== "flow" || changedFlowKeys.has(row.objectKey)) continue;
      const form = execution.storage.index.forms.find(item => item.key === row.parentKey);
      if (!form) continue;
      if (!this.findProcessTrigger(formOptions[form.tableUID]?.process, row.objectId)) {
        return `未变更流程 ${row.objectKey} 在回读中丢失。`;
      }
    }
    return this.findTriggerOptionMismatch(execution.patchFlows, formOptions);
  }

  private serializeStorageField(field: AgentAppPlanStorageField): string {
    const clone = JSON.parse(JSON.stringify(field)) as Record<string, unknown>;
    const hasFormula = Boolean(clone.formula || clone.compiledFormula);
    delete clone.formula;
    delete clone.compiledFormula;
    if (Array.isArray(clone.defaultValue) && !clone.defaultValue.length) {
      delete clone.defaultValue;
    }
    if (hasFormula) clone.hasFormula = true;
    return JSON.stringify(sortJsonKeys(clone));
  }

  private findTriggerOptionMismatch(
    flows: NormalizedAgentAppPlan["flows"],
    formOptions: NocodeFormData["formOptions"],
  ): string | null {
    for (const flow of flows) {
      const process = formOptions[flow.formUID]?.process;
      const trigger = this.findProcessTrigger(process, flow.flowId);
      if (!trigger) {
        return `表单 ${flow.formUID} 缺少流程 ${flow.key} 的触发节点。`;
      }
      if (trigger.type !== AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE[flow.triggerType]) {
        return `流程 ${flow.key} 的触发类型与预期不一致。`;
      }
      const expected = flow.triggerBranches[0]?.trigger.options || {};
      const actual = trigger.options || {};
      if (JSON.stringify(expected.changeType || []) !== JSON.stringify(actual.changeType || [])) {
        return `流程 ${flow.key} 的变化类型与预期不一致。`;
      }
      if (String(expected.triggerTime || "") !== String(actual.triggerTime || "")) {
        return `流程 ${flow.key} 的触发时间与预期不一致。`;
      }
      if (String(expected.triggerMode || "") !== String(actual.triggerMode || "")) {
        return `流程 ${flow.key} 的触发模式与预期不一致。`;
      }
    }
    return null;
  }

  private async rollbackUpdate(
    run: AgentRun,
    snapshot: UpdateSnapshot,
    execution: UpdateExecution | undefined,
    error: unknown,
  ): Promise<unknown> {
    const appId = run.appId as string;
    if (!appId) return error;
    const fresh = await this.runService.getRun(run.id);
    const checkpoints = fresh?.objectCheckpoints || {};
    try {
      await this.designLock.withLock(appId, async () => {
        await this.projectService.saveNocodeBodyById(appId, snapshot.body);
        for (const pageId of snapshot.pageIds) {
          const pageBody = snapshot.pageBodies[pageId];
          if (pageBody) {
            await this.projectService.saveProjectBody(appId, pageId, pageBody);
          }
        }
        for (const pageId of execution?.newPageIds || []) {
          await this.projectService.deleteProjectBody(appId, pageId);
        }
        const meta = await this.projectService.getNocodeMeta(appId);
        if (!meta) {
          throw new Error("应用元信息缺失，无法回滚。");
        }
        meta.name = snapshot.meta.name ?? meta.name;
        meta.description = snapshot.meta.description;
        meta.groupId = snapshot.meta.groupId;
        meta.buildRunId = snapshot.meta.buildRunId;
        meta.buildState = snapshot.buildState as NocodeMeta["buildState"];
        await this.projectService.setNocodeMeta(meta);
      });
      await this.runService.patchRun(run.id, {
        objectCheckpoints: { ...checkpoints, rolledBackAttempt: run.attempt, rollbackFailed: false },
      });
      return error;
    } catch (rollbackError) {
      this.logger.warn(`rollback update failed: ${run.id}`, rollbackError);
      const current = await this.projectService.getNocodeBody(appId).catch(() => null);
      await this.runService.patchRun(run.id, {
        objectCheckpoints: { ...checkpoints, rollbackFailed: true },
      });
      await this.markBuildState(appId, "failed");
      return new AgentGatewayError(
        "APPLY_WRITE_FAILED",
        "更新失败且回滚失败，应用可能处于半更新状态。",
        {
          details: {
            appId,
            runId: run.id,
            baseSign: String(checkpoints.baseSign || ""),
            currentSign: current?.sign || null,
            rollbackError: rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError),
          },
        },
      );
    }
  }

  private async verifyApp(runId: string, content: AgentAppPlanContent) {
    const run = await this.getRunOrThrow(runId);
    const appId = run.appId as string;
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APPLY_WRITE_FAILED", "应用不存在，无法完成回读校验。");
    }
    const body = await this.projectService.getNocodeBody(appId);
    const tables = body.formData?.tables || [];
    const mainTables = tables.filter(table => !table.meta?.extra?.primaryTable);
    const subTables = tables.filter(table => table.meta?.extra?.primaryTable);
    const fieldCount = mainTables.reduce(
      (total, table) => total
        + (table.fields || []).filter(field => !field.meta?.isSystem).length,
      0,
    );
    const structure = body.structure || [];
    const pageNodes = this.flattenStructure(structure).filter(node => node.type === "page");
    const formNodes = this.flattenStructure(structure).filter(node => node.type === "form");
    const viewCount = Object.values(body.views || {}).reduce(
      (total, items) => total + items.length,
      0,
    );

    const mismatch = this.findVerificationMismatch({
      content,
      fieldCount,
      tableCount: tables.length,
      subTableCount: subTables.length,
      pageNodeCount: pageNodes.length,
      formNodeCount: formNodes.length,
      viewCount,
      serialized: JSON.stringify(body),
    });
    if (mismatch) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", mismatch, {
        details: { appId, expected: content.signs },
      });
    }

    const flowMismatch = this.findFlowVerificationMismatch(
      content,
      body.formData?.formOptions || {},
    );
    if (flowMismatch) {
      throw new AgentGatewayError("APPLY_SIGN_CONFLICT", flowMismatch, {
        details: {
          appId,
          expected: {
            flowCount: content.signs.flowCount,
            flowNodeCount: content.signs.flowNodeCount,
            flowBranchCount: content.signs.flowBranchCount,
          },
        },
      });
    }

    for (const page of content.pages) {
      const pageBody = await this.projectService.getProjectBody(appId, page.pageId).catch(() => null);
      if (!pageBody?.boards?.length) {
        throw new AgentGatewayError(
          "APPLY_SIGN_CONFLICT",
          `页面 ${page.name} 的看板正文缺失。`,
          { details: { appId, pageId: page.pageId } },
        );
      }
    }

    meta.buildState = "ready";
    meta.buildRunId = runId;
    await this.projectService.setNocodeMeta(meta);
  }

  private findVerificationMismatch(input: {
    content: AgentAppPlanContent;
    fieldCount: number;
    tableCount: number;
    subTableCount: number;
    pageNodeCount: number;
    formNodeCount: number;
    viewCount: number;
    serialized: string;
  }): string | null {
    const signs = input.content.signs;
    if (input.tableCount !== signs.tableCount) {
      return `数据表数量不符：期望 ${signs.tableCount}，实际 ${input.tableCount}。`;
    }
    if (input.subTableCount !== signs.subTableUIDs.length) {
      return `子表数量不符：期望 ${signs.subTableUIDs.length}，实际 ${input.subTableCount}。`;
    }
    if (input.fieldCount < signs.fieldCount) {
      return `业务字段数量不足：期望 ${signs.fieldCount}，实际 ${input.fieldCount}。`;
    }
    if (input.pageNodeCount !== signs.pageCount) {
      return `页面数量不符：期望 ${signs.pageCount}，实际 ${input.pageNodeCount}。`;
    }
    if (input.formNodeCount !== signs.formCount) {
      return `表单节点数量不符：期望 ${signs.formCount}，实际 ${input.formNodeCount}。`;
    }
    if (input.viewCount !== signs.viewCount) {
      return `视图数量不符：期望 ${signs.viewCount}，实际 ${input.viewCount}。`;
    }
    if (input.serialized.includes("[[field:")) {
      return "应用内容仍残留公式业务 key 占位符。";
    }
    return null;
  }

  private findFlowVerificationMismatch(
    content: Pick<AgentAppPlanContent, "flowSummaries">,
    formOptions: NocodeFormData["formOptions"],
  ): string | null {
    for (const summary of content.flowSummaries) {
      const process = formOptions[summary.tableUID]?.process;
      if (!process) {
        return `表单 ${summary.tableUID} 缺少流程配置。`;
      }
      if (process.enabled !== false) {
        return `表单 ${summary.tableUID} 的流程不应启用。`;
      }
      if (
        process.version !== 1
        || process.versionStatusByVersion?.v1 !== ProcessVersionStatus.DESIGNING
      ) {
        return `表单 ${summary.tableUID} 的流程版本应处于设计态 v1。`;
      }
      const actual = countAgentProcessFlows(process);
      if (actual.triggerTypes.length !== summary.flowCount) {
        return `表单 ${summary.tableUID} 的流程数量不符：期望 ${summary.flowCount}，实际 ${actual.triggerTypes.length}。`;
      }
      if (actual.nodeCount !== summary.nodeCount) {
        return `表单 ${summary.tableUID} 的流程节点数不符：期望 ${summary.nodeCount}，实际 ${actual.nodeCount}。`;
      }
      if (actual.branchCount !== summary.branchCount) {
        return `表单 ${summary.tableUID} 的流程分支数不符：期望 ${summary.branchCount}，实际 ${actual.branchCount}。`;
      }
      const expectedTriggers = summary.triggerTypes
        .map(type => AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE[type])
        .sort()
        .join(",");
      const actualTriggers = [...actual.triggerTypes].sort().join(",");
      if (expectedTriggers !== actualTriggers) {
        return `表单 ${summary.tableUID} 的触发类型不符：期望 ${expectedTriggers}，实际 ${actualTriggers}。`;
      }
    }
    return null;
  }

  private flattenStructure(structure: NocodeStructure[]): NocodeStructure[] {
    return structure.flatMap(node => [
      node,
      ...(node.children?.length ? this.flattenStructure(node.children) : []),
    ]);
  }

  private async markBuildState(appId: string, buildState: NocodeMeta["buildState"]) {
    try {
      await this.designLock.withLock(appId, async () => {
        const meta = await this.projectService.getNocodeMeta(appId);
        if (!meta) return;
        meta.buildState = buildState;
        await this.projectService.setNocodeMeta(meta);
      });
    } catch (error) {
      this.logger.warn(`update buildState failed: ${appId}`, error);
    }
  }

  private async getAppBindings(appId: string): Promise<AgentAppBindings> {
    const repository = this.entityManager.getRepository(AgentAppBinding);
    const rows = await repository.find({ appId });
    return rows
      .map(row => ({ key: `${row.objectType}:${row.objectKey}`, value: row.objectId }))
      .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
      .reduce<AgentAppBindings>((result, item) => {
        result[item.key] = item.value;
        return result;
      }, {});
  }

  async getRunStatus(context: AgentGatewayRequestContext, runId: string) {
    const run = await this.runService.getRunForPrincipal(runId, context.principalAccountId);
    const completed = run.status === AGENT_RUN_STATUS.COMPLETED && !!run.appId;
    return {
      runId: run.id,
      appId: run.appId || null,
      status: run.status,
      currentStep: run.currentStep || null,
      attempt: run.attempt,
      steps: run.steps,
      error: run.error,
      editUrl: run.appId ? getEditUrl(run.appId, context.publicBaseUrl) : null,
      next: this.getNextAction(
        run.status,
        run.objectCheckpoints?.operation === "update" ? "update" : "create",
      ),
      ...(completed && run.appId
        ? {
          summary: await this.getAppSummary(context, run.appId),
          bindings: await this.getAppBindings(run.appId),
          ...(run.objectCheckpoints?.operation === "update" ? {} : { publish: { internalVisible: true } }),
        }
        : {}),
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      completedAt: run.completedAt || null,
    };
  }

  private collectUnboundSubmitTriggerWarnings(body: NocodeBody): string[] {
    const warnings: string[] = [];
    const formOptions = body.formData?.formOptions || {};
    const views = body.views || {};
    for (const [tableUID, formOption] of Object.entries(formOptions)) {
      const process = formOption?.process;
      if (!process) continue;
      const workingVersion = getProcessWorkingVersion(process);
      const roots = (workingVersion
        ? process.flowsByVersion?.[`v${workingVersion}`]
        : undefined) || process.flows || [];
      const start = roots.find(flow => flow.type === ProcessNodeType.START);
      const boundTriggerNodeIds = new Set<string>();
      for (const view of views[tableUID] || []) {
        for (const action of view.actions || []) {
          if (action.behavior?.type !== ViewActionBehaviorType.TRIGGER_PROCESS) continue;
          boundTriggerNodeIds.add(String(action.behavior.config.triggerNodeId || ""));
        }
      }
      const warnedFlowIds = new Set<string>();
      for (const branch of start?.branches || []) {
        const trigger = branch.flows?.[0];
        if (trigger?.type !== ProcessNodeType.TRIGGER_OPERATION) continue;
        if (
          trigger.options?.triggerMode === "view_context_once"
          || trigger.options?.allowViewContextOnce === true
        ) {
          continue;
        }
        if (boundTriggerNodeIds.has(String(trigger.uid))) continue;
        const flowId = String(trigger.nocodeId || trigger.uid);
        if (warnedFlowIds.has(flowId)) continue;
        warnedFlowIds.add(flowId);
        warnings.push(
          `流程「${trigger.options?.name || "操作触发"}」使用视图操作按钮触发，当前没有绑定该触发节点的操作按钮，不会随表单提交自动运行；需要随新增或修改自动运行请改用数据变化触发。`,
        );
      }
    }
    return warnings;
  }

  
  async readAppPlanSnapshot(appId: string): Promise<AgentAppPlanSnapshot> {
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APP_NOT_FOUND", "应用不存在。");
    }
    const body = await this.projectService.getNocodeBody(appId);
    if (!body.formData) {
      throw new AgentGatewayError("RUNTIME_VERIFY_BLOCKED", "应用没有可验证的表单结构。");
    }
    const pageNodes = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page");
    const pageBodies: Record<string, ProjectBody | null> = {};
    await Promise.all(pageNodes.map(async node => {
      pageBodies[String(node.id)] = await this.projectService
        .getProjectBody(appId, node.id)
        .catch(() => null);
    }));
    const bindings = await this.getAppBindings(appId);
    const otherDataSources = await this.projectService.getNocodeOtherDataSources(appId);
    const warnings: string[] = [];
    warnings.push(...this.collectUnboundSubmitTriggerWarnings(body));
    const index = readAgentAppPlanStorageIndex({
      meta,
      body,
      bindings,
      pageBodies,
      otherDataSources,
    });
    const plan = this.buildCurrentStoragePlan({
      meta,
      body,
      bindings,
      pageBodies,
      otherDataSources,
      warnings,
    });
    return { meta, body, bindings, pageBodies, index, plan, warnings };
  }

  async getAppSummary(
    context: AgentGatewayRequestContext,
    appId: string,
    options: { includePlan?: boolean } = {},
  ): Promise<AgentAppSummary> {
    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APP_NOT_FOUND", "应用不存在。");
    }
    const body = await this.projectService.getNocodeBody(appId);
    const tables = body.formData?.tables || [];
    const mainTables = tables.filter(table => !table.meta?.extra?.primaryTable);
    const formOptions = body.formData?.formOptions || {};
    const views = body.views || {};
    const forms = mainTables.map(table => ({
      name: table.alias || table.meta?.name || table.uid,
      fields: (table.fields || []).filter(field => !field.meta?.isSystem).length,
      views: (views[table.uid] || []).length,
      flow: countAgentProcessFlows(formOptions[table.uid]?.process).triggerTypes.length > 0,
    }));
    const pageNodes = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page");
    const pageBodies: Record<string, ProjectBody | null> = {};
    await Promise.all(pageNodes.map(async node => {
      pageBodies[String(node.id)] = await this.projectService
        .getProjectBody(appId, node.id)
        .catch(() => null);
    }));
    const bindings = await this.getAppBindings(appId);
    const otherDataSources = await this.projectService.getNocodeOtherDataSources(appId);
    const storageIndex = body.formData
      ? readAgentAppPlanStorageIndex({ meta, body, bindings, pageBodies, otherDataSources })
      : undefined;
    const storagePageByPageId = new Map(
      (storageIndex?.pages || []).map(page => [page.pageId, page] as const),
    );
    const pages = pageNodes.map(node => {
      const pageBody = pageBodies[String(node.id)] || null;
      const storagePage = storagePageByPageId.get(String(node.id));
      const planPage = storagePage ? toAgentAppPlanPage(storagePage) : undefined;
      const pageWidgets = pageBody ? this.collectSummaryPageWidgets(pageBody) : [];
      return {
        name: node.name,
        type: pageBody?.typography || "page",
        ...(planPage?.template === "dashboard"
          || (planPage?.template === "home" && planPage.blocks?.length)
          ? { template: planPage.template }
          : {}),
        ...(planPage?.blocks?.length ? { blocks: planPage.blocks } : {}),
        ...(storagePage?.manualWidgetCount
          ? { manualWidgetCount: storagePage.manualWidgetCount }
          : {}),
        ...(storagePage?.manualModifiedBlocks?.length
          ? { manualModifiedBlocks: storagePage.manualModifiedBlocks }
          : {}),
        ...(pageWidgets.length ? { widgets: pageWidgets } : {}),
      };
    });
    const warnings: string[] = [];
    if (meta.buildState === "failed") {
      const latest = (await this.runService.listRuns({ appId, limit: 1 }))[0];
      warnings.push(latest?.error?.message || "应用构建失败。");
    }
    warnings.push(...this.collectUnboundSubmitTriggerWarnings(body));
    const currentPlan = body.formData
      ? this.buildCurrentStoragePlan({
        meta,
        body,
        bindings,
        pageBodies,
        otherDataSources,
        warnings,
      })
      : undefined;
    const formDetails = currentPlan && storageIndex
      ? this.buildSummaryFormDetails({
        plan: currentPlan,
        index: storageIndex,
        processes: Object.fromEntries(
          Object.entries(formOptions).map(([tableUID, option]) => [tableUID, option?.process]),
        ),
      })
      : undefined;
    const runtime = await this.readRuntimeSummary(appId);
    
    const readiness: AgentAppSummaryReadiness = meta.buildState === "failed"
      ? "not_ready"
      : runtime?.readiness || "unknown";

    return {
      appId,
      name: meta.name,
      buildState: meta.buildState || "ready",
      editUrl: getEditUrl(appId, context.publicBaseUrl),
      baseSign: body.sign || null,
      readiness,
      ...(options.includePlan && currentPlan ? { plan: currentPlan } : {}),
      forms,
      ...(formDetails ? { formDetails: formDetails.details } : {}),
      ...(currentPlan?.requirements?.length ? { requirements: currentPlan.requirements } : {}),
      ...(currentPlan?.degradations?.length ? { degradations: currentPlan.degradations } : {}),
      ...(runtime ? { runtime } : {}),
      ...(formDetails?.truncated ? { truncated: true } : {}),
      pages,
      bindings,
      warnings,
    };
  }

  
  async getAppVersions(
    context: AgentGatewayRequestContext,
    input: GetAppVersionsInput,
  ): Promise<GetAppVersionsResult> {
    const appId = String(input.appId || "").trim();
    if (!appId) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "appId 不能为空。");
    }
    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APP_NOT_FOUND", "应用不存在。");
    }
    const compareTo = this.parseOptionalVersion(input.compareTo, "compareTo");
    const compareWith = this.parseOptionalVersion(input.compareWith, "compareWith");
    if (compareWith !== undefined && compareTo === undefined) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", "compareWith 需要与 compareTo 一起使用。");
    }
    const limit = Math.min(100, Math.max(1, Math.floor(Number(input.limit) || 20)));
    const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
    const warnings: string[] = [];
    let currentSign = "";
    let livePageSigns: Record<string, string> = {};
    let liveBody: NocodeBody | null = null;
    try {
      const live = await this.projectService.readNocodeLiveVersionState(appId);
      currentSign = live.sign;
      livePageSigns = live.pageSigns;
      liveBody = live.body;
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
    const metas = await this.projectService.listNocodeAppVersions(appId);
    if (!metas.length) {
      warnings.push("还没有版本记录；create_app、update_app、activate_flow 或 rollback_app 完成后会自动记录。");
    }
    const versions = metas.slice(offset, offset + limit).map(meta => ({
      version: meta.version,
      sign: meta.sign,
      createdAt: meta.createdAt,
      source: meta.source,
      summary: meta.summary || null,
      formCount: meta.formCount,
      pageCount: meta.pageCount,
      isCurrent: Boolean(currentSign)
        && meta.sign === currentSign
        && isSameAppVersionSigns(meta.pageSigns, livePageSigns),
    }));
    const compare = compareTo === undefined
      ? undefined
      : await this.compareAppVersions({
        appId,
        meta,
        metas,
        compareTo,
        compareWith,
        currentSign,
        liveBody,
      });
    return {
      appId,
      currentSign,
      total: metas.length,
      versions,
      ...(compare ? { compare } : {}),
      warnings,
    };
  }

  private parseOptionalVersion(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    const version = Math.floor(Number(value));
    if (!Number.isInteger(version) || version <= 0) {
      throw new AgentGatewayError("UPDATE_TARGET_INVALID", `${field} 必须是正整数版本号。`);
    }
    return version;
  }

  private async compareAppVersions(input: {
    appId: string;
    meta: NocodeMeta;
    metas: NocodeAppVersionMeta[];
    compareTo: number;
    compareWith?: number;
    currentSign: string;
    liveBody: NocodeBody | null;
  }): Promise<AgentAppVersionVisualCompare> {
    const baseMeta = input.metas.find(item => item.version === input.compareTo);
    if (!baseMeta) {
      throw new AgentGatewayError(
        "APP_VERSION_NOT_FOUND",
        `版本 v${input.compareTo} 不存在；调用 get_app_versions 查看可用版本。`,
      );
    }
    const baseVisual = await this.readVersionVisualSnapshot(input.appId, input.meta, input.compareTo);
    if (input.compareWith !== undefined) {
      const targetMeta = input.metas.find(item => item.version === input.compareWith);
      if (!targetMeta) {
        throw new AgentGatewayError(
          "APP_VERSION_NOT_FOUND",
          `版本 v${input.compareWith} 不存在；调用 get_app_versions 查看可用版本。`,
        );
      }
      const targetVisual = await this.readVersionVisualSnapshot(
        input.appId,
        input.meta,
        input.compareWith,
      );
      return {
        base: { version: baseMeta.version, sign: baseMeta.sign },
        target: { kind: "version", version: targetMeta.version, sign: targetMeta.sign },
        visual: diffAgentDashboardVisualSnapshots(baseVisual, targetVisual),
      };
    }
    if (!input.liveBody || !input.currentSign) {
      throw new AgentGatewayError(
        "APP_VERSION_INVALID",
        "无法读取当前应用状态，不能与当前版本对比；可改用 compareWith 指定目标版本。",
      );
    }
    const targetVisual = await this.readLiveVisualSnapshot(input.appId, input.meta, input.liveBody);
    const currentVersion = input.metas.find(item => item.sign === input.currentSign)?.version ?? null;
    return {
      base: { version: baseMeta.version, sign: baseMeta.sign },
      target: { kind: "current", version: currentVersion, sign: input.currentSign },
      visual: diffAgentDashboardVisualSnapshots(baseVisual, targetVisual),
    };
  }

  private async readVersionVisualSnapshot(
    appId: string,
    meta: NocodeMeta,
    version: number,
  ): Promise<AgentAppVisualSnapshot> {
    const snapshot = await this.projectService.readNocodeAppVersion(appId, version).catch(() => null);
    if (!snapshot) {
      throw new AgentGatewayError("APP_VERSION_NOT_FOUND", `版本 v${version} 不存在。`);
    }
    const pageBodies: Record<string, ProjectBody | null> = {};
    for (const [pageId, content] of Object.entries(snapshot.pageContents)) {
      pageBodies[pageId] = JSON.parse(String(content)) as ProjectBody;
    }
    return this.buildVisualSnapshot({
      appId,
      meta,
      body: JSON.parse(snapshot.mainContent) as NocodeBody,
      pageBodies,
    });
  }

  private async readLiveVisualSnapshot(
    appId: string,
    meta: NocodeMeta,
    body: NocodeBody,
  ): Promise<AgentAppVisualSnapshot> {
    const pageBodies: Record<string, ProjectBody | null> = {};
    const pageNodes = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page");
    await Promise.all(pageNodes.map(async node => {
      pageBodies[String(node.id)] = await this.projectService
        .getProjectBody(appId, node.id)
        .catch(() => null);
    }));
    return this.buildVisualSnapshot({ appId, meta, body, pageBodies });
  }

  private async buildVisualSnapshot(input: {
    appId: string;
    meta: NocodeMeta;
    body: NocodeBody;
    pageBodies: Record<string, ProjectBody | null>;
  }): Promise<AgentAppVisualSnapshot> {
    const bindings = await this.getAppBindings(input.appId);
    const otherDataSources = await this.projectService.getNocodeOtherDataSources(input.appId);
    const index = readAgentAppPlanStorageIndex({
      meta: input.meta,
      body: input.body,
      bindings,
      pageBodies: input.pageBodies,
      otherDataSources,
    });
    return buildAgentDashboardVisualSnapshot(index.pages.map(toAgentAppPlanPage));
  }

  async getAppPreview(
    context: AgentGatewayRequestContext,
    input: GetAppPreviewInput,
  ): Promise<AgentAppPreviewResult> {
    const appId = String(input.appId || "").trim();
    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const meta = await this.projectService.getNocodeMeta(appId);
    if (!meta) {
      throw new AgentGatewayError("APP_NOT_FOUND", "应用不存在。");
    }
    const body = await this.projectService.getNocodeBody(appId);
    const bindings = await this.getAppBindings(appId);
    const pageNodes = this.flattenStructure(body.structure || [])
      .filter(node => node.type === "page");
    const pageBodies: Record<string, ProjectBody | null> = {};
    for (const node of pageNodes) {
      pageBodies[String(node.id)] = await this.projectService
        .getProjectBody(appId, node.id)
        .catch(() => null);
    }
    const index = readAgentAppPlanStorageIndex({ meta, body, bindings, pageBodies });
    const requestedKey = String(input.pageKey || "").trim();
    const page = requestedKey
      ? index.pages.find(item => item.key === requestedKey || item.pageId === requestedKey)
      : index.pages.find(item => item.key === index.homePageKey) || index.pages[0];
    if (!page) {
      if (requestedKey) {
        throw new AgentGatewayError(
          "APP_PREVIEW_PAGE_NOT_FOUND",
          `页面 ${requestedKey} 不存在；可用 get_app_summary({ appId, includePlan: true }) 查看 plan.pages[].key。`,
        );
      }
      return {
        appId,
        previewUrl: "",
        expiresAt: 0,
        viewport: input.viewport === "mobile" ? "mobile" : "desktop",
        screens: [],
        warnings: ["应用没有可预览的页面（纯表单应用可改用 get_app_summary 查看结构和字段）。"],
      };
    }

    const formKeyByTableUID = new Map(index.forms.map(form => [form.tableUID, form.key]));
    const blocks = this.buildAppPreviewBlocks(pageBodies[page.pageId] || null, formKeyByTableUID);
    const warnings: string[] = [];
    if (meta.buildState === "failed") {
      const latest = (await this.runService.listRuns({ appId, limit: 1 }))[0];
      warnings.push(latest?.error?.message || "应用构建失败。");
    }
    if (!blocks.length) {
      warnings.push("页面没有可预览内容。");
    }

    const viewport = input.viewport === "mobile" ? "mobile" : "desktop";
    const ttlSeconds = Math.min(3600, Math.max(60, Math.floor(Number(input.ttlSeconds) || 900)));
    const token = `apv_${unique(24)}`;
    const expiresAt = Date.now() + ttlSeconds * 1000;
    this.pruneAppPreviewLinks();
    this.appPreviewLinks.set(token, {
      appId,
      pageId: page.pageId,
      accountId: context.principalAccountId,
      expiresAt,
    });

    const capture = input.capture
      ? await this.captureAppPreview(context, appId, page.pageId, viewport, warnings)
      : undefined;

    return {
      appId,
      previewUrl: getPreviewUrl(appId, page.pageId, token, viewport, context.publicBaseUrl),
      expiresAt,
      viewport,
      screens: [{
        pageKey: page.key,
        name: page.name,
        type: page.template,
        blocks,
      }],
      ...(capture ? { capture } : {}),
      warnings,
    };
  }

  private async captureAppPreview(
    context: AgentGatewayRequestContext,
    appId: string,
    pageId: string,
    viewport: "desktop" | "mobile",
    warnings: string[],
  ): Promise<AgentAppPreviewCapture | undefined> {
    if (!this.previewCapture) {
      warnings.push("当前运行环境不支持预览截图。");
      return undefined;
    }
    const renderToken = `apr_${unique(24)}`;
    const expiresAt = Date.now() + APP_PREVIEW_RENDER_TOKEN_TTL_MS;
    this.pruneAppPreviewLinks();
    this.appPreviewLinks.set(renderToken, {
      appId,
      pageId,
      accountId: context.principalAccountId,
      expiresAt,
      render: true,
    });
    try {
      return await this.previewCapture.capture({
        appId,
        pageId,
        renderToken,
        viewport,
      });
    } catch (error) {
      warnings.push(`预览截图失败：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    } finally {
      this.appPreviewLinks.delete(renderToken);
    }
  }

  
  async getAppPreviewViewer(token: string, accountId: string) {
    const { link, normalized } = this.resolveAppPreviewLink(token);
    if (link.render || !accountId || link.accountId !== accountId) {
      throw new AgentGatewayError("APP_PREVIEW_INVALID", "预览地址无效，请重新调用 get_app_preview 获取。");
    }
    if (link.expiresAt <= Date.now()) {
      this.appPreviewLinks.delete(normalized);
      throw new AgentGatewayError("APP_PREVIEW_EXPIRED", "预览地址已过期，请重新调用 get_app_preview 获取。");
    }
    return await this.readAppPreviewPayload(link);
  }

  
  async getAppPreviewRenderView(token: string) {
    const { link, normalized } = this.resolveAppPreviewLink(token);
    if (!link.render) {
      throw new AgentGatewayError("APP_PREVIEW_INVALID", "渲染令牌无效，请重新调用 get_app_preview 获取截图。");
    }
    if (link.expiresAt <= Date.now()) {
      this.appPreviewLinks.delete(normalized);
      throw new AgentGatewayError("APP_PREVIEW_EXPIRED", "渲染令牌已过期，请重新调用 get_app_preview 获取截图。");
    }
    return await this.readAppPreviewPayload(link);
  }

  private resolveAppPreviewLink(token: string): {
    link: AgentAppPreviewLink;
    normalized: string;
  } {
    const normalized = String(token || "").trim();
    const link = normalized ? this.appPreviewLinks.get(normalized) : undefined;
    if (!link) {
      throw new AgentGatewayError("APP_PREVIEW_INVALID", "预览地址无效，请重新调用 get_app_preview 获取。");
    }
    this.pruneAppPreviewLinks();
    return { link, normalized };
  }

  private async readAppPreviewPayload(link: AgentAppPreviewLink) {
    const payload = await this.projectService.getNocodeProject(
      PublishCategory.PAGE,
      link.appId,
      link.pageId,
      true,
    );
    if (!payload) {
      throw new AgentGatewayError("APP_PREVIEW_PAGE_NOT_FOUND", "预览页面已不存在，请重新获取预览地址。");
    }
    return payload;
  }

  private pruneAppPreviewLinks() {
    const now = Date.now();
    for (const [token, link] of this.appPreviewLinks) {
      if (link.expiresAt <= now) this.appPreviewLinks.delete(token);
    }
    while (this.appPreviewLinks.size >= 256) {
      const oldest = this.appPreviewLinks.keys().next().value;
      if (!oldest) break;
      this.appPreviewLinks.delete(oldest);
    }
  }

  private collectSummaryPageWidgets(pageBody: ProjectBody): AgentAppSummaryPageWidget[] {
    const result: AgentAppSummaryPageWidget[] = [];
    const MAX_WIDGETS = 100;
    const visit = (widgets: WidgetSoul[] | undefined) => {
      for (const widget of widgets || []) {
        if (result.length >= MAX_WIDGETS) return;
        const uid = String(widget?.uid || "");
        if (!widget?.type || !uid) continue;
        const formTable = widget.options?.["form-table"];
        const tableBinding = Array.isArray(formTable)
          ? formTable[0] as { uid?: unknown } | undefined
          : undefined;
        const tableUID = Array.isArray(tableBinding?.uid) ? String(tableBinding.uid[1] || "") : "";
        result.push({
          uid,
          type: widget.type,
          name: String(widget.name || ""),
          ...(tableUID ? { tableUID } : {}),
          ...(widget.type === FormWidgetType.VIEW_TABLE
            ? { viewReadable: (widget.options?.["table-permission-mode"] || "form") === "all" }
            : {}),
        });
        visit(widget.widgets);
      }
    };
    for (const board of pageBody.boards || []) visit(board.widgets);
    return result;
  }

  private buildAppPreviewBlocks(
    pageBody: ProjectBody | null,
    formKeyByTableUID: Map<string, string>,
  ): AgentAppPreviewBlock[] {
    const blocks: AgentAppPreviewBlock[] = [];
    const MAX_BLOCKS = 50;
    const visit = (widgets: WidgetSoul[] | undefined) => {
      for (const widget of widgets || []) {
        if (blocks.length >= MAX_BLOCKS) return;
        if (!widget?.type) continue;
        if (widget.type === "widget.form.table" || widget.type === "widget.form.form") {
          const formTable = widget.options?.["form-table"];
          const tableBinding = Array.isArray(formTable)
            ? formTable[0] as { uid?: unknown } | undefined
            : undefined;
          const tableUID = Array.isArray(tableBinding?.uid) ? String(tableBinding.uid[1] || "") : "";
          const formKey = formKeyByTableUID.get(tableUID);
          blocks.push({
            type: widget.type === "widget.form.form" ? "form" : "table",
            title: String(widget.name || ""),
            ...(formKey ? { formKey } : {}),
          });
        } else {
          blocks.push({
            type: widget.type.replace(/^widget\./, ""),
            title: String(widget.name || widget.type),
          });
        }
        visit(widget.widgets);
      }
    };
    for (const board of pageBody?.boards || []) visit(board.widgets);
    return blocks;
  }

  private buildSummaryFormDetails(input: {
    plan: AgentAppPlan;
    index: AgentAppPlanStorageIndex;
    processes: Record<string, NocodeProcess | undefined>;
  }): { details: AgentAppSummaryFormDetail[]; truncated: boolean } {
    const MAX_SUMMARY_FIELDS = 200;
    let fieldCount = 0;
    let truncated = false;
    const toField = (
      field: AgentAppPlan["forms"][number]["fields"][number],
    ): AgentAppSummaryField | undefined => {
      if (fieldCount >= MAX_SUMMARY_FIELDS) {
        truncated = true;
        return undefined;
      }
      fieldCount += 1;
      const children = field.children
        ?.map(child => toField(child))
        .filter((child): child is AgentAppSummaryField => Boolean(child));
      return {
        key: field.key,
        name: field.name,
        widgetType: field.widgetType,
        required: Boolean(field.required),
        ...(field.description ? { description: field.description } : {}),
        ...(children?.length ? { children } : {}),
      };
    };
    const tableUIDByFormKey = new Map(input.index.forms.map(form => [form.key, form.tableUID]));
    const details = input.plan.forms.map(form => {
      const process = input.processes[tableUIDByFormKey.get(form.key) || ""];
      const enabled = Boolean(process?.enabled);
      const version = Number(process?.version || 1);
      const workingVersion = getProcessWorkingVersion(process);
      const draftVersion = enabled && workingVersion && workingVersion !== version
        ? workingVersion
        : undefined;
      const versionStatus = process?.versionStatusByVersion as Record<string, string> | undefined;
      const status = String(
        versionStatus?.[`v${version}`] || (enabled ? "enabled" : "designing"),
      );
      return {
        key: form.key,
        name: form.name,
        ...(form.group ? { group: form.group } : {}),
        fields: form.fields
          .map(field => toField(field))
          .filter((field): field is AgentAppSummaryField => Boolean(field)),
        views: (form.views || []).map(view => ({
          key: view.key,
          name: view.name,
          type: view.type,
          ...(view.columns?.length ? { columns: view.columns } : {}),
          ...(view.hiddenColumns?.length ? { hiddenColumns: view.hiddenColumns } : {}),
          ...(view.filters ? { filters: view.filters } : {}),
        })),
        flows: (input.plan.flows || [])
          .filter(flow => flow.formKey === form.key)
          .map(flow => ({
            key: flow.key,
            name: flow.name || flow.key,
            trigger: flow.trigger.type,
            enabled,
            version,
            status,
            ...(draftVersion ? { draftVersion } : {}),
          })),
      };
    });
    return { details, truncated };
  }

  private async readRuntimeSummary(
    appId: string,
  ): Promise<AgentAppSummary["runtime"] | undefined> {
    const runs = await this.runService.listRuns({ appId, limit: 20 });
    const run = runs.find(item => (
      item.status === AGENT_RUN_STATUS.COMPLETED
      && (item.resultSummary as { operation?: string } | null)?.operation === "validate_runtime"
    ));
    if (!run) return undefined;
    const summary = (run.resultSummary || {}) as Record<string, unknown>;
    const readiness = this.normalizeSummaryReadiness(summary.readiness);
    const checkSummary = summary.checkSummary as NonNullable<AgentAppSummary["runtime"]>["checks"];
    const coverageSummary = summary.coverageSummary as NonNullable<
      AgentAppSummary["runtime"]
    >["coverage"];
    return {
      lastVerifyRunId: run.id,
      readiness,
      lastVerifiedAt: run.completedAt || null,
      ...(checkSummary ? { checks: checkSummary } : {}),
      ...(coverageSummary ? { coverage: coverageSummary } : {}),
    };
  }

  private normalizeSummaryReadiness(value: unknown): Exclude<AgentAppSummaryReadiness, "unknown"> {
    return value === "ready" || value === "ready_with_warnings" || value === "not_ready"
      ? value
      : "not_ready";
  }

  private buildCurrentStoragePlan(input: {
    meta: NocodeMeta;
    body: NocodeBody;
    bindings: Record<string, string>;
    pageBodies: Record<string, ProjectBody | null>;
    otherDataSources?: OtherDataSource[];
    warnings: string[];
  }): AgentAppPlan {
    const index = readAgentAppPlanStorageIndex(input);
    const plan = buildAgentAppPlanFromStorageIndex(index);
    const flowKeysByFlowId: Record<string, string> = {};
    for (const [key, flowId] of Object.entries(input.bindings)) {
      if (key.startsWith("flow:")) flowKeysByFlowId[flowId] = key.slice("flow:".length);
    }
    const read = readAgentAppPlanFlows({
      body: input.body,
      forms: index.forms,
      flowKeysByFlowId,
    });
    for (const flowId of read.unsupportedFlowIds) {
      input.warnings.push(`流程 ${flowId} 包含 Plan DSL 不支持的结构，未包含在当前 Plan 中。`);
    }
    return read.flows.length ? { ...plan, flows: read.flows } : plan;
  }
}
