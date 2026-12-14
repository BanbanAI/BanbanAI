import { RuleFunc } from "@common/types/nocode";
import type { WidgetSoul } from "@common/types/project";
import { buildAgentAppPlanWidget } from "../agent-app-plan.widgetFactory";
import { AGENT_APP_PLAN_DASHBOARD_TABLE_DEFAULT_FIELDS } from "../agent-app-plan.constants";
import type {
  AgentAppPlanFilterRule,
  AgentAppPlanIssueCode,
  AgentDashboardAggregate,
  AgentDashboardChartBlock,
  AgentDashboardChartKind,
  AgentDashboardDimension,
  AgentDashboardFilterBlock,
  AgentDashboardFilterControl,
  AgentDashboardGroupBlock,
  AgentDashboardLayout,
  AgentDashboardMeasure,
  AgentDashboardMetricBlock,
  AgentDashboardPivotBlock,
  AgentDashboardSectionBlock,
  AgentDashboardTableBlock,
  AgentDashboardTextBlock,
  AgentDashboardTrendBlock,
  NormalizedAgentDashboardBlock,
} from "../agent-app-plan.types";
import {
  AGENT_DASHBOARD_AGGREGATE_SUMMARY,
  AGENT_DASHBOARD_BUCKET_SUMMARY,
  AGENT_DASHBOARD_SUPPORTED_CHART_KINDS,
  AGENT_DASHBOARD_VIEW_KEY_OPTION,
  getAgentDashboardCatalogEntry,
  getAgentDashboardChartCapability,
  resolveAgentDashboardChartWidgetType,
} from "./agent-dashboard.catalog";
import {
  isAgentDashboardFilterDefaultCompatible,
  resolveCurrencyUnit,
  resolveMetricCurrencyCode,
  resolveMetricFormat,
} from "./agent-dashboard.fidelity";
import { applyAgentDashboardWidgetSign } from "./agent-dashboard.sign";
import type { AgentDashboardThemeTokens } from "./agent-dashboard.theme";

export type AgentDashboardFieldRef = {
  connectionUID: string;
  tableUID: string;
  fieldUID: string;
  
  name?: string;
  dataType?: string;
  subType?: string;
  widgetType?: string;
};

export type AgentDashboardResolvedForm = {
  tableUID: string;
  
  connectionUID?: string;
};

export type AgentDashboardResolvedView = {
  key: string;
  columns?: readonly string[];
  hiddenColumns?: readonly string[];
  columnOrder?: readonly string[];
  filters?: AgentAppPlanFilterRule;
};

export type AgentDashboardRefResolver = {
  resolveForm(formKey: string): AgentDashboardResolvedForm | undefined;
  resolveField(formKey: string, fieldKey: string): AgentDashboardFieldRef | undefined;
  resolveView(formKey: string, viewKey: string): AgentDashboardResolvedView | undefined;
};

export type AgentDashboardLinkage = {
  
  targetUids: string[];
  
  linkageFields: Record<string, string[]>;
  
  filterFunc?: RuleFunc;
  
  fieldRef?: AgentDashboardFieldRef;
};

export type AgentDashboardFieldBinding = {
  fieldKey: string;
  ref: AgentDashboardFieldRef;
};

export type BuildAgentDashboardWidgetInput = {
  block: NormalizedAgentDashboardBlock;
  layout: AgentDashboardLayout;
  resolver: AgentDashboardRefResolver;
  linkage?: AgentDashboardLinkage;
  formName?: string;
  formFields?: AgentDashboardFieldBinding[];
  
  recordRef?: AgentDashboardFieldRef;
  theme?: AgentDashboardThemeTokens;
  
  children?: WidgetSoul[];
  
  fillRemainingHeight?: boolean;
};

export class AgentDashboardBuildError extends Error {
  readonly code: AgentAppPlanIssueCode;
  readonly details?: Record<string, unknown>;

  constructor(code: AgentAppPlanIssueCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AgentDashboardBuildError";
    this.code = code;
    this.details = details;
  }
}

