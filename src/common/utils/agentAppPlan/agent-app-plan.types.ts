import type {
  ConditionBranchConditionGroup,
  ProcessFlowOptions,
  ProcessNodeType,
  WidgetSoul,
} from "@common/types/project";
import type { NocodeBody, RuleFunc } from "@common/types/nocode";

export type AgentAppPlanSchemaVersion = "1.0";

export type AgentAppPlanFormulaPath = "default-formula" | "compute-formula";

export type AgentAppPlanEnumOptionInput = string | {
  label: string;
  value: string;
};

export type AgentAppPlanEnumOption = {
  label: string;
  value: string;
};

export type AgentAppPlanFieldDefaultValue = string | number | boolean | string[];


export type AgentAppPlanFieldDefaultType = "currentDate" | "currentTime";

export type AgentAppPlanFormulaPlan = {
  path: AgentAppPlanFormulaPath;
  expression: string;
};

export type AgentAppPlanQuickComputeAggregate = "sum" | "avg" | "max" | "min" | "count";

export type AgentAppPlanQuickComputeCondition = {
  
  fieldKey: string;
  func: RuleFunc;
  
  valueFieldKey?: string;
  
  value?: AgentAppPlanFilterValue;
};


export type AgentAppPlanQuickCompute = {
  
  formKey: string;
  
  fieldKey: string;
  
  aggregate?: AgentAppPlanQuickComputeAggregate;
  filter?: {
    logic: "AND" | "OR";
    conditions: AgentAppPlanQuickComputeCondition[];
  };
};

export type AgentAppPlanFieldReference = {
  type?: "field";
  formKey: string;
  fieldKey: string;
};

export type AgentAppPlanRelatedFormSource = {
  type: "related-form";
  formKey: string;
  multiple?: boolean;
  filter?: AgentAppPlanFilterRule;
};

export type AgentAppPlanOtherDataSourceSource = {
  type: "other-data-source";
  appId: string;
  tableUID: string;
  multiple?: boolean;
};


export type AgentAppPlanSelectDataSource = {
  type: "select-data";
  formKey: string;
  filter?: AgentAppPlanFilterRule;
  fillMappings: Array<{
    targetFieldKey: string;
    sourceFieldKey: string;
  }>;
};

export type AgentAppPlanFieldSource =
  | AgentAppPlanFieldReference
  | AgentAppPlanRelatedFormSource
  | AgentAppPlanOtherDataSourceSource
  | AgentAppPlanSelectDataSource;

export type AgentAppPlanConditionValue =
  | string
  | number
  | boolean
  | null
  | Array<string | number | boolean>;

export type AgentAppPlanConditionRule = {
  logic: "AND" | "OR";
  conditions: Array<{
    fieldKey: string;
    func: RuleFunc;
    value?: AgentAppPlanConditionValue;
  }>;
};

export type AgentAppPlanFieldValidation = {
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  message?: string;
};

export type AgentAppPlanSerialNumberDate =
  | "YYYY"
  | "YYYYMM"
  | "YYYY-MM"
  | "YYYY/MM"
  | "YYYYMMDD";

export type AgentAppPlanSerialNumberResetCycle =
  | "none"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly";


export type AgentAppPlanSerialNumber = {
  prefix?: string;
  date?: AgentAppPlanSerialNumberDate;
  
  field?: string;
  
  separator?: string;
  digitLength?: number;
  digitFixed?: boolean;
  resetCycle?: AgentAppPlanSerialNumberResetCycle;
  startValue?: number;
};

export type AgentAppPlanField = {
  key: string;
  name: string;
  widgetType: string;
  required?: boolean;
  requiredRule?: AgentAppPlanConditionRule;
  unique?: "form" | "global";
  readonly?: boolean;
  hidden?: boolean;
  description?: string;
  placeholder?: string;
  defaultValue?: AgentAppPlanFieldDefaultValue;
  defaultValueType?: AgentAppPlanFieldDefaultType;
  enumOptions?: AgentAppPlanEnumOptionInput[];
  validation?: AgentAppPlanFieldValidation;
  formula?: AgentAppPlanFormulaPlan;
  quickCompute?: AgentAppPlanQuickCompute;
  serialNumber?: AgentAppPlanSerialNumber;
  source?: AgentAppPlanFieldSource;
  children?: AgentAppPlanField[];
};

