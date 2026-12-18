import md5 from "md5";
import type { ZodIssue } from "zod";
import {
  nocodeEditorWidgetCapabilityCatalog,
  type NocodeEditorWidgetCapability,
  type NocodeEditorWidgetCapabilityCatalog,
} from "@common/utils/nocodeEditorWidgetCapabilityCatalog";
import { RuleFunc } from "@common/types/nocode";
import {
  AGENT_APP_PLAN_ARRAY_CONDITION_FUNCS,
  AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET,
  AGENT_APP_PLAN_CONDITION_FUNCS,
  AGENT_APP_PLAN_DASHBOARD_TABLE_DEFAULT_FIELDS,
  AGENT_APP_PLAN_DEFAULT_VIEWS,
  AGENT_APP_PLAN_FLOW_TIME_TASK_SCHEDULE_PATTERN,
  AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE,
  AGENT_APP_PLAN_KEY_PATTERN,
  AGENT_APP_PLAN_LIMITS,
  AGENT_APP_PLAN_RANGE_CONDITION_FUNCS,
  AGENT_APP_PLAN_SCHEMA_VERSION,
  AGENT_APP_PLAN_STAGE1_WIDGET_TYPES,
  getAgentAppPlanFieldConditionKind,
  getAgentAppPlanFieldDataType,
  isAgentAppPlanDataWidgetType,
  isAgentAppPlanSortableWidgetType,
} from "./agent-app-plan.constants";
import {
  AGENT_DASHBOARD_AGGREGATE_FIELD_KIND,
  AGENT_DASHBOARD_STACK_WIDGET_TYPES,
  AGENT_DASHBOARD_SUPPORTED_CHART_KINDS,
  getAgentDashboardChartCapability,
  isAgentDashboardAggregateAllowed,
  isAgentDashboardDateField,
} from "./dashboard/agent-dashboard.catalog";
import { resolveDashboardLayout } from "./dashboard/agent-dashboard.layout";
import { collectAgentDashboardFidelityNotes } from "./dashboard/agent-dashboard.fidelity";
import {
  AGENT_HOME_RENDER_BLOCK_TYPES,
  degradeAgentDashboardBlocks,
  flattenAgentDashboardBlocks,
} from "./dashboard/agent-dashboard.pageBlocks";
import {
  getAgentAppPlanFormulaReferenceKind,
  parseAgentAppPlanFormulaPlaceholders,
} from "./agent-app-plan.formula";
import { agentAppPlanSchema } from "./agent-app-plan.schema";
import {
  buildAgentAppPlanFromStorageIndex,
  mergeAgentAppPlanPatchIntoStorageIndex,
  type AgentAppPlanStorageIndex,
} from "./agent-app-plan.storage";
import type {
  AgentAppPlan,
  AgentAppPlanCapabilityReport,
  AgentAppPlanCoverageReport,
  AgentAppPlanDataScope,
  AgentAppPlanDataSourceScope,
  AgentAppPlanDegradation,
  AgentAppPlanDegradationSeverity,
  AgentAppPlanFidelityNote,
  AgentAppPlanField,
  AgentAppPlanForm,
  AgentAppPlanIdFactory,
  AgentAppPlanIssue,
  AgentAppPlanIssueCode,
  AgentAppPlanLimits,
  AgentAppPlanMemberRange,
  AgentAppPlanOrgContext,
  AgentAppPlanPage,
  AgentAppPlanPatch,
  AgentAppPlanPermissions,
  AgentAppPlanRequirement,
  AgentAppPlanUnsupportedCapability,
  AgentAppPlanView,
  AgentDashboardBlock,
  AgentDashboardBlockType,
  AgentDashboardDimension,
  AgentDashboardFilterBlock,
  AgentDashboardMeasure,
  AgentDashboardTableBlock,
  AgentFlowBranch,
  AgentFlowCondition,
  AgentFlowNode,
  AgentFlowOwner,
  AgentFlowPlan,
  AgentFlowTriggerBranch,
  ValidateAgentAppPlanResult,
} from "./agent-app-plan.types";

export type ValidateAgentAppPlanOptions = {
  strict?: boolean;
  rawText?: string;
  catalog?: NocodeEditorWidgetCapabilityCatalog;
  supportedWidgetTypes?: ReadonlySet<string>;
  limits?: Partial<AgentAppPlanLimits>;
  orgSummary?: AgentAppPlanOrgContext;
  
  supportedFeatures?: readonly string[];
  
  capabilityVersion?: string;
  
  requestedFeatures?: readonly string[];
  
  capabilityFallbacks?: Record<string, string>;
  
  checkRequirements?: boolean;
};

type FieldEntry = {
  field: AgentAppPlanField;
  path: string;
  nested: boolean;
  parentFieldKeys: string[];
};

const sortJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        const item = (value as Record<string, unknown>)[key];
        if (item !== undefined) {
          result[key] = sortJsonValue(item);
        }
        return result;
      }, {});
  }
  return value;
};

export const serializeAgentAppPlan = (plan: unknown): string => JSON.stringify(sortJsonValue(plan));

export const computeAgentAppPlanHash = (plan: unknown): string => md5(serializeAgentAppPlan(plan));

export const formatAgentAppPlanPath = (segments: Array<string | number>): string => (
  segments.reduce<string>((result, segment) => {
    if (typeof segment === "number") {
      return `${result}[${segment}]`;
    }
    return result ? `${result}.${segment}` : segment;
  }, "")
);

const getUtf8ByteLength = (text: string): number => new TextEncoder().encode(text).length;

const createIssue = (
  code: AgentAppPlanIssueCode,
  path: string,
  message: string,
  options: {
    severity?: "error" | "warning";
    hint?: string;
    details?: Record<string, unknown>;
  } = {},
): AgentAppPlanIssue => ({
  severity: options.severity || "error",
  code,
  path,
  message,
  ...(options.hint ? { hint: options.hint } : {}),
  ...(options.details ? { details: options.details } : {}),
});

const mapZodIssues = (issues: ZodIssue[]): AgentAppPlanIssue[] => {
  const mapped: AgentAppPlanIssue[] = [];
  for (const issue of issues) {
    const issuePath = [...issue.path] as Array<string | number>;
    if (issue.code === "unrecognized_keys") {
      const keys = (issue as unknown as { keys?: string[] }).keys || [];
      const unknownKeys = keys.length ? keys : [issue.message];
      for (const key of unknownKeys) {
        mapped.push(createIssue(
          "PLAN_UNKNOWN_FIELD",
          formatAgentAppPlanPath([...issuePath, key]),
          `Plan 包含未声明的字段：${key}`,
          { hint: "删除未声明字段；只使用 get_capabilities 与 DSL 文档声明的字段。读取/预览结果里的归一化字段（如 displayMode）不属于 DSL，回写前需删除。" },
        ));
      }
      continue;
    }
    mapped.push(createIssue(
      "PLAN_SCHEMA_INVALID",
      formatAgentAppPlanPath(issuePath),
      issue.message,
      { hint: "按 AppPlan DSL v1 修正字段类型、必填项或取值范围。" },
    ));
  }
  return mapped;
};

const collectFieldEntries = (
  fields: AgentAppPlanField[],
  path: string,
  parentFieldKeys: string[] = [],
  container: "fields" | "children" = "fields",
): FieldEntry[] => {
  const entries: FieldEntry[] = [];
  fields.forEach((field, index) => {
    const fieldPath = `${path}.${container}[${index}]`;
    entries.push({ field, path: fieldPath, nested: parentFieldKeys.length > 0, parentFieldKeys });
    if (field.children?.length) {
      entries.push(...collectFieldEntries(
        field.children,
        fieldPath,
        [...parentFieldKeys, field.key],
        "children",
      ));
    }
  });
  return entries;
};

const isFormulaPlaceholderSummed = (
  expression: string,
  target: { start: number; end: number },
  placeholders: Array<{ start: number; end: number }>,
): boolean => {
  const upper = expression.toUpperCase();
  const inPlaceholder = (index: number) => placeholders.some(item => index >= item.start && index < item.end);
  let cursor = 0;
  let callIndex = upper.indexOf("SUM(", cursor);
  while (callIndex !== -1) {
    cursor = callIndex + 4;
    const prev = callIndex > 0 ? upper[callIndex - 1] : "";
    if (!inPlaceholder(callIndex) && !(prev && /[A-Z0-9_]/.test(prev))) {
      let depth = 1;
      let index = callIndex + 4;
      while (index < expression.length && depth > 0) {
        if (!inPlaceholder(index)) {
          if (expression[index] === "(") depth += 1;
          else if (expression[index] === ")") depth -= 1;
        }
        index += 1;
      }
      if (depth === 0 && target.start >= callIndex && target.end <= index - 1) return true;
    }
    callIndex = upper.indexOf("SUM(", cursor);
  }
  return false;
};

const collectSubformFieldPaths = (
  fields: AgentAppPlanField[],
  parentFieldKeys: string[] = [],
  result: Map<string, AgentAppPlanField> = new Map(),
): Map<string, AgentAppPlanField> => {
  for (const field of fields) {
    const fieldKeys = [...parentFieldKeys, field.key];
    if (parentFieldKeys.length) {
      result.set(fieldKeys.join("."), field);
    }
    if (field.children?.length) {
      collectSubformFieldPaths(field.children, fieldKeys, result);
    }
  }
  return result;
};

const pushDuplicateIssues = (
  entries: Array<{ value: string; path: string }>,
  code: "PLAN_KEY_DUPLICATE" | "PLAN_NAME_DUPLICATE" | "PLAN_REQUIREMENT_KEY_DUPLICATE",
  label: string,
  issues: AgentAppPlanIssue[],
) => {
  const firstPathByValue = new Map<string, string>();
  for (const entry of entries) {
    const firstPath = firstPathByValue.get(entry.value);
    if (firstPath) {
      issues.push(createIssue(code, entry.path, `${label}重复：${entry.value}`, {
        hint: "同名/同 key 的对象必须合并或改名；服务端不会自动去重。",
        details: { firstPath },
      }));
      continue;
    }
    firstPathByValue.set(entry.value, entry.path);
  }
};

const normalizeEnumOptions = (field: AgentAppPlanField) => (
  (field.enumOptions || []).map(option => (
    typeof option === "string"
      ? { label: option.trim(), value: option.trim() }
      : { label: option.label.trim(), value: option.value.trim() }
  ))
);

const AGENT_APP_PLAN_TEXT_VALIDATION_WIDGETS: ReadonlySet<string> = new Set([
  "widget.form.textInput",
  "widget.form.textarea",
]);

const AGENT_APP_PLAN_NUMBER_VALIDATION_WIDGETS: ReadonlySet<string> = new Set([
  "widget.form.numberInput",
  "widget.form.amountInput",
]);

const checkConditionAgainstField = (input: {
  condition: { fieldKey: string; func: RuleFunc; value?: unknown };
  conditionPath: string;
  formFields: Map<string, AgentAppPlanField>;
  issues: AgentAppPlanIssue[];
  refHint: string;
}) => {
  const { condition, conditionPath, formFields, issues, refHint } = input;
  const target = formFields.get(condition.fieldKey);
  if (!target) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${conditionPath}.fieldKey`,
      `引用的字段不存在：${condition.fieldKey}`,
      { hint: refHint },
    ));
    return;
  }
  if (!isAgentAppPlanDataWidgetType(target.widgetType)) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${conditionPath}.fieldKey`,
      `字段 ${target.name}（${target.widgetType}）没有持久值，不能作为条件字段。`,
      { hint: "selectData 只在工作台内回填其他字段；条件请引用被回填的目标字段。" },
    ));
    return;
  }
  if (
    condition.value === undefined
    && condition.func !== RuleFunc.EMPTY
    && condition.func !== RuleFunc.NOT_EMPTY
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${conditionPath}.value`,
      `操作符 ${condition.func} 需要 value。`,
      { hint: "为空/不为空不需要 value，其余操作符至少提供一个值。" },
    ));
  }
  const kind = getAgentAppPlanFieldConditionKind(target.widgetType);
  if (!AGENT_APP_PLAN_CONDITION_FUNCS[kind].includes(condition.func)) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${conditionPath}.func`,
      `字段 ${target.name}（${target.widgetType}）不支持操作符：${condition.func}`,
      { hint: "按字段类型选择受支持的条件操作符。" },
    ));
  }
  if (
    AGENT_APP_PLAN_ARRAY_CONDITION_FUNCS.has(condition.func)
    && !Array.isArray(condition.value)
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${conditionPath}.value`,
      `操作符 ${condition.func} 需要数组值。`,
      { hint: "等于任意/不等于任意/包含任意/同时包含需要使用数组。" },
    ));
  }
  if (
    AGENT_APP_PLAN_RANGE_CONDITION_FUNCS.has(condition.func)
    && (!Array.isArray(condition.value) || condition.value.length !== 2)
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${conditionPath}.value`,
      `操作符 ${condition.func} 需要两个元素的区间值。`,
      { hint: "时间/数值区间使用 [起始, 结束]。" },
    ));
  }
};

const checkFieldRequiredRule = (input: {
  field: AgentAppPlanField;
  path: string;
  formKey: string;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  issues: AgentAppPlanIssue[];
}) => {
  const { field, path, formKey, fieldsByKeyByForm, issues } = input;
  const rule = field.requiredRule;
  if (!rule) return;
  const rulePath = `${path}.requiredRule`;
  if (field.required) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      rulePath,
      "required 与 requiredRule 不能同时设置。",
      { hint: "固定必填只写 required；条件必填只写 requiredRule。" },
    ));
  }
  const formFields = fieldsByKeyByForm.get(formKey) || new Map<string, AgentAppPlanField>();
  rule.conditions.forEach((condition, index) => {
    checkConditionAgainstField({
      condition,
      conditionPath: `${rulePath}.conditions[${index}]`,
      formFields,
      issues,
      refHint: "requiredRule 只能引用同一表单内的字段 key。",
    });
  });
};

const checkFieldValidation = (input: {
  field: AgentAppPlanField;
  path: string;
  widgetType: string;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
}) => {
  const { field, path, widgetType, issues, warnings } = input;
  const validation = field.validation;
  if (!validation) return;
  const validationPath = `${path}.validation`;
  const isTextWidget = AGENT_APP_PLAN_TEXT_VALIDATION_WIDGETS.has(widgetType);
  const isNumberWidget = AGENT_APP_PLAN_NUMBER_VALIDATION_WIDGETS.has(widgetType);
  const hasLength = validation.minLength !== undefined || validation.maxLength !== undefined;
  const hasRange = validation.min !== undefined || validation.max !== undefined;

  if (validation.pattern && !isTextWidget) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${validationPath}.pattern`,
      `组件 ${widgetType} 不支持文本格式校验。`,
      { hint: "pattern 只用于 textInput/textarea。" },
    ));
  }
  if (hasLength && !isTextWidget) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      validationPath,
      `组件 ${widgetType} 不支持长度校验。`,
      { hint: "minLength/maxLength 只用于 textInput/textarea。" },
    ));
  }
  if (hasRange && !isNumberWidget) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${validationPath}.min`,
      `组件 ${widgetType} 不支持数值范围校验。`,
      { hint: "min/max 只用于 numberInput/amountInput。" },
    ));
  }
  if (
    validation.minLength !== undefined
    && validation.maxLength !== undefined
    && validation.minLength > validation.maxLength
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${validationPath}.minLength`,
      "minLength 不能大于 maxLength。",
    ));
  }
  if (
    validation.min !== undefined
    && validation.max !== undefined
    && validation.min > validation.max
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${validationPath}.min`,
      "min 不能大于 max。",
    ));
  }
  if (validation.message) {
    warnings.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      `${validationPath}.message`,
      "运行时暂不支持自定义校验提示，将使用默认提示。",
      { severity: "warning" },
    ));
  }
};

const checkSelectDataField = (input: {
  field: AgentAppPlanField;
  path: string;
  nested: boolean;
  form: AgentAppPlanForm;
  formsByKey: Map<string, AgentAppPlanForm>;
  issues: AgentAppPlanIssue[];
}) => {
  const { field, path, nested, form, formsByKey, issues } = input;
  const source = field.source;
  if (!source || source.type !== "select-data") return;

  if (nested) {
    issues.push(createIssue(
      "PLAN_RELATION_UNSUPPORTED",
      `${path}.source`,
      "selectData 不能放在子表单内。",
      { hint: "selectData 只能作为主表顶层字段；子表内请改用普通字段。" },
    ));
  }

  const unsupportedProps: string[] = [];
  if (field.required === true) unsupportedProps.push("required");
  if (field.requiredRule) unsupportedProps.push("requiredRule");
  if (field.unique) unsupportedProps.push("unique");
  if (field.defaultValue !== undefined) unsupportedProps.push("defaultValue");
  if (field.enumOptions?.length) unsupportedProps.push("enumOptions");
  if (field.validation) unsupportedProps.push("validation");
  if (field.formula) unsupportedProps.push("formula");
  if (field.children?.length) unsupportedProps.push("children");
  if (unsupportedProps.length) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      path,
      `selectData 不产生持久值，不接受 ${unsupportedProps.join("/")}。`,
      { hint: "选择行回填写在 source.fillMappings；必填/唯一/默认值等约束请配置到被回填的目标字段上。" },
    ));
  }

  const targetForm = formsByKey.get(source.formKey);
  if (!targetForm) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${path}.source.formKey`,
      `source.formKey 不存在：${source.formKey}`,
      {
        hint: "selectData 的 source.formKey 必须指向同一 Plan 内已定义的 formKey。",
        details: { formKey: source.formKey },
      },
    ));
    return;
  }

  for (const [index, condition] of (source.filter?.conditions || []).entries()) {
    const filterField = targetForm.fields.find(item => item.key === condition.fieldKey);
    if (filterField && isAgentAppPlanDataWidgetType(filterField.widgetType)) continue;
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${path}.source.filter.conditions[${index}].fieldKey`,
      `source.filter 引用的字段不存在或没有持久值：${source.formKey}.${condition.fieldKey}`,
      {
        hint: "filter 条件只能引用来源表单的顶层数据字段 key。",
        details: { formKey: source.formKey, fieldKey: condition.fieldKey },
      },
    ));
  }

  const mappedTargets = new Set<string>();
  source.fillMappings.forEach((mapping, index) => {
    const mappingPath = `${path}.source.fillMappings[${index}]`;
    if (mappedTargets.has(mapping.targetFieldKey)) {
      issues.push(createIssue(
        "PLAN_KEY_DUPLICATE",
        `${mappingPath}.targetFieldKey`,
        `回填目标字段重复：${mapping.targetFieldKey}`,
        { hint: "同一个目标字段只能配置一条回填映射。" },
      ));
    }
    mappedTargets.add(mapping.targetFieldKey);

    const targetField = form.fields.find(item => item.key === mapping.targetFieldKey);
    if (!targetField) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${mappingPath}.targetFieldKey`,
        `回填目标字段不存在：${mapping.targetFieldKey}`,
        {
          hint: "targetFieldKey 必须是当前表单的顶层字段 key。",
          details: { formKey: form.key, fieldKey: mapping.targetFieldKey },
        },
      ));
    } else if (
      !isAgentAppPlanDataWidgetType(targetField.widgetType)
      || targetField.widgetType === "widget.form.relatedData"
    ) {
      issues.push(createIssue(
        "PLAN_FILL_MAPPING_INVALID",
        `${mappingPath}.targetFieldKey`,
        `回填目标字段没有可写列：${mapping.targetFieldKey}`,
        { hint: "selectData/relatedData 不能作为回填目标，请选择普通数据字段。" },
      ));
    }

    const sourceField = targetForm.fields.find(item => item.key === mapping.sourceFieldKey);
    if (!sourceField) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${mappingPath}.sourceFieldKey`,
        `回填来源字段不存在：${source.formKey}.${mapping.sourceFieldKey}`,
        { hint: "sourceFieldKey 必须是来源表单的顶层字段 key。" },
      ));
      return;
    }
    if (
      !isAgentAppPlanDataWidgetType(sourceField.widgetType)
      || sourceField.widgetType === "widget.form.relatedData"
    ) {
      issues.push(createIssue(
        "PLAN_FILL_MAPPING_INVALID",
        `${mappingPath}.sourceFieldKey`,
        `回填来源字段没有持久值：${mapping.sourceFieldKey}`,
        { hint: "selectData/relatedData 不能作为回填来源。" },
      ));
      return;
    }
    if (!targetField) return;
    const targetType = getAgentAppPlanFieldDataType(targetField.widgetType)?.type;
    const sourceType = getAgentAppPlanFieldDataType(sourceField.widgetType)?.type;
    if (targetType && sourceType && targetType !== sourceType) {
      issues.push(createIssue(
        "PLAN_FILL_MAPPING_INVALID",
        mappingPath,
        `回填字段类型不匹配：${source.formKey}.${mapping.sourceFieldKey}（${sourceType}）→ ${form.key}.${mapping.targetFieldKey}（${targetType}）`,
        {
          hint: "回填要求来源与目标数据类型一致（string/number/array/object）；不一致时先加转换字段或改用普通输入。",
          details: {
            targetFieldKey: mapping.targetFieldKey,
            sourceFieldKey: mapping.sourceFieldKey,
            targetType,
            sourceType,
          },
        },
      ));
    }
  });
};

