import { z } from "zod";
import { RuleFunc } from "@common/types/nocode";
import {
  AGENT_APP_PLAN_DASHBOARD_GROUP_MAX_BLOCKS,
  AGENT_APP_PLAN_LIMITS,
  AGENT_APP_PLAN_SCHEMA_VERSION,
} from "./agent-app-plan.constants";
import {
  AGENT_DASHBOARD_THEME_COLOR_PATTERN,
  AGENT_DASHBOARD_THEME_PRESET_NAMES,
  AGENT_DASHBOARD_THEME_TITLE_SIZE_MAX,
  AGENT_DASHBOARD_THEME_TITLE_SIZE_MIN,
} from "./dashboard/agent-dashboard.theme";
import type {
  AgentAppPlan,
  AgentAppPlanDataSourceScope,
  AgentAppPlanDataScope,
  AgentAppPlanDegradation,
  AgentAppPlanField,
  AgentAppPlanFieldPatch,
  AgentAppPlanFieldPermissionGroup,
  AgentAppPlanForm,
  AgentAppPlanFormPatch,
  AgentAppPlanFormPermissions,
  AgentAppPlanMemberRange,
  AgentAppPlanPage,
  AgentAppPlanPagePatch,
  AgentAppPlanPatch,
  AgentAppPlanPermissions,
  AgentAppPlanRequirement,
  AgentAppPlanSettingsPatch,
  AgentAppPlanView,
  AgentAppPlanViewPatch,
  AgentDashboardBlock,
  AgentFlowBranch,
  AgentFlowCondition,
  AgentFlowLiteral,
  AgentFlowNode,
  AgentFlowOwner,
  AgentFlowPlan,
  AgentFlowTriggerBranch,
  AgentFlowTriggerNode,
} from "./agent-app-plan.types";

const keySchema = z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength);
const nameSchema = z.string().trim().min(1).max(AGENT_APP_PLAN_LIMITS.maxNameLength);
const descriptionSchema = z.string().trim().max(1000);
const enumOptionSchema = z.union([
  z.string().trim().min(1).max(200),
  z.strictObject({
    label: z.string().trim().min(1).max(200),
    value: z.string().trim().min(1).max(200),
  }),
]);

const fieldValidationSchema = z.strictObject({
  pattern: z.string().trim().min(1).max(120).optional(),
  minLength: z.number().int().min(0).max(1_000_000).optional(),
  maxLength: z.number().int().min(0).max(1_000_000).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  message: z.string().trim().max(500).optional(),
});

const fieldConditionValueSchema = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(500), z.number(), z.boolean()])).max(200),
]);

const viewFilterValueSchema = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(2000), z.number(), z.boolean()])).max(200),
]);

const quickComputeConditionSchema = z.strictObject({
  fieldKey: keySchema,
  func: z.nativeEnum(RuleFunc),
  valueFieldKey: keySchema.optional(),
  value: viewFilterValueSchema.optional(),
});

const quickComputeSchema = z.strictObject({
  formKey: keySchema,
  fieldKey: keySchema,
  aggregate: z.enum(["sum", "avg", "max", "min", "count"]).optional(),
  filter: z.strictObject({
    logic: z.enum(["AND", "OR"]),
    conditions: z.array(quickComputeConditionSchema).min(1).max(20),
  }).optional(),
});

export const agentAppPlanFieldConditionRuleSchema = z.strictObject({
  logic: z.enum(["AND", "OR"]),
  conditions: z.array(z.strictObject({
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    func: z.nativeEnum(RuleFunc),
    value: fieldConditionValueSchema.optional(),
  })).min(1).max(20),
});

const relationFilterRuleSchema = z.strictObject({
  logic: z.enum(["AND", "OR"]),
  conditions: z.array(z.strictObject({
    fieldKey: keySchema,
    func: z.nativeEnum(RuleFunc),
    value: fieldConditionValueSchema.optional(),
  })).min(1).max(20),
});

