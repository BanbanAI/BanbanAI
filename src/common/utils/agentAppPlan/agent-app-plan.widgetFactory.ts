import type { WidgetSoul } from "@common/types/project";
import { createDefaultSerialNumberRules, type SerialNumberRule } from "../serialNumber";
import {
  AGENT_APP_PLAN_ENUM_COLORS,
  AGENT_APP_PLAN_ENUM_OPTION_KEYS,
} from "./agent-app-plan.constants";
import type {
  AgentAppPlanConditionRule,
  AgentAppPlanEnumOption,
  AgentAppPlanField,
  AgentAppPlanSerialNumber,
  AgentAppPlanWidgetBuildInput,
} from "./agent-app-plan.types";

export const normalizeAgentAppPlanEnumOptions = (
  options?: AgentAppPlanField["enumOptions"],
): AgentAppPlanEnumOption[] => (options || []).map(option => (
  typeof option === "string"
    ? { label: option.trim(), value: option.trim() }
    : { label: option.label.trim(), value: option.value.trim() }
));

const AGENT_APP_PLAN_RELATION_WIDGET_TYPES = new Set([
  "widget.form.treeSelect",
  "widget.form.treeMultipleSelect",
]);

const AGENT_APP_PLAN_DATE_WIDGET_TYPES = new Set([
  "widget.form.datePicker",
  "widget.form.dateRangePicker",
]);


const AGENT_APP_PLAN_DATE_EXTRA = {
  format: "YYYY-MM-DD",
  dateLocale: "zh-cn",
};

const buildEnumChoices = (field: AgentAppPlanField) => {
  const options = normalizeAgentAppPlanEnumOptions(field.enumOptions);
  if (field.widgetType === "widget.form.radioGroup") {
    return options.map((option, index) => ({
      label: option.label,
      value: option.value,
      id: `option-${index}`,
      color: AGENT_APP_PLAN_ENUM_COLORS[index % AGENT_APP_PLAN_ENUM_COLORS.length],
    }));
  }
  return options;
};

const AGENT_APP_PLAN_DEFAULT_WORD_RANGE_MAX = 1_000_000;

const resolveWordRange = (
  validation: AgentAppPlanField["validation"],
): [number, number] | undefined => {
  if (!validation) return undefined;
  const min = validation.minLength ?? (validation.maxLength !== undefined ? 0 : undefined);
  const max = validation.maxLength
    ?? (validation.minLength !== undefined ? AGENT_APP_PLAN_DEFAULT_WORD_RANGE_MAX : undefined);
  return min !== undefined && max !== undefined ? [min, max] : undefined;
};

const resolveNumberRange = (
  validation: AgentAppPlanField["validation"],
): [number, number] | undefined => {
  if (!validation) return undefined;
  const min = validation.min
    ?? (validation.max !== undefined ? Number.MIN_SAFE_INTEGER : undefined);
  const max = validation.max
    ?? (validation.min !== undefined ? Number.MAX_SAFE_INTEGER : undefined);
  return min !== undefined && max !== undefined ? [min, max] : undefined;
};

export type CompiledAgentAppPlanConditionRule = {
  logic: "AND" | "OR";
  conditions: Array<{
    uid: string;
    func: string;
    value: unknown;
  }>;
};

export const buildAgentAppPlanConditionRule = (input: {
  rule?: AgentAppPlanConditionRule;
  resolveWidgetId: (fieldKey: string) => string | undefined;
}): CompiledAgentAppPlanConditionRule | undefined => {
  const { rule, resolveWidgetId } = input;
  if (!rule?.conditions?.length) return undefined;
  return {
    logic: rule.logic,
    conditions: rule.conditions.map(condition => {
      const uid = resolveWidgetId(condition.fieldKey);
      if (!uid) {
        throw new Error(`条件规则引用的字段不存在：${condition.fieldKey}`);
      }
      return {
        uid,
        func: condition.func,
        value: condition.value ?? null,
      };
    }),
  };
};

