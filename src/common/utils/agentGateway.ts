import md5 from "md5";
import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_ROLE,
  AGENT_RUN_STATUS,
  AGENT_RUN_STEP,
  AGENT_GATEWAY_DATA_TOOL,
  AGENT_GATEWAY_WRITE_TOOL,
  AGENT_GATEWAY_TASK_TOOL,
  AGENT_WRITE_PROPOSAL_STATUS,
  AGENT_WRITE_TERMINAL_STATUSES,
  type AgentApprovalMode,
  type AgentGatewayDataToolName,
  type AgentGatewayGrantableToolName,
  type AgentGatewayRole,
  type AgentGatewayScope,
  type AgentGatewayTaskToolName,
  type AgentGatewayWriteToolName,
  type AgentRunIdempotencyDecision,
  type AgentRunStatus,
  type AgentRunStepId,
  type AgentRunStepRecord,
  type AgentWriteProposalStatus,
} from "@common/types/agentGateway";
import { serializeAgentAppPlan } from "./agentAppPlan/agent-app-plan.validator";

export const AGENT_GATEWAY_BUILDER_SCOPE_LIST: AgentGatewayScope[] = ["app:read", "app:build"];
export const AGENT_GATEWAY_DATA_READ_SCOPE_LIST: AgentGatewayScope[] = ["app:data:read"];
export const AGENT_GATEWAY_DATA_WRITE_SCOPE_LIST: AgentGatewayScope[] = ["app:data:write"];
export const AGENT_GATEWAY_DATA_SCOPE_LIST: AgentGatewayScope[] = [
  ...AGENT_GATEWAY_DATA_READ_SCOPE_LIST,
  ...AGENT_GATEWAY_DATA_WRITE_SCOPE_LIST,
];
export const AGENT_GATEWAY_ADMIN_SCOPE_LIST: AgentGatewayScope[] = ["app:admin", "app:audit"];
export const AGENT_GATEWAY_SCOPE_LIST: AgentGatewayScope[] = [
  ...AGENT_GATEWAY_BUILDER_SCOPE_LIST,
  ...AGENT_GATEWAY_DATA_SCOPE_LIST,
  ...AGENT_GATEWAY_ADMIN_SCOPE_LIST,
];


export const AGENT_GATEWAY_LOCAL_DATA_TOOL_NAMES: AgentGatewayDataToolName[] = [
  AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS,
  AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY,
  AGENT_GATEWAY_DATA_TOOL.READ_APP_DATA,
];

export const AGENT_GATEWAY_DATA_TOOL_NAMES: AgentGatewayDataToolName[] = [
  ...AGENT_GATEWAY_LOCAL_DATA_TOOL_NAMES,
  AGENT_GATEWAY_DATA_TOOL.GET_RECORD_HISTORY,
  AGENT_GATEWAY_DATA_TOOL.GET_FLOW_RECORDS,
  AGENT_GATEWAY_DATA_TOOL.READ_VIEW_DATA,
  AGENT_GATEWAY_DATA_TOOL.GET_ATTACHMENT,
  AGENT_GATEWAY_DATA_TOOL.UPLOAD_ATTACHMENT,
  AGENT_GATEWAY_DATA_TOOL.EXPORT_RECORDS_EXCEL,
  AGENT_GATEWAY_DATA_TOOL.IMPORT_RECORDS_EXCEL,
];


export const AGENT_GATEWAY_DATA_WRITE_CHANNEL_TOOL_NAMES: AgentGatewayDataToolName[] = [
  AGENT_GATEWAY_DATA_TOOL.UPLOAD_ATTACHMENT,
  AGENT_GATEWAY_DATA_TOOL.IMPORT_RECORDS_EXCEL,
];

export const AGENT_GATEWAY_WRITE_TOOL_NAMES: AgentGatewayWriteToolName[] = [
  AGENT_GATEWAY_WRITE_TOOL.PROPOSE_WRITE,
  AGENT_GATEWAY_WRITE_TOOL.GET_WRITE_PROPOSAL,
];