const fieldSourceSchema = z.union([
  z.strictObject({
    type: z.literal("field").optional(),
    formKey: keySchema,
    fieldKey: keySchema,
  }),
  z.strictObject({
    type: z.literal("related-form"),
    formKey: keySchema,
    multiple: z.boolean().optional(),
    filter: relationFilterRuleSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("other-data-source"),
    appId: z.string().trim().min(1).max(128),
    tableUID: z.string().trim().min(1).max(128),
    multiple: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("select-data"),
    formKey: keySchema,
    filter: relationFilterRuleSchema.optional(),
    fillMappings: z.array(z.strictObject({
      targetFieldKey: keySchema,
      sourceFieldKey: keySchema,
    })).min(1).max(50),
  }),
]);

const serialNumberRuleSchema = z.strictObject({
  prefix: z.string().max(20).optional(),
  date: z.enum(["YYYY", "YYYYMM", "YYYY-MM", "YYYY/MM", "YYYYMMDD"]).optional(),
  field: keySchema.optional(),
  separator: z.string().max(10).optional(),
  digitLength: z.number().int().min(1).max(12).optional(),
  digitFixed: z.boolean().optional(),
  resetCycle: z.enum(["none", "daily", "weekly", "monthly", "yearly"]).optional(),
  startValue: z.number().int().min(0).max(1_000_000).optional(),
});

export const agentAppPlanFieldSchema: z.ZodType<AgentAppPlanField> = z.lazy(() => z.strictObject({
  key: keySchema,
  name: nameSchema,
  widgetType: z.string().trim().min(1).max(120),
  required: z.boolean().optional(),
  requiredRule: agentAppPlanFieldConditionRuleSchema.optional(),
  unique: z.enum(["form", "global"]).optional(),
  readonly: z.boolean().optional(),
  hidden: z.boolean().optional(),
  description: descriptionSchema.optional(),
  placeholder: z.string().max(200).optional(),
  defaultValue: z.union([
    z.string().max(2000),
    z.number(),
    z.boolean(),
    z.array(z.string().max(500)).max(500),
  ]).optional(),
  defaultValueType: z.enum(["currentDate", "currentTime"]).optional(),
  enumOptions: z.array(enumOptionSchema).max(AGENT_APP_PLAN_LIMITS.maxEnumOptions).optional(),
  validation: fieldValidationSchema.optional(),
  formula: z.strictObject({
    path: z.enum(["default-formula", "compute-formula"]),
    expression: z.string().min(1).max(4000),
  }).optional(),
  quickCompute: quickComputeSchema.optional(),
  serialNumber: serialNumberRuleSchema.optional(),
  source: fieldSourceSchema.optional(),
  children: z.array(agentAppPlanFieldSchema).max(AGENT_APP_PLAN_LIMITS.maxFieldsPerForm).optional(),
}));

const viewFieldKeysSchema = z.array(keySchema).max(500);
const viewFilterRuleSchema = z.strictObject({
  logic: z.enum(["AND", "OR"]),
  conditions: z.array(z.strictObject({
    fieldKey: keySchema,
    func: z.nativeEnum(RuleFunc),
    value: viewFilterValueSchema.optional(),
  })).min(1).max(20),
});

const viewActionSchema = z.strictObject({
  key: keySchema,
  name: nameSchema,
  target: z.enum(["record", "view_all", "view_selected"]),
  behavior: z.strictObject({
    type: z.literal("trigger-process"),
    flowKey: keySchema,
  }),
});

export const agentAppPlanViewSchema: z.ZodType<AgentAppPlanView> = z.strictObject({
  key: keySchema,
  name: nameSchema,
  type: z.enum(["form", "table", "document", "category", "album"]),
  columns: viewFieldKeysSchema.optional(),
  hiddenColumns: viewFieldKeysSchema.optional(),
  columnOrder: viewFieldKeysSchema.optional(),
  filters: viewFilterRuleSchema.optional(),
  actions: z.array(viewActionSchema).max(20).optional(),
});

const sortFieldSchema = z.strictObject({
  fieldKey: keySchema,
  order: z.enum(["asc", "desc"]),
});

const sortFieldsSchema = z.array(sortFieldSchema).max(AGENT_APP_PLAN_LIMITS.maxSortFields);