export type CompiledAgentAppPlanQuickCompute = {
  
  fieldToken: string;
  aggregateType: "summation" | "average" | "maximum" | "minimum" | "count";
  dataFilter?: {
    logic: "AND" | "OR";
    conditions: Array<{
      uid: string;
      func: string;
      type: "FORM" | "CUSTOM";
      fieldType: "FORM" | "CUSTOM";
      value: unknown;
      comparisonUid?: string;
      fixedValue?: unknown;
    }>;
  };
};

export type BuildAgentAppPlanWidgetOptionsInput = {
  field: AgentAppPlanField;
  compiledFormula?: string;
  compiledQuickCompute?: CompiledAgentAppPlanQuickCompute;
  compiledRequiredRule?: CompiledAgentAppPlanConditionRule;
  sourceToken?: string;
};

export const buildAgentAppPlanWidgetOptions = (
  input: BuildAgentAppPlanWidgetOptionsInput,
): Record<string, unknown> => {
  const { field, compiledFormula, compiledQuickCompute, compiledRequiredRule, sourceToken } = input;
  const options: Record<string, unknown> = {};

  if (field.required) {
    options.required = true;
  }
  if (compiledRequiredRule) {
    options["required-mode"] = "condition";
    options["field-required"] = compiledRequiredRule;
  }
  if (field.unique === "form" || field.unique === "global") {
    options.unique = true;
  }
  if (field.unique === "global") {
    options["global-unique"] = true;
  }
  if (field.readonly) {
    options["readonly-mode"] = "on";
    options["is-readonly"] = true;
  }
  if (field.hidden) {
    options["is-hidden"] = true;
  }
  if (field.description) {
    options["show-description"] = field.description;
  }
  if (field.placeholder) {
    options.placeholder = field.placeholder;
  }
  if (field.defaultValue !== undefined) {
    options["default-value"] = field.defaultValue;
  }
  if (field.defaultValueType) {
    options["default-type"] = field.defaultValueType;
  }
  if (field.validation?.pattern) {
    options["validation-format"] = field.validation.pattern;
  }
  const wordRange = resolveWordRange(field.validation);
  if (wordRange) {
    options["word-count"] = true;
    options["word-count-range"] = wordRange;
  }
  const numberRange = resolveNumberRange(field.validation);
  if (numberRange) {
    options["number-range"] = true;
    options.range = numberRange;
  }
  if (field.enumOptions?.length) {
    const optionKey = AGENT_APP_PLAN_ENUM_OPTION_KEYS[field.widgetType];
    if (optionKey) {
      options[optionKey] = {
        options: buildEnumChoices(field),
        isColored: false,
      };
    }
  }
  if (field.source && AGENT_APP_PLAN_RELATION_WIDGET_TYPES.has(field.widgetType)) {
    options["select-choices-type"] = "from-table";
    options["form-data-sort-fields"] = null;
    options["form-data-sort-orderby"] = 1;
    if (sourceToken) {
      options["other-table-field"] = sourceToken;
    }
  }

  if (compiledFormula) {
    if (field.widgetType === "widget.form.autoCompute") {
      options["compute-formula"] = compiledFormula;
      options["compute-type"] = "formula";
    } else {
      options["default-type"] = "formula";
      options["default-formula"] = compiledFormula;
    }
  } else if (compiledQuickCompute) {
    options["compute-type"] = "quickCompute";
    options["other-table-field"] = compiledQuickCompute.fieldToken;
    options["aggregate-type"] = compiledQuickCompute.aggregateType;
    if (compiledQuickCompute.dataFilter) {
      options["data-filter"] = compiledQuickCompute.dataFilter;
    }
    options["result-format"] = "number";
    options["decimal"] = 2;
  }

  return options;
};

export const buildAgentAppPlanSerialNumberRules = (
  plan: AgentAppPlanSerialNumber,
  resolveFieldWidgetId: (fieldKey: string) => string | undefined,
): SerialNumberRule[] => {
  const rules: SerialNumberRule[] = [];
  if (plan.prefix) {
    rules.push({ type: "prefix", value: plan.prefix });
  }
  if (plan.date) {
    rules.push({ type: "date", value: { optionalFormat: plan.date } });
  }
  const fieldWidgetId = plan.field ? resolveFieldWidgetId(plan.field) : undefined;
  if (fieldWidgetId) {
    rules.push({ type: "field", value: fieldWidgetId });
  }
  
  if (plan.separator && rules.length) {
    rules.push({ type: "prefix", value: plan.separator });
  }
  rules.push({
    type: "counting",
    value: {
      digitLength: plan.digitLength ?? 5,
      digitFixed: plan.digitFixed ?? true,
      resetCycle: plan.resetCycle ?? "none",
      startValue: plan.startValue ?? 1,
    },
  });
  return rules;
};