export const AGENT_GATEWAY_TASK_TOOL_NAMES: AgentGatewayTaskToolName[] = [
  AGENT_GATEWAY_TASK_TOOL.LIST_TASKS,
  AGENT_GATEWAY_TASK_TOOL.GET_TASK,
  AGENT_GATEWAY_TASK_TOOL.LIST_FLOW_ENTRYPOINTS,
  AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION,
];

export const AGENT_GATEWAY_TASK_READ_TOOL_NAMES: AgentGatewayTaskToolName[] = [
  AGENT_GATEWAY_TASK_TOOL.LIST_TASKS,
  AGENT_GATEWAY_TASK_TOOL.GET_TASK,
  AGENT_GATEWAY_TASK_TOOL.LIST_FLOW_ENTRYPOINTS,
];


export const AGENT_GATEWAY_DEFAULT_GRANT_TOOL_NAMES: AgentGatewayGrantableToolName[] = [
  ...AGENT_GATEWAY_DATA_TOOL_NAMES.filter(
    tool => !AGENT_GATEWAY_DATA_WRITE_CHANNEL_TOOL_NAMES.includes(tool),
  ),
  ...AGENT_GATEWAY_TASK_READ_TOOL_NAMES,
];


export const AGENT_GATEWAY_GRANTABLE_TOOL_NAMES: AgentGatewayGrantableToolName[] = [
  ...AGENT_GATEWAY_DATA_TOOL_NAMES,
  ...AGENT_GATEWAY_TASK_TOOL_NAMES,
];


export const AGENT_GATEWAY_EMPLOYEE_SCOPE_LIST: AgentGatewayScope[] = [...AGENT_GATEWAY_DATA_SCOPE_LIST];


export const resolveAgentGatewayEmployeeScopeList = (
  employeeBuildEnabled: boolean,
): AgentGatewayScope[] => (
  employeeBuildEnabled
    ? [...AGENT_GATEWAY_EMPLOYEE_SCOPE_LIST, ...AGENT_GATEWAY_BUILDER_SCOPE_LIST]
    : [...AGENT_GATEWAY_EMPLOYEE_SCOPE_LIST]
);


export const resolveAgentGatewayRole = (input: {
  isAdmin: boolean;
  scopes: ReadonlyArray<AgentGatewayScope>;
  employeeBuildEnabled: boolean;
}): AgentGatewayRole => {
  if (input.isAdmin) return AGENT_GATEWAY_ROLE.ADMIN;
  const hasBuildScopes = AGENT_GATEWAY_BUILDER_SCOPE_LIST.every(scope => input.scopes.includes(scope));
  return hasBuildScopes && input.employeeBuildEnabled
    ? AGENT_GATEWAY_ROLE.EDITOR
    : AGENT_GATEWAY_ROLE.EMPLOYEE;
};

export const resolveAgentGatewayDefaultScopes = (isAdmin: boolean): AgentGatewayScope[] => (
  isAdmin ? [...AGENT_GATEWAY_BUILDER_SCOPE_LIST] : [...AGENT_GATEWAY_DATA_READ_SCOPE_LIST]
);

export const findAgentGatewayDisallowedScopes = (
  scopes: ReadonlyArray<AgentGatewayScope>,
  isAdmin: boolean,
  options: { employeeBuildEnabled?: boolean } = {},
): AgentGatewayScope[] => (
  scopes.filter(scope => !(isAdmin
    ? AGENT_GATEWAY_SCOPE_LIST
    : resolveAgentGatewayEmployeeScopeList(options.employeeBuildEnabled === true)).includes(scope))
);

export const isAgentGatewayDataScopeRequested = (
  scopes: ReadonlyArray<AgentGatewayScope>,
): boolean => scopes.some(scope => AGENT_GATEWAY_DATA_SCOPE_LIST.includes(scope));

export const isAgentGatewayWriteScopeRequested = (
  scopes: ReadonlyArray<AgentGatewayScope>,
): boolean => scopes.includes("app:data:write");

