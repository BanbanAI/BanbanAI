import type {
  AgentDashboardAggregate,
  AgentDashboardBlockType,
  AgentDashboardBucket,
  AgentDashboardChartKind,
} from "../agent-app-plan.types";

export type AgentDashboardCatalogSize = {
  w: number;
  h: number;
};


export type AgentDashboardCatalogEntry = {
  blockType: AgentDashboardBlockType;
  chart?: AgentDashboardChartKind;
  widgetType: string;
  defaultSize: AgentDashboardCatalogSize;
  minSize: AgentDashboardCatalogSize;
  sourceFile: string;
  optionSourceFiles?: readonly string[];
  optionKeys: readonly string[];
};

export const AGENT_DASHBOARD_CHART_WIDGET_TYPES: Record<AgentDashboardChartKind, string> = {
  column: "widget.echarts.column",
  bar: "widget.echarts.bar",
  line: "widget.echarts.line",
  area: "widget.echarts.area",
  pie: "widget.echarts.pie",
  donut: "widget.echarts.donut",
  funnel: "widget.echarts.funnel",
  gauge: "widget.echarts.gauge",
  radar: "widget.echarts.radar",
  scatter: "widget.echarts.scatter",
};


export const AGENT_DASHBOARD_VIEW_KEY_OPTION = "agent-dashboard-view-key";


export const AGENT_DASHBOARD_STACK_WIDGET_TYPES: Partial<Record<AgentDashboardChartKind, string>> = {
  column: "widget.echarts.column-stack",
  bar: "widget.echarts.bar-stack",
  area: "widget.echarts.area-stack",
};


export type AgentDashboardChartOptionFamily = "axis" | "category" | "value";

export type AgentDashboardChartCapability = {
  family: AgentDashboardChartOptionFamily;
  dimensions: { min: number; max: number };
  measures: { min: number; max: number };
  seriesBy: boolean;
  stack: boolean;
  sort: boolean;
  legend: boolean;
  label: boolean;
};


export const AGENT_DASHBOARD_CHART_CAPABILITIES: Record<
  AgentDashboardChartKind,
  AgentDashboardChartCapability
> = {
  column: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: true, stack: true, sort: true, legend: true, label: true },
  bar: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: true, stack: true, sort: true, legend: true, label: true },
  line: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: true, stack: false, sort: true, legend: true, label: true },
  area: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: true, stack: true, sort: true, legend: true, label: true },
  pie: { family: "category", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 1 }, seriesBy: false, stack: false, sort: true, legend: true, label: true },
  donut: { family: "category", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 1 }, seriesBy: false, stack: false, sort: true, legend: true, label: true },
  funnel: { family: "category", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 1 }, seriesBy: false, stack: false, sort: false, legend: false, label: true },
  scatter: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: true, stack: false, sort: true, legend: false, label: true },
  radar: { family: "axis", dimensions: { min: 1, max: 1 }, measures: { min: 1, max: 5 }, seriesBy: false, stack: false, sort: false, legend: true, label: false },
  gauge: { family: "value", dimensions: { min: 0, max: 0 }, measures: { min: 1, max: 1 }, seriesBy: false, stack: false, sort: false, legend: false, label: false },
};

export const getAgentDashboardChartCapability = (
  chart: AgentDashboardChartKind,
): AgentDashboardChartCapability => AGENT_DASHBOARD_CHART_CAPABILITIES[chart];


export const AGENT_DASHBOARD_BUCKET_SUMMARY: Record<AgentDashboardBucket, string> = {
  day: "year-month-day",
  week: "year-week",
  month: "year-month",
  quarter: "year-quarter",
  year: "year",
};

export const AGENT_DASHBOARD_BUCKET_BY_SUMMARY = Object.fromEntries(
  Object.entries(AGENT_DASHBOARD_BUCKET_SUMMARY).map(([bucket, summary]) => [summary, bucket]),
) as Partial<Record<string, AgentDashboardBucket>>;

export const resolveAgentDashboardChartWidgetType = (
  chart: AgentDashboardChartKind,
  stack?: boolean,
): string => (stack ? AGENT_DASHBOARD_STACK_WIDGET_TYPES[chart] : undefined)
  ?? AGENT_DASHBOARD_CHART_WIDGET_TYPES[chart];