export const agentAppPlanFormSchema: z.ZodType<AgentAppPlanForm> = z.strictObject({
  key: keySchema,
  name: nameSchema,
  group: z.string().trim().max(80).optional(),
  description: descriptionSchema.optional(),
  fields: z.array(agentAppPlanFieldSchema).min(1).max(AGENT_APP_PLAN_LIMITS.maxFieldsPerForm),
  views: z.array(agentAppPlanViewSchema).max(50).optional(),
  titleFieldKey: keySchema.optional(),
  defaultSort: sortFieldsSchema.optional(),
});

const dashboardValueFormatSchema = z.enum(["number", "currency", "percent"]);

const dashboardThemeColorSchema = z.string().trim().regex(
  AGENT_DASHBOARD_THEME_COLOR_PATTERN,
  "颜色必须是 #RGB、#RRGGBB 或 #RRGGBBAA",
);

const dashboardThemeSchema = z.strictObject({
  preset: z.enum(AGENT_DASHBOARD_THEME_PRESET_NAMES).optional(),
  background: dashboardThemeColorSchema.optional(),
  surface: dashboardThemeColorSchema.optional(),
  text: dashboardThemeColorSchema.optional(),
  titleSize: z.number().int()
    .min(AGENT_DASHBOARD_THEME_TITLE_SIZE_MIN)
    .max(AGENT_DASHBOARD_THEME_TITLE_SIZE_MAX)
    .optional(),
});

const dashboardLayoutSchema = z.union([
  z.literal("auto"),
  z.strictObject({
    x: z.number().int().min(0).max(AGENT_APP_PLAN_LIMITS.gridColumns - 1),
    y: z.number().int().min(0),
    w: z.number().int().min(1).max(AGENT_APP_PLAN_LIMITS.gridColumns),
    h: z.number().int().min(1).max(400),
  }),
]);

const dashboardBlockBaseShape = {
  key: keySchema,
  title: nameSchema.optional(),
  formKey: keySchema.optional(),
  layout: dashboardLayoutSchema.optional(),
  description: descriptionSchema.optional(),
};

const dashboardDimensionSchema = z.strictObject({
  fieldKey: keySchema,
  bucket: z.enum(["day", "week", "month", "quarter", "year"]).optional(),
  label: nameSchema.optional(),
});

const dashboardMeasureSchema = z.strictObject({
  fieldKey: keySchema.optional(),
  aggregate: z.enum(["sum", "avg", "count", "max", "min", "distinct"]),
  label: nameSchema.optional(),
  format: dashboardValueFormatSchema.optional(),
  currencyCode: z.string().trim().min(1).max(8).optional(),
});

const agentDashboardMetricBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("metric"),
  formKey: keySchema,
  viewKey: keySchema.optional(),
  value: dashboardMeasureSchema,
  format: dashboardValueFormatSchema.optional(),
  currencyCode: z.string().trim().min(1).max(8).optional(),
});

const agentDashboardTrendBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("trend"),
  formKey: keySchema,
  viewKey: keySchema.optional(),
  value: dashboardMeasureSchema,
  format: dashboardValueFormatSchema.optional(),
  currencyCode: z.string().trim().min(1).max(8).optional(),
});

const agentDashboardChartBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("chart"),
  formKey: keySchema,
  viewKey: keySchema.optional(),
  chart: z.enum([
    "column",
    "bar",
    "line",
    "area",
    "pie",
    "donut",
    "funnel",
    "gauge",
    "radar",
    "scatter",
  ]),
  
  dimensions: z.array(dashboardDimensionSchema)
    .max(AGENT_APP_PLAN_LIMITS.maxChartDimensions)
    .default([]),
  measures: z.array(dashboardMeasureSchema)
    .max(AGENT_APP_PLAN_LIMITS.maxChartMeasures),
  seriesBy: keySchema.optional(),
  stack: z.boolean().optional(),
  sort: z.strictObject({
    by: z.enum(["measure", "dimension"]),
    index: z.number().int().min(0).max(10).optional(),
    order: z.enum(["asc", "desc"]),
  }).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  showLegend: z.boolean().optional(),
  showLabel: z.boolean().optional(),
});

const agentDashboardTableBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("table"),
  formKey: keySchema,
  fields: z.array(keySchema).max(200).optional(),
  viewKey: keySchema.optional(),
  sort: sortFieldsSchema.optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  showIndex: z.boolean().optional(),
  exportable: z.boolean().optional(),
});

const agentDashboardPivotBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("pivot"),
  formKey: keySchema,
  viewKey: keySchema.optional(),
  rows: z.array(dashboardDimensionSchema).max(AGENT_APP_PLAN_LIMITS.maxChartDimensions),
  columns: z.array(dashboardDimensionSchema).max(AGENT_APP_PLAN_LIMITS.maxChartDimensions),
  indicators: z.array(dashboardMeasureSchema)
    .min(1)
    .max(AGENT_APP_PLAN_LIMITS.maxChartMeasures),
});

const agentDashboardFilterBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("filter"),
  fieldKey: keySchema,
  control: z.enum(["select", "multiSelect", "dateRange", "numberRange"]),
  targets: z.array(z.strictObject({
    blockKey: keySchema,
    fieldKey: keySchema.optional(),
  })).min(1).max(AGENT_APP_PLAN_LIMITS.maxDashboardBlocksPerPage),
  defaultValue: z.union([
    z.string().max(2000),
    z.array(z.string().max(500)).max(200),
    z.tuple([z.string(), z.string()]),
    z.tuple([z.number(), z.number()]),
  ]).optional(),
});

const agentDashboardTextBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("text"),
  content: z.string().min(1).max(4000),
  align: z.enum(["left", "center", "right"]).optional(),
});

const agentDashboardSectionBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("section"),
  title: nameSchema,
});


const AGENT_DASHBOARD_GROUP_CHILD_SCHEMA_LIST = [
  agentDashboardMetricBlockSchema,
  agentDashboardChartBlockSchema,
  agentDashboardTableBlockSchema,
  agentDashboardTextBlockSchema,
  agentDashboardSectionBlockSchema,
] as const;

const agentDashboardGroupBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("group"),
  blocks: z.array(z.discriminatedUnion("type", AGENT_DASHBOARD_GROUP_CHILD_SCHEMA_LIST))
    .max(AGENT_APP_PLAN_DASHBOARD_GROUP_MAX_BLOCKS),
});

const agentDashboardQuickEntryBlockSchema = z.strictObject({
  ...dashboardBlockBaseShape,
  type: z.literal("quick-entry"),
  items: z.array(z.strictObject({
    label: nameSchema,
    formKey: keySchema.optional(),
  })).min(1).max(10),
});

const AGENT_DASHBOARD_BLOCK_SCHEMA_LIST = [
  agentDashboardMetricBlockSchema,
  agentDashboardTrendBlockSchema,
  agentDashboardChartBlockSchema,
  agentDashboardTableBlockSchema,
  agentDashboardPivotBlockSchema,
  agentDashboardFilterBlockSchema,
  agentDashboardTextBlockSchema,
  agentDashboardSectionBlockSchema,
  agentDashboardGroupBlockSchema,
  agentDashboardQuickEntryBlockSchema,
] as const;

export const agentDashboardBlockSchema = z.discriminatedUnion(
  "type",
  AGENT_DASHBOARD_BLOCK_SCHEMA_LIST,
) as unknown as z.ZodType<AgentDashboardBlock>;


export const AGENT_DASHBOARD_BLOCK_SCHEMAS = {
  metric: agentDashboardMetricBlockSchema,
  trend: agentDashboardTrendBlockSchema,
  chart: agentDashboardChartBlockSchema,
  table: agentDashboardTableBlockSchema,
  pivot: agentDashboardPivotBlockSchema,
  filter: agentDashboardFilterBlockSchema,
  text: agentDashboardTextBlockSchema,
  section: agentDashboardSectionBlockSchema,
  group: agentDashboardGroupBlockSchema,
  "quick-entry": agentDashboardQuickEntryBlockSchema,
} as const;