const SUPPORTED_CHART_KIND_SET: ReadonlySet<AgentDashboardChartKind> = new Set(
  AGENT_DASHBOARD_SUPPORTED_CHART_KINDS,
);

const FILTER_FUNCS: Record<AgentDashboardFilterControl, RuleFunc> = {
  select: RuleFunc.EQUAL,
  multiSelect: RuleFunc.IN,
  dateRange: RuleFunc.TIME_BETWEEN,
  numberRange: RuleFunc.BETWEEN,
};


const MULTI_FILTER_FUNC_BY_FIELD: Record<string, RuleFunc> = {
  "widget.form.memberSelect": RuleFunc.CONTAIN_ANY,
  "widget.form.departmentSelect": RuleFunc.CONTAIN_ANY,
  "widget.form.checkboxGroup": RuleFunc.CONTAIN_ANY,
  "widget.form.tagInput": RuleFunc.CONTAIN_ANY,
  "widget.form.treeMultipleSelect": RuleFunc.CONTAIN_ANY,
};

export const resolveAgentDashboardFilterFunc = (
  control: AgentDashboardFilterControl,
  fieldWidgetType?: string,
): RuleFunc => {
  if (control !== "multiSelect") return FILTER_FUNCS[control];
  return (fieldWidgetType && MULTI_FILTER_FUNC_BY_FIELD[fieldWidgetType])
    || FILTER_FUNCS[control];
};

const AGGREGATE_LABELS: Record<AgentDashboardAggregate, string> = {
  sum: "合计",
  avg: "平均值",
  count: "计数",
  max: "最大值",
  min: "最小值",
  distinct: "去重计数",
};

const toFieldValue = (ref: AgentDashboardFieldRef, summary: string) => ({
  uid: [ref.connectionUID, ref.tableUID, ref.fieldUID],
  __opt_type: "field",
  summary,
});

const gridOptions = (layout: AgentDashboardLayout) => ({
  "grid-left": layout.x,
  "grid-top": layout.y,
  "grid-width": layout.w,
  "grid-height": layout.h,
});

const summaryOf = (measure: AgentDashboardMeasure): string => (
  AGENT_DASHBOARD_AGGREGATE_SUMMARY[measure.aggregate]
);

const resolveForm = (
  block: { key: string; formKey?: string },
  resolver: AgentDashboardRefResolver,
): AgentDashboardResolvedForm => {
  if (!block.formKey) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_SOURCE_REQUIRED",
      `块 "${block.key}" 缺少 formKey`,
    );
  }
  const form = resolver.resolveForm(block.formKey);
  if (!form) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_SOURCE_REQUIRED",
      `块 "${block.key}" 引用的表单不存在: ${block.formKey}`,
      { blockKey: block.key, formKey: block.formKey },
    );
  }
  return form;
};

const resolveField = (
  formKey: string,
  fieldKey: string,
  resolver: AgentDashboardRefResolver,
): AgentDashboardFieldRef => {
  const ref = resolver.resolveField(formKey, fieldKey);
  if (!ref) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FIELD_NOT_FOUND",
      `字段不在表单内: ${formKey}.${fieldKey}`,
      { formKey, fieldKey },
    );
  }
  return ref;
};

type DashboardViewBoundBlock = {
  key: string;
  formKey: string;
  viewKey?: string;
};

const resolveView = (
  block: DashboardViewBoundBlock,
  viewKey: string,
  resolver: AgentDashboardRefResolver,
): AgentDashboardResolvedView => {
  const view = resolver.resolveView(block.formKey, viewKey);
  if (!view) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_VIEW_NOT_FOUND",
      `视图不在表单内: ${block.formKey}.${viewKey}`,
      { blockKey: block.key, formKey: block.formKey, viewKey },
    );
  }
  return view;
};