export type AgentAppPlanViewType = "form" | "table" | "document" | "category" | "album";

export type AgentAppPlanFilterValue =
  | string
  | number
  | boolean
  | null
  | Array<string | number | boolean>;

export type AgentAppPlanFilterCondition = {
  fieldKey: string;
  func: RuleFunc;
  value?: AgentAppPlanFilterValue;
};

export type AgentAppPlanFilterRule = {
  logic: "AND" | "OR";
  conditions: AgentAppPlanFilterCondition[];
};

export type AgentAppPlanViewActionTarget = "record" | "view_all" | "view_selected";

export type AgentAppPlanViewAction = {
  key: string;
  name: string;
  target: AgentAppPlanViewActionTarget;
  behavior: {
    type: "trigger-process";
    flowKey: string;
  };
};

export type AgentAppPlanView = {
  key: string;
  name: string;
  type: AgentAppPlanViewType;
  columns?: string[];
  hiddenColumns?: string[];
  columnOrder?: string[];
  filters?: AgentAppPlanFilterRule;
  actions?: AgentAppPlanViewAction[];
};


export type AgentAppPlanSortField = {
  fieldKey: string;
  order: "asc" | "desc";
};

export type AgentAppPlanForm = {
  key: string;
  name: string;
  group?: string;
  description?: string;
  fields: AgentAppPlanField[];
  views?: AgentAppPlanView[];
  
  titleFieldKey?: string;
  
  defaultSort?: AgentAppPlanSortField[];
};

export type AgentAppPlanPageTypography = "board" | "page";

export type AgentAppPlanPageTemplate = "home" | "dashboard";

export type AgentDashboardThemePreset = "classic" | "slate" | "warm";


export type AgentDashboardTheme = {
  preset?: AgentDashboardThemePreset;
  
  background?: string;
  
  surface?: string;
  
  text?: string;
  
  titleSize?: number;
};

export type AgentAppPlanPage = {
  key: string;
  name: string;
  
  group?: string;
  typography: AgentAppPlanPageTypography;
  template: AgentAppPlanPageTemplate;
  
  theme?: AgentDashboardTheme | null;
  blocks?: AgentDashboardBlock[];
};

export type AgentDashboardBlockType =
  | "metric"
  | "trend"
  | "chart"
  | "table"
  | "pivot"
  | "filter"
  | "text"
  | "section"
  | "group"
  | "quick-entry";

export type AgentDashboardLayout = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type AgentDashboardValueFormat = "number" | "currency" | "percent";

export type AgentDashboardAggregate = "sum" | "avg" | "count" | "max" | "min" | "distinct";

export type AgentDashboardBucket = "day" | "week" | "month" | "quarter" | "year";

export type AgentDashboardDimension = {
  fieldKey: string;
  bucket?: AgentDashboardBucket;
  label?: string;
};

export type AgentDashboardMeasure = {
  fieldKey?: string;
  aggregate: AgentDashboardAggregate;
  label?: string;
  format?: AgentDashboardValueFormat;
  currencyCode?: string;
};

export type AgentDashboardChartKind =
  | "column"
  | "bar"
  | "line"
  | "area"
  | "pie"
  | "donut"
  | "funnel"
  | "gauge"
  | "radar"
  | "scatter";

export type AgentDashboardFilterControl = "select" | "multiSelect" | "dateRange" | "numberRange";

export type AgentDashboardFilterTarget = {
  blockKey: string;
  fieldKey?: string;
};

export type AgentDashboardBlockBase = {
  key: string;
  type: AgentDashboardBlockType;
  title?: string;
  formKey?: string;
  layout?: AgentDashboardLayout | "auto";
  description?: string;
};

