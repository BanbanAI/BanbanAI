import { ProcessNodeType } from "@common/types/project";
import type { NocodeProcess, ProcessFlow, ProcessFlowOptions } from "@common/types/project";
import { getProcessWorkingVersion } from "../flow";
import {
  ViewActionBehaviorType,
  ViewActionButtonStyle,
  ViewActionConditionScope,
  ViewActionLabelSyncMode,
  ViewActionPlacement,
  ViewActionRecordConditionMode,
  ViewActionTarget,
  ViewActionTriggerMode,
  ViewActionType,
  ViewActionViewConditionMode,
} from "@common/types/nocode";
import type {
  ViewAction,
  ViewActionExecuteCondition,
} from "@common/types/nocode";
import { AGENT_APP_PLAN_KEY_PATTERN } from "./agent-app-plan.constants";
import type { AgentAppPlanViewAction } from "./agent-app-plan.types";

export type AgentAppPlanFlowTriggerBinding = {
  triggerNodeId: string;
  triggerMode: ViewActionTriggerMode;
};

const readProcessTriggerFlows = (process?: NocodeProcess | null): ProcessFlow[] => {
  const workingVersion = getProcessWorkingVersion(process);
  const roots = (workingVersion
    ? process?.flowsByVersion?.[`v${workingVersion}`]
    : undefined) || process?.flows || [];
  const start = roots.find(root => root.type === ProcessNodeType.START);
  return (start?.branches || []).flatMap(branch => (
    branch.flows?.[0] ? [branch.flows[0]] : []
  ));
};

export const findAgentAppPlanProcessTrigger = (
  process: NocodeProcess | undefined,
  flowId: string,
): ProcessFlow | undefined => readProcessTriggerFlows(process)
  .find(trigger => String(trigger.nocodeId || "") === flowId);

export type AgentAppPlanFlowTriggerLike = {
  uid?: string;
  options?: ProcessFlowOptions;
};

export const resolveAgentAppPlanTriggerBinding = (
  trigger: AgentAppPlanFlowTriggerLike | undefined,
): AgentAppPlanFlowTriggerBinding | undefined => {
  if (!trigger?.uid) return undefined;
  const viewContextOnce = trigger.options?.triggerMode === "view_context_once"
    || trigger.options?.allowViewContextOnce === true;
  return {
    triggerNodeId: trigger.uid,
    triggerMode: viewContextOnce
      ? ViewActionTriggerMode.VIEW_CONTEXT_ONCE
      : ViewActionTriggerMode.EACH_RECORD,
  };
};

export const collectAgentAppPlanFlowKeysByTriggerNodeId = (input: {
  process?: NocodeProcess;
  flowKeyByFlowId: Map<string, string>;
}): Map<string, string> => {
  const result = new Map<string, string>();
  for (const trigger of readProcessTriggerFlows(input.process)) {
    const flowKey = input.flowKeyByFlowId.get(String(trigger.nocodeId || ""));
    if (trigger.uid && flowKey) result.set(String(trigger.uid), flowKey);
  }
  return result;
};

const VIEW_ACTION_TARGETS: Record<AgentAppPlanViewAction["target"], ViewActionTarget> = {
  record: ViewActionTarget.RECORD,
  view_all: ViewActionTarget.VIEW_ALL,
  view_selected: ViewActionTarget.VIEW_SELECTED,
};

const buildExecuteCondition = (isRecord: boolean): ViewActionExecuteCondition => (
  isRecord
    ? {
      enabled: false,
      scope: ViewActionConditionScope.RECORD,
      mode: ViewActionRecordConditionMode.ALL,
      conditions: [],
      tip: "",
    }
    : {
      enabled: true,
      scope: ViewActionConditionScope.VIEW,
      mode: ViewActionViewConditionMode.HAS_DATA,
      tip: "",
    }
);

export const buildAgentAppPlanViewActionSettings = (input: {
  actions?: AgentAppPlanViewAction[];
  tableUID: string;
  resolveFlow: (flowKey: string) => AgentAppPlanFlowTriggerBinding | undefined;
}): ViewAction[] | undefined => {
  const actions = (input.actions || []).flatMap((action, index) => {
    const binding = input.resolveFlow(action.behavior.flowKey);
    if (!binding) return [];
    const isRecord = action.target === "record";
    return [{
      id: action.key,
      name: action.name,
      code: action.key,
      type: ViewActionType.BUTTON,
      description: "",
      target: VIEW_ACTION_TARGETS[action.target],
      display: {
        label: action.name,
        labelSyncMode: ViewActionLabelSyncMode.AUTO,
        style: ViewActionButtonStyle.SOLID,
        color: "#1677FF",
        icon: "",
        placement: isRecord
          ? ViewActionPlacement.TABLE_ACTION_COLUMN
          : ViewActionPlacement.VIEW_TOOLBAR,
      },
      behavior: {
        type: ViewActionBehaviorType.TRIGGER_PROCESS,
        config: {
          processId: input.tableUID,
          triggerNodeId: binding.triggerNodeId,
          triggerMode: binding.triggerMode,
        },
      },
      executeCondition: buildExecuteCondition(isRecord),
      order: index + 1,
    } satisfies ViewAction];
  });
  return actions.length ? actions : undefined;
};

const readViewActionTarget = (target: ViewActionTarget): AgentAppPlanViewAction["target"] => {
  if (target === ViewActionTarget.RECORD) return "record";
  if (target === ViewActionTarget.VIEW_SELECTED) return "view_selected";
  return "view_all";
};

export const readAgentAppPlanViewActions = (input: {
  actions?: ViewAction[];
  flowKeyByTriggerNodeId: Map<string, string>;
}): AgentAppPlanViewAction[] | undefined => {
  const seen = new Set<string>();
  const actions: AgentAppPlanViewAction[] = [];
  for (const action of input.actions || []) {
    if (action.behavior?.type !== ViewActionBehaviorType.TRIGGER_PROCESS) continue;
    const flowKey = input.flowKeyByTriggerNodeId.get(
      String(action.behavior.config?.triggerNodeId || ""),
    );
    if (!flowKey) continue;
    const key = String(action.code || action.id || "");
    if (!AGENT_APP_PLAN_KEY_PATTERN.test(key) || seen.has(key)) continue;
    seen.add(key);
    actions.push({
      key,
      name: String(action.name || action.display?.label || key),
      target: readViewActionTarget(action.target),
      behavior: { type: "trigger-process", flowKey },
    });
  }
  return actions.length ? actions : undefined;
};

export const cloneAgentAppPlanViewActions = (
  actions?: AgentAppPlanViewAction[],
): AgentAppPlanViewAction[] | undefined => (actions
  ? actions.map(action => ({
    key: action.key,
    name: action.name,
    target: action.target,
    behavior: { type: action.behavior.type, flowKey: action.behavior.flowKey },
  }))
  : undefined);