export const buildAgentAppPlanFieldExtra = (input: {
  field: AgentAppPlanField;
  compiledFormula?: string;
  compiledQuickCompute?: CompiledAgentAppPlanQuickCompute;
  compiledRequiredRule?: CompiledAgentAppPlanConditionRule;
  serialNumberRules?: SerialNumberRule[];
}): Record<string, unknown> => {
  const {
    field,
    compiledFormula,
    compiledQuickCompute,
    compiledRequiredRule,
    serialNumberRules,
  } = input;
  const extra: Record<string, unknown> = {
    widgetType: field.widgetType,
    isUnique: field.unique === "form",
    isGlobalUnique: field.unique === "global",
    isRequired: Boolean(field.required),
    requiredMode: compiledRequiredRule
      ? "condition"
      : field.required
        ? "on"
        : "off",
    ...(compiledRequiredRule ? { requiredRule: compiledRequiredRule } : {}),
    isReadonly: Boolean(field.readonly),
    readonlyMode: field.readonly ? "on" : "off",
    isHidden: Boolean(field.hidden),
    resetOnCopy: false,
    isLinkForm: false,
    openFormType: "dialog",
  };

  
  if (field.widgetType === "widget.form.serialNumber") {
    extra.serialNumber = { rules: serialNumberRules?.length ? serialNumberRules : createDefaultSerialNumberRules() };
  }
  if (AGENT_APP_PLAN_DATE_WIDGET_TYPES.has(field.widgetType)) {
    Object.assign(extra, AGENT_APP_PLAN_DATE_EXTRA);
  }

  if (field.validation?.pattern) {
    extra.validationFormat = field.validation.pattern;
  }
  const wordRange = resolveWordRange(field.validation);
  if (wordRange) {
    extra.wordLimit = true;
    extra.wordRange = wordRange;
  }
  const numberRange = resolveNumberRange(field.validation);
  if (numberRange) {
    extra.numberRange = true;
    extra.range = numberRange;
  }

  if (field.defaultValueType) {
    extra.defaultValueType = field.defaultValueType;
  } else if (field.enumOptions?.length) {
    extra.choices = buildEnumChoices(field);
    extra.defaultValueType = "custom";
    extra.defaultValue = field.defaultValue ?? (field.widgetType === "widget.form.checkboxGroup" ? [] : null);
  } else if (field.defaultValue !== undefined) {
    extra.defaultValueType = "custom";
    extra.defaultValue = field.defaultValue;
  }
  if (compiledFormula) {
    extra.formula = compiledFormula;
  }
  
  if (field.widgetType === "widget.form.autoCompute" && compiledFormula) {
    extra.computeType = "formula";
    extra.isNumber = true;
    extra.decimalPlaces = 2;
  }
  if (field.widgetType === "widget.form.autoCompute" && compiledQuickCompute && !compiledFormula) {
    
    extra.computeType = "quickCompute";
    extra.otherTableFieldUID = compiledQuickCompute.fieldToken.split(".");
    extra.aggregateType = compiledQuickCompute.aggregateType;
    if (compiledQuickCompute.dataFilter) {
      extra.dataFilter = compiledQuickCompute.dataFilter;
    }
    extra.isNumber = true;
    extra.decimalPlaces = 2;
  }

  return extra;
};

export const buildAgentAppPlanWidget = (
  input: AgentAppPlanWidgetBuildInput,
): WidgetSoul => ({
  uid: input.uid,
  type: input.type,
  name: input.name,
  preventLockEvent: true,
  options: { ...(input.options || {}) } as WidgetSoul["options"],
  ...(input.children?.length ? { widgets: input.children } : {}),
});