export type AgentDashboardMetricBlock = AgentDashboardBlockBase & {
  type: "metric";
  formKey: string;
  viewKey?: string;
  value: AgentDashboardMeasure;
  format?: AgentDashboardValueFormat;
  currencyCode?: string;
};


export type AgentDashboardTrendBlock = AgentDashboardBlockBase & {
  type: "trend";
  formKey: string;
  viewKey?: string;
  value: AgentDashboardMeasure;
  format?: AgentDashboardValueFormat;
  currencyCode?: string;
};

export type AgentDashboardChartBlock = AgentDashboardBlockBase & {
  type: "chart";
  formKey: string;
  viewKey?: string;
  chart: AgentDashboardChartKind;
  dimensions: AgentDashboardDimension[];
  measures: AgentDashboardMeasure[];
  seriesBy?: string;
  stack?: boolean;
  sort?: { by: "measure" | "dimension"; index?: number; order: "asc" | "desc" };
  limit?: number;
  showLegend?: boolean;
  showLabel?: boolean;
};

export type AgentDashboardTableBlock = AgentDashboardBlockBase & {
  type: "table";
  formKey: string;
  fields?: string[];
  viewKey?: string;
  sort?: AgentAppPlanSortField[];
  limit?: number;
  showIndex?: boolean;
  exportable?: boolean;
};

export type AgentDashboardPivotBlock = AgentDashboardBlockBase & {
  type: "pivot";
  formKey: string;
  viewKey?: string;
  rows: AgentDashboardDimension[];
  columns: AgentDashboardDimension[];
  indicators: AgentDashboardMeasure[];
};

export type AgentDashboardFilterBlock = AgentDashboardBlockBase & {
  type: "filter";
  fieldKey: string;
  control: AgentDashboardFilterControl;
  targets: AgentDashboardFilterTarget[];
  defaultValue?: string | string[] | [string, string] | [number, number];
};

export type AgentDashboardTextBlock = AgentDashboardBlockBase & {
  type: "text";
  content: string;
  align?: "left" | "center" | "right";
};


export type AgentDashboardSectionBlock = AgentDashboardBlockBase & {
  type: "section";
  title: string;
};


export type AgentDashboardGroupBlock = AgentDashboardBlockBase & {
  type: "group";
  blocks: AgentDashboardBlock[];
};

export type AgentDashboardQuickEntryItem = {
  label: string;
  formKey?: string;
};


export type AgentDashboardQuickEntryBlock = AgentDashboardBlockBase & {
  type: "quick-entry";
  items: AgentDashboardQuickEntryItem[];
};

export type AgentDashboardBlock =
  | AgentDashboardMetricBlock
  | AgentDashboardTrendBlock
  | AgentDashboardChartBlock
  | AgentDashboardTableBlock
  | AgentDashboardPivotBlock
  | AgentDashboardFilterBlock
  | AgentDashboardTextBlock
  | AgentDashboardSectionBlock
  | AgentDashboardGroupBlock
  | AgentDashboardQuickEntryBlock;

export type AgentFlowTriggerType = "submit" | "update" | "manual" | "schedule";

export type AgentFlowTriggerNodeType =
  | "trigger-operation"
  | "trigger-data-change"
  | "trigger-time-task";

export type AgentFlowActionNodeType =
  | "approval"
  | "notify"
  | "transact"
  | "condition-branch"
  | "add-data"
  | "edit-data";

export type AgentFlowNodeType = AgentFlowTriggerNodeType | AgentFlowActionNodeType;

export type AgentFlowLiteral =
  | string
  | number
  | boolean
  | null
  | Array<string | number | boolean>;

export type AgentFlowOwner =
  | { type: "submitter" }
  | { type: "member"; userIds: string[] }
  | { type: "role"; roleIds: string[] }
  | { type: "department"; departmentIds: string[] }
  | { type: "department-manager"; level?: number; mode?: "up" | "down" }
  | { type: "form-member"; fieldKey: string }
  | { type: "form-department"; fieldKey: string };

export type AgentFlowNodeStatus = "finished" | "rejected" | "skipped" | "canceled";