const buildViewOptions = (
  block: DashboardViewBoundBlock,
  input: BuildAgentDashboardWidgetInput,
  filterOptionKey: "pre-fields-filter-conditions" | "data-filter-rule",
  resolvedView?: AgentDashboardResolvedView,
): Record<string, unknown> => {
  if (!block.viewKey) return {};
  const view = resolvedView ?? resolveView(block, block.viewKey, input.resolver);
  const options: Record<string, unknown> = {
    [AGENT_DASHBOARD_VIEW_KEY_OPTION]: block.viewKey,
  };
  const rule = view.filters;
  if (!rule?.conditions?.length) return options;
  options[filterOptionKey] = {
    logic: rule.logic,
    conditions: rule.conditions.map(condition => {
      const ref = resolveField(block.formKey, condition.fieldKey, input.resolver);
      return {
        uid: ref.fieldUID,
        func: condition.func,
        ...(condition.value !== undefined ? { value: condition.value } : {}),
      };
    }),
  };
  return options;
};

const defaultTableFieldRefs = (
  input: BuildAgentDashboardWidgetInput,
): AgentDashboardFieldRef[] => (
  (input.formFields || [])
    .slice(0, AGENT_APP_PLAN_DASHBOARD_TABLE_DEFAULT_FIELDS)
    .map(field => field.ref)
);

const resolveViewTableFieldRefs = (
  block: AgentDashboardTableBlock,
  input: BuildAgentDashboardWidgetInput,
  view: AgentDashboardResolvedView | undefined,
): AgentDashboardFieldRef[] => {
  if (block.fields?.length) {
    return block.fields.map(fieldKey => resolveField(block.formKey, fieldKey, input.resolver));
  }
  if (!view) return defaultTableFieldRefs(input);
  const allKeys = (input.formFields || []).map(field => field.fieldKey);
  const visible = view.columns?.length ? [...view.columns] : allKeys;
  const hidden = new Set(view.hiddenColumns || []);
  const order = [...(view.columnOrder || [])];
  const keys = [...order, ...visible.filter(key => !order.includes(key))]
    .filter((key, index, list) => list.indexOf(key) === index)
    .filter(key => visible.includes(key) && !hidden.has(key));
  return keys.length
    ? keys.map(fieldKey => resolveField(block.formKey, fieldKey, input.resolver))
    : defaultTableFieldRefs(input);
};

const buildTableViewMeta = (
  block: AgentDashboardTableBlock,
  view: AgentDashboardResolvedView | undefined,
  fieldRefs: AgentDashboardFieldRef[],
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  const meta: Record<string, unknown> = {};
  if (!block.fields?.length && view?.columnOrder?.length) {
    meta.columnOrders = {
      __root__: Object.fromEntries(fieldRefs.map((ref, index) => [ref.fieldUID, index])),
    };
  }
  if (block.sort?.length) {
    meta.sort = block.sort.map(item => ({
      field: resolveField(block.formKey, item.fieldKey, input.resolver).fieldUID,
      value: item.order === "desc" ? -1 : 1,
    }));
  }
  return Object.keys(meta).length ? { "table-view-meta": meta } : {};
};

const dimensionValue = (
  formKey: string,
  dimension: AgentDashboardDimension,
  resolver: AgentDashboardRefResolver,
) => toFieldValue(
  resolveField(formKey, dimension.fieldKey, resolver),
  dimension.bucket ? AGENT_DASHBOARD_BUCKET_SUMMARY[dimension.bucket] : "",
);

const resolveMeasureField = (input: {
  formKey: string;
  measure: AgentDashboardMeasure;
  resolver: AgentDashboardRefResolver;
  formFields?: AgentDashboardFieldBinding[];
  recordRef?: AgentDashboardFieldRef;
}): AgentDashboardFieldRef => {
  const { formKey, measure, resolver, formFields, recordRef } = input;
  if (measure.fieldKey) {
    return resolveField(formKey, measure.fieldKey, resolver);
  }
  
  if (measure.aggregate === "count" && recordRef) {
    return recordRef;
  }
  const fallback = formFields?.[0]?.ref;
  if (measure.aggregate === "count" && fallback) {
    return fallback;
  }
  throw new AgentDashboardBuildError(
    "PLAN_DASHBOARD_FIELD_NOT_FOUND",
    `度量缺少字段: ${measure.aggregate}`,
    { formKey, aggregate: measure.aggregate },
  );
};


