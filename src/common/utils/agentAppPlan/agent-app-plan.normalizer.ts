import md5 from "md5";
import { customAlphabet } from "nanoid";
import {
  ApprovalCategory,
  ApprovalCategoryRule,
  ApproverSameAsSubmitter,
  ApproverType,
  CrossTableExecutionMode,
  DataChangeType,
  EditDataTargetScope,
  OwnerEmptyHandle,
  PROCESS_TARGET_SOURCE_UID,
  PROCESS_TRIGGER_BEFORE_UID,
  ProcessNodeOwnerType,
  ProcessNodeType,
  ProcessTimeoutDeadlineType,
  ProcessTimeoutRelativePoint,
  ProcessTimeoutUnit,
  TargetFieldFillType,
  TimeTaskDatePoint,
  TimeTaskDateType,
  TimeTaskMethod,
  TimeTaskRepeat,
  TriggerMode,
  getProcessTargetSourceUID,
  type ConditionBranchCondition,
  type ConditionBranchConditionGroup,
  type ProcessFlowOptions,
  type ProcessNodeOwner,
  type SourceTable,
  type TableUID,
} from "@common/types/project";
import {
  FieldAuthValue,
  FormConditionValueType,
  LogicalOperator,
  PermissionCategory,
  PermissionFilterMode,
  PermissionRangeType,
  RuleFunc,
  type ApplicationPermission,
  type DataPermission,
  type DataPermissionDataRange,
  type DataPermissionOther,
  type FieldPermission,
  type FilterRule,
  type PagePermission,
  type ViewPermission,
} from "@common/types/nocode";
import type { FieldUID } from "@common/types/project";
import { getDefaultDataPermissionOther } from "@common/utils/connection";
import {
  AGENT_APP_PLAN_DEFAULT_VIEWS,
} from "./agent-app-plan.constants";
import { computeAgentAppPlanHash } from "./agent-app-plan.validator";
import { normalizeAgentAppPlanEnumOptions } from "./agent-app-plan.widgetFactory";
import type {
  AgentAppPlan,
  AgentAppPlanDataScope,
  AgentAppPlanField,
  AgentAppPlanFieldSource,
  AgentAppPlanForm,
  AgentAppPlanIdFactory,
  AgentAppPlanMemberRange,
  AgentAppPlanOrgContext,
  AgentAppPlanPermissions,
  AgentAppPlanView,
  AgentFlowCondition,
  AgentFlowConditionGroup,
  AgentFlowFieldMapping,
  AgentFlowNode,
  AgentFlowOwner,
  AgentFlowPlan,
  AgentFlowTargetFilter,
  AgentFlowTriggerBranch,
  NormalizedAgentAppPlan,
  NormalizedAgentAppPlanField,
  NormalizedAgentAppPlanForm,
  NormalizedAgentAppPlanFormulaBinding,
  NormalizedAgentAppPlanPage,
  NormalizedAgentAppPlanPermissions,
  NormalizedAgentAppPlanView,
  NormalizedAgentDashboardBlock,
  NormalizedAgentFlow,
  NormalizedAgentFlowBranch,
  NormalizedAgentFlowNode,
  NormalizedAgentFlowTriggerBranch,
} from "./agent-app-plan.types";

const createShortId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 12);

export const createAgentAppPlanIdFactory = (): AgentAppPlanIdFactory => ({
  connectionUID: () => `c_${createShortId()}`,
  tableUID: () => `t_${createShortId()}`,
  fieldId: () => `f_${createShortId()}`,
  widgetId: () => createShortId(),
  viewUID: () => createShortId(),
  pageId: () => createShortId(),
  flowId: () => `fl_${createShortId()}`,
  flowUID: () => createShortId(),
});


export const createSeededAgentAppPlanIdFactory = (
  seed: string,
): AgentAppPlanIdFactory => {
  let counter = 0;
  const next = () => md5(`${seed}:${counter++}`).slice(0, 12);
  return {
    connectionUID: () => `c_${next()}`,
    tableUID: () => `t_${next()}`,
    fieldId: () => `f_${next()}`,
    widgetId: () => next(),
    viewUID: () => next(),
    pageId: () => next(),
    flowId: () => `fl_${next()}`,
    flowUID: () => next(),
  };
};

export type AgentAppPlanExistingFieldIds = {
  fieldId: string;
  widgetId: string;
  subTableUID?: string;
};

export type NormalizeAgentAppPlanOptions = {
  idFactory?: AgentAppPlanIdFactory;
  planHash?: string;
  orgSummary?: AgentAppPlanOrgContext;
  adminUserId?: string;
  existingFieldIdsByFormKey?: Map<string, Map<string, AgentAppPlanExistingFieldIds>>;
  existingViewUIDsByFormKey?: Map<string, Map<string, string>>;
};

const normalizeViews = (
  form: AgentAppPlanForm,
  idFactory: AgentAppPlanIdFactory,
  existingViewUIDs?: Map<string, string>,
): NormalizedAgentAppPlanView[] => {
  const sourceViews: AgentAppPlanView[] = form.views?.length
    ? form.views
    : AGENT_APP_PLAN_DEFAULT_VIEWS.map(view => ({ ...view }));
  return sourceViews.map(view => ({
    key: view.key,
    name: view.name,
    type: view.type,
    viewUID: existingViewUIDs?.get(view.key) || idFactory.viewUID(),
    ...(view.columns?.length ? { columns: [...view.columns] } : {}),
    ...(view.hiddenColumns?.length ? { hiddenColumns: [...view.hiddenColumns] } : {}),
    ...(view.columnOrder?.length ? { columnOrder: [...view.columnOrder] } : {}),
    ...(view.filters
      ? {
        filters: {
          logic: view.filters.logic,
          conditions: view.filters.conditions.map(condition => ({
            fieldKey: condition.fieldKey,
            func: condition.func,
            ...(condition.value !== undefined
              ? { value: Array.isArray(condition.value) ? [...condition.value] : condition.value }
              : {}),
          })),
        },
      }
      : {}),
    ...(view.actions?.length
      ? {
        actions: view.actions.map(action => ({
          key: action.key,
          name: action.name,
          target: action.target,
          behavior: {
            type: action.behavior.type,
            flowKey: action.behavior.flowKey,
          },
        })),
      }
      : {}),
  }));
};

const cloneNormalizedFieldSource = (
  source: AgentAppPlanFieldSource,
): AgentAppPlanFieldSource => {
  if (source.type === "related-form") {
    return {
      ...source,
      ...(source.filter
        ? {
          filter: {
            logic: source.filter.logic,
            conditions: source.filter.conditions.map(condition => ({
              ...condition,
              ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
            })),
          },
        }
        : {}),
    };
  }
  if (source.type === "select-data") {
    return {
      ...source,
      ...(source.filter
        ? {
          filter: {
            logic: source.filter.logic,
            conditions: source.filter.conditions.map(condition => ({
              ...condition,
              ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
            })),
          },
        }
        : {}),
      fillMappings: source.fillMappings.map(mapping => ({ ...mapping })),
    };
  }
  return { ...source };
};