export type AgentFlowCondition =
  | { type: "CUSTOM"; func: RuleFunc; fieldKey: string; value: AgentFlowLiteral }
  | { type: "FORM"; func: RuleFunc; fieldKey: string; valueFieldKey: string }
  | { type: "NODE"; func: RuleFunc; nodeKey: string; value: AgentFlowNodeStatus };

export type AgentFlowConditionGroup = AgentFlowCondition[];

export type AgentFlowFieldMapping =
  | { targetFieldKey: string; sourceFieldKey: string }
  | { targetFieldKey: string; value: AgentFlowLiteral }
  | { targetFieldKey: string; expression: string };

export type AgentFlowTargetFilter =
  | { fieldKey: string; func: RuleFunc; valueFieldKey: string }
  | { fieldKey: string; func: RuleFunc; value: AgentFlowLiteral };

export type AgentFlowTriggerOptions = {
  triggerMode?: "each_record" | "view_context_once";
  changeType?: Array<"add" | "edit" | "delete">;
  
  crossTableExecutionMode?: "immediate" | "post_finish";
  
  waitCrossTableFlowCompletion?: boolean;
};

export type AgentFlowNode = {
  nodeKey: string;
  type: AgentFlowActionNodeType;
  name?: string;
  approver?: AgentFlowOwner;
  notifier?: AgentFlowOwner;
  transactor?: AgentFlowOwner;
  approverType?: "and" | "or" | "sequential";
  allowReject?: boolean;
  allowRevert?: boolean;
  requireComments?: boolean;
  targetFormKey?: string;
  fieldMappings?: AgentFlowFieldMapping[];
  targetScope?: "current" | "history";
  targetFilter?: AgentFlowTargetFilter[];
  onMissing?: "skip" | "create";
  expect?: "single" | "multiple";
  
  applyOnce?: boolean;
  
  triggerTargetProcess?: boolean;
  
  allowLinkageFill?: boolean;
  branches?: AgentFlowBranch[];
};

export type AgentFlowBranch = {
  branchKey: string;
  label?: string;
  conditions?: AgentFlowConditionGroup[];
  nodes: AgentFlowNode[];
};

export type AgentFlowTriggerNode = {
  nodeKey: string;
  type: AgentFlowTriggerNodeType;
  name?: string;
  options?: AgentFlowTriggerOptions;
};

export type AgentFlowTriggerBranch = {
  branchKey: string;
  triggerNode: AgentFlowTriggerNode;
  nodes: AgentFlowNode[];
};

export type AgentFlowPlan = {
  key: string;
  name?: string;
  formKey: string;
  trigger: {
    type: AgentFlowTriggerType;
    schedule?: string;
  };
  triggerBranches: AgentFlowTriggerBranch[];
};

export type AgentAppPlanOrgRole = {
  id: string;
  name?: string;
};

export type AgentAppPlanOrgDepartment = {
  id: string;
  name?: string;
  parent?: string;
};

export type AgentAppPlanOrgUser = {
  id: string;
  name?: string;
  departments?: string[];
};

export type AgentAppPlanOrgContext = {
  roles: AgentAppPlanOrgRole[];
  departments: AgentAppPlanOrgDepartment[];
  users: AgentAppPlanOrgUser[];
};

export type AgentAppPlanApp = {
  name: string;
  description?: string;
  groupId?: string;
  icon?: string;
};

export type AgentAppPlanRequirementTarget =
  | { type: "form"; key: string }
  | { type: "field"; formKey: string; key: string }
  | { type: "view"; formKey: string; key: string }
  | { type: "page"; key: string }
  | { type: "flow"; key: string };

export type AgentAppPlanRequirement = {
  key: string;
  description: string;
  coveredBy?: AgentAppPlanRequirementTarget[];
  acceptance?: string[];
};

export type AgentAppPlanDegradationSeverity = "low" | "medium" | "high";

export type AgentAppPlanDegradation = {
  requirementKey: string;
  reason: string;
  fallback: string;
  userImpact: string;
  severity: AgentAppPlanDegradationSeverity;
};