const resolveMeasureLabel = (measure: AgentDashboardMeasure): string | undefined => (
  measure.label || (measure.fieldKey ? undefined : "记录数")
);


const METRIC_UNIT_FONT = { family: "sans-serif", size: 30, color: "#000000" };

const buildMetricFormatOptions = (block: AgentDashboardMetricBlock): Record<string, unknown> => {
  const format = resolveMetricFormat(block);
  if (!format) return {};
  if (format === "percent") {
    return {
      "percentage-format": "percent",
      "unit-text": "%",
      "unit-font": METRIC_UNIT_FONT,
    };
  }
  const options: Record<string, unknown> = { "comma-display": true };
  if (format === "currency") {
    const unit = resolveCurrencyUnit(resolveMetricCurrencyCode(block));
    if (unit) {
      options["unit-text"] = unit;
      options["unit-position"] = "prefix";
      options["unit-font"] = METRIC_UNIT_FONT;
    }
  }
  return options;
};

const buildMetricOptions = (
  block: AgentDashboardMetricBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  resolveForm(block, input.resolver);
  const ref = resolveMeasureField({
    formKey: block.formKey,
    measure: block.value,
    resolver: input.resolver,
    formFields: input.formFields,
    recordRef: input.recordRef,
  });
  return {
    "axis-value": [toFieldValue(ref, summaryOf(block.value))],
    
    "font-spacing": 0,
    ...buildMetricFormatOptions(block),
    ...buildViewOptions(block, input, "pre-fields-filter-conditions"),
  };
};


const buildChartSortOptions = (
  block: AgentDashboardChartBlock,
  input: BuildAgentDashboardWidgetInput,
  dimension: AgentDashboardDimension,
): Record<string, unknown> => {
  if (!block.sort) {
    
    if (!dimension.bucket) return {};
    const ref = resolveField(block.formKey, dimension.fieldKey, input.resolver);
    return {
      "fields-data-sort-fields": ref.fieldUID,
      "fields-data-sort-orderby": 1,
    };
  }
  const index = block.sort.index ?? 0;
  const ref = block.sort.by === "dimension"
    ? resolveField(block.formKey, dimension.fieldKey, input.resolver)
    : resolveMeasureField({
      formKey: block.formKey,
      measure: block.measures[index],
      resolver: input.resolver,
      formFields: input.formFields,
      recordRef: input.recordRef,
    });
  return {
    "fields-data-sort-fields": ref.fieldUID,
    "fields-data-sort-orderby": block.sort.order === "desc" ? -1 : 1,
  };
};


const buildTrendOptions = (
  block: AgentDashboardTrendBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  resolveForm(block, input.resolver);
  const measure = block.value;
  const ref = resolveMeasureField({
    formKey: block.formKey,
    measure,
    resolver: input.resolver,
    formFields: input.formFields,
    recordRef: input.recordRef,
  });
  const format = measure.format ?? block.format;
  const options: Record<string, unknown> = {
    "axis-value": [toFieldValue(ref, summaryOf(measure))],
    "trend-data-format": format === "percent" ? "percent" : "normal",
  };
  if (format === "currency") {
    const unit = resolveCurrencyUnit(measure.currencyCode ?? block.currencyCode);
    if (unit) {
      
      options.unit = true;
      options["unit-text"] = unit;
      options["unit-font"] = { family: "sans-serif", size: 20, color: "#000000" };
    }
  }
  return {
    ...options,
    ...buildViewOptions(block, input, "pre-fields-filter-conditions"),
  };
};


const pivotFieldValue = (
  ref: AgentDashboardFieldRef,
  summary: string,
  label?: string,
) => ({
  uid: [ref.connectionUID, ref.tableUID, ref.fieldUID],
  __opt_type: "field",
  ...(summary ? { summary } : {}),
  ...(label ? { alias: label } : {}),
});