const checkQuickComputeField = (input: {
  field: AgentAppPlanField;
  path: string;
  nested: boolean;
  form: AgentAppPlanForm;
  formsByKey: Map<string, AgentAppPlanForm>;
  issues: AgentAppPlanIssue[];
}) => {
  const { field, path, nested, form, formsByKey, issues } = input;
  const quickCompute = field.quickCompute;
  if (!quickCompute) return;
  const quickComputePath = `${path}.quickCompute`;

  if (field.widgetType !== "widget.form.autoCompute") {
    issues.push(createIssue(
      "PLAN_WIDGET_OPTION_UNSUPPORTED",
      quickComputePath,
      `组件 ${field.widgetType} 不支持 quickCompute。`,
      { hint: "快捷计算只用于 widget.form.autoCompute。" },
    ));
  }
  if (field.formula) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      quickComputePath,
      "quickCompute 与 formula 不能同时设置。",
      { hint: "同表单计算写 formula，跨表单汇总写 quickCompute，两者互斥。" },
    ));
  }
  const conflictEntries: Array<[keyof AgentAppPlanField, string]> = [
    ["defaultValue", "defaultValue"],
    ["defaultValueType", "defaultValueType"],
    ["serialNumber", "serialNumber"],
    ["source", "source"],
    ["unique", "unique"],
    ["required", "required"],
    ["requiredRule", "requiredRule"],
  ];
  for (const [key, label] of conflictEntries) {
    if (field[key] === undefined) continue;
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      quickComputePath,
      `quickCompute 与 ${label} 不能同时设置。`,
      { hint: "快捷计算结果由平台实时聚合，不需要也不允许再声明取默认值、编号、来源或必填/唯一约束。" },
    ));
  }
  if (nested) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      quickComputePath,
      "快捷计算只支持主表顶层字段。",
      { hint: "子表行内汇总请用子表公式；主表汇总子表用 SUM。" },
    ));
  }

  const targetForm = formsByKey.get(quickCompute.formKey);
  if (!targetForm) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${quickComputePath}.formKey`,
      `quickCompute.formKey 不存在：${quickCompute.formKey}`,
      { hint: "formKey 必须指向同一 Plan 内已定义的表单。", details: { formKey: quickCompute.formKey } },
    ));
    return;
  }
  const targetField = targetForm.fields.find(item => item.key === quickCompute.fieldKey);
  if (!targetField) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${quickComputePath}.fieldKey`,
      `quickCompute.fieldKey 不存在：${quickCompute.formKey}.${quickCompute.fieldKey}`,
      { hint: "fieldKey 必须是目标表单的主表顶层字段。", details: { formKey: quickCompute.formKey, fieldKey: quickCompute.fieldKey } },
    ));
  } else if (!isAgentAppPlanDataWidgetType(targetField.widgetType) || targetField.quickCompute) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${quickComputePath}.fieldKey`,
      `目标字段没有可聚合的持久值：${quickCompute.formKey}.${quickCompute.fieldKey}`,
      { hint: "selectData 与另一个快捷计算字段都不能作为聚合目标；请选择普通数据字段。" },
    ));
  } else if (
    (quickCompute.aggregate || "sum") !== "count"
    && getAgentAppPlanFieldDataType(targetField.widgetType)?.type !== "number"
  ) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${quickComputePath}.aggregate`,
      `聚合 ${quickCompute.aggregate || "sum"} 要求目标字段是数值：${quickCompute.formKey}.${quickCompute.fieldKey}`,
      { hint: "求和/平均/最大/最小只用于数值字段；计数用 aggregate=count。" },
    ));
  }

  const targetFieldByKey = new Map(targetForm.fields.map(item => [item.key, item]));
  const currentFieldByKey = new Map(form.fields.map(item => [item.key, item]));
  (quickCompute.filter?.conditions || []).forEach((condition, index) => {
    const conditionPath = `${quickComputePath}.filter.conditions[${index}]`;
    const conditionTarget = targetFieldByKey.get(condition.fieldKey);
    if (!conditionTarget) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${conditionPath}.fieldKey`,
        `筛选字段不存在：${quickCompute.formKey}.${condition.fieldKey}`,
        { hint: "筛选条件的 fieldKey 必须是目标表单的主表顶层字段。", details: { formKey: quickCompute.formKey, fieldKey: condition.fieldKey } },
      ));
    } else {
      const conditionKind = getAgentAppPlanFieldConditionKind(conditionTarget.widgetType);
      if (!AGENT_APP_PLAN_CONDITION_FUNCS[conditionKind].includes(condition.func)) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          `${conditionPath}.func`,
          `筛选字段 ${condition.fieldKey}（${conditionTarget.widgetType}）不支持操作符：${condition.func}`,
          { hint: "按目标字段类型选择受支持的条件操作符。" },
        ));
      }
    }

    const noValueRequired = condition.func === RuleFunc.EMPTY || condition.func === RuleFunc.NOT_EMPTY;
    const hasComparison = condition.valueFieldKey !== undefined;
    const hasValue = condition.value !== undefined;
    if (noValueRequired) {
      if (hasComparison || hasValue) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          conditionPath,
          `操作符 ${condition.func} 不需要值。`,
          { hint: "为空/不为空只比较是否存在，不要再给 valueFieldKey 或 value。" },
        ));
      }
    } else if (!hasComparison && !hasValue) {
      issues.push(createIssue(
        "PLAN_FIELD_SEMANTIC_INVALID",
        conditionPath,
        `操作符 ${condition.func} 需要 valueFieldKey 或 value。`,
        { hint: "与当前表单字段比较写 valueFieldKey，固定值写 value。" },
      ));
    } else if (hasComparison && hasValue) {
      issues.push(createIssue(
        "PLAN_FIELD_SEMANTIC_INVALID",
        conditionPath,
        "valueFieldKey 与 value 只能二选一。",
        { hint: "与当前表单字段比较写 valueFieldKey，固定值写 value。" },
      ));
    }

    if (!hasComparison) return;
    const currentField = currentFieldByKey.get(condition.valueFieldKey as string);
    if (!currentField) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${conditionPath}.valueFieldKey`,
        `对比字段不存在：${form.key}.${condition.valueFieldKey}`,
        { hint: "valueFieldKey 必须是当前表单的主表顶层字段。", details: { fieldKey: condition.valueFieldKey } },
      ));
      return;
    }
    if (
      !isAgentAppPlanDataWidgetType(currentField.widgetType)
      || currentField.quickCompute
      || currentField.widgetType === "widget.form.selectData"
    ) {
      issues.push(createIssue(
        "PLAN_FIELD_SEMANTIC_INVALID",
        `${conditionPath}.valueFieldKey`,
        `对比字段没有持久值：${form.key}.${currentField.key}`,
        { hint: "不要用 selectData 或另一个快捷计算字段作为筛选对比值。" },
      ));
      return;
    }
    if (!conditionTarget) return;
    const targetBucket = AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET[
      getAgentAppPlanFieldConditionKind(conditionTarget.widgetType)
    ];
    const currentBucket = AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET[
      getAgentAppPlanFieldConditionKind(currentField.widgetType)
    ];
    if (targetBucket !== currentBucket) {
      issues.push(createIssue(
        "PLAN_FIELD_SEMANTIC_INVALID",
        `${conditionPath}.valueFieldKey`,
        `对比字段类型不一致：${form.key}.${currentField.key} 与 ${quickCompute.formKey}.${condition.fieldKey}`,
        { hint: "目标字段与当前表单对比字段需要属于同一比较类型（文本/数值/时间/组织/布尔）。" },
      ));
    }
  });
};

const checkField = (input: {
  field: AgentAppPlanField;
  path: string;
  nested: boolean;
  parentFieldKeys: string[];
  form: AgentAppPlanForm;
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldKeysByForm: Map<string, Set<string>>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  subformFieldPathsByForm: Map<string, Map<string, AgentAppPlanField>>;
  knownFormKeys: ReadonlySet<string>;
  widgetByType: Map<string, NocodeEditorWidgetCapability>;
  aliasToWidgetType: Map<string, string>;
  supportedWidgetTypes: ReadonlySet<string>;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
}) => {
  const {
    field,
    path,
    nested,
    parentFieldKeys,
    form,
    formsByKey,
    fieldKeysByForm,
    fieldsByKeyByForm,
    subformFieldPathsByForm,
    knownFormKeys,
    widgetByType,
    aliasToWidgetType,
    supportedWidgetTypes,
    issues,
    warnings,
  } = input;

  if (!AGENT_APP_PLAN_KEY_PATTERN.test(field.key)) {
    issues.push(createIssue("PLAN_KEY_INVALID", `${path}.key`, `key 不合法：${field.key}`, {
      hint: "key 只允许字母、数字、下划线和短横线，最长 64 个字符。",
    }));
  }

  const canonicalWidgetType = widgetByType.has(field.widgetType)
    ? field.widgetType
    : aliasToWidgetType.get(field.widgetType.toLowerCase());
  const capability = canonicalWidgetType ? widgetByType.get(canonicalWidgetType) : undefined;
  if (!capability || !canonicalWidgetType) {
    issues.push(createIssue(
      "PLAN_WIDGET_UNKNOWN",
      `${path}.widgetType`,
      `未知组件类型：${field.widgetType}`,
      {
        hint: "调用 get_capabilities 获取可用 widgetType，不要手写组件白名单。",
        details: { widgetType: field.widgetType },
      },
    ));
  } else {
    field.widgetType = canonicalWidgetType;
    if (!supportedWidgetTypes.has(canonicalWidgetType)) {
      issues.push(createIssue(
        "PLAN_WIDGET_UNSUPPORTED",
        `${path}.widgetType`,
        `阶段 1 不支持组件：${canonicalWidgetType}`,
        {
          hint: "阶段 1 只接受数据采集类组件；布局/关联展示组件请改用受支持组件或等待后续版本。",
          details: { widgetType: canonicalWidgetType },
        },
      ));
    }

    const requires = new Set(capability.requires);
    if (requires.has("enumOptions") && !field.enumOptions?.length) {
      issues.push(createIssue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.enumOptions`,
        `组件 ${canonicalWidgetType} 需要 enumOptions。`,
        { hint: "为单选/多选组件提供非空 enumOptions。" },
      ));
    }
    if (requires.has("children") && !field.children?.length) {
      issues.push(createIssue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.children`,
        `组件 ${canonicalWidgetType} 需要非空 children。`,
        { hint: "子表单必须声明至少一个子字段，禁止空子表单。" },
      ));
    }
    if (requires.has("source") && !field.source) {
      issues.push(createIssue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.source`,
        `组件 ${canonicalWidgetType} 需要 source 引用。`,
        {
          hint: canonicalWidgetType === "widget.form.relatedData"
            ? "同一应用内写 source: { type: \"related-form\", formKey, multiple?, filter? }；跨应用只读写 source: { type: \"other-data-source\", appId, tableUID, multiple? }。"
            : canonicalWidgetType === "widget.form.selectData"
              ? "选择行回填写 source: { type: \"select-data\", formKey, fillMappings: [{ targetFieldKey, sourceFieldKey }], filter? }。"
              : "使用 source: { formKey, fieldKey } 指向同一应用内的目标字段。",
        },
      ));
    }
    if (field.enumOptions?.length && !requires.has("enumOptions")) {
      issues.push(createIssue(
        "PLAN_WIDGET_OPTION_UNSUPPORTED",
        `${path}.enumOptions`,
        `组件 ${canonicalWidgetType} 不接受 enumOptions。`,
        { hint: "枚举选项只用于单选/多选组件；其他组件请删除 enumOptions。" },
      ));
    }
    if (field.children?.length && !requires.has("children")) {
      issues.push(createIssue(
        "PLAN_WIDGET_CHILDREN_UNSUPPORTED",
        `${path}.children`,
        `组件 ${canonicalWidgetType} 不接受 children。`,
        { hint: "只有子表单组件可以声明 children。" },
      ));
    }
    if (field.formula?.path === "compute-formula" && canonicalWidgetType !== "widget.form.autoCompute") {
      issues.push(createIssue(
        "PLAN_WIDGET_OPTION_UNSUPPORTED",
        `${path}.formula.path`,
        `组件 ${canonicalWidgetType} 不支持 compute-formula。`,
        { hint: "compute-formula 只用于自动计算组件；其他字段请使用 default-formula。" },
      ));
    }
    if (canonicalWidgetType === "widget.form.autoCompute" && !field.formula && !field.quickCompute) {
      issues.push(createIssue(
        "PLAN_WIDGET_REQUIREMENT_MISSING",
        `${path}.formula`,
        `组件 ${canonicalWidgetType} 需要 formula 或 quickCompute。`,
        {
          hint: "同表单实时计算写 formula.path=compute-formula；跨表单汇总写 quickCompute（目标表单字段 + 聚合方式 + 筛选当前表单字段）；两者互斥；写不出时改用 amountInput/numberInput。",
        },
      ));
    }
    if (field.defaultValueType) {
      const expectedWidgetType = field.defaultValueType === "currentDate"
        ? "widget.form.datePicker"
        : "widget.form.timePicker";
      if (canonicalWidgetType !== expectedWidgetType) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          `${path}.defaultValueType`,
          `defaultValueType=${field.defaultValueType} 只能用于 ${expectedWidgetType}。`,
          { hint: "currentDate 仅用于日期选择字段，currentTime 仅用于时间选择字段；其他字段请使用 defaultValue。" },
        ));
      }
      if (field.defaultValue !== undefined) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_CONFLICT",
          `${path}.defaultValueType`,
          "defaultValueType 与 defaultValue 不能同时设置。",
          { hint: "运行时自动取当前日期/时间时不要再写 defaultValue。" },
        ));
      }
      if (field.formula) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_CONFLICT",
          `${path}.defaultValueType`,
          "defaultValueType 与 formula 不能同时设置。",
          { hint: "取当前日期/时间用 defaultValueType；需要按条件推导时用 formula，两者互斥。" },
        ));
      }
    }
  }

  checkQuickComputeField({
    field,
    path,
    nested,
    form,
    formsByKey,
    issues,
  });

  const source = field.source;
  const canonicalRelated = canonicalWidgetType === "widget.form.relatedData";
  const canonicalSelectData = canonicalWidgetType === "widget.form.selectData";
  const relatedSource = source?.type === "related-form" || source?.type === "other-data-source";
  const selectDataSource = source?.type === "select-data";
  if (source && canonicalWidgetType) {
    if (canonicalRelated && !relatedSource) {
      issues.push(createIssue(
        "PLAN_RELATION_SOURCE_INVALID",
        `${path}.source`,
        `组件 ${canonicalWidgetType} 需要 type=related-form 或 other-data-source 的 source。`,
        {
          hint: "同一应用内写 source: { type: \"related-form\", formKey, multiple?, filter? }；跨应用只读写 source: { type: \"other-data-source\", appId, tableUID, multiple? }。",
          details: { widgetType: canonicalWidgetType },
        },
      ));
    } else if (canonicalSelectData && !selectDataSource) {
      issues.push(createIssue(
        "PLAN_RELATION_SOURCE_INVALID",
        `${path}.source`,
        `组件 ${canonicalWidgetType} 需要 type=select-data 的 source。`,
        {
          hint: "selectData 只负责选择行回填：source: { type: \"select-data\", formKey, fillMappings: [{ targetFieldKey, sourceFieldKey }], filter? }。",
          details: { widgetType: canonicalWidgetType },
        },
      ));
    } else if (!canonicalSelectData && selectDataSource) {
      issues.push(createIssue(
        "PLAN_RELATION_SOURCE_INVALID",
        `${path}.source`,
        "select-data source 只用于 widget.form.selectData。",
        {
          hint: "需要整行关联用 relatedData；需要单个字段值用 treeSelect/treeMultipleSelect。",
          details: { widgetType: canonicalWidgetType },
        },
      ));
    } else if (
      (canonicalWidgetType === "widget.form.treeSelect"
        || canonicalWidgetType === "widget.form.treeMultipleSelect")
      && relatedSource
    ) {
      issues.push(createIssue(
        "PLAN_RELATION_SOURCE_INVALID",
        `${path}.source`,
        `组件 ${canonicalWidgetType} 需要指向单个字段的 source。`,
        {
          hint: "下拉选择请写成 source: { formKey, fieldKey } 指向目标字段；选择整行记录请改用 relatedData。",
          details: { widgetType: canonicalWidgetType },
        },
      ));
    }
  }

  if (canonicalSelectData) {
    checkSelectDataField({
      field,
      path,
      nested,
      form,
      formsByKey,
      issues,
    });
  }

  if (source && source.type === "other-data-source") {
    if (nested) {
      issues.push(createIssue(
        "PLAN_RELATION_UNSUPPORTED",
        `${path}.source`,
        "跨应用只读数据源不能放在子表单内。",
        { hint: "跨应用关联只能作为主表顶层字段；子表内请改用 treeSelect 或普通字段。" },
      ));
    }
  }

  if (source && source.type === "related-form") {
    if (nested) {
      issues.push(createIssue(
        "PLAN_RELATION_UNSUPPORTED",
        `${path}.source`,
        "relatedData 不能放在子表单内。",
        { hint: "关系字段只能作为主表顶层字段；子表内请改用 treeSelect 或普通字段。" },
      ));
    }
    if (source.formKey === form.key) {
      issues.push(createIssue(
        "PLAN_RELATION_UNSUPPORTED",
        `${path}.source.formKey`,
        `relatedData 不能关联自身表单：${source.formKey}`,
        { hint: "把 formKey 指向同一应用内的其他表单。" },
      ));
    }
    const targetForm = formsByKey.get(source.formKey);
    if (!targetForm) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${path}.source.formKey`,
        `source.formKey 不存在：${source.formKey}`,
        {
          hint: "source 必须指向同一 Plan 内已定义的 formKey。",
          details: { formKey: source.formKey },
        },
      ));
    } else {
      for (const [index, condition] of (source.filter?.conditions || []).entries()) {
        if (fieldKeysByForm.get(source.formKey)?.has(condition.fieldKey)) continue;
        issues.push(createIssue(
          "PLAN_REF_MISSING",
          `${path}.source.filter.conditions[${index}].fieldKey`,
          `source.filter 引用的字段不存在：${source.formKey}.${condition.fieldKey}`,
          {
            hint: "filter 条件只能引用目标表单的顶层 fieldKey。",
            details: { formKey: source.formKey, fieldKey: condition.fieldKey },
          },
        ));
      }
    }
  } else if (source && "fieldKey" in source) {
    const targetForm = formsByKey.get(source.formKey);
    if (!targetForm) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${path}.source.formKey`,
        `source.formKey 不存在：${source.formKey}`,
        {
          hint: "source 必须指向同一 Plan 内已定义的 formKey。",
          details: { formKey: source.formKey },
        },
      ));
    } else if (!fieldKeysByForm.get(source.formKey)?.has(source.fieldKey)) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${path}.source.fieldKey`,
        `source.fieldKey 不存在：${source.formKey}.${source.fieldKey}`,
        {
          hint: "source.fieldKey 必须指向目标表单内已定义的 fieldKey。",
          details: { formKey: source.formKey, fieldKey: source.fieldKey },
        },
      ));
    }
  }

  const formula = field.formula;
  if (formula) {
    const parsed = parseAgentAppPlanFormulaPlaceholders(formula.expression, `${path}.formula.expression`);
    issues.push(...parsed.issues);
    const formFieldsByKey = fieldsByKeyByForm.get(form.key) || new Map<string, AgentAppPlanField>();
    const subformFieldPaths = subformFieldPathsByForm.get(form.key)
      || new Map<string, AgentAppPlanField>();
    for (const placeholder of parsed.placeholders) {
      const subformTargetField = subformFieldPaths.get(placeholder.fieldKey);
      const referenceKind = subformTargetField
        ? "same-form"
        : getAgentAppPlanFormulaReferenceKind(placeholder.fieldKey, knownFormKeys);
      if (referenceKind === "cross-form") {
        issues.push(createIssue(
          "PLAN_FORMULA_CROSS_FORM_UNSUPPORTED",
          `${path}.formula.expression`,
          `v1 不支持跨表单公式引用：${placeholder.raw}`,
          {
            hint: "公式只能引用同一表单内的字段（含其子表单）。跨表汇总不要写跨表单公式，改用 quickCompute；它由平台快捷计算实时聚合。",
            details: { formKey: form.key, fieldKey: placeholder.fieldKey },
          },
        ));
        continue;
      }
      const targetField = formFieldsByKey.get(placeholder.fieldKey) || subformTargetField;
      if (!targetField) {
        issues.push(createIssue(
          "PLAN_REF_MISSING",
          `${path}.formula.expression`,
          `公式引用的字段不存在：${placeholder.fieldKey}`,
          {
            hint: "同表单字段直接写 fieldKey；子表字段写 父字段key.子字段key，或直接写子字段自己的 fieldKey。",
            details: { formKey: form.key, fieldKey: placeholder.fieldKey },
          },
        ));
        continue;
      }
      if (!isAgentAppPlanDataWidgetType(targetField.widgetType)) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          `${path}.formula.expression`,
          `公式引用的字段没有持久值：${placeholder.fieldKey}`,
          {
            hint: "selectData 只在工作台内回填其他字段；公式请引用被回填的目标字段。",
            details: { formKey: form.key, fieldKey: placeholder.fieldKey },
          },
        ));
        continue;
      }
      const ownSubformPath = parentFieldKeys.join(".");
      const referencedSubformPath = subformFieldPaths.has(placeholder.fieldKey)
        ? placeholder.fieldKey.slice(0, placeholder.fieldKey.lastIndexOf("."))
        : [...subformFieldPaths.keys()]
          .filter(fieldPath => fieldPath.endsWith(`.${placeholder.fieldKey}`))
          .map(fieldPath => fieldPath.slice(0, fieldPath.lastIndexOf(".")))[0];
      if (ownSubformPath && referencedSubformPath && referencedSubformPath !== ownSubformPath) {
        issues.push(createIssue(
          "PLAN_FORMULA_INVALID",
          `${path}.formula.expression`,
          `子表行内公式不能引用其他子表字段：${placeholder.raw}`,
          {
            hint: "行内公式按行计算，只能引用本子表字段或主表字段；跨子表汇总请放在主表用 SUM。",
            details: {
              formKey: form.key,
              fieldKey: placeholder.fieldKey,
              subformPath: ownSubformPath,
              referencedSubformPath,
            },
          },
        ));
        continue;
      }
      if (!ownSubformPath && referencedSubformPath
        && !isFormulaPlaceholderSummed(formula.expression, placeholder, parsed.placeholders)) {
        issues.push(createIssue(
          "PLAN_FORMULA_INVALID",
          `${path}.formula.expression`,
          `主表公式引用子表字段必须用 SUM 汇总：${placeholder.raw}`,
          {
            hint: "子表字段按行存储，不加 SUM 直接引用只会取第一行；汇总请写成 SUM([[field:子表key.子字段key,字段名]])，行内计算请写在子字段自身。",
            details: { formKey: form.key, fieldKey: placeholder.fieldKey, referencedSubformPath },
          },
        ));
        continue;
      }
      if (placeholder.title !== targetField.name) {
        warnings.push(createIssue(
          "PLAN_FORMULA_TITLE_MISMATCH",
          `${path}.formula.expression`,
          `公式引用标题与字段名不一致：${placeholder.title} != ${targetField.name}`,
          {
            severity: "warning",
            hint: "标题只影响展示；建议与目标字段名保持一致。",
            details: { fieldKey: placeholder.fieldKey, expected: targetField.name, actual: placeholder.title },
          },
        ));
      }
    }
  }

  if (field.serialNumber) {
    if (field.widgetType !== "widget.form.serialNumber") {
      issues.push(createIssue(
        "PLAN_FIELD_SEMANTIC_INVALID",
        `${path}.serialNumber`,
        `组件 ${field.widgetType} 不支持编号规则。`,
        { hint: "编号规则只能用于 widget.form.serialNumber；其他字段请删除 serialNumber。" },
      ));
    }
    const serialFieldKey = field.serialNumber.field;
    if (serialFieldKey) {
      if (nested) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          `${path}.serialNumber.field`,
          "子表编号规则不能引用其他字段。",
          { hint: "field 规则只能用于主表编号；子表编号请只用 prefix、date 与流水号。" },
        ));
      } else {
        const referenced = form.fields.find(item => item.key === serialFieldKey);
        if (!referenced || referenced.key === field.key) {
          issues.push(createIssue(
            "PLAN_REF_MISSING",
            `${path}.serialNumber.field`,
            `编号规则引用的字段不存在：${serialFieldKey}`,
            {
              hint: "serialNumber.field 必须指向同一表单的另一个主表字段 key，不能引用自身。",
              details: { formKey: form.key, fieldKey: serialFieldKey },
            },
          ));
        } else if (!isAgentAppPlanDataWidgetType(referenced.widgetType)) {
          issues.push(createIssue(
            "PLAN_FIELD_SEMANTIC_INVALID",
            `${path}.serialNumber.field`,
            `编号规则引用的字段没有持久值：${serialFieldKey}`,
            { hint: "field 规则只能引用 textInput、numberInput 等能存值的主表字段。" },
          ));
        }
      }
    }
  }

  if (field.unique && nested) {
    issues.push(createIssue(
      "PLAN_FIELD_SEMANTIC_INVALID",
      `${path}.unique`,
      `子表字段 ${field.key} 不支持唯一约束。`,
      { hint: "unique 只能用于主表字段。" },
    ));
  }
  if (field.readonly && (field.required || field.requiredRule)) {
    warnings.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      `${path}.readonly`,
      `字段 ${field.key} 同时声明了只读与必填。`,
      { severity: "warning", hint: "只读且必填会让用户无法补全；建议去掉必填。" },
    ));
  }
  if (field.hidden && field.defaultValue === undefined && !field.formula) {
    warnings.push(createIssue(
      "PLAN_FIELD_SEMANTIC_CONFLICT",
      `${path}.hidden`,
      `隐藏字段 ${field.key} 没有默认值或公式。`,
      { severity: "warning", hint: "隐藏字段需要默认值或公式，否则提交后为空。" },
    ));
  }

  checkFieldRequiredRule({
    field,
    path,
    formKey: form.key,
    fieldsByKeyByForm,
    issues,
  });
  if (canonicalWidgetType) {
    checkFieldValidation({
      field,
      path,
      widgetType: canonicalWidgetType,
      issues,
      warnings,
    });
  }

  if (field.enumOptions) {
    field.enumOptions = normalizeEnumOptions(field);
  }
};