export type AgentAppPlanMemberRange =
  | { type: "all-members" }
  | { type: "users"; userIds: string[] }
  | { type: "roles"; roleIds: string[] }
  | { type: "departments"; departmentIds: string[] };

export type AgentAppPlanDataScopeType =
  | "all"
  | "self"
  | "current-department"
  | "sibling-department"
  | "sub-department"
  | "custom-departments"
  | "from-form-field";

export type AgentAppPlanDataScopeStatus = "processing" | "finished" | "no-process";

export type AgentAppPlanDataSourceScope =
  | { type: "all" }
  | { type: "self" }
  | { type: "current-department" }
  | { type: "sibling-department" }
  | { type: "sub-department" }
  | { type: "custom-departments"; departmentIds: string[] }
  | { type: "from-form-field"; fieldKey: string };

export type AgentAppPlanDataScope = {
  members: AgentAppPlanMemberRange;
  scope: AgentAppPlanDataSourceScope;
  
  status?: AgentAppPlanDataScopeStatus[];
};

export type AgentAppPlanFormPermissions = {
  create?: AgentAppPlanMemberRange;
  read?: AgentAppPlanDataScope;
  update?: AgentAppPlanDataScope;
  delete?: AgentAppPlanDataScope;
};

export type AgentAppPlanFieldPermissionGroup = {
  members: AgentAppPlanMemberRange;
  fields: Record<string, "hidden" | "visible" | "editable">;
};

export type AgentAppPlanPermissions = {
  application?: {
    read?: AgentAppPlanMemberRange;
    update?: AgentAppPlanMemberRange;
    delete?: AgentAppPlanMemberRange;
  };
  pages?: Record<string, { read?: AgentAppPlanMemberRange }>;
  forms?: Record<string, AgentAppPlanFormPermissions>;
  views?: Record<string, Record<string, { read?: AgentAppPlanMemberRange }>>;
  fields?: Record<string, AgentAppPlanFieldPermissionGroup[]>;
};

export type AgentAppPlan = {
  schemaVersion: AgentAppPlanSchemaVersion;
  app: AgentAppPlanApp;
  requirements?: AgentAppPlanRequirement[];
  degradations?: AgentAppPlanDegradation[];
  forms: AgentAppPlanForm[];
  pages?: AgentAppPlanPage[];
  flows?: AgentFlowPlan[];
  permissions?: AgentAppPlanPermissions;
  options?: {
    homePageKey?: string;
  };
};

export type AgentAppPlanFieldPatch = Partial<AgentAppPlanField> & {
  key: string;
};

export type AgentAppPlanViewPatch = Partial<AgentAppPlanView> & {
  key: string;
};

export type AgentAppPlanFormPatch = {
  key: string;
  name?: string;
  fields?: AgentAppPlanFieldPatch[];
  views?: AgentAppPlanViewPatch[];
  defaultSort?: AgentAppPlanSortField[];
};

export type AgentAppPlanPagePatch = Partial<Omit<AgentAppPlanPage, "key">> & {
  key: string;
};

export type AgentAppPlanSettingsPatch = {
  
  homePageKey?: string | null;
};

export type AgentAppPlanPatch = {
  schemaVersion?: AgentAppPlanSchemaVersion;
  app?: Partial<AgentAppPlanApp>;
  settings?: AgentAppPlanSettingsPatch;
  forms?: AgentAppPlanFormPatch[];
  pages?: AgentAppPlanPagePatch[];
  
  flows?: AgentFlowPlan[];
};

export type AgentAppPlanLimits = {
  maxForms: number;
  maxFieldsPerForm: number;
  maxFlows: number;
  maxFlowNodes: number;
  maxFlowBranches: number;
  maxPlanBytes: number;
  maxKeyLength: number;
  maxNameLength: number;
  maxExpressionLength: number;
  maxEnumOptions: number;
  maxDashboardBlocksPerPage: number;
  maxDashboardPages: number;
  maxChartMeasures: number;
  maxChartDimensions: number;
  maxSortFields: number;
  gridColumns: number;
  gridRowHeight: number;
};

