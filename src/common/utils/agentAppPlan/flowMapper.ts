import {
  ApprovalCategory,
  CrossTableExecutionMode,
  EditDataTargetScope,
  PROCESS_TARGET_SOURCE_UID,
  ProcessNodeOwnerType,
  ProcessNodeType,
  ProcessVersionStatus,
  TargetFieldFillType,
  type NocodeProcess,
  type ProcessBranch,
  type ProcessFlow,
  type ProcessFlowOptions,
  type ProcessNodeOwner,
} from "@common/types/project";
import {
  FormConditionValueType,
  RuleFunc,
  type NocodeBody,
} from "@common/types/nocode";
import type {
  AgentFlowCondition,
  AgentFlowConditionGroup,
  AgentFlowFieldMapping,
  AgentFlowLiteral,
  AgentFlowNode,
  AgentFlowNodeStatus,
  AgentFlowOwner,
  AgentFlowPlan,
  AgentFlowTargetFilter,
  AgentFlowTriggerBranch,
  AgentFlowTriggerNode,
  AgentFlowTriggerType,
  NormalizedAgentFlow,
  NormalizedAgentFlowBranch,
  NormalizedAgentFlowNode,
} from "./agent-app-plan.types";
import type {
  AgentAppPlanStorageField,
  AgentAppPlanStorageForm,
} from "./agent-app-plan.storage";
import { getProcessWorkingVersion } from "../flow";

export type AgentAppFlowProcessSummary = {
  tableUID: string;
  flowCount: number;
  triggerTypes: AgentFlowTriggerType[];
  nodeCount: number;
  branchCount: number;
};

export type AgentAppFlowProcessContent = {
  processes: Record<string, NocodeProcess>;
  summaries: AgentAppFlowProcessSummary[];
  flowCount: number;
  nodeCount: number;
  branchCount: number;
};

export type AgentProcessFlowCount = {
  triggerTypes: string[];
  nodeCount: number;
  branchCount: number;
};

const buildProcessBranch = (
  branch: NormalizedAgentFlowBranch,
): ProcessBranch => ({
  uid: branch.uid,
  type: ProcessNodeType.CONDITION_BRANCH,
  flows: [
    {
      uid: branch.settingUID,
      type: ProcessNodeType.BRANCH_SETTING,
      options: {
        name: branch.label,
        sourceTables: branch.sourceTables ?? [],
        conditions: branch.conditions,
      },
    },
    ...branch.nodes.map(buildProcessFlow),
  ],
});

const buildProcessFlow = (node: NormalizedAgentFlowNode): ProcessFlow => ({
  uid: node.uid,
  type: node.processNodeType,
  options: node.options,
  ...(node.branches?.length
    ? { branches: node.branches.map(buildProcessBranch) }
    : {}),
});

export const buildAgentFlowRootFlows = (
  flows: NormalizedAgentFlow[],
): ProcessFlow[] => {
  const startBranches: ProcessBranch[] = flows.flatMap(flow => (
    flow.triggerBranches.map(triggerBranch => ({
      uid: triggerBranch.uid,
      type: ProcessNodeType.START,
      flows: [
        {
          ...buildProcessFlow(triggerBranch.trigger),
          nocodeId: flow.flowId,
        },
        ...triggerBranch.nodes.map(buildProcessFlow),
      ],
    }))
  ));

  return [
    {
      uid: "start",
      type: ProcessNodeType.START,
      options: {
        name: "流程发起节点",
        fieldAuth: "all",
      },
      branches: startBranches,
    },
    {
      uid: "end",
      type: ProcessNodeType.END,
      options: {
        name: "流程结束",
      },
    },
  ];
};

export const buildAgentFlowProcess = (
  flows: NormalizedAgentFlow[],
): NocodeProcess => ({
  enabled: false,
  flowsByVersion: {
    v1: buildAgentFlowRootFlows(flows),
  },
  versionStatusByVersion: {
    v1: ProcessVersionStatus.DESIGNING,
  },
  version: 1,
});