export const AGENT_DASHBOARD_SCHEMA_SHAPES = {
  dimension: dashboardDimensionSchema.shape,
  measure: dashboardMeasureSchema.shape,
  sort: agentDashboardChartBlockSchema.shape.sort.unwrap().shape,
  filterTarget: agentDashboardFilterBlockSchema.shape.targets.element.shape,
  quickEntryItem: agentDashboardQuickEntryBlockSchema.shape.items.element.shape,
  chartSort: agentDashboardChartBlockSchema.shape.sort,
} as const;

export const agentAppPlanPageSchema: z.ZodType<AgentAppPlanPage> = z.strictObject({
  key: keySchema,
  name: nameSchema,
  group: z.string().trim().max(80).optional(),
  typography: z.enum(["board", "page"]),
  template: z.enum(["home", "dashboard"]),
  theme: dashboardThemeSchema.nullable().optional(),
  blocks: z.array(agentDashboardBlockSchema)
    .max(AGENT_APP_PLAN_LIMITS.maxDashboardBlocksPerPage)
    .optional(),
});

const flowLiteralUnionSchema = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(500), z.number(), z.boolean()])).max(200),
]);

const flowLiteralSchema = flowLiteralUnionSchema as unknown as z.ZodType<AgentFlowLiteral>;

const orgIdSchema = z.string().trim().min(1).max(120);

export const agentFlowOwnerSchema: z.ZodType<AgentFlowOwner> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("submitter") }),
  z.strictObject({
    type: z.literal("member"),
    userIds: z.array(orgIdSchema).min(1).max(100),
  }),
  z.strictObject({
    type: z.literal("role"),
    roleIds: z.array(orgIdSchema).min(1).max(100),
  }),
  z.strictObject({
    type: z.literal("department"),
    departmentIds: z.array(orgIdSchema).min(1).max(100),
  }),
  z.strictObject({
    type: z.literal("department-manager"),
    level: z.number().int().min(0).max(10).optional(),
    mode: z.enum(["up", "down"]).optional(),
  }),
  z.strictObject({
    type: z.literal("form-member"),
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  }),
  z.strictObject({
    type: z.literal("form-department"),
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  }),
]);

export const agentFlowConditionSchema: z.ZodType<AgentFlowCondition> = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("CUSTOM"),
    func: z.nativeEnum(RuleFunc),
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    value: flowLiteralSchema,
  }),
  z.strictObject({
    type: z.literal("FORM"),
    func: z.nativeEnum(RuleFunc),
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    valueFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  }),
  z.strictObject({
    type: z.literal("NODE"),
    func: z.nativeEnum(RuleFunc),
    nodeKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    value: z.enum(["finished", "rejected", "skipped", "canceled"]),
  }),
]);

export const agentFlowFieldMappingSchema = z.union([
  z.strictObject({
    targetFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    sourceFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  }),
  z.strictObject({
    targetFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    value: flowLiteralSchema,
  }),
  z.strictObject({
    targetFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    expression: z.string().trim().min(1).max(AGENT_APP_PLAN_LIMITS.maxExpressionLength),
  }),
]);

export const agentFlowTargetFilterSchema = z.union([
  z.strictObject({
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    func: z.nativeEnum(RuleFunc),
    valueFieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  }),
  z.strictObject({
    fieldKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    func: z.nativeEnum(RuleFunc),
    value: flowLiteralSchema,
  }),
]);

export const agentFlowBranchSchema: z.ZodType<AgentFlowBranch> = z.lazy(() => z.strictObject({
  branchKey: keySchema,
  label: z.string().trim().max(AGENT_APP_PLAN_LIMITS.maxNameLength).optional(),
  conditions: z.array(z.array(agentFlowConditionSchema).min(1).max(20)).max(20).optional(),
  nodes: z.array(agentFlowNodeSchema).max(50),
}));