const STACK_CHART_BY_WIDGET_TYPE = new Map<string, AgentDashboardChartKind>(
  Object.entries(AGENT_DASHBOARD_STACK_WIDGET_TYPES)
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([chart, widgetType]) => [widgetType, chart as AgentDashboardChartKind]),
);

export const readAgentDashboardStackChartKind = (
  widgetType: string,
): AgentDashboardChartKind | undefined => STACK_CHART_BY_WIDGET_TYPE.get(widgetType);


export const AGENT_DASHBOARD_SUPPORTED_BLOCK_TYPES = [
  "metric",
  "trend",
  "chart",
  "table",
  "pivot",
  "filter",
  "text",
  "section",
  "group",
] as const satisfies readonly AgentDashboardBlockType[];

export const AGENT_DASHBOARD_SUPPORTED_CHART_KINDS = [
  "column",
  "bar",
  "line",
  "area",
  "pie",
  "donut",
  "funnel",
  "scatter",
  "radar",
  "gauge",
] as const satisfies readonly AgentDashboardChartKind[];

const ECHARTS_AXIS_SOURCE = "src/renderer/widgets/echarts/axis/axis.ts";
const ECHARTS_COLUMN_SOURCE = "src/renderer/widgets/echarts/column/column.ts";
const ECHARTS_LINE_SOURCE = "src/renderer/widgets/echarts/line/line.ts";
const ECHARTS_PIE_SOURCE = "src/renderer/widgets/echarts/pie/pie.ts";

const AXIS_OPTION_KEYS = ["axis-x", "axis-y", "axis-group"] as const;
const CATEGORY_OPTION_KEYS = ["axis-category", "axis-value"] as const;

const CHART_SORT_OPTION_KEYS = [
  "fields-data-sort-fields",
  "fields-data-sort-orderby",
] as const;
const CHART_STYLE_OPTION_KEYS = [
  "legend",
  "label",
  "widget-title",
  "widget-title-text",
  "field-alias",
] as const;
const GENERIC_WIDGET_SOURCE = "src/renderer/b2/controllers/widget.ts";
const GENERIC_ELEMENT_SOURCE = "src/renderer/b2/controllers/element.ts";
const ECHARTS_BASE_SOURCE = "src/renderer/widgets/echarts/basic/echarts.ts";

const chartEntry = (
  chart: AgentDashboardChartKind,
  sourceFile: string,
  optionKeys: readonly string[],
  optionSourceFiles?: readonly string[],
): AgentDashboardCatalogEntry => ({
  blockType: "chart",
  chart,
  widgetType: AGENT_DASHBOARD_CHART_WIDGET_TYPES[chart],
  defaultSize: { w: 30, h: 25 },
  minSize: { w: 15, h: 15 },
  sourceFile,
  optionSourceFiles,
  optionKeys: [...optionKeys, "pre-fields-filter-conditions"],
});