const normalizeFields = (
  fields: AgentAppPlanField[],
  idFactory: AgentAppPlanIdFactory,
  existingFieldIds?: Map<string, AgentAppPlanExistingFieldIds>,
): NormalizedAgentAppPlanField[] => fields.map(field => {
  const existing = existingFieldIds?.get(field.key);
  const isSelectData = field.widgetType === "widget.form.selectData";
  const fieldId = isSelectData ? "" : existing?.fieldId || idFactory.fieldId();
  const widgetId = existing?.widgetId || idFactory.widgetId();
  
  const resolvedFieldId = isSelectData ? existing?.fieldId || widgetId : fieldId;
  return {
    key: field.key,
    name: field.name,
    widgetType: field.widgetType,
    fieldId: resolvedFieldId,
    widgetId,
    ...(field.required !== undefined ? { required: field.required } : {}),
    ...(field.requiredRule
      ? {
        requiredRule: {
          logic: field.requiredRule.logic,
          conditions: field.requiredRule.conditions.map(condition => ({
            fieldKey: condition.fieldKey,
            func: condition.func,
            ...(condition.value !== undefined
              ? { value: Array.isArray(condition.value) ? [...condition.value] : condition.value }
              : {}),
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
    ...(field.formula ? { formula: { ...field.formula } } : {}),
    ...(field.quickCompute
      ? {
        quickCompute: {
          formKey: field.quickCompute.formKey,
          fieldKey: field.quickCompute.fieldKey,
          ...(field.quickCompute.aggregate ? { aggregate: field.quickCompute.aggregate } : {}),
          ...(field.quickCompute.filter
            ? {
              filter: {
                logic: field.quickCompute.filter.logic,
                conditions: field.quickCompute.filter.conditions.map(condition => ({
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
        },
      }
      : {}),
    ...(field.serialNumber ? { serialNumber: { ...field.serialNumber } } : {}),
    ...(field.source ? { source: cloneNormalizedFieldSource(field.source) } : {}),
    ...(field.children?.length
      ? {
        subTableUID: existing?.subTableUID || idFactory.tableUID(),
        children: normalizeFields(field.children, idFactory, existingFieldIds),
      }
      : {}),
  };
});

const registerFieldBindings = (
  formKey: string,
  fields: NormalizedAgentAppPlanField[],
  bindings: Record<string, string>,
) => {
  for (const field of fields) {
    bindings[`field:${formKey}.${field.key}`] = field.fieldId;
    if (field.children?.length) {
      registerFieldBindings(formKey, field.children, bindings);
    }
  }
};

const collectFormulaBindings = (
  tableUID: string,
  fields: NormalizedAgentAppPlanField[],
): NormalizedAgentAppPlanFormulaBinding[] => {
  const result: NormalizedAgentAppPlanFormulaBinding[] = [];
  const visit = (
    items: NormalizedAgentAppPlanField[],
    parentWidgetIds: string[],
    parentFieldKeys: string[],
  ) => {
    for (const field of items) {
      result.push({
        fieldKey: field.key,
        fieldName: field.name,
        widgetId: field.widgetId,
        widgetType: field.widgetType,
        token: [tableUID, ...parentWidgetIds, field.widgetId].join("."),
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
  return result;
};

const FLOW_TRIGGER_LABELS: Record<AgentFlowPlan["trigger"]["type"], string> = {
  submit: "提交触发",
  manual: "手动触发",
  update: "数据变化",
  schedule: "定时触发",
};

const FLOW_ACTION_LABELS: Record<AgentFlowNode["type"], string> = {
  approval: "审批",
  notify: "抄送",
  transact: "办理",
  "condition-branch": "条件分支",
  "add-data": "添加数据",
  "edit-data": "修改数据",
};

const FLOW_ACTION_PROCESS_NODE_TYPES: Record<AgentFlowNode["type"], ProcessNodeType> = {
  approval: ProcessNodeType.APPROVAL,
  notify: ProcessNodeType.NOTIFY,
  transact: ProcessNodeType.TRANSACT,
  "condition-branch": ProcessNodeType.CONDITION_BRANCH,
  "add-data": ProcessNodeType.ADD_DATA,
  "edit-data": ProcessNodeType.EDIT_DATA,
};

const FLOW_TRIGGER_PROCESS_NODE_TYPES: Record<
  AgentFlowPlan["trigger"]["type"],
  ProcessNodeType
> = {
  submit: ProcessNodeType.TRIGGER_OPERATION,
  manual: ProcessNodeType.TRIGGER_OPERATION,
  update: ProcessNodeType.TRIGGER_DATA_CHANGE,
  schedule: ProcessNodeType.TRIGGER_TIME_TASK,
};

const DEFAULT_FALLBACK_BRANCH_LABEL = "其他分支";

const findNormalizedField = (
  fields: NormalizedAgentAppPlanField[],
  fieldKey: string,
): NormalizedAgentAppPlanField | undefined => {
  for (const field of fields) {
    if (field.key === fieldKey) {
      return field;
    }
    const nested = field.children?.length
      ? findNormalizedField(field.children, fieldKey)
      : undefined;
    if (nested) {
      return nested;
    }
  }
  return undefined;
};

const requireNormalizedField = (
  fields: NormalizedAgentAppPlanField[],
  fieldKey: string,
  label: string,
): NormalizedAgentAppPlanField => {
  const field = findNormalizedField(fields, fieldKey);
  if (!field) {
    throw new Error(`${label}引用的字段不存在：${fieldKey}`);
  }
  return field;
};

const findNormalizedFieldWithParent = (
  fields: NormalizedAgentAppPlanField[],
  fieldKey: string,
  parent?: NormalizedAgentAppPlanField,
): { field: NormalizedAgentAppPlanField, parent?: NormalizedAgentAppPlanField } | undefined => {
  for (const field of fields) {
    if (field.key === fieldKey) {
      return { field, parent };
    }
    const nested = field.children?.length
      ? findNormalizedFieldWithParent(field.children, fieldKey, field)
      : undefined;
    if (nested) {
      return nested;
    }
  }
  return undefined;
};

const requireNormalizedFieldWithParent = (
  fields: NormalizedAgentAppPlanField[],
  fieldKey: string,
  label: string,
) => {
  const located = findNormalizedFieldWithParent(fields, fieldKey);
  if (!located) {
    throw new Error(`${label}引用的字段不存在：${fieldKey}`);
  }
  return located;
};

const getDepartmentUserIds = (
  departmentIds: string[],
  org?: AgentAppPlanOrgContext,
): string[] => {
  const selected = new Set(departmentIds);
  const userIds = (org?.users || [])
    .filter(user => (user.departments || []).some(departmentId => selected.has(departmentId)))
    .map(user => user.id);
  return Array.from(new Set(userIds));
};

const buildProcessNodeOwner = (
  owner: AgentFlowOwner,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
  org?: AgentAppPlanOrgContext,
): ProcessNodeOwner => {
  switch (owner.type) {
    case "submitter":
      return { [ProcessNodeOwnerType.SUBMITTER]: true };
    case "member":
      return {
        [ProcessNodeOwnerType.ASSIGNEE]: {
          users: Array.from(new Set(owner.userIds)),
          roles: [],
        },
      };
    case "role":
      return {
        [ProcessNodeOwnerType.ASSIGNEE]: {
          users: [],
          roles: Array.from(new Set(owner.roleIds)),
        },
      };
    case "department":
      return {
        [ProcessNodeOwnerType.ASSIGNEE]: {
          users: getDepartmentUserIds(owner.departmentIds, org),
          roles: [],
        },
      };
    case "department-manager":
      return {
        [ProcessNodeOwnerType.DEPARTMENT_MANAGER]: {
          mode: owner.mode || "up",
          value: owner.level ?? 0,
        },
      };
    case "form-member": {
      const field = requireNormalizedField(form.fields, owner.fieldKey, "表单成员审批人");
      return {
        [ProcessNodeOwnerType.FORM_MEMBER]: [field.fieldId],
      };
    }
    case "form-department": {
      const field = requireNormalizedField(form.fields, owner.fieldKey, "表单部门审批人");
      return {
        [ProcessNodeOwnerType.FORM_DEPARTMENT]: {
          value: field.fieldId,
          level: 0,
        },
      };
    }
    default:
      throw new Error(`未知的流程人员类型：${(owner as { type?: string }).type}`);
  }
};

const buildConditionBranchCondition = (
  condition: AgentFlowCondition,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
): ConditionBranchCondition => {
  if (condition.type === "NODE") {
    const nodeUid = nodeUidByKey.get(condition.nodeKey);
    if (!nodeUid) {
      throw new Error(`节点状态条件引用的节点不存在：${condition.nodeKey}`);
    }
    return {
      uid: nodeUid,
      func: condition.func,
      value: condition.value,
      type: FormConditionValueType.NODE,
    };
  }
  const field = requireNormalizedField(form.fields, condition.fieldKey, "流程条件");
  if (condition.type === "FORM") {
    const valueField = requireNormalizedField(form.fields, condition.valueFieldKey, "流程比对条件");
    return {
      uid: field.fieldId,
      func: condition.func,
      value: valueField.fieldId,
      type: FormConditionValueType.FORM,
    };
  }
  return {
    uid: field.fieldId,
    func: condition.func,
    value: condition.value,
    type: FormConditionValueType.CUSTOM,
  };
};

const buildConditionGroups = (
  groups: AgentFlowConditionGroup[] | undefined,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
): ConditionBranchConditionGroup[] => (groups || []).map(group => group.map(condition => (
  buildConditionBranchCondition(condition, form, nodeUidByKey)
)));

const buildSourceTables = (form: NormalizedAgentAppPlanForm): SourceTable[] => [{
  uid: PROCESS_TARGET_SOURCE_UID,
  name: form.name,
  tableUID: form.tableUID as TableUID,
  filterRule: {
    logic: LogicalOperator.AND,
    conditions: [],
  },
}];

const buildCurrentSubformSourceTable = (
  form: NormalizedAgentAppPlanForm,
  parent: NormalizedAgentAppPlanField,
): SourceTable => ({
  uid: parent.key,
  name: parent.name || form.name,
  tableUID: parent.subTableUID as TableUID,
  sourceType: "current-subform",
  currentSubTableFieldUID: parent.fieldId as FieldUID,
  filterRule: {
    logic: LogicalOperator.AND,
    conditions: [],
  },
});

const FLOW_EXPRESSION_TOKEN_PATTERN = /\{(target|current|before)\.([A-Za-z0-9_-]{1,64})\}/g;

const buildWriteExpression = (
  expression: string,
  form: NormalizedAgentAppPlanForm,
  targetForm: NormalizedAgentAppPlanForm,
  targetRefUID: string,
): string => expression.replace(
  FLOW_EXPRESSION_TOKEN_PATTERN,
  (_token, scope: "target" | "current" | "before", fieldKey: string) => {
    if (scope === "before") {
      const located = requireNormalizedFieldWithParent(form.fields, fieldKey, "写回表达式修改前字段");
      if (located.parent) {
        throw new Error(`写回表达式修改前字段只支持主表字段：${fieldKey}`);
      }
      return `[[${PROCESS_TRIGGER_BEFORE_UID}.${located.field.fieldId},${form.name}.${located.field.name}]]`;
    }
    if (scope === "current") {
      const field = requireNormalizedField(form.fields, fieldKey, "写回表达式当前记录字段");
      return `[[${form.tableUID}.${field.fieldId},${form.name}.${field.name}]]`;
    }
    const field = requireNormalizedField(targetForm.fields, fieldKey, "写回表达式目标记录字段");
    return `[[${targetRefUID}.${field.fieldId},${targetForm.name}.${field.name}]]`;
  },
);

const buildTargetFilterRule = (
  filters: AgentFlowTargetFilter[] | undefined,
  form: NormalizedAgentAppPlanForm,
  targetForm: NormalizedAgentAppPlanForm,
): FilterRule => ({
  logic: LogicalOperator.AND,
  conditions: (filters || []).map(filter => {
    const targetField = requireNormalizedField(targetForm.fields, filter.fieldKey, "目标定位字段");
    if ("valueFieldKey" in filter) {
      const sourceField = requireNormalizedField(form.fields, filter.valueFieldKey, "目标定位来源字段");
      return {
        uid: targetField.fieldId,
        func: filter.func,
        value: sourceField.fieldId,
        type: FormConditionValueType.FORM,
      };
    }
    return {
      uid: targetField.fieldId,
      func: filter.func,
      value: filter.value,
      type: FormConditionValueType.CUSTOM,
    };
  }),
});

const buildTargetFieldRules = (
  mappings: AgentFlowFieldMapping[] | undefined,
  form: NormalizedAgentAppPlanForm,
  targetForm: NormalizedAgentAppPlanForm,
  targetRefUID: string,
) => {
  const currentSubformSources = new Map<string, SourceTable>();
  const targetFields = (mappings || []).map(mapping => {
    const target = requireNormalizedFieldWithParent(
      targetForm.fields,
      mapping.targetFieldKey,
      "数据写入目标字段",
    );
    const targetFieldUID = target.parent
      ? `${target.parent.fieldId}.${target.field.fieldId}`
      : target.field.fieldId;
    if ("sourceFieldKey" in mapping) {
      const source = requireNormalizedFieldWithParent(
        form.fields,
        mapping.sourceFieldKey,
        "数据写入来源字段",
      );
      if (source.parent) {
        
        currentSubformSources.set(source.parent.key, buildCurrentSubformSourceTable(form, source.parent));
        return {
          fieldUID: targetFieldUID,
          type: TargetFieldFillType.FIELD,
          value: `${source.parent.key}.${source.field.fieldId}`,
        };
      }
      return {
        fieldUID: targetFieldUID,
        type: TargetFieldFillType.FIELD,
        value: `${form.tableUID}.${source.field.fieldId}`,
      };
    }
    if ("expression" in mapping) {
      return {
        fieldUID: targetFieldUID,
        type: TargetFieldFillType.FORMULA,
        value: buildWriteExpression(mapping.expression, form, targetForm, targetRefUID),
      };
    }
    return {
      fieldUID: targetFieldUID,
      type: TargetFieldFillType.CUSTOM,
      value: mapping.value,
    };
  });
  return { targetFields, sourceTables: [...currentSubformSources.values()] };
};

const buildApprovalOptions = (
  node: AgentFlowNode,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
  org?: AgentAppPlanOrgContext,
): ProcessFlowOptions => ({
  name: node.name || FLOW_ACTION_LABELS.approval,
  fieldAuth: "all",
  category: ApprovalCategory.MANUAL,
  categoryRule: ApprovalCategoryRule.NORMAL,
  approver: node.approver
    ? buildProcessNodeOwner(node.approver, form, nodeUidByKey, org)
    : { [ProcessNodeOwnerType.SUBMITTER]: true },
  approverType: (node.approverType || "and") as ApproverType,
  approverEmpty: OwnerEmptyHandle.AUTO_APPROVE,
  approverSameAsSubmitter: ApproverSameAsSubmitter.SELF,
  allowTransfer: true,
  allowStash: false,
  allowFinishFlow: false,
  allowRevert: node.allowRevert !== false,
  allowReject: node.allowReject !== false,
  continueAfterReject: false,
  rollbackDataBeforeReject: false,
  requireApprovalComments: node.requireComments === true,
  timeout: createDefaultTimeoutOptions(),
});

const buildNotifyOptions = (
  node: AgentFlowNode,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
  org?: AgentAppPlanOrgContext,
): ProcessFlowOptions => ({
  name: node.name || FLOW_ACTION_LABELS.notify,
  fieldAuth: "all",
  notifier: node.notifier
    ? buildProcessNodeOwner(node.notifier, form, nodeUidByKey, org)
    : { [ProcessNodeOwnerType.SUBMITTER]: true },
});

const buildTransactOptions = (
  node: AgentFlowNode,
  form: NormalizedAgentAppPlanForm,
  nodeUidByKey: Map<string, string>,
  org: AgentAppPlanOrgContext | undefined,
  adminUserId: string | undefined,
): ProcessFlowOptions => ({
  name: node.name || FLOW_ACTION_LABELS.transact,
  fieldAuth: "all",
  transactor: node.transactor
    ? buildProcessNodeOwner(node.transactor, form, nodeUidByKey, org)
    : { [ProcessNodeOwnerType.SUBMITTER]: true },
  transactorType: ApproverType.AND,
  transactorEmpty: adminUserId ? OwnerEmptyHandle.ADMIN : OwnerEmptyHandle.ASSIGNEE,
  transactorEmptyAdmin: adminUserId,
  transactorEmptyUsers: [],
  allowTransfer: true,
  allowRevert: true,
  allowStash: false,
  allowFinishFlow: false,
  requireTransactComments: node.requireComments === true,
  requireSatisfyCondition: false,
  finishCondition: {
    sourceTables: [],
    conditions: [],
  },
  timeout: createDefaultTimeoutOptions(),
});

const isDeltaWriteNode = (node: AgentFlowNode) => (
  node.type === "edit-data"
  && (node.fieldMappings || []).some(
    mapping => "expression" in mapping && String(mapping.expression).includes("{before."),
  )
);

const shouldApplyOnce = (node: AgentFlowNode) => (
  node.type === "edit-data"
  && node.targetScope === "history"
  && (node.applyOnce ?? (node.fieldMappings || []).some(
    mapping => "expression" in mapping
      && (String(mapping.expression).includes("{target.") || String(mapping.expression).includes("{before.")),
  ))
);

const buildDataWriteOptions = (
  node: AgentFlowNode,
  form: NormalizedAgentAppPlanForm,
  formsByKey: Map<string, NormalizedAgentAppPlanForm>,
  applyOnceKey?: string,
): ProcessFlowOptions => {
  const targetForm = node.targetFormKey ? formsByKey.get(node.targetFormKey) : undefined;
  if (!targetForm) {
    throw new Error(`数据写入节点缺少目标表单：${node.nodeKey}`);
  }
  const isHistory = node.type === "edit-data" && node.targetScope === "history";
  const isCrossTable = targetForm.key !== form.key;
  if (node.type === "edit-data" && isCrossTable && !isHistory) {
    throw new Error(`跨表 edit-data 只能使用 targetScope=history：${node.nodeKey}`);
  }
  if (node.type === "edit-data" && isHistory && !node.targetFilter?.length) {
    throw new Error(`history 作用域的 edit-data 缺少 targetFilter：${node.nodeKey}`);
  }
  const applyOnce = shouldApplyOnce(node);
  const targetRefUID = getProcessTargetSourceUID(targetForm.tableUID, form.tableUID)
    || targetForm.tableUID;
  const { targetFields, sourceTables: currentSubformSources } = buildTargetFieldRules(
    node.fieldMappings,
    form,
    targetForm,
    targetRefUID,
  );
  const base = {
    name: node.name || FLOW_ACTION_LABELS[node.type],
    targetTableUID: targetForm.tableUID,
    sourceTables: isHistory
      ? currentSubformSources
      : [...buildSourceTables(form), ...currentSubformSources],
    targetFields,
    triggerTargetProcess: node.triggerTargetProcess ?? isCrossTable,
    ...(node.allowLinkageFill ? { allowLinkageFill: true } : {}),
  };
  if (node.type === "edit-data") {
    return {
      ...base,
      targetTableDataScope: isHistory
        ? EditDataTargetScope.HISTORY
        : EditDataTargetScope.CURRENT,
      targetTableFilterRule: isHistory
        ? buildTargetFilterRule(node.targetFilter, form, targetForm)
        : {
          logic: LogicalOperator.AND,
          conditions: [],
        },
      ...(isHistory ? { targetExpectSingle: node.expect !== "multiple" } : {}),
      ...(applyOnce ? {
        targetApplyOnce: true,
        ...(applyOnceKey ? { targetApplyOnceKey: applyOnceKey } : {}),
        ...(isDeltaWriteNode(node) ? { targetApplyOnceScope: "occurrence" as const } : {}),
      } : {}),
    } as ProcessFlowOptions;
  }
  return base as ProcessFlowOptions;
};

const buildUpsertCreateOptions = (
  node: AgentFlowNode,
  form: NormalizedAgentAppPlanForm,
  targetForm: NormalizedAgentAppPlanForm,
  applyOnceKey?: string,
): ProcessFlowOptions => {
  const targetFilterRule = buildTargetFilterRule(node.targetFilter, form, targetForm);
  const filterFields = (node.targetFilter || []).map(filter => {
    const targetField = requireNormalizedField(targetForm.fields, filter.fieldKey, "目标定位字段");
    if ("valueFieldKey" in filter) {
      const sourceField = requireNormalizedField(form.fields, filter.valueFieldKey, "目标定位来源字段");
      return {
        fieldUID: targetField.fieldId,
        type: TargetFieldFillType.FIELD,
        value: `${form.tableUID}.${sourceField.fieldId}`,
      };
    }
    return {
      fieldUID: targetField.fieldId,
      type: TargetFieldFillType.CUSTOM,
      value: filter.value,
    };
  });
  const fieldsByUID = new Map(filterFields.map(field => [field.fieldUID, field]));
  const { targetFields, sourceTables: currentSubformSources } = buildTargetFieldRules(
    node.fieldMappings,
    form,
    targetForm,
    PROCESS_TARGET_SOURCE_UID,
  );
  if (currentSubformSources.length) {
    throw new Error(`按条件创建暂不支持子表多行来源：${node.nodeKey}`);
  }
  for (const field of targetFields) {
    fieldsByUID.set(field.fieldUID, field);
  }
  return {
    name: node.name || FLOW_ACTION_LABELS["add-data"],
    targetTableUID: targetForm.tableUID,
    sourceTables: [{
      uid: PROCESS_TARGET_SOURCE_UID,
      name: targetForm.name,
      tableUID: targetForm.tableUID as TableUID,
      filterRule: targetFilterRule,
    }],
    targetFields: Array.from(fieldsByUID.values()),
    triggerTargetProcess: node.triggerTargetProcess ?? (targetForm.key !== form.key),
    ...(node.allowLinkageFill ? { allowLinkageFill: true } : {}),
    ...(applyOnceKey ? { targetApplyOnce: true, targetApplyOnceKey: applyOnceKey } : {}),
  } as ProcessFlowOptions;
};

const buildUpsertFlowNode = (
  context: FlowBuildContext,
  node: AgentFlowNode,
): NormalizedAgentFlowNode => {
  const targetForm = node.targetFormKey
    ? context.formsByKey.get(node.targetFormKey)
    : undefined;
  if (!targetForm) {
    throw new Error(`数据写入节点缺少目标表单：${node.nodeKey}`);
  }
  const targetFilterRule = buildTargetFilterRule(node.targetFilter, context.form, targetForm);
  const targetSourceTable = {
    uid: PROCESS_TARGET_SOURCE_UID,
    name: targetForm.name,
    tableUID: targetForm.tableUID as TableUID,
    filterRule: targetFilterRule,
  };
  const branchName = node.name || FLOW_ACTION_LABELS["condition-branch"];
  
  const applyOnceKey = shouldApplyOnce(node) ? context.idFactory.flowUID() : undefined;
  return {
    key: node.nodeKey,
    uid: context.idFactory.flowUID(),
    type: "condition-branch",
    name: branchName,
    processNodeType: ProcessNodeType.CONDITION_BRANCH,
    options: {
      name: branchName,
    } as ProcessFlowOptions,
    branches: [
      {
        key: `${node.nodeKey}__missing`,
        uid: context.idFactory.flowUID(),
        settingUID: context.idFactory.flowUID(),
        label: "目标记录不存在时新建",
        isFallback: false,
        sourceTables: [targetSourceTable],
        conditions: [[{
          uid: PROCESS_TARGET_SOURCE_UID,
          func: RuleFunc.EQUAL,
          value: 0,
          type: FormConditionValueType.FILTER_ROW,
        }]],
        nodes: [{
          key: `${node.nodeKey}__create`,
          uid: context.idFactory.flowUID(),
          type: "add-data",
          name: node.name || FLOW_ACTION_LABELS["add-data"],
          processNodeType: ProcessNodeType.ADD_DATA,
          options: buildUpsertCreateOptions(node, context.form, targetForm, applyOnceKey),
        }],
      },
      {
        key: `${node.nodeKey}__exists`,
        uid: context.idFactory.flowUID(),
        settingUID: context.idFactory.flowUID(),
        label: "目标记录存在时更新",
        isFallback: true,
        conditions: [],
        nodes: [{
          key: `${node.nodeKey}__update`,
          uid: context.idFactory.flowUID(),
          type: "edit-data",
          name: node.name || FLOW_ACTION_LABELS["edit-data"],
          processNodeType: ProcessNodeType.EDIT_DATA,
          options: buildDataWriteOptions(node, context.form, context.formsByKey, applyOnceKey),
        }],
      },
    ],
  };
};

const createDefaultTimeoutOptions = () => ({
  enabled: false,
  deadline: {
    type: ProcessTimeoutDeadlineType.CUSTOM,
    value: {
      point: ProcessTimeoutRelativePoint.AFTER_NODE_ARRIVAL,
      delay: 1,
      unit: ProcessTimeoutUnit.DAY,
    },
  },
  deadlineFieldId: null,
  rules: [],
});

const buildTriggerOptions = (
  flow: AgentFlowPlan,
  triggerBranch: AgentFlowTriggerBranch,
  flowName: string,
): ProcessFlowOptions => {
  const triggerNode = triggerBranch.triggerNode;
  
  const name = flow.name || triggerNode.name || flowName || FLOW_TRIGGER_LABELS[flow.trigger.type];
  const options = triggerNode.options || {};
  const crossTableOptions = {
    ...(options.crossTableExecutionMode === "post_finish"
      ? { crossTableExecutionMode: CrossTableExecutionMode.POST_FINISH }
      : {}),
    ...(options.waitCrossTableFlowCompletion === true
      ? { waitCrossTableFlowCompletion: true }
      : {}),
  };
  if (flow.trigger.type === "submit" || flow.trigger.type === "manual") {
    const manual = flow.trigger.type === "manual";
    return {
      name,
      fieldAuth: "all",
      triggerMode: manual ? "view_context_once" : "each_record",
      allowViewContextOnce: manual,
      ...crossTableOptions,
    } as ProcessFlowOptions;
  }
  if (flow.trigger.type === "update") {
    const changeType = (options.changeType || ["add", "edit"])
      .filter(type => type === "add" || type === "edit" || type === "delete")
      .map(type => type as DataChangeType);
    return {
      name,
      fieldAuth: "all",
      changeType: changeType.length ? changeType : [DataChangeType.ADD, DataChangeType.EDIT],
      allowStash: false,
      allowFinishFlow: false,
      enableTriggerConditions: false,
      sourceTables: [],
      ...crossTableOptions,
    } as ProcessFlowOptions;
  }
  return {
    name,
    fieldAuth: "all",
    method: TimeTaskMethod.BASIC_TASK,
    repeat: TimeTaskRepeat.EVERY_DAY,
    triggerTime: flow.trigger.schedule || "09:00",
    triggerMode: TriggerMode.MULTI,
    enableTriggerConditions: false,
    sourceTables: [],
    startDate: { type: TimeTaskDateType.FIELD, value: null },
    endDate: { type: TimeTaskDateType.FIELD, value: null },
    triggerTimePoint: { type: TimeTaskDatePoint.AFTER, value: 1 },
    ...crossTableOptions,
  } as ProcessFlowOptions;
};

const buildTriggerNode = (
  flow: AgentFlowPlan,
  triggerBranch: AgentFlowTriggerBranch,
  idFactory: AgentAppPlanIdFactory,
  flowName: string,
): NormalizedAgentFlowNode => ({
  key: triggerBranch.triggerNode.nodeKey,
  uid: idFactory.flowUID(),
  type: triggerBranch.triggerNode.type,
  name: triggerBranch.triggerNode.name || flowName || FLOW_TRIGGER_LABELS[flow.trigger.type],
  processNodeType: FLOW_TRIGGER_PROCESS_NODE_TYPES[flow.trigger.type],
  options: buildTriggerOptions(flow, triggerBranch, flowName),
});

type FlowBuildContext = {
  flow: AgentFlowPlan;
  form: NormalizedAgentAppPlanForm;
  formsByKey: Map<string, NormalizedAgentAppPlanForm>;
  idFactory: AgentAppPlanIdFactory;
  org?: AgentAppPlanOrgContext;
  adminUserId?: string;
  nodeUidByKey: Map<string, string>;
};

const buildFlowBranches = (
  context: FlowBuildContext,
  branches: AgentFlowNode["branches"],
  node?: AgentFlowNode,
): NormalizedAgentFlowBranch[] => {
  const source = branches || [];
  const explicit = source.filter(branch => (branch.conditions?.length || 0) > 0);
  const fallback = source.find(branch => !branch.conditions?.length);
  const ordered = [
    ...explicit,
    ...(fallback ? [fallback] : []),
  ];
  if (!fallback) {
    ordered.push({
      branchKey: `${node?.nodeKey || "branch"}-fallback`,
      label: DEFAULT_FALLBACK_BRANCH_LABEL,
      conditions: [],
      nodes: [],
    });
  }

  return ordered.map((branch, index) => {
    const isFallback = !branch.conditions?.length;
    return {
      key: branch.branchKey,
      uid: context.idFactory.flowUID(),
      settingUID: context.idFactory.flowUID(),
      label: branch.label || (isFallback ? DEFAULT_FALLBACK_BRANCH_LABEL : `分支${index + 1}`),
      isFallback,
      conditions: buildConditionGroups(
        branch.conditions,
        context.form,
        context.nodeUidByKey,
      ),
      nodes: buildFlowNodes(context, branch.nodes || []),
    };
  });
};

const buildFlowNodeOptions = (
  context: FlowBuildContext,
  node: AgentFlowNode,
): ProcessFlowOptions => {
  switch (node.type) {
    case "approval":
      return buildApprovalOptions(node, context.form, context.nodeUidByKey, context.org);
    case "notify":
      return buildNotifyOptions(node, context.form, context.nodeUidByKey, context.org);
    case "transact":
      return buildTransactOptions(
        node,
        context.form,
        context.nodeUidByKey,
        context.org,
        context.adminUserId,
      );
    case "add-data":
    case "edit-data":
      return buildDataWriteOptions(node, context.form, context.formsByKey);
    case "condition-branch":
      return {
        name: node.name || FLOW_ACTION_LABELS["condition-branch"],
      } as ProcessFlowOptions;
    default:
      throw new Error(`不支持的流程节点类型：${(node as { type?: string }).type}`);
  }
};

const buildFlowNodes = (
  context: FlowBuildContext,
  nodes: AgentFlowNode[],
): NormalizedAgentFlowNode[] => nodes.map(node => {
  if (node.type === "edit-data" && node.onMissing === "create") {
    const upsertNode = buildUpsertFlowNode(context, node);
    context.nodeUidByKey.set(node.nodeKey, upsertNode.uid);
    return upsertNode;
  }
  const uid = context.idFactory.flowUID();
  context.nodeUidByKey.set(node.nodeKey, uid);
  const options = buildFlowNodeOptions(context, node);
  if (options.targetApplyOnce) {
    options.targetApplyOnceKey ||= uid;
  }
  return {
    key: node.nodeKey,
    uid,
    type: node.type,
    name: node.name || FLOW_ACTION_LABELS[node.type],
    processNodeType: FLOW_ACTION_PROCESS_NODE_TYPES[node.type],
    options,
    ...(node.type === "condition-branch"
      ? { branches: buildFlowBranches(context, node.branches, node) }
      : {}),
  };
});

const countFlowNodes = (nodes: NormalizedAgentFlowNode[]): number => nodes.reduce(
  (total, node) => total
    + 1
    + (node.branches || []).reduce(
      (sum, branch) => sum + countFlowNodes(branch.nodes),
      0,
    ),
  0,
);

const countFlowBranches = (nodes: NormalizedAgentFlowNode[]): number => nodes.reduce(
  (total, node) => total
    + (node.branches || []).length
    + (node.branches || []).reduce(
      (sum, branch) => sum + countFlowBranches(branch.nodes),
      0,
    ),
  0,
);

const normalizeFlow = (
  flow: AgentFlowPlan,
  input: {
    formKeyToForm: Map<string, NormalizedAgentAppPlanForm>;
    idFactory: AgentAppPlanIdFactory;
    org?: AgentAppPlanOrgContext;
    adminUserId?: string;
  },
): NormalizedAgentFlow => {
  const form = input.formKeyToForm.get(flow.formKey);
  if (!form) {
    throw new Error(`流程 ${flow.key} 所属表单不存在：${flow.formKey}`);
  }
  
  const flowName = flow.name || `${form.name}审批流程`;
  const context: FlowBuildContext = {
    flow,
    form,
    formsByKey: input.formKeyToForm,
    idFactory: input.idFactory,
    org: input.org,
    adminUserId: input.adminUserId,
    nodeUidByKey: new Map(),
  };
  const triggerBranches: NormalizedAgentFlowTriggerBranch[] = flow.triggerBranches.map(
    triggerBranch => {
      const trigger = buildTriggerNode(flow, triggerBranch, input.idFactory, flowName);
      context.nodeUidByKey.set(trigger.key, trigger.uid);
      return {
        key: triggerBranch.branchKey,
        uid: input.idFactory.flowUID(),
        trigger,
        nodes: buildFlowNodes(context, triggerBranch.nodes || []),
      };
    },
  );
  const nodes = triggerBranches.flatMap(branch => branch.nodes);
  return {
    key: flow.key,
    name: flowName,
    flowId: input.idFactory.flowId(),
    formKey: form.key,
    formUID: form.tableUID,
    triggerType: flow.trigger.type,
    triggerBranches,
    nodeCount: triggerBranches.length + countFlowNodes(nodes),
    branchCount: triggerBranches.length + countFlowBranches(nodes),
  };
};

export const normalizeAgentAppUpdateFlows = (input: {
  flows: AgentFlowPlan[];
  forms: NormalizedAgentAppPlanForm[];
  existingFlowIdsByKey: Map<string, string>;
  idFactory: AgentAppPlanIdFactory;
  orgSummary?: AgentAppPlanOrgContext;
  adminUserId?: string;
}): NormalizedAgentFlow[] => {
  const formKeyToForm = new Map(input.forms.map(form => [form.key, form]));
  return input.flows.map(flow => {
    const existingFlowId = input.existingFlowIdsByKey.get(flow.key);
    const idFactory = existingFlowId
      ? { ...input.idFactory, flowId: () => existingFlowId }
      : input.idFactory;
    return normalizeFlow(flow, {
      formKeyToForm,
      idFactory,
      org: input.orgSummary,
      adminUserId: input.adminUserId,
    });
  });
};

const emptyOrganizeRange = () => ({ departments: [], roles: [], users: [] });

const toPermissionOrganizeValue = (range: AgentAppPlanMemberRange) => {
  if (range.type === "users") {
    return { departments: [], roles: [], users: [...range.userIds] };
  }
  if (range.type === "roles") {
    return { departments: [], roles: [...range.roleIds], users: [] };
  }
  if (range.type === "departments") {
    return { departments: [...range.departmentIds], roles: [], users: [] };
  }
  return emptyOrganizeRange();
};

const toPermissionMemberRange = (range: AgentAppPlanMemberRange) => ({
  rangeType: range.type === "all-members" ? PermissionRangeType.ALL : PermissionRangeType.CUSTOM,
  range: toPermissionOrganizeValue(range),
});

const toPermissionApplicationRange = (range: AgentAppPlanMemberRange) => (
  range.type === "all-members"
    ? {
      rangeType: PermissionFilterMode.BLACK,
      blacklist: emptyOrganizeRange(),
      whitelist: emptyOrganizeRange(),
    }
    : {
      rangeType: PermissionFilterMode.WHITE,
      blacklist: emptyOrganizeRange(),
      whitelist: toPermissionOrganizeValue(range),
    }
);

const permissionOperationLabels = {
  read: "查看",
  update: "编辑",
  delete: "删除",
} as const;

const buildPermissionDataRange = (
  scope: AgentAppPlanDataScope,
  fieldIdByKey: Map<string, string>,
): DataPermissionDataRange => {
  const source = scope.scope;
  return {
    all: source.type === "all",
    self: source.type === "self",
    currentDepartment: source.type === "current-department",
    siblingDepartment: source.type === "sibling-department",
    subDepartment: source.type === "sub-department",
    anonymous: false,
    customDepartment: source.type === "custom-departments"
      ? { enabled: true, departments: [...source.departmentIds] }
      : { enabled: false, departments: [] },
    fromFormField: source.type === "from-form-field"
      ? {
        enabled: true,
        field: (fieldIdByKey.get(source.fieldKey) || null) as FieldUID | null,
      }
      : { enabled: false, field: [] },
  };
};

const collectNormalizedFieldIds = (
  fields: NormalizedAgentAppPlanField[],
  result: Array<{ key: string; fieldId: string; widgetId: string }> = [],
) => {
  for (const field of fields) {
    result.push({ key: field.key, fieldId: field.fieldId, widgetId: field.widgetId });
    if (field.children?.length) {
      collectNormalizedFieldIds(field.children, result);
    }
  }
  return result;
};

const buildPermissionDataGroups = (
  form: NormalizedAgentAppPlanForm,
  permission: NonNullable<NonNullable<AgentAppPlanPermissions["forms"]>[string]>,
  fieldIdByKey: Map<string, string>,
): DataPermissionOther[] => {
  const groups: DataPermissionOther[] = [];
  const operations = ["read", "update", "delete"] as const;
  for (const operation of operations) {
    const scope = permission[operation];
    if (!scope) continue;
    const statuses = scope.status || ["processing", "finished", "no-process"];
    groups.push({
      title: `${form.name}（${permissionOperationLabels[operation]}）`,
      description: "应用创建时声明的数据范围",
      memberRange: toPermissionMemberRange(scope.members),
      dataRange: buildPermissionDataRange(scope, fieldIdByKey),
      dataStatus: {
        processing: statuses.includes("processing"),
        finished: statuses.includes("finished"),
        noProcess: statuses.includes("no-process"),
      },
      handleRange: {
        [PermissionCategory.GET]: operation === "read",
        [PermissionCategory.UPDATE]: operation === "update",
        [PermissionCategory.DELETE]: operation === "delete",
      },
    });
  }
  return groups;
};

const buildNormalizedPermissions = (input: {
  permissions: AgentAppPlanPermissions;
  forms: NormalizedAgentAppPlanForm[];
  pages: NormalizedAgentAppPlanPage[];
}): NormalizedAgentAppPlanPermissions => {
  const { permissions, forms, pages } = input;
  const formsByKey = new Map(forms.map(form => [form.key, form]));
  const pageIdByKey = new Map(pages.map(page => [page.key, page.pageId]));
  const emptyApplicationRange = {
    rangeType: PermissionFilterMode.BLACK,
    blacklist: emptyOrganizeRange(),
    whitelist: emptyOrganizeRange(),
  };
  const application: ApplicationPermission = {
    [PermissionCategory.GET]: permissions.application?.read
      ? toPermissionApplicationRange(permissions.application.read)
      : emptyApplicationRange,
    [PermissionCategory.UPDATE]: permissions.application?.update
      ? toPermissionApplicationRange(permissions.application.update)
      : emptyApplicationRange,
    [PermissionCategory.DELETE]: permissions.application?.delete
      ? toPermissionApplicationRange(permissions.application.delete)
      : emptyApplicationRange,
  };

  const page: PagePermission = {};
  for (const [pageKey, permission] of Object.entries(permissions.pages || {})) {
    const pageId = pageIdByKey.get(pageKey);
    if (!pageId || !permission.read) continue;
    page[pageId] = { [PermissionCategory.GET]: toPermissionMemberRange(permission.read) };
  }

  const data: DataPermission = {};
  for (const [formKey, permission] of Object.entries(permissions.forms || {})) {
    const form = formsByKey.get(formKey);
    if (!form) continue;
    const fieldIdByKey = new Map(
      collectNormalizedFieldIds(form.fields).map(field => [field.key, field.fieldId]),
    );
    const groups = buildPermissionDataGroups(form, permission, fieldIdByKey);
    data[form.tableUID] = {
      [PermissionCategory.ADD]: permission.create
        ? toPermissionMemberRange(permission.create)
        : { rangeType: PermissionRangeType.ALL, range: emptyOrganizeRange() },
      other: groups.length ? groups : getDefaultDataPermissionOther(),
    };
  }

  const view: ViewPermission = {};
  for (const [formKey, viewPermissions] of Object.entries(permissions.views || {})) {
    const form = formsByKey.get(formKey);
    if (!form) continue;
    const viewsByKey = new Map(form.views.map(item => [item.key, item]));
    for (const [viewKey, permission] of Object.entries(viewPermissions)) {
      const targetView = viewsByKey.get(viewKey);
      if (!targetView || !permission.read) continue;
      view[form.tableUID] = {
        ...(view[form.tableUID] || {}),
        [targetView.viewUID]: {
          [PermissionCategory.GET]: toPermissionMemberRange(permission.read),
        },
      };
    }
  }

  const field: FieldPermission = {};
  for (const [formKey, groups] of Object.entries(permissions.fields || {})) {
    const form = formsByKey.get(formKey);
    if (!form) continue;
    const fields = collectNormalizedFieldIds(form.fields);
    const widgetIdByKey = new Map(fields.map(item => [item.key, item.widgetId]));
    field[form.tableUID] = {
      [PermissionCategory.GET]: groups.map(group => {
        const range: Record<string, FieldAuthValue> = {};
        
        for (const item of fields) {
          range[item.widgetId] = FieldAuthValue.VISIBLE_EDITABLE;
        }
        for (const [fieldKey, value] of Object.entries(group.fields)) {
          const widgetId = widgetIdByKey.get(fieldKey);
          if (!widgetId) continue;
          range[widgetId] = value === "hidden"
            ? FieldAuthValue.HIDDEN
            : value === "visible"
              ? FieldAuthValue.VISIBLE
              : FieldAuthValue.VISIBLE_EDITABLE;
        }
        return {
          title: `${form.name}（字段权限）`,
          description: "应用创建时声明的字段权限",
          memberRange: toPermissionMemberRange(group.members),
          fieldRange: {
            rangeType: PermissionRangeType.CUSTOM,
            range,
          },
          externalVisitorEnabled: true,
        };
      }),
    };
  }

  return {
    application,
    page,
    data,
    view,
    operation: {},
    field,
  };
};

export const normalizeAgentAppPlan = (
  plan: AgentAppPlan,
  options: NormalizeAgentAppPlanOptions = {},
): NormalizedAgentAppPlan => {
  const idFactory = options.idFactory || createAgentAppPlanIdFactory();
  const bindings: Record<string, string> = {};
  const forms: NormalizedAgentAppPlanForm[] = [];

  for (const form of plan.forms) {
    const tableUID = idFactory.tableUID();
    const fields = normalizeFields(
      form.fields,
      idFactory,
      options.existingFieldIdsByFormKey?.get(form.key),
    );
    const views = normalizeViews(
      form,
      idFactory,
      options.existingViewUIDsByFormKey?.get(form.key),
    );
    forms.push({
      key: form.key,
      name: form.name,
      ...(form.group ? { group: form.group } : {}),
      ...(form.description ? { description: form.description } : {}),
      ...(form.titleFieldKey ? { titleFieldKey: form.titleFieldKey } : {}),
      ...(form.defaultSort?.length
        ? { defaultSort: form.defaultSort.map(item => ({ ...item })) }
        : {}),
      tableUID,
      fields,
      views,
      formulaBindings: collectFormulaBindings(tableUID, fields),
    });
    bindings[`form:${form.key}`] = tableUID;
    registerFieldBindings(form.key, fields, bindings);
    for (const view of views) {
      bindings[`view:${form.key}.${view.key}`] = view.viewUID;
    }
  }

  const pages: NormalizedAgentAppPlanPage[] = (plan.pages || []).map(page => {
    const pageId = idFactory.pageId();
    bindings[`page:${page.key}`] = pageId;
    const normalizeBlock = (
      block: NonNullable<AgentAppPlan["pages"][number]["blocks"]>[number],
    ): NormalizedAgentDashboardBlock => {
      const widgetUid = idFactory.widgetId();
      bindings[`block:${page.key}.${block.key}`] = widgetUid;
      if (block.type === "group") {
        return { ...block, widgetUid, blocks: block.blocks.map(normalizeBlock) };
      }
      return { ...block, widgetUid };
    };
    const blocks = page.blocks?.map(normalizeBlock);
    return {
      key: page.key,
      name: page.name,
      ...(page.group ? { group: page.group } : {}),
      typography: page.typography,
      template: page.template,
      pageId,
      ...(page.theme ? { theme: { ...page.theme } } : {}),
      ...(blocks?.length ? { blocks } : {}),
    };
  });

  const normalizedFormsByKey = new Map(forms.map(form => [form.key, form]));
  const flows: NormalizedAgentFlow[] = (plan.flows || []).map(flow => {
    const normalizedFlow = normalizeFlow(flow, {
      formKeyToForm: normalizedFormsByKey,
      idFactory,
      org: options.orgSummary,
      adminUserId: options.adminUserId,
    });
    bindings[`flow:${flow.key}`] = normalizedFlow.flowId;
    return normalizedFlow;
  });

  const connectionUID = idFactory.connectionUID();
  const permissions = plan.permissions
    ? buildNormalizedPermissions({ permissions: plan.permissions, forms, pages })
    : undefined;

  return {
    schemaVersion: plan.schemaVersion,
    planHash: options.planHash || computeAgentAppPlanHash(plan),
    app: { ...plan.app },
    ...(plan.requirements?.length ? { requirements: plan.requirements } : {}),
    ...(plan.degradations?.length ? { degradations: plan.degradations } : {}),
    connectionUID,
    ...(plan.options?.homePageKey ? { homePageKey: plan.options.homePageKey } : {}),
    forms,
    pages,
    flows,
    ...(permissions ? { permissions } : {}),
    bindings,
  };
};