export const agentFlowNodeSchema: z.ZodType<AgentFlowNode> = z.lazy(() => z.strictObject({
  nodeKey: keySchema,
  type: z.enum(["approval", "notify", "transact", "condition-branch", "add-data", "edit-data"]),
  name: z.string().trim().max(AGENT_APP_PLAN_LIMITS.maxNameLength).optional(),
  approver: agentFlowOwnerSchema.optional(),
  notifier: agentFlowOwnerSchema.optional(),
  transactor: agentFlowOwnerSchema.optional(),
  approverType: z.enum(["and", "or", "sequential"]).optional(),
  allowReject: z.boolean().optional(),
  allowRevert: z.boolean().optional(),
  requireComments: z.boolean().optional(),
  targetFormKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength).optional(),
  fieldMappings: z.array(agentFlowFieldMappingSchema).min(1).max(50).optional(),
  targetScope: z.enum(["current", "history"]).optional(),
  targetFilter: z.array(agentFlowTargetFilterSchema).min(1).max(20).optional(),
  onMissing: z.enum(["skip", "create"]).optional(),
  expect: z.enum(["single", "multiple"]).optional(),
  applyOnce: z.boolean().optional(),
  triggerTargetProcess: z.boolean().optional(),
  allowLinkageFill: z.boolean().optional(),
  branches: z.array(agentFlowBranchSchema).min(1).max(AGENT_APP_PLAN_LIMITS.maxFlowBranches).optional(),
}));

export const agentFlowTriggerNodeSchema: z.ZodType<AgentFlowTriggerNode> = z.strictObject({
  nodeKey: keySchema,
  type: z.enum(["trigger-operation", "trigger-data-change", "trigger-time-task"]),
  name: z.string().trim().max(AGENT_APP_PLAN_LIMITS.maxNameLength).optional(),
  options: z.strictObject({
    triggerMode: z.enum(["each_record", "view_context_once"]).optional(),
    changeType: z.array(z.enum(["add", "edit", "delete"])).min(1).max(3).optional(),
    crossTableExecutionMode: z.enum(["immediate", "post_finish"]).optional(),
    waitCrossTableFlowCompletion: z.boolean().optional(),
  }).optional(),
});

export const agentFlowTriggerBranchSchema: z.ZodType<AgentFlowTriggerBranch> = z.strictObject({
  branchKey: keySchema,
  triggerNode: agentFlowTriggerNodeSchema,
  nodes: z.array(agentFlowNodeSchema).min(1).max(50),
});

export const agentFlowPlanSchema: z.ZodType<AgentFlowPlan> = z.strictObject({
  key: keySchema,
  name: z.string().trim().max(AGENT_APP_PLAN_LIMITS.maxNameLength).optional(),
  formKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
  trigger: z.strictObject({
    type: z.enum(["submit", "update", "manual", "schedule"]),
    schedule: z.string().trim().max(20).optional(),
  }),
  triggerBranches: z.array(agentFlowTriggerBranchSchema).min(1).max(10),
});

export const agentAppPlanRequirementTargetSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("form"), key: keySchema }),
  z.strictObject({ type: z.literal("field"), formKey: keySchema, key: keySchema }),
  z.strictObject({ type: z.literal("view"), formKey: keySchema, key: keySchema }),
  z.strictObject({ type: z.literal("page"), key: keySchema }),
  z.strictObject({ type: z.literal("flow"), key: keySchema }),
]);

export const agentAppPlanRequirementSchema: z.ZodType<AgentAppPlanRequirement> = z.strictObject({
  key: keySchema,
  description: z.string().trim().min(1).max(1000),
  coveredBy: z.array(agentAppPlanRequirementTargetSchema).max(50).optional(),
  acceptance: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
});

export const agentAppPlanDegradationSchema: z.ZodType<AgentAppPlanDegradation> = z.strictObject({
  requirementKey: keySchema,
  reason: z.string().trim().min(1).max(1000),
  fallback: z.string().trim().min(1).max(1000),
  userImpact: z.string().trim().min(1).max(1000),
  severity: z.enum(["low", "medium", "high"]),
});

const permissionMemberIdsSchema = z.array(keySchema).min(1).max(200);