const checkView = (input: {
  view: AgentAppPlanView;
  path: string;
  formKey: string;
  fieldKeys: Set<string>;
  fieldsByKey: Map<string, AgentAppPlanField>;
  flowsByKey: Map<string, AgentFlowPlan>;
  issues: AgentAppPlanIssue[];
}) => {
  const { view, path, formKey, fieldKeys, fieldsByKey, flowsByKey, issues } = input;
  if (!AGENT_APP_PLAN_KEY_PATTERN.test(view.key)) {
    issues.push(createIssue("PLAN_KEY_INVALID", `${path}.key`, `viewKey 不合法：${view.key}`, {
      hint: "viewKey 只允许字母、数字、下划线和短横线，最长 64 个字符。",
    }));
  }
  const checkFieldKeyList = (
    keys: string[] | undefined,
    suffix: "columns" | "hiddenColumns" | "columnOrder",
  ) => {
    const seen = new Set<string>();
    for (const fieldKey of keys || []) {
      if (seen.has(fieldKey)) {
        issues.push(createIssue(
          "PLAN_VIEW_SEMANTIC_INVALID",
          `${path}.${suffix}`,
          `视图 ${suffix} 中字段重复：${fieldKey}`,
          { hint: `${suffix} 中每个 fieldKey 只能出现一次。`, details: { fieldKey } },
        ));
      }
      seen.add(fieldKey);
      if (!fieldKeys.has(fieldKey)) {
        issues.push(createIssue(
          "PLAN_REF_MISSING",
          `${path}.${suffix}`,
          `视图引用的字段不存在：${fieldKey}`,
          {
            hint: `${suffix} 必须使用同一表单内的 fieldKey。`,
            details: { fieldKey },
          },
        ));
        continue;
      }
      const viewField = fieldsByKey.get(fieldKey);
      if (viewField && !isAgentAppPlanDataWidgetType(viewField.widgetType)) {
        issues.push(createIssue(
          "PLAN_VIEW_SEMANTIC_INVALID",
          `${path}.${suffix}`,
          `视图不能引用没有持久值的字段：${fieldKey}`,
          { hint: "selectData 不落列；视图请引用被回填的目标字段。" },
        ));
      }
    }
  };
  checkFieldKeyList(view.columns, "columns");
  checkFieldKeyList(view.hiddenColumns, "hiddenColumns");
  checkFieldKeyList(view.columnOrder, "columnOrder");

  if (view.type !== "table") {
    for (const suffix of ["hiddenColumns", "columnOrder"] as const) {
      if (view[suffix]?.length) {
        issues.push(createIssue(
          "PLAN_VIEW_SEMANTIC_INVALID",
          `${path}.${suffix}`,
          `${suffix} 仅支持 table 视图。`,
          { hint: "其他类型视图用 columns 控制展示字段。" },
        ));
      }
    }
  }
  const hiddenAndShown = (view.columns || [])
    .filter(fieldKey => view.hiddenColumns?.includes(fieldKey));
  if (hiddenAndShown.length) {
    issues.push(createIssue(
      "PLAN_VIEW_SEMANTIC_INVALID",
      `${path}.hiddenColumns`,
      `字段同时出现在 columns 与 hiddenColumns：${hiddenAndShown.join(", ")}`,
      { hint: "columns 声明展示字段，hiddenColumns 声明隐藏字段，两者不能重叠。" },
    ));
  }
  if (view.filters) {
    if (view.type === "form") {
      issues.push(createIssue(
        "PLAN_VIEW_SEMANTIC_INVALID",
        `${path}.filters`,
        "表单视图不支持筛选条件。",
        { hint: "筛选条件用于 table/document/category/album 视图。" },
      ));
    }
    view.filters.conditions.forEach((condition, index) => {
      const conditionField = fieldsByKey.get(condition.fieldKey);
      if (conditionField?.quickCompute) {
        issues.push(createIssue(
          "PLAN_VIEW_SEMANTIC_INVALID",
          `${path}.filters.conditions[${index}].fieldKey`,
          `视图筛选不能引用快捷计算字段：${condition.fieldKey}`,
          { hint: "快捷计算只在前端实时展示，没有持久值；筛选请引用它汇总的明细字段。" },
        ));
        return;
      }
      checkConditionAgainstField({
        condition,
        conditionPath: `${path}.filters.conditions[${index}]`,
        formFields: fieldsByKey,
        issues,
        refHint: "视图筛选只能引用同一表单内的字段 key。",
      });
    });
  }
  checkViewActions({
    view,
    path,
    formKey,
    flowsByKey,
    issues,
  });
};