const buildPivotDimensionValue = (
  formKey: string,
  dimension: AgentDashboardDimension,
  resolver: AgentDashboardRefResolver,
) => pivotFieldValue(
  resolveField(formKey, dimension.fieldKey, resolver),
  dimension.bucket ? AGENT_DASHBOARD_BUCKET_SUMMARY[dimension.bucket] : "",
  dimension.label,
);

const buildPivotOptions = (
  block: AgentDashboardPivotBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  resolveForm(block, input.resolver);
  const pivotDimension = (dimension: AgentDashboardDimension) => (
    buildPivotDimensionValue(block.formKey, dimension, input.resolver)
  );
  const indicatorValue = (measure: AgentDashboardMeasure) => pivotFieldValue(
    resolveMeasureField({
      formKey: block.formKey,
      measure,
      resolver: input.resolver,
      formFields: input.formFields,
      recordRef: input.recordRef,
    }),
    summaryOf(measure),
    resolveMeasureLabel(measure),
  );
  return {
    "row-fields": block.rows.map(pivotDimension),
    "column-fields": block.columns.map(pivotDimension),
    "indicator-fields": block.indicators.map(indicatorValue),
    ...buildViewOptions(block, input, "pre-fields-filter-conditions"),
  };
};


const buildChartFieldAliases = (
  block: AgentDashboardChartBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, string> => {
  const aliases: Record<string, string> = {};
  block.measures.forEach((measure) => {
    const label = resolveMeasureLabel(measure);
    if (!label) return;
    const ref = resolveMeasureField({
      formKey: block.formKey,
      measure,
      resolver: input.resolver,
      formFields: input.formFields,
      recordRef: input.recordRef,
    });
    aliases[[ref.connectionUID, ref.tableUID, ref.fieldUID].join("|")] = label;
  });
  return aliases;
};

const GAUGE_VALUE_FONT = {
  family: "sans-serif",
  size: 18,
  color: "#0F172A",
  bold: false,
  italic: false,
  underline: false,
  "line-through": false,
};

const GAUGE_NAME_FONT = { ...GAUGE_VALUE_FONT, size: 12 };

const buildChartOptions = (
  block: AgentDashboardChartBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  if (!SUPPORTED_CHART_KIND_SET.has(block.chart)) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_CHART_KIND_UNSUPPORTED",
      `图表类型暂未支持: ${block.chart}`,
      { blockKey: block.key, chart: block.chart },
    );
  }
  const capability = getAgentDashboardChartCapability(block.chart);

  resolveForm(block, input.resolver);
  const viewOptions = buildViewOptions(block, input, "pre-fields-filter-conditions");
  const measure = block.measures[0];
  if (!measure) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_MEASURE_MISSING",
      `图表缺少度量: ${block.key}`,
      { blockKey: block.key, chart: block.chart },
    );
  }

  const resolveMeasureValue = (item: AgentDashboardMeasure) => toFieldValue(
    resolveMeasureField({
      formKey: block.formKey,
      measure: item,
      resolver: input.resolver,
      formFields: input.formFields,
      recordRef: input.recordRef,
    }),
    summaryOf(item),
  );

  if (capability.family === "value") {
    
    const readoutColor = input.theme?.text ?? "#0F172A";
    return {
      "axis-value": [resolveMeasureValue(measure)],
      "text-value": true,
      "text-value-font": { ...GAUGE_VALUE_FONT, color: readoutColor },
      "text-name-font": { ...GAUGE_NAME_FONT, color: readoutColor },
      ...viewOptions,
    };
  }

  const dimension = block.dimensions[0];
  if (!dimension) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_DIMENSION_MISSING",
      `图表缺少维度: ${block.key}`,
      { blockKey: block.key, chart: block.chart },
    );
  }

  const chartStyleOptions: Record<string, unknown> = {};
  if (capability.legend) {
    
    const showLegend = block.showLegend ?? (capability.family === "category" ? true : undefined);
    if (showLegend !== undefined) {
      chartStyleOptions.legend = showLegend;
    }
  }
  if (block.showLabel !== undefined && capability.label) {
    chartStyleOptions.label = block.showLabel;
  }
  const chartSortOptions = block.sort && capability.sort
    ? buildChartSortOptions(block, input, dimension)
    : {};
  const fieldAliases = buildChartFieldAliases(block, input);
  const chartAliasOptions = Object.keys(fieldAliases).length
    ? { "field-alias": fieldAliases }
    : {};

  if (capability.family === "category") {
    return {
      "axis-category": [dimensionValue(block.formKey, dimension, input.resolver)],
      "axis-value": [resolveMeasureValue(measure)],
      ...chartStyleOptions,
      ...chartSortOptions,
      ...chartAliasOptions,
      ...viewOptions,
    };
  }

  const options: Record<string, unknown> = {
    "axis-x": [dimensionValue(block.formKey, dimension, input.resolver)],
    "axis-y": block.measures.map(resolveMeasureValue),
    ...chartStyleOptions,
    ...chartSortOptions,
    ...chartAliasOptions,
    ...viewOptions,
  };
  if (capability.seriesBy && block.seriesBy) {
    options["axis-group"] = [
      toFieldValue(resolveField(block.formKey, block.seriesBy, input.resolver), ""),
    ];
  }
  return options;
};