export const agentAppPlanMemberRangeSchema: z.ZodType<AgentAppPlanMemberRange> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("all-members") }),
  z.strictObject({ type: z.literal("users"), userIds: permissionMemberIdsSchema }),
  z.strictObject({ type: z.literal("roles"), roleIds: permissionMemberIdsSchema }),
  z.strictObject({ type: z.literal("departments"), departmentIds: permissionMemberIdsSchema }),
]);

const permissionReadSchema = z.strictObject({
  read: agentAppPlanMemberRangeSchema.optional(),
});

const agentAppPlanDataSourceScopeSchema: z.ZodType<AgentAppPlanDataSourceScope> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("all") }),
  z.strictObject({ type: z.literal("self") }),
  z.strictObject({ type: z.literal("current-department") }),
  z.strictObject({ type: z.literal("sibling-department") }),
  z.strictObject({ type: z.literal("sub-department") }),
  z.strictObject({ type: z.literal("custom-departments"), departmentIds: permissionMemberIdsSchema }),
  z.strictObject({ type: z.literal("from-form-field"), fieldKey: keySchema }),
]);

const agentAppPlanDataScopeSchema: z.ZodType<AgentAppPlanDataScope> = z.strictObject({
  members: agentAppPlanMemberRangeSchema,
  scope: agentAppPlanDataSourceScopeSchema,
  status: z.array(z.enum(["processing", "finished", "no-process"])).min(1).max(3).optional(),
});

const agentAppPlanFormPermissionsSchema: z.ZodType<AgentAppPlanFormPermissions> = z.strictObject({
  create: agentAppPlanMemberRangeSchema.optional(),
  read: agentAppPlanDataScopeSchema.optional(),
  update: agentAppPlanDataScopeSchema.optional(),
  delete: agentAppPlanDataScopeSchema.optional(),
});

const agentAppPlanFieldPermissionGroupSchema: z.ZodType<AgentAppPlanFieldPermissionGroup> = z.strictObject({
  members: agentAppPlanMemberRangeSchema,
  fields: z.record(keySchema, z.enum(["hidden", "visible", "editable"])),
});

export const agentAppPlanPermissionsSchema: z.ZodType<AgentAppPlanPermissions> = z.strictObject({
  application: z.strictObject({
    read: agentAppPlanMemberRangeSchema.optional(),
    update: agentAppPlanMemberRangeSchema.optional(),
    delete: agentAppPlanMemberRangeSchema.optional(),
  }).optional(),
  pages: z.record(keySchema, permissionReadSchema).optional(),
  forms: z.record(keySchema, agentAppPlanFormPermissionsSchema).optional(),
  views: z.record(keySchema, z.record(keySchema, permissionReadSchema)).optional(),
  fields: z.record(keySchema, z.array(agentAppPlanFieldPermissionGroupSchema).min(1).max(50)).optional(),
});

export const agentAppPlanSchema: z.ZodType<AgentAppPlan> = z.strictObject({
  schemaVersion: z.literal(AGENT_APP_PLAN_SCHEMA_VERSION),
  app: z.strictObject({
    name: nameSchema,
    description: descriptionSchema.optional(),
    groupId: z.string().trim().max(120).optional(),
    icon: z.string().max(4096).optional(),
  }),
  requirements: z.array(agentAppPlanRequirementSchema).max(50).optional(),
  degradations: z.array(agentAppPlanDegradationSchema).max(50).optional(),
  forms: z.array(agentAppPlanFormSchema).min(1).max(AGENT_APP_PLAN_LIMITS.maxForms),
  pages: z.array(agentAppPlanPageSchema).max(50).optional(),
  flows: z.array(agentFlowPlanSchema).max(AGENT_APP_PLAN_LIMITS.maxFlows).optional(),
  permissions: agentAppPlanPermissionsSchema.optional(),
  options: z.strictObject({
    homePageKey: z.string().min(1).max(AGENT_APP_PLAN_LIMITS.maxKeyLength).optional(),
  }).optional(),
});

