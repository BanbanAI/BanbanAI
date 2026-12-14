import { SystemField } from "@common/types/system-field";
import { RuleFunc } from "@common/types/nocode";
import type {
  FormSortField,
  FormTableViewMeta,
  NocodeBody,
  NocodeMeta,
  NocodeStructure,
  OtherDataSource,
  TOC,
  ViewAction,
  ViewSetting,
} from "@common/types/nocode";
import type {
  Field,
  FieldExtra,
  FormOption,
  ProjectBody,
  Table,
  WidgetSoul,
} from "@common/types/project";
import {
  AGENT_APP_PLAN_DEFAULT_VIEWS,
  AGENT_APP_PLAN_KEY_PATTERN,
  AGENT_APP_PLAN_LIMITS,
  getAgentAppPlanWidgetTypeByDataType,
  isAgentAppPlanDataWidgetType,
} from "./agent-app-plan.constants";
import { normalizeAgentAppPlanEnumOptions } from "./agent-app-plan.widgetFactory";
import type {
  AgentAppPlan,
  AgentAppPlanApp,
  AgentAppPlanConditionRule,
  AgentAppPlanConditionValue,
  AgentAppPlanDegradation,
  AgentAppPlanEnumOption,
  AgentAppPlanField,
  AgentAppPlanFieldDefaultValue,
  AgentAppPlanFieldDefaultType,
  AgentAppPlanFieldPatch,
  AgentAppPlanFieldSource,
  AgentAppPlanFieldValidation,
  AgentAppPlanFilterRule,
  AgentAppPlanForm,
  AgentAppPlanFormPatch,
  AgentAppPlanIdFactory,
  AgentAppPlanIssue,
  AgentAppPlanIssueCode,
  AgentAppPlanPage,
  AgentAppPlanPagePatch,
  AgentAppPlanPatch,
  AgentAppPlanQuickCompute,
  AgentAppPlanQuickComputeCondition,
  AgentAppPlanRequirement,
  AgentAppPlanSerialNumber,
  AgentAppPlanSortField,
  AgentAppPlanView,
  AgentAppPlanViewAction,
  AgentDashboardAggregate,
  AgentDashboardBlock,
  AgentDashboardChartBlock,
  AgentDashboardDimension,
  AgentDashboardFilterControl,
  AgentDashboardFilterTarget,
  AgentDashboardLayout,
  AgentDashboardMeasure,
  AgentDashboardTheme,
  NormalizedAgentAppPlanField,
  NormalizedAgentAppPlanForm,
  NormalizedAgentAppPlanView,
  NormalizedAgentDashboardBlock,
} from "./agent-app-plan.types";
import {
  cloneAgentAppPlanViewActions,
  collectAgentAppPlanFlowKeysByTriggerNodeId,
  readAgentAppPlanViewActions,
} from "./agent-app-plan.viewActions";
import { readCurrencyCodeFromUnit } from "./dashboard/agent-dashboard.fidelity";
import {
  AGENT_DASHBOARD_AGGREGATE_SUMMARY,
  AGENT_DASHBOARD_BUCKET_BY_SUMMARY,
  AGENT_DASHBOARD_CATALOG,
  AGENT_DASHBOARD_STACK_WIDGET_TYPES,
  AGENT_DASHBOARD_SUPPORTED_BLOCK_TYPES,
  AGENT_DASHBOARD_SUPPORTED_CHART_KINDS,
  AGENT_DASHBOARD_VIEW_KEY_OPTION,
  getAgentDashboardChartCapability,
  readAgentDashboardStackChartKind,
  type AgentDashboardCatalogEntry,
} from "./dashboard/agent-dashboard.catalog";
import { degradeAgentDashboardBlocks } from "./dashboard/agent-dashboard.pageBlocks";
import { hasAgentDashboardWidgetManualModification } from "./dashboard/agent-dashboard.sign";
import { readAgentDashboardTheme } from "./dashboard/agent-dashboard.theme";

export type AgentAppPlanStorageField = {
  key: string;
  name: string;
  widgetType: string;
  fieldId: string;
  widgetId: string;
  subTableUID?: string;
  required?: boolean;
  requiredRule?: AgentAppPlanConditionRule;
  unique?: "form" | "global";
  readonly?: boolean;
  hidden?: boolean;
  description?: string;
  placeholder?: string;
  defaultValue?: AgentAppPlanFieldDefaultValue;
  defaultValueType?: AgentAppPlanFieldDefaultType;
  enumOptions?: AgentAppPlanEnumOption[];
  validation?: AgentAppPlanFieldValidation;
  source?: AgentAppPlanFieldSource;
  formula?: { path: "default-formula" | "compute-formula"; expression: string };
  quickCompute?: AgentAppPlanQuickCompute;
  compiledFormula?: string;
  serialNumber?: AgentAppPlanSerialNumber;
  children?: AgentAppPlanStorageField[];
};


type RawAgentAppPlanQuickCompute = {
  fieldToken: string;
  aggregateType?: string;
  dataFilter?: {
    logic?: string;
    conditions?: Array<Record<string, unknown>>;
  };
};

export type AgentAppPlanStorageView = {
  key: string;
  name: string;
  type: AgentAppPlanView["type"];
  viewUID: string;
  columns?: string[];
  hiddenColumns?: string[];
  columnOrder?: string[];
  filters?: AgentAppPlanFilterRule;
  actions?: AgentAppPlanViewAction[];
};

export type AgentAppPlanStorageForm = {
  key: string;
  name: string;
  group?: string;
  tableUID: string;
  fields: AgentAppPlanStorageField[];
  views: AgentAppPlanStorageView[];
  titleFieldKey?: string;
  defaultSort?: AgentAppPlanSortField[];
};

export type AgentAppPlanStoragePage = {
  key: string;
  name: string;
  
  group?: string;
  pageId: string;
  typography: AgentAppPlanPage["typography"];
  template: AgentAppPlanPage["template"];
  theme?: AgentDashboardTheme | null;
  
  blocks?: NormalizedAgentDashboardBlock[];
  
  manualWidgetCount?: number;
  
  manualModifiedBlocks?: string[];
};

export type AgentAppPlanStorageIndex = {
  connectionUID: string;
  app: AgentAppPlanApp;
  homePageKey: string | null;
  requirements?: AgentAppPlanRequirement[];
  degradations?: AgentAppPlanDegradation[];
  forms: AgentAppPlanStorageForm[];
  pages: AgentAppPlanStoragePage[];
};

export type AgentAppPlanStorageInput = {
  meta: NocodeMeta;
  body: NocodeBody;
  bindings: Record<string, string>;
  pageBodies?: Record<string, ProjectBody | null | undefined>;
  otherDataSources?: OtherDataSource[];
};

type BindingIndex = {
  formKeyByTableUID: Map<string, string>;
  fieldKeyByFieldId: Map<string, { formKey: string; fieldKey: string }>;
  viewKeyByViewUID: Map<string, { formKey: string; viewKey: string }>;
  pageKeyByPageId: Map<string, string>;
};

const readBindingIndex = (bindings: Record<string, string>): BindingIndex => {
  const result: BindingIndex = {
    formKeyByTableUID: new Map(),
    fieldKeyByFieldId: new Map(),
    viewKeyByViewUID: new Map(),
    pageKeyByPageId: new Map(),
  };
  for (const [bindingKey, objectId] of Object.entries(bindings || {})) {
    const separator = bindingKey.indexOf(":");
    if (separator < 0) continue;
    const objectType = bindingKey.slice(0, separator);
    const objectKey = bindingKey.slice(separator + 1);
    if (!objectId || !objectKey) continue;
    if (objectType === "form") {
      result.formKeyByTableUID.set(objectId, objectKey);
      continue;
    }
    if (objectType === "page") {
      result.pageKeyByPageId.set(objectId, objectKey);
      continue;
    }
    const dot = objectKey.indexOf(".");
    if (dot < 0) continue;
    const formKey = objectKey.slice(0, dot);
    const childKey = objectKey.slice(dot + 1);
    if (objectType === "field") {
      result.fieldKeyByFieldId.set(objectId, { formKey, fieldKey: childKey });
    } else if (objectType === "view") {
      result.viewKeyByViewUID.set(objectId, { formKey, viewKey: childKey });
    }
  }
  return result;
};