export const AGENT_APPROVAL_MODE_ORDER: AgentApprovalMode[] = [
  AGENT_APPROVAL_MODE.ASK,
  AGENT_APPROVAL_MODE.AUTO,
  AGENT_APPROVAL_MODE.FULL,
];

export const isAgentApprovalMode = (value: unknown): value is AgentApprovalMode => (
  typeof value === "string" && AGENT_APPROVAL_MODE_ORDER.includes(value as AgentApprovalMode)
);


export const normalizeAgentApprovalMode = (value: unknown): AgentApprovalMode => (
  isAgentApprovalMode(value) ? value : AGENT_APPROVAL_MODE.ASK
);

export const compareAgentApprovalModes = (
  left: AgentApprovalMode,
  right: AgentApprovalMode,
): number => AGENT_APPROVAL_MODE_ORDER.indexOf(left) - AGENT_APPROVAL_MODE_ORDER.indexOf(right);


export const capAgentApprovalMode = (
  mode: AgentApprovalMode,
  cap: AgentApprovalMode,
): AgentApprovalMode => (compareAgentApprovalModes(mode, cap) > 0 ? cap : mode);


export const resolveEffectiveAgentApprovalMode = (input: {
  approvalMode?: unknown;
  modesEnabled: boolean;
  maxApprovalMode?: unknown;
}): AgentApprovalMode => {
  if (!input.modesEnabled) return AGENT_APPROVAL_MODE.ASK;
  return capAgentApprovalMode(
    normalizeAgentApprovalMode(input.approvalMode),
    normalizeAgentApprovalMode(input.maxApprovalMode),
  );
};

export const AGENT_RUN_ACTIVE_STATUSES: AgentRunStatus[] = [
  AGENT_RUN_STATUS.QUEUED,
  AGENT_RUN_STATUS.RUNNING,
  AGENT_RUN_STATUS.VALIDATING,
  AGENT_RUN_STATUS.NORMALIZING,
  AGENT_RUN_STATUS.CREATING_APP,
  AGENT_RUN_STATUS.APPLYING_FORMS,
  AGENT_RUN_STATUS.APPLYING_PAGES,
  AGENT_RUN_STATUS.APPLYING_FLOWS,
  AGENT_RUN_STATUS.VERIFYING,
];

export const AGENT_RUN_TERMINAL_STATUSES: AgentRunStatus[] = [
  AGENT_RUN_STATUS.COMPLETED,
  AGENT_RUN_STATUS.FAILED,
  AGENT_RUN_STATUS.CANCELLED,
];

const AGENT_RUN_STATUS_TRANSITIONS: Record<AgentRunStatus, AgentRunStatus[]> = {
  [AGENT_RUN_STATUS.QUEUED]: [
    AGENT_RUN_STATUS.RUNNING,
    AGENT_RUN_STATUS.VALIDATING,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.RUNNING]: [
    AGENT_RUN_STATUS.COMPLETED,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.VALIDATING]: [
    AGENT_RUN_STATUS.NORMALIZING,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.NORMALIZING]: [
    AGENT_RUN_STATUS.CREATING_APP,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.CREATING_APP]: [
    AGENT_RUN_STATUS.APPLYING_FORMS,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.APPLYING_FORMS]: [
    AGENT_RUN_STATUS.APPLYING_PAGES,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.APPLYING_PAGES]: [
    AGENT_RUN_STATUS.APPLYING_FLOWS,
    AGENT_RUN_STATUS.VERIFYING,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.APPLYING_FLOWS]: [
    AGENT_RUN_STATUS.VERIFYING,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.VERIFYING]: [
    AGENT_RUN_STATUS.COMPLETED,
    AGENT_RUN_STATUS.FAILED,
    AGENT_RUN_STATUS.CANCELLED,
  ],
  [AGENT_RUN_STATUS.COMPLETED]: [],
  [AGENT_RUN_STATUS.FAILED]: [AGENT_RUN_STATUS.QUEUED],
  [AGENT_RUN_STATUS.CANCELLED]: [AGENT_RUN_STATUS.QUEUED],
};