const buildTableOptions = (
  block: AgentDashboardTableBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  const form = resolveForm(block, input.resolver);
  const view = block.viewKey
    ? resolveView(block, block.viewKey, input.resolver)
    : undefined;
  const fieldRefs = resolveViewTableFieldRefs(block, input, view);
  const connectionUID = form.connectionUID ?? fieldRefs[0]?.connectionUID;
  if (!connectionUID) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_SOURCE_REQUIRED",
      `明细表缺少数据源连接: ${block.key}`,
      { blockKey: block.key, formKey: block.formKey },
    );
  }

  const options: Record<string, unknown> = {
    "form-table": [{
      uid: [connectionUID, form.tableUID],
      __opt_type: "table",
    }],
    showFields: fieldRefs.map(ref => ref.fieldUID),
    "show-fields-locked": true,
    "enable-top-limit": block.limit !== undefined,
    ...buildTableViewMeta(block, view, fieldRefs, input),
    ...buildViewOptions(block, input, "data-filter-rule", view),
  };
  if (block.limit !== undefined) {
    options["top-limit"] = block.limit;
  }
  if (block.showIndex !== undefined) {
    options["show-index"] = block.showIndex;
  }
  if (block.exportable !== undefined) {
    options["show-export-button"] = block.exportable;
  }
  return options;
};

const isPair = (value: unknown, kind: "string" | "number"): boolean => (
  Array.isArray(value)
  && value.length === 2
  && value.every(item => typeof item === kind)
);

const buildFilterDefaultOptions = (
  block: AgentDashboardFilterBlock,
): Record<string, unknown> => {
  if (block.defaultValue === undefined) return {};
  if (!isAgentDashboardFilterDefaultCompatible(block)) return {};
  const value = block.defaultValue;
  if (block.control === "select") {
    return { "relationship-default-option-value-single": value };
  }
  if (block.control === "multiSelect") {
    return { "relationship-default-option-value-multiple": value };
  }
  if (block.control === "dateRange" && isPair(value, "string")) {
    const [start, end] = value as [string, string];
    return {
      "relationship-default-option-value-range-date-v1": start,
      "relationship-default-option-value-range-date-v2": end,
    };
  }
  if (block.control === "numberRange" && isPair(value, "number")) {
    const [start, end] = value as [number, number];
    return {
      "relationship-default-option-value-range-number-v1": start,
      "relationship-default-option-value-range-number-v2": end,
    };
  }
  return {};
};