const sanitizeStorageKey = (prefix: string, value: string): string => {
  const normalized = value.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${prefix}_${normalized}`.slice(0, AGENT_APP_PLAN_LIMITS.maxKeyLength);
};

const readWidgetMap = (formOption: FormOption | undefined): Map<string, WidgetSoul> => {
  const result = new Map<string, WidgetSoul>();
  const visit = (widgets: WidgetSoul[] | undefined) => {
    for (const widget of widgets || []) {
      if (widget?.uid) result.set(widget.uid, widget);
      visit(widget?.widgets);
    }
  };
  visit(formOption?.widget?.widgets);
  return result;
};


const applyAgentAppPlanFormulaReadback = (form: AgentAppPlanStorageForm) => {
  const fieldKeyByToken = new Map<string, string>();
  const index = (
    fields: AgentAppPlanStorageField[],
    parentKeys: string[],
    parentWidgetIds: string[],
  ) => {
    for (const field of fields) {
      fieldKeyByToken.set(
        [form.tableUID, ...parentWidgetIds, field.widgetId].join("."),
        [...parentKeys, field.key].join("."),
      );
      if (field.children?.length) {
        index(field.children, [...parentKeys, field.key], [...parentWidgetIds, field.widgetId]);
      }
    }
  };
  index(form.fields, [], []);

  const toExpression = (compiled: string): string | undefined => {
    let unresolved = false;
    const expression = compiled.replace(
      /\[\[([^,\]]+),([^\]]+)\]\]/g,
      (raw, token: string, title: string) => {
        const fieldKey = fieldKeyByToken.get(token);
        if (!fieldKey) {
          unresolved = true;
          return raw;
        }
        return `[[field:${fieldKey},${title}]]`;
      },
    );
    return unresolved ? undefined : expression;
  };

  const visit = (fields: AgentAppPlanStorageField[]) => {
    for (const field of fields) {
      if (field.compiledFormula && !field.formula) {
        const expression = toExpression(field.compiledFormula);
        if (expression) {
          field.formula = {
            path: field.widgetType === "widget.form.autoCompute"
              ? "compute-formula"
              : "default-formula",
            expression,
          };
        }
      }
      if (field.children?.length) visit(field.children);
    }
  };
  visit(form.fields);
};

const readEnumOptions = (
  extra: FieldExtra,
  widget: WidgetSoul | undefined,
): AgentAppPlanEnumOption[] | undefined => {
  const choices = (extra as Record<string, unknown>).choices;
  const source = Array.isArray(choices)
    ? choices
    : (() => {
      const options = widget?.options as Record<string, unknown> | undefined;
      for (const value of Object.values(options || {})) {
        if (value && typeof value === "object" && Array.isArray((value as { options?: unknown }).options)) {
          return (value as { options: unknown[] }).options;
        }
      }
      return undefined;
    })();
  if (!Array.isArray(source)) return undefined;
  const normalized = source
    .map(item => {
      if (typeof item === "string") {
        return { label: item.trim(), value: item.trim() };
      }
      if (item && typeof item === "object") {
        const record = item as { label?: unknown; value?: unknown };
        const label = String(record.label ?? "").trim();
        const value = String(record.value ?? label).trim();
        return label && value ? { label, value } : null;
      }
      return null;
    })
    .filter((item): item is AgentAppPlanEnumOption => !!item);
  return normalized.length ? normalized : undefined;
};

const AGENT_APP_PLAN_RUNTIME_DEFAULT_TYPES = new Set<AgentAppPlanFieldDefaultType>([
  "currentDate",
  "currentTime",
]);

const readFieldDefaultType = (
  extra: FieldExtra,
  widget: WidgetSoul | undefined,
): AgentAppPlanFieldDefaultType | undefined => {
  const options = widget?.options as Record<string, unknown> | undefined;
  for (const value of [extra.defaultValueType, options?.["default-type"]]) {
    if (typeof value === "string" && AGENT_APP_PLAN_RUNTIME_DEFAULT_TYPES.has(value as AgentAppPlanFieldDefaultType)) {
      return value as AgentAppPlanFieldDefaultType;
    }
  }
  return undefined;
};

const readDefaultValue = (
  extra: FieldExtra,
  widget: WidgetSoul | undefined,
): AgentAppPlanFieldDefaultValue | undefined => {
  if (AGENT_APP_PLAN_RUNTIME_DEFAULT_TYPES.has(extra.defaultValueType as AgentAppPlanFieldDefaultType)) {
    return undefined;
  }
  if (extra.defaultValueType === "custom") {
    const value = extra.defaultValue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(item => String(item));
    }
    return undefined;
  }
  const options = widget?.options as Record<string, unknown> | undefined;
  const value = options?.["default-value"];
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => String(item));
  }
  return undefined;
};

type StorageConditionRule = {
  logic: "AND" | "OR";
  conditions: Array<{ uid: string; func: string; value: unknown }>;
};

const readConditionRule = (value: unknown): StorageConditionRule | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const record = value as { logic?: unknown; conditions?: unknown };
  if (!Array.isArray(record.conditions)) return undefined;
  const conditions: StorageConditionRule["conditions"] = [];
  for (const item of record.conditions) {
    if (!item || typeof item !== "object") continue;
    const condition = item as { uid?: unknown; func?: unknown; value?: unknown };
    const uid = String(condition.uid || "");
    if (!uid) continue;
    conditions.push({
      uid,
      func: String(condition.func || ""),
      value: condition.value ?? null,
    });
  }
  if (!conditions.length) return undefined;
  return { logic: record.logic === "OR" ? "OR" : "AND", conditions };
};

const readUniqueMode = (
  extra: FieldExtra,
  widgetOptions: Record<string, unknown>,
): "form" | "global" | undefined => {
  if (extra.isGlobalUnique === true || widgetOptions["global-unique"] === true) return "global";
  if (extra.isUnique === true || widgetOptions.unique === true) return "form";
  return undefined;
};

const readReadonly = (
  extra: FieldExtra,
  widgetOptions: Record<string, unknown>,
): boolean | undefined => (
  widgetOptions["readonly-mode"] === "on"
  || widgetOptions["is-readonly"] === true
  || extra.readonlyMode === "on"
  || extra.isReadonly === true
    ? true
    : undefined
);

const readHidden = (
  extra: FieldExtra,
  widgetOptions: Record<string, unknown>,
): boolean | undefined => (
  widgetOptions["is-hidden"] === true || extra.isHidden === true ? true : undefined
);

const readValidation = (
  extra: FieldExtra,
  widgetOptions: Record<string, unknown>,
): AgentAppPlanFieldValidation | undefined => {
  const validation: AgentAppPlanFieldValidation = {};
  const format = widgetOptions["validation-format"] ?? extra.validationFormat;
  if (typeof format === "string" && format && format !== "none") {
    validation.pattern = format;
  }
  if (widgetOptions["word-count"] === true || extra.wordLimit === true) {
    const range = widgetOptions["word-count-range"] ?? extra.wordRange;
    if (Array.isArray(range) && range.length === 2) {
      validation.minLength = Number(range[0]);
      validation.maxLength = Number(range[1]);
    }
  }
  if (widgetOptions["number-range"] === true || extra.numberRange === true) {
    const range = widgetOptions.range ?? extra.range;
    if (Array.isArray(range) && range.length === 2) {
      const min = Number(range[0]);
      const max = Number(range[1]);
      if (min !== Number.MIN_SAFE_INTEGER) validation.min = min;
      if (max !== Number.MAX_SAFE_INTEGER) validation.max = max;
    }
  }
  return Object.keys(validation).length ? validation : undefined;
};

const readRelationFilter = (
  value: unknown,
  formKey: string,
  bindings: BindingIndex,
): AgentAppPlanFilterRule | undefined => {
  const rule = value as { logic?: unknown; conditions?: unknown } | undefined;
  if (!rule || !Array.isArray(rule.conditions) || !rule.conditions.length) return undefined;
  const conditions: AgentAppPlanFilterRule["conditions"] = [];
  for (const raw of rule.conditions) {
    const condition = raw as {
      uid?: unknown;
      func?: unknown;
      value?: unknown;
      fieldType?: unknown;
      comparisonUid?: unknown;
    } | null;
    const fieldType = String(condition?.fieldType || "");
    if (fieldType === "FIELD" || fieldType === "FORM" || condition?.comparisonUid) {
      return undefined;
    }
    const uid = String(condition?.uid || "");
    const resolved = bindings.fieldKeyByFieldId.get(uid);
    if (!resolved || resolved.formKey !== formKey || !condition?.func) return undefined;
    conditions.push({
      fieldKey: resolved.fieldKey,
      func: condition.func as RuleFunc,
      ...(condition.value !== undefined ? { value: condition.value as AgentAppPlanFilterRule["conditions"][number]["value"] } : {}),
    });
  }
  return {
    logic: rule.logic === "OR" ? "OR" : "AND",
    conditions,
  };
};

const readField = (input: {
  formKey: string;
  field: Field;
  columnByWidgetId: Map<string, { uid: string; subType?: string; type: string }>;
  bindings: BindingIndex;
  widgetMap: Map<string, WidgetSoul>;
  tableByUID: Map<string, Table>;
  optionTableByUID: Map<string, { columns: Array<{ uid: string; subType?: string; type: string }> }>;
  connectionUID: string;
  sourceTokens: Map<string, string>;
  quickComputeTokens: Map<string, RawAgentAppPlanQuickCompute>;
  requiredRules: Map<string, StorageConditionRule>;
  otherDataSources: OtherDataSource[];
}): AgentAppPlanStorageField | null => {
  const { field, formKey, bindings, widgetMap, columnByWidgetId } = input;
  const extra = (field.meta?.extra || {}) as FieldExtra;
  const widgetId = String(field.meta?.uid || field.uid || "").replace(/^f_/, "");
  const column = columnByWidgetId.get(widgetId);
  const fieldId = String(field.uid || "");
  if (!fieldId || !widgetId) return null;
  const widget = widgetMap.get(widgetId);
  const widgetOptions = (widget?.options || {}) as Record<string, unknown>;
  const binding = bindings.fieldKeyByFieldId.get(fieldId);
  const key = binding && binding.formKey === formKey
    ? binding.fieldKey
    : sanitizeStorageKey("unbound", fieldId);
  const widgetType = String(extra.widgetType || "")
    || getAgentAppPlanWidgetTypeByDataType(field.type, field.meta?.subType || column?.subType)
    || "widget.form.textInput";

  const optionComputeType = typeof widgetOptions["compute-type"] === "string"
    ? String(widgetOptions["compute-type"])
    : "";
  const isQuickCompute = widgetType === "widget.form.autoCompute"
    && (
      extra.computeType === "quickCompute"
      || (!extra.formula && optionComputeType === "quickCompute")
    );
  const extraToken = Array.isArray(extra.otherTableFieldUID)
    ? (extra.otherTableFieldUID as unknown[]).map(String).join(".")
    : "";
  const optionToken = typeof widgetOptions["other-table-field"] === "string"
    ? String(widgetOptions["other-table-field"])
    : "";
  const quickComputeToken = isQuickCompute ? extraToken || optionToken : "";

  const sourceToken = !isQuickCompute && typeof extra["other-table-field"] === "string"
    ? String(extra["other-table-field"])
    : "";
  if (sourceToken) {
    input.sourceTokens.set(`${formKey}.${key}`, sourceToken);
  }
  if (quickComputeToken) {
    const aggregateType = typeof extra.aggregateType === "string"
      ? String(extra.aggregateType)
      : typeof widgetOptions["aggregate-type"] === "string"
        ? String(widgetOptions["aggregate-type"])
        : undefined;
    const rawFilter = extra.dataFilter ?? widgetOptions["data-filter"];
    const dataFilter = rawFilter && typeof rawFilter === "object"
      ? rawFilter as RawAgentAppPlanQuickCompute["dataFilter"]
      : undefined;
    input.quickComputeTokens.set(`${formKey}.${key}`, {
      fieldToken: quickComputeToken,
      ...(aggregateType ? { aggregateType } : {}),
      ...(dataFilter ? { dataFilter } : {}),
    });
  }

  let relationSource: AgentAppPlanFieldSource | undefined;
  if (widgetType === "widget.form.relatedData") {
    const connectionTable = typeof widgetOptions.connectionTable === "string"
      ? widgetOptions.connectionTable
      : "";
    const [targetConnectionUID, targetTableUID] = connectionTable.split(",");
    const otherDataSource = targetConnectionUID && targetTableUID
      ? input.otherDataSources.find(source => (
        String(source.uid) === targetConnectionUID
        && (source.tables || []).some(table => String(table.uid) === targetTableUID)
      ))
      : undefined;
    const targetFormKey = targetTableUID
      ? bindings.formKeyByTableUID.get(targetTableUID)
      : undefined;
    if (otherDataSource) {
      relationSource = {
        type: "other-data-source",
        appId: otherDataSource.nocodeId,
        tableUID: targetTableUID,
        ...(widgetOptions.dataMode === "multiple" ? { multiple: true } : {}),
      };
    } else if (targetFormKey && input.tableByUID.has(targetTableUID)) {
      const filter = readRelationFilter(widgetOptions["form-data-filter"], targetFormKey, bindings);
      relationSource = {
        type: "related-form",
        formKey: targetFormKey,
        ...(widgetOptions.dataMode === "multiple" ? { multiple: true } : {}),
        ...(filter ? { filter } : {}),
      };
    }
  }

  const children: AgentAppPlanStorageField[] = [];
  const subTableUID = Array.isArray(extra.subTableUID) && extra.subTableUID.length >= 2
    ? String(extra.subTableUID[1])
    : undefined;
  if (subTableUID) {
    const subTable = input.tableByUID.get(subTableUID);
    const subOptionTable = input.optionTableByUID.get(
      String(subTable?.meta?.uid || ""),
    ) || input.optionTableByUID.get(subTableUID);
    const subColumns = new Map(
      (subOptionTable?.columns || []).map(item => [String(item.uid), item]),
    );
    for (const child of subTable?.fields || []) {
      if (child.meta?.isSystem) continue;
      if (child.meta?.name === SystemField.KEY) continue;
      const childField = readField({
        ...input,
        field: child,
        columnByWidgetId: subColumns,
      });
      if (childField) children.push(childField);
    }
  }

  const defaultValue = readDefaultValue(extra, widget);
  const defaultValueType = readFieldDefaultType(extra, widget);
  const enumOptions = readEnumOptions(extra, widget);
  const description = typeof widgetOptions["show-description"] === "string"
    ? String(widgetOptions["show-description"])
    : undefined;
  const placeholder = typeof widgetOptions.placeholder === "string"
    ? String(widgetOptions.placeholder)
    : undefined;
  const requiredRule = readConditionRule(
    extra.requiredRule ?? widgetOptions["field-required"],
  );
  if (requiredRule) input.requiredRules.set(`${formKey}.${key}`, requiredRule);
  const unique = readUniqueMode(extra, widgetOptions);
  const readonly = readReadonly(extra, widgetOptions);
  const hidden = readHidden(extra, widgetOptions);
  const validation = readValidation(extra, widgetOptions);

  return {
    key,
    name: String(field.alias || field.meta?.name || key),
    widgetType,
    fieldId,
    widgetId,
    ...(subTableUID ? { subTableUID } : {}),
    ...(extra.isRequired || extra.requiredMode === "on" ? { required: true } : {}),
    ...(unique ? { unique } : {}),
    ...(readonly ? { readonly } : {}),
    ...(hidden ? { hidden } : {}),
    ...(description ? { description } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    ...(defaultValueType ? { defaultValueType } : {}),
    ...(enumOptions ? { enumOptions } : {}),
    ...(validation ? { validation } : {}),
    ...(relationSource ? { source: relationSource } : {}),
    ...(extra.formula ? { compiledFormula: String(extra.formula) } : {}),
    ...(children.length ? { children } : {}),
  };
};

const readColumnOrder = (
  columnOrders: ViewSetting["columnOrders"],
  fieldKeyByFieldId: Map<string, string>,
): string[] | undefined => {
  const root = (columnOrders as Record<string, Record<string, number>> | undefined)?.__root__;
  if (!root || typeof root !== "object") return undefined;
  const entries = Object.entries(root);
  if (!entries.length) return undefined;
  const fieldKeys: string[] = [];
  for (const [fieldId] of entries.sort((left, right) => Number(left[1]) - Number(right[1]))) {
    const fieldKey = fieldKeyByFieldId.get(String(fieldId));
    if (!fieldKey) return undefined;
    fieldKeys.push(fieldKey);
  }
  return fieldKeys;
};

const readViewFilters = (
  rule: ViewSetting["viewFilterRules"],
  fieldKeyByFieldId: Map<string, string>,
): AgentAppPlanFilterRule | undefined => {
  const conditions = rule?.conditions;
  if (!Array.isArray(conditions) || !conditions.length) return undefined;
  const result: AgentAppPlanFilterRule["conditions"] = [];
  for (const condition of conditions) {
    const fieldKey = fieldKeyByFieldId.get(String(condition?.uid || ""));
    if (!fieldKey) return undefined;
    result.push({
      fieldKey,
      func: condition.func,
      ...(condition.value !== undefined ? { value: condition.value } : {}),
    });
  }
  return {
    logic: rule?.logic === "OR" ? "OR" : "AND",
    conditions: result,
  };
};

const cloneViewFilters = (
  filters?: AgentAppPlanFilterRule,
): AgentAppPlanFilterRule | undefined => (filters
  ? {
    logic: filters.logic,
    conditions: filters.conditions.map(condition => ({
      ...condition,
      ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
    })),
  }
  : undefined);

const readViews = (input: {
  formKey: string;
  tableUID: string;
  views: TOC;
  bindings: BindingIndex;
  fields: AgentAppPlanStorageField[];
  process?: FormOption["process"];
  flowKeyByFlowId: Map<string, string>;
}): AgentAppPlanStorageView[] => {
  const settings = (input.views?.[input.tableUID] || []) as ViewSetting[];
  const fieldKeyByFieldId = new Map(input.fields.map(field => [field.fieldId, field.key]));
  const flowKeyByTriggerNodeId = collectAgentAppPlanFlowKeysByTriggerNodeId({
    process: input.process,
    flowKeyByFlowId: input.flowKeyByFlowId,
  });
  return settings.map((view, index) => {
    const binding = input.bindings.viewKeyByViewUID.get(String(view.uid));
    const key = binding && binding.formKey === input.formKey
      ? binding.viewKey
      : sanitizeStorageKey("unbound", String(view.uid || index));
    const hiddenColumns = Array.isArray(view.hiddenColumns)
      ? new Set(view.hiddenColumns.map(fieldId => String(fieldId)))
      : undefined;
    const columnOrder = view.type === "table"
      ? readColumnOrder(view.columnOrders, fieldKeyByFieldId)
      : undefined;
    const filters = view.type === "form"
      ? undefined
      : readViewFilters(view.viewFilterRules, fieldKeyByFieldId);
    const actions = readAgentAppPlanViewActions({
      actions: view.actions,
      flowKeyByTriggerNodeId,
    });
    const visibleFieldKeys = input.fields
      .filter(field => isAgentAppPlanDataWidgetType(field.widgetType))
      .filter(field => !hiddenColumns?.has(field.fieldId))
      .map(field => field.key);
    const hiddenFieldKeys = hiddenColumns
      ? input.fields
        .filter(field => hiddenColumns.has(field.fieldId))
        .map(field => field.key)
      : [];
    const columnKeys = columnOrder
      ? [
        ...columnOrder.filter(key => visibleFieldKeys.includes(key)),
        ...visibleFieldKeys.filter(key => !columnOrder.includes(key)),
      ]
      : visibleFieldKeys;
    return {
      key,
      name: String(view.name || key),
      type: view.type,
      viewUID: String(view.uid || ""),
      ...(hiddenColumns || columnOrder ? { columns: columnKeys } : {}),
      ...(hiddenFieldKeys.length ? { hiddenColumns: hiddenFieldKeys } : {}),
      ...(columnOrder ? { columnOrder } : {}),
      ...(filters ? { filters } : {}),
      ...(actions ? { actions } : {}),
    };
  });
};

const flattenStructure = (structure: NocodeStructure[]): NocodeStructure[] => (
  structure.flatMap(node => [
    node,
    ...(node.children?.length ? flattenStructure(node.children) : []),
  ])
);

type DashboardReadContext = {
  formKeyByTableUID: Map<string, string>;
  fieldKeyByFieldId: Map<string, { formKey: string; fieldKey: string }>;
};

const DASHBOARD_SECTION_ENTRY = AGENT_DASHBOARD_CATALOG.find(
  entry => entry.blockType === "section",
) as AgentDashboardCatalogEntry;


const DASHBOARD_ENTRY_BY_WIDGET_TYPE = new Map<string, AgentDashboardCatalogEntry>(
  AGENT_DASHBOARD_CATALOG
    .filter(entry => entry.blockType !== "section")
    .map(entry => [entry.widgetType, entry] as const),
);

const readDashboardEntry = (widget: WidgetSoul): AgentDashboardCatalogEntry | undefined => {
  const options = widget.options as Record<string, unknown> | undefined;
  if (
    String(widget.type) === "widget.basic.text"
    && options?.["agent-dashboard-section"] === true
  ) {
    return DASHBOARD_SECTION_ENTRY;
  }
  return DASHBOARD_ENTRY_BY_WIDGET_TYPE.get(String(widget.type))
    ?? DASHBOARD_STACK_ENTRY_BY_WIDGET_TYPE.get(String(widget.type));
};


const DASHBOARD_STACK_ENTRY_BY_WIDGET_TYPE = new Map<string, AgentDashboardCatalogEntry>(
  Object.entries(AGENT_DASHBOARD_STACK_WIDGET_TYPES).flatMap(([chart, widgetType]) => {
    if (!widgetType) return [];
    const entry = AGENT_DASHBOARD_CATALOG.find(
      item => item.blockType === "chart" && item.chart === chart,
    );
    return entry ? [[widgetType, entry] as const] : [];
  }),
);

const AGGREGATE_BY_SUMMARY: Record<string, AgentDashboardAggregate> = {};
for (const [aggregate, summary] of Object.entries(AGENT_DASHBOARD_AGGREGATE_SUMMARY)) {
  AGGREGATE_BY_SUMMARY[summary] = aggregate as AgentDashboardAggregate;
}

const FILTER_CONTROL_BY_RULE: Record<string, AgentDashboardFilterControl> = {
  [RuleFunc.EQUAL]: "select",
  [RuleFunc.IN]: "multiSelect",
  [RuleFunc.CONTAIN_ANY]: "multiSelect",
  [RuleFunc.TIME_BETWEEN]: "dateRange",
  [RuleFunc.BETWEEN]: "numberRange",
};

const isSupportedDashboardEntry = (entry: AgentDashboardCatalogEntry): boolean => (
  (AGENT_DASHBOARD_SUPPORTED_BLOCK_TYPES as readonly string[]).includes(entry.blockType)
  && (
    entry.blockType !== "chart"
    || (AGENT_DASHBOARD_SUPPORTED_CHART_KINDS as readonly string[]).includes(String(entry.chart))
  )
);

const readDashboardFieldValue = (value: unknown): {
  tableUID: string;
  fieldUID: string;
  summary: string;
  alias?: string;
} | null => {
  const item = (Array.isArray(value) ? value[0] : value) as
    | { uid?: unknown; summary?: unknown; alias?: unknown }
    | undefined;
  const uid = Array.isArray(item?.uid) ? item.uid : [];
  if (uid.length < 3) return null;
  const alias = typeof item?.alias === "string" && item.alias.trim()
    ? item.alias.trim()
    : undefined;
  return {
    tableUID: String(uid[1]),
    fieldUID: String(uid[2]),
    summary: typeof item?.summary === "string" ? item.summary : "",
    ...(alias ? { alias } : {}),
  };
};

const readDashboardFieldKey = (
  fieldUID: string,
  context: DashboardReadContext,
): string | undefined => context.fieldKeyByFieldId.get(fieldUID)?.fieldKey;

const readDashboardFieldAlias = (
  value: unknown,
  options: Record<string, unknown>,
): string | undefined => {
  const item = (Array.isArray(value) ? value[0] : value) as { uid?: unknown } | undefined;
  const uid = Array.isArray(item?.uid) ? item.uid : [];
  const aliases = options["field-alias"];
  if (uid.length < 3 || !aliases || typeof aliases !== "object" || Array.isArray(aliases)) {
    return undefined;
  }
  const alias = (aliases as Record<string, unknown>)[uid.map(String).join("|")];
  return typeof alias === "string" && alias.trim() ? alias.trim() : undefined;
};

const readDashboardFormKey = (
  value: unknown,
  context: DashboardReadContext,
): string | undefined => {
  const ref = readDashboardFieldValue(value);
  const formKey = ref ? context.formKeyByTableUID.get(ref.tableUID) : undefined;
  return formKey || undefined;
};

const readDashboardMeasure = (
  value: unknown,
  context: DashboardReadContext,
): AgentDashboardMeasure | null => {
  const ref = readDashboardFieldValue(value);
  if (!ref) return null;
  const fieldKey = readDashboardFieldKey(ref.fieldUID, context);
  return {
    ...(fieldKey ? { fieldKey } : {}),
    aggregate: AGGREGATE_BY_SUMMARY[ref.summary] || "count",
    ...(ref.alias ? { label: ref.alias } : {}),
  };
};

const readDashboardDimension = (
  value: unknown,
  context: DashboardReadContext,
): AgentDashboardDimension | null => {
  const ref = readDashboardFieldValue(value);
  const fieldKey = ref ? readDashboardFieldKey(ref.fieldUID, context) : undefined;
  if (!fieldKey) return null;
  const bucket = ref ? AGENT_DASHBOARD_BUCKET_BY_SUMMARY[ref.summary] : undefined;
  return {
    fieldKey,
    ...(bucket ? { bucket } : {}),
    ...(ref?.alias ? { label: ref.alias } : {}),
  };
};

const readDashboardFieldKeys = (value: unknown, context: DashboardReadContext): string[] => (
  Array.isArray(value)
    ? value
      .map(uid => readDashboardFieldKey(String(uid), context))
      .filter((fieldKey): fieldKey is string => Boolean(fieldKey))
    : []
);

const readSortFields = (
  value: unknown,
  formKey: string,
  fieldKeyByFieldId: DashboardReadContext["fieldKeyByFieldId"],
): AgentAppPlanSortField[] => {
  if (!Array.isArray(value)) return [];
  const result: AgentAppPlanSortField[] = [];
  for (const item of value) {
    const record = item as Partial<FormSortField> | null;
    const fieldUID = String(record?.field || "");
    const order = Number(record?.value);
    if (!fieldUID || (order !== 1 && order !== -1)) continue;
    const binding = fieldKeyByFieldId.get(fieldUID);
    if (!binding || binding.formKey !== formKey) continue;
    if (result.some(existing => existing.fieldKey === binding.fieldKey)) continue;
    result.push({ fieldKey: binding.fieldKey, order: order === -1 ? "desc" : "asc" });
  }
  return result.slice(0, AGENT_APP_PLAN_LIMITS.maxSortFields);
};

const readDashboardTableSort = (
  value: unknown,
  formKey: string,
  context: DashboardReadContext,
): AgentAppPlanSortField[] => {
  const meta = value as { sort?: unknown } | undefined;
  return readSortFields(meta?.sort, formKey, context.fieldKeyByFieldId);
};

const readDashboardFieldList = (value: unknown): unknown[] => (
  Array.isArray(value) ? value : []
);


const readDashboardSameSourceValues = (
  values: unknown[],
  formKey: string,
  context: DashboardReadContext,
): boolean => values.every((value) => {
  const ref = readDashboardFieldValue(value);
  if (!ref) return false;
  return context.fieldKeyByFieldId.get(ref.fieldUID)?.formKey === formKey;
});

const readDashboardLayout = (
  options: Record<string, unknown>,
): AgentDashboardLayout | undefined => {
  const x = Number(options["grid-left"]);
  const y = Number(options["grid-top"]);
  const w = Number(options["grid-width"]);
  const h = Number(options["grid-height"]);
  if (![x, y, w, h].every(Number.isFinite)) return undefined;
  return { x, y, w, h };
};

const readDashboardTitle = (
  options: Record<string, unknown>,
  blockType: AgentDashboardCatalogEntry["blockType"],
): string | undefined => {
  if (blockType === "text") return undefined;
  if (blockType === "metric" && options["card-title"] === true) {
    const cardTitle = options["card-title-text"];
    if (typeof cardTitle === "string" && cardTitle.trim()) return cardTitle;
  }
  
  const optionName = blockType === "filter" ? "custom-widget-title" : "widget-title";
  const textOptionName = blockType === "filter" ? "custom-widget-title-text" : "widget-title-text";
  if (options[optionName] !== true) return undefined;
  const title = options[textOptionName];
  return typeof title === "string" && title.trim() ? title : undefined;
};

const readDashboardMetricFormat = (
  options: Record<string, unknown>,
): { format?: "number" | "currency" | "percent"; currencyCode?: string } => {
  if (options["percentage-format"] === "percent") return { format: "percent" };
  const unit = typeof options["unit-text"] === "string" ? options["unit-text"].trim() : "";
  if (unit) {
    const currencyCode = readCurrencyCodeFromUnit(unit);
    return { format: "currency", ...(currencyCode ? { currencyCode } : {}) };
  }
  if (options["comma-display"] === true) return { format: "number" };
  return {};
};


const readDashboardTrendFormat = (
  options: Record<string, unknown>,
): { format: "number" | "currency" | "percent"; currencyCode?: string } => {
  if (options["trend-data-format"] === "percent") return { format: "percent" };
  const unit = options.unit === true && typeof options["unit-text"] === "string"
    ? options["unit-text"].trim()
    : "";
  if (unit) {
    const currencyCode = readCurrencyCodeFromUnit(unit);
    return { format: "currency", ...(currencyCode ? { currencyCode } : {}) };
  }
  return { format: "number" };
};

const readDashboardChartSort = (input: {
  options: Record<string, unknown>;
  dimensionUID?: string;
  measureUIDs: string[];
}): AgentDashboardChartBlock["sort"] | undefined => {
  const fieldUID = typeof input.options["fields-data-sort-fields"] === "string"
    ? input.options["fields-data-sort-fields"]
    : undefined;
  if (!fieldUID) return undefined;
  const order = input.options["fields-data-sort-orderby"] === -1 ? "desc" : "asc";
  if (input.dimensionUID && fieldUID === input.dimensionUID) {
    return { by: "dimension", order };
  }
  const index = input.measureUIDs.indexOf(fieldUID);
  if (index < 0) return undefined;
  return { by: "measure", ...(index > 0 ? { index } : {}), order };
};

const readDashboardFilterDefault = (
  options: Record<string, unknown>,
  control: AgentDashboardFilterControl,
): string | string[] | [string, string] | [number, number] | undefined => {
  if (control === "select") {
    const value = options["relationship-default-option-value-single"];
    return typeof value === "string" ? value : undefined;
  }
  if (control === "multiSelect") {
    const value = options["relationship-default-option-value-multiple"];
    return Array.isArray(value) && value.every(item => typeof item === "string")
      ? value as string[]
      : undefined;
  }
  if (control === "dateRange") {
    const start = options["relationship-default-option-value-range-date-v1"];
    const end = options["relationship-default-option-value-range-date-v2"];
    return typeof start === "string" && typeof end === "string" ? [start, end] : undefined;
  }
  const start = options["relationship-default-option-value-range-number-v1"];
  const end = options["relationship-default-option-value-range-number-v2"];
  return typeof start === "number" && typeof end === "number" ? [start, end] : undefined;
};

const readDashboardTextAlign = (
  options: Record<string, unknown>,
): "left" | "center" | "right" | undefined => {
  const value = options["text-position"];
  return value === "left" || value === "center" || value === "right" ? value : undefined;
};

const readDashboardFilterTargets = (input: {
  options: Record<string, unknown>;
  uidToBlockKey: Map<string, string>;
  context: DashboardReadContext;
}): AgentDashboardFilterTarget[] | null => {
  const relationship = input.options["relationship-field"] as
    | { linkageWidgets?: unknown; linkageFields?: unknown }
    | undefined;
  const widgets = Array.isArray(relationship?.linkageWidgets)
    ? relationship.linkageWidgets.map(uid => String(uid))
    : [];
  const fields = (
    relationship?.linkageFields && typeof relationship.linkageFields === "object"
      ? relationship.linkageFields
      : {}
  ) as Record<string, unknown>;
  const fieldUIDs = Object.keys(fields).filter(uid => Array.isArray(fields[uid]));
  if (!widgets.length || !fieldUIDs.length) return null;
  const targets: AgentDashboardFilterTarget[] = [];
  for (const widgetUid of widgets) {
    const blockKey = input.uidToBlockKey.get(widgetUid);
    if (!blockKey) return null;
    const fieldUID = fieldUIDs.find(uid => (fields[uid] as unknown[]).map(String).includes(widgetUid));
    const fieldKey = fieldUID ? readDashboardFieldKey(fieldUID, input.context) : undefined;
    targets.push({ blockKey, ...(fieldKey ? { fieldKey } : {}) });
  }
  return targets;
};

const readDashboardBlock = (input: {
  widget: WidgetSoul;
  blockKey: string;
  entry: AgentDashboardCatalogEntry;
  context: DashboardReadContext;
  uidToBlockKey: Map<string, string>;
  seenKeys: Set<string>;
}): NormalizedAgentDashboardBlock | null => {
  const { widget, blockKey, entry, context, uidToBlockKey, seenKeys } = input;
  const options = (widget.options || {}) as Record<string, unknown>;
  const layout = readDashboardLayout(options);
  const viewKey = typeof options[AGENT_DASHBOARD_VIEW_KEY_OPTION] === "string"
    ? String(options[AGENT_DASHBOARD_VIEW_KEY_OPTION]).trim()
    : "";
  const base = {
    key: blockKey,
    widgetUid: String(widget.uid || ""),
    ...(layout ? { layout } : {}),
    ...(viewKey ? { viewKey } : {}),
  };
  const title = readDashboardTitle(options, entry.blockType);
  if (entry.blockType === "metric") {
    const value = readDashboardMeasure(options["axis-value"], context);
    const formKey = readDashboardFormKey(options["axis-value"], context);
    return value && formKey
      ? {
        ...base,
        type: "metric",
        ...(title ? { title } : {}),
        formKey,
        value,
        ...readDashboardMetricFormat(options),
      }
      : null;
  }
  if (entry.blockType === "trend") {
    const value = readDashboardMeasure(options["axis-value"], context);
    const formKey = readDashboardFormKey(options["axis-value"], context);
    return value && formKey
      ? {
        ...base,
        type: "trend",
        ...(title ? { title } : {}),
        formKey,
        value,
        ...readDashboardTrendFormat(options),
      }
      : null;
  }
  if (entry.blockType === "pivot") {
    const rowValues = readDashboardFieldList(options["row-fields"]);
    const columnValues = readDashboardFieldList(options["column-fields"]);
    const indicatorValues = readDashboardFieldList(options["indicator-fields"]);
    const allValues = [...rowValues, ...columnValues, ...indicatorValues];
    const formKey = readDashboardFormKey(allValues[0], context);
    if (!formKey || (!rowValues.length && !columnValues.length)) return null;
    if (!readDashboardSameSourceValues(allValues, formKey, context)) return null;
    const rows = rowValues
      .map(value => readDashboardDimension(value, context))
      .filter((dimension): dimension is AgentDashboardDimension => Boolean(dimension));
    const columns = columnValues
      .map(value => readDashboardDimension(value, context))
      .filter((dimension): dimension is AgentDashboardDimension => Boolean(dimension));
    const indicators = indicatorValues
      .map(value => readDashboardMeasure(value, context))
      .filter((measure): measure is AgentDashboardMeasure => Boolean(measure));
    if (
      rows.length !== rowValues.length
      || columns.length !== columnValues.length
      || !indicators.length
      || indicators.length !== indicatorValues.length
    ) {
      return null;
    }
    return {
      ...base,
      type: "pivot",
      ...(title ? { title } : {}),
      formKey,
      rows,
      columns,
      indicators,
    };
  }
  if (entry.blockType === "chart" && entry.chart) {
    const capability = getAgentDashboardChartCapability(entry.chart);
    const isGauge = capability.family === "value";
    const isCategory = capability.family === "category";
    const dimensionSource = isCategory
      ? options["axis-category"]
      : isGauge ? undefined : options["axis-x"];
    const measureSource = isCategory || isGauge ? options["axis-value"] : options["axis-y"];
    const dimension = readDashboardDimension(dimensionSource, context);
    const measureValues = Array.isArray(measureSource) ? measureSource : [measureSource];
    const measures = measureValues.flatMap((item) => {
      const measure = readDashboardMeasure(item, context);
      if (!measure) return [];
      const label = readDashboardFieldAlias(item, options);
      return [label ? { ...measure, label } : measure];
    });
    const formKey = readDashboardFormKey(isGauge ? measureSource : dimensionSource, context);
    if (!measures.length || !formKey) return null;
    if (!isGauge && !dimension) return null;
    const seriesBy = capability.seriesBy
      ? readDashboardDimension(options["axis-group"], context)
      : undefined;
    const sort = capability.sort
      ? readDashboardChartSort({
        options,
        dimensionUID: readDashboardFieldValue(dimensionSource)?.fieldUID,
        measureUIDs: measureValues
          .map(item => readDashboardFieldValue(item)?.fieldUID)
          .filter((uid): uid is string => Boolean(uid)),
      })
      : undefined;
    const stackVariant = readAgentDashboardStackChartKind(String(widget.type));
    return {
      ...base,
      type: "chart",
      ...(title ? { title } : {}),
      formKey,
      chart: entry.chart,
      dimensions: dimension ? [dimension] : [],
      measures,
      ...(seriesBy ? { seriesBy: seriesBy.fieldKey } : {}),
      ...(stackVariant ? { stack: true } : {}),
      ...(sort ? { sort } : {}),
      ...(typeof options.legend === "boolean" && capability.legend
        ? { showLegend: options.legend }
        : {}),
      ...(typeof options.label === "boolean" && capability.label
        ? { showLabel: options.label }
        : {}),
    };
  }
  if (entry.blockType === "table") {
    const formTable = (Array.isArray(options["form-table"])
      ? options["form-table"][0]
      : options["form-table"]) as { uid?: unknown } | undefined;
    const uid = Array.isArray(formTable?.uid) ? formTable.uid : [];
    const formKey = uid.length >= 2
      ? context.formKeyByTableUID.get(String(uid[1]))
      : undefined;
    if (!formKey) return null;
    
    const fields = viewKey ? [] : readDashboardFieldKeys(options.showFields, context);
    const sort = readDashboardTableSort(options["table-view-meta"], formKey, context);
    return {
      ...base,
      type: "table",
      ...(title ? { title } : {}),
      formKey,
      ...(fields.length ? { fields } : {}),
      ...(sort.length ? { sort } : {}),
      ...(typeof options["top-limit"] === "number" ? { limit: options["top-limit"] } : {}),
      ...(typeof options["show-index"] === "boolean" ? { showIndex: options["show-index"] } : {}),
      ...(typeof options["show-export-button"] === "boolean"
        ? { exportable: options["show-export-button"] }
        : {}),
    };
  }
  if (entry.blockType === "filter") {
    const targets = readDashboardFilterTargets({ options, uidToBlockKey, context });
    if (!targets?.length) return null;
    const relationship = options["relationship-field"] as { linkageFields?: unknown } | undefined;
    const fieldUIDs = relationship?.linkageFields && typeof relationship.linkageFields === "object"
      ? Object.keys(relationship.linkageFields)
      : [];
    const fieldKey = fieldUIDs.length
      ? readDashboardFieldKey(fieldUIDs[0], context)
      : undefined;
    if (!fieldKey) return null;
    const control = FILTER_CONTROL_BY_RULE[String(options["relationship-filter-func"])] || "select";
    const defaultValue = readDashboardFilterDefault(options, control);
    return {
      ...base,
      type: "filter",
      ...(title ? { title } : {}),
      fieldKey,
      control,
      targets,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    };
  }
  if (entry.blockType === "section") {
    const title = typeof options.text === "string" ? options.text : "";
    return title ? { ...base, type: "section", title } : null;
  }
  if (entry.blockType === "group") {
    
    seenKeys.add(blockKey);
    const children = readDashboardBlocksFromWidgets({
      widgets: widget.widgets,
      context,
      uidToBlockKey,
      seenKeys,
    });
    if (!children.length) return null;
    return {
      ...base,
      type: "group",
      ...(title ? { title } : {}),
      blocks: children,
    };
  }
  if (entry.blockType === "text") {
    const align = readDashboardTextAlign(options);
    return {
      ...base,
      type: "text",
      content: typeof options.text === "string" ? options.text : "",
      ...(align ? { align } : {}),
    };
  }
  return null;
};

function readDashboardBlocksFromWidgets(input: {
  widgets: WidgetSoul[] | undefined;
  context: DashboardReadContext;
  uidToBlockKey: Map<string, string>;
  seenKeys: Set<string>;
}): NormalizedAgentDashboardBlock[] {
  const blocks: NormalizedAgentDashboardBlock[] = [];
  for (const widget of input.widgets || []) {
    const blockKey = String(widget.aiBlueprintBinding?.blockKey || "");
    const entry = readDashboardEntry(widget);
    if (!blockKey || input.seenKeys.has(blockKey) || !entry || !isSupportedDashboardEntry(entry)) {
      continue;
    }
    const block = readDashboardBlock({
      widget,
      blockKey,
      entry,
      context: input.context,
      uidToBlockKey: input.uidToBlockKey,
      seenKeys: input.seenKeys,
    });
    if (!block) continue;
    input.seenKeys.add(blockKey);
    blocks.push(block);
  }
  return blocks;
}

const readPageBodyDashboard = (input: {
  pageBody: ProjectBody | null | undefined;
  context: DashboardReadContext;
}): {
  blocks: NormalizedAgentDashboardBlock[];
  manualWidgetCount: number;
  manualModifiedBlocks?: string[];
  theme?: AgentDashboardTheme;
  pageTemplate?: "home" | "dashboard";
} => {
  const widgets: WidgetSoul[] = [];
  const visit = (list: WidgetSoul[] | undefined) => {
    for (const widget of list || []) {
      if (!widget?.type) continue;
      widgets.push(widget);
      visit(widget.widgets);
    }
  };
  for (const board of input.pageBody?.boards || []) visit(board.widgets);

  const boundWidgets = widgets.filter(widget => (
    widget.aiBlueprintBinding?.kind === "board-blueprint"
    && widget.aiBlueprintBinding.blockKey
  ));
  const declaredTemplate = boundWidgets
    .map(widget => widget.aiBlueprintBinding?.pageTemplate)
    .find(template => template === "home" || template === "dashboard");
  const uidToBlockKey = new Map<string, string>();
  for (const widget of boundWidgets) {
    const blockKey = widget.aiBlueprintBinding?.blockKey;
    if (blockKey && widget.uid) uidToBlockKey.set(String(widget.uid), String(blockKey));
  }

  const rootWidgets = (input.pageBody?.boards || [])
    .flatMap(board => board.widgets || []);
  const blocks = readDashboardBlocksFromWidgets({
    widgets: rootWidgets,
    context: input.context,
    uidToBlockKey,
    seenKeys: new Set<string>(),
  });
  const countBlocks = (list: readonly NormalizedAgentDashboardBlock[]): number => (
    list.reduce((total, block) => (
      total + 1 + (block.type === "group" ? countBlocks(block.blocks) : 0)
    ), 0)
  );
  const boardOptions = input.pageBody?.boards?.[0]?.options as
    | Record<string, unknown>
    | undefined;
  const theme = readAgentDashboardTheme(boardOptions?.["agent-dashboard-theme"]);
  const manualModifiedBlocks = boundWidgets
    .filter(widget => hasAgentDashboardWidgetManualModification(widget))
    .map(widget => String(widget.aiBlueprintBinding?.blockKey || ""))
    .filter(Boolean);
  return {
    blocks,
    manualWidgetCount: widgets.length - countBlocks(blocks),
    ...(manualModifiedBlocks.length ? { manualModifiedBlocks } : {}),
    ...(theme ? { theme } : {}),
    ...(declaredTemplate ? { pageTemplate: declaredTemplate } : {}),
  };
};

const readStructureGroupByChildId = (
  structure: NocodeStructure[],
  childIds: Set<string>,
): Map<string, string> => {
  const result = new Map<string, string>();
  for (const group of structure) {
    if (group.type !== "group") continue;
    for (const child of group.children || []) {
      if (childIds.has(String(child.id))) result.set(String(child.id), group.name);
    }
  }
  return result;
};


const readSelectDataFields = (input: {
  formKey: string;
  formOption: FormOption | undefined;
  bindings: BindingIndex;
  connectionUID: string;
  fields: AgentAppPlanStorageField[];
}): AgentAppPlanStorageField[] => {
  const { formKey, formOption, bindings, connectionUID, fields } = input;
  const fieldKeyByWidgetId = new Map(fields.map(field => [field.widgetId, field.key]));
  const result: AgentAppPlanStorageField[] = [];
  for (const widget of formOption?.widget?.widgets || []) {
    if (widget?.type !== "widget.form.selectData") continue;
    const widgetId = String(widget.uid || "");
    if (!widgetId) continue;
    const binding = bindings.fieldKeyByFieldId.get(widgetId);
    if (!binding || binding.formKey !== formKey) continue;
    const options = (widget.options || {}) as Record<string, unknown>;
    const [targetConnectionUID, targetTableUID] = String(options.connectionTable || "").split(",");
    if (targetConnectionUID !== connectionUID || !targetTableUID) continue;
    const targetFormKey = bindings.formKeyByTableUID.get(targetTableUID);
    if (!targetFormKey) continue;
    const filter = readRelationFilter(options["form-data-filter"], targetFormKey, bindings);
    const fillRules = Array.isArray(options.fillRules) ? options.fillRules : [];
    const fillMappings: Array<{ targetFieldKey: string; sourceFieldKey: string }> = [];
    for (const rule of fillRules) {
      const targetFieldKey = fieldKeyByWidgetId.get(String(rule?.targetUID || ""));
      const source = bindings.fieldKeyByFieldId.get(String(rule?.sourceUID || ""));
      if (!targetFieldKey || !source || source.formKey !== targetFormKey) continue;
      fillMappings.push({ targetFieldKey, sourceFieldKey: source.fieldKey });
    }
    if (!fillMappings.length) continue;
    result.push({
      key: binding.fieldKey,
      name: String(widget.name || binding.fieldKey),
      widgetType: "widget.form.selectData",
      fieldId: widgetId,
      widgetId,
      source: {
        type: "select-data",
        formKey: targetFormKey,
        ...(filter ? { filter } : {}),
        fillMappings,
      },
    });
  }
  return result;
};

export const readAgentAppPlanStorageIndex = (
  input: AgentAppPlanStorageInput,
): AgentAppPlanStorageIndex => {
  const { meta, body } = input;
  const bindings = readBindingIndex(input.bindings);
  const flowKeyByFlowId = new Map<string, string>();
  for (const [bindingKey, value] of Object.entries(input.bindings || {})) {
    if (bindingKey.startsWith("flow:")) flowKeyByFlowId.set(String(value), bindingKey.slice(5));
  }
  const formData = body.formData;
  const connectionUID = String(formData?.uid || "");
  const tableMetas = formData?.metas as Record<string, FormTableViewMeta> | undefined;
  const tables = formData?.tables || [];
  const tableByUID = new Map(tables.map(table => [String(table.uid), table]));
  const optionTableByUID = new Map(
    (formData?.options?.tables || []).map(table => [String(table.uid), table]),
  );
  const formOptions = formData?.formOptions || {};
  const structure = body.structure || [];
  const flatten = flattenStructure(structure);
  const mainTables = tables.filter(table => !table.meta?.extra?.primaryTable);
  const tableUIDs = new Set(mainTables.map(table => String(table.uid)));
  const groupByTableUID = readStructureGroupByChildId(structure, tableUIDs);

  const sourceTokens = new Map<string, string>();
  const quickComputeTokens = new Map<string, RawAgentAppPlanQuickCompute>();
  const requiredRules = new Map<string, StorageConditionRule>();
  const forms: AgentAppPlanStorageForm[] = mainTables.map(table => {
    const tableUID = String(table.uid);
    const formKey = bindings.formKeyByTableUID.get(tableUID)
      || sanitizeStorageKey("unbound", tableUID);
    const formOption = formOptions[tableUID];
    const widgetMap = readWidgetMap(formOption);
    const optionTable = optionTableByUID.get(
      String(table.meta?.uid || ""),
    ) || optionTableByUID.get(tableUID);
    const columnByWidgetId = new Map(
      (optionTable?.columns || []).map(column => [String(column.uid), column]),
    );
    const fields: AgentAppPlanStorageField[] = [];
    for (const field of table.fields || []) {
      if (field.meta?.isSystem) continue;
      const parsed = readField({
        formKey,
        field,
        columnByWidgetId,
        bindings,
        widgetMap,
        tableByUID,
        optionTableByUID,
        connectionUID,
        sourceTokens,
        quickComputeTokens,
        requiredRules,
        otherDataSources: input.otherDataSources || [],
      });
      if (parsed) fields.push(parsed);
    }
    fields.push(...readSelectDataFields({
      formKey,
      formOption,
      bindings,
      connectionUID,
      fields,
    }));
    const dataTitleValue = (table.meta?.extra as { dataTitle?: { value?: string | null } } | undefined)
      ?.dataTitle?.value;
    const titleWidgetId = typeof dataTitleValue === "string"
      ? /^\{:([^}]+)\}$/.exec(dataTitleValue)?.[1]
      : undefined;
    const titleField = titleWidgetId
      ? fields.find(field => field.widgetId === titleWidgetId)
      : undefined;
    const defaultSort = readSortFields(
      tableMetas?.[tableUID]?.sort,
      formKey,
      bindings.fieldKeyByFieldId,
    );
    return {
      key: formKey,
      name: String(table.alias || table.meta?.name || formKey),
      ...(groupByTableUID.has(tableUID) ? { group: groupByTableUID.get(tableUID) } : {}),
      ...(titleField ? { titleFieldKey: titleField.key } : {}),
      ...(defaultSort.length ? { defaultSort } : {}),
      tableUID,
      fields,
      views: readViews({
        formKey,
        tableUID,
        views: body.views || {},
        bindings,
        fields,
        process: formOption?.process,
        flowKeyByFlowId,
      }),
    };
  });

  resolveSources(forms, sourceTokens);
  resolveQuickCompute(forms, quickComputeTokens);
  resolveRequiredRules(forms, requiredRules);
  forms.forEach(applyAgentAppPlanFormulaReadback);

  const pageNodes = flatten.filter(node => node.type === "page");
  const groupByPageId = readStructureGroupByChildId(
    structure,
    new Set(pageNodes.map(node => String(node.id))),
  );
  const homeNodeId = body.settings?.homePage?.enabled
    ? String(body.settings.homePage.nodeId || "")
    : "";
  const pages: AgentAppPlanStoragePage[] = pageNodes.map(node => {
    const pageId = String(node.id);
    const pageKey = bindings.pageKeyByPageId.get(pageId)
      || sanitizeStorageKey("unbound", pageId);
    const pageBody = input.pageBodies?.[pageId];
    const pageGroup = groupByPageId.get(pageId);
    const typography = pageBody?.typography === "board" ? "board" : "page";
    const dashboard = readPageBodyDashboard({
      pageBody,
      context: {
        formKeyByTableUID: bindings.formKeyByTableUID,
        fieldKeyByFieldId: bindings.fieldKeyByFieldId,
      },
    });
    return {
      key: pageKey,
      name: String(node.name || pageKey),
      ...(pageGroup ? { group: pageGroup } : {}),
      pageId,
      typography,
      template: dashboard.pageTemplate
        ?? (typography === "board" && dashboard.blocks.length ? "dashboard" : "home"),
      ...(dashboard.theme ? { theme: dashboard.theme } : {}),
      ...(dashboard.blocks.length ? { blocks: dashboard.blocks } : {}),
      ...(dashboard.manualWidgetCount ? { manualWidgetCount: dashboard.manualWidgetCount } : {}),
      ...(dashboard.manualModifiedBlocks?.length
        ? { manualModifiedBlocks: dashboard.manualModifiedBlocks }
        : {}),
    };
  });

  const homePageKey = homeNodeId
    ? pages.find(page => page.pageId === homeNodeId)?.key || null
    : null;

  const icon = typeof body.snapshot?.icon === "string" ? body.snapshot.icon : undefined;

  return {
    connectionUID,
    app: {
      name: String(meta.name || ""),
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.groupId ? { groupId: meta.groupId } : {}),
      ...(icon ? { icon } : {}),
    },
    homePageKey,
    ...(body.settings?.agentPlan?.requirements?.length
      ? { requirements: body.settings.agentPlan.requirements }
      : {}),
    ...(body.settings?.agentPlan?.degradations?.length
      ? { degradations: body.settings.agentPlan.degradations }
      : {}),
    forms,
    pages,
  };
};

const resolveSources = (
  forms: AgentAppPlanStorageForm[],
  sourceTokens: Map<string, string>,
) => {
  const formKeyByTableUID = new Map(forms.map(form => [form.tableUID, form.key]));
  const fieldKeyByFormAndId = new Map<string, string>();
  const visit = (formKey: string, fields: AgentAppPlanStorageField[]) => {
    for (const field of fields) {
      fieldKeyByFormAndId.set(`${formKey}.${field.fieldId}`, field.key);
      if (field.children?.length) visit(formKey, field.children);
    }
  };
  for (const form of forms) visit(form.key, form.fields);

  const visitFields = (form: AgentAppPlanStorageForm, fields: AgentAppPlanStorageField[]) => {
    for (const field of fields) {
      const token = sourceTokens.get(`${form.key}.${field.key}`);
      if (token) {
        const parts = token.split(".");
        if (parts.length >= 3) {
          const tableUID = parts[1];
          const fieldId = parts.slice(2).join(".");
          const targetFormKey = formKeyByTableUID.get(tableUID);
          const targetFieldKey = targetFormKey
            ? fieldKeyByFormAndId.get(`${targetFormKey}.${fieldId}`)
            : undefined;
          if (targetFormKey && targetFieldKey) {
            field.source = { formKey: targetFormKey, fieldKey: targetFieldKey };
          }
        }
        delete field.compiledFormula;
        delete field.formula;
        delete field.defaultValue;
      }
      if (field.children?.length) visitFields(form, field.children);
    }
  };

  for (const form of forms) visitFields(form, form.fields);
};

const QUICK_COMPUTE_AGGREGATE_BY_PLATFORM: Record<string, AgentAppPlanQuickCompute["aggregate"]> = {
  summation: "sum",
  average: "avg",
  maximum: "max",
  minimum: "min",
  count: "count",
};

const resolveQuickCompute = (
  forms: AgentAppPlanStorageForm[],
  quickComputeTokens: Map<string, RawAgentAppPlanQuickCompute>,
) => {
  if (!quickComputeTokens.size) return;
  const formKeyByTableUID = new Map(forms.map(form => [form.tableUID, form.key]));
  const fieldKeyByFormAndId = new Map<string, string>();
  for (const form of forms) {
    for (const field of form.fields) {
      fieldKeyByFormAndId.set(`${form.key}.${field.fieldId}`, field.key);
    }
  }

  const resolveField = (
    formKey: string,
    raw: RawAgentAppPlanQuickCompute,
  ): AgentAppPlanQuickCompute | undefined => {
    const parts = raw.fieldToken.split(".");
    if (parts.length !== 3) return undefined;
    const targetFormKey = formKeyByTableUID.get(parts[1]);
    const targetFieldKey = targetFormKey
      ? fieldKeyByFormAndId.get(`${targetFormKey}.${parts[2]}`)
      : undefined;
    if (!targetFormKey || !targetFieldKey) return undefined;
    const aggregate = raw.aggregateType
      ? QUICK_COMPUTE_AGGREGATE_BY_PLATFORM[raw.aggregateType]
      : "sum";
    if (!aggregate) return undefined;

    let filter: AgentAppPlanQuickCompute["filter"];
    if (raw.dataFilter) {
      const conditions: NonNullable<AgentAppPlanQuickCompute["filter"]>["conditions"] = [];
      for (const condition of raw.dataFilter.conditions || []) {
        const conditionFieldKey = fieldKeyByFormAndId.get(
          `${targetFormKey}.${String(condition.uid || "")}`,
        );
        const func = condition.func as RuleFunc | undefined;
        if (!conditionFieldKey || !func) return undefined;
        const valueType = String(condition.type || condition.fieldType || "");
        if (condition.comparisonOfForm === "linkage") return undefined;
        if (valueType === "CUSTOM") {
          const rawValue = condition.fixedValue !== undefined
            ? condition.fixedValue
            : condition.value;
          conditions.push({
            fieldKey: conditionFieldKey,
            func,
            value: rawValue as AgentAppPlanQuickComputeCondition["value"],
          });
          continue;
        }
        if (valueType === "FORM" || condition.comparisonUid) {
          const comparisonUid = String(condition.comparisonUid || condition.value || "");
          const valueFieldKey = fieldKeyByFormAndId.get(`${formKey}.${comparisonUid}`);
          if (!valueFieldKey) return undefined;
          conditions.push({ fieldKey: conditionFieldKey, func, valueFieldKey });
          continue;
        }
        return undefined;
      }
      filter = {
        logic: raw.dataFilter.logic === "OR" ? "OR" : "AND",
        conditions,
      };
    }

    return {
      formKey: targetFormKey,
      fieldKey: targetFieldKey,
      ...(aggregate ? { aggregate } : {}),
      ...(filter ? { filter } : {}),
    };
  };

  for (const form of forms) {
    for (const field of form.fields) {
      const raw = quickComputeTokens.get(`${form.key}.${field.key}`);
      if (!raw) continue;
      const quickCompute = resolveField(form.key, raw);
      if (quickCompute) field.quickCompute = quickCompute;
    }
  }
};

const resolveRequiredRules = (
  forms: AgentAppPlanStorageForm[],
  rules: Map<string, StorageConditionRule>,
) => {
  if (!rules.size) return;
  for (const form of forms) {
    const fieldKeyByWidgetPath = new Map<string, string>();
    const indexWidgetPaths = (
      fields: AgentAppPlanStorageField[],
      parentWidgetIds: string[],
    ) => {
      for (const field of fields) {
        fieldKeyByWidgetPath.set([...parentWidgetIds, field.widgetId].join("."), field.key);
        if (field.children?.length) {
          indexWidgetPaths(field.children, [...parentWidgetIds, field.widgetId]);
        }
      }
    };
    indexWidgetPaths(form.fields, []);

    const visit = (fields: AgentAppPlanStorageField[]) => {
      for (const field of fields) {
        const rule = rules.get(`${form.key}.${field.key}`);
        if (rule) {
          const conditions: NonNullable<AgentAppPlanConditionRule["conditions"]> = [];
          for (const condition of rule.conditions) {
            const fieldKey = fieldKeyByWidgetPath.get(condition.uid);
            if (!fieldKey) break;
            conditions.push({
              fieldKey,
              func: condition.func as RuleFunc,
              value: condition.value as AgentAppPlanConditionValue,
            });
          }
          if (conditions.length === rule.conditions.length) {
            field.requiredRule = { logic: rule.logic, conditions };
          }
        }
        if (field.children?.length) visit(field.children);
      }
    };
    visit(form.fields);
  }
};

const cloneFilterRule = (
  filter: AgentAppPlanFilterRule,
): AgentAppPlanFilterRule => ({
  logic: filter.logic,
  conditions: filter.conditions.map(condition => ({
    ...condition,
    ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
  })),
});

const cloneFieldSource = (source: AgentAppPlanFieldSource): AgentAppPlanFieldSource => {
  if (source.type === "related-form") {
    return {
      ...source,
      ...(source.filter ? { filter: cloneFilterRule(source.filter) } : {}),
    };
  }
  if (source.type === "select-data") {
    return {
      ...source,
      ...(source.filter ? { filter: cloneFilterRule(source.filter) } : {}),
      fillMappings: source.fillMappings.map(mapping => ({ ...mapping })),
    };
  }
  return { ...source };
};

const toStorageField = (field: AgentAppPlanField): AgentAppPlanStorageField => ({
  key: field.key,
  name: field.name,
  widgetType: field.widgetType,
  fieldId: "",
  widgetId: "",
  ...(field.required !== undefined ? { required: field.required } : {}),
  ...(field.requiredRule
    ? {
      requiredRule: {
        logic: field.requiredRule.logic,
        conditions: field.requiredRule.conditions.map(condition => ({
          ...condition,
          value: Array.isArray(condition.value) ? [...condition.value] : condition.value ?? null,
        })),
      },
    }
    : {}),
  ...(field.unique ? { unique: field.unique } : {}),
  ...(field.readonly !== undefined ? { readonly: field.readonly } : {}),
  ...(field.hidden !== undefined ? { hidden: field.hidden } : {}),
  ...(field.description ? { description: field.description } : {}),
  ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
  ...(field.defaultValueType ? { defaultValueType: field.defaultValueType } : {}),
  ...(field.enumOptions?.length
    ? { enumOptions: normalizeAgentAppPlanEnumOptions(field.enumOptions) }
    : {}),
  ...(field.validation ? { validation: { ...field.validation } } : {}),
  ...(field.source ? { source: cloneFieldSource(field.source) } : {}),
  ...(field.formula ? { formula: field.formula } : {}),
  ...(field.quickCompute ? { quickCompute: cloneQuickCompute(field.quickCompute) } : {}),
  ...(field.serialNumber ? { serialNumber: { ...field.serialNumber } } : {}),
  ...(field.children?.length ? { children: field.children.map(toStorageField) } : {}),
});

const readFieldPatch = (input: {
  patch: AgentAppPlanFieldPatch;
  existing?: AgentAppPlanStorageField;
  idFactory: AgentAppPlanIdFactory;
  path: string;
  issues: AgentAppPlanIssue[];
}): AgentAppPlanStorageField | null => {
  const { patch, existing, idFactory, path, issues } = input;
  if (!existing) {
    if (!patch.name || !patch.widgetType) {
      issues.push(issue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        path,
        `新增字段 ${patch.key} 必须提供 name 和 widgetType。`,
      ));
      return null;
    }
    if (patch.children && patch.children.length) {
      issues.push(issue(
        "PLAN_WIDGET_CHILDREN_UNSUPPORTED",
        `${path}.children`,
        "更新时不允许新增子表字段。",
      ));
      return null;
    }
    const base = toStorageField({
      ...patch,
      name: patch.name,
      widgetType: patch.widgetType,
      children: undefined,
    });
    const fieldId = idFactory.fieldId();
    const widgetId = idFactory.widgetId();
    return {
      ...base,
      
      fieldId: base.widgetType === "widget.form.selectData" ? widgetId : fieldId,
      widgetId,
      children: undefined,
    };
  }

  if (hasOwn(patch, "widgetType") && patch.widgetType !== existing.widgetType) {
    issues.push(issue(
      "UPDATE_FIELD_UNSAFE",
      `${path}.widgetType`,
      `字段 ${patch.key} 的类型不能从 ${existing.widgetType} 改为 ${patch.widgetType}。`,
      { before: existing.widgetType, after: patch.widgetType },
    ));
    return null;
  }
  if (hasOwn(patch, "children")) {
    issues.push(issue(
      "UPDATE_FIELD_UNSAFE",
      `${path}.children`,
      `字段 ${patch.key} 的子表结构不支持更新。`,
    ));
    return null;
  }

  const merged: AgentAppPlanStorageField = {
    ...existing,
    ...(hasOwn(patch, "name") ? { name: patch.name as string } : {}),
    ...(hasOwn(patch, "required") ? { required: patch.required } : {}),
    ...(hasOwn(patch, "requiredRule") && patch.requiredRule
      ? {
        requiredRule: {
          logic: patch.requiredRule.logic,
          conditions: patch.requiredRule.conditions.map(condition => ({
            ...condition,
            value: Array.isArray(condition.value) ? [...condition.value] : condition.value ?? null,
          })),
        },
      }
      : {}),
    ...(hasOwn(patch, "unique") && patch.unique ? { unique: patch.unique } : {}),
    ...(hasOwn(patch, "readonly") ? { readonly: patch.readonly } : {}),
    ...(hasOwn(patch, "hidden") ? { hidden: patch.hidden } : {}),
    ...(hasOwn(patch, "description") ? { description: patch.description } : {}),
    ...(hasOwn(patch, "placeholder") ? { placeholder: patch.placeholder } : {}),
    ...(hasOwn(patch, "defaultValue") ? { defaultValue: patch.defaultValue } : {}),
    ...(hasOwn(patch, "enumOptions") && patch.enumOptions?.length
      ? { enumOptions: normalizeAgentAppPlanEnumOptions(patch.enumOptions) }
      : {}),
    ...(hasOwn(patch, "validation") && patch.validation
      ? { validation: { ...patch.validation } }
      : {}),
    ...(hasOwn(patch, "source") && patch.source
      ? { source: cloneFieldSource(patch.source) }
      : {}),
    ...(hasOwn(patch, "formula") && patch.formula
      ? { formula: patch.formula }
      : {}),
    ...(hasOwn(patch, "quickCompute") && patch.quickCompute
      ? { quickCompute: cloneQuickCompute(patch.quickCompute) }
      : {}),
  };
  if (hasOwn(patch, "formula")) {
    merged.formula = patch.formula;
    delete merged.compiledFormula;
  }
  
  if (hasOwn(patch, "quickCompute") && patch.quickCompute) {
    delete merged.formula;
    delete merged.compiledFormula;
    delete merged.defaultValue;
    delete merged.defaultValueType;
  }
  if (hasOwn(patch, "formula") && patch.formula) {
    delete merged.quickCompute;
  }
  
  if (hasOwn(patch, "defaultValue") && patch.defaultValue !== undefined) {
    delete merged.defaultValueType;
  }
  if (hasOwn(patch, "formula") && patch.formula !== undefined) {
    delete merged.defaultValueType;
  }
  if (hasOwn(patch, "defaultValueType") && patch.defaultValueType) {
    merged.defaultValueType = patch.defaultValueType;
    delete merged.defaultValue;
    delete merged.formula;
    delete merged.compiledFormula;
    delete merged.quickCompute;
  }
  if (hasOwn(patch, "defaultValueType") && !patch.defaultValueType) {
    delete merged.defaultValueType;
  }
  if (hasOwn(patch, "serialNumber")) {
    issues.push(issue(
      "UPDATE_FIELD_UNSAFE",
      `${path}.serialNumber`,
      `字段 ${patch.key} 的编号规则不支持更新；编号规则在创建应用时生效，请在应用编辑器里修改。`,
    ));
    return null;
  }
  if (hasOwn(patch, "required") && patch.required === false) {
    delete merged.required;
  }
  if (hasOwn(patch, "requiredRule") && !patch.requiredRule) {
    delete merged.requiredRule;
  }
  if (hasOwn(patch, "unique") && !patch.unique) {
    delete merged.unique;
  }
  if (hasOwn(patch, "readonly") && patch.readonly !== true) {
    delete merged.readonly;
  }
  if (hasOwn(patch, "hidden") && patch.hidden !== true) {
    delete merged.hidden;
  }
  if (hasOwn(patch, "validation") && !patch.validation) {
    delete merged.validation;
  }
  if (hasOwn(patch, "description") && !patch.description) {
    delete merged.description;
  }
  if (hasOwn(patch, "placeholder") && !patch.placeholder) {
    delete merged.placeholder;
  }
  if (hasOwn(patch, "defaultValue") && patch.defaultValue === undefined) {
    delete merged.defaultValue;
  }
  if (hasOwn(patch, "enumOptions") && !patch.enumOptions?.length) {
    delete merged.enumOptions;
  }
  if (hasOwn(patch, "source") && !patch.source) {
    delete merged.source;
  }
  if (hasOwn(patch, "quickCompute") && !patch.quickCompute) {
    delete merged.quickCompute;
  }
  return merged;
};

const readFormPatch = (input: {
  patch: AgentAppPlanFormPatch;
  existing?: AgentAppPlanStorageForm;
  idFactory: AgentAppPlanIdFactory;
  path: string;
  issues: AgentAppPlanIssue[];
}): AgentAppPlanStorageForm | null => {
  const { patch, existing, idFactory, path, issues } = input;
  if (!AGENT_APP_PLAN_KEY_PATTERN.test(patch.key)) {
    issues.push(issue("PLAN_KEY_INVALID", `${path}.key`, `formKey 不合法：${patch.key}`));
    return null;
  }

  if (!existing) {
    if (!patch.name) {
      issues.push(issue("PLAN_WIDGET_REQUIREMENT_MISSING", `${path}.name`, "新增表单必须提供 name。"));
      return null;
    }
    if (!patch.fields?.length) {
      issues.push(issue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.fields`,
        "新增表单必须至少包含一个完整字段。",
      ));
      return null;
    }
    const fields: AgentAppPlanStorageField[] = [];
    const patchFieldKeys = new Set<string>();
    patch.fields.forEach((fieldPatch, index) => {
      if (patchFieldKeys.has(fieldPatch.key)) {
        issues.push(issue(
          "PLAN_KEY_DUPLICATE",
          `${path}.fields[${index}].key`,
          `字段 key 重复：${fieldPatch.key}`,
        ));
        return;
      }
      patchFieldKeys.add(fieldPatch.key);
      const parsed = readFieldPatch({
        patch: fieldPatch,
        idFactory,
        path: `${path}.fields[${index}]`,
        issues,
      });
      if (parsed) fields.push(parsed);
    });
    if (fields.length !== patch.fields.length) return null;
    const viewPatches = patch.views?.length
      ? patch.views
      : AGENT_APP_PLAN_DEFAULT_VIEWS.map(view => ({ ...view }));
    const views: AgentAppPlanStorageView[] = [];
    const patchViewKeys = new Set<string>();
    viewPatches.forEach((viewPatch, index) => {
      if (patchViewKeys.has(viewPatch.key)) {
        issues.push(issue(
          "PLAN_KEY_DUPLICATE",
          `${path}.views[${index}].key`,
          `视图 key 重复：${viewPatch.key}`,
        ));
        return;
      }
      patchViewKeys.add(viewPatch.key);
      if (!viewPatch.name || !viewPatch.type) {
        issues.push(issue(
          "PLAN_WIDGET_REQUIREMENT_MISSING",
          `${path}.views[${index}]`,
          "新增视图必须提供 name 和 type。",
        ));
        return;
      }
      views.push({
        key: viewPatch.key,
        name: viewPatch.name,
        type: viewPatch.type,
        viewUID: idFactory.viewUID(),
        ...(viewPatch.columns?.length ? { columns: [...viewPatch.columns] } : {}),
        ...(viewPatch.hiddenColumns?.length ? { hiddenColumns: [...viewPatch.hiddenColumns] } : {}),
        ...(viewPatch.columnOrder?.length ? { columnOrder: [...viewPatch.columnOrder] } : {}),
        ...(viewPatch.filters ? { filters: cloneViewFilters(viewPatch.filters) } : {}),
        ...(viewPatch.actions?.length
          ? { actions: cloneAgentAppPlanViewActions(viewPatch.actions) }
          : {}),
      });
    });
    if (views.length !== viewPatches.length) return null;
    return {
      key: patch.key,
      name: patch.name,
      tableUID: idFactory.tableUID(),
      fields,
      views,
      ...(patch.defaultSort?.length
        ? { defaultSort: patch.defaultSort.map(item => ({ ...item })) }
        : {}),
    };
  }

  const fields = existing.fields.map(cloneStorageField);
  const fieldIndexByKey = new Map<string, number>();
  const indexFields = (items: AgentAppPlanStorageField[], parent?: AgentAppPlanStorageField) => {
    for (const field of items) {
      if (parent) result.push({ field, parent });
      else fieldIndexByKey.set(field.key, fields.indexOf(field));
      if (field.children?.length) indexFields(field.children, field);
    }
  };
  const result: Array<{ field: AgentAppPlanStorageField; parent: AgentAppPlanStorageField }> = [];
  indexFields(fields);

  const existingKeys = new Set<string>();
  for (const { field } of result) existingKeys.add(field.key);
  for (const field of fields) existingKeys.add(field.key);

  const patchFieldKeys = new Set<string>();
  for (const [index, fieldPatch] of (patch.fields || []).entries()) {
    if (patchFieldKeys.has(fieldPatch.key)) {
      issues.push(issue(
        "PLAN_KEY_DUPLICATE",
        `${path}.fields[${index}].key`,
        `字段 key 重复：${fieldPatch.key}`,
      ));
      continue;
    }
    patchFieldKeys.add(fieldPatch.key);
    const topLevelIndex = fieldIndexByKey.get(fieldPatch.key);
    if (topLevelIndex !== undefined) {
      const merged = readFieldPatch({
        patch: fieldPatch,
        existing: fields[topLevelIndex],
        idFactory,
        path: `${path}.fields[${index}]`,
        issues,
      });
      if (merged) fields[topLevelIndex] = merged;
      continue;
    }
    const nested = result.find(item => item.field.key === fieldPatch.key);
    if (nested) {
      const indexInParent = nested.parent.children?.indexOf(nested.field) ?? -1;
      const merged = readFieldPatch({
        patch: fieldPatch,
        existing: nested.field,
        idFactory,
        path: `${path}.fields[${index}]`,
        issues,
      });
      if (merged && indexInParent >= 0) {
        nested.parent.children![indexInParent] = merged;
      }
      continue;
    }
    if (existingKeys.has(fieldPatch.key)) {
      issues.push(issue(
        "PLAN_KEY_DUPLICATE",
        `${path}.fields[${index}].key`,
        `字段 key 重复：${fieldPatch.key}`,
      ));
      continue;
    }
    const created = readFieldPatch({
      patch: fieldPatch,
      idFactory,
      path: `${path}.fields[${index}]`,
      issues,
    });
    if (created) {
      fields.push(created);
      existingKeys.add(created.key);
    }
  }

  const views = existing.views.map(view => ({ ...view }));
  const viewIndexByKey = new Map(views.map((view, index) => [view.key, index]));
  const viewKeys = new Set(views.map(view => view.key));
  const patchViewKeys = new Set<string>();
  for (const [index, viewPatch] of (patch.views || []).entries()) {
    if (patchViewKeys.has(viewPatch.key)) {
      issues.push(issue(
        "PLAN_KEY_DUPLICATE",
        `${path}.views[${index}].key`,
        `视图 key 重复：${viewPatch.key}`,
      ));
      continue;
    }
    patchViewKeys.add(viewPatch.key);
    const viewIndex = viewIndexByKey.get(viewPatch.key);
    if (viewIndex !== undefined) {
      const before = views[viewIndex];
      views[viewIndex] = {
        ...before,
        ...(hasOwn(viewPatch, "name") ? { name: viewPatch.name as string } : {}),
        ...(hasOwn(viewPatch, "type") ? { type: viewPatch.type as AgentAppPlanView["type"] } : {}),
        ...(hasOwn(viewPatch, "columns") ? { columns: viewPatch.columns } : {}),
        ...(hasOwn(viewPatch, "hiddenColumns") ? { hiddenColumns: viewPatch.hiddenColumns } : {}),
        ...(hasOwn(viewPatch, "columnOrder") ? { columnOrder: viewPatch.columnOrder } : {}),
        ...(hasOwn(viewPatch, "filters") ? { filters: cloneViewFilters(viewPatch.filters) } : {}),
        ...(hasOwn(viewPatch, "actions")
          ? { actions: cloneAgentAppPlanViewActions(viewPatch.actions) }
          : {}),
      };
      continue;
    }
    if (viewKeys.has(viewPatch.key)) {
      issues.push(issue(
        "PLAN_KEY_DUPLICATE",
        `${path}.views[${index}].key`,
        `视图 key 重复：${viewPatch.key}`,
      ));
      continue;
    }
    if (!viewPatch.name || !viewPatch.type) {
      issues.push(issue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.views[${index}]`,
        "新增视图必须提供 name 和 type。",
      ));
      continue;
    }
    views.push({
      key: viewPatch.key,
      name: viewPatch.name,
      type: viewPatch.type,
      viewUID: idFactory.viewUID(),
      ...(viewPatch.columns?.length ? { columns: [...viewPatch.columns] } : {}),
      ...(viewPatch.hiddenColumns?.length ? { hiddenColumns: [...viewPatch.hiddenColumns] } : {}),
      ...(viewPatch.columnOrder?.length ? { columnOrder: [...viewPatch.columnOrder] } : {}),
      ...(viewPatch.filters ? { filters: cloneViewFilters(viewPatch.filters) } : {}),
      ...(viewPatch.actions?.length
        ? { actions: cloneAgentAppPlanViewActions(viewPatch.actions) }
        : {}),
    });
    viewKeys.add(viewPatch.key);
  }

  const { defaultSort: existingDefaultSort, ...existingRest } = existing;
  const nextDefaultSort = hasOwn(patch, "defaultSort")
    ? (patch.defaultSort?.length ? patch.defaultSort.map(item => ({ ...item })) : undefined)
    : existingDefaultSort;
  return {
    ...existingRest,
    ...(hasOwn(patch, "name") ? { name: patch.name as string } : {}),
    ...(nextDefaultSort?.length ? { defaultSort: nextDefaultSort } : {}),
    fields,
    views,
  };
};

const cloneDashboardBlock = (block: AgentDashboardBlock): AgentDashboardBlock => (
  JSON.parse(JSON.stringify(block)) as AgentDashboardBlock
);

const bindDashboardBlock = (
  block: AgentDashboardBlock,
  widgetUid: string,
): NormalizedAgentDashboardBlock => (
  { ...cloneDashboardBlock(block), widgetUid } as NormalizedAgentDashboardBlock
);

const mergePageBlocks = (input: {
  blocks: AgentDashboardBlock[];
  template: AgentAppPlanPage["template"];
  path: string;
  existing?: AgentAppPlanStoragePage;
  idFactory: AgentAppPlanIdFactory;
}): NormalizedAgentDashboardBlock[] => {
  
  
  const buildableBlocks: AgentDashboardBlock[] = input.template === "home"
    ? degradeAgentDashboardBlocks(input.blocks).blocks
    : input.blocks;
  
  const mergeBlocks = (
    blocks: AgentDashboardBlock[],
    existingBlocks: NormalizedAgentDashboardBlock[] | undefined,
  ): NormalizedAgentDashboardBlock[] => {
    const existingByKey = new Map(
      (existingBlocks || []).map(block => [block.key, block] as const),
    );
    return blocks.map(block => {
      const existing = existingByKey.get(block.key);
      const clone = cloneDashboardBlock(block);
      if (!clone.layout && existing?.layout) {
        clone.layout = cloneDashboardBlockLayout(existing.layout);
      }
      if (clone.type === "group") {
        clone.blocks = mergeBlocks(
          clone.blocks,
          existing?.type === "group" ? existing.blocks : undefined,
        );
      }
      return bindDashboardBlock(clone, existing?.widgetUid || input.idFactory.widgetId());
    });
  };
  return mergeBlocks(buildableBlocks, input.existing?.blocks);
};

const cloneDashboardBlockLayout = (
  layout: NormalizedAgentDashboardBlock["layout"],
): NormalizedAgentDashboardBlock["layout"] => (
  layout && layout !== "auto" ? { ...layout } : layout
);

const readPagePatch = (input: {
  patch: AgentAppPlanPagePatch;
  existing?: AgentAppPlanStoragePage;
  idFactory: AgentAppPlanIdFactory;
  path: string;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
}): AgentAppPlanStoragePage | null => {
  const { patch, existing, idFactory, path, issues, warnings } = input;
  if (!AGENT_APP_PLAN_KEY_PATTERN.test(patch.key)) {
    issues.push(issue("PLAN_KEY_INVALID", `${path}.key`, `pageKey 不合法：${patch.key}`));
    return null;
  }
  if (existing) {
    const typography = hasOwn(patch, "typography")
      ? patch.typography as AgentAppPlanPage["typography"]
      : existing.typography;
    const template = hasOwn(patch, "template")
      ? patch.template as AgentAppPlanPage["template"]
      : existing.template;
    return {
      ...existing,
      ...(hasOwn(patch, "name") ? { name: patch.name as string } : {}),
      ...(hasOwn(patch, "group") ? { group: patch.group } : {}),
      ...(hasOwn(patch, "typography") ? { typography } : {}),
      ...(hasOwn(patch, "template") ? { template } : {}),
      ...(hasOwn(patch, "theme") ? { theme: patch.theme ? { ...patch.theme } : null } : {}),
      ...(hasOwn(patch, "blocks")
        ? {
          blocks: mergePageBlocks({
            blocks: patch.blocks || [],
            template,
            path,
            existing,
            idFactory,
          }),
        }
        : {}),
    };
  }
  if (!patch.name || !patch.typography || !patch.template) {
    issues.push(issue(
      "PLAN_WIDGET_REQUIREMENT_MISSING",
      path,
      "新增页面必须提供 name、typography 和 template。",
    ));
    return null;
  }
  return {
    key: patch.key,
    name: patch.name,
    ...(patch.group ? { group: patch.group } : {}),
    pageId: idFactory.pageId(),
    typography: patch.typography,
    template: patch.template,
    ...(patch.theme ? { theme: { ...patch.theme } } : {}),
    ...(patch.blocks?.length
      ? {
        blocks: mergePageBlocks({
          blocks: patch.blocks,
          template: patch.template,
          path,
          idFactory,
        }),
      }
      : {}),
  };
};

const cloneQuickCompute = (
  quickCompute?: AgentAppPlanQuickCompute,
): AgentAppPlanQuickCompute | undefined => (quickCompute
  ? {
    formKey: quickCompute.formKey,
    fieldKey: quickCompute.fieldKey,
    ...(quickCompute.aggregate ? { aggregate: quickCompute.aggregate } : {}),
    ...(quickCompute.filter
      ? {
        filter: {
          logic: quickCompute.filter.logic,
          conditions: quickCompute.filter.conditions.map(condition => ({
            fieldKey: condition.fieldKey,
            func: condition.func,
            ...(condition.valueFieldKey !== undefined
              ? { valueFieldKey: condition.valueFieldKey }
              : {}),
            ...(condition.value !== undefined
              ? { value: Array.isArray(condition.value) ? [...condition.value] : condition.value }
              : {}),
          })),
        },
      }
      : {}),
  }
  : undefined);

const cloneStorageField = (field: AgentAppPlanStorageField): AgentAppPlanStorageField => ({
  ...field,
  ...(field.requiredRule
    ? {
      requiredRule: {
        logic: field.requiredRule.logic,
        conditions: field.requiredRule.conditions.map(condition => ({
          ...condition,
          ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
        })),
      },
    }
    : {}),
  ...(field.validation ? { validation: { ...field.validation } } : {}),
  ...(field.defaultValue !== undefined && Array.isArray(field.defaultValue)
    ? { defaultValue: [...field.defaultValue] }
    : {}),
  ...(field.enumOptions?.length
    ? { enumOptions: field.enumOptions.map(option => ({ ...option })) }
    : {}),
  ...(field.source ? { source: cloneFieldSource(field.source) } : {}),
  ...(field.formula ? { formula: { ...field.formula } } : {}),
  ...(field.quickCompute ? { quickCompute: cloneQuickCompute(field.quickCompute) } : {}),
  ...(field.children?.length
    ? { children: field.children.map(cloneStorageField) }
    : {}),
});

const hasOwn = (value: object, key: string): boolean => (
  Object.prototype.hasOwnProperty.call(value, key)
);

const issue = (
  code: AgentAppPlanIssueCode,
  path: string,
  message: string,
  details?: Record<string, unknown>,
): AgentAppPlanIssue => ({
  severity: "error",
  code,
  path,
  message,
  ...(details ? { details } : {}),
});

export type AgentAppPlanPatchMergeResult = {
  index: AgentAppPlanStorageIndex;
  errors: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
};

export const mergeAgentAppPlanPatchIntoStorageIndex = (input: {
  index: AgentAppPlanStorageIndex;
  patch: AgentAppPlanPatch;
  idFactory: AgentAppPlanIdFactory;
}): AgentAppPlanPatchMergeResult => {
  const errors: AgentAppPlanIssue[] = [];
  const warnings: AgentAppPlanIssue[] = [];
  const forms = input.index.forms.map(form => ({
    ...form,
    fields: form.fields.map(cloneStorageField),
    ...(form.defaultSort
      ? { defaultSort: form.defaultSort.map(item => ({ ...item })) }
      : {}),
    views: form.views.map(view => ({
      ...view,
      ...(view.columns ? { columns: [...view.columns] } : {}),
      ...(view.hiddenColumns ? { hiddenColumns: [...view.hiddenColumns] } : {}),
      ...(view.columnOrder ? { columnOrder: [...view.columnOrder] } : {}),
      ...(view.filters ? { filters: cloneViewFilters(view.filters) } : {}),
      ...(view.actions ? { actions: cloneAgentAppPlanViewActions(view.actions) } : {}),
    })),
  }));
  const formIndexByKey = new Map(forms.map((form, index) => [form.key, index]));
  const formKeys = new Set(forms.map(form => form.key));
  const patchedFormKeys = new Set<string>();

  for (const [index, formPatch] of (input.patch.forms || []).entries()) {
    if (patchedFormKeys.has(formPatch.key)) {
      errors.push(issue(
        "PLAN_KEY_DUPLICATE",
        `forms[${index}].key`,
        `表单 key 重复：${formPatch.key}`,
      ));
      continue;
    }
    patchedFormKeys.add(formPatch.key);
    const formIndex = formIndexByKey.get(formPatch.key);
    const parsed = readFormPatch({
      patch: formPatch,
      ...(formIndex !== undefined ? { existing: forms[formIndex] } : {}),
      idFactory: input.idFactory,
      path: `forms[${index}]`,
      issues: errors,
    });
    if (!parsed) continue;
    if (formIndex !== undefined) {
      forms[formIndex] = parsed;
    } else if (!formKeys.has(parsed.key)) {
      forms.push(parsed);
      formIndexByKey.set(parsed.key, forms.length - 1);
      formKeys.add(parsed.key);
    } else {
      errors.push(issue(
        "PLAN_KEY_DUPLICATE",
        `forms[${index}].key`,
        `表单 key 重复：${parsed.key}`,
      ));
    }
  }

  const pages = input.index.pages.map(page => ({
    ...page,
    ...(page.blocks
      ? {
        blocks: page.blocks.map(block => (
          { ...block, ...(block.layout && block.layout !== "auto" ? { layout: { ...block.layout } } : {}) }
        )),
      }
      : {}),
  }));
  const pageIndexByKey = new Map(pages.map((page, index) => [page.key, index]));
  const pageKeys = new Set(pages.map(page => page.key));
  const patchedPageKeys = new Set<string>();
  for (const [index, pagePatch] of (input.patch.pages || []).entries()) {
    if (patchedPageKeys.has(pagePatch.key)) {
      errors.push(issue(
        "PLAN_KEY_DUPLICATE",
        `pages[${index}].key`,
        `页面 key 重复：${pagePatch.key}`,
      ));
      continue;
    }
    patchedPageKeys.add(pagePatch.key);
    const pageIndex = pageIndexByKey.get(pagePatch.key);
    const parsed = readPagePatch({
      patch: pagePatch,
      ...(pageIndex !== undefined ? { existing: pages[pageIndex] } : {}),
      idFactory: input.idFactory,
      path: `pages[${index}]`,
      issues: errors,
      warnings,
    });
    if (!parsed) continue;
    if (pageIndex !== undefined) {
      pages[pageIndex] = parsed;
    } else if (!pageKeys.has(parsed.key)) {
      pages.push(parsed);
      pageIndexByKey.set(parsed.key, pages.length - 1);
      pageKeys.add(parsed.key);
    } else {
      errors.push(issue(
        "PLAN_KEY_DUPLICATE",
        `pages[${index}].key`,
        `页面 key 重复：${parsed.key}`,
      ));
    }
  }

  let homePageKey = input.index.homePageKey;
  if (input.patch.settings && hasOwn(input.patch.settings, "homePageKey")) {
    const next = input.patch.settings.homePageKey;
    homePageKey = next === null || next === "" ? null : String(next);
    if (homePageKey && !pageKeys.has(homePageKey)) {
      errors.push(issue(
        "PLAN_REF_MISSING",
        "settings.homePageKey",
        `首页 pageKey 不存在：${homePageKey}`,
      ));
    }
  }

  const app: AgentAppPlanApp = {
    ...input.index.app,
    ...(input.patch.app || {}),
  };

  return {
    index: {
      ...input.index,
      app,
      homePageKey,
      ...(input.index.requirements ? { requirements: input.index.requirements } : {}),
      ...(input.index.degradations ? { degradations: input.index.degradations } : {}),
      forms,
      pages,
    },
    errors,
    warnings,
  };
};

export const toAgentAppPlanField = (field: AgentAppPlanStorageField): AgentAppPlanField => ({
  key: field.key,
  name: field.name,
  widgetType: field.widgetType,
  ...(field.required !== undefined ? { required: field.required } : {}),
  ...(field.requiredRule ? { requiredRule: field.requiredRule } : {}),
  ...(field.unique ? { unique: field.unique } : {}),
  ...(field.readonly !== undefined ? { readonly: field.readonly } : {}),
  ...(field.hidden !== undefined ? { hidden: field.hidden } : {}),
  ...(field.description ? { description: field.description } : {}),
  ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
  ...(field.defaultValueType ? { defaultValueType: field.defaultValueType } : {}),
  ...(field.enumOptions?.length ? { enumOptions: field.enumOptions } : {}),
  ...(field.validation ? { validation: field.validation } : {}),
  ...(field.formula ? { formula: field.formula } : {}),
  ...(field.quickCompute ? { quickCompute: field.quickCompute } : {}),
  ...(field.serialNumber ? { serialNumber: { ...field.serialNumber } } : {}),
  ...(field.source ? { source: field.source } : {}),
  ...(field.children?.length ? { children: field.children.map(toAgentAppPlanField) } : {}),
});

export const toAgentAppPlanForm = (form: AgentAppPlanStorageForm): AgentAppPlanForm => ({
  key: form.key,
  name: form.name,
  ...(form.group ? { group: form.group } : {}),
  ...(form.titleFieldKey ? { titleFieldKey: form.titleFieldKey } : {}),
  ...(form.defaultSort?.length
    ? { defaultSort: form.defaultSort.map(item => ({ ...item })) }
    : {}),
  fields: form.fields.map(toAgentAppPlanField),
  ...(form.views.length
    ? {
      views: form.views.map((view): AgentAppPlanView => ({
        key: view.key,
        name: view.name,
        type: view.type,
        ...(view.columns?.length ? { columns: [...view.columns] } : {}),
        ...(view.hiddenColumns?.length ? { hiddenColumns: [...view.hiddenColumns] } : {}),
        ...(view.columnOrder?.length ? { columnOrder: [...view.columnOrder] } : {}),
        ...(view.filters ? { filters: cloneViewFilters(view.filters) } : {}),
        ...(view.actions?.length
          ? { actions: cloneAgentAppPlanViewActions(view.actions) }
          : {}),
      })),
    }
    : {}),
});

export const toAgentAppPlanPage = (page: AgentAppPlanStoragePage): AgentAppPlanPage => ({
  key: page.key,
  name: page.name,
  ...(page.group ? { group: page.group } : {}),
  typography: page.typography,
  template: page.template,
  ...(page.theme ? { theme: { ...page.theme } } : {}),
  ...(page.blocks?.length ? { blocks: page.blocks.map(toAgentAppPlanDashboardBlock) } : {}),
});

const toAgentAppPlanDashboardBlock = (
  block: NormalizedAgentDashboardBlock,
): AgentDashboardBlock => {
  const clone = cloneDashboardBlock(block);
  const stripWidgetUid = (item: AgentDashboardBlock) => {
    delete (item as AgentDashboardBlock & { widgetUid?: string }).widgetUid;
    if (item.type === "group") item.blocks.forEach(stripWidgetUid);
  };
  stripWidgetUid(clone);
  return clone;
};

export const buildAgentAppPlanFromStorageIndex = (
  index: AgentAppPlanStorageIndex,
): AgentAppPlan => ({
  schemaVersion: "1.0",
  app: { ...index.app, name: index.app.name || "未命名应用" },
  ...(index.requirements?.length ? { requirements: index.requirements } : {}),
  ...(index.degradations?.length ? { degradations: index.degradations } : {}),
  forms: index.forms.map(toAgentAppPlanForm),
  pages: index.pages.map(toAgentAppPlanPage),
  ...(index.homePageKey ? { options: { homePageKey: index.homePageKey } } : {}),
});

export const buildAgentAppPlanExistingIdMaps = (
  index: AgentAppPlanStorageIndex,
): {
  fieldsByFormKey: Map<string, Map<string, {
    fieldId: string;
    widgetId: string;
    subTableUID?: string;
  }>>;
  viewUIDsByFormKey: Map<string, Map<string, string>>;
} => {
  const fieldsByFormKey = new Map<string, Map<string, {
    fieldId: string;
    widgetId: string;
    subTableUID?: string;
  }>>();
  const viewUIDsByFormKey = new Map<string, Map<string, string>>();
  for (const form of index.forms) {
    const fieldIds = new Map<string, {
      fieldId: string;
      widgetId: string;
      subTableUID?: string;
    }>();
    const visit = (fields: AgentAppPlanStorageField[]) => {
      for (const field of fields) {
        fieldIds.set(field.key, {
          fieldId: field.fieldId,
          widgetId: field.widgetId,
          ...(field.subTableUID ? { subTableUID: field.subTableUID } : {}),
        });
        if (field.children?.length) visit(field.children);
      }
    };
    visit(form.fields);
    fieldsByFormKey.set(form.key, fieldIds);
    viewUIDsByFormKey.set(
      form.key,
      new Map(form.views.map(view => [view.key, view.viewUID])),
    );
  }
  return { fieldsByFormKey, viewUIDsByFormKey };
};

export const toNormalizedAgentAppPlanField = (
  field: AgentAppPlanStorageField,
): NormalizedAgentAppPlanField => ({
  key: field.key,
  name: field.name,
  widgetType: field.widgetType,
  fieldId: field.fieldId,
  widgetId: field.widgetId,
  ...(field.subTableUID ? { subTableUID: field.subTableUID } : {}),
  ...(field.required !== undefined ? { required: field.required } : {}),
  ...(field.requiredRule ? { requiredRule: field.requiredRule } : {}),
  ...(field.unique ? { unique: field.unique } : {}),
  ...(field.readonly !== undefined ? { readonly: field.readonly } : {}),
  ...(field.hidden !== undefined ? { hidden: field.hidden } : {}),
  ...(field.description ? { description: field.description } : {}),
  ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
  ...(field.defaultValueType ? { defaultValueType: field.defaultValueType } : {}),
  ...(field.enumOptions?.length ? { enumOptions: field.enumOptions } : {}),
  ...(field.validation ? { validation: field.validation } : {}),
  ...(field.formula ? { formula: field.formula } : {}),
  ...(field.quickCompute ? { quickCompute: field.quickCompute } : {}),
  ...(field.serialNumber ? { serialNumber: { ...field.serialNumber } } : {}),
  ...(field.source ? { source: field.source } : {}),
  ...(field.compiledFormula ? { compiledFormula: field.compiledFormula } : {}),
  ...(field.children?.length
    ? { children: field.children.map(toNormalizedAgentAppPlanField) }
    : {}),
});

export const toNormalizedAgentAppPlanForm = (
  form: AgentAppPlanStorageForm,
): NormalizedAgentAppPlanForm => {
  const fields = form.fields.map(toNormalizedAgentAppPlanField);
  const formulaBindings: NormalizedAgentAppPlanForm["formulaBindings"] = [];
  const visit = (
    items: NormalizedAgentAppPlanField[],
    parentWidgetIds: string[],
    parentFieldKeys: string[],
  ) => {
    for (const field of items) {
      formulaBindings.push({
        fieldKey: field.key,
        fieldName: field.name,
        widgetId: field.widgetId,
        widgetType: field.widgetType,
        token: [form.tableUID, ...parentWidgetIds, field.widgetId].join("."),
        ...(parentFieldKeys.length
          ? { fieldPath: [...parentFieldKeys, field.key].join(".") }
          : {}),
        formulaPaths: field.formula ? [field.formula.path] : [],
      });
      if (field.children?.length) {
        visit(
          field.children,
          [...parentWidgetIds, field.widgetId],
          [...parentFieldKeys, field.key],
        );
      }
    }
  };
  visit(fields, [], []);
  return {
    key: form.key,
    name: form.name,
    ...(form.group ? { group: form.group } : {}),
    tableUID: form.tableUID,
    ...(form.titleFieldKey ? { titleFieldKey: form.titleFieldKey } : {}),
    ...(form.defaultSort?.length
      ? { defaultSort: form.defaultSort.map(item => ({ ...item })) }
      : {}),
    fields,
    views: form.views.map((view): NormalizedAgentAppPlanView => ({
      key: view.key,
      name: view.name,
      type: view.type,
      viewUID: view.viewUID,
      ...(view.columns?.length ? { columns: [...view.columns] } : {}),
      ...(view.hiddenColumns?.length ? { hiddenColumns: [...view.hiddenColumns] } : {}),
      ...(view.columnOrder?.length ? { columnOrder: [...view.columnOrder] } : {}),
      ...(view.filters ? { filters: cloneViewFilters(view.filters) } : {}),
      ...(view.actions?.length
        ? { actions: cloneAgentAppPlanViewActions(view.actions) }
        : {}),
    })),
    formulaBindings,
  };
};

export type AgentAppPlanStorageChanges = {
  appFields: Array<"name" | "description" | "groupId" | "icon">;
  settingsChanged: boolean;
  addedForms: string[];
  changedForms: string[];
  changedFields: Record<string, string[]>;
  addedFields: Record<string, string[]>;
  changedViews: Record<string, string[]>;
  addedViews: Record<string, string[]>;
  addedPages: string[];
  changedPages: string[];
};

const collectFieldChanges = (
  before: AgentAppPlanStorageField[],
  after: AgentAppPlanStorageField[],
) => {
  const beforeByKey = new Map(before.map(field => [field.key, field]));
  const afterKeys = new Set(after.map(field => field.key));
  const changed: string[] = [];
  const added: string[] = [];
  for (const field of after) {
    const existing = beforeByKey.get(field.key);
    if (!existing) {
      added.push(field.key);
      continue;
    }
    if (JSON.stringify(existing) !== JSON.stringify(field)) {
      changed.push(field.key);
    }
  }
  for (const field of before) {
    if (!afterKeys.has(field.key)) changed.push(field.key);
  }
  return { changed, added };
};

export const collectAgentAppPlanStorageChanges = (
  before: AgentAppPlanStorageIndex,
  after: AgentAppPlanStorageIndex,
): AgentAppPlanStorageChanges => {
  const appFields: AgentAppPlanStorageChanges["appFields"] = [];
  for (const field of ["name", "description", "groupId", "icon"] as const) {
    const left = before.app[field] ?? "";
    const right = after.app[field] ?? "";
    if (String(left) !== String(right)) appFields.push(field);
  }

  const beforeForms = new Map(before.forms.map(form => [form.key, form]));
  const afterForms = new Map(after.forms.map(form => [form.key, form]));
  const addedForms: string[] = [];
  const changedForms: string[] = [];
  const changedFields: Record<string, string[]> = {};
  const addedFields: Record<string, string[]> = {};
  const changedViews: Record<string, string[]> = {};
  const addedViews: Record<string, string[]> = {};

  for (const form of after.forms) {
    const existing = beforeForms.get(form.key);
    if (!existing) {
      addedForms.push(form.key);
      continue;
    }
    const fieldChanges = collectFieldChanges(existing.fields, form.fields);
    if (fieldChanges.changed.length) changedFields[form.key] = fieldChanges.changed;
    if (fieldChanges.added.length) addedFields[form.key] = fieldChanges.added;
    const beforeViews = new Map(existing.views.map(view => [view.key, view]));
    for (const view of form.views) {
      const beforeView = beforeViews.get(view.key);
      if (!beforeView) {
        (addedViews[form.key] ||= []).push(view.key);
        continue;
      }
      if (JSON.stringify(beforeView) !== JSON.stringify(view)) {
        (changedViews[form.key] ||= []).push(view.key);
      }
    }
    if (
      existing.name !== form.name
      || JSON.stringify(existing.defaultSort || []) !== JSON.stringify(form.defaultSort || [])
      || fieldChanges.changed.length
      || fieldChanges.added.length
      || changedViews[form.key]?.length
      || addedViews[form.key]?.length
    ) {
      changedForms.push(form.key);
    }
  }
  for (const form of before.forms) {
    if (!afterForms.has(form.key)) changedForms.push(form.key);
  }

  const beforePages = new Map(before.pages.map(page => [page.key, page]));
  const addedPages: string[] = [];
  const changedPages: string[] = [];
  for (const page of after.pages) {
    const existing = beforePages.get(page.key);
    if (!existing) {
      addedPages.push(page.key);
      continue;
    }
    if (JSON.stringify(existing) !== JSON.stringify(page)) {
      changedPages.push(page.key);
    }
  }

  return {
    appFields,
    settingsChanged: before.homePageKey !== after.homePageKey,
    addedForms,
    changedForms,
    changedFields,
    addedFields,
    changedViews,
    addedViews,
    addedPages,
    changedPages,
  };
};

export const isAgentAppPlanStorageUnchanged = (
  changes: AgentAppPlanStorageChanges,
): boolean => (
  !changes.appFields.length
  && !changes.settingsChanged
  && !changes.addedForms.length
  && !changes.changedForms.length
  && !changes.addedPages.length
  && !changes.changedPages.length
);

export const storageIndexHasForm = (
  index: AgentAppPlanStorageIndex,
  formKey: string,
): boolean => index.forms.some(form => form.key === formKey);

export const storageIndexHasPage = (
  index: AgentAppPlanStorageIndex,
  pageKey: string,
): boolean => index.pages.some(page => page.key === pageKey);