export const buildAgentAppPlanProcesses = (
  flows: NormalizedAgentFlow[],
): AgentAppFlowProcessContent => {
  const flowsByTableUID = new Map<string, NormalizedAgentFlow[]>();
  for (const flow of flows) {
    const items = flowsByTableUID.get(flow.formUID);
    if (items) {
      items.push(flow);
    } else {
      flowsByTableUID.set(flow.formUID, [flow]);
    }
  }

  const processes: Record<string, NocodeProcess> = {};
  const summaries: AgentAppFlowProcessSummary[] = [];
  for (const [tableUID, formFlows] of flowsByTableUID) {
    processes[tableUID] = buildAgentFlowProcess(formFlows);
    summaries.push({
      tableUID,
      flowCount: formFlows.length,
      triggerTypes: formFlows.map(flow => flow.triggerType),
      nodeCount: formFlows.reduce((total, flow) => total + flow.nodeCount, 0),
      branchCount: formFlows.reduce((total, flow) => total + flow.branchCount, 0),
    });
  }

  return {
    processes,
    summaries,
    flowCount: flows.length,
    nodeCount: summaries.reduce((total, summary) => total + summary.nodeCount, 0),
    branchCount: summaries.reduce((total, summary) => total + summary.branchCount, 0),
  };
};

const countProcessFlowNodes = (flows: ProcessFlow[]): number => flows.reduce(
  (total, flow) => total
    + (flow.type === ProcessNodeType.BRANCH_SETTING ? 0 : 1)
    + (flow.branches || []).reduce(
      (sum, branch) => sum + countProcessFlowNodes(branch.flows),
      0,
    ),
  0,
);

const countProcessFlowBranches = (flows: ProcessFlow[]): number => flows.reduce(
  (total, flow) => total
    + (flow.branches?.length || 0)
    + (flow.branches || []).reduce(
      (sum, branch) => sum + countProcessFlowBranches(branch.flows),
      0,
    ),
  0,
);

export const countAgentProcessFlows = (
  process?: NocodeProcess | null,
): AgentProcessFlowCount => {
  const flows = process?.flowsByVersion?.v1 || process?.flows || [];
  const triggerTypes: string[] = [];
  let nodeCount = 0;
  let branchCount = 0;
  for (const flow of flows) {
    if (flow.type !== ProcessNodeType.START) continue;
    for (const branch of flow.branches || []) {
      branchCount += 1;
      const [trigger, ...rest] = branch.flows || [];
      if (trigger) {
        triggerTypes.push(trigger.type);
      }
      nodeCount += countProcessFlowNodes(branch.flows || []);
      branchCount += countProcessFlowBranches(rest);
    }
  }
  return { triggerTypes, nodeCount, branchCount };
};

export type AgentAppFlowPlanReadResult = {
  flows: AgentFlowPlan[];
  unsupportedFlowIds: string[];
};

type FlowReadContext = {
  form: AgentAppPlanStorageForm;
  formKeyByTableUID: Map<string, string>;
  fieldKeysByFormKey: Map<string, Map<string, string>>;
};

const collectStorageFieldIds = (
  fields: AgentAppPlanStorageField[],
  result: Map<string, string>,
): void => {
  for (const field of fields) {
    result.set(field.fieldId, field.key);
    if (field.children?.length) collectStorageFieldIds(field.children, result);
  }
};

const resolveFlowTriggerType = (
  trigger: ProcessFlow,
): AgentFlowTriggerType | null => {
  switch (trigger.type) {
  case ProcessNodeType.TRIGGER_MANUAL:
    return "manual";
  case ProcessNodeType.TRIGGER_OPERATION:
    return trigger.options?.triggerMode === "view_context_once"
        || trigger.options?.allowViewContextOnce
      ? "manual"
      : "submit";
  case ProcessNodeType.TRIGGER_DATA_CHANGE:
    return "update";
  case ProcessNodeType.TRIGGER_TIME_TASK:
    return "schedule";
  default:
    return null;
  }
};

const FLOW_TRIGGER_NODE_TYPES: Record<AgentFlowTriggerType, AgentFlowTriggerNode["type"]> = {
  submit: "trigger-operation",
  manual: "trigger-operation",
  update: "trigger-data-change",
  schedule: "trigger-time-task",
};

const readFlowTriggerNode = (
  trigger: ProcessFlow,
  triggerType: AgentFlowTriggerType,
): AgentFlowTriggerNode => {
  const options: NonNullable<AgentFlowTriggerNode["options"]> = {};
  if (triggerType === "manual") {
    options.triggerMode = "view_context_once";
  } else if (triggerType === "update" && trigger.options?.changeType?.length) {
    options.changeType = [...trigger.options.changeType];
  }
  if (trigger.options?.crossTableExecutionMode === CrossTableExecutionMode.POST_FINISH) {
    options.crossTableExecutionMode = "post_finish";
  }
  if (trigger.options?.waitCrossTableFlowCompletion === true) {
    options.waitCrossTableFlowCompletion = true;
  }
  return {
    nodeKey: trigger.uid,
    type: FLOW_TRIGGER_NODE_TYPES[triggerType],
    ...(trigger.options?.name ? { name: trigger.options.name } : {}),
    ...(Object.keys(options).length ? { options } : {}),
  };
};

