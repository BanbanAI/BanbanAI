import { Injectable, Logger } from "@nestjs/common";
import {
  AGENT_RUN_STATUS,
  AGENT_RUNTIME_CHECK_CATEGORIES,
  type AgentGatewayRequestContext,
  type AgentRuntimeCheckCategory,
} from "@common/types/agentGateway";
import {
  FormWidgetType,
  ViewActionBehaviorType,
  type NocodeBody,
  type NocodeFormData,
  type ViewSetting,
} from "@common/types/nocode";
import {
  ProcessNodeType,
  ProcessVersionStatus,
  type FieldUID,
  type NocodeProcess,
  type ProjectBody,
  type Table,
  type TableUID,
  type WidgetSoul,
} from "@common/types/project";
import { FormDataStage, SystemField } from "@common/types/system-field";
import { getUUIDSystemField, isBuiltinField } from "@common/utils/connection";
import {
  AGENT_APP_PLAN_LIMITS,
  type AgentAppPlan,
  type AgentAppPlanRequirementTarget,
  type AgentAppPlanStorageField,
  type AgentAppPlanStorageForm,
  type AgentAppPlanStoragePage,
  type AgentFlowNode,
  type NormalizedAgentDashboardBlock,
  flattenAgentDashboardBlocks,
  getAgentDashboardChartCapability,
  isAgentAppPlanDataWidgetType,
  resolveMetricFormat,
} from "@common/utils/agentAppPlan";
import type { Account } from "@common/types/account";
import {
  collectTableFormulaFields as collectFormulaFields,
  getFormulaStr,
  isTableFormulaField as isFormulaField,
  rowsDefaultValueCalculation,
} from "@common/utils/formula";
import type { CopiedNocodeInternalIdMaps } from "../project/copy-nocode-internal-id-map";
import { ProjectService } from "../project/project.services";
import { FormDataService } from "../formData/form-data.service";
import { RequestStorage } from "../../middleware/request.middleware";
import {
  AgentAppBuilderService,
  type AgentAppPlanSnapshot,
} from "./agent-app-builder.service";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentAppReferenceValueService } from "./agent-app-reference-value.service";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentRunService } from "./agent-run.service";
import { AgentWriteCapabilityService } from "./agent-write-capability.service";
import { simulateAgentFlowDryRun } from "./agent-flow-dry-run";
import {
  AGENT_RUNTIME_VERIFY_MODE,
  type AgentRuntimeVerifyMode,
} from "./agent-runtime-verify.constants";

export { AGENT_RUNTIME_VERIFY_MODE };
export type { AgentRuntimeVerifyMode };

export type AgentRuntimeCheckStatus = "passed" | "failed" | "skipped" | "blocked";
export type AgentRuntimeReadiness = "ready" | "ready_with_warnings" | "not_ready";

export type AgentRuntimeSkipReason =
  | "sample_missing"
  | "not_applicable"
  | "mode_read_only"
  | "config_disabled"
  | "isolated_related_unavailable";

export type AgentRuntimeCheck = {
  id: string;
  category: AgentRuntimeCheckCategory;
  status: AgentRuntimeCheckStatus;
  message: string;
  evidence?: Record<string, unknown>;
  hint?: string;
  
  skippedReason?: AgentRuntimeSkipReason;
};

export type AgentRuntimeNoteCode =
  | "DASHBOARD_EMPTY_DATA"
  | "DASHBOARD_TITLE_TOO_LONG"
  | "DASHBOARD_DIMENSION_CARDINALITY"
  | "DASHBOARD_PERCENT_FORMAT";


export type AgentRuntimeNote = {
  id: string;
  category: AgentRuntimeCheckCategory;
  code: AgentRuntimeNoteCode;
  message: string;
  hint: string;
  evidence?: Record<string, unknown>;
};

export type AgentRuntimeVerifyInput = {
  appId: string;
  mode?: AgentRuntimeVerifyMode;
  checks?: AgentRuntimeCheckCategory[];
  samples?: Record<string, Record<string, unknown> | Array<Record<string, unknown>>>;
  requirements?: string[];
  cleanup?: boolean;
  simulate?: boolean;
};

export type AgentRuntimeVerifyOutput = {
  appId: string;
  runId: string;
  readiness: AgentRuntimeReadiness;
  summary: {
    passed: number;
    failed: number;
    skipped: number;
    blocked: number;
  };
  checks: AgentRuntimeCheck[];
  notes: AgentRuntimeNote[];
  coverage: {
    requirements: Array<{
      key: string;
      status: "covered" | "partial" | "unverified" | "uncovered";
      reason?: string;
      hint?: string;
    }>;
    summary: { covered: number; partial: number; unverified: number; uncovered: number };
  };
  samples: {
    mode: AgentRuntimeVerifyMode;
    rowsCreated: number;
    recordUuids: string[];
    cleanedUp: boolean;
  };
  isolated?: { appId: string; removed: boolean };
  nextActions: string[];
  warnings: string[];
};

type RuntimeTarget = {
  appId: string;
  sourceAppId: string;
  isolated: boolean;
  source: AgentAppPlanSnapshot;
  body: NocodeBody;
  pageBodies: Record<string, ProjectBody | null>;
  idMaps?: CopiedNocodeInternalIdMaps;
  mapUid(uid: string): string;
  mapPageId(pageId: string): string;
};

type SampleRow = {
  rowIndex: number;
  preparedRow: Record<string, unknown>;
  expectations: Array<{ fieldKey: string; fieldId: string; expected: unknown }>;
  unknownKeys: string[];
  missingRequired: string[];
  subTableRows: number;
};

type SampleWriteRecord = {
  formKey: string;
  appId: string;
  tableId: string;
  recordUuids: string[];
};


type IsolatedRelatedCopyResult = {
  copiedRows: number;
  copiedTables: number;
  skipped?: {
    fields: string[];
    reason: "cross_app_relation" | "copy_failed";
    message?: string;
  };
};

const SAMPLE_FORM_LIMIT = 20;
const SAMPLE_ROW_LIMIT = 20;
const RELATED_STUB_MAX_ROWS = 200;
const RELATED_STUB_MAX_DEPTH = 3;


const TITLE_BOARD_WIDTH_PX = 1280;
const TITLE_CHAR_WIDTH_PX = 14;
const TITLE_HORIZONTAL_PADDING_PX = 16;
const PIE_MAX_DIMENSION_VALUES = 12;
const AXIS_MAX_DIMENSION_VALUES = 30;
const DIMENSION_SAMPLE_ROW_LIMIT = 5000;
const PERCENT_SAMPLE_LIMIT = 20;

type DashboardDataProbe = {
  
  countRows(formKey: string): Promise<number | null>;
  distinctCount(formKey: string, fieldKey: string): Promise<number | null>;
  sampleValues(formKey: string, fieldKey: string, limit: number): Promise<number[] | null>;
};
const CHECK_CATEGORY_ORDER = new Map(
  AGENT_RUNTIME_CHECK_CATEGORIES.map((category, index) => [category, index]),
);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
);

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizeMode = (value: unknown): AgentRuntimeVerifyMode => {
  if (value === AGENT_RUNTIME_VERIFY_MODE.IN_PLACE
    || value === AGENT_RUNTIME_VERIFY_MODE.READ_ONLY) {
    return value;
  }
  return AGENT_RUNTIME_VERIFY_MODE.ISOLATED;
};

const normalizeCheckCategories = (value: unknown): Set<AgentRuntimeCheckCategory> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new AgentGatewayError("PLAN_SCHEMA_INVALID", "checks 必须是字符串数组。");
  }
  const result = new Set<AgentRuntimeCheckCategory>();
  for (const item of value) {
    const category = normalizeText(item) as AgentRuntimeCheckCategory;
    if (!CHECK_CATEGORY_ORDER.has(category)) {
      throw new AgentGatewayError("PLAN_SCHEMA_INVALID", `未知的检查类别：${String(item)}`, {
        details: { category: String(item) },
      });
    }
    result.add(category);
  }
  return result;
};

const normalizeSamples = (
  value: unknown,
): Record<string, Array<Record<string, unknown>>> => {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) {
    throw new AgentGatewayError("PLAN_SCHEMA_INVALID", "samples 必须是按表单 key 组织的对象。");
  }
  const entries = Object.entries(value);
  if (entries.length > SAMPLE_FORM_LIMIT) {
    throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", `单次最多提供 ${SAMPLE_FORM_LIMIT} 个表单样例。`);
  }
  const result: Record<string, Array<Record<string, unknown>>> = {};
  for (const [formKey, sample] of entries) {
    if (Array.isArray(sample)) {
      if (sample.length > SAMPLE_ROW_LIMIT) {
        throw new AgentGatewayError("BATCH_LIMIT_EXCEEDED", `表单 ${formKey} 的样例行数超过上限。`, {
          details: { formKey, limit: SAMPLE_ROW_LIMIT },
        });
      }
      result[formKey] = sample.map((row, index) => {
        if (!isRecord(row)) {
          throw new AgentGatewayError(
            "PLAN_SCHEMA_INVALID",
            `samples.${formKey}[${index}] 必须是对象。`,
          );
        }
        return row;
      });
    } else if (isRecord(sample)) {
      result[formKey] = [sample];
    } else {
      throw new AgentGatewayError(
        "PLAN_SCHEMA_INVALID",
        `samples.${formKey} 必须是对象或对象数组。`,
      );
    }
  }
  return result;
};

const findStorageField = (
  fields: AgentAppPlanStorageField[],
  key: string,
): AgentAppPlanStorageField | undefined => fields.find(field => field.key === key);

const findPlanField = (
  form: AgentAppPlan["forms"][number],
  key: string,
): AgentAppPlan["forms"][number]["fields"][number] | undefined => {
  for (const field of form.fields) {
    if (field.key === key) return field;
    const nested = field.children?.length ? findPlanField(
      { ...form, fields: field.children },
      key,
    ) : undefined;
    if (nested) return nested;
  }
  return undefined;
};

const toComparable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(item => toComparable(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, toComparable(item)]),
    );
  }
  return value;
};

const valuesEqual = (actual: unknown, expected: unknown): boolean => {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) < 1e-9;
  }
  if (typeof actual === "number" && typeof expected === "string" && expected.trim() !== "") {
    const parsed = Number(expected);
    return Number.isFinite(parsed) && Math.abs(actual - parsed) < 1e-9;
  }
  if (typeof actual === "string" && typeof expected === "number" && actual.trim() !== "") {
    const parsed = Number(actual);
    return Number.isFinite(parsed) && Math.abs(parsed - expected) < 1e-9;
  }
  return JSON.stringify(toComparable(actual)) === JSON.stringify(toComparable(expected));
};

const collectApprovalNodes = (nodes: AgentFlowNode[]): AgentFlowNode[] => {
  const result: AgentFlowNode[] = [];
  for (const node of nodes || []) {
    if (node.type === "approval") result.push(node);
    for (const branch of node.branches || []) {
      result.push(...collectApprovalNodes(branch.nodes || []));
    }
  }
  return result;
};

const describeWidgetValue = (value: unknown): string => {
  if (typeof value === "object") return JSON.stringify(value);
  return String(value ?? "");
};

@Injectable()
export class AgentAppRuntimeVerifierService {
  private readonly logger = new Logger(AgentAppRuntimeVerifierService.name);

  constructor(
    private readonly projectService: ProjectService,
    private readonly builder: AgentAppBuilderService,
    private readonly writeCapability: AgentWriteCapabilityService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly runService: AgentRunService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly formDataService: FormDataService,
    private readonly referenceValue: AgentAppReferenceValueService,
  ) {}