const checkViewActions = (input: {
  view: AgentAppPlanView;
  path: string;
  formKey: string;
  flowsByKey: Map<string, AgentFlowPlan>;
  issues: AgentAppPlanIssue[];
}) => {
  const { view, path, formKey, flowsByKey, issues } = input;
  if (!view.actions?.length) return;
  if (view.type !== "table") {
    issues.push(createIssue(
      "PLAN_VIEW_SEMANTIC_INVALID",
      `${path}.actions`,
      "动作按钮仅支持 table 视图。",
      { hint: "表格视图才能在工具栏或操作列上挂载流程触发按钮。" },
    ));
  }
  const seen = new Set<string>();
  view.actions.forEach((action, index) => {
    const actionPath = `${path}.actions[${index}]`;
    if (!AGENT_APP_PLAN_KEY_PATTERN.test(action.key)) {
      issues.push(createIssue(
        "PLAN_KEY_INVALID",
        `${actionPath}.key`,
        `动作 key 不合法：${action.key}`,
        { hint: "动作 key 只允许字母、数字、下划线和短横线，最长 64 个字符。" },
      ));
    }
    if (seen.has(action.key)) {
      issues.push(createIssue(
        "PLAN_KEY_DUPLICATE",
        `${actionPath}.key`,
        `同一视图内动作 key 重复：${action.key}`,
        { hint: "动作 key 在所属视图内必须唯一。" },
      ));
    }
    seen.add(action.key);
    const flow = flowsByKey.get(action.behavior.flowKey);
    if (!flow) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${actionPath}.behavior.flowKey`,
        `动作引用的流程不存在：${action.behavior.flowKey}`,
        {
          hint: "flowKey 必须指向同一 Plan 内已定义的流程。",
          details: { flowKey: action.behavior.flowKey },
        },
      ));
      return;
    }
    if (flow.formKey !== formKey) {
      issues.push(createIssue(
        "PLAN_REF_MISSING",
        `${actionPath}.behavior.flowKey`,
        `动作引用的流程不属于当前表单：${action.behavior.flowKey}`,
        {
          hint: "视图动作只能触发同一表单内的流程。",
          details: { flowKey: action.behavior.flowKey, formKey, flowFormKey: flow.formKey },
        },
      ));
      return;
    }
    if (flow.trigger.type !== "submit" && flow.trigger.type !== "manual") {
      issues.push(createIssue(
        "PLAN_VIEW_SEMANTIC_INVALID",
        `${actionPath}.behavior.flowKey`,
        `流程 ${flow.key} 的触发方式为 ${flow.trigger.type}，不能绑定视图动作。`,
        { hint: "只有 submit 或 manual 流程需要视图动作按钮触发。" },
      ));
      return;
    }
    if (flow.trigger.type === "manual" && action.target === "record") {
      issues.push(createIssue(
        "PLAN_VIEW_SEMANTIC_INVALID",
        `${actionPath}.target`,
        `manual 流程 ${flow.key} 不支持逐条记录触发。`,
        { hint: "manual 流程由视图操作触发，target 请使用 view_all 或 view_selected。" },
      ));
    }
  });
};

const AGENT_DASHBOARD_SUPPORTED_CHART_KIND_SET: ReadonlySet<string> = new Set(
  AGENT_DASHBOARD_SUPPORTED_CHART_KINDS,
);

const AGENT_DASHBOARD_LINKABLE_BLOCK_TYPES: ReadonlySet<AgentDashboardBlockType> = new Set([
  "metric",
  "trend",
  "chart",
  "table",
  "pivot",
]);

const AGENT_DASHBOARD_FORM_REQUIRED_TYPES: ReadonlySet<AgentDashboardBlockType> = new Set([
  "metric",
  "trend",
  "chart",
  "table",
  "pivot",
]);

const AGENT_DASHBOARD_TABLE_MAX_FIELDS = AGENT_APP_PLAN_DASHBOARD_TABLE_DEFAULT_FIELDS;

type DashboardPageCheckContext = {
  pagePath: string;
  pageIndex: number;
  blocks: AgentDashboardBlock[];
  blocksByKey: Map<string, AgentDashboardBlock>;
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  limits: AgentAppPlanLimits;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
};

const describeAggregateFieldRequirement = (
  aggregate: AgentDashboardMeasure["aggregate"],
): string => {
  switch (AGENT_DASHBOARD_AGGREGATE_FIELD_KIND[aggregate]) {
    case "numeric":
      return "该聚合只支持数值字段";
    case "numeric-or-date":
      return "该聚合只支持数值或日期字段";
    default:
      return "该聚合支持任意业务字段";
  }
};

const describeDashboardFieldType = (widgetType: string) => {
  const dataType = getAgentAppPlanFieldDataType(widgetType);
  return {
    ...(dataType?.type ? { dataType: dataType.type } : {}),
    ...(dataType?.subType ? { subType: dataType.subType } : {}),
  };
};

const resolveDashboardField = (input: {
  form: AgentAppPlanForm;
  fieldKey: string;
  path: string;
  context: DashboardPageCheckContext;
}): AgentAppPlanField | undefined => {
  const { form, fieldKey, path, context } = input;
  const field = context.fieldsByKeyByForm.get(form.key)?.get(fieldKey);
  if (!field) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_FIELD_NOT_FOUND",
      path,
      `字段不在表单内：${form.key}.${fieldKey}`,
      {
        hint: "fieldKey 必须属于该 block 的 formKey 指向的表单。",
        details: { formKey: form.key, fieldKey },
      },
    ));
    return undefined;
  }
  if (!isAgentAppPlanDataWidgetType(field.widgetType)) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_FIELD_NOT_FOUND",
      path,
      `字段没有持久值，不能用于看板：${form.key}.${fieldKey}`,
      {
        hint: "selectData 不落列；看板请引用被回填的目标字段。",
        details: { formKey: form.key, fieldKey, widgetType: field.widgetType },
      },
    ));
    return undefined;
  }
  if (field.quickCompute) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_FIELD_NOT_FOUND",
      path,
      `快捷计算字段不能用于看板：${form.key}.${fieldKey}`,
      {
        hint: "快捷计算只在前端实时展示，没有持久值；看板请引用它汇总的明细字段或改用公式字段。",
        details: { formKey: form.key, fieldKey, widgetType: field.widgetType },
      },
    ));
    return undefined;
  }
  return field;
};

const checkDashboardMeasure = (input: {
  measure: AgentDashboardMeasure;
  path: string;
  form: AgentAppPlanForm;
  context: DashboardPageCheckContext;
}) => {
  const { measure, path, form, context } = input;
  if (!measure.fieldKey) {
    if (measure.aggregate === "count") return;
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_FIELD_NOT_FOUND",
      `${path}.fieldKey`,
      `聚合 ${measure.aggregate} 需要指定 fieldKey`,
      {
        hint: "只有 count 可以省略 fieldKey（按记录数统计）。",
        details: { aggregate: measure.aggregate },
      },
    ));
    return;
  }
  const field = resolveDashboardField({
    form,
    fieldKey: measure.fieldKey,
    path: `${path}.fieldKey`,
    context,
  });
  if (!field) return;
  if (!isAgentDashboardAggregateAllowed(measure.aggregate, describeDashboardFieldType(field.widgetType))) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_AGG_FIELD_TYPE_MISMATCH",
      `${path}.aggregate`,
      `聚合 ${measure.aggregate} 不适用于字段 ${form.key}.${measure.fieldKey}`,
      {
        hint: `${describeAggregateFieldRequirement(measure.aggregate)}；当前字段类型为 ${field.widgetType}。`,
        details: {
          aggregate: measure.aggregate,
          fieldKey: measure.fieldKey,
          widgetType: field.widgetType,
        },
      },
    ));
  }
};


const isAgentAppPlanRelatedSourceField = (field: AgentAppPlanField) => (
  field.source?.type === "related-form" || field.source?.type === "other-data-source"
);

const checkDashboardDimension = (input: {
  dimension: AgentDashboardDimension;
  path: string;
  form: AgentAppPlanForm;
  context: DashboardPageCheckContext;
  warnRelatedDimension?: { blockKey: string };
}) => {
  const { dimension, path, form, context, warnRelatedDimension } = input;
  const field = resolveDashboardField({
    form,
    fieldKey: dimension.fieldKey,
    path: `${path}.fieldKey`,
    context,
  });
  if (field && warnRelatedDimension && isAgentAppPlanRelatedSourceField(field)) {
    context.warnings.push(createIssue(
      "PLAN_DASHBOARD_RELATED_DIMENSION_UNSUPPORTED",
      path,
      `透视表 ${warnRelatedDimension.blockKey} 的维度 ${form.key}.${dimension.fieldKey} 是关联字段，透视表当前按记录 ID 展示`,
      {
        severity: "warning",
        hint: "关联字段显示名目前只在图表与明细表解析；改用图表按该字段分组，或增加冗余名称字段。",
        details: { blockKey: warnRelatedDimension.blockKey, formKey: form.key, fieldKey: dimension.fieldKey },
      },
    ));
  }
  if (!field || !dimension.bucket) return;
  if (!isAgentDashboardDateField(describeDashboardFieldType(field.widgetType))) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_BUCKET_FIELD_TYPE_MISMATCH",
      `${path}.bucket`,
      `日期桶不适用于非日期字段：${form.key}.${dimension.fieldKey}`,
      {
        hint: "bucket 只能用于日期/时间字段。",
        details: { fieldKey: dimension.fieldKey, widgetType: field.widgetType },
      },
    ));
  }
};

const resolveDashboardBlockForm = (input: {
  block: AgentDashboardBlock;
  path: string;
  context: DashboardPageCheckContext;
}): AgentAppPlanForm | undefined => {
  const { block, path, context } = input;
  if (!block.formKey) {
    if (AGENT_DASHBOARD_FORM_REQUIRED_TYPES.has(block.type)) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_SOURCE_REQUIRED",
        `${path}.formKey`,
        `块 ${block.key} 缺少 formKey`,
        { hint: "指标卡、图表、明细表等必须有数据源表单。" },
      ));
    }
    return undefined;
  }
  const form = context.formsByKey.get(block.formKey);
  if (!form) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_SOURCE_REQUIRED",
      `${path}.formKey`,
      `块 ${block.key} 引用的表单不存在：${block.formKey}`,
      {
        hint: "formKey 必须是已定义的表单 key。",
        details: { blockKey: block.key, formKey: block.formKey },
      },
    ));
  }
  return form;
};

const checkDashboardViewBinding = (input: {
  form: AgentAppPlanForm;
  viewKey: string;
  path: string;
  context: DashboardPageCheckContext;
}) => {
  const { form, viewKey, path, context } = input;
  const declared = (form.views || []).some(view => view.key === viewKey);
  if (declared) return;
  context.issues.push(createIssue(
    "PLAN_DASHBOARD_VIEW_NOT_FOUND",
    `${path}.viewKey`,
    `视图不在表单内：${form.key}.${viewKey}`,
    {
      hint: "viewKey 必须是同一表单 views 中显式声明的视图；默认 form/table 视图没有过滤或列配置。",
      details: { formKey: form.key, viewKey },
    },
  ));
};


const checkDashboardTableSort = (input: {
  block: AgentDashboardTableBlock;
  form: AgentAppPlanForm;
  path: string;
  context: DashboardPageCheckContext;
}) => {
  const { block, form, path, context } = input;
  if (!block.sort?.length) return;
  const view = block.viewKey
    ? (form.views || []).find(item => item.key === block.viewKey)
    : undefined;
  const seen = new Set<string>();
  block.sort.forEach((sortField, index) => {
    const sortPath = `${path}.sort[${index}]`;
    if (seen.has(sortField.fieldKey)) {
      context.issues.push(createIssue(
        "PLAN_KEY_DUPLICATE",
        `${sortPath}.fieldKey`,
        `排序字段重复：${sortField.fieldKey}`,
        { details: { blockKey: block.key, fieldKey: sortField.fieldKey } },
      ));
      return;
    }
    seen.add(sortField.fieldKey);
    const field = resolveDashboardField({
      form,
      fieldKey: sortField.fieldKey,
      path: `${sortPath}.fieldKey`,
      context,
    });
    if (!field) return;
    if (!isAgentAppPlanSortableWidgetType(field.widgetType)) {
      context.issues.push(createIssue(
        "PLAN_SORT_FIELD_UNSUPPORTED",
        `${sortPath}.fieldKey`,
        `字段不能作为排序条件：${form.key}.${sortField.fieldKey}`,
        {
          hint: "数组/对象型字段、子表单与 autoCompute 不能排序；请改用文本、数字、日期、单选等标量业务字段。",
          details: { blockKey: block.key, fieldKey: sortField.fieldKey, widgetType: field.widgetType },
        },
      ));
      return;
    }
    if (block.fields?.length && !block.fields.includes(sortField.fieldKey)) {
      context.issues.push(createIssue(
        "PLAN_SORT_FIELD_UNSUPPORTED",
        `${sortPath}.fieldKey`,
        `排序字段不在明细表字段内：${block.key}.${sortField.fieldKey}`,
        {
          hint: "sort.fieldKey 必须出现在 fields 中；省略 fields 时排序字段需在视图可见列内。",
          details: { blockKey: block.key, fieldKey: sortField.fieldKey },
        },
      ));
      return;
    }
    if (view?.hiddenColumns?.includes(sortField.fieldKey)) {
      context.warnings.push(createIssue(
        "PLAN_SORT_FIELD_UNSUPPORTED",
        `${sortPath}.fieldKey`,
        `排序字段被视图隐藏：${form.key}.${sortField.fieldKey}`,
        {
          severity: "warning",
          hint: "排序仍会生效，但表头不可见；建议同时取消该字段的 hiddenColumns。",
          details: { blockKey: block.key, fieldKey: sortField.fieldKey, viewKey: block.viewKey },
        },
      ));
    }
  });
};

const checkDashboardBlock = (
  block: AgentDashboardBlock,
  path: string,
  context: DashboardPageCheckContext,
) => {
  const viewKey = "viewKey" in block ? block.viewKey : undefined;
  if (viewKey && block.formKey) {
    const form = context.formsByKey.get(block.formKey);
    if (form) checkDashboardViewBinding({ form, viewKey, path, context });
  }
  switch (block.type) {
    case "metric": {
      const form = resolveDashboardBlockForm({ block, path, context });
      if (!form) return;
      checkDashboardMeasure({
        measure: block.value,
        path: `${path}.value`,
        form,
        context,
      });
      return;
    }
    case "trend": {
      const form = resolveDashboardBlockForm({ block, path, context });
      if (!form) return;
      checkDashboardMeasure({
        measure: block.value,
        path: `${path}.value`,
        form,
        context,
      });
      return;
    }
    case "pivot": {
      const form = resolveDashboardBlockForm({ block, path, context });
      if (!form) return;
      if (!block.rows?.length && !block.columns?.length) {
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_DIMENSION_MISSING",
          `${path}.rows`,
          `透视表 ${block.key} 缺少维度`,
          {
            hint: "rows 与 columns 至少给出一个维度；指标不能单独成表。",
            details: { blockKey: block.key },
          },
        ));
      }
      block.rows?.forEach((dimension, index) => checkDashboardDimension({
        dimension,
        path: `${path}.rows[${index}]`,
        form,
        context,
        warnRelatedDimension: { blockKey: block.key },
      }));
      block.columns?.forEach((dimension, index) => checkDashboardDimension({
        dimension,
        path: `${path}.columns[${index}]`,
        form,
        context,
        warnRelatedDimension: { blockKey: block.key },
      }));
      block.indicators?.forEach((measure, index) => checkDashboardMeasure({
        measure,
        path: `${path}.indicators[${index}]`,
        form,
        context,
      }));
      return;
    }
    case "chart": {
      const chartKindSupported = AGENT_DASHBOARD_SUPPORTED_CHART_KIND_SET.has(block.chart);
      if (!chartKindSupported) {
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_CHART_KIND_UNSUPPORTED",
          `${path}.chart`,
          `图表类型暂未支持：${block.chart}`,
          {
            hint: `当前阶段支持 ${AGENT_DASHBOARD_SUPPORTED_CHART_KINDS.join("、")}；其余图型在后续版本开放。`,
            details: { blockKey: block.key, chart: block.chart },
          },
        ));
      }
      const capability = chartKindSupported
        ? getAgentDashboardChartCapability(block.chart)
        : undefined;
      const dimensionCount = block.dimensions?.length || 0;
      const measureCount = block.measures?.length || 0;
      if (capability && dimensionCount < capability.dimensions.min) {
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_DIMENSION_MISSING",
          `${path}.dimensions`,
          `图表 ${block.key} 缺少维度`,
          { hint: "图表至少需要一个 dimension。" },
        ));
      }
      if (capability && dimensionCount > capability.dimensions.max) {
        const gaugeDropsDimension = capability.dimensions.max === 0;
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
          `${path}.dimensions`,
          gaugeDropsDimension
            ? `仪表盘 ${block.key} 不支持维度，当前声明了 ${dimensionCount} 个`
            : `图表 ${block.key} 只支持一个维度，当前声明了 ${dimensionCount} 个`,
          {
            hint: gaugeDropsDimension
              ? "移除 dimensions；仪表盘只展示单个汇总值，需要分类对比时改用 column 或 funnel。"
              : "只保留一个 dimension；多维度交叉汇总暂不支持。",
            details: { blockKey: block.key, chart: block.chart, dimensionCount },
          },
        ));
      }
      if (capability && measureCount < capability.measures.min) {
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_MEASURE_MISSING",
          `${path}.measures`,
          `图表 ${block.key} 缺少度量`,
          { hint: "图表至少需要一个 measure。" },
        ));
      }
      if (capability && measureCount > capability.measures.max) {
        context.issues.push(createIssue(
          "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
          `${path}.measures`,
          `图表 ${block.key}（${block.chart}）只支持一个度量，当前声明了 ${measureCount} 个`,
          {
            hint: "只保留一个 measure；多度量请改用 column、bar 或 line。",
            details: { blockKey: block.key, chart: block.chart, measureCount },
          },
        ));
      }
      const form = resolveDashboardBlockForm({ block, path, context });
      if (!form) return;
      block.dimensions?.forEach((dimension, index) => checkDashboardDimension({
        dimension,
        path: `${path}.dimensions[${index}]`,
        form,
        context,
      }));
      block.measures?.forEach((measure, index) => checkDashboardMeasure({
        measure,
        path: `${path}.measures[${index}]`,
        form,
        context,
      }));
      if (block.seriesBy) {
        resolveDashboardField({
          form,
          fieldKey: block.seriesBy,
          path: `${path}.seriesBy`,
          context,
        });
      }
      if (capability) {
        if (block.stack) {
          if (!AGENT_DASHBOARD_STACK_WIDGET_TYPES[block.chart]) {
            context.issues.push(createIssue(
              "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
              `${path}.stack`,
              `图表 ${block.key}（${block.chart}）没有堆叠变体`,
              {
                hint: `stack 只在 ${Object.keys(AGENT_DASHBOARD_STACK_WIDGET_TYPES).join("/")} 上生效；改用这些图型或移除 stack。`,
                details: { blockKey: block.key, chart: block.chart },
              },
            ));
          } else if (!block.seriesBy) {
            context.issues.push(createIssue(
              "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
              `${path}.seriesBy`,
              `图表 ${block.key} 开启 stack 需要 seriesBy`,
              {
                hint: "堆叠按系列分组；补充 seriesBy，或移除 stack。",
                details: { blockKey: block.key, chart: block.chart },
              },
            ));
          }
        }
        if (block.limit !== undefined) {
          context.issues.push(createIssue(
            "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
            `${path}.limit`,
            `图表 ${block.key} 不支持 limit`,
            {
              hint: "图表没有 Top N 截断；需要 Top N 请改用 table.limit，或移除 limit。",
              details: { blockKey: block.key, limit: block.limit },
            },
          ));
        }
        if (block.sort && capability.sort) {
          const sortIndex = block.sort.index ?? 0;
          if (block.sort.by === "dimension" && sortIndex > 0) {
            context.issues.push(createIssue(
              "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
              `${path}.sort.index`,
              `图表 ${block.key} 只有一个维度，sort.index 只能为 0`,
              {
                hint: "按维度排序时省略 sort.index。",
                details: { blockKey: block.key, index: sortIndex },
              },
            ));
          }
          if (block.sort.by === "measure" && sortIndex >= measureCount) {
            context.issues.push(createIssue(
              "PLAN_DASHBOARD_FEATURE_UNSUPPORTED",
              `${path}.sort.index`,
              `图表 ${block.key} 的 sort.index=${sortIndex} 超出度量数量 ${measureCount}`,
              {
                hint: "sort.index 是 measures 的下标，从 0 开始。",
                details: { blockKey: block.key, index: sortIndex, measureCount },
              },
            ));
          }
        }
      }
      return;
    }
    case "table": {
      const form = resolveDashboardBlockForm({ block, path, context });
      if (!form) return;
      if ((block.fields?.length || 0) > AGENT_DASHBOARD_TABLE_MAX_FIELDS) {
        context.warnings.push(createIssue(
          "PLAN_DASHBOARD_TABLE_TOO_MANY_FIELDS",
          `${path}.fields`,
          `明细表字段超过 ${AGENT_DASHBOARD_TABLE_MAX_FIELDS} 个：${block.fields?.length}`,
          {
            severity: "warning",
            hint: "明细表默认展示前 8 个字段；建议减少 fields 或拆分视图。",
            details: { blockKey: block.key, fieldCount: block.fields?.length },
          },
        ));
      }
      block.fields?.forEach((fieldKey, index) => resolveDashboardField({
        form,
        fieldKey,
        path: `${path}.fields[${index}]`,
        context,
      }));
      checkDashboardTableSort({ block, form, path, context });
      return;
    }
    case "filter":
      checkDashboardFilter(block, path, context);
      return;
    case "text":
    case "section":
      return;
    case "group": {
      if (!block.blocks?.length) {
        context.issues.push(createIssue(
          "PLAN_WIDGET_REQUIREMENT_MISSING",
          `${path}.blocks`,
          `分组面板 ${block.key} 没有子块`,
          { hint: "group.blocks 至少需要一个数据块或文本块。" },
        ));
        return;
      }
      block.blocks.forEach((child, index) => checkDashboardBlock(
        child,
        `${path}.blocks[${index}]`,
        context,
      ));
      const toGroupPath = (layoutPath: string): string => {
        const match = /^\/pages\/\d+\/blocks\/(\d+)\/layout$/.exec(layoutPath);
        return match ? `${path}.blocks[${match[1]}].layout` : layoutPath;
      };
      context.issues.push(...resolveDashboardLayout(
        block.blocks,
        { gridColumns: context.limits.gridColumns },
        context.pageIndex,
      ).issues.map(issue => ({ ...issue, path: toGroupPath(issue.path) })));
      return;
    }
    default:
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_BLOCK_TYPE_UNKNOWN",
        `${path}.type`,
        `未知块类型：${(block as { type: string }).type}`,
        { hint: "删除该 block 或改用已支持的块类型。" },
      ));
  }
};

const checkDashboardFilter = (
  block: AgentDashboardFilterBlock,
  path: string,
  context: DashboardPageCheckContext,
) => {
  if (!block.targets?.length) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
      `${path}.targets`,
      `筛选块 ${block.key} 缺少联动目标`,
      { hint: "筛选器至少需要一个 targets[].blockKey。" },
    ));
    return;
  }
  block.targets.forEach((target, index) => {
    const targetPath = `${path}.targets[${index}]`;
    const targetBlock = context.blocksByKey.get(target.blockKey);
    if (!targetBlock) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
        `${targetPath}.blockKey`,
        `筛选块 ${block.key} 的联动目标不存在：${target.blockKey}`,
        {
          hint: "targets[].blockKey 必须是同页已定义的 block key。",
          details: { blockKey: block.key, targetBlockKey: target.blockKey },
        },
      ));
      return;
    }
    if (!AGENT_DASHBOARD_LINKABLE_BLOCK_TYPES.has(targetBlock.type)) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_FILTER_TARGET_UNSUPPORTED",
        `${targetPath}.blockKey`,
        `筛选块 ${block.key} 不能联动到 ${targetBlock.type} 块：${target.blockKey}`,
        {
          hint: "筛选器只能联动指标卡、图表、明细表等数据块。",
          details: {
            blockKey: block.key,
            targetBlockKey: target.blockKey,
            targetType: targetBlock.type,
          },
        },
      ));
      return;
    }
    const targetForm = targetBlock.formKey
      ? context.formsByKey.get(targetBlock.formKey)
      : undefined;
    if (!targetForm) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_SOURCE_REQUIRED",
        `${targetPath}.blockKey`,
        `联动目标 ${target.blockKey} 缺少有效表单`,
        {
          hint: "目标块必须指定已存在的 formKey。",
          details: { blockKey: block.key, targetBlockKey: target.blockKey },
        },
      ));
      return;
    }
    const fieldKey = target.fieldKey || block.fieldKey;
    const field = context.fieldsByKeyByForm.get(targetForm.key)?.get(fieldKey);
    if (!field) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_FILTER_FIELD_NOT_ON_TARGET",
        `${targetPath}.fieldKey`,
        `联动目标的表单 ${targetForm.key} 不存在字段 ${fieldKey}`,
        {
          hint: "跨表单目标必须显式提供 targets[].fieldKey。",
          details: {
            blockKey: block.key,
            targetBlockKey: target.blockKey,
            formKey: targetForm.key,
            fieldKey,
          },
        },
      ));
    }
  });
};

const collectBlockPaths = (
  blocks: readonly AgentDashboardBlock[],
  basePath: string,
): Array<{ block: AgentDashboardBlock; path: string }> => blocks.flatMap((block, index) => {
  const blockPath = `${basePath}.blocks[${index}]`;
  return [
    { block, path: blockPath },
    ...(block.type === "group" ? collectBlockPaths(block.blocks, blockPath) : []),
  ];
});

const checkBlockCollection = (input: {
  blocks: AgentDashboardBlock[];
  path: string;
  pageIndex: number;
  context: DashboardPageCheckContext;
}) => {
  const { blocks, path, pageIndex, context } = input;
  
  const entries = collectBlockPaths(blocks, path);
  if (entries.length > context.limits.maxDashboardBlocksPerPage) {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_BLOCK_LIMIT",
      `${path}.blocks`,
      `单页 block 数量超过上限：${entries.length} > ${context.limits.maxDashboardBlocksPerPage}`,
      {
        hint: "拆分到多个页面，或减少非核心 block。",
        details: { count: entries.length, max: context.limits.maxDashboardBlocksPerPage },
      },
    ));
  }

  const firstPathByKey = new Map<string, string>();
  for (const entry of entries) {
    const firstPath = firstPathByKey.get(entry.block.key);
    if (firstPath) {
      context.issues.push(createIssue(
        "PLAN_DASHBOARD_BLOCK_KEY_DUPLICATE",
        `${entry.path}.key`,
        `block key 重复：${entry.block.key}`,
        {
          hint: "同一页面内的 block key 必须唯一。",
          details: { blockKey: entry.block.key, firstPath },
        },
      ));
    } else {
      firstPathByKey.set(entry.block.key, entry.path);
    }
  }
  blocks.forEach((block, index) => {
    checkDashboardBlock(block, `${path}.blocks[${index}]`, context);
  });

  const toPagePath = (layoutPath: string): string => {
    const match = /^\/pages\/\d+\/blocks\/(\d+)\/layout$/.exec(layoutPath);
    return match ? `${path}.blocks[${match[1]}].layout` : layoutPath;
  };
  context.issues.push(...resolveDashboardLayout(
    blocks,
    { gridColumns: context.limits.gridColumns },
    pageIndex,
  ).issues.map(issue => ({ ...issue, path: toPagePath(issue.path) })));
};

const checkHomeBlocks = (
  page: AgentAppPlanPage,
  path: string,
  pageIndex: number,
  context: Omit<DashboardPageCheckContext, "pagePath" | "pageIndex" | "blocks" | "blocksByKey">,
) => {
  const blocks = page.blocks || [];
  blocks.forEach((block, index) => {
    const blockPath = `${path}.blocks[${index}]`;
    if (block.type === "quick-entry") {
      block.items.forEach((item, itemIndex) => {
        if (!item.formKey || context.formsByKey.has(item.formKey)) return;
        context.issues.push(createIssue(
          "PLAN_PAGE_QUICK_ENTRY_INVALID",
          `${blockPath}.items[${itemIndex}].formKey`,
          `快捷入口引用的表单不存在：${item.formKey}`,
          {
            hint: "items[].formKey 必须使用已定义的 formKey，或只保留 label。",
            details: { blockKey: block.key, formKey: item.formKey },
          },
        ));
      });
      return;
    }
    if (!AGENT_HOME_RENDER_BLOCK_TYPES.includes(block.type)) {
      context.issues.push(createIssue(
        "PLAN_PAGE_BLOCK_UNSUPPORTED",
        `${blockPath}.type`,
        `home 页面不支持 ${block.type} 块`,
        {
          hint: "home 只支持 metric、table、text、quick-entry；图表、筛选等请使用 dashboard 页面。",
          details: { blockKey: block.key, blockType: block.type, template: page.template },
        },
      ));
    }
  });

  const buildable = blocks.filter(block => (
    block.type === "quick-entry" || AGENT_HOME_RENDER_BLOCK_TYPES.includes(block.type)
  ));
  
  const { blocks: degraded } = degradeAgentDashboardBlocks(buildable);

  const blockContext: DashboardPageCheckContext = {
    ...context,
    pagePath: path,
    pageIndex,
    blocks: degraded,
    blocksByKey: new Map(degraded.map(block => [block.key, block])),
  };
  checkBlockCollection({ blocks: degraded, path, pageIndex, context: blockContext });
};

const checkDashboardPage = (
  page: AgentAppPlanPage,
  path: string,
  pageIndex: number,
  context: Omit<DashboardPageCheckContext, "pagePath" | "pageIndex" | "blocks" | "blocksByKey">,
) => {
  if (!page.blocks?.length) return;
  if (page.template === "home") {
    checkHomeBlocks(page, path, pageIndex, context);
    return;
  }
  if (page.typography !== "board") {
    context.issues.push(createIssue(
      "PLAN_DASHBOARD_TYPOGRAPHY_MISMATCH",
      `${path}.typography`,
      "dashboard 模板必须使用 board typography。",
      { hint: "看板页面是 board 画布，不能使用 page typography。" },
    ));
  }

  const blocks = page.blocks || [];
  blocks.forEach((block, index) => {
    if (block.type !== "quick-entry") return;
    context.issues.push(createIssue(
      "PLAN_PAGE_BLOCK_UNSUPPORTED",
      `${path}.blocks[${index}].type`,
      "dashboard 页面不支持 quick-entry 块",
      {
        hint: "快捷入口只用于 home 页面；看板请使用 metric、chart、table、filter 或 text。",
        details: { blockKey: block.key, blockType: block.type },
      },
    ));
  });
  const checkedBlocks = blocks.filter(block => block.type !== "quick-entry");
  const allBlocks = flattenAgentDashboardBlocks(checkedBlocks);
  const dashboardContext: DashboardPageCheckContext = {
    ...context,
    pagePath: path,
    pageIndex,
    blocks: checkedBlocks,
    blocksByKey: new Map(allBlocks.map(block => [block.key, block])),
  };

  checkBlockCollection({ blocks: checkedBlocks, path, pageIndex, context: dashboardContext });

  const dataBlocks = allBlocks.filter(block => (
    block.type !== "filter" && block.type !== "text" && block.type !== "section" && block.type !== "group"
  ));
  if (dataBlocks.length && !allBlocks.some(block => block.type === "filter")) {
    context.warnings.push(createIssue(
      "PLAN_DASHBOARD_NO_FILTER",
      `${path}.blocks`,
      "看板没有筛选块",
      {
        severity: "warning",
        hint: "增加 type: filter 的块并指向数据块，便于按维度查看数据。",
      },
    ));
  }
  if (!allBlocks.some(block => block.type === "metric")) {
    context.warnings.push(createIssue(
      "PLAN_DASHBOARD_NO_PRIMARY_METRIC",
      `${path}.blocks`,
      "看板没有指标卡",
      {
        severity: "warning",
        hint: "至少放一个 metric 块展示核心指标。",
      },
    ));
  }
};

const checkPage = (input: {
  page: AgentAppPlanPage;
  path: string;
  pageIndex: number;
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  limits: AgentAppPlanLimits;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
}) => {
  const { page, path, pageIndex, formsByKey, fieldsByKeyByForm, limits, issues, warnings } = input;
  if (!AGENT_APP_PLAN_KEY_PATTERN.test(page.key)) {
    issues.push(createIssue("PLAN_KEY_INVALID", `${path}.key`, `pageKey 不合法：${page.key}`, {
      hint: "pageKey 只允许字母、数字、下划线和短横线，最长 64 个字符。",
    }));
  }
  if (page.template === "home" && page.typography !== "board") {
    issues.push(createIssue(
      "PLAN_PAGE_TYPOGRAPHY_MISMATCH",
      `${path}.typography`,
      "home 模板必须使用 board typography。",
      { hint: "home 模板对应看板首页。" },
    ));
  }

  if (page.theme && page.template !== "dashboard") {
    issues.push(createIssue(
      "PLAN_DASHBOARD_THEME_UNSUPPORTED",
      `${path}.theme`,
      "theme 只用于 dashboard 页面。",
      { hint: "把 template 改为 dashboard，或移除 theme。" },
    ));
  }

  if (!page.blocks?.length) {
    warnings.push(createIssue(
      "PLAN_PAGE_BLOCKS_EMPTY",
      `${path}.blocks`,
      "页面没有配置任何板块。",
      {
        severity: "warning",
        hint: "只做录入和浏览时不要建页面：表单节点本身就是入口。页面只承载指标、图表、明细表或说明等聚合内容。",
      },
    ));
  }

  checkDashboardPage(page, path, pageIndex, {
    formsByKey,
    fieldsByKeyByForm,
    limits,
    issues,
    warnings,
  });
};

type FlowCheckContext = {
  flow: AgentFlowPlan;
  flowPath: string;
  form: AgentAppPlanForm;
  fieldsByKey: Map<string, AgentAppPlanField>;
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  subformFieldKeys: Set<string>;
  org?: AgentAppPlanOrgContext;
  orgRoleIds: Set<string>;
  orgDepartmentIds: Set<string>;
  orgUserIds: Set<string>;
  nodeKeys: Map<string, string>;
  branchKeys: Map<string, string>;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
};

const pushFlowIssue = (
  context: FlowCheckContext,
  code: AgentAppPlanIssueCode,
  path: string,
  message: string,
  hint: string,
  details?: Record<string, unknown>,
) => {
  context.issues.push(createIssue(code, path, message, {
    hint,
    ...(details ? { details } : {}),
  }));
};

const pushFlowWarning = (
  context: FlowCheckContext,
  code: AgentAppPlanIssueCode,
  path: string,
  message: string,
  hint: string,
  details?: Record<string, unknown>,
) => {
  context.warnings.push(createIssue(code, path, message, {
    severity: "warning",
    hint,
    ...(details ? { details } : {}),
  }));
};

const collectOrgUserIdsByDepartment = (
  org: AgentAppPlanOrgContext | undefined,
): Map<string, string[]> => {
  const result = new Map<string, string[]>();
  for (const user of org?.users || []) {
    for (const departmentId of user.departments || []) {
      const items = result.get(departmentId);
      if (items) {
        items.push(user.id);
      } else {
        result.set(departmentId, [user.id]);
      }
    }
  }
  return result;
};

const checkFlowOwner = (
  context: FlowCheckContext,
  owner: AgentFlowOwner,
  path: string,
  userIdsByDepartment: Map<string, string[]>,
) => {
  const org = context.org;
  if (owner.type === "submitter" || owner.type === "department-manager") {
    return;
  }
  if (owner.type === "form-member" || owner.type === "form-department") {
    const field = context.fieldsByKey.get(owner.fieldKey);
    if (!field) {
      pushFlowIssue(
        context,
        "PLAN_REF_MISSING",
        `${path}.fieldKey`,
        `人员字段不存在：${owner.fieldKey}`,
        "表单成员/部门审批人必须引用当前表单内的字段 key。",
        { fieldKey: owner.fieldKey },
      );
      return;
    }
    const expectedWidget = owner.type === "form-member"
      ? "widget.form.memberSelect"
      : "widget.form.departmentSelect";
    if (field.widgetType !== expectedWidget) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
        `${path}.fieldKey`,
        `字段 ${owner.fieldKey} 不是 ${expectedWidget}，不能作为流程人员来源。`,
        owner.type === "form-member"
          ? "表单成员审批人只能引用 memberSelect 字段。"
          : "表单部门审批人只能引用 departmentSelect 字段。",
        { fieldKey: owner.fieldKey, widgetType: field.widgetType },
      );
    }
    return;
  }
  if (!org) {
    return;
  }
  const checkIds = (
    ids: string[],
    known: Set<string>,
    code: AgentAppPlanIssueCode,
    label: string,
  ) => {
    ids.forEach((id, index) => {
      if (!known.has(id)) {
        pushFlowIssue(
          context,
          code,
          `${path}.${owner.type === "member" ? "userIds" : owner.type === "role" ? "roleIds" : "departmentIds"}[${index}]`,
          `${label}不存在：${id}`,
          "固定成员先用 search_org_members 检索；角色/部门取自 get_capabilities 返回的组织摘要；Builder 不会自动创建组织成员。",
          { id },
        );
      }
    });
  };
  if (owner.type === "member") {
    checkIds(owner.userIds, context.orgUserIds, "ORG_USER_NOT_FOUND", "成员");
    return;
  }
  if (owner.type === "role") {
    checkIds(owner.roleIds, context.orgRoleIds, "ORG_ROLE_NOT_FOUND", "角色");
    return;
  }
  checkIds(owner.departmentIds, context.orgDepartmentIds, "ORG_DEPARTMENT_NOT_FOUND", "部门");
  const departmentNameById = new Map(
    (org.departments || []).map(department => [department.id, department.name]),
  );
  owner.departmentIds.forEach((departmentId, index) => {
    if (!userIdsByDepartment.get(departmentId)?.length) {
      const departmentName = departmentNameById.get(departmentId);
      const label = departmentName ? `${departmentId}（${departmentName}）` : departmentId;
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
        `${path}.departmentIds[${index}]`,
        `部门没有可用成员：${label}`,
        "该部门下没有成员，无法作为审批人；请改用部门负责人、角色或固定成员（固定成员 id 用 search_org_members 检索）。orgSummary.departments 的 memberCount 表示部门人数，可选择 memberCount>0 的部门。",
        { departmentId, ...(departmentName ? { departmentName } : {}), memberCount: 0 },
      );
    }
  });
};

const checkFlowCondition = (
  context: FlowCheckContext,
  condition: AgentFlowCondition,
  path: string,
  upstreamNodeKeys: ReadonlySet<string>,
) => {
  if (condition.type === "NODE") {
    if (condition.func !== RuleFunc.EQUAL && condition.func !== RuleFunc.NOT_EQUAL) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${path}.func`,
        `节点状态条件只支持等于/不等于：${condition.func}`,
        "引用其他节点结果时使用 = 或 !=。",
        { func: condition.func },
      );
    }
    if (!upstreamNodeKeys.has(condition.nodeKey)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${path}.nodeKey`,
        `节点条件引用了非上游节点：${condition.nodeKey}`,
        "条件只能引用同一触发路径中更早执行的节点。",
        { nodeKey: condition.nodeKey },
      );
    }
    return;
  }

  const field = context.fieldsByKey.get(condition.fieldKey);
  if (!field) {
    pushFlowIssue(
      context,
      "PLAN_REF_MISSING",
      `${path}.fieldKey`,
      `条件字段不存在：${condition.fieldKey}`,
      "条件只能引用当前表单内的字段 key（含子表单字段）。",
      { fieldKey: condition.fieldKey },
    );
    return;
  }
  if (!isAgentAppPlanDataWidgetType(field.widgetType)) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_CONDITION_INVALID",
      `${path}.fieldKey`,
      `字段 ${field.name}（${field.widgetType}）没有持久值，不能作为流程条件字段。`,
      "selectData 只在工作台内回填其他字段；条件请引用被回填的目标字段。",
      { fieldKey: condition.fieldKey, widgetType: field.widgetType },
    );
    return;
  }
  const kind = getAgentAppPlanFieldConditionKind(field.widgetType);
  if (!AGENT_APP_PLAN_CONDITION_FUNCS[kind].includes(condition.func)) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_CONDITION_INVALID",
      `${path}.func`,
      `字段 ${field.name}（${field.widgetType}）不支持操作符：${condition.func}`,
      "按字段类型选择受支持的 func；枚举/数值/日期/成员字段支持的操作符不同。",
      { fieldKey: condition.fieldKey, widgetType: field.widgetType, func: condition.func },
    );
  }

  if (condition.type === "CUSTOM") {
    if (
      AGENT_APP_PLAN_ARRAY_CONDITION_FUNCS.has(condition.func)
      && !Array.isArray(condition.value)
    ) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${path}.value`,
        `操作符 ${condition.func} 需要数组值。`,
        "等于任意/不等于任意/包含任意/同时包含需要使用数组。",
        { func: condition.func },
      );
    }
    if (
      AGENT_APP_PLAN_RANGE_CONDITION_FUNCS.has(condition.func)
      && (!Array.isArray(condition.value) || condition.value.length !== 2)
    ) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${path}.value`,
        `操作符 ${condition.func} 需要两个元素的区间值。`,
        "时间/数值区间使用 [起始, 结束]。",
        { func: condition.func },
      );
    }
    return;
  }

  const valueField = context.fieldsByKey.get(condition.valueFieldKey);
  if (!valueField) {
    pushFlowIssue(
      context,
      "PLAN_REF_MISSING",
      `${path}.valueFieldKey`,
      `比对字段不存在：${condition.valueFieldKey}`,
      "FORM 条件只能比较当前表单内的两个字段。",
      { fieldKey: condition.valueFieldKey },
    );
    return;
  }
  if (!isAgentAppPlanDataWidgetType(valueField.widgetType)) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_CONDITION_INVALID",
      `${path}.valueFieldKey`,
      `比对字段 ${valueField.name}（${valueField.widgetType}）没有持久值。`,
      "字段对字段比较只能引用有持久值的数据字段。",
      { fieldKey: condition.valueFieldKey, widgetType: valueField.widgetType },
    );
    return;
  }
  const valueKind = getAgentAppPlanFieldConditionKind(valueField.widgetType);
  if (
    AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET[kind]
    !== AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET[valueKind]
  ) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_CONDITION_INVALID",
      `${path}.valueFieldKey`,
      `字段类型不可比较：${field.widgetType} 与 ${valueField.widgetType}`,
      "字段对字段比较要求两侧数据类型一致。",
      { fieldKey: condition.fieldKey, valueFieldKey: condition.valueFieldKey },
    );
  }
};

const registerFlowKey = (
  context: FlowCheckContext,
  registry: Map<string, string>,
  key: string,
  path: string,
  label: string,
) => {
  const firstPath = registry.get(key);
  if (firstPath) {
    pushFlowIssue(
      context,
      "PLAN_KEY_DUPLICATE",
      path,
      `${label}重复：${key}`,
      "同一流程内的 nodeKey/branchKey 必须唯一（含递归分支）。",
      { firstPath },
    );
    return;
  }
  registry.set(key, path);
};

const checkBranchEnumCoverage = (
  context: FlowCheckContext,
  branches: AgentFlowBranch[],
  path: string,
) => {
  const coveredByField = new Map<string, Set<string>>();
  branches.forEach(branch => {
    (branch.conditions || []).forEach(group => {
      if (group.length !== 1) return;
      const condition = group[0];
      if (condition.type !== "CUSTOM" || (condition.func !== RuleFunc.EQUAL && condition.func !== RuleFunc.IN)) return;
      const field = context.fieldsByKey.get(condition.fieldKey);
      if (!field?.enumOptions?.length) return;
      const values = Array.isArray(condition.value) ? condition.value : [condition.value];
      const covered = coveredByField.get(field.key) || new Set<string>();
      values.forEach(value => {
        if (value === null || value === undefined) return;
        covered.add(String(value));
      });
      coveredByField.set(field.key, covered);
    });
  });
  coveredByField.forEach((covered, fieldKey) => {
    const field = context.fieldsByKey.get(fieldKey);
    if (!field) return;
    const options = (field.enumOptions || []).map(option => (
      typeof option === "string"
        ? { label: option, value: option }
        : { label: option.label, value: option.value }
    ));
    const uncovered = options.filter(option => !covered.has(option.value));
    if (!uncovered.length) return;
    pushFlowWarning(
      context,
      "PLAN_FLOW_BRANCH_INVALID",
      path,
      `条件分支未覆盖枚举字段「${field.name || fieldKey}」的选项：${uncovered.map(option => option.label).join("、")}。`,
      "未覆盖值会走兜底分支，不会执行这些分支里的写回；请为它们补充显式分支或确认兜底行为。",
      { fieldKey, uncovered: uncovered.map(option => option.value) },
    );
  });
};

const checkFlowBranches = (
  context: FlowCheckContext,
  branches: AgentFlowBranch[],
  path: string,
  upstreamNodeKeys: ReadonlySet<string>,
) => {
  let nodeCount = 0;
  let branchCount = 0;
  let fallbackCount = 0;
  branches.forEach((branch, index) => {
    const branchPath = `${path}.branches[${index}]`;
    branchCount += 1;
    registerFlowKey(context, context.branchKeys, branch.branchKey, `${branchPath}.branchKey`, "分支 key");
    const groups = branch.conditions || [];
    if (!groups.length) {
      fallbackCount += 1;
    }
    groups.forEach((group, groupIndex) => {
      group.forEach((condition, conditionIndex) => {
        checkFlowCondition(
          context,
          condition,
          `${branchPath}.conditions[${groupIndex}][${conditionIndex}]`,
          upstreamNodeKeys,
        );
      });
    });
    const branchUpstream = new Set(upstreamNodeKeys);
    nodeCount += checkFlowNodes(context, branch.nodes, `${branchPath}.nodes`, branchUpstream);
  });
  if (fallbackCount > 1) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_BRANCH_INVALID",
      path,
      "条件分支只能有一个无条件兜底分支。",
      "保留一个不带 conditions 的分支作为兜底；其余分支必须声明条件。",
      { fallbackCount },
    );
  }
  checkBranchEnumCoverage(context, branches, path);
  return { nodeCount, branchCount };
};

const FLOW_EXPRESSION_TOKEN_PATTERN = /\{(target|current|before)\.([A-Za-z0-9_-]{1,64})\}/g;

const checkFlowTargetFilter = (
  context: FlowCheckContext,
  node: AgentFlowNode,
  targetForm: AgentAppPlanForm,
  path: string,
) => {
  const targetFields = context.fieldsByKeyByForm.get(targetForm.key) || new Map();
  (node.targetFilter || []).forEach((condition, index) => {
    const conditionPath = `${path}.targetFilter[${index}]`;
    const field = targetFields.get(condition.fieldKey);
    if (!field || condition.fieldKey.includes(".")) {
      pushFlowIssue(
        context,
        "PLAN_REF_MISSING",
        `${conditionPath}.fieldKey`,
        `目标定位字段不存在：${node.targetFormKey}.${condition.fieldKey}`,
        "targetFilter.fieldKey 必须是目标表单的主表字段 key。",
        { formKey: node.targetFormKey, fieldKey: condition.fieldKey },
      );
      return;
    }
    if (!isAgentAppPlanDataWidgetType(field.widgetType)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${conditionPath}.fieldKey`,
        `目标字段 ${field.name}（${field.widgetType}）没有持久值，不能用于定位。`,
        "targetFilter 只能引用目标表单的数据字段。",
        { fieldKey: condition.fieldKey, widgetType: field.widgetType },
      );
      return;
    }
    const kind = getAgentAppPlanFieldConditionKind(field.widgetType);
    if (!AGENT_APP_PLAN_CONDITION_FUNCS[kind].includes(condition.func)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${conditionPath}.func`,
        `目标字段 ${field.name}（${field.widgetType}）不支持操作符：${condition.func}`,
        "按目标字段类型选择受支持的 func。",
        { fieldKey: condition.fieldKey, widgetType: field.widgetType, func: condition.func },
      );
    }
    if ("valueFieldKey" in condition) {
      const valueField = context.fieldsByKey.get(condition.valueFieldKey);
      if (condition.valueFieldKey.includes(".") || !valueField) {
        pushFlowIssue(
          context,
          "PLAN_REF_MISSING",
          `${conditionPath}.valueFieldKey`,
          `定位来源字段不存在：${condition.valueFieldKey}`,
          "valueFieldKey 必须是流程所属表单的主表字段 key。",
          { fieldKey: condition.valueFieldKey },
        );
      } else if (!isAgentAppPlanDataWidgetType(valueField.widgetType)) {
        pushFlowIssue(
          context,
          "PLAN_FLOW_CONDITION_INVALID",
          `${conditionPath}.valueFieldKey`,
          `定位来源字段 ${valueField.name}（${valueField.widgetType}）没有持久值。`,
          "targetFilter 的 valueFieldKey 只能引用流程所属表单的数据字段。",
          { fieldKey: condition.valueFieldKey, widgetType: valueField.widgetType },
        );
      }
      return;
    }
    if (
      AGENT_APP_PLAN_ARRAY_CONDITION_FUNCS.has(condition.func)
      && !Array.isArray(condition.value)
    ) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_CONDITION_INVALID",
        `${conditionPath}.value`,
        `操作符 ${condition.func} 需要数组值。`,
        "IN/NOT_IN/CONTAIN_ANY/CONTAIN_ALL 的固定值必须是数组。",
        { func: condition.func },
      );
    }
  });
};

const checkFlowMappingExpression = (
  context: FlowCheckContext,
  node: AgentFlowNode,
  targetForm: AgentAppPlanForm,
  expression: string,
  path: string,
) => {
  const matches = Array.from(expression.matchAll(FLOW_EXPRESSION_TOKEN_PATTERN));
  if (!matches.length) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_UNSUPPORTED",
      path,
      "字段映射的 expression 没有引用任何字段。",
      "expression 必须使用 {current.<fieldKey>}、{target.<fieldKey>} 或 {before.<fieldKey>}；固定值请改用 value。",
    );
    return;
  }
  const targetFields = context.fieldsByKeyByForm.get(targetForm.key) || new Map();
  for (const match of matches) {
    const scope = match[1];
    const fieldKey = match[2];
    const fields = scope === "target" ? targetFields : context.fieldsByKey;
    const referencedField = fields.get(fieldKey);
    if (fieldKey.includes(".") || !referencedField) {
      pushFlowIssue(
        context,
        "PLAN_REF_MISSING",
        path,
        `表达式引用的${scope === "target" ? "目标" : scope === "before" ? "修改前" : "当前"}字段不存在：${fieldKey}`,
        `{target.*} 引用目标表单主表字段，{current.*} 引用流程所属表单主表字段，{before.*} 引用触发前的流程所属表单主表字段。`,
        { scope, fieldKey },
      );
      continue;
    }
    if (!isAgentAppPlanDataWidgetType(referencedField.widgetType)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        path,
        `表达式引用的字段没有持久值：${fieldKey}`,
        "流程映射只能引用数据字段；selectData 请引用被回填的目标字段。",
        { scope, fieldKey, widgetType: referencedField.widgetType },
      );
      continue;
    }
    if (scope === "target" && node.type === "add-data") {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        path,
        "add-data 没有目标记录，不能引用 {target.*}。",
        "新建记录只能引用 {current.*}；需要读取已有记录时用 targetScope=history 的 edit-data。",
      );
    }
    if (scope === "before" && context.subformFieldKeys.has(fieldKey)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        path,
        `{before.*} 只支持主表字段：${fieldKey}`,
        "修改前值不包含子表行；子表字段请用 sourceFieldKey 逐行取值。",
        { scope, fieldKey },
      );
    }
  }
  if (/[{}]/.test(expression.replace(FLOW_EXPRESSION_TOKEN_PATTERN, ""))) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_UNSUPPORTED",
      path,
      "表达式包含无法识别的占位符。",
      "只支持 {current.<fieldKey>}、{target.<fieldKey>} 与 {before.<fieldKey>} 三种写法，其余字符按公式运算符处理。",
    );
  }
};

const checkFlowNodePayload = (
  context: FlowCheckContext,
  node: AgentFlowNode,
  path: string,
) => {
  const requireOwner = (
    owner: AgentFlowOwner | undefined,
    field: "approver" | "notifier" | "transactor",
    label: string,
    userIdsByDepartment: Map<string, string[]>,
  ) => {
    if (!owner) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
        `${path}.${field}`,
        `${label}节点缺少 ${field}。`,
        "审批/办理/抄送节点必须声明人员来源。",
      );
      return;
    }
    checkFlowOwner(context, owner, `${path}.${field}`, userIdsByDepartment);
  };

  const userIdsByDepartment = collectOrgUserIdsByDepartment(context.org);
  if (node.type === "approval") {
    requireOwner(node.approver, "approver", "审批", userIdsByDepartment);
  } else if (node.type === "notify") {
    requireOwner(node.notifier, "notifier", "抄送", userIdsByDepartment);
  } else if (node.type === "transact") {
    requireOwner(node.transactor, "transactor", "办理", userIdsByDepartment);
  } else if (node.approver || node.notifier || node.transactor) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_UNSUPPORTED",
      path,
      `节点 ${node.type} 不接受 approver/notifier/transactor 配置。`,
      "人员配置只用于 approval/notify/transact 节点。",
    );
  }

  const writesData = node.type === "add-data" || node.type === "edit-data";
  if (
    !writesData
    && (
      node.targetFormKey
      || node.fieldMappings
      || node.targetScope
      || node.targetFilter
      || node.onMissing
      || node.expect
      || node.applyOnce !== undefined
      || node.triggerTargetProcess !== undefined
      || node.allowLinkageFill !== undefined
    )
  ) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_UNSUPPORTED",
      path,
      `节点 ${node.type} 不接受数据写入配置。`,
      "targetFormKey/fieldMappings/targetScope/targetFilter/onMissing/expect/applyOnce/triggerTargetProcess/allowLinkageFill 只用于 add-data 和 edit-data。",
    );
  }
  if (!writesData) {
    return;
  }
  if (!node.targetFormKey) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
      `${path}.targetFormKey`,
      `${node.type} 缺少 targetFormKey。`,
      "数据写入节点必须指定本应用内的目标表单；即使修改当前记录也要显式写 targetFormKey。",
    );
    return;
  }
  const targetForm = context.formsByKey.get(node.targetFormKey);
  if (!targetForm) {
    pushFlowIssue(
      context,
      "PLAN_REF_MISSING",
      `${path}.targetFormKey`,
      `目标表单不存在：${node.targetFormKey}`,
      "targetFormKey 必须指向同一 Plan 内已定义的 formKey。",
      { formKey: node.targetFormKey },
    );
    return;
  }
  const hasTargetScopeOptions = node.targetFilter !== undefined
    || node.onMissing !== undefined
    || node.expect !== undefined
    || node.applyOnce !== undefined;
  if (node.type === "add-data") {
    if (node.targetScope || hasTargetScopeOptions) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        path,
        "add-data 不接受 targetScope/targetFilter/onMissing/expect/applyOnce。",
        "add-data 只按字段映射新建记录；按条件定位已有记录请改用 edit-data。",
      );
    }
  } else {
    const isCrossTable = targetForm.key !== context.form.key;
    if (isCrossTable && !node.targetScope) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
        `${path}.targetScope`,
        "跨表 edit-data 必须显式声明 targetScope=history。",
        "targetFormKey 与流程所属表单不同时，缺省 current 只会在当前记录里找目标行，运行时写入为空且不报错；请改为 targetScope=history 并提供 targetFilter。",
        { targetFormKey: targetForm.key },
      );
    }
    if (isCrossTable && node.targetScope === "current") {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        `${path}.targetScope`,
        "跨表 edit-data 不支持 targetScope=current。",
        "目标表单与流程所属表单不同时，请改为 targetScope=history 并提供 targetFilter。",
        { targetFormKey: targetForm.key },
      );
    }
    const targetScope = node.targetScope || (isCrossTable ? "history" : "current");
    if (targetScope === "current" && hasTargetScopeOptions) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        `${path}.targetScope`,
        "targetFilter/onMissing/expect/applyOnce 只用于 targetScope=history 的 edit-data。",
        "修改当前记录不需要定位条件；需要按条件定位其他记录时设置 targetScope=history。",
      );
    }
    if (targetScope === "history" && !node.targetFilter?.length) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
        `${path}.targetFilter`,
        "history 作用域的 edit-data 缺少 targetFilter。",
        "targetScope=history 必须声明至少一条目标记录定位条件。",
      );
    }
  }
  if (node.targetFilter?.length) {
    checkFlowTargetFilter(context, node, targetForm, path);
  }
  if (!node.fieldMappings?.length) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
      `${path}.fieldMappings`,
      `${node.type} 缺少 fieldMappings。`,
      "数据写入节点至少需要一个目标字段映射。",
    );
    return;
  }
  const targetFields = context.fieldsByKeyByForm.get(targetForm.key) || new Map();
  const targetKeys = new Set<string>();
  node.fieldMappings.forEach((mapping, index) => {
    const mappingPath = `${path}.fieldMappings[${index}]`;
    if (targetKeys.has(mapping.targetFieldKey)) {
      pushFlowIssue(
        context,
        "PLAN_KEY_DUPLICATE",
        `${mappingPath}.targetFieldKey`,
        `目标字段重复：${mapping.targetFieldKey}`,
        "同一数据写入节点内每个目标字段只能映射一次。",
        { firstPath: `${path}.fieldMappings` },
      );
    }
    targetKeys.add(mapping.targetFieldKey);
    const targetField = targetFields.get(mapping.targetFieldKey);
    if (!targetField) {
      pushFlowIssue(
        context,
        "PLAN_REF_MISSING",
        `${mappingPath}.targetFieldKey`,
        `目标字段不存在：${node.targetFormKey}.${mapping.targetFieldKey}`,
        "目标字段必须存在于目标表单内。",
        { formKey: node.targetFormKey, fieldKey: mapping.targetFieldKey },
      );
    } else if (!isAgentAppPlanDataWidgetType(targetField.widgetType)) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        `${mappingPath}.targetFieldKey`,
        `目标字段没有可写列：${node.targetFormKey}.${mapping.targetFieldKey}`,
        "写回目标必须是数据字段；selectData 只在工作台内回填其他字段。",
        { formKey: node.targetFormKey, fieldKey: mapping.targetFieldKey },
      );
    }
    if ("sourceFieldKey" in mapping) {
      const sourceField = context.fieldsByKey.get(mapping.sourceFieldKey);
      if (!sourceField) {
        pushFlowIssue(
          context,
          "PLAN_REF_MISSING",
          `${mappingPath}.sourceFieldKey`,
          `来源字段不存在：${mapping.sourceFieldKey}`,
          "来源字段必须存在于流程所属表单内。",
          { fieldKey: mapping.sourceFieldKey },
        );
      } else if (!isAgentAppPlanDataWidgetType(sourceField.widgetType)) {
        pushFlowIssue(
          context,
          "PLAN_FLOW_NODE_UNSUPPORTED",
          `${mappingPath}.sourceFieldKey`,
          `来源字段没有持久值：${mapping.sourceFieldKey}`,
          "写回来源必须是数据字段；selectData 请引用被回填的目标字段。",
          { fieldKey: mapping.sourceFieldKey },
        );
      }
    } else if ("expression" in mapping) {
      checkFlowMappingExpression(
        context,
        node,
        targetForm,
        mapping.expression,
        `${mappingPath}.expression`,
      );
    }
  });
  const usesSubformSource = (node.fieldMappings || []).some(
    mapping => "sourceFieldKey" in mapping && context.subformFieldKeys.has(mapping.sourceFieldKey),
  );
  if (node.type === "edit-data" && node.onMissing === "create" && usesSubformSource) {
    pushFlowIssue(
      context,
      "PLAN_FLOW_NODE_UNSUPPORTED",
      `${path}.onMissing`,
      `按条件创建不支持子表多行来源：${node.nodeKey}`,
      "onMissing=create 只能配合主表来源字段；子表逐行写入请改用 add-data，或先确保目标记录已存在。",
      { nodeKey: node.nodeKey },
    );
  }
};

const checkFlowNodes = (
  context: FlowCheckContext,
  nodes: AgentFlowNode[],
  path: string,
  upstreamNodeKeys: Set<string>,
): number => {
  let nodeCount = 0;
  nodes.forEach((node, index) => {
    const nodePath = `${path}[${index}]`;
    nodeCount += 1;
    registerFlowKey(context, context.nodeKeys, node.nodeKey, `${nodePath}.nodeKey`, "节点 key");
    checkFlowNodePayload(context, node, nodePath);
    if (node.type === "condition-branch") {
      if (!node.branches?.length) {
        pushFlowIssue(
          context,
          "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
          `${nodePath}.branches`,
          "条件分支节点缺少 branches。",
          "condition-branch 必须声明至少一个分支。",
        );
      } else {
        const branchResult = checkFlowBranches(context, node.branches, nodePath, upstreamNodeKeys);
        nodeCount += branchResult.nodeCount;
      }
    } else if (node.branches?.length) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        `${nodePath}.branches`,
        `节点 ${node.type} 不接受 branches。`,
        "只有 condition-branch 可以声明递归分支。",
      );
    }
    upstreamNodeKeys.add(node.nodeKey);
  });
  return nodeCount;
};

const checkFlowTrigger = (
  context: FlowCheckContext,
) => {
  const { flow } = context;
  const expectedType = AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE[flow.trigger.type];
  flow.triggerBranches.forEach((triggerBranch: AgentFlowTriggerBranch, index) => {
    const path = `${context.flowPath}.triggerBranches[${index}]`;
    const nodePath = `${path}.triggerNode`;
    const triggerNode = triggerBranch.triggerNode;
    registerFlowKey(context, context.branchKeys, triggerBranch.branchKey, `${path}.branchKey`, "触发分支 key");
    registerFlowKey(context, context.nodeKeys, triggerNode.nodeKey, `${nodePath}.nodeKey`, "触发节点 key");
    if (triggerNode.type !== expectedType) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_TRIGGER_CONFLICT",
        `${nodePath}.type`,
        `触发方式 ${flow.trigger.type} 与触发节点 ${triggerNode.type} 不一致。`,
        "顶层 trigger 是唯一触发声明；触发节点必须使用对应类型。",
        { triggerType: flow.trigger.type, expectedType, actualType: triggerNode.type },
      );
    }
    const options = triggerNode.options || {};
    if (
      options.waitCrossTableFlowCompletion === true
      && options.crossTableExecutionMode === "post_finish"
    ) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_TRIGGER_CONFLICT",
        `${nodePath}.options.waitCrossTableFlowCompletion`,
        "跨表执行方式为 post_finish 时 waitCrossTableFlowCompletion 无效。",
        "post_finish 本身就是当前流程结束后再执行；需要等待目标流程结果时改用 crossTableExecutionMode=immediate。",
      );
    }
    if (flow.trigger.type === "submit" && options.triggerMode && options.triggerMode !== "each_record") {
      pushFlowIssue(
        context,
        "PLAN_FLOW_TRIGGER_CONFLICT",
        `${nodePath}.options.triggerMode`,
        "提交触发只支持 each_record。",
        "提交动作触发不能按视图上下文只执行一次。",
      );
    }
    if (flow.trigger.type === "manual" && options.triggerMode !== "view_context_once") {
      pushFlowIssue(
        context,
        "PLAN_FLOW_TRIGGER_CONFLICT",
        `${nodePath}.options.triggerMode`,
        "手动触发必须声明 triggerMode=view_context_once。",
        "手动触发按当前视图上下文执行一次。",
      );
    }
    if (flow.trigger.type === "schedule") {
      if (!flow.trigger.schedule || !AGENT_APP_PLAN_FLOW_TIME_TASK_SCHEDULE_PATTERN.test(flow.trigger.schedule)) {
        pushFlowIssue(
          context,
          "PLAN_FLOW_NODE_REQUIREMENT_MISSING",
          `${context.flowPath}.trigger.schedule`,
          "定时触发缺少合法的 schedule（HH:mm）。",
          "v1 只支持每天固定时间触发，例如 09:00。",
        );
      }
      if (options.changeType || options.triggerMode) {
        pushFlowIssue(
          context,
          "PLAN_FLOW_TRIGGER_CONFLICT",
          `${nodePath}.options`,
          "定时触发不接受 changeType/triggerMode。",
          "删除与定时触发无关的触发参数。",
        );
      }
    } else if (flow.trigger.schedule) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_TRIGGER_CONFLICT",
        `${context.flowPath}.trigger.schedule`,
        `触发方式 ${flow.trigger.type} 不接受 schedule。`,
        "只有 schedule 触发需要声明时间。",
      );
    }
    const upstream = new Set<string>([triggerNode.nodeKey]);
    checkFlowNodes(context, triggerBranch.nodes, `${path}.nodes`, upstream);
    if (triggerNode.type !== "trigger-data-change" && options.changeType) {
      pushFlowIssue(
        context,
        "PLAN_FLOW_NODE_UNSUPPORTED",
        `${nodePath}.options.changeType`,
        "changeType 只用于 trigger-data-change。",
        "删除当前触发节点上不适用的参数。",
      );
    }
  });
};

const containsDataWriteNode = (nodes: AgentFlowNode[]): boolean => nodes.some(node => (
  node.type === "add-data"
  || node.type === "edit-data"
  || (node.branches || []).some(branch => containsDataWriteNode(branch.nodes))
));

const collectViewBoundFlowKeys = (form: AgentAppPlanForm): Set<string> => {
  const keys = new Set<string>();
  for (const view of form.views || []) {
    for (const action of view.actions || []) {
      if (action.behavior?.type === "trigger-process") {
        keys.add(action.behavior.flowKey);
      }
    }
  }
  return keys;
};

const checkFlowTriggerBinding = (context: FlowCheckContext) => {
  const { flow } = context;
  if (flow.trigger.type !== "submit" && flow.trigger.type !== "manual") return;
  if (!flow.triggerBranches.some(branch => containsDataWriteNode(branch.nodes))) return;
  if (collectViewBoundFlowKeys(context.form).has(flow.key)) return;
  pushFlowWarning(
    context,
    "PLAN_FLOW_TRIGGER_CONFLICT",
    `${context.flowPath}.trigger.type`,
    `流程「${flow.name || flow.key}」为 ${flow.trigger.type} 触发，只能在表格视图操作按钮中触发，不会在提交或新增记录后自动运行；但流程包含数据写回节点。`,
    `如需记录新增/修改后自动写回，请将 trigger.type 改为 update 并给触发节点声明 options.changeType（新增后用 ["add"]）；如确为按钮触发，请在 table 视图 actions 中绑定 flowKey=${flow.key}。`,
    { triggerType: flow.trigger.type, flowKey: flow.key },
  );
};

const checkFlow = (
  input: {
    flow: AgentFlowPlan;
    path: string;
    formsByKey: Map<string, AgentAppPlanForm>;
    fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
    subformFieldPathsByForm: Map<string, Map<string, AgentAppPlanField>>;
    org?: AgentAppPlanOrgContext;
    issues: AgentAppPlanIssue[];
    warnings: AgentAppPlanIssue[];
  },
) => {
  const { flow, path, formsByKey, fieldsByKeyByForm, subformFieldPathsByForm, org, issues, warnings } = input;
  const form = formsByKey.get(flow.formKey);
  if (!form) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      `${path}.formKey`,
      `流程所属表单不存在：${flow.formKey}`,
      { hint: "formKey 必须指向同一 Plan 内已定义的 formKey。", details: { formKey: flow.formKey } },
    ));
    return;
  }
  if (!AGENT_APP_PLAN_KEY_PATTERN.test(flow.key)) {
    issues.push(createIssue(
      "PLAN_KEY_INVALID",
      `${path}.key`,
      `flowKey 不合法：${flow.key}`,
      { hint: "flowKey 只允许字母、数字、下划线和短横线，最长 64 个字符。" },
    ));
  }
  const context: FlowCheckContext = {
    flow,
    flowPath: path,
    form,
    fieldsByKey: fieldsByKeyByForm.get(form.key) || new Map(),
    formsByKey,
    fieldsByKeyByForm,
    subformFieldKeys: new Set(
      [...(subformFieldPathsByForm.get(form.key) || new Map()).values()].map(field => field.key),
    ),
    org,
    orgRoleIds: new Set((org?.roles || []).map(role => role.id)),
    orgDepartmentIds: new Set((org?.departments || []).map(department => department.id)),
    orgUserIds: new Set((org?.users || []).map(user => user.id)),
    nodeKeys: new Map(),
    branchKeys: new Map(),
    issues,
    warnings,
  };
  checkFlowTrigger(context);
  checkFlowTriggerBinding(context);
};

const checkFlows = (
  input: {
    plan: AgentAppPlan;
    formsByKey: Map<string, AgentAppPlanForm>;
    fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
    subformFieldPathsByForm: Map<string, Map<string, AgentAppPlanField>>;
    org?: AgentAppPlanOrgContext;
    limits: AgentAppPlanLimits;
    issues: AgentAppPlanIssue[];
    warnings: AgentAppPlanIssue[];
  },
) => {
  const { plan, formsByKey, fieldsByKeyByForm, subformFieldPathsByForm, org, limits, issues, warnings } = input;
  const flows = plan.flows || [];
  if (!flows.length) {
    return;
  }
  if (flows.length > limits.maxFlows) {
    issues.push(createIssue(
      "LIMIT_TOO_MANY_FLOWS",
      "flows",
      `流程数量超过上限：${flows.length} > ${limits.maxFlows}`,
      { details: { count: flows.length, maxFlows: limits.maxFlows } },
    ));
  }
  pushDuplicateIssues(
    flows.map((flow, index) => ({ value: flow.key, path: `flows[${index}].key` })),
    "PLAN_KEY_DUPLICATE",
    "流程 key",
    issues,
  );
  flows.forEach((flow, index) => {
    const path = `flows[${index}]`;
    checkFlow({ flow, path, formsByKey, fieldsByKeyByForm, subformFieldPathsByForm, org, issues, warnings });
    const nodeCount = flow.triggerBranches.reduce(
      (total, branch) => total + 1 + countPlainFlowNodes(branch.nodes),
      0,
    );
    const branchCount = flow.triggerBranches.length + flow.triggerBranches.reduce(
      (total, branch) => total + countPlainFlowBranches(branch.nodes),
      0,
    );
    if (nodeCount > limits.maxFlowNodes) {
      issues.push(createIssue(
        "LIMIT_TOO_MANY_FLOWS",
        path,
        `流程节点数量超过上限：${nodeCount} > ${limits.maxFlowNodes}`,
        { details: { flowKey: flow.key, nodeCount, maxFlowNodes: limits.maxFlowNodes } },
      ));
    }
    if (branchCount > limits.maxFlowBranches) {
      issues.push(createIssue(
        "LIMIT_TOO_MANY_FLOWS",
        path,
        `流程分支数量超过上限：${branchCount} > ${limits.maxFlowBranches}`,
        { details: { flowKey: flow.key, branchCount, maxFlowBranches: limits.maxFlowBranches } },
      ));
    }
  });
};

const countPlainFlowNodes = (nodes: AgentFlowNode[]): number => nodes.reduce(
  (total, node) => total
    + 1
    + (node.branches || []).reduce(
      (sum, branch) => sum + countPlainFlowNodes(branch.nodes),
      0,
    ),
  0,
);

const describeRequirementTarget = (
  target: NonNullable<AgentAppPlanRequirement["coveredBy"]>[number],
): string => {
  switch (target.type) {
    case "form":
      return `form:${target.key}`;
    case "field":
      return `field:${target.formKey}.${target.key}`;
    case "view":
      return `view:${target.formKey}.${target.key}`;
    case "page":
      return `page:${target.key}`;
    case "flow":
      return `flow:${target.key}`;
  }
};

const isRequirementTargetResolved = (
  target: NonNullable<AgentAppPlanRequirement["coveredBy"]>[number],
  context: {
    formsByKey: Map<string, AgentAppPlanForm>;
    fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
    pages: AgentAppPlanPage[];
    flowsByKey: Map<string, AgentFlowPlan>;
  },
): boolean => {
  switch (target.type) {
    case "form":
      return context.formsByKey.has(target.key);
    case "field":
      return Boolean(context.fieldsByKeyByForm.get(target.formKey)?.has(target.key));
    case "view": {
      const form = context.formsByKey.get(target.formKey);
      return Boolean(form?.views?.some(view => view.key === target.key));
    }
    case "page":
      return context.pages.some(page => page.key === target.key);
    case "flow":
      return context.flowsByKey.has(target.key);
  }
};


const permissionOwnerFieldByType = {
  users: "userIds",
  roles: "roleIds",
  departments: "departmentIds",
} as const;

const checkPermissionMemberRange = (input: {
  range: AgentAppPlanMemberRange;
  path: string;
  org?: AgentAppPlanOrgContext;
  orgRoleIds: Set<string>;
  orgDepartmentIds: Set<string>;
  orgUserIds: Set<string>;
  issues: AgentAppPlanIssue[];
}) => {
  const { range, path, org, orgRoleIds, orgDepartmentIds, orgUserIds, issues } = input;
  if (!org || range.type === "all-members") return;
  let known: Set<string>;
  let code: AgentAppPlanIssueCode;
  let label: string;
  let field: keyof typeof permissionOwnerFieldByType;
  let ids: string[];
  if (range.type === "users") {
    known = orgUserIds;
    code = "ORG_USER_NOT_FOUND";
    label = "成员";
    field = "users";
    ids = range.userIds;
  } else if (range.type === "roles") {
    known = orgRoleIds;
    code = "ORG_ROLE_NOT_FOUND";
    label = "角色";
    field = "roles";
    ids = range.roleIds;
  } else {
    known = orgDepartmentIds;
    code = "ORG_DEPARTMENT_NOT_FOUND";
    label = "部门";
    field = "departments";
    ids = range.departmentIds;
  }
  const idField = permissionOwnerFieldByType[field];
  ids.forEach((id, index) => {
    if (known.has(id)) return;
    issues.push(createIssue(
      code,
      `${path}.${idField}[${index}]`,
      `${label}不存在：${id}`,
      {
        hint: "权限成员范围只能引用组织内已存在的成员/角色/部门；先用 search_org_members 检索。",
        details: { id },
      },
    ));
  });
};

const checkPermissionDataScope = (input: {
  scope: AgentAppPlanDataScope;
  path: string;
  formKey: string;
  form?: AgentAppPlanForm;
  fieldsByKey?: Map<string, AgentAppPlanField>;
  org?: AgentAppPlanOrgContext;
  orgRoleIds: Set<string>;
  orgDepartmentIds: Set<string>;
  orgUserIds: Set<string>;
  issues: AgentAppPlanIssue[];
}) => {
  const {
    scope,
    path,
    formKey,
    form,
    fieldsByKey,
    org,
    orgRoleIds,
    orgDepartmentIds,
    orgUserIds,
    issues,
  } = input;
  checkPermissionMemberRange({
    range: scope.members,
    path: `${path}.members`,
    org,
    orgRoleIds,
    orgDepartmentIds,
    orgUserIds,
    issues,
  });
  if (scope.status?.length && new Set(scope.status).size !== scope.status.length) {
    issues.push(createIssue(
      "PLAN_PERMISSION_RANGE_INVALID",
      `${path}.status`,
      "数据状态不能重复声明。",
      { hint: "status 只允许 processing / finished / no-process 各出现一次。" },
    ));
  }
  const source = scope.scope as AgentAppPlanDataSourceScope;
  if (source.type === "custom-departments") {
    source.departmentIds.forEach((departmentId, index) => {
      if (!org || orgDepartmentIds.has(departmentId)) return;
      issues.push(createIssue(
        "ORG_DEPARTMENT_NOT_FOUND",
        `${path}.scope.departmentIds[${index}]`,
        `部门不存在：${departmentId}`,
        { details: { id: departmentId } },
      ));
    });
    return;
  }
  if (source.type !== "from-form-field") return;
  if (!form || !fieldsByKey) return;
  const field = fieldsByKey.get(source.fieldKey);
  if (!field) {
    issues.push(createIssue(
      "PLAN_PERMISSION_REF_MISSING",
      `${path}.scope.fieldKey`,
      `数据范围引用的字段不存在：${source.fieldKey}`,
      {
        hint: "from-form-field 只能引用同一表单内的字段 key。",
        details: { formKey, fieldKey: source.fieldKey },
      },
    ));
    return;
  }
  if (!["widget.form.memberSelect", "widget.form.departmentSelect"].includes(field.widgetType)) {
    issues.push(createIssue(
      "PLAN_PERMISSION_RANGE_INVALID",
      `${path}.scope.fieldKey`,
      `字段 ${source.fieldKey} 不是成员/部门字段，不能作为数据范围来源。`,
      {
        hint: "from-form-field 需要引用 memberSelect 或 departmentSelect 字段。",
        details: { formKey, fieldKey: source.fieldKey, widgetType: field.widgetType },
      },
    ));
  }
};

const checkPermissions = (input: {
  plan: AgentAppPlan;
  pages: AgentAppPlanPage[];
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  org?: AgentAppPlanOrgContext;
  issues: AgentAppPlanIssue[];
}) => {
  const { plan, pages, formsByKey, fieldsByKeyByForm, org, issues } = input;
  const permissions: AgentAppPlanPermissions | undefined = plan.permissions;
  if (!permissions) return;
  const orgRoleIds = new Set((org?.roles || []).map(role => role.id));
  const orgDepartmentIds = new Set((org?.departments || []).map(department => department.id));
  const orgUserIds = new Set((org?.users || []).map(user => user.id));
  const rangeContext = { org, orgRoleIds, orgDepartmentIds, orgUserIds, issues };
  const pageKeys = new Set(pages.map(page => page.key));
  const requireRange = (range: AgentAppPlanMemberRange | undefined): range is AgentAppPlanMemberRange => (
    Boolean(range)
  );

  const application = permissions.application;
  if (application) {
    if (!application.read && !application.update && !application.delete) {
      issues.push(createIssue(
        "PLAN_PERMISSION_RANGE_INVALID",
        "permissions.application",
        "应用权限没有声明任何操作。",
        { hint: "application 至少声明 read / update / delete 之一；不需要限制时删掉整个 application。" },
      ));
    }
    if (requireRange(application.read)) {
      checkPermissionMemberRange({ ...rangeContext, range: application.read, path: "permissions.application.read" });
    }
    if (requireRange(application.update)) {
      checkPermissionMemberRange({ ...rangeContext, range: application.update, path: "permissions.application.update" });
    }
    if (requireRange(application.delete)) {
      checkPermissionMemberRange({ ...rangeContext, range: application.delete, path: "permissions.application.delete" });
    }
  }

  for (const [pageKey, permission] of Object.entries(permissions.pages || {})) {
    const path = `permissions.pages.${pageKey}`;
    if (!pageKeys.has(pageKey)) {
      issues.push(createIssue(
        "PLAN_PERMISSION_REF_MISSING",
        path,
        `页面权限引用的页面不存在：${pageKey}`,
        { hint: "permissions.pages 的 key 必须是本 Plan 已声明的 pageKey。", details: { pageKey } },
      ));
      continue;
    }
    if (!requireRange(permission.read)) {
      issues.push(createIssue(
        "PLAN_PERMISSION_RANGE_INVALID",
        path,
        `页面权限没有声明 read：${pageKey}`,
        { hint: "页面权限只支持 read；不需要限制时删掉这个页面项。" },
      ));
      continue;
    }
    checkPermissionMemberRange({ ...rangeContext, range: permission.read, path: `${path}.read` });
  }

  for (const [formKey, permission] of Object.entries(permissions.forms || {})) {
    const path = `permissions.forms.${formKey}`;
    const form = formsByKey.get(formKey);
    if (!form) {
      issues.push(createIssue(
        "PLAN_PERMISSION_REF_MISSING",
        path,
        `表单权限引用的表单不存在：${formKey}`,
        { hint: "permissions.forms 的 key 必须是本 Plan 已声明的 formKey。", details: { formKey } },
      ));
      continue;
    }
    const fieldsByKey = fieldsByKeyByForm.get(formKey);
    const operations = [
      ["read", permission.read],
      ["update", permission.update],
      ["delete", permission.delete],
    ] as const;
    if (!permission.create && !permission.read && !permission.update && !permission.delete) {
      issues.push(createIssue(
        "PLAN_PERMISSION_RANGE_INVALID",
        path,
        `表单权限没有声明任何操作：${formKey}`,
        { hint: "forms 至少声明 create/read/update/delete 之一；不需要限制时删掉整个表单项。" },
      ));
      continue;
    }
    if (permission.create) {
      checkPermissionMemberRange({
        ...rangeContext,
        range: permission.create,
        path: `${path}.create`,
      });
    }
    for (const [operation, scope] of operations) {
      if (!scope) continue;
      checkPermissionDataScope({
        ...rangeContext,
        scope,
        formKey,
        form,
        fieldsByKey,
        path: `${path}.${operation}`,
      });
    }
  }

  for (const [formKey, viewPermissions] of Object.entries(permissions.views || {})) {
    const form = formsByKey.get(formKey);
    if (!form) {
      issues.push(createIssue(
        "PLAN_PERMISSION_REF_MISSING",
        `permissions.views.${formKey}`,
        `视图权限引用的表单不存在：${formKey}`,
        { hint: "permissions.views 的 key 必须是本 Plan 已声明的 formKey。", details: { formKey } },
      ));
      continue;
    }
    const viewKeys = new Set(
      (form.views?.length ? form.views : AGENT_APP_PLAN_DEFAULT_VIEWS).map(view => view.key),
    );
    for (const [viewKey, permission] of Object.entries(viewPermissions)) {
      const path = `permissions.views.${formKey}.${viewKey}`;
      if (!viewKeys.has(viewKey)) {
        issues.push(createIssue(
          "PLAN_PERMISSION_REF_MISSING",
          path,
          `视图权限引用的视图不存在：${formKey}.${viewKey}`,
          {
            hint: "未显式声明 views 的表单默认只有 form 和 table 两个视图。",
            details: { formKey, viewKey },
          },
        ));
        continue;
      }
      if (!requireRange(permission.read)) {
        issues.push(createIssue(
          "PLAN_PERMISSION_RANGE_INVALID",
          path,
          `视图权限没有声明 read：${formKey}.${viewKey}`,
          { hint: "视图权限只支持 read；不需要限制时删掉这个视图项。" },
        ));
        continue;
      }
      checkPermissionMemberRange({ ...rangeContext, range: permission.read, path: `${path}.read` });
    }
  }

  for (const [formKey, groups] of Object.entries(permissions.fields || {})) {
    const path = `permissions.fields.${formKey}`;
    const form = formsByKey.get(formKey);
    if (!form) {
      issues.push(createIssue(
        "PLAN_PERMISSION_REF_MISSING",
        path,
        `字段权限引用的表单不存在：${formKey}`,
        { hint: "permissions.fields 的 key 必须是本 Plan 已声明的 formKey。", details: { formKey } },
      ));
      continue;
    }
    const fieldsByKey = fieldsByKeyByForm.get(formKey) || new Map();
    groups.forEach((group, groupIndex) => {
      const groupPath = `${path}[${groupIndex}]`;
      checkPermissionMemberRange({
        ...rangeContext,
        range: group.members,
        path: `${groupPath}.members`,
      });
      const fieldKeys = Object.keys(group.fields);
      if (!fieldKeys.length) {
        issues.push(createIssue(
          "PLAN_PERMISSION_RANGE_INVALID",
          `${groupPath}.fields`,
          "字段权限组没有声明任何字段。",
          { hint: "fields 至少声明一个字段 key 及其 hidden/visible/editable 值。" },
        ));
      }
      fieldKeys.forEach((fieldKey, fieldIndex) => {
        const permissionField = fieldsByKey.get(fieldKey);
        if (permissionField) {
          if (!isAgentAppPlanDataWidgetType(permissionField.widgetType)) {
            issues.push(createIssue(
              "PLAN_PERMISSION_REF_MISSING",
              `${groupPath}.fields.${fieldKey}`,
              `字段权限不能配置没有持久值的字段：${formKey}.${fieldKey}`,
              { hint: "selectData 不落列；请配置被回填的目标字段。" },
            ));
          }
          return;
        }
        issues.push(createIssue(
          "PLAN_PERMISSION_REF_MISSING",
          `${groupPath}.fields.${fieldKey}`,
          `字段权限引用的字段不存在：${formKey}.${fieldKey}`,
          {
            hint: "字段 key 必须属于该表单（含子表字段）。",
            details: { formKey, fieldKey, index: fieldIndex },
          },
        ));
      });
    });
  }
};

const checkRequirements = (input: {
  plan: AgentAppPlan;
  pages: AgentAppPlanPage[];
  flowsByKey: Map<string, AgentFlowPlan>;
  formsByKey: Map<string, AgentAppPlanForm>;
  fieldsByKeyByForm: Map<string, Map<string, AgentAppPlanField>>;
  issues: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
}): AgentAppPlanCoverageReport | undefined => {
  const { plan, pages, flowsByKey, formsByKey, fieldsByKeyByForm, issues, warnings } = input;
  const requirements = plan.requirements || [];
  const degradations = plan.degradations || [];
  if (!requirements.length) {
    return undefined;
  }

  const requirementKeys = new Set<string>();
  const requirementKeyEntries: Array<{ value: string; path: string }> = [];
  requirements.forEach((requirement, index) => {
    const path = `requirements[${index}]`;
    requirementKeyEntries.push({ value: requirement.key, path: `${path}.key` });
    if (!AGENT_APP_PLAN_KEY_PATTERN.test(requirement.key)) {
      issues.push(createIssue(
        "PLAN_REQUIREMENT_KEY_INVALID",
        `${path}.key`,
        `requirement key 不合法：${requirement.key}`,
        { hint: "requirement key 只允许字母、数字、下划线和短横线，最长 64 个字符。" },
      ));
    }
    requirementKeys.add(requirement.key);
  });
  pushDuplicateIssues(requirementKeyEntries, "PLAN_REQUIREMENT_KEY_DUPLICATE", "需求 key", issues);

  const degradationByRequirement = new Map<string, AgentAppPlanDegradation>();
  degradations.forEach((degradation, index) => {
    const path = `degradations[${index}]`;
    if (!requirementKeys.has(degradation.requirementKey)) {
      issues.push(createIssue(
        "PLAN_DEGRADATION_REF_MISSING",
        `${path}.requirementKey`,
        `降级声明引用的需求不存在：${degradation.requirementKey}`,
        {
          hint: "degradation.requirementKey 必须指向 requirements 中已声明的 key。",
          details: { requirementKey: degradation.requirementKey },
        },
      ));
      return;
    }
    if (!degradationByRequirement.has(degradation.requirementKey)) {
      degradationByRequirement.set(degradation.requirementKey, degradation);
    }
  });

  const coverageItems = requirements.map((requirement, index) => {
    const path = `requirements[${index}]`;
    const coveredBy = requirement.coveredBy || [];
    const references: string[] = [];
    coveredBy.forEach((target, targetIndex) => {
      const reference = describeRequirementTarget(target);
      if (!isRequirementTargetResolved(target, { formsByKey, fieldsByKeyByForm, pages, flowsByKey })) {
        issues.push(createIssue(
          "PLAN_REQUIREMENT_REF_MISSING",
          `${path}.coveredBy[${targetIndex}]`,
          `需求引用的对象不存在：${reference}`,
          {
            hint: "coveredBy 只能引用本 Plan 内已定义的表单/字段/视图/页面/流程。",
            details: { requirementKey: requirement.key, reference },
          },
        ));
        return;
      }
      references.push(reference);
    });

    const degradation = degradationByRequirement.get(requirement.key);
    
    const status = degradation
      ? "degraded" as const
      : references.length
        ? "declared" as const
        : "uncovered" as const;
    if (status === "uncovered") {
      warnings.push(createIssue(
        "PLAN_REQUIREMENT_UNCOVERED",
        path,
        `需求“${requirement.description}”没有绑定任何对象，也没有降级声明。`,
        {
          severity: "warning",
          hint: "在 coveredBy 中引用表单/字段/视图/页面/流程，或写入 degradations。",
          details: { requirementKey: requirement.key },
        },
      ));
    }
    return {
      key: requirement.key,
      description: requirement.description,
      coveredBy: references,
      status,
      ...(degradation
        ? { degradation: { fallback: degradation.fallback, severity: degradation.severity } }
        : {}),
    };
  });

  return {
    requirements: coverageItems,
    summary: {
      total: coverageItems.length,
      declared: coverageItems.filter(item => item.status === "declared").length,
      uncovered: coverageItems.filter(item => item.status === "uncovered").length,
      degraded: coverageItems.filter(item => item.status === "degraded").length,
    },
  };
};

const buildCapabilityReport = (
  options: ValidateAgentAppPlanOptions,
  warnings: AgentAppPlanIssue[],
): AgentAppPlanCapabilityReport | undefined => {
  if (!options.supportedFeatures && !options.requestedFeatures) return undefined;
  const supportedFeatures = [...(options.supportedFeatures || [])];
  const supportedSet = new Set(supportedFeatures);
  const unsupported: AgentAppPlanUnsupportedCapability[] = [];
  for (const feature of new Set(options.requestedFeatures || [])) {
    if (supportedSet.has(feature)) continue;
    const fallback = options.capabilityFallbacks?.[feature];
    unsupported.push({
      feature,
      ...(fallback ? { fallback } : {}),
      severity: "medium",
      message: fallback
        ? `当前版本不支持 ${feature}，已降级为：${fallback}。`
        : `当前版本不支持 ${feature}，未做静默降级，请改用已支持能力或写入 degradations。`,
    });
    warnings.push(createIssue(
      "CAPABILITY_DEGRADED",
      "requirements",
      fallback
        ? `当前版本不支持 ${feature}，已降级为：${fallback}。`
        : `当前版本不支持 ${feature}，需要改用已支持能力或声明降级。`,
      {
        severity: "warning",
        hint: "把该降级原样转述给用户，不要吞掉。",
        details: { feature, ...(fallback ? { fallback } : {}) },
      },
    ));
  }
  return {
    schemaVersion: AGENT_APP_PLAN_SCHEMA_VERSION,
    capabilityVersion: options.capabilityVersion || "",
    supportedFeatures,
    unsupported,
  };
};

const countPlainFlowBranches = (nodes: AgentFlowNode[]): number => nodes.reduce(
  (total, node) => total
    + (node.branches || []).length
    + (node.branches || []).reduce(
      (sum, branch) => sum + countPlainFlowBranches(branch.nodes),
      0,
    ),
  0,
);

export const validateAgentAppPlan = (
  input: unknown,
  options: ValidateAgentAppPlanOptions = {},
): ValidateAgentAppPlanResult => {
  const limits = { ...AGENT_APP_PLAN_LIMITS, ...options.limits };
  const rawText = options.rawText ?? (typeof input === "string" ? input : undefined);
  if (rawText && getUtf8ByteLength(rawText) > limits.maxPlanBytes) {
    return {
      valid: false,
      errors: [createIssue(
        "LIMIT_PLAN_TOO_LARGE",
        "",
        `Plan 超过大小上限：${limits.maxPlanBytes} bytes`,
        {
          hint: "拆分应用或减少字段描述；Plan 大小上限为 2 MB。",
          details: { maxPlanBytes: limits.maxPlanBytes },
        },
      )],
      warnings: [],
    };
  }

  let candidate = input;
  if (typeof input === "string") {
    try {
      candidate = JSON.parse(input);
    } catch (error) {
      return {
        valid: false,
        errors: [createIssue(
          "PLAN_SCHEMA_INVALID",
          "",
          "Plan 不是合法 JSON。",
          {
            hint: "检查 JSON 语法，确保使用双引号并移除注释。",
            details: { message: error instanceof Error ? error.message : String(error) },
          },
        )],
        warnings: [],
      };
    }
  }

  const parsed = agentAppPlanSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      valid: false,
      errors: mapZodIssues(parsed.error.issues),
      warnings: [],
    };
  }

  const plan = parsed.data;
  const planHash = computeAgentAppPlanHash(plan);
  const issues: AgentAppPlanIssue[] = [];
  const warnings: AgentAppPlanIssue[] = [];
  const catalog = options.catalog || nocodeEditorWidgetCapabilityCatalog;
  const supportedWidgetTypes = options.supportedWidgetTypes || AGENT_APP_PLAN_STAGE1_WIDGET_TYPES;
  const widgetByType = new Map(catalog.widgets.map(widget => [widget.type, widget]));
  const aliasToWidgetType = new Map<string, string>();
  for (const widget of catalog.widgets) {
    for (const alias of widget.aliases) {
      if (!widgetByType.has(alias) && !aliasToWidgetType.has(alias.toLowerCase())) {
        aliasToWidgetType.set(alias.toLowerCase(), widget.type);
      }
    }
  }

  if (plan.forms.length > limits.maxForms) {
    issues.push(createIssue(
      "LIMIT_TOO_MANY_FORMS",
      "forms",
      `表单数量超过上限：${plan.forms.length} > ${limits.maxForms}`,
      { details: { count: plan.forms.length, maxForms: limits.maxForms } },
    ));
  }

  const formsByKey = new Map<string, AgentAppPlanForm>();
  const flowsByKey = new Map<string, AgentFlowPlan>(
    (plan.flows || []).map(flow => [flow.key, flow]),
  );
  const fieldKeysByForm = new Map<string, Set<string>>();
  const fieldsByKeyByForm = new Map<string, Map<string, AgentAppPlanField>>();
  const subformFieldPathsByForm = new Map<string, Map<string, AgentAppPlanField>>();
  const formEntries: Array<{ value: string; path: string }> = [];
  const formNameEntries: Array<{ value: string; path: string }> = [];
  const fieldEntriesByFormIndex: FieldEntry[][] = [];

  plan.forms.forEach((form, formIndex) => {
    const formPath = `forms[${formIndex}]`;
    formEntries.push({ value: form.key, path: `${formPath}.key` });
    formNameEntries.push({ value: form.name, path: `${formPath}.name` });
    if (!AGENT_APP_PLAN_KEY_PATTERN.test(form.key)) {
      issues.push(createIssue("PLAN_KEY_INVALID", `${formPath}.key`, `formKey 不合法：${form.key}`, {
        hint: "formKey 只允许字母、数字、下划线和短横线，最长 64 个字符。",
      }));
    }
    if (!formsByKey.has(form.key)) {
      formsByKey.set(form.key, form);
    }

    const fieldEntries = collectFieldEntries(form.fields, formPath);
    fieldEntriesByFormIndex[formIndex] = fieldEntries;
    if (fieldEntries.length > limits.maxFieldsPerForm) {
      issues.push(createIssue(
        "LIMIT_TOO_MANY_FIELDS",
        `${formPath}.fields`,
        `表单字段数量超过上限：${fieldEntries.length} > ${limits.maxFieldsPerForm}`,
        { details: { formKey: form.key, count: fieldEntries.length, maxFieldsPerForm: limits.maxFieldsPerForm } },
      ));
    }

    const fieldKeyEntries: Array<{ value: string; path: string }> = [];
    const fieldNameEntries: Array<{ value: string; path: string }> = [];
    const fieldKeys = new Set<string>();
    const fieldsByKey = new Map<string, AgentAppPlanField>();
    for (const entry of fieldEntries) {
      fieldKeyEntries.push({ value: entry.field.key, path: `${entry.path}.key` });
      fieldNameEntries.push({ value: entry.field.name, path: `${entry.path}.name` });
      if (!fieldKeys.has(entry.field.key)) {
        fieldKeys.add(entry.field.key);
      }
      if (!fieldsByKey.has(entry.field.key)) {
        fieldsByKey.set(entry.field.key, entry.field);
      }
    }
    fieldKeysByForm.set(form.key, fieldKeys);
    fieldsByKeyByForm.set(form.key, fieldsByKey);
    subformFieldPathsByForm.set(form.key, collectSubformFieldPaths(form.fields));
    pushDuplicateIssues(fieldKeyEntries, "PLAN_KEY_DUPLICATE", "字段 key", issues);
    pushDuplicateIssues(fieldNameEntries, "PLAN_NAME_DUPLICATE", "字段名称", issues);

    const viewKeyEntries = (form.views || []).map((view, viewIndex) => ({
      value: view.key,
      path: `${formPath}.views[${viewIndex}].key`,
    }));
    pushDuplicateIssues(viewKeyEntries, "PLAN_KEY_DUPLICATE", "视图 key", issues);
    (form.views || []).forEach((view, viewIndex) => {
      checkView({
        view,
        path: `${formPath}.views[${viewIndex}]`,
        formKey: form.key,
        fieldKeys,
        fieldsByKey,
        flowsByKey,
        issues,
      });
    });
    if (form.titleFieldKey) {
      const titleField = fieldsByKey.get(form.titleFieldKey);
      if (!titleField) {
        issues.push(createIssue(
          "PLAN_REF_MISSING",
          `${formPath}.titleFieldKey`,
          `标题字段不存在：${form.titleFieldKey}`,
          {
            hint: "titleFieldKey 必须是本表单 fields 中的字段 key。",
            details: { formKey: form.key, titleFieldKey: form.titleFieldKey },
          },
        ));
      } else if (!isAgentAppPlanDataWidgetType(titleField.widgetType)) {
        issues.push(createIssue(
          "PLAN_FIELD_SEMANTIC_INVALID",
          `${formPath}.titleFieldKey`,
          `标题字段不能使用组件 ${titleField.widgetType}`,
          {
            hint: "标题字段需要能存值的组件，例如 textInput、serialNumber、radioGroup。",
            details: { formKey: form.key, titleFieldKey: form.titleFieldKey },
          },
        ));
      }
    }
    if (form.defaultSort?.length) {
      const nestedFieldKeys = new Set(
        fieldEntries.filter(entry => entry.nested).map(entry => entry.field.key),
      );
      const seenSortKeys = new Set<string>();
      form.defaultSort.forEach((sortField, sortIndex) => {
        const sortPath = `${formPath}.defaultSort[${sortIndex}]`;
        if (seenSortKeys.has(sortField.fieldKey)) {
          issues.push(createIssue(
            "PLAN_KEY_DUPLICATE",
            `${sortPath}.fieldKey`,
            `默认排序字段重复：${sortField.fieldKey}`,
            { details: { formKey: form.key, fieldKey: sortField.fieldKey } },
          ));
          return;
        }
        seenSortKeys.add(sortField.fieldKey);
        const field = fieldsByKey.get(sortField.fieldKey);
        if (!field) {
          issues.push(createIssue(
            "PLAN_REF_MISSING",
            `${sortPath}.fieldKey`,
            `默认排序字段不存在：${sortField.fieldKey}`,
            {
              hint: "defaultSort.fieldKey 必须是本表单顶层字段的 key。",
              details: { formKey: form.key, fieldKey: sortField.fieldKey },
            },
          ));
          return;
        }
        if (nestedFieldKeys.has(sortField.fieldKey)) {
          issues.push(createIssue(
            "PLAN_SORT_FIELD_UNSUPPORTED",
            `${sortPath}.fieldKey`,
            `子表单字段不能作为默认排序：${sortField.fieldKey}`,
            {
              hint: "默认排序只支持本表单顶层字段；子表单列请在明细表中按需排序。",
              details: { formKey: form.key, fieldKey: sortField.fieldKey },
            },
          ));
          return;
        }
        if (!isAgentAppPlanSortableWidgetType(field.widgetType)) {
          issues.push(createIssue(
            "PLAN_SORT_FIELD_UNSUPPORTED",
            `${sortPath}.fieldKey`,
            `字段不能作为默认排序：${sortField.fieldKey}`,
            {
              hint: "数组/对象型字段与 autoCompute 不能排序；请改用文本、数字、日期、单选等标量业务字段。",
              details: { formKey: form.key, fieldKey: sortField.fieldKey, widgetType: field.widgetType },
            },
          ));
        }
      });
    }
  });

  pushDuplicateIssues(formEntries, "PLAN_KEY_DUPLICATE", "表单 key", issues);
  pushDuplicateIssues(formNameEntries, "PLAN_NAME_DUPLICATE", "表单名称", issues);

  const knownFormKeys = new Set(formsByKey.keys());
  plan.forms.forEach((form, formIndex) => {
    for (const entry of fieldEntriesByFormIndex[formIndex] || []) {
      checkField({
        field: entry.field,
        path: entry.path,
        nested: entry.nested,
        parentFieldKeys: entry.parentFieldKeys,
        form,
        formsByKey,
        fieldKeysByForm,
        fieldsByKeyByForm,
        subformFieldPathsByForm,
        knownFormKeys,
        widgetByType,
        aliasToWidgetType,
        supportedWidgetTypes,
        issues,
        warnings,
      });
    }
  });

  const pages = plan.pages || [];
  pushDuplicateIssues(
    pages.map((page, pageIndex) => ({ value: page.key, path: `pages[${pageIndex}].key` })),
    "PLAN_KEY_DUPLICATE",
    "页面 key",
    issues,
  );
  pages.forEach((page, pageIndex) => {
    checkPage({
      page,
      path: `pages[${pageIndex}]`,
      pageIndex,
      formsByKey,
      fieldsByKeyByForm,
      limits,
      issues,
      warnings,
    });
  });

  const homePageKey = plan.options?.homePageKey;
  if (homePageKey && !pages.some(page => page.key === homePageKey)) {
    issues.push(createIssue(
      "PLAN_REF_MISSING",
      "options.homePageKey",
      `首页 pageKey 不存在：${homePageKey}`,
      { hint: "homePageKey 必须指向 pages 中已定义的 pageKey。", details: { homePageKey } },
    ));
  }

  checkFlows({
    plan,
    formsByKey,
    fieldsByKeyByForm,
    subformFieldPathsByForm,
    org: options.orgSummary,
    limits,
    issues,
    warnings,
  });

  checkPermissions({
    plan,
    pages,
    formsByKey,
    fieldsByKeyByForm,
    org: options.orgSummary,
    issues,
  });

  const coverage = options.checkRequirements === false
    ? undefined
    : checkRequirements({
      plan,
      pages,
      flowsByKey: new Map((plan.flows || []).map(flow => [flow.key, flow])),
      formsByKey,
      fieldsByKeyByForm,
      issues,
      warnings,
    });
  const capabilities = buildCapabilityReport(options, warnings);

  const errors = issues;
  const strict = options.strict !== false;
  const fidelity = errors.length === 0 ? collectAgentDashboardFidelityNotes(plan) : [];

  return {
    valid: errors.length === 0 && (!strict || warnings.length === 0),
    errors,
    warnings,
    plan,
    planHash,
    ...(coverage ? { coverage } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(fidelity.length ? { fidelity } : {}),
  };
};

export type ValidateAgentAppUpdatePatchInput = {
  index: AgentAppPlanStorageIndex;
  patch: AgentAppPlanPatch;
  idFactory: AgentAppPlanIdFactory;
  existingFlows?: AgentFlowPlan[];
  options?: ValidateAgentAppPlanOptions;
};

export type ValidateAgentAppUpdatePatchResult = {
  valid: boolean;
  errors: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
  plan?: AgentAppPlan;
  planHash?: string;
  mergedIndex?: AgentAppPlanStorageIndex;
  fidelity?: AgentAppPlanFidelityNote[];
};

const hasOwn = (value: object, key: string): boolean => (
  Object.prototype.hasOwnProperty.call(value, key)
);

const readIssueRootIndex = (path: string): { root: string; index?: number } => {
  const match = /^([a-zA-Z]+)(?:\[(\d+)\])?/.exec(path || "");
  if (!match) return { root: "" };
  return {
    root: match[1],
    ...(match[2] !== undefined ? { index: Number(match[2]) } : {}),
  };
};


export const validateAgentAppUpdatePatch = (
  input: ValidateAgentAppUpdatePatchInput,
): ValidateAgentAppUpdatePatchResult => {
  const merge = mergeAgentAppPlanPatchIntoStorageIndex({
    index: input.index,
    patch: input.patch,
    idFactory: input.idFactory,
  });
  const errors: AgentAppPlanIssue[] = [...merge.errors];

  const flows = [...(input.existingFlows || [])];
  const baseFlowKeys = new Set(flows.map(flow => flow.key));
  const baseFlowByKey = new Map(flows.map(flow => [flow.key, flow]));
  const patchedFlowKeys = new Set<string>();
  for (const [index, flow] of (input.patch.flows || []).entries()) {
    if (patchedFlowKeys.has(flow.key)) {
      errors.push(createIssue(
        "PLAN_KEY_DUPLICATE",
        `flows[${index}].key`,
        `流程 key 重复：${flow.key}`,
        { details: { key: flow.key } },
      ));
      continue;
    }
    patchedFlowKeys.add(flow.key);
    const before = baseFlowByKey.get(flow.key);
    if (before && before.formKey !== flow.formKey) {
      errors.push(createIssue(
        "UPDATE_TARGET_INVALID",
        `flows[${index}].formKey`,
        `流程不能跨表单移动：${flow.key}`,
        { details: { key: flow.key, before: before.formKey, after: flow.formKey } },
      ));
      continue;
    }
    const flowIndex = flows.findIndex(item => item.key === flow.key);
    if (flowIndex >= 0) {
      flows[flowIndex] = flow;
    } else {
      flows.push(flow);
    }
  }

  const candidatePlan: AgentAppPlan = {
    ...buildAgentAppPlanFromStorageIndex(merge.index),
    ...(flows.length ? { flows } : {}),
  };
  const validation = validateAgentAppPlan(candidatePlan, input.options || {});
  const warnings = validation.warnings;

  
  const baselinePlan: AgentAppPlan = {
    ...buildAgentAppPlanFromStorageIndex(input.index),
    ...((input.existingFlows || []).length ? { flows: input.existingFlows } : {}),
  };
  const baselinePageKeyByIndex = new Map(
    (baselinePlan.pages || []).map((page, index) => [index, page.key] as const),
  );
  const existingDashboardWarnings = new Set<string>();
  for (const warning of validateAgentAppPlan(baselinePlan, input.options || {}).warnings) {
    if (!warning.code.startsWith("PLAN_DASHBOARD_")) continue;
    const { root, index } = readIssueRootIndex(warning.path);
    const pageKey = root === "pages" && index !== undefined
      ? baselinePageKeyByIndex.get(index)
      : undefined;
    if (pageKey) existingDashboardWarnings.add(`${warning.code}:${pageKey}`);
  }

  const candidateFormIndexes = new Map(candidatePlan.forms.map((form, index) => [form.key, index]));
  const candidatePageIndexes = new Map((candidatePlan.pages || []).map((page, index) => [page.key, index]));
  const candidateFlowIndexes = new Map((candidatePlan.flows || []).map((flow, index) => [flow.key, index]));
  const patchedFormIndexes = new Set(
    (input.patch.forms || [])
      .map(form => candidateFormIndexes.get(form.key))
      .filter((index): index is number => index !== undefined),
  );
  const patchedPageIndexes = new Set(
    (input.patch.pages || [])
      .map(page => candidatePageIndexes.get(page.key))
      .filter((index): index is number => index !== undefined),
  );
  const patchedFlowIndexes = new Set(
    (input.patch.flows || [])
      .map(flow => candidateFlowIndexes.get(flow.key))
      .filter((index): index is number => index !== undefined),
  );

  const baseFormKeys = new Set(input.index.forms.map(form => form.key));
  const basePageKeys = new Set(input.index.pages.map(page => page.key));
  const appInvolved = !!input.patch.app && Object.keys(input.patch.app).length > 0;
  const settingsInvolved = !!input.patch.settings
    && hasOwn(input.patch.settings, "homePageKey");
  const addsForm = (input.patch.forms || []).some(form => !baseFormKeys.has(form.key));
  const addsPage = (input.patch.pages || []).some(page => !basePageKeys.has(page.key));
  const addsFlow = (input.patch.flows || []).some(flow => !baseFlowKeys.has(flow.key));
  const isInvolved = (issue: AgentAppPlanIssue): boolean => {
    const { root, index } = readIssueRootIndex(issue.path);
    switch (root) {
    case "forms":
      if (index === undefined) return addsForm;
      return patchedFormIndexes.has(index);
    case "pages":
      if (index === undefined) return addsPage;
      return patchedPageIndexes.has(index);
    case "flows":
      if (index === undefined) return addsFlow;
      return patchedFlowIndexes.has(index);
    case "options":
      return settingsInvolved;
    case "app":
      return appInvolved;
    default:
      return false;
    }
  };

  const isInvolvedWarning = (warning: AgentAppPlanIssue): boolean => {
    if (!isInvolved(warning)) return false;
    if (warning.code.startsWith("PLAN_DASHBOARD_")) {
      const { root, index } = readIssueRootIndex(warning.path);
      const pageKey = root === "pages" && index !== undefined
        ? candidatePlan.pages?.[index]?.key
        : undefined;
      if (pageKey && existingDashboardWarnings.has(`${warning.code}:${pageKey}`)) return false;
    }
    return true;
  };

  const seen = new Set(errors.map(item => `${item.code}:${item.path}:${item.message}`));
  for (const error of validation.errors) {
    if (!isInvolved(error)) continue;
    const key = `${error.code}:${error.path}:${error.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push(error);
  }

  
  const filteredWarnings = [...merge.warnings, ...warnings.filter(isInvolvedWarning)];
  const strict = input.options?.strict !== false;
  
  const patchedBlockPageKeys = (input.patch.pages || [])
    .filter(page => Array.isArray(page.blocks))
    .map(page => page.key);
  const fidelity = errors.length === 0
    ? collectAgentDashboardFidelityNotes(candidatePlan, patchedBlockPageKeys)
    : [];

  return {
    valid: errors.length === 0 && (!strict || filteredWarnings.length === 0),
    errors,
    warnings: filteredWarnings,
    plan: candidatePlan,
    planHash: validation.planHash,
    mergedIndex: merge.index,
    ...(fidelity.length ? { fidelity } : {}),
  };
};
