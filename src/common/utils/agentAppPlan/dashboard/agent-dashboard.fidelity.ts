import type {
  AgentAppPlan,
  AgentAppPlanFidelityNote,
  AgentDashboardBlock,
  AgentDashboardBlockType,
  AgentDashboardChartBlock,
  AgentDashboardFilterBlock,
  AgentDashboardMetricBlock,
  AgentDashboardPivotBlock,
  AgentDashboardTextBlock,
  AgentDashboardTheme,
  AgentDashboardTrendBlock,
} from "../agent-app-plan.types";
import { flattenAgentDashboardBlocks } from "./agent-dashboard.pageBlocks";
import { getAgentDashboardChartCapability } from "./agent-dashboard.catalog";

export type AgentDashboardFeatureStatus = "applied" | "ignored" | "error";

export type AgentDashboardFeatureRule = {
  feature: string;
  status: AgentDashboardFeatureStatus;
  reason?: string;
  hint?: string;
};

const COMMON_SUPPORTED_RULES: AgentDashboardFeatureRule[] = [
  { feature: "key", status: "applied" },
  { feature: "type", status: "applied" },
  { feature: "formKey", status: "applied" },
  { feature: "layout", status: "applied" },
  { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
];

const MEASURE_FEATURES = [
  "value",
  "value.fieldKey",
  "value.aggregate",
  "value.label",
  "value.format",
  "value.currencyCode",
];

const DIMENSION_FEATURES = [
  "dimensions",
  "dimensions[].fieldKey",
  "dimensions[].bucket",
  "dimensions[].label",
  "dimensions[1..]",
];

const SORT_FEATURES = ["sort", "sort.by", "sort.index", "sort.order"];

const VIEW_KEY_RULE: AgentDashboardFeatureRule = {
  feature: "viewKey",
  status: "applied",
  reason: "生成时复用视图筛选；table 同时复用可见列与列顺序",
};


export const AGENT_DASHBOARD_FEATURE_SUPPORT: Record<
  AgentDashboardBlockType,
  readonly AgentDashboardFeatureRule[]
> = {
  metric: [
    ...COMMON_SUPPORTED_RULES,
    {
      feature: "title",
      status: "applied",
      reason: "写入 card-v2 内建标题，不使用通用 40px 标题栏",
    },
    ...MEASURE_FEATURES.map((feature): AgentDashboardFeatureRule => {
      if (feature === "value.label") {
        return { feature, status: "ignored", reason: "card-v2 没有字段标签位" };
      }
      return { feature, status: "applied" };
    }),
    { feature: "format", status: "applied" },
    {
      feature: "currencyCode",
      status: "applied",
      reason: "仅 format=currency 时写入 unit-text 与单位字体颜色",
    },
    VIEW_KEY_RULE,
  ],
  trend: [
    ...COMMON_SUPPORTED_RULES,
    { feature: "title", status: "applied" },
    { feature: "value", status: "applied" },
    { feature: "value.fieldKey", status: "applied" },
    { feature: "value.aggregate", status: "applied" },
    {
      feature: "value.label",
      status: "ignored",
      reason: "趋势组件只渲染数值与涨跌样式，没有字段标签位",
    },
    {
      feature: "value.format",
      status: "applied",
      reason: "percent 写入 trend-data-format=percent；其余按数值显示",
    },
    {
      feature: "value.currencyCode",
      status: "applied",
      reason: "仅 format=currency 时写入 unit-text 与单位字体颜色",
    },
    { feature: "format", status: "applied" },
    {
      feature: "currencyCode",
      status: "applied",
      reason: "仅 format=currency 时写入 unit-text 与单位字体颜色",
    },
    VIEW_KEY_RULE,
  ],
  chart: [
    ...COMMON_SUPPORTED_RULES,
    { feature: "title", status: "applied" },
    { feature: "chart", status: "applied" },
    ...MEASURE_FEATURES.map((feature): AgentDashboardFeatureRule => {
      if (feature === "value") return { feature: "measures", status: "applied" };
      if (feature === "value.fieldKey") return { feature: "measures[].fieldKey", status: "applied" };
      if (feature === "value.aggregate") return { feature: "measures[].aggregate", status: "applied" };
      if (feature === "value.label") {
        return {
          feature: "measures[].label",
          status: "applied",
          reason: "写入 field-alias；非分组图表的图例与提示显示该名称",
        };
      }
      if (feature === "value.format") {
        return {
          feature: "measures[].format",
          status: "ignored",
          reason: "图表没有货币/百分号格式化入口，数值原样显示",
        };
      }
      return {
        feature: "measures[].currencyCode",
        status: "ignored",
        reason: "货币格式只在 metric 的 format=currency 下生效；图表按数值显示",
      };
    }),
    ...DIMENSION_FEATURES.map((feature): AgentDashboardFeatureRule => {
      if (feature === "dimensions[].bucket") {
        return { feature, status: "applied", reason: "写入维度 summary；仅日期字段可用" };
      }
      if (feature === "dimensions[].label") {
        return {
          feature,
          status: "ignored",
          reason: "分类轴刻度与饼图图例按数据值显示，维度别名没有渲染位",
        };
      }
      if (feature === "dimensions[1..]") {
        return {
          feature,
          status: "error",
          reason: "图表只渲染第一个维度",
          hint: "只保留一个 dimension；多维度交叉汇总暂不支持。",
        };
      }
      return { feature, status: "applied" };
    }),
    { feature: "seriesBy", status: "applied", reason: "column/bar/line/area/scatter 支持；category 图型与 radar/gauge 无分组语义" },
    { feature: "pie.seriesBy", status: "ignored", reason: "饼图没有分组语义" },
    {
      feature: "stack",
      status: "applied",
      reason: "column/bar/area 有堆叠变体，且需要 seriesBy",
    },
    ...SORT_FEATURES.map((feature): AgentDashboardFeatureRule => ({
      feature,
      status: "applied",
      reason: "column/bar/line/area/pie/donut/scatter 支持；funnel/radar/gauge 由组件内部规则排序",
    })),
    {
      feature: "limit",
      status: "error",
      reason: "图表没有 Top N 截断能力",
      hint: "需要 Top N 时改用 table.limit，或移除 chart.limit。",
    },
    { feature: "showLegend", status: "applied" },
    { feature: "showLabel", status: "applied" },
    VIEW_KEY_RULE,
  ],
  table: [
    ...COMMON_SUPPORTED_RULES,
    { feature: "title", status: "applied" },
    { feature: "fields", status: "applied" },
    { feature: "sort", status: "applied", reason: "写入 table-view-meta.sort；最多 5 条，按数组顺序生效" },
    { feature: "sort.fieldKey", status: "applied" },
    { feature: "sort.order", status: "applied" },
    { feature: "limit", status: "applied" },
    { feature: "showIndex", status: "applied" },
    { feature: "exportable", status: "applied" },
    {
      feature: "viewKey",
      status: "applied",
      reason: "复用视图筛选与列配置；显式 fields 优先",
    },
  ],
  pivot: [
    ...COMMON_SUPPORTED_RULES,
    { feature: "title", status: "applied" },
    { feature: "rows", status: "applied" },
    { feature: "rows[].fieldKey", status: "applied" },
    { feature: "rows[].bucket", status: "applied", reason: "写入维度 summary；仅日期字段可用" },
    {
      feature: "rows[].label",
      status: "applied",
      reason: "写入维度字段值的 alias，行表头显示该名称",
    },
    { feature: "columns", status: "applied" },
    { feature: "columns[].fieldKey", status: "applied" },
    { feature: "columns[].bucket", status: "applied", reason: "写入维度 summary；仅日期字段可用" },
    {
      feature: "columns[].label",
      status: "applied",
      reason: "写入维度字段值的 alias，列表头显示该名称",
    },
    { feature: "indicators", status: "applied" },
    { feature: "indicators[].fieldKey", status: "applied" },
    { feature: "indicators[].aggregate", status: "applied" },
    {
      feature: "indicators[].label",
      status: "applied",
      reason: "写入指标字段值的 alias，指标表头显示该名称",
    },
    {
      feature: "indicators[].format",
      status: "ignored",
      reason: "透视表按字段自身格式渲染，没有指标级格式化选项",
    },
    {
      feature: "indicators[].currencyCode",
      status: "ignored",
      reason: "透视表按字段自身格式渲染，不显示计划指定的货币符号",
    },
    VIEW_KEY_RULE,
  ],
  filter: [
    { feature: "key", status: "applied" },
    { feature: "type", status: "applied" },
    { feature: "formKey", status: "ignored", reason: "筛选器按 targets 解析表单" },
    { feature: "layout", status: "applied" },
    { feature: "title", status: "applied", reason: "写入筛选器自己的 custom-widget-title" },
    { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
    { feature: "fieldKey", status: "applied" },
    { feature: "control", status: "applied" },
    { feature: "targets", status: "applied" },
    { feature: "targets[].blockKey", status: "applied" },
    { feature: "targets[].fieldKey", status: "applied" },
    { feature: "defaultValue", status: "applied" },
  ],
  text: [
    { feature: "key", status: "applied" },
    { feature: "type", status: "applied" },
    { feature: "formKey", status: "ignored", reason: "文本块不依赖表单" },
    { feature: "layout", status: "applied" },
    { feature: "title", status: "ignored", reason: "可见文字已由 content 承担" },
    { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
    { feature: "content", status: "applied" },
    { feature: "align", status: "applied" },
  ],
  section: [
    { feature: "key", status: "applied" },
    { feature: "type", status: "applied" },
    { feature: "formKey", status: "ignored", reason: "分区标题不依赖表单" },
    { feature: "layout", status: "applied" },
    { feature: "title", status: "applied", reason: "作为文本组件的可见标题渲染" },
    { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
  ],
  group: [
    { feature: "key", status: "applied" },
    { feature: "type", status: "applied" },
    { feature: "formKey", status: "ignored", reason: "分组面板不依赖表单" },
    { feature: "layout", status: "applied" },
    { feature: "title", status: "applied", reason: "写入面板的通用标题栏" },
    { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
    { feature: "blocks", status: "applied", reason: "子块写入面板内部栅格；子块属性单独归类" },
  ],
  "quick-entry": [
    { feature: "key", status: "applied" },
    { feature: "type", status: "ignored", reason: "没有可点击组件，按文本块生成" },
    { feature: "formKey", status: "ignored", reason: "快捷入口不引用表单数据" },
    { feature: "layout", status: "applied", reason: "按降级后的文本块尺寸参与布局" },
    { feature: "title", status: "ignored", reason: "可见文字已由 items 名称承担" },
    { feature: "description", status: "ignored", reason: "组件没有描述渲染位" },
    { feature: "items", status: "ignored", reason: "入口名称拼成一段文本展示" },
    { feature: "items[].label", status: "applied", reason: "拼成文本展示" },
    { feature: "items[].formKey", status: "ignored", reason: "只校验表单存在，不生成跳转" },
  ],
};


export const AGENT_DASHBOARD_THEME_FEATURE_SUPPORT: readonly AgentDashboardFeatureRule[] = [
  {
    feature: "preset",
    status: "applied",
    reason: "展开为 classic/slate/warm 的背景、卡片、文字颜色与标题字号",
  },
  { feature: "background", status: "applied", reason: "写入 board 的 background-color" },
  { feature: "surface", status: "applied", reason: "写入每个看板块的 background-color" },
  {
    feature: "text",
    status: "applied",
    reason: "作用于标题、指标数值/单位与文本块；图表/表格内部文字保持组件默认",
  },
  {
    feature: "titleSize",
    status: "applied",
    reason: "作用于非筛选块标题；筛选器标题高度固定，只应用颜色",
  },
];

export const CURRENCY_UNIT: Record<string, string> = {
  CNY: "¥",
  USD: "$",
  EUR: "€",
  JPY: "JP¥",
  GBP: "£",
  KRW: "₩",
  HKD: "HK$",
  TWD: "NT$",
  SGD: "S$",
};

export const CURRENCY_CODE_BY_UNIT: Record<string, string> = Object.fromEntries(
  Object.entries(CURRENCY_UNIT).map(([code, unit]) => [unit, code]),
);

export const resolveCurrencyUnit = (currencyCode?: string): string | undefined => {
  const code = currencyCode?.trim().toUpperCase();
  if (!code) return undefined;
  return CURRENCY_UNIT[code] || code;
};

export const readCurrencyCodeFromUnit = (unit: string): string | undefined => {
  const trimmed = unit.trim();
  if (!trimmed) return undefined;
  if (CURRENCY_CODE_BY_UNIT[trimmed]) return CURRENCY_CODE_BY_UNIT[trimmed];
  return /^[A-Z]{3}$/.test(trimmed) ? trimmed : undefined;
};

export const resolveMetricFormat = (block: AgentDashboardMetricBlock) => block.value.format
  ?? block.format;

export const resolveMetricCurrencyCode = (block: AgentDashboardMetricBlock) => (
  block.value.currencyCode ?? block.currencyCode
);

export const isAgentDashboardFilterDefaultCompatible = (
  block: AgentDashboardFilterBlock,
): boolean => {
  const value = block.defaultValue;
  if (value === undefined) return true;
  if (block.control === "select") return typeof value === "string";
  if (block.control === "multiSelect") {
    return Array.isArray(value) && value.every(item => typeof item === "string");
  }
  if (block.control === "dateRange") {
    return Array.isArray(value)
      && value.length === 2
      && value.every(item => typeof item === "string");
  }
  return Array.isArray(value)
    && value.length === 2
    && value.every(item => typeof item === "number");
};

type FidelityCollector = (input: {
  path: string;
  feature: string;
  message: string;
  hint?: string;
  details?: Record<string, unknown>;
}) => void;

const createCollector = (notes: AgentAppPlanFidelityNote[]): FidelityCollector => (input) => {
  notes.push({
    code: "PLAN_DASHBOARD_FEATURE_IGNORED",
    path: input.path,
    feature: input.feature,
    message: input.message,
    ...(input.hint ? { hint: input.hint } : {}),
    ...(input.details ? { details: input.details } : {}),
  });
};

const pushPartial = (
  notes: AgentAppPlanFidelityNote[],
  input: {
    path: string;
    feature: string;
    message: string;
    hint?: string;
    details?: Record<string, unknown>;
  },
) => {
  notes.push({
    code: "PLAN_DASHBOARD_FEATURE_PARTIAL",
    path: input.path,
    feature: input.feature,
    message: input.message,
    ...(input.hint ? { hint: input.hint } : {}),
    ...(input.details ? { details: input.details } : {}),
  });
};

const collectMetric = (
  block: AgentDashboardMetricBlock,
  path: string,
  push: FidelityCollector,
  notes: AgentAppPlanFidelityNote[],
) => {
  const format = resolveMetricFormat(block);
  const currencyCode = resolveMetricCurrencyCode(block);
  if (block.value.label) {
    push({
      path: `${path}.value.label`,
      feature: "value.label",
      message: `指标卡没有字段标签位，${block.key} 的 value.label 不会显示`,
      hint: "把字段说明写进 title。",
    });
  }
  if (block.value.format && block.format && block.value.format !== block.format) {
    pushPartial(notes, {
      path: `${path}.format`,
      feature: "format",
      message: `value.format=${block.value.format} 优先于 block.format=${block.format}`,
      hint: "只保留一个 format；回读后统一写回 block.format。",
    });
  }
  if (currencyCode && format !== "currency") {
    push({
      path: `${path}.${block.value.currencyCode ? "value." : ""}currencyCode`,
      feature: "currencyCode",
      message: `${block.key} 的 currencyCode 只在 format=currency 时生效`,
      hint: "补上 format: \"currency\"，或删除 currencyCode。",
    });
  }
  if (format === "currency" && !currencyCode) {
    pushPartial(notes, {
      path: `${path}.currencyCode`,
      feature: "currencyCode",
      message: `${block.key} 使用 currency 格式但未给 currencyCode，将按 number 渲染千分位`,
      hint: "提供 currencyCode（如 CNY、USD），服务端不会猜货币符号。",
    });
  }
};

const collectTrend = (
  block: AgentDashboardTrendBlock,
  path: string,
  push: FidelityCollector,
  notes: AgentAppPlanFidelityNote[],
) => {
  const format = block.value.format ?? block.format;
  const currencyCode = block.value.currencyCode ?? block.currencyCode;
  if (block.value.label) {
    push({
      path: `${path}.value.label`,
      feature: "value.label",
      message: `趋势组件没有字段标签位，${block.key} 的 value.label 不会显示`,
      hint: "把字段说明写进 title。",
    });
  }
  if (block.value.format && block.format && block.value.format !== block.format) {
    pushPartial(notes, {
      path: `${path}.format`,
      feature: "format",
      message: `value.format=${block.value.format} 优先于 block.format=${block.format}`,
      hint: "只保留一个 format；回读后统一写回 block.format。",
    });
  }
  if (currencyCode && format !== "currency") {
    push({
      path: `${path}.${block.value.currencyCode ? "value." : ""}currencyCode`,
      feature: "currencyCode",
      message: `${block.key} 的 currencyCode 只在 format=currency 时生效`,
      hint: "补上 format: \"currency\"，或删除 currencyCode。",
    });
  }
  if (format === "currency" && !currencyCode) {
    pushPartial(notes, {
      path: `${path}.currencyCode`,
      feature: "currencyCode",
      message: `${block.key} 使用 currency 格式但未给 currencyCode，将按 number 渲染`,
      hint: "提供 currencyCode（如 CNY、USD），服务端不会猜货币符号。",
    });
  }
};

const collectPivot = (
  block: AgentDashboardPivotBlock,
  path: string,
  push: FidelityCollector,
) => {
  for (const [index, indicator] of block.indicators.entries()) {
    if (indicator.format) {
      push({
        path: `${path}.indicators[${index}].format`,
        feature: "indicators[].format",
        message: "透视表没有指标级格式化入口，indicators[].format 未生效",
        hint: "移除 indicators[].format；格式由字段自身配置决定。",
      });
    }
    if (indicator.currencyCode) {
      push({
        path: `${path}.indicators[${index}].currencyCode`,
        feature: "indicators[].currencyCode",
        message: "透视表不显示计划指定的货币符号，indicators[].currencyCode 未生效",
        hint: "移除 indicators[].currencyCode；需要货币展示时改用 metric。",
      });
    }
  }
};

const collectChart = (
  block: AgentDashboardChartBlock,
  path: string,
  push: FidelityCollector,
) => {
  for (const [index, measure] of block.measures.entries()) {
    if (measure.format) {
      push({
        path: `${path}.measures[${index}].format`,
        feature: "measures[].format",
        message: "图表没有货币/百分号格式化入口，measures[].format 未生效",
        hint: "移除 measures[].format；需要货币展示时改用 metric。",
      });
    }
    if (measure.currencyCode) {
      push({
        path: `${path}.measures[${index}].currencyCode`,
        feature: "measures[].currencyCode",
        message: "图表不显示货币符号，measures[].currencyCode 未生效",
        hint: "移除 measures[].currencyCode；需要货币展示时改用 metric。",
      });
    }
  }
  for (const [index, dimension] of block.dimensions.entries()) {
    if (dimension.label) {
      push({
        path: `${path}.dimensions[${index}].label`,
        feature: "dimensions[].label",
        message: "图表分类轴与图例按数据值显示，dimensions[].label 未生效",
        hint: "移除 dimensions[].label；需要说明维度含义时写进标题或文本块。",
      });
    }
  }
  const capability = getAgentDashboardChartCapability(block.chart);
  if (block.seriesBy && !capability.seriesBy) {
    push({
      path: `${path}.seriesBy`,
      feature: "seriesBy",
      message: `${block.chart} 没有分组语义，${block.key} 的 seriesBy 未生效`,
      hint: "移除 seriesBy，或改用 column/bar/line/area/scatter。",
    });
  }
  if (block.sort && !capability.sort) {
    push({
      path: `${path}.sort`,
      feature: "sort",
      message: `${block.chart} 按组件内部规则排序，${block.key} 的 sort 未生效`,
      hint: "移除 sort；需要排序时改用 column/bar/line/area/pie/donut。",
    });
  }
  if (block.showLegend !== undefined && !capability.legend) {
    push({
      path: `${path}.showLegend`,
      feature: "showLegend",
      message: `${block.chart} 没有可切换的图例，${block.key} 的 showLegend 未生效`,
      hint: "移除 showLegend；图例只在 column/bar/line/area/pie/donut/radar 上生效。",
    });
  }
  if (block.showLabel !== undefined && !capability.label) {
    push({
      path: `${path}.showLabel`,
      feature: "showLabel",
      message: `${block.chart} 没有数值标签开关，${block.key} 的 showLabel 未生效`,
      hint: "移除 showLabel；数值标签只在有标签配置的图型上生效。",
    });
  }
};

const collectFilter = (
  block: AgentDashboardFilterBlock,
  path: string,
  push: FidelityCollector,
) => {
  if (block.formKey) {
    push({
      path: `${path}.formKey`,
      feature: "formKey",
      message: `筛选器不读取 formKey，${block.key} 的表单来源于 targets`,
      hint: "移除 filter.formKey。",
    });
  }
  if (!isAgentDashboardFilterDefaultCompatible(block)) {
    push({
      path: `${path}.defaultValue`,
      feature: "defaultValue",
      message: `筛选器 ${block.key} 的 defaultValue 与 control=${block.control} 形状不匹配，默认值未生效`,
      hint: "select 用字符串、multiSelect 用字符串数组、区间用两个元素的数组。",
    });
  }
};

const collectText = (block: AgentDashboardTextBlock, path: string, push: FidelityCollector) => {
  if (block.title) {
    push({
      path: `${path}.title`,
      feature: "title",
      message: `文本块不渲染 title，${block.key} 的标题未显示`,
      hint: "把可见文字写进 content。",
    });
  }
};

const collectBlock = (
  block: AgentDashboardBlock,
  path: string,
  notes: AgentAppPlanFidelityNote[],
) => {
  const push = createCollector(notes);
  if (block.description) {
    push({
      path: `${path}.description`,
      feature: "description",
      message: `块 ${block.key} 的 description 没有渲染位，不会显示`,
      hint: "把需要展示的说明写进 title 或 text 块。",
    });
  }
  switch (block.type) {
    case "metric":
      collectMetric(block, path, push, notes);
      return;
    case "trend":
      collectTrend(block, path, push, notes);
      return;
    case "pivot":
      collectPivot(block, path, push);
      return;
    case "chart":
      collectChart(block, path, push);
      return;
    case "filter":
      collectFilter(block, path, push);
      return;
    case "text":
      collectText(block, path, push);
      return;
    case "quick-entry": {
      const labels = block.items.map(item => item.label.trim()).filter(Boolean);
      push({
        path: `${path}.items`,
        feature: "items",
        message: `块 ${block.key} 的快捷入口当前没有可点击组件，入口名称以文本展示：${labels.join("、")}`,
        hint: "需要可点击入口时，改用明细表并在视图动作中配置按钮；items[].formKey 只校验表单是否存在，不会生成跳转。",
        details: { blockKey: block.key, labels },
      });
      return;
    }
    case "group":
      block.blocks.forEach((child, index) => collectBlock(
        child,
        `${path}.blocks[${index}]`,
        notes,
      ));
      return;
    default:
  }
};

const collectTheme = (
  theme: AgentDashboardTheme,
  blocks: readonly AgentDashboardBlock[],
  path: string,
  push: FidelityCollector,
) => {
  const allBlocks = flattenAgentDashboardBlocks(blocks);
  if (theme.text && allBlocks.some(block => (
    block.type === "chart" || block.type === "table" || block.type === "pivot"
  ))) {
    push({
      path: `${path}.text`,
      feature: "text",
      message: "图表与明细表内部文字沿用组件默认颜色，theme.text 只作用于标题、指标与文本块",
      hint: "需要统一深色背景时，图表/表格内部文字需要在组件里单独调整。",
    });
  }
  if (theme.titleSize && allBlocks.some(block => block.type === "filter")) {
    push({
      path: `${path}.titleSize`,
      feature: "titleSize",
      message: "筛选器标题高度固定，titleSize 对筛选器不生效",
      hint: "筛选器标题只应用 theme.text 颜色；需要更大标题时改用文本块。",
    });
  }
};


export const collectAgentDashboardFidelityNotes = (
  plan: AgentAppPlan,
  pageKeys?: readonly string[],
): AgentAppPlanFidelityNote[] => {
  const pageKeySet = pageKeys?.length ? new Set(pageKeys) : undefined;
  const notes: AgentAppPlanFidelityNote[] = [];
  for (const [pageIndex, page] of (plan.pages || []).entries()) {
    if (!page.blocks?.length) continue;
    if (pageKeySet && !pageKeySet.has(page.key)) continue;
    const pagePath = `pages[${pageIndex}]`;
    for (const [blockIndex, block] of page.blocks.entries()) {
      collectBlock(block, `${pagePath}.blocks[${blockIndex}]`, notes);
    }
    if (page.theme) {
      collectTheme(page.theme, page.blocks, `${pagePath}.theme`, createCollector(notes));
    }
  }
  return notes;
};

export type AgentDashboardFeatureDisclosure = {
  applied: string[];
  ignored: string[];
  error: string[];
};

const buildDisclosure = (
  rules: readonly AgentDashboardFeatureRule[],
): AgentDashboardFeatureDisclosure => {
  const result: AgentDashboardFeatureDisclosure = { applied: [], ignored: [], error: [] };
  for (const rule of rules) {
    result[rule.status].push(rule.feature);
  }
  return result;
};

export const buildAgentDashboardFeatureDisclosure = (
  type: AgentDashboardBlockType,
): AgentDashboardFeatureDisclosure => buildDisclosure(AGENT_DASHBOARD_FEATURE_SUPPORT[type]);

export const buildAgentDashboardThemeDisclosure = (): AgentDashboardFeatureDisclosure => (
  buildDisclosure(AGENT_DASHBOARD_THEME_FEATURE_SUPPORT)
);

export const getAgentDashboardFeatureRule = (
  type: AgentDashboardBlockType,
  feature: string,
): AgentDashboardFeatureRule | undefined => (
  AGENT_DASHBOARD_FEATURE_SUPPORT[type].find(rule => rule.feature === feature)
);
