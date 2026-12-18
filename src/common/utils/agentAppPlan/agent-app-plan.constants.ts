import { RuleFunc } from "@common/types/nocode";
import type {
  AgentAppPlanFieldDataType,
  AgentAppPlanLimits,
  AgentAppPlanViewType,
  AgentFlowActionNodeType,
  AgentFlowTriggerNodeType,
  AgentFlowTriggerType,
} from "./agent-app-plan.types";

export const AGENT_APP_PLAN_SCHEMA_VERSION = "1.0" as const;


export const AGENT_APP_PLAN_FEATURES = {
  REQUIREMENTS: "requirements",
  DEGRADATIONS: "degradations",
  DASHBOARD_BLOCKS: "dashboard-blocks",
  PAGE_BLOCKS: "page-blocks",
  RUNTIME_VERIFY: "runtime-verify",
  SUMMARY_RUNTIME: "summary-runtime",
  VERIFY_AFTER_APPLY: "verify-after-apply",
  FIELD_SEMANTICS: "field-semantics",
  VIEW_FILTERS: "view-filters",
  VIEW_ACTIONS: "view-actions",
  FLOW_ACTIVATION: "flow-activation",
  FLOW_WRITE_HISTORY: "flow-write-history",
  SELECT_DATA: "select-data",
  PERMISSIONS: "permissions",
  APP_PREVIEW: "app-preview",
  APP_VERSIONS: "app-versions",
  CROSS_APP_DATA_SOURCE: "cross-app-data-source",
  CROSS_TABLE_WRITE: "cross-table-write",
  QUICK_COMPUTE: "quick-compute",
  DASHBOARD_TABLE_SORT: "dashboard-table-sort",
  FORM_DEFAULT_SORT: "form-default-sort",
} as const;

export const AGENT_APP_PLAN_SUPPORTED_FEATURES: readonly string[] = Object.values(
  AGENT_APP_PLAN_FEATURES,
);

export const AGENT_APP_PLAN_LIMITS: AgentAppPlanLimits = {
  maxForms: 50,
  maxFieldsPerForm: 500,
  maxFlows: 50,
  maxFlowNodes: 100,
  maxFlowBranches: 50,
  maxPlanBytes: 2 * 1024 * 1024,
  maxKeyLength: 64,
  maxNameLength: 80,
  maxExpressionLength: 2000,
  maxEnumOptions: 200,
  maxDashboardBlocksPerPage: 30,
  maxDashboardPages: 10,
  maxChartMeasures: 5,
  maxChartDimensions: 3,
  maxSortFields: 5,
  gridColumns: 60,
  gridRowHeight: 15,
};

export const AGENT_APP_PLAN_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;


export const AGENT_APP_PLAN_DASHBOARD_TABLE_DEFAULT_FIELDS = 8;


export const AGENT_APP_PLAN_DASHBOARD_GROUP_MAX_BLOCKS = 12;


export const AGENT_APP_PLAN_STAGE1_WIDGET_TYPES: ReadonlySet<string> = new Set([
  "widget.form.textInput",
  "widget.form.textarea",
  "widget.form.numberInput",
  "widget.form.amountInput",
  "widget.form.serialNumber",
  "widget.form.datePicker",
  "widget.form.dateRangePicker",
  "widget.form.timePicker",
  "widget.form.radioGroup",
  "widget.form.checkboxGroup",
  "widget.form.treeSelect",
  "widget.form.treeMultipleSelect",
  "widget.form.memberSelect",
  "widget.form.departmentSelect",
  "widget.form.subform",
  "widget.form.phoneInput",
  "widget.form.address",
  "widget.form.rate",
  "widget.form.position",
  "widget.form.tagInput",
  "widget.form.richTextEditor",
  "widget.form.markdownEditor",
  "widget.form.image-uploader",
  "widget.form.file-uploader",
  "widget.form.switch",
  "widget.form.hyperlink",
  "widget.form.autoCompute",
  "widget.form.handwrittenSignature",
  "widget.form.relatedData",
  "widget.form.selectData",
]);


export const AGENT_APP_PLAN_NON_DATA_WIDGET_TYPES: ReadonlySet<string> = new Set([
  "widget.form.selectData",
]);

export const isAgentAppPlanDataWidgetType = (widgetType: string): boolean => (
  !AGENT_APP_PLAN_NON_DATA_WIDGET_TYPES.has(widgetType)
);


export const isAgentAppPlanSortableWidgetType = (widgetType: string): boolean => {
  if (!isAgentAppPlanDataWidgetType(widgetType)) return false;
  const dataType = getAgentAppPlanFieldDataType(widgetType);
  if (!dataType) return false;
  if (dataType.subType === "subForm" || dataType.subType === "autoCompute") return false;
  return dataType.type !== "array" && dataType.type !== "object";
};