export const isAgentRunActiveStatus = (status: AgentRunStatus): boolean => (
  AGENT_RUN_ACTIVE_STATUSES.includes(status)
);

export const isAgentRunTerminalStatus = (status: AgentRunStatus): boolean => (
  AGENT_RUN_TERMINAL_STATUSES.includes(status)
);

export const canTransitionAgentRunStatus = (
  from: AgentRunStatus,
  to: AgentRunStatus,
): boolean => from === to || AGENT_RUN_STATUS_TRANSITIONS[from]?.includes(to) === true;

export const getInitialAgentRunSteps = (attempt = 1): AgentRunStepRecord[] => (
  [
    AGENT_RUN_STEP.VALIDATING,
    AGENT_RUN_STEP.NORMALIZING,
    AGENT_RUN_STEP.CREATING_APP,
    AGENT_RUN_STEP.APPLYING_FORMS,
    AGENT_RUN_STEP.APPLYING_PAGES,
    AGENT_RUN_STEP.APPLYING_FLOWS,
    AGENT_RUN_STEP.VERIFYING,
  ].map(step => ({ step, status: "pending" as const, attempt }))
);

export const getInitialAgentUpdateRunSteps = (attempt = 1): AgentRunStepRecord[] => (
  getInitialAgentRunSteps(attempt).map(step => (
    step.step === AGENT_RUN_STEP.CREATING_APP
      ? { ...step, status: "skipped" as const }
      : step
  ))
);

export const getResumeAgentRunStep = (steps: AgentRunStepRecord[]): AgentRunStepId | undefined => (
  steps.find(item => item.status !== "completed" && item.status !== "skipped")?.step
);

export const isAgentGatewayScope = (value: unknown): value is AgentGatewayScope => (
  typeof value === "string" && AGENT_GATEWAY_SCOPE_LIST.includes(value as AgentGatewayScope)
);

export const hasAgentGatewayScopes = (
  granted: ReadonlyArray<AgentGatewayScope>,
  required: ReadonlyArray<AgentGatewayScope>,
): boolean => required.every(scope => granted.includes(scope));


export const intersectAgentGatewayScopes = (
  granted: ReadonlyArray<AgentGatewayScope>,
  allowed: ReadonlyArray<AgentGatewayScope>,
): AgentGatewayScope[] => granted.filter(scope => allowed.includes(scope));

export const intersectAgentGatewayTools = (
  tools: ReadonlyArray<AgentGatewayGrantableToolName>,
  allowed: ReadonlyArray<AgentGatewayGrantableToolName>,
): AgentGatewayGrantableToolName[] => Array.from(new Set(tools.filter(tool => allowed.includes(tool))));

export const intersectAgentGatewayWriteTools = (
  tools: ReadonlyArray<AgentGatewayWriteToolName>,
  allowed: ReadonlyArray<AgentGatewayWriteToolName>,
): AgentGatewayWriteToolName[] => Array.from(new Set(tools.filter(tool => allowed.includes(tool))));

export const isAgentGatewayDataTool = (value: unknown): value is AgentGatewayDataToolName => (
  typeof value === "string" && AGENT_GATEWAY_DATA_TOOL_NAMES.includes(value as AgentGatewayDataToolName)
);

export const isAgentGatewayTaskTool = (value: unknown): value is AgentGatewayTaskToolName => (
  typeof value === "string" && AGENT_GATEWAY_TASK_TOOL_NAMES.includes(value as AgentGatewayTaskToolName)
);

export const isAgentGatewayGrantableTool = (value: unknown): value is AgentGatewayGrantableToolName => (
  typeof value === "string" && AGENT_GATEWAY_GRANTABLE_TOOL_NAMES.includes(value as AgentGatewayGrantableToolName)
);

export const isAgentGatewayWriteTool = (value: unknown): value is AgentGatewayWriteToolName => (
  typeof value === "string" && AGENT_GATEWAY_WRITE_TOOL_NAMES.includes(value as AgentGatewayWriteToolName)
);