export type AgentAppPlanIssueCode =
  | "PLAN_SCHEMA_INVALID"
  | "UPDATE_FIELD_UNSAFE"
  | "UPDATE_TARGET_INVALID"
  | "PLAN_UNKNOWN_FIELD"
  | "PLAN_KEY_INVALID"
  | "PLAN_KEY_DUPLICATE"
  | "PLAN_NAME_DUPLICATE"
  | "PLAN_WIDGET_UNKNOWN"
  | "PLAN_WIDGET_UNSUPPORTED"
  | "PLAN_WIDGET_REQUIREMENT_MISSING"
  | "PLAN_WIDGET_OPTION_UNSUPPORTED"
  | "PLAN_WIDGET_CHILDREN_UNSUPPORTED"
  | "PLAN_REF_MISSING"
  | "PLAN_REF_AMBIGUOUS"
  | "PLAN_RELATION_SOURCE_INVALID"
  | "PLAN_RELATION_UNSUPPORTED"
  | "PLAN_FILL_MAPPING_INVALID"
  | "PLAN_FORMULA_INVALID"
  | "PLAN_FORMULA_CROSS_FORM_UNSUPPORTED"
  | "PLAN_FORMULA_TITLE_MISMATCH"
  | "PLAN_FIELD_SEMANTIC_INVALID"
  | "PLAN_FIELD_SEMANTIC_CONFLICT"
  | "PLAN_VIEW_SEMANTIC_INVALID"
  | "PLAN_PAGE_TYPOGRAPHY_MISMATCH"
  | "PLAN_PAGE_BLOCKS_EMPTY"
  | "PLAN_PAGE_BLOCK_UNSUPPORTED"
  | "PLAN_PAGE_QUICK_ENTRY_INVALID"
  | "PLAN_DASHBOARD_TYPOGRAPHY_MISMATCH"
  | "PLAN_DASHBOARD_THEME_UNSUPPORTED"
  | "PLAN_DASHBOARD_BLOCK_KEY_DUPLICATE"
  | "PLAN_DASHBOARD_BLOCK_TYPE_UNKNOWN"
  | "PLAN_DASHBOARD_BLOCK_LIMIT"
  | "PLAN_DASHBOARD_CHART_KIND_UNSUPPORTED"
  | "PLAN_DASHBOARD_SOURCE_REQUIRED"
  | "PLAN_DASHBOARD_FIELD_NOT_FOUND"
  | "PLAN_DASHBOARD_VIEW_NOT_FOUND"
  | "PLAN_DASHBOARD_MEASURE_MISSING"
  | "PLAN_DASHBOARD_DIMENSION_MISSING"
  | "PLAN_DASHBOARD_AGG_FIELD_TYPE_MISMATCH"
  | "PLAN_DASHBOARD_BUCKET_FIELD_TYPE_MISMATCH"
  | "PLAN_DASHBOARD_RELATED_DIMENSION_UNSUPPORTED"
  | "PLAN_DASHBOARD_FEATURE_UNSUPPORTED"
  | "PLAN_DASHBOARD_SAME_FORM_REQUIRED"
  | "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND"
  | "PLAN_DASHBOARD_FILTER_TARGET_UNSUPPORTED"
  | "PLAN_DASHBOARD_FILTER_FIELD_NOT_ON_TARGET"
  | "PLAN_DASHBOARD_LAYOUT_OUT_OF_BOUNDS"
  | "PLAN_DASHBOARD_LAYOUT_TOO_SMALL"
  | "PLAN_DASHBOARD_LAYOUT_OVERLAP"
  | "PLAN_DASHBOARD_NO_FILTER"
  | "PLAN_DASHBOARD_NO_PRIMARY_METRIC"
  | "PLAN_DASHBOARD_TABLE_TOO_MANY_FIELDS"
  | "PLAN_DASHBOARD_MOBILE_OVERFLOW"
  | "PLAN_SORT_FIELD_UNSUPPORTED"
  | "PLAN_REQUIREMENT_KEY_INVALID"
  | "PLAN_REQUIREMENT_KEY_DUPLICATE"
  | "PLAN_REQUIREMENT_REF_MISSING"
  | "PLAN_REQUIREMENT_UNCOVERED"
  | "PLAN_DEGRADATION_REF_MISSING"
  | "PLAN_PERMISSION_REF_MISSING"
  | "PLAN_PERMISSION_RANGE_INVALID"
  | "CAPABILITY_DEGRADED"
  | "PLAN_FLOW_UNSUPPORTED"
  | "PLAN_FLOW_NODE_UNSUPPORTED"
  | "PLAN_FLOW_NODE_REQUIREMENT_MISSING"
  | "PLAN_FLOW_TRIGGER_CONFLICT"
  | "PLAN_FLOW_BRANCH_INVALID"
  | "PLAN_FLOW_CONDITION_INVALID"
  | "ORG_ROLE_NOT_FOUND"
  | "ORG_DEPARTMENT_NOT_FOUND"
  | "ORG_USER_NOT_FOUND"
  | "LIMIT_TOO_MANY_FORMS"
  | "LIMIT_TOO_MANY_FIELDS"
  | "LIMIT_TOO_MANY_FLOWS"
  | "LIMIT_PLAN_TOO_LARGE";