export const AGENT_APP_PLAN_COMPUTE_FORMULA_WIDGET_TYPES: ReadonlySet<string> = new Set([
  "widget.form.autoCompute",
]);


export const AGENT_APP_PLAN_DEFAULT_FORMULA_WIDGET_TYPES: ReadonlySet<string> = new Set([
  "widget.form.textInput",
  "widget.form.textarea",
  "widget.form.numberInput",
  "widget.form.amountInput",
  "widget.form.datePicker",
  "widget.form.timePicker",
  "widget.form.hyperlink",
]);

const AGENT_APP_PLAN_WIDGET_DATA_TYPES: Record<string, AgentAppPlanFieldDataType> = {
  "widget.form.textInput": { type: "string", subType: "text" },
  "widget.form.textarea": { type: "string" },
  "widget.form.numberInput": { type: "number", subType: "number" },
  "widget.form.amountInput": { type: "number", subType: "amount" },
  "widget.form.serialNumber": { type: "string", subType: "text" },
  "widget.form.datePicker": { type: "string", subType: "date" },
  "widget.form.dateRangePicker": { type: "object", subType: "daterange", valueType: "array" },
  "widget.form.timePicker": { type: "string", subType: "time" },
  "widget.form.radioGroup": { type: "string", subType: "text" },
  "widget.form.checkboxGroup": { type: "array" },
  "widget.form.treeSelect": { type: "string", subType: "text" },
  "widget.form.treeMultipleSelect": { type: "array" },
  "widget.form.memberSelect": { type: "array", subType: "account" },
  "widget.form.departmentSelect": { type: "array", subType: "department" },
  "widget.form.subform": { type: "string", subType: "subForm" },
  "widget.form.phoneInput": { type: "string", subType: "phone" },
  "widget.form.address": { type: "string" },
  "widget.form.rate": { type: "number", subType: "number" },
  "widget.form.position": { type: "string" },
  "widget.form.tagInput": { type: "array", subType: "tag" },
  "widget.form.richTextEditor": { type: "string", subType: "html" },
  "widget.form.markdownEditor": { type: "string", subType: "markdown" },
  "widget.form.image-uploader": { type: "array", subType: "image" },
  "widget.form.file-uploader": { type: "array", subType: "file" },
  "widget.form.switch": { type: "string", subType: "switch" },
  "widget.form.hyperlink": { type: "string", subType: "hyperlink" },
  "widget.form.autoCompute": { type: "number", subType: "autoCompute" },
  "widget.form.handwrittenSignature": { type: "string", subType: "signature" },
  "widget.form.relatedData": { type: "array", subType: "related" },
};

export const getAgentAppPlanFieldDataType = (
  widgetType: string,
): AgentAppPlanFieldDataType | undefined => AGENT_APP_PLAN_WIDGET_DATA_TYPES[widgetType];

const AGENT_APP_PLAN_DATA_TYPE_WIDGET = new Map<string, string>(
  Object.entries(AGENT_APP_PLAN_WIDGET_DATA_TYPES).map(([widgetType, dataType]) => [
    `${dataType.type}:${dataType.subType || ""}`,
    widgetType,
  ]),
);

export const getAgentAppPlanWidgetTypeByDataType = (
  type: string,
  subType?: string,
): string | undefined => AGENT_APP_PLAN_DATA_TYPE_WIDGET.get(`${type}:${subType || ""}`);

export const AGENT_APP_PLAN_ENUM_OPTION_KEYS: Record<string, string> = {
  "widget.form.radioGroup": "radiogroup-value-text-color-option",
  "widget.form.checkboxGroup": "checkbox-option",
};

export const AGENT_APP_PLAN_DEFAULT_VIEWS: ReadonlyArray<{
  key: string;
  name: string;
  type: AgentAppPlanViewType;
}> = [
  { key: "form", name: "表单", type: "form" },
  { key: "table", name: "数据管理表", type: "table" },
];

export const AGENT_APP_PLAN_ENUM_COLORS = [
  "rgba(16, 204, 85, 1)",
  "rgba(18, 184, 178, 1)",
  "rgba(31, 128, 255, 1)",
  "rgba(127, 102, 255, 1)",
  "rgba(202, 94, 235, 1)",
  "rgba(242, 97, 189, 1)",
  "rgba(255, 92, 97, 1)",
] as const;

export const AGENT_APP_PLAN_FLOW_TRIGGER_NODE_TYPE: Record<
  AgentFlowTriggerType,
  AgentFlowTriggerNodeType
> = {
  submit: "trigger-operation",
  manual: "trigger-operation",
  update: "trigger-data-change",
  schedule: "trigger-time-task",
};