export const agentAppPlanFieldPatchSchema: z.ZodType<AgentAppPlanFieldPatch> = z.lazy(() => z.strictObject({
  key: keySchema,
  name: nameSchema.optional(),
  widgetType: z.string().trim().min(1).max(120).optional(),
  required: z.boolean().optional(),
  requiredRule: agentAppPlanFieldConditionRuleSchema.optional(),
  unique: z.enum(["form", "global"]).optional(),
  readonly: z.boolean().optional(),
  hidden: z.boolean().optional(),
  description: descriptionSchema.optional(),
  placeholder: z.string().max(200).optional(),
  defaultValue: z.union([
    z.string().max(2000),
    z.number(),
    z.boolean(),
    z.array(z.string().max(500)).max(500),
  ]).optional(),
  defaultValueType: z.enum(["currentDate", "currentTime"]).optional(),
  enumOptions: z.array(enumOptionSchema).max(AGENT_APP_PLAN_LIMITS.maxEnumOptions).optional(),
  validation: fieldValidationSchema.optional(),
  formula: z.strictObject({
    path: z.enum(["default-formula", "compute-formula"]),
    expression: z.string().min(1).max(4000),
  }).optional(),
  quickCompute: quickComputeSchema.optional(),
  serialNumber: serialNumberRuleSchema.optional(),
  source: fieldSourceSchema.optional(),
  children: z.array(agentAppPlanFieldSchema).max(AGENT_APP_PLAN_LIMITS.maxFieldsPerForm).optional(),
}));

export const agentAppPlanViewPatchSchema: z.ZodType<AgentAppPlanViewPatch> = z.strictObject({
  key: keySchema,
  name: nameSchema.optional(),
  type: z.enum(["form", "table", "document", "category", "album"]).optional(),
  columns: viewFieldKeysSchema.optional(),
  hiddenColumns: viewFieldKeysSchema.optional(),
  columnOrder: viewFieldKeysSchema.optional(),
  filters: viewFilterRuleSchema.optional(),
  actions: z.array(viewActionSchema).max(20).optional(),
});

export const agentAppPlanFormPatchSchema: z.ZodType<AgentAppPlanFormPatch> = z.strictObject({
  key: keySchema,
  name: nameSchema.optional(),
  fields: z.array(agentAppPlanFieldPatchSchema).max(AGENT_APP_PLAN_LIMITS.maxFieldsPerForm).optional(),
  views: z.array(agentAppPlanViewPatchSchema).max(50).optional(),
  defaultSort: sortFieldsSchema.optional(),
});

export const agentAppPlanPagePatchSchema: z.ZodType<AgentAppPlanPagePatch> = z.strictObject({
  key: keySchema,
  name: nameSchema.optional(),
  group: z.string().trim().max(80).optional(),
  typography: z.enum(["board", "page"]).optional(),
  template: z.enum(["home", "dashboard"]).optional(),
  theme: dashboardThemeSchema.nullable().optional(),
  blocks: z.array(agentDashboardBlockSchema)
    .max(AGENT_APP_PLAN_LIMITS.maxDashboardBlocksPerPage)
    .optional(),
});

export const agentAppPlanSettingsPatchSchema: z.ZodType<AgentAppPlanSettingsPatch> = z.strictObject({
  homePageKey: z.union([
    z.string().max(AGENT_APP_PLAN_LIMITS.maxKeyLength),
    z.null(),
  ]).optional(),
});

export const agentAppPlanPatchSchema: z.ZodType<AgentAppPlanPatch> = z.strictObject({
  schemaVersion: z.literal(AGENT_APP_PLAN_SCHEMA_VERSION).optional(),
  app: z.strictObject({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    groupId: z.string().trim().max(120).optional(),
    icon: z.string().max(4096).optional(),
  }).optional(),
  settings: agentAppPlanSettingsPatchSchema.optional(),
  forms: z.array(agentAppPlanFormPatchSchema).max(AGENT_APP_PLAN_LIMITS.maxForms).optional(),
  pages: z.array(agentAppPlanPagePatchSchema).max(50).optional(),
  flows: z.array(agentFlowPlanSchema).max(AGENT_APP_PLAN_LIMITS.maxFlows).optional(),
});