export const isAgentWriteTerminalStatus = (status: AgentWriteProposalStatus): boolean => (
  AGENT_WRITE_TERMINAL_STATUSES.includes(status)
);

const AGENT_WRITE_PROPOSAL_TRANSITIONS: Record<AgentWriteProposalStatus, AgentWriteProposalStatus[]> = {
  [AGENT_WRITE_PROPOSAL_STATUS.PENDING_APPROVAL]: [
    AGENT_WRITE_PROPOSAL_STATUS.APPROVED,
    AGENT_WRITE_PROPOSAL_STATUS.REJECTED,
    AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
    AGENT_WRITE_PROPOSAL_STATUS.CANCELLED,
  ],
  [AGENT_WRITE_PROPOSAL_STATUS.APPROVED]: [
    AGENT_WRITE_PROPOSAL_STATUS.EXECUTING,
    AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
    AGENT_WRITE_PROPOSAL_STATUS.CANCELLED,
  ],
  [AGENT_WRITE_PROPOSAL_STATUS.EXECUTING]: [
    AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
    AGENT_WRITE_PROPOSAL_STATUS.FAILED,
  ],
  [AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED]: [],
  [AGENT_WRITE_PROPOSAL_STATUS.FAILED]: [],
  [AGENT_WRITE_PROPOSAL_STATUS.REJECTED]: [],
  [AGENT_WRITE_PROPOSAL_STATUS.EXPIRED]: [],
  [AGENT_WRITE_PROPOSAL_STATUS.CANCELLED]: [],
};

export const canTransitionAgentWriteProposalStatus = (
  from: AgentWriteProposalStatus,
  to: AgentWriteProposalStatus,
): boolean => from === to || AGENT_WRITE_PROPOSAL_TRANSITIONS[from]?.includes(to) === true;

export const decideAgentRunIdempotency = (input: {
  existing: {
    id: string;
    requestHash: string;
    status: AgentRunStatus;
  } | null;
  requestHash: string;
  retryOfRunId?: string;
}): AgentRunIdempotencyDecision => {
  const existing = input.existing;
  if (!existing) {
    return { action: "create" };
  }
  if (existing.requestHash !== input.requestHash) {
    return {
      action: "conflict",
      code: "RUN_IDEMPOTENCY_CONFLICT",
      message: "同一 idempotencyKey 已用于不同的 Plan 或选项；请使用新的 idempotencyKey 创建新草稿。",
    };
  }
  if (!input.retryOfRunId) {
    return { action: "reuse" };
  }
  if (input.retryOfRunId !== existing.id) {
    return {
      action: "conflict",
      code: "RUN_RETRY_STATE_CONFLICT",
      message: "retryOfRunId 与幂等键对应的运行不匹配。",
    };
  }
  if (existing.status === AGENT_RUN_STATUS.FAILED || existing.status === AGENT_RUN_STATUS.CANCELLED) {
    return { action: "retry" };
  }
  if (existing.status === AGENT_RUN_STATUS.COMPLETED) {
    return {
      action: "conflict",
      code: "RUN_RETRY_STATE_CONFLICT",
      message: "运行已完成，不能再次恢复。",
    };
  }
  return { action: "reuse" };
};

export const computeAgentGatewayRequestHash = (input: {
  plan: unknown;
  failOnWarning?: boolean;
}): string => md5(serializeAgentAppPlan({
  schemaVersion: "1.0",
  plan: input.plan,
  options: {
    failOnWarning: input.failOnWarning !== false,
  },
}));

export const computeAgentUpdateRequestHash = (input: {
  appId: string;
  baseSign: string;
  patch: unknown;
  failOnWarning?: boolean;
  overwriteManualBlocks?: boolean;
}): string => md5(serializeAgentAppPlan({
  schemaVersion: "1.0",
  appId: input.appId,
  baseSign: input.baseSign,
  patch: input.patch,
  options: {
    failOnWarning: input.failOnWarning !== false,
    
    ...(input.overwriteManualBlocks ? { overwriteManualBlocks: true } : {}),
  },
}));