export type AgentAppPlanIssue = {
  severity: "error" | "warning";
  code: AgentAppPlanIssueCode;
  path: string;
  message: string;
  hint?: string;
  details?: Record<string, unknown>;
};

export type AgentAppPlanFidelityCode =
  | "PLAN_DASHBOARD_FEATURE_IGNORED"
  | "PLAN_DASHBOARD_FEATURE_PARTIAL";

export type AgentAppPlanFidelityNote = {
  code: AgentAppPlanFidelityCode;
  path: string;
  feature: string;
  message: string;
  hint?: string;
  details?: Record<string, unknown>;
};

export type ValidateAgentAppPlanResult = {
  valid: boolean;
  errors: AgentAppPlanIssue[];
  warnings: AgentAppPlanIssue[];
  plan?: AgentAppPlan;
  planHash?: string;
  coverage?: AgentAppPlanCoverageReport;
  capabilities?: AgentAppPlanCapabilityReport;
  fidelity?: AgentAppPlanFidelityNote[];
};

export type AgentAppPlanRequirementCoverageStatus = "declared" | "uncovered" | "degraded";

export type AgentAppPlanRequirementCoverage = {
  key: string;
  description: string;
  coveredBy: string[];
  status: AgentAppPlanRequirementCoverageStatus;
  degradation?: {
    fallback: string;
    severity: AgentAppPlanDegradationSeverity;
  };
};

export type AgentAppPlanCoverageReport = {
  requirements: AgentAppPlanRequirementCoverage[];
  summary: {
    total: number;
    declared: number;
    uncovered: number;
    degraded: number;
  };
};

export type AgentAppPlanUnsupportedCapability = {
  feature: string;
  fallback?: string;
  severity: AgentAppPlanDegradationSeverity;
  message: string;
};

export type AgentAppPlanCapabilityReport = {
  schemaVersion: AgentAppPlanSchemaVersion;
  capabilityVersion: string;
  supportedFeatures: string[];
  unsupported: AgentAppPlanUnsupportedCapability[];
};

export type AgentAppPlanIdFactory = {
  connectionUID(): string;
  tableUID(): string;
  fieldId(): string;
  widgetId(): string;
  viewUID(): string;
  pageId(): string;
  flowId(): string;
  flowUID(): string;
};

export type NormalizedAgentAppPlanField = {
  key: string;
  name: string;
  widgetType: string;
  fieldId: string;
  widgetId: string;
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
  formula?: AgentAppPlanFormulaPlan;
  quickCompute?: AgentAppPlanQuickCompute;
  serialNumber?: AgentAppPlanSerialNumber;
  source?: AgentAppPlanFieldSource;
  subTableUID?: string;
  compiledFormula?: string;
  children?: NormalizedAgentAppPlanField[];
};