const readFlowOwner = (
  owner: ProcessNodeOwner | undefined,
  context: FlowReadContext,
): AgentFlowOwner | null => {
  if (!owner) return { type: "submitter" };
  if (owner[ProcessNodeOwnerType.SUBMITTER]) return { type: "submitter" };
  const assignee = owner[ProcessNodeOwnerType.ASSIGNEE];
  if (assignee) {
    const users = Array.from(new Set(assignee.users || []));
    const roles = Array.from(new Set(assignee.roles || []));
    if (users.length && roles.length) return null;
    if (roles.length) return { type: "role", roleIds: roles };
    return { type: "member", userIds: users };
  }
  const manager = owner[ProcessNodeOwnerType.DEPARTMENT_MANAGER];
  if (manager) {
    return {
      type: "department-manager",
      level: manager.value ?? 0,
      ...(manager.mode ? { mode: manager.mode } : {}),
    };
  }
  const formMemberIds = owner[ProcessNodeOwnerType.FORM_MEMBER];
  if (formMemberIds?.length) {
    const fieldKey = context.fieldKeysByFormKey
      .get(context.form.key)
      ?.get(formMemberIds[0]);
    return fieldKey ? { type: "form-member", fieldKey } : null;
  }
  const formDepartment = owner[ProcessNodeOwnerType.FORM_DEPARTMENT];
  if (formDepartment?.value) {
    const fieldKey = context.fieldKeysByFormKey
      .get(context.form.key)
      ?.get(formDepartment.value);
    return fieldKey ? { type: "form-department", fieldKey } : null;
  }
  return null;
};

const readFlowConditions = (
  groups: Array<Array<{
    uid?: string;
    func?: string;
    value?: unknown;
    type?: string;
  }>> | undefined,
  context: FlowReadContext,
): AgentFlowConditionGroup[] | null => {
  const result: AgentFlowConditionGroup[] = [];
  const fieldKeys = context.fieldKeysByFormKey.get(context.form.key) || new Map();
  for (const group of groups || []) {
    const conditions: AgentFlowCondition[] = [];
    for (const condition of group) {
      const func = condition.func as AgentFlowCondition["func"];
      if (condition.type === FormConditionValueType.NODE) {
        if (!condition.uid) return null;
        conditions.push({
          type: "NODE",
          func,
          nodeKey: condition.uid,
          value: condition.value as AgentFlowNodeStatus,
        });
        continue;
      }
      if (!condition.uid) return null;
      const fieldKey = fieldKeys.get(condition.uid);
      if (!fieldKey) return null;
      if (condition.type === FormConditionValueType.FORM) {
        const valueFieldKey = typeof condition.value === "string"
          ? fieldKeys.get(condition.value)
          : undefined;
        if (!valueFieldKey) return null;
        conditions.push({ type: "FORM", func, fieldKey, valueFieldKey });
        continue;
      }
      if (condition.type !== FormConditionValueType.CUSTOM) return null;
      conditions.push({
        type: "CUSTOM",
        func,
        fieldKey,
        value: condition.value as AgentFlowLiteral,
      });
    }
    result.push(conditions);
  }
  return result;
};

const FLOW_FORMULA_TOKEN_PATTERN = /\[\[([^,\]]+),([^\]]+)\]\]/g;

const readFlowExpression = (
  value: string,
  sourceFieldKeys: Map<string, string>,
  targetFieldKeys: Map<string, string>,
  sourceTableUID: string,
  targetTableUID: string,
): string | null => {
  let failed = false;
  const expression = value.replace(FLOW_FORMULA_TOKEN_PATTERN, (raw, token: string) => {
    const [tableUID, fieldId] = token.split(".");
    if (!tableUID || !fieldId) {
      failed = true;
      return raw;
    }
    if (tableUID === sourceTableUID) {
      const fieldKey = sourceFieldKeys.get(fieldId);
      if (!fieldKey) {
        failed = true;
        return raw;
      }
      return `{current.${fieldKey}}`;
    }
    if (tableUID === targetTableUID || tableUID === PROCESS_TARGET_SOURCE_UID) {
      const fieldKey = targetFieldKeys.get(fieldId);
      if (!fieldKey) {
        failed = true;
        return raw;
      }
      return `{target.${fieldKey}}`;
    }
    failed = true;
    return raw;
  });
  return failed ? null : expression.trim();
};