export const AGENT_DASHBOARD_CATALOG: readonly AgentDashboardCatalogEntry[] = [
  {
    blockType: "metric",
    widgetType: "widget.basic.card-v2",
    defaultSize: { w: 15, h: 10 },
    minSize: { w: 15, h: 6 },
    sourceFile: "src/renderer/widgets/basic/cardV2/cardV2.ts",
    optionSourceFiles: [GENERIC_WIDGET_SOURCE],
    optionKeys: [
      "axis-value",
      "comma-display",
      "percentage-format",
      "unit-text",
      "unit-font",
      "card-title",
      "card-title-text",
      "card-title-font",
      "font-spacing",
      "widget-title",
      "widget-title-text",
      "pre-fields-filter-conditions",
    ],
  },
  {
    blockType: "trend",
    widgetType: "widget.basic.trend",
    defaultSize: { w: 15, h: 10 },
    minSize: { w: 15, h: 6 },
    sourceFile: "src/renderer/widgets/basic/trend/trend.ts",
    optionSourceFiles: [GENERIC_WIDGET_SOURCE],
    optionKeys: [
      "axis-value",
      "trend-data-format",
      "unit",
      "unit-text",
      "unit-font",
      "widget-title",
      "widget-title-text",
      "pre-fields-filter-conditions",
    ],
  },
  chartEntry("column", ECHARTS_COLUMN_SOURCE, [
    ...AXIS_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_AXIS_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("bar", "src/renderer/widgets/echarts/bar/bar.ts", [
    ...AXIS_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_COLUMN_SOURCE,
    ECHARTS_AXIS_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("line", ECHARTS_LINE_SOURCE, [
    ...AXIS_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_AXIS_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("area", "src/renderer/widgets/echarts/area/area.ts", [
    ...AXIS_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_LINE_SOURCE,
    ECHARTS_AXIS_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("pie", ECHARTS_PIE_SOURCE, [
    ...CATEGORY_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("donut", "src/renderer/widgets/echarts/donut/donut.ts", [
    ...CATEGORY_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    ...CHART_STYLE_OPTION_KEYS,
  ], [
    ECHARTS_PIE_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("funnel", "src/renderer/widgets/echarts/funnel/funnel.ts", [
    ...CATEGORY_OPTION_KEYS,
    "label",
    "widget-title",
    "widget-title-text",
    "field-alias",
  ], [
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("gauge", "src/renderer/widgets/echarts/gauge/gauge.ts", [
    "axis-value",
    "text-value",
    "text-value-font",
    "text-name-font",
  ], [
    GENERIC_WIDGET_SOURCE,
  ]),
  chartEntry("radar", "src/renderer/widgets/echarts/radar/radar.ts", [
    "axis-x",
    "axis-y",
    "legend",
    "widget-title",
    "widget-title-text",
    "field-alias",
  ], [
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  chartEntry("scatter", "src/renderer/widgets/echarts/scatter/scatter.ts", [
    ...AXIS_OPTION_KEYS,
    ...CHART_SORT_OPTION_KEYS,
    "label",
    "widget-title",
    "widget-title-text",
    "field-alias",
  ], [
    ECHARTS_AXIS_SOURCE,
    ECHARTS_BASE_SOURCE,
    GENERIC_WIDGET_SOURCE,
    GENERIC_ELEMENT_SOURCE,
  ]),
  {
    blockType: "table",
    widgetType: "widget.form.viewtable",
    defaultSize: { w: 60, h: 35 },
    minSize: { w: 15, h: 10 },
    sourceFile: "src/renderer/widgets/form/viewTable/view-table.ts",
    optionSourceFiles: [GENERIC_WIDGET_SOURCE],
    optionKeys: [
      "form-table",
      "showFields",
      "show-fields-locked",
      "enable-top-limit",
      "top-limit",
      "show-index",
      "show-export-button",
      "widget-title",
      "widget-title-text",
      "data-filter-rule",
      "table-view-meta",
    ],
  },
  {
    blockType: "pivot",
    widgetType: "widget.form.pivot-table",
    defaultSize: { w: 60, h: 35 },
    minSize: { w: 30, h: 15 },
    sourceFile: "src/renderer/widgets/form/pivotTable/pivot-table.ts",
    optionSourceFiles: [GENERIC_WIDGET_SOURCE],
    optionKeys: [
      "row-fields",
      "column-fields",
      "indicator-fields",
      "widget-title",
      "widget-title-text",
      "pre-fields-filter-conditions",
    ],
  },
  {
    blockType: "filter",
    widgetType: "widget.basic.filter",
    defaultSize: { w: 15, h: 6 },
    minSize: { w: 15, h: 6 },
    sourceFile: "src/renderer/widgets/basic/filter/filter.ts",
    optionSourceFiles: ["src/renderer/b2/controllers/element.ts"],
    optionKeys: [
      "linkage-out",
      "linkage-elements",
      "relationship-field",
      "relationship-filter-func",
      "custom-widget-title",
      "custom-widget-title-text",
      "relationship-default-option-value-single",
      "relationship-default-option-value-multiple",
      "relationship-default-option-value-range-date-v1",
      "relationship-default-option-value-range-date-v2",
      "relationship-default-option-value-range-number-v1",
      "relationship-default-option-value-range-number-v2",
    ],
  },
  {
    blockType: "text",
    widgetType: "widget.basic.text",
    defaultSize: { w: 60, h: 4 },
    minSize: { w: 15, h: 2 },
    sourceFile: "src/renderer/widgets/basic/text/text.ts",
    optionKeys: ["text", "text-position", "text-font"],
  },
  {
    blockType: "section",
    widgetType: "widget.basic.text",
    defaultSize: { w: 60, h: 4 },
    minSize: { w: 15, h: 2 },
    sourceFile: "src/renderer/widgets/basic/text/text.ts",
    optionKeys: ["text", "text-position", "text-font"],
  },
  {
    blockType: "group",
    widgetType: "widget.group.panel",
    defaultSize: { w: 60, h: 35 },
    minSize: { w: 30, h: 15 },
    sourceFile: "src/renderer/widgets/group/panel/panel.ts",
    optionSourceFiles: [GENERIC_WIDGET_SOURCE],
    optionKeys: ["widget-title", "widget-title-text", "container-layout"],
  },
];

const CHART_ENTRIES = new Map(
  AGENT_DASHBOARD_CATALOG
    .filter(entry => entry.blockType === "chart" && entry.chart)
    .map(entry => [entry.chart as AgentDashboardChartKind, entry]),
);

const BLOCK_ENTRIES = new Map(
  AGENT_DASHBOARD_CATALOG
    .filter(entry => entry.blockType !== "chart")
    .map(entry => [entry.blockType, entry]),
);

export const getAgentDashboardCatalogEntry = (block: {
  type: AgentDashboardBlockType;
  chart?: AgentDashboardChartKind;
}): AgentDashboardCatalogEntry => {
  const entry = block.type === "chart"
    ? CHART_ENTRIES.get(block.chart as AgentDashboardChartKind)
    : BLOCK_ENTRIES.get(block.type);
  if (!entry) {
    throw new Error(`unknown dashboard block: ${block.type}${block.chart ? `/${block.chart}` : ""}`);
  }
  return entry;
};

export type AgentDashboardFieldTypeHint = {
  dataType?: string;
  subType?: string;
};

const NUMERIC_DATA_TYPES = new Set(["number", "integer", "float", "double", "decimal", "amount"]);
const DATE_DATA_TYPES = new Set(["date", "datetime", "timestamp"]);
const DATE_SUB_TYPES = new Set(["date", "datetime"]);

export const isAgentDashboardNumericField = (field: AgentDashboardFieldTypeHint): boolean => (
  field.dataType ? NUMERIC_DATA_TYPES.has(field.dataType) : false
);

export const isAgentDashboardDateField = (field: AgentDashboardFieldTypeHint): boolean => (
  (field.dataType ? DATE_DATA_TYPES.has(field.dataType) : false)
  || (field.subType ? DATE_SUB_TYPES.has(field.subType) : false)
);

export type AgentDashboardAggregateFieldKind = "any" | "numeric" | "numeric-or-date";

export const AGENT_DASHBOARD_AGGREGATE_FIELD_KIND: Record<
  AgentDashboardAggregate,
  AgentDashboardAggregateFieldKind
> = {
  count: "any",
  distinct: "any",
  sum: "numeric",
  avg: "numeric",
  max: "numeric-or-date",
  min: "numeric-or-date",
};


export const AGENT_DASHBOARD_AGGREGATE_SUMMARY: Record<AgentDashboardAggregate, string> = {
  sum: "sum",
  avg: "mean",
  count: "count",
  max: "max",
  min: "min",
  distinct: "distinct",
};

export const isAgentDashboardAggregateAllowed = (
  aggregate: AgentDashboardAggregate,
  field: AgentDashboardFieldTypeHint,
): boolean => {
  switch (AGENT_DASHBOARD_AGGREGATE_FIELD_KIND[aggregate]) {
    case "any":
      return true;
    case "numeric":
      return isAgentDashboardNumericField(field);
    case "numeric-or-date":
      return isAgentDashboardNumericField(field) || isAgentDashboardDateField(field);
    default:
      return false;
  }
};