  async validateAppRuntime(
    context: AgentGatewayRequestContext,
    input: AgentRuntimeVerifyInput,
  ): Promise<AgentRuntimeVerifyOutput> {
    const appId = normalizeText(input.appId);
    if (!appId) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "缺少应用 ID。");
    }
    const mode = normalizeMode(input.mode);
    const requested = normalizeCheckCategories(input.checks);
    const samples = normalizeSamples(input.samples);
    const simulate = input.simulate !== false;
    const shouldCleanup = input.cleanup !== false;
    const requestedRequirements = Array.isArray(input.requirements)
      ? input.requirements.map(item => normalizeText(item)).filter(Boolean)
      : undefined;

    await this.appPermission.assertCanEditApp(context.principalAccountId, appId);
    const run = await this.runService.createVerifyRun({
      token: context,
      appId,
      requestSummary: {
        tool: "validate_app_runtime",
        operation: "validate_runtime",
        appId,
        mode,
        categories: requested ? [...requested] : [...AGENT_RUNTIME_CHECK_CATEGORIES],
        sampleForms: Object.keys(samples),
        sampleRows: Object.values(samples).reduce((sum, rows) => sum + rows.length, 0),
        requirements: requestedRequirements || [],
        cleanup: shouldCleanup,
        simulate,
      },
    });

    const startedAt = Date.now();
    const sampleWrites: SampleWriteRecord[] = [];
    let isolated: { appId: string } | undefined;
    let isolatedRemoved = false;
    let cleanupDone = false;
    try {
      const source = await this.builder.readAppPlanSnapshot(appId);
      const target = await this.createTarget(run.id, source, mode);
      if (target.isolated) isolated = { appId: target.appId };

      const { checks, notes } = await this.collectChecks({
        context,
        target,
        samples,
        requested,
        mode,
        simulate,
        sampleWrites,
        runId: run.id,
      });
      const coverage = this.buildCoverage(source.plan, checks, requestedRequirements);
      const summary = this.summarizeChecks(checks);
      const warnings = [...source.warnings];
      const readiness = this.resolveReadiness(checks, summary, coverage.summary);
      const nextActions = this.buildNextActions(checks, notes);
      const cleaned = shouldCleanup && sampleWrites.length && mode !== AGENT_RUNTIME_VERIFY_MODE.ISOLATED
        ? await this.cleanupSamples(context, sampleWrites)
        : { cleanedUp: sampleWrites.length === 0, warnings: [] as string[] };
      cleanupDone = cleaned.cleanedUp;
      warnings.push(...cleaned.warnings);
      if (isolated) {
        isolatedRemoved = await this.removeIsolatedCopy(isolated.appId);
      }
      
      const samplesSummary = this.buildSamplesSummary(
        mode,
        sampleWrites,
        isolated ? isolatedRemoved : cleaned.cleanedUp,
      );
      const output: AgentRuntimeVerifyOutput = {
        appId,
        runId: run.id,
        readiness,
        summary,
        checks,
        notes,
        coverage,
        samples: samplesSummary,
        ...(isolated ? { isolated: { appId: isolated.appId, removed: isolatedRemoved } } : {}),
        nextActions,
        warnings,
      };

      await this.runService.completeReadRun(run, {
        status: AGENT_RUN_STATUS.COMPLETED,
        resultSummary: {
          operation: "validate_runtime",
          status: "ok",
          appId,
          mode,
          readiness,
          checkSummary: summary,
          coverageSummary: coverage.summary,
          checks,
          notes,
          nextActions,
          samples: output.samples,
          warnings,
          durationMs: Date.now() - startedAt,
        },
        events: this.buildVerifyEvents(run, {
          status: "completed",
          readiness,
          summary,
          notes: notes.length,
          startedAt,
          durationMs: Date.now() - startedAt,
        }),
      });
      return output;
    } catch (error) {
      const code = error instanceof AgentGatewayError
        ? error.code
        : "RUNTIME_VERIFY_FAILED";
      const message = error instanceof Error ? error.message : "运行时验证失败。";
      await this.runService.completeReadRun(run, {
        status: AGENT_RUN_STATUS.FAILED,
        resultSummary: {
          operation: "validate_runtime",
          status: "failed",
          appId,
          mode,
          readiness: "not_ready",
          error: { code, message },
          durationMs: Date.now() - startedAt,
        },
        error: { code, message, retryable: false },
      }).catch(() => undefined);
      throw error;
    } finally {
      // cleanup=false 表示用户要求保留样例行，只在请求清理时兜底。
      if (shouldCleanup && !cleanupDone && sampleWrites.length && !isolated) {
        await this.cleanupSamples(context, sampleWrites).catch(() => undefined);
      }
      if (isolated && !isolatedRemoved) {
        await this.removeIsolatedCopy(isolated.appId);
      }
    }
  }

  private async createTarget(
    runId: string,
    source: AgentAppPlanSnapshot,
    mode: AgentRuntimeVerifyMode,
  ): Promise<RuntimeTarget> {
    if (mode !== AGENT_RUNTIME_VERIFY_MODE.ISOLATED) {
      return {
        appId: source.meta.id,
        sourceAppId: source.meta.id,
        isolated: false,
        source,
        body: source.body,
        pageBodies: source.pageBodies,
        mapUid: uid => uid,
        mapPageId: pageId => pageId,
      };
    }

    const { meta, idMaps } = await this.projectService.copyNocodeWithIdMaps(
      source.meta.id,
      "",
      false,
    );
    const copyId = String(meta?.id || "");
    if (!copyId) {
      throw new AgentGatewayError("RUNTIME_VERIFY_FAILED", "隔离副本创建失败。");
    }
    try {
      const copyMeta = await this.projectService.getNocodeMeta(copyId);
      if (copyMeta) {
        copyMeta.buildState = "building";
        copyMeta.buildRunId = runId;
        await this.projectService.setNocodeMeta(copyMeta);
      }
      const body = await this.projectService.getNocodeBody(copyId);
      const pageBodies: Record<string, ProjectBody | null> = {};
      const pageNodes = this.flattenStructure(body.structure || [])
        .filter(node => node.type === "page");
      await Promise.all(pageNodes.map(async node => {
        pageBodies[String(node.id)] = await this.projectService
          .getProjectBody(copyId, node.id)
          .catch(() => null);
      }));
      return {
        appId: copyId,
        sourceAppId: source.meta.id,
        isolated: true,
        source,
        body,
        pageBodies,
        idMaps,
        mapUid: uid => idMaps?.uidMap?.[uid] || uid,
        mapPageId: pageId => idMaps?.pageIdMap?.[pageId] || pageId,
      };
    } catch (error) {
      await this.removeIsolatedCopy(copyId);
      throw error;
    }
  }

  private async removeIsolatedCopy(appId: string): Promise<boolean> {
    try {
      await this.projectService.purgeNocodeArtifacts(appId);
      return true;
    } catch (error) {
      this.logger.warn(`清理隔离验证副本失败：${appId} ${String(error)}`);
      return false;
    }
  }

  private flattenStructure(structure: NocodeBody["structure"]): NonNullable<NocodeBody["structure"]> {
    return (structure || []).flatMap(node => [
      node,
      ...this.flattenStructure(node.children),
    ]);
  }

  private async collectChecks(input: {
    context: AgentGatewayRequestContext;
    target: RuntimeTarget;
    samples: Record<string, Array<Record<string, unknown>>>;
    requested?: Set<AgentRuntimeCheckCategory>;
    mode: AgentRuntimeVerifyMode;
    simulate: boolean;
    sampleWrites: SampleWriteRecord[];
    runId: string;
  }): Promise<{ checks: AgentRuntimeCheck[]; notes: AgentRuntimeNote[] }> {
    const { target, samples, requested, mode } = input;
    const checks: AgentRuntimeCheck[] = [];
    const notes: AgentRuntimeNote[] = [];
    const wants = (category: AgentRuntimeCheckCategory) => (
      !requested || category === "structure" || requested.has(category)
    );

    if (wants("structure")) {
      checks.push(...this.collectStructureChecks(target));
    }
    if (wants("permission")) {
      checks.push(...this.collectPermissionChecks(target));
    }

    for (const form of target.source.index.forms) {
      const sampleRows = samples[form.key];
      if (wants("required_validation") && sampleRows?.length) {
        checks.push(...this.collectRequiredChecks(target, form, sampleRows));
      } else if (wants("required_validation")) {
        checks.push({
          id: `required_validation.${form.key}`,
          category: "required_validation",
          status: "skipped",
          message: `表单 ${form.name} 没有提供样例，无法核对必填字段。`,
          hint: "在 samples 中提供一行业务样例后重新验证。",
          skippedReason: "sample_missing",
        });
      }
      if (wants("field_semantics")) {
        checks.push(...this.collectFieldSemanticsChecks(target, form));
      }
      if (wants("form_submit") || wants("required_validation") || wants("formula")) {
        checks.push(...await this.collectFormChecks(input, form, sampleRows));
      }
      if (wants("view_query")) {
        checks.push(...this.collectViewChecks(target, form));
      }
    }

    if (wants("flow_trigger") || wants("approval_route")) {
      checks.push(...await this.collectFlowChecks(
        target,
        input.simulate,
        wants,
        samples,
      ));
    }
    if (wants("page_render") || wants("dashboard")) {
      const dataProbe = wants("dashboard")
        ? await this.createDashboardDataProbe(input.context, target)
        : undefined;
      const pageResult = await this.collectPageChecks(target, wants, dataProbe);
      checks.push(...pageResult.checks);
      notes.push(...pageResult.notes);
    }

    const filtered = requested
      ? checks.filter(check => check.category === "structure" || requested.has(check.category))
      : checks;
    filtered.sort((left, right) => (
      (CHECK_CATEGORY_ORDER.get(left.category) ?? 0)
      - (CHECK_CATEGORY_ORDER.get(right.category) ?? 0)
    ));
    return { checks: filtered, notes };
  }

  private collectStructureChecks(target: RuntimeTarget): AgentRuntimeCheck[] {
    const checks: AgentRuntimeCheck[] = [];
    const formData = target.body.formData;
    if (!formData) {
      return [{
        id: "structure.app",
        category: "structure",
        status: "failed",
        message: "应用没有可验证的表单结构。",
        hint: "先调用 create_app 创建表单，再运行 validate_app_runtime。",
      }];
    }

    const tableByUID = new Map((formData.tables || []).map(table => [String(table.uid), table]));
    const formOptions = formData.formOptions || {};
    const views = target.body.views || {};
    for (const form of target.source.index.forms) {
      const tableUID = target.mapUid(form.tableUID);
      const table = tableByUID.get(tableUID);
      const issues: string[] = [];
      if (!table) {
        issues.push(`表单 ${form.key} 的数据表不存在`);
      }
      if (!formOptions[tableUID]?.widget) {
        issues.push(`表单 ${form.key} 缺少表单组件配置`);
      }
      if (table) {
        const fieldByUID = new Map(
          (table.fields || []).map(field => [String(field.uid), field]),
        );
        const widgetIds = new Set<string>();
        const collectWidgets = (items: WidgetSoul[] | undefined) => {
          for (const widget of items || []) {
            if (widget?.uid) widgetIds.add(target.mapUid(String(widget.uid)));
            collectWidgets(widget?.widgets);
          }
        };
        collectWidgets(formOptions[tableUID]?.widget?.widgets);
        for (const field of form.fields) {
          if (!isAgentAppPlanDataWidgetType(field.widgetType)) {
            
            if (!widgetIds.has(target.mapUid(field.widgetId))) {
              issues.push(`交互组件 ${form.key}.${field.key} 不存在`);
            }
            continue;
          }
          const fieldId = target.mapUid(field.fieldId);
          if (!fieldByUID.has(fieldId)) {
            issues.push(`字段 ${form.key}.${field.key} 不存在`);
            continue;
          }
          const relation = field.source?.type === "related-form" ? field.source : undefined;
          if (relation) {
            const relatedForm = target.source.index.forms.find(item => item.key === relation.formKey);
            const relatedTableUID = relatedForm ? target.mapUid(relatedForm.tableUID) : "";
            const relatedTable = relatedTableUID ? tableByUID.get(relatedTableUID) : undefined;
            if (!relatedTable) {
              issues.push(`字段 ${form.key}.${field.key} 的关联表不存在`);
            } else {
              if (!(relatedTable.fields || []).some(item => item.meta?.name === SystemField.DATA_TITLE)) {
                issues.push(`字段 ${form.key}.${field.key} 的关联表缺少数据标题字段`);
              }
              const relatedFieldUIDs = new Set(
                (relatedTable.fields || []).map(item => String(item.uid)),
              );
              for (const condition of relation.filter?.conditions || []) {
                const targetField = relatedForm?.fields.find(item => item.key === condition.fieldKey);
                if (!targetField || !relatedFieldUIDs.has(target.mapUid(targetField.fieldId))) {
                  issues.push(`字段 ${form.key}.${field.key} 的关联筛选字段 ${condition.fieldKey} 不存在`);
                }
              }
            }
          }
          if (!field.children?.length) continue;
          const subTableUID = field.subTableUID ? target.mapUid(field.subTableUID) : "";
          const subTable = subTableUID ? tableByUID.get(subTableUID) : undefined;
          if (!subTable) {
            issues.push(`字段 ${form.key}.${field.key} 的子表不存在`);
            continue;
          }
          const subFieldUIDs = new Set((subTable.fields || []).map(item => String(item.uid)));
          for (const child of field.children) {
            if (!subFieldUIDs.has(target.mapUid(child.fieldId))) {
              issues.push(`子表字段 ${form.key}.${field.key}.${child.key} 不存在`);
            }
          }
        }
      }
      for (const view of form.views) {
        const viewUID = target.mapUid(view.viewUID);
        const found = (views[tableUID] || []).some(item => String(item.uid) === viewUID);
        if (!found) issues.push(`视图 ${form.key}.${view.key} 不存在`);
      }
      checks.push({
        id: `structure.${form.key}`,
        category: "structure",
        status: issues.length ? "failed" : "passed",
        message: issues.length
          ? `表单 ${form.key} 存在缺失引用。`
          : `表单 ${form.key} 的字段、视图引用完整。`,
        ...(issues.length
          ? {
            evidence: { issues },
            hint: "检查字段/子表/视图是否被删除后重新生成应用结构。",
          }
          : {}),
      });
    }
    return checks;
  }

  private collectPermissionChecks(target: RuntimeTarget): AgentRuntimeCheck[] {
    return target.source.index.forms.map(form => ({
      id: `permission.${form.key}.create`,
      category: "permission" as const,
      status: "passed" as const,
      message: `当前账号可编辑表单 ${form.name}。`,
      evidence: { formKey: form.key, appId: target.sourceAppId },
    }));
  }

  private collectRequiredChecks(
    target: RuntimeTarget,
    form: AgentAppPlanStorageForm,
    sampleRows: Array<Record<string, unknown>>,
  ): AgentRuntimeCheck[] {
    const declaredRequiredFields = form.fields.filter(field => (
      (field.required || field.requiredRule) && !field.children?.length
    ));
    const requiredFields = declaredRequiredFields.filter(field => field.required);
    if (!declaredRequiredFields.length) {
      return [{
        id: `required_validation.${form.key}`,
        category: "required_validation",
        status: "skipped",
        message: `表单 ${form.name} 没有声明必填字段。`,
        skippedReason: "not_applicable",
      }];
    }
    const missing = new Set<string>();
    for (const sample of sampleRows) {
      for (const field of requiredFields) {
        const value = sample[field.key];
        if (value === undefined || value === null || value === "") {
          missing.add(field.key);
        }
      }
    }
    if (missing.size) {
      return [{
        id: `required_validation.${form.key}`,
        category: "required_validation",
        status: "failed",
        message: `样例缺少必填字段：${[...missing].join("、")}。`,
        evidence: { formKey: form.key, missingFields: [...missing] },
        hint: "在 samples 中补齐必填字段后重新验证。",
      }];
    }
    const table = (target.body.formData?.tables || [])
      .find(item => item.uid === target.mapUid(form.tableUID));
    const notEnforced = declaredRequiredFields.filter(field => {
      const targetField = table?.fields?.find(item => item.uid === target.mapUid(field.fieldId));
      const extra = targetField?.meta?.extra as Record<string, unknown> | undefined;
      if (!extra) return true;
      if (field.required) {
        return !extra.isRequired && extra.requiredMode !== "on";
      }
      return extra.requiredMode !== "condition" && !extra.requiredRule;
    });
    if (notEnforced.length) {
      return [{
        id: `required_validation.${form.key}`,
        category: "required_validation",
        status: "failed",
        message: `必填声明未落到表单控件：${notEnforced.map(field => field.key).join("、")}。`,
        evidence: { formKey: form.key, fields: notEnforced.map(field => field.key) },
        hint: "用 update_app 重新写入这些字段的 required 属性。",
      }];
    }
    return [{
      id: `required_validation.${form.key}`,
      category: "required_validation",
      status: "passed",
      message: requiredFields.length
        ? `样例包含全部 ${requiredFields.length} 个必填字段。`
        : "条件必填字段已声明。",
      evidence: {
        formKey: form.key,
        requiredCount: requiredFields.length,
        conditionalCount: declaredRequiredFields.length - requiredFields.length,
      },
    }];
  }

  private collectFieldSemanticsChecks(
    target: RuntimeTarget,
    form: AgentAppPlanStorageForm,
  ): AgentRuntimeCheck[] {
    const tableUID = target.mapUid(form.tableUID);
    const widgets = new Map<string, WidgetSoul>();
    const visitWidgets = (items: WidgetSoul[] | undefined) => {
      for (const widget of items || []) {
        if (widget?.uid) widgets.set(String(widget.uid), widget);
        visitWidgets(widget?.widgets);
      }
    };
    visitWidgets(target.body.formData?.formOptions?.[tableUID]?.widget?.widgets);

    const issues: string[] = [];
    let declared = 0;
    const visitFields = (fields: AgentAppPlanStorageField[]) => {
      for (const field of fields) {
        const options = (widgets.get(target.mapUid(field.widgetId))?.options || {}) as Record<string, unknown>;
        if (field.unique) {
          declared += 1;
          const enforced = field.unique === "global"
            ? options["global-unique"] === true
            : options.unique === true;
          if (!enforced) issues.push(`字段 ${field.key} 的唯一约束未落地`);
        }
        if (field.readonly) {
          declared += 1;
          const enforced = options["readonly-mode"] === "on" || options["is-readonly"] === true;
          if (!enforced) issues.push(`字段 ${field.key} 的只读状态未落地`);
        }
        if (field.hidden) {
          declared += 1;
          if (options["is-hidden"] !== true) issues.push(`字段 ${field.key} 的隐藏状态未落地`);
        }
        if (field.requiredRule) {
          declared += 1;
          const rule = options["field-required"] as { conditions?: unknown[] } | undefined;
          if (options["required-mode"] !== "condition" || !rule?.conditions?.length) {
            issues.push(`字段 ${field.key} 的条件必填未落地`);
          }
        }
        if (field.validation) {
          declared += 1;
          const validation = field.validation;
          if (validation.pattern && options["validation-format"] !== validation.pattern) {
            issues.push(`字段 ${field.key} 的文本格式校验未落地`);
          }
          if (
            (validation.minLength !== undefined || validation.maxLength !== undefined)
            && (options["word-count"] !== true || !Array.isArray(options["word-count-range"]))
          ) {
            issues.push(`字段 ${field.key} 的长度校验未落地`);
          }
          if (
            (validation.min !== undefined || validation.max !== undefined)
            && (options["number-range"] !== true || !Array.isArray(options.range))
          ) {
            issues.push(`字段 ${field.key} 的数值范围校验未落地`);
          }
        }
        if (field.children?.length) visitFields(field.children);
      }
    };
    visitFields(form.fields);
    if (!declared) return [];

    return [{
      id: `field_semantics.${form.key}`,
      category: "field_semantics",
      status: issues.length ? "failed" : "passed",
      message: issues.length
        ? `表单 ${form.name} 的字段语义未完全落地。`
        : `表单 ${form.name} 的字段语义已落地。`,
      evidence: issues.length
        ? { formKey: form.key, issues }
        : { formKey: form.key, declaredCount: declared },
      ...(issues.length
        ? { hint: "用 update_app 重新写入这些字段的语义属性。" }
        : {}),
    }];
  }

  private hasFormulaFields(form: AgentAppPlanStorageForm): boolean {
    const visit = (fields: AgentAppPlanStorageField[]): boolean => fields.some(field => (
      field.widgetType === "widget.form.autoCompute"
      && !field.quickCompute
      && Boolean(field.formula || field.compiledFormula)
    ) || visit(field.children || []));
    return visit(form.fields);
  }

  private async collectFormChecks(
    input: {
      context: AgentGatewayRequestContext;
      target: RuntimeTarget;
      mode: AgentRuntimeVerifyMode;
      sampleWrites: SampleWriteRecord[];
      runId: string;
      samples: Record<string, Array<Record<string, unknown>>>;
    },
    form: AgentAppPlanStorageForm,
    sampleRows: Array<Record<string, unknown>> | undefined,
  ): Promise<AgentRuntimeCheck[]> {
    const { target, mode } = input;
    const checks: AgentRuntimeCheck[] = [];
    if (!sampleRows?.length) {
      const hasFormulaFields = this.hasFormulaFields(form);
      for (const category of ["form_submit", "formula"] as const) {
        const notApplicable = category === "formula" && !hasFormulaFields;
        checks.push({
          id: `${category}.${form.key}`,
          category,
          status: "skipped",
          message: `表单 ${form.name} 没有提供样例，无法执行${category === "formula" ? "公式计算" : "提交"}。`,
          hint: notApplicable
            ? undefined
            : "在 samples 中提供一行业务样例后重新验证。",
          skippedReason: notApplicable ? "not_applicable" : "sample_missing",
        });
      }
      return checks;
    }
    if (mode === AGENT_RUNTIME_VERIFY_MODE.READ_ONLY) {
      checks.push({
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "skipped",
        message: "read_only 模式不写入测试数据。",
        skippedReason: "mode_read_only",
      });
      checks.push({
        id: `formula.${form.key}`,
        category: "formula",
        status: "skipped",
        message: "read_only 模式不计算公式。",
        skippedReason: "mode_read_only",
      });
      return checks;
    }

    const targetTable = (target.body.formData?.tables || [])
      .find(item => item.uid === target.mapUid(form.tableUID));
    if (!targetTable) {
      checks.push({
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "failed",
        message: `表单 ${form.name} 的数据表不存在。`,
        hint: "重新生成应用结构后重试。",
      });
      return checks;
    }

    let samples: SampleRow[];
    try {
      samples = await this.buildSampleRows(target, form, targetTable, sampleRows);
    } catch (error) {
      checks.push({
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "failed",
        message: error instanceof AgentGatewayError
          ? error.message
          : `表单 ${form.name} 的样例无法转换为可写入的行。`,
        evidence: { formKey: form.key, error: String(error) },
        hint: "检查 samples 的结构：子表字段应传对象数组，字段 key 必须来自 get_app_summary.formDetails。",
      });
      return checks;
    }
    const unknownKeys = [...new Set(samples.flatMap(item => item.unknownKeys))];
    if (unknownKeys.length) {
      checks.push({
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "failed",
        message: `样例包含不存在的字段：${unknownKeys.join("、")}。`,
        evidence: { formKey: form.key, unknownKeys },
        hint: "字段 key 必须来自 get_app_summary.formDetails。",
      });
      return checks;
    }

    const formulaFields = collectFormulaFields(target.body.formData as NocodeFormData, targetTable);
    const preparedRows = samples.map(item => item.preparedRow);
    try {
      rowsDefaultValueCalculation(
        preparedRows as unknown as Parameters<typeof rowsDefaultValueCalculation>[0],
        { formulaFields },
        targetTable,
        target.body.formData as NocodeFormData,
      );
    } catch (error) {
      checks.push({
        id: `formula.${form.key}`,
        category: "formula",
        status: "failed",
        message: "公式计算执行失败。",
        evidence: { formKey: form.key, error: String(error) },
        hint: "检查公式语法与引用字段是否存在。",
      });
    }

    checks.push(...this.collectFormulaChecks(form, targetTable, samples, target.mapUid));
    const isolatedRelatedFields = target.isolated
      ? this.findRelatedSampleFields(form, sampleRows)
      : [];
    let relatedCopy: IsolatedRelatedCopyResult | undefined;
    if (isolatedRelatedFields.length) {
      relatedCopy = await this.copyIsolatedRelatedSamples(
        input.context,
        target,
        form,
        targetTable,
        sampleRows,
      );
      if (relatedCopy.skipped) {
        checks.push({
          id: `form_submit.${form.key}`,
          category: "form_submit",
          status: "skipped",
          message: relatedCopy.skipped.reason === "cross_app_relation"
            ? `表单 ${form.name} 的关联字段指向其他应用，isolated 副本无法补齐关联记录，已跳过提交。`
            : `isolated 副本无法补齐关联记录，已跳过表单 ${form.name} 的提交。`,
          evidence: {
            formKey: form.key,
            relatedFields: relatedCopy.skipped.fields,
            reason: relatedCopy.skipped.reason,
            ...(relatedCopy.skipped.message ? { error: relatedCopy.skipped.message } : {}),
          },
          hint: "改用 mode=in_place 或去掉关联字段样例后重新验证。",
          skippedReason: "isolated_related_unavailable",
        });
        return checks;
      }
    }
    checks.push(...await this.submitSample(
      input,
      form,
      targetTable,
      samples,
      relatedCopy,
    ));
    return checks;
  }

  
  private findRelatedSampleFields(
    form: AgentAppPlanStorageForm,
    sampleRows: Array<Record<string, unknown>>,
  ): string[] {
    return form.fields
      .filter(field => field.widgetType === "widget.form.relatedData")
      .map(field => field.key)
      .filter(key => sampleRows.some(row => this.hasNonEmptySampleValue(row?.[key])));
  }

  private hasNonEmptySampleValue(value: unknown): boolean {
    if (Array.isArray(value)) {
      return value.some(item => this.hasNonEmptySampleValue(item));
    }
    if (value === undefined || value === null) return false;
    return String(value).trim() !== "";
  }

  private normalizeRecordIds(value: unknown): string[] {
    const list = Array.isArray(value)
      ? value
      : (value === undefined || value === null ? [] : [value]);
    return list.map(item => String(item).trim()).filter(Boolean);
  }

  
  private async copyIsolatedRelatedSamples(
    context: AgentGatewayRequestContext,
    target: RuntimeTarget,
    form: AgentAppPlanStorageForm,
    table: Table,
    sampleRows: Array<Record<string, unknown>>,
  ): Promise<IsolatedRelatedCopyResult> {
    const relatedFields = this.findRelatedSampleFields(form, sampleRows);
    try {
      const copyFormData = target.body.formData as NocodeFormData;
      const connectionUID = String(copyFormData?.uid || "");
      const pending = new Map<string, Set<string>>();
      const crossAppFields: string[] = [];
      for (const fieldKey of relatedFields) {
        const storageField = findStorageField(form.fields, fieldKey);
        const relatedTableUID = (table.fields || [])
          .find(item => item.uid === target.mapUid(storageField?.fieldId || ""))
          ?.meta?.extra?.relatedTableUID;
        const [relatedConnectionUID, relatedTableID] = Array.isArray(relatedTableUID)
          ? relatedTableUID
          : [];
        if (!relatedTableID || (connectionUID && relatedConnectionUID && relatedConnectionUID !== connectionUID)) {
          crossAppFields.push(fieldKey);
          continue;
        }
        const ids = new Set(
          sampleRows.flatMap(row => this.normalizeRecordIds(row?.[fieldKey])),
        );
        if (!ids.size) continue;
        const bucket = pending.get(String(relatedTableID)) || new Set<string>();
        ids.forEach(id => bucket.add(id));
        pending.set(String(relatedTableID), bucket);
      }
      if (crossAppFields.length) {
        return {
          copiedRows: 0,
          copiedTables: 0,
          skipped: { fields: crossAppFields, reason: "cross_app_relation" },
        };
      }
      if (!pending.size) return { copiedRows: 0, copiedTables: 0 };

      const account = await this.employeeAccess.loadEligibleAccount(context.principalAccountId);
      const reverseUidMap = new Map(
        Object.entries(target.idMaps?.uidMap || {})
          .map(([sourceUID, copiedUID]) => [copiedUID, sourceUID]),
      );
      const visited = new Set<string>();
      const result: IsolatedRelatedCopyResult = { copiedRows: 0, copiedTables: 0 };
      const copyTableRows = async (
        copyTableID: string,
        ids: Set<string>,
        depth: number,
      ): Promise<void> => {
        const copyTable = (copyFormData.tables || []).find(item => item.uid === copyTableID);
        const sourceTableUID = reverseUidMap.get(copyTableID) || copyTableID;
        const sourceTable = (target.source.body.formData?.tables || [])
          .find(item => item.uid === sourceTableUID);
        const copyUUIDField = copyTable ? getUUIDSystemField(copyTable.fields || []) : undefined;
        const sourceUUIDField = sourceTable ? getUUIDSystemField(sourceTable.fields || []) : undefined;
        if (!copyTable || !sourceTable || !copyUUIDField?.uid || !sourceUUIDField?.uid) {
          throw new Error(`关联表不可用：${copyTableID}`);
        }
        const wanted = [...ids].filter(id => !visited.has(`${copyTableID}:${id}`));
        if (!wanted.length) return;
        const buckets = await RequestStorage.runWithRequest({ account } as never, () => (
          this.formDataService.getData(target.sourceAppId, [sourceTable.uid], {
            filters: { [sourceTable.uid]: [{ [sourceUUIDField.uid]: { $in: wanted } }] },
            stage: FormDataStage.NORMAL,
          })
        ));
        const sourceRows = new Map<string, Record<string, unknown>>();
        for (const bucket of (buckets || []) as Array<{ rows?: Array<Record<string, unknown>> }>) {
          for (const row of bucket?.rows || []) {
            const uuid = String(
              row?.[sourceUUIDField.uid] ?? row?.[sourceUUIDField.meta?.name as string] ?? "",
            );
            if (uuid) sourceRows.set(uuid, row);
          }
        }
        const missing = wanted.filter(id => !sourceRows.has(id));
        if (missing.length) {
          throw new Error(`关联记录不存在：${missing.slice(0, 3).join("、")}`);
        }
        if (result.copiedRows + wanted.length > RELATED_STUB_MAX_ROWS) {
          throw new Error(`关联记录超过 ${RELATED_STUB_MAX_ROWS} 行`);
        }
        const stubRows: Array<Record<string, unknown>> = [];
        for (const uuid of wanted) {
          visited.add(`${copyTableID}:${uuid}`);
          const sourceRow = sourceRows.get(uuid) || {};
          const stubRow: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(sourceRow)) {
            const sourceField = (sourceTable.fields || [])
              .find(item => item.uid === key || item.meta?.name === key);
            if (!sourceField?.uid || sourceField.uid === sourceUUIDField.uid) continue;
            if (isBuiltinField(sourceField)) continue;
            if (sourceField.meta?.extra?.subTableUID?.[1]) continue;
            const nestedTableUID = sourceField.meta?.extra?.relatedTableUID?.[1];
            const nestedIDs = this.normalizeRecordIds(value);
            if (sourceField.meta?.extra?.widgetType === "widget.form.relatedData"
              && nestedTableUID && nestedIDs.length) {
              if (depth + 1 > RELATED_STUB_MAX_DEPTH) {
                throw new Error(`关联层级超过 ${RELATED_STUB_MAX_DEPTH} 层`);
              }
              await copyTableRows(target.mapUid(String(nestedTableUID)), new Set(nestedIDs), depth + 1);
            }
            stubRow[target.mapUid(sourceField.uid)] = value;
          }
          stubRow[copyUUIDField.uid] = uuid;
          stubRows.push(stubRow);
        }
        rowsDefaultValueCalculation(
          stubRows as unknown as Parameters<typeof rowsDefaultValueCalculation>[0],
          { formulaFields: collectFormulaFields(copyFormData, copyTable) },
          copyTable,
          copyFormData,
        );
        await RequestStorage.runWithRequest({ account } as never, () => this.formDataService.addData(
          copyFormData,
          target.appId,
          copyTable.uid,
          stubRows,
          { triggerTodo: false },
        ));
        result.copiedRows += stubRows.length;
        result.copiedTables += 1;
      };
      for (const [copyTableID, ids] of pending) {
        await copyTableRows(copyTableID, ids, 0);
      }
      return result;
    } catch (error) {
      return {
        copiedRows: 0,
        copiedTables: 0,
        skipped: {
          fields: relatedFields,
          reason: "copy_failed",
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  private async buildSampleRows(
    target: RuntimeTarget,
    form: AgentAppPlanStorageForm,
    table: Table,
    sampleRows: Array<Record<string, unknown>>,
  ): Promise<SampleRow[]> {
    return await Promise.all(sampleRows.map(async (sample, rowIndex) => {
      const prepared: Record<string, unknown> = {};
      const expectations: SampleRow["expectations"] = [];
      const unknownKeys: string[] = [];
      let subTableRows = 0;
      for (const [key, value] of Object.entries(sample)) {
        const storageField = findStorageField(form.fields, key);
        if (!storageField) {
          unknownKeys.push(key);
          continue;
        }
        const fieldId = target.mapUid(storageField.fieldId);
        const targetField = table.fields.find(item => item.uid === fieldId);
        if (targetField && isFormulaField(targetField)) {
          expectations.push({ fieldKey: key, fieldId, expected: value });
          continue;
        }
        if (!storageField.children?.length) {
          prepared[fieldId] = value;
          continue;
        }
        const entries = Array.isArray(value) ? value : [];
        subTableRows += entries.length;
        prepared[fieldId] = entries.map((entry, subIndex) => {
          if (!isRecord(entry)) {
            throw new AgentGatewayError(
              "WRITE_PAYLOAD_INVALID",
              `samples.${form.key}[${rowIndex}].${key}[${subIndex}] 必须是对象。`,
            );
          }
          const subRow: Record<string, unknown> = {};
          for (const [childKey, childValue] of Object.entries(entry)) {
            const childField = findStorageField(storageField.children || [], childKey);
            if (!childField) {
              unknownKeys.push(`${key}.${childKey}`);
              continue;
            }
            const childId = target.mapUid(childField.fieldId);
            const targetChild = (target.body.formData?.tables || [])
              .find(item => item.uid === storageField.subTableUID)
              ?.fields?.find(item => item.uid === childId);
            if (targetChild && isFormulaField(targetChild)) continue;
            subRow[childId] = childValue;
          }
          return subRow;
        });
      }
      const preparedRow = (await this.writeCapability.preparePhysicalRows(
        target.body.formData as NocodeFormData,
        table,
        [prepared],
      ))[0] || {};
      const sampleKeys = new Set(Object.keys(sample));
      const missingRequired = form.fields
        .filter(field => field.required && !field.children?.length)
        .filter(field => !sampleKeys.has(field.key))
        .map(field => field.key);
      return {
        rowIndex,
        preparedRow,
        expectations,
        unknownKeys,
        missingRequired,
        subTableRows,
      };
    }));
  }

  private collectFormulaChecks(
    form: AgentAppPlanStorageForm,
    table: Table,
    samples: SampleRow[],
    mapUid: (uid: string) => string,
  ): AgentRuntimeCheck[] {
    const checks: AgentRuntimeCheck[] = [];
    const fieldsWithExpectation = new Set(samples.flatMap(item => (
      item.expectations.map(expectation => expectation.fieldKey)
    )));
    if (!fieldsWithExpectation.size) {
      const hasFormulaFields = this.hasFormulaFields(form);
      return [{
        id: `formula.${form.key}`,
        category: "formula",
        status: "skipped",
        message: "样例未提供公式期望值，无法核对计算结果。",
        hint: hasFormulaFields ? "在 samples 中给公式字段填写期望结果。" : undefined,
        skippedReason: hasFormulaFields ? "sample_missing" : "not_applicable",
      }];
    }
    for (const fieldKey of fieldsWithExpectation) {
      const storageField = findStorageField(form.fields, fieldKey);
      if (!storageField) continue;
      if (storageField.quickCompute) {
        checks.push({
          id: `formula.${form.key}.${fieldKey}`,
          category: "formula",
          status: "skipped",
          message: `字段 ${storageField.name} 是快捷计算，只在前端实时计算，写入后没有可核对的期望值。`,
          hint: "请在浏览器工作台核对聚合结果；样例中的该字段期望值会被忽略。",
          skippedReason: "not_applicable",
        });
        continue;
      }
      const fieldId = mapUid(storageField.fieldId);
      const targetField = table.fields.find(item => item.uid === fieldId);
      if (!targetField || !isFormulaField(targetField)) continue;
      let failed: SampleRow | undefined;
      for (const sample of samples) {
        const expectation = sample.expectations.find(item => item.fieldKey === fieldKey);
        if (!expectation) continue;
        if (!valuesEqual(sample.preparedRow[fieldId], expectation.expected)) {
          failed = sample;
          break;
        }
      }
      if (failed) {
        const expected = failed.expectations.find(item => item.fieldKey === fieldKey)?.expected;
        checks.push({
          id: `formula.${form.key}.${fieldKey}`,
          category: "formula",
          status: "failed",
          message: `公式字段 ${storageField.name} 期望 ${describeWidgetValue(expected)}，实际 ${describeWidgetValue(failed.preparedRow[fieldId])}。`,
          evidence: {
            fieldKey,
            expected,
            actual: failed.preparedRow[fieldId],
            formula: getFormulaStr(targetField.meta?.extra?.formula),
          },
          hint: "检查公式引用路径与聚合方式；公式字段样例值只作为期望值，不会写入数据。"
            + "公式断言失败只会把 readiness 降为 ready_with_warnings，不阻断流程启用；修正公式或样例期望值后可恢复 ready。",
        });
      } else {
        const actual = samples
          .find(item => item.expectations.some(expectation => expectation.fieldKey === fieldKey))
          ?.preparedRow[fieldId];
        checks.push({
          id: `formula.${form.key}.${fieldKey}`,
          category: "formula",
          status: "passed",
          message: `公式字段 ${storageField.name} 计算结果符合期望。`,
          evidence: { fieldKey, actual },
        });
      }
    }
    return checks;
  }

  private async submitSample(
    input: {
      context: AgentGatewayRequestContext;
      target: RuntimeTarget;
      sampleWrites: SampleWriteRecord[];
      runId: string;
    },
    form: AgentAppPlanStorageForm,
    table: Table,
    samples: SampleRow[],
    relatedCopy?: IsolatedRelatedCopyResult,
  ): Promise<AgentRuntimeCheck[]> {
    const { target } = input;
    try {
      const account = await this.employeeAccess.loadEligibleAccount(input.context.principalAccountId);
      const output = await this.writeCapability.executeRuntimeSampleWrite({
        account,
        appId: target.appId,
        tableId: table.uid,
        rows: samples.map(item => item.preparedRow),
        runId: input.runId,
      });
      input.sampleWrites.push({
        formKey: form.key,
        appId: target.appId,
        tableId: table.uid,
        recordUuids: output.recordUuids,
      });
      const first = output.recordUuids[0];
      return [{
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "passed",
        message: `主表${samples.some(item => item.subTableRows > 0) ? "与子表" : ""}提交成功。`,
        evidence: {
          formKey: form.key,
          recordUUID: first,
          recordUUIDs: output.recordUuids,
          rowCount: output.recordUuids.length,
          subTableRows: samples.reduce((sum, item) => sum + item.subTableRows, 0),
          ...(relatedCopy?.copiedRows
            ? { relatedStubRows: relatedCopy.copiedRows, relatedStubTables: relatedCopy.copiedTables }
            : {}),
        },
      }];
    } catch (error) {
      const code = error instanceof AgentGatewayError ? error.code : "RUNTIME_VERIFY_FAILED";
      return [{
        id: `form_submit.${form.key}`,
        category: "form_submit",
        status: "failed",
        message: error instanceof Error ? error.message : "样例行提交失败。",
        evidence: { formKey: form.key, code },
        hint: code === "WRITE_PAYLOAD_INVALID"
          ? "检查样例字段类型和子表结构是否与表单一致，并补齐必填字段。"
          : "检查应用数据表是否可写后重试。",
      }];
    }
  }

  private collectViewChecks(
    target: RuntimeTarget,
    form: AgentAppPlanStorageForm,
  ): AgentRuntimeCheck[] {
    const tableUID = target.mapUid(form.tableUID);
    const views = (target.body.views?.[tableUID] || []) as ViewSetting[];
    if (!views.length) return [];
    const table = (target.body.formData?.tables || []).find(item => item.uid === tableUID);
    const fieldUIDs = new Set(
      (table?.fields || []).flatMap(field => [String(field.uid), String(field.meta?.uid || "")]),
    );
    const checks: AgentRuntimeCheck[] = [];
    const process = target.body.formData?.formOptions?.[tableUID]?.process;
    const triggerNodeIds = new Set<string>();
    const start = (process?.flowsByVersion?.v1 || process?.flows || [])
      .find(flow => flow.type === ProcessNodeType.START);
    for (const branch of start?.branches || []) {
      const triggerNodeId = String(branch.flows?.[0]?.uid || "");
      if (triggerNodeId) triggerNodeIds.add(triggerNodeId);
    }
    for (const view of form.views) {
      const viewUID = target.mapUid(view.viewUID);
      const setting = views.find(item => String(item.uid) === viewUID);
      const issues: string[] = [];
      if (!setting) {
        issues.push("视图不存在");
      } else {
        for (const fieldUID of setting.hiddenColumns || []) {
          if (!fieldUIDs.has(target.mapUid(String(fieldUID)))) {
            issues.push(`隐藏列字段不存在：${String(fieldUID)}`);
          }
        }
        const rootColumnOrder = (setting.columnOrders as Record<string, Record<string, number>> | undefined)?.__root__;
        for (const fieldUID of Object.keys(rootColumnOrder || {})) {
          if (!fieldUIDs.has(target.mapUid(fieldUID))) {
            issues.push(`排序字段不存在：${fieldUID}`);
          }
        }
        const conditions = setting.viewFilterRules?.conditions || [];
        for (const condition of conditions) {
          if (!condition?.uid) continue;
          if (!fieldUIDs.has(target.mapUid(String(condition.uid)))) {
            issues.push(`筛选字段不存在：${String(condition.uid)}`);
          }
        }
        for (const action of setting.actions || []) {
          if (action.behavior?.type !== ViewActionBehaviorType.TRIGGER_PROCESS) continue;
          const triggerNodeId = String(action.behavior.config?.triggerNodeId || "");
          if (!triggerNodeId || !triggerNodeIds.has(triggerNodeId)) {
            issues.push(`动作 ${action.name || action.id} 未绑定有效的流程触发节点`);
          }
        }
      }
      checks.push({
        id: `view_query.${form.key}.${view.key}`,
        category: "view_query",
        status: issues.length ? "failed" : "passed",
        message: issues.length
          ? `视图 ${view.name} 存在失效引用。`
          : `视图 ${view.name} 的列与筛选引用完整。`,
        ...(issues.length
          ? { evidence: { formKey: form.key, viewKey: view.key, issues } }
          : { evidence: { formKey: form.key, viewKey: view.key } }),
      });
    }
    return checks;
  }

  private async collectFlowChecks(
    target: RuntimeTarget,
    simulate: boolean,
    wants: (category: AgentRuntimeCheckCategory) => boolean,
    samples: Record<string, Array<Record<string, unknown>>>,
  ): Promise<AgentRuntimeCheck[]> {
    const checks: AgentRuntimeCheck[] = [];
    const formData = target.body.formData;
    if (!formData) return checks;
    const flows = target.source.plan.flows || [];
    const formsByKey = new Map(target.source.index.forms.map(form => [form.key, form]));
    for (const flow of flows) {
      const form = formsByKey.get(flow.formKey);
      if (!form) continue;
      const tableUID = target.mapUid(form.tableUID);
      const process = (formData.formOptions?.[tableUID] as { process?: NocodeProcess } | undefined)?.process;
      const enabled = Boolean(process?.enabled)
        && (process?.versionStatusByVersion?.[`v${process?.version || 1}`]
          !== ProcessVersionStatus.DESIGNING);
      if (wants("flow_trigger")) {
        const planForm = target.source.plan.forms.find(item => item.key === flow.formKey);
        const bound = (planForm?.views || []).some(view => (
          (view.actions || []).some(action => action.behavior.flowKey === flow.key)
        ));
        const actionRequired = flow.trigger.type === "submit" || flow.trigger.type === "manual";
        const dryRun = !enabled && simulate
          ? simulateAgentFlowDryRun(flow, samples[flow.formKey])
          : undefined;
        const status: AgentRuntimeCheck["status"] = !enabled
          ? simulate
            ? "skipped"
            : "blocked"
          : actionRequired && !bound
            ? "failed"
            : "passed";
        const dryRunSummary = dryRun
          ? dryRun.sampleUsed
            ? `预计路径：${dryRun.estimatedPath.join(" → ")}`
            : "未提供样例，仅完成结构干跑"
          : "";
        checks.push({
          id: `flow_trigger.${flow.formKey}.${flow.key}`,
          category: "flow_trigger",
          status,
          message: !enabled
            ? simulate
              ? `流程 ${flow.name || flow.key} 处于设计态，已完成设计态干跑（未创建待办）。${dryRunSummary}`
              : `流程 ${flow.name || flow.key} 处于设计态，未启用。`
            : actionRequired && !bound
              ? `流程 ${flow.name || flow.key} 已启用，但没有视图动作绑定。`
              : `流程 ${flow.name || flow.key} 已启用。`,
          ...(status === "skipped" ? { skippedReason: "config_disabled" as const } : {}),
          evidence: {
            formKey: flow.formKey,
            flowKey: flow.key,
            trigger: flow.trigger?.type,
            ...(actionRequired ? { boundToViewAction: bound } : {}),
            simulate,
            ...(dryRun
              ? {
                sampleUsed: dryRun.sampleUsed,
                estimatedPath: dryRun.estimatedPath,
                dryRunSteps: dryRun.steps,
                unknownNodes: dryRun.unknownNodes,
              }
              : {}),
          },
          ...(status === "passed"
            ? {}
            : {
              hint: !enabled
                ? simulate
                  ? "干跑不代表已启用；确认配置后调用 activate_flow 启用，再验证一次。"
                  : "调用 activate_flow 启用后重新验证；或传 simulate=true 做设计态干跑。"
                : "在视图上声明 actions 绑定该流程，否则界面无法触发。",
            }),
        });
      }
      if (wants("approval_route")) {
        const nodes = flow.triggerBranches.flatMap(branch => collectApprovalNodes(branch.nodes || []));
        if (!nodes.length) {
          continue;
        }
        const issues: string[] = [];
        const unverifiedNodes: string[] = [];
        for (const node of nodes) {
          const owner = node.approver;
          const nodeName = node.name || node.nodeKey;
          if (!owner) {
            issues.push(`审批节点 ${nodeName} 未配置审批人`);
            continue;
          }
          if (owner.type === "submitter") continue;
          if (owner.type === "member" && !owner.userIds?.length) {
            issues.push(`审批节点 ${nodeName} 没有指定成员`);
          } else if (owner.type === "role" && !owner.roleIds?.length) {
            issues.push(`审批节点 ${nodeName} 没有指定角色`);
          } else if (owner.type === "department" && !owner.departmentIds?.length) {
            issues.push(`审批节点 ${nodeName} 没有指定部门`);
          } else if (owner.type === "form-member" || owner.type === "form-department") {
            const planForm = target.source.plan.forms.find(item => item.key === flow.formKey);
            const field = planForm ? findPlanField(planForm, owner.fieldKey) : undefined;
            if (!field) {
              issues.push(`审批节点 ${nodeName} 引用的表单字段不存在：${owner.fieldKey}`);
            } else if (owner.type === "form-member"
              && field.widgetType !== FormWidgetType.MEMBER_SELECT) {
              issues.push(`审批节点 ${nodeName} 需要成员字段：${owner.fieldKey}`);
            } else if (owner.type === "form-department"
              && field.widgetType !== FormWidgetType.DEPARTMENT_SELECT) {
              issues.push(`审批节点 ${nodeName} 需要部门字段：${owner.fieldKey}`);
            } else {
              const values = (samples[flow.formKey] || [])
                .map(row => row[field.key])
                .filter(value => value !== undefined && value !== null && String(value).trim() !== "");
              if (!values.length) {
                unverifiedNodes.push(nodeName);
                continue;
              }
              const unresolved = await this.findUnresolvedApproverValue(field.widgetType, values);
              if (unresolved) {
                issues.push(
                  `审批节点 ${nodeName} 的${owner.type === "form-member" ? "成员" : "部门"}值不是有效${owner.type === "form-member" ? "账号" : "部门"}：${unresolved}`,
                );
              }
            }
          }
        }
        const approvalStatus: AgentRuntimeCheck["status"] = issues.length
          ? "failed"
          : unverifiedNodes.length
            ? "skipped"
            : "passed";
        checks.push({
          id: `approval_route.${flow.formKey}.${flow.key}`,
          category: "approval_route",
          status: approvalStatus,
          message: issues.length
            ? `流程 ${flow.name || flow.key} 的审批人配置不完整。`
            : unverifiedNodes.length
              ? `流程 ${flow.name || flow.key} 未提供样例，无法核对表单成员审批人：${unverifiedNodes.join("、")}。`
              : `流程 ${flow.name || flow.key} 的 ${nodes.length} 个审批节点已解析审批人。`,
          ...(approvalStatus === "skipped" ? { skippedReason: "sample_missing" as const } : {}),
          ...(issues.length
            ? {
              evidence: { formKey: flow.formKey, flowKey: flow.key, issues },
              hint: "补齐审批人/角色/部门，或改用提交人或表单成员字段。",
            }
            : unverifiedNodes.length
              ? {
                evidence: { formKey: flow.formKey, flowKey: flow.key, unverifiedNodes },
                hint: "在 samples 中给该表单提供成员/部门值后重新验证。",
              }
              : { evidence: { formKey: flow.formKey, flowKey: flow.key } }),
        });
      }
    }
    return checks;
  }

  private async findUnresolvedApproverValue(
    widgetType: string,
    values: unknown[],
  ): Promise<string | undefined> {
    for (const value of values) {
      const unresolved = await this.referenceValue.findUnresolvedReferencesByWidgetType(widgetType, value);
      if (unresolved) return unresolved.values.join("、");
    }
    return undefined;
  }

  private async collectPageChecks(
    target: RuntimeTarget,
    wants: (category: AgentRuntimeCheckCategory) => boolean,
    dataProbe?: DashboardDataProbe,
  ): Promise<{ checks: AgentRuntimeCheck[]; notes: AgentRuntimeNote[] }> {
    const checks: AgentRuntimeCheck[] = [];
    const notes: AgentRuntimeNote[] = [];
    const planPages = target.source.index.pages;
    for (const page of planPages) {
      const pageId = target.mapPageId(page.pageId);
      const body = target.pageBodies[pageId] || null;
      const widgets = this.collectPageWidgets(body);
      if (wants("page_render")) {
        const issues: string[] = [];
        if (!body) {
          issues.push("页面文件不存在");
        } else if (
          (page.template === "dashboard" || (page.template === "home" && page.blocks?.length))
          && widgets.length === 0
        ) {
          issues.push(page.template === "dashboard" ? "看板页面没有区块" : "首页布局块没有渲染");
        }
        checks.push({
          id: `page_render.${page.key}`,
          category: "page_render",
          status: issues.length ? "failed" : "passed",
          message: issues.length
            ? `页面 ${page.name} 无法渲染。`
            : `页面 ${page.name} 可渲染，包含 ${widgets.length} 个组件。`,
          ...(issues.length
            ? { evidence: { pageKey: page.key, issues } }
            : { evidence: { pageKey: page.key, widgetCount: widgets.length } }),
        });
      }
      if (wants("dashboard") && this.isDashboardPage(page, widgets)) {
        checks.push(...this.collectDashboardChecks(target, page.key, body, widgets));
        notes.push(...await this.collectDashboardNotes({
          pageKey: page.key,
          page,
          widgets,
          probe: dataProbe,
        }));
      }
    }
    return { checks, notes };
  }

  
  private isDashboardPage(
    page: AgentAppPlanStoragePage,
    widgets: WidgetSoul[],
  ): boolean {
    if (page.template === "dashboard") return true;
    const declaredTemplate = widgets
      .map(widget => widget.aiBlueprintBinding?.pageTemplate)
      .find(template => template === "home" || template === "dashboard");
    if (declaredTemplate) return declaredTemplate === "dashboard";
    return page.typography === "board"
      && widgets.some(widget => widget.aiBlueprintBinding?.kind === "board-blueprint");
  }

  private collectPageWidgets(body: ProjectBody | null): WidgetSoul[] {
    if (!body) return [];
    const boards = [
      ...(body.boards || []),
      body.backboard,
      body.foreboard,
    ].filter(Boolean) as Array<{ widgets?: WidgetSoul[] }>;
    const flatten = (list: WidgetSoul[] | undefined): WidgetSoul[] => (
      (list || []).flatMap(widget => [widget, ...flatten(widget.widgets)])
    );
    return boards.flatMap(board => flatten(board.widgets));
  }

  private collectDashboardChecks(
    target: RuntimeTarget,
    pageKey: string,
    body: ProjectBody | null,
    widgets: WidgetSoul[],
  ): AgentRuntimeCheck[] {
    const checks: AgentRuntimeCheck[] = [];
    const formData = target.body.formData;
    if (!body || !formData) {
      return [{
        id: `dashboard.${pageKey}`,
        category: "dashboard",
        status: "failed",
        message: `看板页 ${pageKey} 无法加载。`,
        hint: "重新生成看板页面后重试。",
      }];
    }
    const planPage = target.source.plan.pages?.find(page => page.key === pageKey);
    const expectedBlocks = flattenAgentDashboardBlocks(planPage?.blocks || []);
    const widgetByUid = new Map(widgets.map(widget => [String(widget.uid || ""), widget]));
    const blockKeys = new Set<string>();
    const duplicateKeys = new Set<string>();
    const missingBindings: string[] = [];
    const tableByUID = new Map((formData.tables || []).map(table => [String(table.uid), table]));
    const formUid = String(formData.uid || "");

    for (const widget of widgets) {
      const label = String(widget.name || widget.uid || widget.type);
      const blockKey = widget.aiBlueprintBinding?.blockKey;
      if (!blockKey) {
        missingBindings.push(label);
        continue;
      }
      if (blockKeys.has(blockKey)) duplicateKeys.add(blockKey);
      blockKeys.add(blockKey);
      const issues: string[] = [];
      const refs = this.collectWidgetDataRefs(widget.options);
      for (const ref of refs) {
        if (ref.connectionUID && ref.connectionUID !== formUid) {
          issues.push(`数据源连接不匹配：${ref.connectionUID}`);
          continue;
        }
        const table = tableByUID.get(ref.tableUID);
        if (!table) {
          issues.push(`数据源表不存在：${ref.tableUID}`);
          continue;
        }
        if (ref.fieldUID && !(table.fields || []).some(field => String(field.uid) === ref.fieldUID)) {
          issues.push(`数据源字段不存在：${ref.tableUID}.${ref.fieldUID}`);
        }
      }
      if (widget.type === "widget.basic.filter") {
        issues.push(...this.validateFilterWidget(widget, widgetByUid));
      }
      issues.push(...this.validateWidgetLayout(widget));
      checks.push({
        id: `dashboard.${pageKey}.${blockKey}`,
        category: "dashboard",
        status: issues.length ? "failed" : "passed",
        message: issues.length
          ? `看板块 ${blockKey} 配置不完整。`
          : `看板块 ${blockKey} 的数据源、联动与布局可用。`,
        evidence: {
          pageKey,
          blockKey,
          componentType: widget.type,
          dataSources: refs.length,
        },
        ...(issues.length
          ? {
            hint: issues[0],
            evidence: { pageKey, blockKey, componentType: widget.type, issues },
          }
          : {}),
      });
    }

    const missingBlocks = expectedBlocks
      .map(block => block.key)
      .filter(key => !blockKeys.has(key));
    const pageIssues: string[] = [];
    if (!widgets.length) pageIssues.push("看板页没有区块");
    if (missingBindings.length) {
      pageIssues.push(`区块缺少 AI binding：${missingBindings.slice(0, 5).join("、")}`);
    }
    if (duplicateKeys.size) {
      pageIssues.push(`区块 binding 重复：${[...duplicateKeys].join("、")}`);
    }
    if (missingBlocks.length) {
      pageIssues.push(`Plan 区块未落到页面：${missingBlocks.slice(0, 5).join("、")}`);
    }
    const overlaps = this.findLayoutOverlaps(body);
    if (overlaps.length) pageIssues.push(`区块布局重叠：${overlaps.slice(0, 3).join("、")}`);
    checks.push({
      id: `dashboard.${pageKey}`,
      category: "dashboard",
      status: pageIssues.length ? "failed" : "passed",
      message: pageIssues.length
        ? `看板页 ${pageKey} 存在 ${pageIssues.length} 个问题。`
        : `看板页 ${pageKey} 的 ${widgets.length} 个区块与 Plan 一致。`,
      evidence: {
        pageKey,
        blockCount: widgets.length,
        expectedBlockCount: expectedBlocks.length,
        ...(pageIssues.length ? { issues: pageIssues } : {}),
      },
      ...(pageIssues.length
        ? { hint: pageIssues[0] }
        : {}),
    });
    return checks;
  }

  private async createDashboardDataProbe(
    context: AgentGatewayRequestContext,
    target: RuntimeTarget,
  ): Promise<DashboardDataProbe | undefined> {
    try {
      const account = await this.employeeAccess.loadEligibleAccount(context.principalAccountId);
      return this.buildDashboardDataProbe(target, account);
    } catch (error) {
      this.logger.warn(
        `跳过看板数据体检：${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }

  
  private buildDashboardDataProbe(target: RuntimeTarget, account: Account): DashboardDataProbe {
    const appId = target.sourceAppId;
    const formsByKey = new Map(target.source.index.forms.map(form => [form.key, form]));
    const rowCounts = new Map<string, Promise<number | null>>();
    const distinctCounts = new Map<string, Promise<number | null>>();
    const valueSamples = new Map<string, Promise<number[] | null>>();
    const run = <T>(factory: () => Promise<T>): Promise<T> => (
      RequestStorage.runWithRequest({ account } as never, factory)
    );
    const resolveField = (formKey: string, fieldKey: string) => {
      const form = formsByKey.get(formKey);
      const field = form ? findStorageField(form.fields, fieldKey) : undefined;
      return form && field ? { form, field } : undefined;
    };
    const countRows = (formKey: string): Promise<number | null> => {
      const form = formsByKey.get(formKey);
      if (!form) return Promise.resolve(null);
      const cached = rowCounts.get(formKey);
      if (cached) return cached;
      const pending = run(() => this.formDataService.count(appId, form.tableUID as TableUID, {
        stage: FormDataStage.NORMAL,
      }))
        .then(count => (Number.isFinite(count) ? count : null))
        .catch(() => null);
      rowCounts.set(formKey, pending);
      return pending;
    };
    const distinctCount = (formKey: string, fieldKey: string): Promise<number | null> => {
      const resolved = resolveField(formKey, fieldKey);
      if (!resolved) return Promise.resolve(null);
      const cacheKey = `${formKey}.${fieldKey}`;
      const cached = distinctCounts.get(cacheKey);
      if (cached) return cached;
      const pending = countRows(formKey)
        .then(async rows => {
          
          if (rows === null || rows === 0 || rows > DIMENSION_SAMPLE_ROW_LIMIT) return null;
          const values = await run(() => this.formDataService.distinct(
            appId,
            resolved.form.tableUID as TableUID,
            resolved.field.fieldId as FieldUID,
            { stage: FormDataStage.NORMAL },
          ));
          return Array.isArray(values) ? values.length : null;
        })
        .catch(() => null);
      distinctCounts.set(cacheKey, pending);
      return pending;
    };
    const sampleValues = (
      formKey: string,
      fieldKey: string,
      limit: number,
    ): Promise<number[] | null> => {
      const resolved = resolveField(formKey, fieldKey);
      if (!resolved) return Promise.resolve(null);
      const cacheKey = `${formKey}.${fieldKey}`;
      const cached = valueSamples.get(cacheKey);
      if (cached) return cached;
      const pending = run(() => this.formDataService.getData(
        appId,
        [resolved.form.tableUID as TableUID],
        {
          pageSize: limit,
          stage: FormDataStage.NORMAL,
        },
      ))
        .then(buckets => {
          const rows = (Array.isArray(buckets) ? buckets : []).flatMap(bucket => (
            Array.isArray((bucket as { rows?: unknown[] })?.rows)
              ? (bucket as { rows: unknown[] }).rows
              : []
          ));
          const values: number[] = [];
          for (const row of rows) {
            if (!isRecord(row)) continue;
            const raw = row[resolved.field.fieldId];
            const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
            if (Number.isFinite(value)) values.push(value);
          }
          return values;
        })
        .catch(() => null);
      valueSamples.set(cacheKey, pending);
      return pending;
    };
    return { countRows, distinctCount, sampleValues };
  }

  private async collectDashboardNotes(input: {
    pageKey: string;
    page: AgentAppPlanStoragePage;
    widgets: WidgetSoul[];
    probe?: DashboardDataProbe;
  }): Promise<AgentRuntimeNote[]> {
    const blocks = flattenAgentDashboardBlocks(input.page.blocks || []);
    if (!blocks.length) return [];
    const widgetByBlockKey = new Map<string, WidgetSoul>();
    for (const widget of input.widgets) {
      const blockKey = widget.aiBlueprintBinding?.blockKey;
      if (blockKey) widgetByBlockKey.set(blockKey, widget);
    }
    const notes: AgentRuntimeNote[] = [];
    const formBlocks = new Map<string, string[]>();
    const cardinalityChecks: Array<{
      block: NormalizedAgentDashboardBlock & { type: "chart"; chart: string };
      fieldKey: string;
      threshold: number;
      family: "category" | "axis";
    }> = [];
    const percentChecks: Array<{ block: NormalizedAgentDashboardBlock & { type: "metric" }; fieldKey: string }> = [];
    for (const block of blocks) {
      const widget = widgetByBlockKey.get(block.key);
      if (!widget) continue;
      notes.push(...this.buildDashboardTitleNotes(input.pageKey, block, widget));
      if (block.type === "metric") {
        const format = resolveMetricFormat(block);
        if (format === "percent") {
          if (block.value.aggregate === "count" || block.value.aggregate === "distinct") {
            notes.push({
              id: `dashboard.${input.pageKey}.${block.key}.percent`,
              category: "dashboard",
              code: "DASHBOARD_PERCENT_FORMAT",
              message: `指标 ${block.key} 使用 percent 格式，但度量是${block.value.aggregate === "count" ? "记录数" : "去重计数"}，会显示为计数×100%。`,
              hint: "percent 只适合 0~1 的比率；计数改用 number。",
              evidence: { pageKey: input.pageKey, blockKey: block.key, aggregate: block.value.aggregate },
            });
          } else if (block.value.fieldKey) {
            percentChecks.push({ block, fieldKey: block.value.fieldKey });
          }
        }
      }
      if (block.type === "chart") {
        const capability = getAgentDashboardChartCapability(block.chart);
        const dimension = block.dimensions[0];
        if (capability.family !== "value" && dimension?.fieldKey) {
          const family = capability.family;
          cardinalityChecks.push({
            block,
            fieldKey: dimension.fieldKey,
            threshold: family === "category" ? PIE_MAX_DIMENSION_VALUES : AXIS_MAX_DIMENSION_VALUES,
            family,
          });
        }
      }
      if (block.type === "metric" || block.type === "chart" || block.type === "table") {
        const keys = formBlocks.get(block.formKey) || [];
        keys.push(block.key);
        formBlocks.set(block.formKey, keys);
      }
    }

    if (!input.probe) return notes;
    for (const [formKey, blockKeys] of formBlocks) {
      const rows = await input.probe.countRows(formKey);
      if (rows !== 0) continue;
      notes.push({
        id: `dashboard.${input.pageKey}.empty.${formKey}`,
        category: "dashboard",
        code: "DASHBOARD_EMPTY_DATA",
        message: `看板块 ${blockKeys.join("、")} 的数据源表单 ${formKey} 当前可见数据为 0 条，指标/图表/明细表会显示空状态。`,
        hint: "先写入业务数据，或在 samples 中提供样例行后再验证展示效果。",
        evidence: { pageKey: input.pageKey, formKey, blockKeys, rows },
      });
    }
    for (const check of cardinalityChecks) {
      const count = await input.probe.distinctCount(check.block.formKey, check.fieldKey);
      if (count === null || count <= check.threshold) continue;
      notes.push({
        id: `dashboard.${input.pageKey}.${check.block.key}.cardinality`,
        category: "dashboard",
        code: "DASHBOARD_DIMENSION_CARDINALITY",
        message: `看板块 ${check.block.key} 的维度 ${check.fieldKey} 有 ${count} 个分组，超过 ${check.threshold} 个，${check.family === "category" ? "扇区/阶梯" : "横轴标签"}会拥挤。`,
        hint: check.family === "category"
          ? "改用明细表，或先按更粗的维度聚合。"
          : "改用明细表，或减少分组后重新验证。",
        evidence: {
          pageKey: input.pageKey,
          blockKey: check.block.key,
          chart: check.block.chart,
          fieldKey: check.fieldKey,
          distinctCount: count,
          threshold: check.threshold,
        },
      });
    }
    for (const check of percentChecks) {
      const values = await input.probe.sampleValues(
        check.block.formKey,
        check.fieldKey,
        PERCENT_SAMPLE_LIMIT,
      );
      const outsideRatio = (values || []).filter(value => value < 0 || value > 1);
      if (!values?.length || !outsideRatio.length) continue;
      notes.push({
        id: `dashboard.${input.pageKey}.${check.block.key}.percent`,
        category: "dashboard",
        code: "DASHBOARD_PERCENT_FORMAT",
        message: `指标 ${check.block.key} 使用 percent 格式，但字段 ${check.fieldKey} 的样例值 ${outsideRatio.slice(0, 3).join("、")} 超出 0~1，会按 ×100 显示为百分比。`,
        hint: "比率字段请存 0~1；金额或计数改用 number/currency。",
        evidence: {
          pageKey: input.pageKey,
          blockKey: check.block.key,
          fieldKey: check.fieldKey,
          values: outsideRatio.slice(0, 5),
        },
      });
    }
    return notes;
  }

  private buildDashboardTitleNotes(
    pageKey: string,
    block: NormalizedAgentDashboardBlock,
    widget: WidgetSoul,
  ): AgentRuntimeNote[] {
    if (block.type === "text" || block.type === "section") return [];
    const title = block.title?.trim();
    if (!title) return [];
    const width = Number((widget.options || {})["grid-width"]);
    if (!Number.isFinite(width) || width <= 0) return [];
    const capacity = Math.max(4, Math.floor(
      (
        width / AGENT_APP_PLAN_LIMITS.gridColumns * TITLE_BOARD_WIDTH_PX
        - TITLE_HORIZONTAL_PADDING_PX
      ) / TITLE_CHAR_WIDTH_PX,
    ));
    const titleLength = [...title].length;
    if (titleLength <= capacity) return [];
    return [{
      id: `dashboard.${pageKey}.${block.key}.title`,
      category: "dashboard",
      code: "DASHBOARD_TITLE_TOO_LONG",
      message: `看板块 ${block.key} 的标题「${title}」有 ${titleLength} 个字，${width} 格宽约显示 ${capacity} 个字，标题栏可能换行或溢出。`,
      hint: `把标题压到 ${capacity} 字以内，或加宽该区块。`,
      evidence: {
        pageKey,
        blockKey: block.key,
        titleLength,
        estimatedCapacity: capacity,
        gridWidth: width,
      },
    }];
  }

  private collectWidgetDataRefs(value: unknown): Array<{
    connectionUID: string;
    tableUID: string;
    fieldUID?: string;
  }> {
    const result: Array<{ connectionUID: string; tableUID: string; fieldUID?: string }> = [];
    const visit = (current: unknown) => {
      if (Array.isArray(current)) {
        current.forEach(visit);
        return;
      }
      if (!isRecord(current)) return;
      const uid = current.uid;
      if (Array.isArray(uid) && uid.length >= 2 && typeof current.__opt_type === "string") {
        result.push({
          connectionUID: String(uid[0] || ""),
          tableUID: String(uid[1] || ""),
          ...(uid[2] !== undefined ? { fieldUID: String(uid[2]) } : {}),
        });
        return;
      }
      Object.values(current).forEach(visit);
    };
    visit(value);
    return result;
  }

  private validateFilterWidget(
    widget: WidgetSoul,
    widgetByUid: Map<string, WidgetSoul>,
  ): string[] {
    const issues: string[] = [];
    const options = (widget.options || {}) as Record<string, unknown>;
    if (options["linkage-out"] !== true) {
      issues.push("筛选器未开启联动输出");
    }
    const linkage = options["linkage-elements"];
    const targets = Array.isArray(linkage)
      ? linkage.flatMap(item => (Array.isArray(item) ? item : [item]))
        .map(item => String(item || ""))
        .filter(Boolean)
      : [];
    if (!targets.length) {
      issues.push("筛选器没有联动目标");
    }
    for (const target of targets) {
      if (!widgetByUid.has(target)) issues.push(`联动目标不存在：${target}`);
    }
    const relationship = options["relationship-field"] as Record<string, unknown> | undefined;
    const linkageWidgets = Array.isArray(relationship?.linkageWidgets)
      ? relationship!.linkageWidgets.map(item => String(item || "")).filter(Boolean)
      : [];
    for (const target of linkageWidgets) {
      if (!widgetByUid.has(target)) issues.push(`筛选取值目标不存在：${target}`);
    }
    const linkageFields = relationship?.linkageFields;
    if (isRecord(linkageFields)) {
      for (const [fieldUID, list] of Object.entries(linkageFields)) {
        if (!Array.isArray(list) || !list.length) {
          issues.push(`联动字段没有目标：${fieldUID}`);
        }
      }
    }
    return issues;
  }

  private validateWidgetLayout(widget: WidgetSoul): string[] {
    const options = (widget.options || {}) as Record<string, unknown>;
    const read = (key: string) => Number(options[key]);
    const left = read("grid-left");
    const top = read("grid-top");
    const width = read("grid-width");
    const height = read("grid-height");
    const hasGrid = [left, top, width, height].every(value => Number.isFinite(value));
    if (!hasGrid) return ["区块缺少网格布局"];
    const issues: string[] = [];
    if (left < 0 || top < 0) issues.push("区块网格位置为负数");
    if (width <= 0 || height <= 0) issues.push("区块网格尺寸无效");
    if (left + width > AGENT_APP_PLAN_LIMITS.gridColumns) {
      issues.push("区块超出看板网格宽度");
    }
    return issues;
  }

  private findLayoutOverlaps(body: ProjectBody): string[] {
    const overlaps: string[] = [];
    const boards = [
      ...(body.boards || []),
      body.backboard,
      body.foreboard,
    ].filter(Boolean) as Array<{ widgets?: WidgetSoul[] }>;
    for (const board of boards) {
      const boxes = (board.widgets || [])
        .map(widget => {
          const options = (widget.options || {}) as Record<string, unknown>;
          const x = Number(options["grid-left"]);
          const y = Number(options["grid-top"]);
          const w = Number(options["grid-width"]);
          const h = Number(options["grid-height"]);
          return {
            name: String(widget.name || widget.uid || widget.type),
            valid: [x, y, w, h].every(Number.isFinite),
            x,
            y,
            w,
            h,
          };
        })
        .filter(box => box.valid && box.w > 0 && box.h > 0);
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const left = boxes[i];
          const right = boxes[j];
          const overlapsX = left.x < right.x + right.w && right.x < left.x + left.w;
          const overlapsY = left.y < right.y + right.h && right.y < left.y + left.h;
          if (overlapsX && overlapsY) overlaps.push(`${left.name} / ${right.name}`);
        }
      }
    }
    return overlaps;
  }

  private async cleanupSamples(
    context: AgentGatewayRequestContext,
    sampleWrites: SampleWriteRecord[],
  ): Promise<{ cleanedUp: boolean; warnings: string[] }> {
    const warnings: string[] = [];
    let cleanedUp = true;
    const account = await this.employeeAccess.loadEligibleAccount(context.principalAccountId);
    for (const record of sampleWrites) {
      try {
        const result = await this.writeCapability.executeRuntimeSampleCleanup({
          account,
          appId: record.appId,
          tableId: record.tableId,
          recordUuids: record.recordUuids,
        });
        if (result.skipped.length) {
          warnings.push(
            `表单 ${record.formKey} 的 ${result.skipped.length} 条样例行未清理：${result.skipped.join("、")}。`
              + "请在工作台手动删除或调用 propose_write(action=delete_records)。",
          );
          cleanedUp = false;
        }
      } catch (error) {
        warnings.push(
          `表单 ${record.formKey} 的样例行清理失败：${error instanceof Error ? error.message : String(error)}。`
            + "请在工作台手动删除或调用 propose_write(action=delete_records)。",
        );
        cleanedUp = false;
      }
    }
    return { cleanedUp, warnings };
  }

  private buildSamplesSummary(
    mode: AgentRuntimeVerifyMode,
    sampleWrites: SampleWriteRecord[],
    cleanedUp: boolean,
  ): AgentRuntimeVerifyOutput["samples"] {
    return {
      mode,
      rowsCreated: sampleWrites.reduce((sum, record) => sum + record.recordUuids.length, 0),
      recordUuids: sampleWrites.flatMap(record => record.recordUuids),
      cleanedUp,
    };
  }

  private summarizeChecks(checks: AgentRuntimeCheck[]) {
    const summary = { passed: 0, failed: 0, skipped: 0, blocked: 0 };
    for (const check of checks) summary[check.status] += 1;
    return summary;
  }

  private resolveReadiness(
    checks: AgentRuntimeCheck[],
    summary: AgentRuntimeVerifyOutput["summary"],
    coverage: AgentRuntimeVerifyOutput["coverage"]["summary"],
  ): AgentRuntimeReadiness {
    
    const formulaFailed = checks.filter(check => check.status === "failed" && check.category === "formula").length;
    if (summary.failed - formulaFailed > 0) return "not_ready";
    const notApplicable = checks.filter(check => (
      check.status === "skipped" && check.skippedReason === "not_applicable"
    )).length;
    const hasWarningSignal = formulaFailed > 0
      || summary.blocked > 0
      || summary.skipped - notApplicable > 0
      || coverage.partial > 0
      || coverage.unverified > 0
      || coverage.uncovered > 0;
    return hasWarningSignal ? "ready_with_warnings" : "ready";
  }

  private buildCoverage(
    plan: AgentAppPlan,
    checks: AgentRuntimeCheck[],
    requested?: string[],
  ): AgentRuntimeVerifyOutput["coverage"] {
    const checkById = new Map(checks.map(check => [check.id, check]));
    const requirementKeys = new Set(requested || []);
    const formsByKey = new Map(plan.forms.map(form => [form.key, form]));
    const flowsByKey = new Map((plan.flows || []).map(flow => [flow.key, flow]));
    const degradationByKey = new Map(
      (plan.degradations || []).map(item => [item.requirementKey, item]),
    );
    const requirements: AgentRuntimeVerifyOutput["coverage"]["requirements"] = [];
    for (const requirement of plan.requirements || []) {
      if (requested && !requirementKeys.has(requirement.key)) continue;
      const related: AgentRuntimeCheck[] = [];
      for (const target of requirement.coveredBy || []) {
        for (const checkId of this.requirementCheckIds(target, formsByKey, flowsByKey)) {
          const check = checkById.get(checkId);
          if (check) related.push(check);
        }
      }
      const statuses = related.map(check => check.status);
      let status: "covered" | "partial" | "unverified" | "uncovered";
      let reason: string | undefined;
      let hint: string | undefined;
      if (!related.length || statuses.includes("failed")) {
        status = "uncovered";
        reason = statuses.length
          ? "相关运行时检查未通过"
          : "没有可用的运行时证据";
      } else if (statuses.includes("blocked")) {
        status = "partial";
        reason = "相关检查被前置条件阻塞";
      } else {
        
        const pending = related.filter(check => (
          check.status === "skipped" && check.skippedReason !== "not_applicable"
        ));
        if (!pending.length) {
          status = "covered";
        } else {
          status = "unverified";
          const reasons: string[] = [];
          const hints: string[] = [];
          const collect = (value?: string) => {
            if (value && !reasons.includes(value)) reasons.push(value);
          };
          const collectHint = (value?: string) => {
            if (value && !hints.includes(value)) hints.push(value);
          };
          for (const check of pending) {
            switch (check.skippedReason) {
              case "config_disabled":
                collect("目标流程尚未启用");
                collectHint("启用流程后重新验证。");
                break;
              case "isolated_related_unavailable":
                collect("副本缺少关联数据");
                collectHint("改用 mode=in_place 或去掉关联字段样例。");
                break;
              case "mode_read_only":
                collect("未执行验证");
                collectHint("read_only 模式未写入数据。");
                break;
              default:
                collect("未执行验证");
                collectHint("提供 samples 可提升覆盖度。");
                break;
            }
          }
          reason = reasons.join("；") || undefined;
          hint = hints.join("；") || undefined;
        }
      }
      const degradation = degradationByKey.get(requirement.key);
      if (degradation) {
        if (status === "covered") status = "partial";
        reason = reason || degradation.reason;
      }
      requirements.push({
        key: requirement.key,
        status,
        ...(reason ? { reason } : {}),
        ...(hint ? { hint } : {}),
      });
    }
    const summary = {
      covered: requirements.filter(item => item.status === "covered").length,
      partial: requirements.filter(item => item.status === "partial").length,
      unverified: requirements.filter(item => item.status === "unverified").length,
      uncovered: requirements.filter(item => item.status === "uncovered").length,
    };
    return { requirements, summary };
  }

  private requirementCheckIds(
    target: AgentAppPlanRequirementTarget,
    formsByKey: Map<string, AgentAppPlan["forms"][number]>,
    flowsByKey: Map<string, NonNullable<AgentAppPlan["flows"]>[number]>,
  ): string[] {
    switch (target.type) {
      case "form":
        return [
          `structure.${target.key}`,
          `form_submit.${target.key}`,
          `required_validation.${target.key}`,
          `permission.${target.key}.create`,
        ];
      case "field": {
        const form = formsByKey.get(target.formKey);
        const field = form ? findPlanField(form, target.key) : undefined;
        return field?.formula
          ? [`formula.${target.formKey}.${target.key}`]
          : [
            `structure.${target.formKey}`,
            `form_submit.${target.formKey}`,
            `required_validation.${target.formKey}`,
          ];
      }
      case "view":
        return [`view_query.${target.formKey}.${target.key}`];
      case "page":
        return [`page_render.${target.key}`, `dashboard.${target.key}`];
      case "flow": {
        const flow = flowsByKey.get(target.key);
        return flow
          ? [
            `flow_trigger.${flow.formKey}.${target.key}`,
            `approval_route.${flow.formKey}.${target.key}`,
          ]
          : [];
      }
      default:
        return [];
    }
  }

  private buildNextActions(
    checks: AgentRuntimeCheck[],
    notes: AgentRuntimeNote[] = [],
  ): string[] {
    const actions: string[] = [];
    for (const check of checks) {
      if (check.status !== "failed" && check.status !== "blocked") continue;
      const action = check.hint || check.message;
      if (action && !actions.includes(action)) actions.push(action);
      if (actions.length >= 6) break;
    }
    for (const note of notes) {
      if (actions.length >= 6) break;
      if (note.hint && !actions.includes(note.hint)) actions.push(note.hint);
    }
    return actions;
  }

  private buildVerifyEvents(
    run: { events?: unknown[] },
    input: {
      status: "completed" | "failed";
      readiness?: AgentRuntimeReadiness;
      summary?: AgentRuntimeVerifyOutput["summary"];
      notes?: number;
      startedAt: number;
      durationMs: number;
    },
  ) {
    let seq = Array.isArray(run.events) ? run.events.length : 0;
    const at = input.startedAt + input.durationMs;
    return [
      {
        seq: ++seq,
        type: "tool.completed" as const,
        at,
        data: {
          status: input.status,
          readiness: input.readiness,
          summary: input.summary,
          notes: input.notes || 0,
          durationMs: input.durationMs,
        },
      },
      {
        seq: ++seq,
        type: "run.completed" as const,
        at,
        data: {
          status: input.status,
          summary: input.readiness || "",
          durationMs: input.durationMs,
        },
      },
    ];
  }
}