const readFlowFieldMappings = (
  rules: ProcessFlowOptions["targetFields"],
  context: FlowReadContext,
  targetFormKey: string,
  targetTableUID: string,
): AgentFlowFieldMapping[] | null => {
  const targetFieldKeys = context.fieldKeysByFormKey.get(targetFormKey);
  const sourceFieldKeys = context.fieldKeysByFormKey.get(context.form.key);
  if (!targetFieldKeys || !sourceFieldKeys) return null;
  const mappings: AgentFlowFieldMapping[] = [];
  for (const rule of rules || []) {
    const targetFieldKey = targetFieldKeys.get(String(rule.fieldUID).split(".").at(-1) || "");
    if (!targetFieldKey) return null;
    if (rule.type === TargetFieldFillType.FIELD && typeof rule.value === "string") {
      const [tableUID, fieldId] = rule.value.split(".");
      if (tableUID !== context.form.tableUID) return null;
      const sourceFieldKey = sourceFieldKeys.get(fieldId);
      if (!sourceFieldKey) return null;
      mappings.push({ targetFieldKey, sourceFieldKey });
      continue;
    }
    if (rule.type === TargetFieldFillType.FORMULA && typeof rule.value === "string") {
      const expression = readFlowExpression(
        rule.value,
        sourceFieldKeys,
        targetFieldKeys,
        context.form.tableUID,
        targetTableUID,
      );
      if (!expression) return null;
      mappings.push({ targetFieldKey, expression });
      continue;
    }
    if (rule.type === TargetFieldFillType.CUSTOM) {
      mappings.push({
        targetFieldKey,
        value: rule.value as AgentFlowLiteral,
      });
      continue;
    }
    return null;
  }
  return mappings;
};

const readFlowTargetFilter = (
  rule: ProcessFlowOptions["targetTableFilterRule"],
  context: FlowReadContext,
  targetFormKey: string,
): AgentFlowTargetFilter[] | null => {
  const targetFieldKeys = context.fieldKeysByFormKey.get(targetFormKey);
  const sourceFieldKeys = context.fieldKeysByFormKey.get(context.form.key);
  if (!targetFieldKeys || !sourceFieldKeys) return null;
  const filters: AgentFlowTargetFilter[] = [];
  for (const condition of rule?.conditions || []) {
    const fieldKey = targetFieldKeys.get(condition.uid);
    if (!fieldKey) return null;
    if (condition.type === FormConditionValueType.FORM) {
      const valueFieldKey = typeof condition.value === "string"
        ? sourceFieldKeys.get(condition.value)
        : undefined;
      if (!valueFieldKey) return null;
      filters.push({ fieldKey, func: condition.func, valueFieldKey });
      continue;
    }
    if (!condition.type || condition.type === FormConditionValueType.CUSTOM) {
      filters.push({ fieldKey, func: condition.func, value: condition.value as AgentFlowLiteral });
      continue;
    }
    return null;
  }
  return filters;
};

const readFlowUpsertNode = (
  flow: ProcessFlow,
  context: FlowReadContext,
): AgentFlowNode | null => {
  if ((flow.branches || []).length !== 2) return null;
  let createNode: ProcessFlow | null = null;
  let updateNode: ProcessFlow | null = null;
  for (const branch of flow.branches || []) {
    const [setting, ...rest] = branch.flows || [];
    if (!setting || setting.type !== ProcessNodeType.BRANCH_SETTING || rest.length !== 1) return null;
    const node = rest[0];
    const conditions = setting.options?.conditions || [];
    if (node.type === ProcessNodeType.ADD_DATA) {
      if (conditions.length !== 1 || conditions[0].length !== 1) return null;
      const [condition] = conditions[0];
      if (
        condition.type !== FormConditionValueType.FILTER_ROW
        || condition.func !== RuleFunc.EQUAL
        || Number(condition.value) !== 0
        || condition.uid !== PROCESS_TARGET_SOURCE_UID
      ) {
        return null;
      }
      createNode = node;
      continue;
    }
    if (node.type === ProcessNodeType.EDIT_DATA) {
      if (conditions.length) return null;
      updateNode = node;
      continue;
    }
    return null;
  }
  if (!createNode || !updateNode) return null;
  if (
    !createNode.options?.targetTableUID
    || createNode.options.targetTableUID !== updateNode.options?.targetTableUID
  ) {
    return null;
  }
  const decoded = readFlowNode(updateNode, context);
  if (!decoded || decoded.type !== "edit-data" || decoded.targetScope !== "history") return null;
  return { ...decoded, nodeKey: flow.uid, onMissing: "create" };
};