export const AGENT_APP_PLAN_FLOW_ACTION_NODE_TYPES: ReadonlySet<AgentFlowActionNodeType> = new Set([
  "approval",
  "notify",
  "transact",
  "condition-branch",
  "add-data",
  "edit-data",
]);

export const AGENT_APP_PLAN_FLOW_TIME_TASK_SCHEDULE_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type AgentAppPlanFieldConditionKind =
  | "text"
  | "numeric"
  | "temporal"
  | "option"
  | "org"
  | "boolean";

const AGENT_APP_PLAN_FIELD_CONDITION_KIND: Record<string, AgentAppPlanFieldConditionKind> = {
  "widget.form.switch": "boolean",
  "widget.form.datePicker": "temporal",
  "widget.form.dateRangePicker": "temporal",
  "widget.form.timePicker": "temporal",
  "widget.form.numberInput": "numeric",
  "widget.form.amountInput": "numeric",
  "widget.form.rate": "numeric",
  "widget.form.autoCompute": "numeric",
  "widget.form.radioGroup": "option",
  "widget.form.checkboxGroup": "option",
  "widget.form.treeSelect": "option",
  "widget.form.treeMultipleSelect": "option",
  "widget.form.relatedData": "option",
  "widget.form.tagInput": "option",
  "widget.form.memberSelect": "org",
  "widget.form.departmentSelect": "org",
};

export const getAgentAppPlanFieldConditionKind = (
  widgetType: string,
): AgentAppPlanFieldConditionKind => (
  AGENT_APP_PLAN_FIELD_CONDITION_KIND[widgetType] || "text"
);

export const AGENT_APP_PLAN_CONDITION_COMPARISON_BUCKET: Record<
  AgentAppPlanFieldConditionKind,
  string
> = {
  text: "text",
  option: "text",
  numeric: "numeric",
  temporal: "temporal",
  org: "org",
  boolean: "boolean",
};

const TEXT_FUNCS = [
  RuleFunc.EQUAL,
  RuleFunc.NOT_EQUAL,
  RuleFunc.EMPTY,
  RuleFunc.NOT_EMPTY,
  RuleFunc.CONTAIN,
  RuleFunc.NOT_CONTAIN,
];

export const AGENT_APP_PLAN_CONDITION_FUNCS: Record<
  AgentAppPlanFieldConditionKind,
  readonly RuleFunc[]
> = {
  text: TEXT_FUNCS,
  numeric: [
    RuleFunc.EQUAL,
    RuleFunc.NOT_EQUAL,
    RuleFunc.GT,
    RuleFunc.LT,
    RuleFunc.GTE,
    RuleFunc.LTE,
    RuleFunc.EMPTY,
    RuleFunc.NOT_EMPTY,
  ],
  temporal: [
    RuleFunc.TIME_EQUAL,
    RuleFunc.TIME_NOT_EQUAL,
    RuleFunc.TIME_LTE,
    RuleFunc.TIME_BETWEEN,
    RuleFunc.EMPTY,
    RuleFunc.NOT_EMPTY,
  ],
  option: [
    RuleFunc.EQUAL,
    RuleFunc.NOT_EQUAL,
    RuleFunc.IN,
    RuleFunc.NOT_IN,
    RuleFunc.CONTAIN_ANY,
    RuleFunc.CONTAIN_ALL,
    RuleFunc.EMPTY,
    RuleFunc.NOT_EMPTY,
  ],
  org: [
    RuleFunc.BELONG,
    RuleFunc.NOT_BELONG,
    RuleFunc.EMPTY,
    RuleFunc.NOT_EMPTY,
  ],
  boolean: [
    RuleFunc.TRUE,
    RuleFunc.FALSE,
    RuleFunc.EQUAL,
    RuleFunc.NOT_EQUAL,
    RuleFunc.EMPTY,
    RuleFunc.NOT_EMPTY,
  ],
};

export const AGENT_APP_PLAN_ARRAY_CONDITION_FUNCS: ReadonlySet<RuleFunc> = new Set([
  RuleFunc.IN,
  RuleFunc.NOT_IN,
  RuleFunc.CONTAIN_ANY,
  RuleFunc.CONTAIN_ALL,
]);

export const AGENT_APP_PLAN_RANGE_CONDITION_FUNCS: ReadonlySet<RuleFunc> = new Set([
  RuleFunc.TIME_BETWEEN,
  RuleFunc.BETWEEN,
]);

export const AGENT_APP_PLAN_FLOW_NODE_STATUS_MAP = {
  finished: "finished",
  rejected: "rejected",
  skipped: "skipped",
  canceled: "canceled",
} as const;