const buildFilterOptions = (
  block: AgentDashboardFilterBlock,
  linkage?: AgentDashboardLinkage,
): Record<string, unknown> => {
  if (!linkage || !linkage.targetUids.length) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
      `筛选块缺少联动目标: ${block.key}`,
      { blockKey: block.key },
    );
  }

  return {
    "linkage-out": true,
    "linkage-elements": linkage.targetUids.map(uid => [uid]),
    "relationship-field": {
      linkageWidgets: [...linkage.targetUids],
      linkageFields: Object.fromEntries(
        Object.entries(linkage.linkageFields).map(([fieldUID, uids]) => [fieldUID, [...uids]]),
      ),
    },
    "relationship-filter-func": linkage.filterFunc ?? FILTER_FUNCS[block.control],
    ...buildFilterDefaultOptions(block),
  };
};

const DASHBOARD_TEXT_FONT = {
  size: 20,
  color: "#111111",
};


const buildTextOptions = (block: AgentDashboardTextBlock): Record<string, unknown> => ({
  text: block.content,
  ...(block.align ? { "text-position": block.align } : {}),
  "text-font": { ...DASHBOARD_TEXT_FONT },
});

const DASHBOARD_SECTION_FONT = {
  family: "sans-serif",
  size: 24,
  color: "#111111",
  bold: true,
  italic: false,
  underline: false,
  "line-through": false,
};


const buildSectionOptions = (block: AgentDashboardSectionBlock): Record<string, unknown> => ({
  text: block.title,
  "text-position": "left",
  "text-font": { ...DASHBOARD_SECTION_FONT },
  "agent-dashboard-section": true,
});

const buildGroupOptions = (): Record<string, unknown> => ({
  "container-layout": "static",
});

const DASHBOARD_CARD_TITLE_FONT = {
  family: "sans-serif",
  size: 14,
  color: "#111111",
};


const buildMetricTitleOptions = (
  block: AgentDashboardMetricBlock,
): Record<string, unknown> => (
  block.title
    ? {
      "card-title": true,
      "card-title-text": block.title,
      "card-title-font": { ...DASHBOARD_CARD_TITLE_FONT },
    }
    : {}
);

const buildTitleOptions = (
  block: NormalizedAgentDashboardBlock,
  input: BuildAgentDashboardWidgetInput,
): Record<string, unknown> => {
  if (block.type === "text" || block.type === "section") return {};
  if (block.type === "metric") return buildMetricTitleOptions(block);
  if (block.type === "filter") {
    const title = block.title || input.linkage?.fieldRef?.name;
    return title
      ? { "custom-widget-title": true, "custom-widget-title-text": title }
      : { "custom-widget-title": false };
  }
  return block.title
    ? { "widget-title": true, "widget-title-text": block.title }
    : {};
};

const DASHBOARD_TITLE_FONT = {
  family: "sans-serif",
  size: 14,
  color: "#111111",
  bold: false,
  italic: false,
  underline: false,
  "line-through": false,
};

const DASHBOARD_METRIC_FONT = {
  family: "sans-serif",
  size: 30,
  color: "#000000",
};


const buildThemeOptions = (
  block: NormalizedAgentDashboardBlock,
  input: BuildAgentDashboardWidgetInput,
  baseOptions: Record<string, unknown>,
): Record<string, unknown> => {
  const theme = input.theme;
  if (!theme) return {};
  const options: Record<string, unknown> = {};
  if (theme.surface) options["background-color"] = theme.surface;

  if (block.type === "text") {
    if (theme.text) options["text-font"] = { ...DASHBOARD_TEXT_FONT, color: theme.text };
    return options;
  }
  if (block.type === "section") {
    options["text-font"] = {
      ...DASHBOARD_SECTION_FONT,
      ...(theme.text ? { color: theme.text } : {}),
      ...(theme.titleSize ? { size: theme.titleSize } : {}),
    };
    return options;
  }

  if (block.type === "metric") {
    if (block.title && (theme.text || theme.titleSize)) {
      options["card-title-font"] = {
        ...DASHBOARD_CARD_TITLE_FONT,
        ...(theme.text ? { color: theme.text } : {}),
        ...(theme.titleSize ? { size: theme.titleSize } : {}),
      };
    }
    if (theme.text) {
      options.font = { ...DASHBOARD_METRIC_FONT, color: theme.text };
      if (baseOptions["unit-text"]) {
        options["unit-font"] = { ...METRIC_UNIT_FONT, color: theme.text };
      }
    }
    return options;
  }

  const title = block.type === "filter"
    ? block.title || input.linkage?.fieldRef?.name
    : block.title;
  if (title && (theme.text || theme.titleSize)) {
    if (block.type === "filter") {
      
      options["custom-widget-font"] = {
        ...DASHBOARD_TITLE_FONT,
        ...(theme.text ? { color: theme.text } : {}),
      };
    } else {
      options["widget-font"] = {
        ...DASHBOARD_TITLE_FONT,
        ...(theme.text ? { color: theme.text } : {}),
        ...(theme.titleSize ? { size: theme.titleSize } : {}),
      };
    }
  }

  return options;
};