const readFlowNode = (
  flow: ProcessFlow,
  context: FlowReadContext,
): AgentFlowNode | null => {
  const options = flow.options || {};
  switch (flow.type) {
  case ProcessNodeType.APPROVAL: {
    if (options.category && options.category !== ApprovalCategory.MANUAL) return null;
    const approver = readFlowOwner(options.approver, context);
    if (!approver) return null;
    return {
      nodeKey: flow.uid,
      type: "approval",
      ...(options.name ? { name: options.name } : {}),
      approver,
      ...(options.approverType ? { approverType: options.approverType } : {}),
      allowReject: options.allowReject !== false,
      allowRevert: options.allowRevert !== false,
      ...(options.requireApprovalComments ? { requireComments: true } : {}),
    };
  }
  case ProcessNodeType.NOTIFY: {
    const notifier = readFlowOwner(options.notifier, context);
    if (!notifier) return null;
    return {
      nodeKey: flow.uid,
      type: "notify",
      ...(options.name ? { name: options.name } : {}),
      notifier,
    };
  }
  case ProcessNodeType.TRANSACT: {
    const transactor = readFlowOwner(options.transactor, context);
    if (!transactor) return null;
    return {
      nodeKey: flow.uid,
      type: "transact",
      ...(options.name ? { name: options.name } : {}),
      transactor,
      ...(options.requireTransactComments ? { requireComments: true } : {}),
    };
  }
  case ProcessNodeType.CONDITION_BRANCH: {
    const upsertNode = readFlowUpsertNode(flow, context);
    if (upsertNode) return upsertNode;
    const branches = readFlowBranches(flow, context);
    if (!branches) return null;
    return {
      nodeKey: flow.uid,
      type: "condition-branch",
      ...(options.name ? { name: options.name } : {}),
      branches,
    };
  }
  case ProcessNodeType.ADD_DATA:
  case ProcessNodeType.EDIT_DATA: {
    const targetTableUID = String(options.targetTableUID || "");
    const targetFormKey = context.formKeyByTableUID.get(targetTableUID);
    if (!targetFormKey) return null;
    const isEdit = flow.type === ProcessNodeType.EDIT_DATA;
    const targetScope = options.targetTableDataScope;
    if (isEdit && targetScope && targetScope !== EditDataTargetScope.CURRENT
      && targetScope !== EditDataTargetScope.HISTORY) {
      return null;
    }
    const isHistory = isEdit && targetScope === EditDataTargetScope.HISTORY;
    const targetFilter = isHistory
      ? readFlowTargetFilter(options.targetTableFilterRule, context, targetFormKey)
      : null;
    if (isHistory && (!targetFilter || !targetFilter.length)) return null;
    const fieldMappings = readFlowFieldMappings(
      options.targetFields,
      context,
      targetFormKey,
      targetTableUID,
    );
    if (!fieldMappings) return null;
    const isCrossTable = targetFormKey !== context.form.key;
    const defaultTriggerTargetProcess = isCrossTable;
    return {
      nodeKey: flow.uid,
      type: isEdit ? "edit-data" : "add-data",
      ...(options.name ? { name: options.name } : {}),
      targetFormKey,
      ...(fieldMappings.length ? { fieldMappings } : {}),
      ...(typeof options.triggerTargetProcess === "boolean"
        && options.triggerTargetProcess !== defaultTriggerTargetProcess
        ? { triggerTargetProcess: options.triggerTargetProcess }
        : {}),
      ...(options.allowLinkageFill === true ? { allowLinkageFill: true } : {}),
      ...(isHistory
        ? {
          targetScope: "history" as const,
          ...(targetFilter?.length ? { targetFilter } : {}),
          expect: options.targetExpectSingle === false ? "multiple" as const : "single" as const,
          applyOnce: options.targetApplyOnce === true,
        }
        : {}),
    };
  }
  default:
    return null;
  }
};