export type NormalizedAgentAppPlanFormulaBinding = {
  fieldKey: string;
  fieldName: string;
  widgetId: string;
  widgetType?: string;
  token: string;
  fieldPath?: string;
  formulaPaths: AgentAppPlanFormulaPath[];
};

export type NormalizedAgentAppPlanView = {
  key: string;
  name: string;
  type: AgentAppPlanViewType;
  viewUID: string;
  columns?: string[];
  hiddenColumns?: string[];
  columnOrder?: string[];
  filters?: AgentAppPlanFilterRule;
  actions?: AgentAppPlanViewAction[];
};

export type NormalizedAgentAppPlanForm = {
  key: string;
  name: string;
  group?: string;
  description?: string;
  tableUID: string;
  fields: NormalizedAgentAppPlanField[];
  views: NormalizedAgentAppPlanView[];
  formulaBindings: NormalizedAgentAppPlanFormulaBinding[];
  titleFieldKey?: string;
  defaultSort?: AgentAppPlanSortField[];
};

type NormalizeAgentDashboardBlock<Block extends AgentDashboardBlock> =
  Block extends { type: "group"; blocks: AgentDashboardBlock[] }
    ? Omit<Block, "blocks"> & {
      widgetUid: string;
      blocks: NormalizeAgentDashboardBlock<Block["blocks"][number]>[];
    }
    : Block & { widgetUid: string };

export type NormalizedAgentDashboardBlock = NormalizeAgentDashboardBlock<AgentDashboardBlock>;

export type NormalizedAgentAppPlanPage = {
  key: string;
  name: string;
  group?: string;
  typography: AgentAppPlanPageTypography;
  template: AgentAppPlanPageTemplate;
  pageId: string;
  theme?: AgentDashboardTheme;
  blocks?: NormalizedAgentDashboardBlock[];
};

export type NormalizedAgentFlowNode = {
  key: string;
  uid: string;
  type: AgentFlowNodeType;
  name: string;
  processNodeType: ProcessNodeType;
  options: ProcessFlowOptions;
  branches?: NormalizedAgentFlowBranch[];
};

export type NormalizedAgentFlowBranch = {
  key: string;
  uid: string;
  settingUID: string;
  label: string;
  isFallback: boolean;
  sourceTables?: ProcessFlowOptions["sourceTables"];
  conditions: ConditionBranchConditionGroup[];
  nodes: NormalizedAgentFlowNode[];
};

export type NormalizedAgentFlowTriggerBranch = {
  key: string;
  uid: string;
  trigger: NormalizedAgentFlowNode;
  nodes: NormalizedAgentFlowNode[];
};

export type NormalizedAgentFlow = {
  key: string;
  name: string;
  flowId: string;
  formKey: string;
  formUID: string;
  triggerType: AgentFlowTriggerType;
  triggerBranches: NormalizedAgentFlowTriggerBranch[];
  nodeCount: number;
  branchCount: number;
};

export type NormalizedAgentAppPlanPermissions = NonNullable<NocodeBody["permissions"]>;

export type NormalizedAgentAppPlan = {
  schemaVersion: AgentAppPlanSchemaVersion;
  planHash: string;
  app: AgentAppPlanApp;
  requirements?: AgentAppPlanRequirement[];
  degradations?: AgentAppPlanDegradation[];
  connectionUID: string;
  homePageKey?: string;
  forms: NormalizedAgentAppPlanForm[];
  pages: NormalizedAgentAppPlanPage[];
  flows: NormalizedAgentFlow[];
  permissions?: NormalizedAgentAppPlanPermissions;
  bindings: Record<string, string>;
};

export type AgentAppPlanWidgetBuildInput = {
  uid: string;
  type: string;
  name: string;
  options?: Record<string, unknown>;
  children?: WidgetSoul[];
};

export type AgentAppPlanFieldDataType = {
  
  type: string;
  subType?: string;
  
  valueType?: string;
};