const describeMeasure = (measure: AgentDashboardMeasure): string => {
  if (measure.label) return measure.label;
  if (!measure.fieldKey) return "记录数";
  return `${measure.fieldKey}${AGGREGATE_LABELS[measure.aggregate]}`;
};

const describeDimension = (dimension: AgentDashboardDimension): string => (
  dimension.label || dimension.fieldKey
);

const resolveWidgetName = (
  block: NormalizedAgentDashboardBlock,
  input: BuildAgentDashboardWidgetInput,
): string => {
  if (block.title) return block.title;
  switch (block.type) {
    case "metric":
      return describeMeasure(block.value);
    case "trend":
      return describeMeasure(block.value);
    case "chart":
      return block.dimensions[0]
        ? `${describeDimension(block.dimensions[0])} · ${describeMeasure(block.measures[0])}`
        : "图表";
    case "table":
      return input.formName || "数据明细";
    case "pivot": {
      const axes = [...block.rows.slice(0, 1), ...block.columns.slice(0, 1)]
        .map(describeDimension);
      return axes.length
        ? `${axes.join(" × ")} · ${describeMeasure(block.indicators[0])}`
        : "透视表";
    }
    case "filter":
      return "筛选";
    case "text":
      return "文本";
    case "section":
      return block.title;
    case "group":
      return "分组";
    default:
      return "看板组件";
  }
};


export const buildAgentDashboardWidget = (
  input: BuildAgentDashboardWidgetInput,
): WidgetSoul => {
  const { block, layout } = input;
  const entry = getAgentDashboardCatalogEntry(block);
  const widgetType = block.type === "chart"
    ? resolveAgentDashboardChartWidgetType(block.chart, block.stack)
    : entry.widgetType;

  let options: Record<string, unknown>;
  switch (block.type) {
    case "metric":
      options = buildMetricOptions(block, input);
      break;
    case "trend":
      options = buildTrendOptions(block, input);
      break;
    case "chart":
      options = buildChartOptions(block, input);
      break;
    case "table":
      options = buildTableOptions(block, input);
      break;
    case "pivot":
      options = buildPivotOptions(block, input);
      break;
    case "filter":
      options = buildFilterOptions(block, input.linkage);
      break;
    case "text":
      options = buildTextOptions(block);
      break;
    case "section":
      options = buildSectionOptions(block);
      break;
    case "group":
      options = buildGroupOptions();
      break;
    default:
      throw new AgentDashboardBuildError(
        "PLAN_DASHBOARD_BLOCK_TYPE_UNKNOWN",
        `未知块类型: ${(block as { type: string }).type}`,
        { blockKey: (block as { key: string }).key },
      );
  }

  const widget = buildAgentAppPlanWidget({
    uid: block.widgetUid,
    type: widgetType,
    name: resolveWidgetName(block, input),
    options: {
      ...options,
      ...buildTitleOptions(block, input),
      ...buildThemeOptions(block, input, options),
      ...gridOptions(layout),
      ...(input.fillRemainingHeight ? { "fill-remaining-height": true } : {}),
    },
    ...(input.children?.length ? { children: input.children } : {}),
  });
  widget.aiBlueprintBinding = {
    kind: "board-blueprint",
    blockKey: block.key,
    componentType: widgetType,
  };
  return applyAgentDashboardWidgetSign(widget);
};