const readFlowBranches = (
  flow: ProcessFlow,
  context: FlowReadContext,
): AgentFlowNode["branches"] | null => {
  const branches: NonNullable<AgentFlowNode["branches"]> = [];
  for (const branch of flow.branches || []) {
    const [setting, ...rest] = branch.flows || [];
    if (!setting || setting.type !== ProcessNodeType.BRANCH_SETTING) return null;
    const conditions = readFlowConditions(setting.options?.conditions, context);
    if (!conditions) return null;
    const nodes: AgentFlowNode[] = [];
    for (const node of rest) {
      const decoded = readFlowNode(node, context);
      if (!decoded) return null;
      nodes.push(decoded);
    }
    branches.push({
      branchKey: branch.uid,
      ...(setting.options?.name ? { label: setting.options.name } : {}),
      conditions,
      nodes,
    });
  }
  return branches;
};

const groupTriggerBranches = (
  roots: ProcessFlow[],
): Map<string, ProcessBranch[]> => {
  const result = new Map<string, ProcessBranch[]>();
  const start = roots.find(root => root.type === ProcessNodeType.START);
  for (const branch of start?.branches || []) {
    const trigger = branch.flows?.[0];
    if (!trigger?.nocodeId) continue;
    const items = result.get(trigger.nocodeId);
    if (items) {
      items.push(branch);
    } else {
      result.set(trigger.nocodeId, [branch]);
    }
  }
  return result;
};


export const readAgentAppPlanFlows = (input: {
  body: NocodeBody;
  forms: AgentAppPlanStorageForm[];
  flowKeysByFlowId: Record<string, string>;
}): AgentAppFlowPlanReadResult => {
  const formKeyByTableUID = new Map(input.forms.map(form => [form.tableUID, form.key]));
  const fieldKeysByFormKey = new Map<string, Map<string, string>>();
  for (const form of input.forms) {
    const fieldKeys = new Map<string, string>();
    collectStorageFieldIds(form.fields, fieldKeys);
    fieldKeysByFormKey.set(form.key, fieldKeys);
  }
  const flows: AgentFlowPlan[] = [];
  const unsupportedFlowIds: string[] = [];
  const seenFlowIds = new Set<string>();
  for (const form of input.forms) {
    const process = input.body.formData?.formOptions?.[form.tableUID]?.process;
    if (!process) continue;
    const workingVersion = getProcessWorkingVersion(process);
    const roots = (workingVersion
      ? process.flowsByVersion?.[`v${workingVersion}`]
      : undefined) || process.flows || [];
    const branchesByFlowId = groupTriggerBranches(roots);
    for (const [flowId, branches] of branchesByFlowId) {
      if (seenFlowIds.has(flowId)) continue;
      seenFlowIds.add(flowId);
      const context: FlowReadContext = {
        form,
        formKeyByTableUID,
        fieldKeysByFormKey,
      };
      const triggerTypes = branches.map(branch => (
        branch.flows?.[0] ? resolveFlowTriggerType(branch.flows[0]) : null
      ));
      const triggerType = triggerTypes[0];
      if (!triggerType || triggerTypes.some(type => type !== triggerType)) {
        unsupportedFlowIds.push(flowId);
        continue;
      }
      const triggerBranches: AgentFlowTriggerBranch[] = [];
      let failed = false;
      for (const branch of branches) {
        const [trigger, ...rest] = branch.flows || [];
        if (!trigger) {
          failed = true;
          break;
        }
        const nodes: AgentFlowNode[] = [];
        for (const node of rest) {
          const decoded = readFlowNode(node, context);
          if (!decoded) {
            failed = true;
            break;
          }
          nodes.push(decoded);
        }
        if (failed) break;
        triggerBranches.push({
          branchKey: branch.uid,
          triggerNode: readFlowTriggerNode(trigger, triggerType),
          nodes,
        });
      }
      if (failed || !triggerBranches.length) {
        unsupportedFlowIds.push(flowId);
        continue;
      }
      const firstTrigger = branches[0]?.flows?.[0];
      flows.push({
        key: input.flowKeysByFlowId[flowId] || flowId,
        ...(firstTrigger?.options?.name ? { name: firstTrigger.options.name } : {}),
        formKey: form.key,
        trigger: {
          type: triggerType,
          ...(triggerType === "schedule"
            ? { schedule: String(firstTrigger?.options?.triggerTime || "09:00") }
            : {}),
        },
        triggerBranches,
      });
    }
  }
  return { flows, unsupportedFlowIds };
};

