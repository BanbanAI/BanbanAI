import { RuleFunc } from "@common/types/nocode";
import { funcMap } from "@common/utils/flow";
import type {
  AgentFlowCondition,
  AgentFlowConditionGroup,
  AgentFlowNode,
  AgentFlowPlan,
} from "@common/utils/agentAppPlan";

export type AgentFlowDryRunOutcome = "matched" | "unmatched" | "unknown";

export type AgentFlowBranchDryRunOutcome = AgentFlowDryRunOutcome | "fallback";

export type AgentFlowDryRunStep = {
  triggerBranchKey: string;
  nodeKey: string;
  type: string;
  name?: string;
  branches?: Array<{ branchKey: string; label?: string; outcome: AgentFlowBranchDryRunOutcome }>;
  selectedBranchKey?: string;
};

export type AgentFlowDryRunResult = {
  sampleUsed: boolean;
  steps: AgentFlowDryRunStep[];
  estimatedPath: string[];
  unknownNodes: number;
};

const evaluateCondition = (
  condition: AgentFlowCondition,
  sample: Record<string, unknown> | undefined,
): AgentFlowDryRunOutcome => {
  if (!sample || condition.type === "NODE") return "unknown";
  const left = sample[condition.fieldKey];
  const right = condition.type === "FORM"
    ? sample[condition.valueFieldKey]
    : condition.value;
  if (condition.type === "FORM" && (left === undefined || right === undefined)) {
    return "unknown";
  }
  if (left === undefined
    && condition.func !== RuleFunc.EMPTY
    && condition.func !== RuleFunc.NOT_EMPTY) {
    return "unknown";
  }
  const evaluate = funcMap[condition.func];
  if (!evaluate) return "unknown";
  try {
    return evaluate(left, right) ? "matched" : "unmatched";
  } catch {
    return "unknown";
  }
};


const evaluateConditionGroups = (
  conditions: AgentFlowConditionGroup[] | undefined,
  sample: Record<string, unknown> | undefined,
): AgentFlowDryRunOutcome => {
  if (!conditions?.length) return "matched";
  let sawUnknown = false;
  for (const group of conditions) {
    if (!group?.length) continue;
    let allMatched = true;
    let groupUnknown = false;
    for (const condition of group) {
      const outcome = evaluateCondition(condition, sample);
      if (outcome === "unmatched") {
        allMatched = false;
        break;
      }
      if (outcome === "unknown") groupUnknown = true;
    }
    if (!allMatched) continue;
    if (!groupUnknown) return "matched";
    sawUnknown = true;
  }
  return sawUnknown ? "unknown" : "unmatched";
};


export const simulateAgentFlowDryRun = (
  flow: AgentFlowPlan,
  sampleRows?: Array<Record<string, unknown>>,
): AgentFlowDryRunResult => {
  const sample = sampleRows?.[0];
  const steps: AgentFlowDryRunStep[] = [];
  const estimatedPath: string[] = [];
  let unknownNodes = 0;

  const visitNodes = (triggerBranchKey: string, nodes: AgentFlowNode[] | undefined) => {
    for (const node of nodes || []) {
      const step: AgentFlowDryRunStep = {
        triggerBranchKey,
        nodeKey: node.nodeKey,
        type: node.type,
        ...(node.name ? { name: node.name } : {}),
      };
      steps.push(step);
      estimatedPath.push(node.name || node.nodeKey);
      if (node.type !== "condition-branch" || !node.branches?.length) continue;
      const evaluations: Array<{
        branchKey: string;
        label?: string;
        outcome: AgentFlowBranchDryRunOutcome;
      }> = node.branches.map(branch => ({
        branchKey: branch.branchKey,
        ...(branch.label ? { label: branch.label } : {}),
        outcome: branch.conditions?.length
          ? evaluateConditionGroups(branch.conditions, sample)
          : "fallback",
      }));
      step.branches = evaluations;
      
      const selected = evaluations.find(item => item.outcome === "matched")
        || evaluations.find(item => item.outcome === "unknown")
        || evaluations.find(item => item.outcome === "fallback");
      const selectedBranch = selected
        ? node.branches.find(branch => branch.branchKey === selected.branchKey)
        : undefined;
      if (!selectedBranch) continue;
      if (!selected || selected.outcome === "unknown") unknownNodes += 1;
      step.selectedBranchKey = selectedBranch.branchKey;
      estimatedPath.push(selectedBranch.label || selectedBranch.branchKey);
      visitNodes(triggerBranchKey, selectedBranch.nodes);
    }
  };

  for (const branch of flow.triggerBranches || []) {
    visitNodes(branch.branchKey, branch.nodes);
  }
  return { sampleUsed: Boolean(sample), steps, estimatedPath, unknownNodes };
};
