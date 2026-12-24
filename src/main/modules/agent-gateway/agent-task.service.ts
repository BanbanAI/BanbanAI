import { Injectable } from "@nestjs/common";
import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_SCOPE,
  AGENT_TASK_CATEGORY,
  AGENT_TASK_DECISION,
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  type AgentGatewayRequestContext,
  type AgentTaskCategory,
  type AgentTaskDecision,
  type AgentWriteProposalResult,
} from "@common/types/agentGateway";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import { TodoCategory, type GetTodosResult, type TODO } from "@common/types/nocode";
import { RequestStorage } from "@main/middleware/request.middleware";
import { FormFlowService } from "@main/modules/formData/form-flow.service";
import { ProjectService } from "@main/modules/project/project.services";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentGrantService } from "./agent-grant.service";
import { AgentSessionService } from "./agent-session.service";
import {
  AgentWriteProposalService,
} from "./agent-write-proposal.service";
import type { AgentWriteProposal } from "./entities";

const MAX_TASK_PAGE_SIZE = 100;
const DECISION_VALUES = new Set<string>(Object.values(AGENT_TASK_DECISION));
const LIST_INPUT_KEYS = new Set([
  "appId",
  "category",
  "searchValue",
  "todoPendingFilter",
  "page",
  "pageSize",
  "orderBy",
]);
const GET_INPUT_KEYS = new Set(["appId", "todoId"]);
const PROPOSE_INPUT_KEYS = new Set([
  "appId",
  "todoId",
  "decision",
  "idempotencyKey",
  "comment",
  "transferOwner",
  "targetNodeId",
]);

const DECISION_LABELS: Record<AgentTaskDecision, string> = {
  approve: "通过",
  reject: "驳回",
  transfer: "转交",
  urge: "催办",
  cancel: "撤销",
  rollback: "退回",
  continue: "续跑",
  stash: "暂存",
};

const DECISION_VALUES_LIST = "approve、reject、transfer、cancel、rollback、continue 或 stash";

export type AgentTaskListInput = {
  appId?: unknown;
  category?: unknown;
  searchValue?: unknown;
  todoPendingFilter?: unknown;
  page?: unknown;
  pageSize?: unknown;
  orderBy?: unknown;
};

export type AgentTaskGetInput = {
  appId?: unknown;
  todoId?: unknown;
};

export type AgentTaskProposalInput = {
  appId?: unknown;
  todoId?: unknown;
  decision?: unknown;
  idempotencyKey?: unknown;
  comment?: unknown;
  transferOwner?: unknown;
  targetNodeId?: unknown;
};

export type AgentTaskTodoView = {
  todoId: string;
  appId: string;
  tableId: string;
  recordUuid: string;
  flowId: string;
  flowName: string;
  formName: string;
  nodeType: string;
  status: string;
  startTime: number;
  endTime: number | null;
  paddingOperators: string[];
  urgedAt: number | null;
  deadlineAt: number | null;
  requireComments: boolean;
  operationTriggerActionName: string | null;
  data: Record<string, unknown> | null;
  reportData: Record<string, unknown> | null;
  canViewCurrentData: boolean;
  actions?: {
    approve: boolean;
    reject: boolean;
    transfer: boolean;
    urge: boolean;
    cancel: boolean;
    rollback: boolean;
    continue: boolean;
    stash: boolean;
  };
  rollbackTargets?: Array<{
    flowId: string;
    name: string;
    type: string;
  }>;
};

export type AgentTaskListResult = {
  todos: AgentTaskTodoView[];
  count: number;
  page: number;
  pageSize: number;
};

type TaskIdentity = {
  recordId: string;
  flowId: string;
  tableId: string;
  uuid: string;
  todoId: string;
  nodeType: string;
};

type AgentTaskDecisionMeta = TaskIdentity & {
  decision: AgentTaskDecision;
  flowName: string;
  formName: string;
  requireComments: boolean;
  comment: string | null;
  transferOwner: string | null;
  targetNodeId: string | null;
  targetNodeName: string | null;
};

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizePositiveInt = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
};

const toPlainRecord = (value: unknown): Record<string, unknown> | null => (
  value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

@Injectable()
export class AgentTaskService {
  constructor(
    private readonly sessionService: AgentSessionService,
    private readonly grantService: AgentGrantService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly proposalService: AgentWriteProposalService,
    private readonly projectService: ProjectService,
    private readonly formFlowService: FormFlowService,
  ) {}

  async listTasks(
    context: AgentGatewayRequestContext,
    account: Account,
    input: AgentTaskListInput,
  ): Promise<AgentTaskListResult> {
    this.assertInputKeys(input, LIST_INPUT_KEYS);
    const { appId } = await this.assertTaskContext(context, account, "list_tasks", input.appId);
    const page = normalizePositiveInt(input.page) || 1;
    const pageSize = Math.min(normalizePositiveInt(input.pageSize) || 20, MAX_TASK_PAGE_SIZE);
    const category = normalizeText(input.category);
    if (category && !Object.values(AGENT_TASK_CATEGORY).includes(category as AgentTaskCategory)) {
      throw new AgentGatewayError(
        "WRITE_PAYLOAD_INVALID",
        "待办分类只支持 my_todo、my_initiated、my_processed 或 cc_me。",
      );
    }
    const pendingFilter = normalizeText(input.todoPendingFilter);
    if (pendingFilter && !["all", "overtime"].includes(pendingFilter)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "待办筛选只支持 all 或 overtime。");
    }
    const orderBy = normalizeText(input.orderBy);
    if (orderBy && orderBy !== "ASC" && orderBy !== "DESC") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "排序只支持 ASC 或 DESC。");
    }
    const result = await this.runWithAccount(account, () => this.formFlowService.listGatewayTodos({
      nocodeId: appId,
      ...(category ? { category: category as TodoCategory } : {}),
      ...(normalizeText(input.searchValue) ? { searchValue: normalizeText(input.searchValue) } : {}),
      ...(pendingFilter ? { todoPendingFilter: pendingFilter as "all" | "overtime" } : {}),
      page,
      pageSize,
      ...(orderBy === "ASC" || orderBy === "DESC" ? { orderBy } : {}),
    }, String(account.id || "")));
    return {
      todos: (result as GetTodosResult).todos.map(todo => this.projectTodo(todo)),
      count: result.count,
      page: result.page,
      pageSize: result.pageSize,
    };
  }

  async listFlowEntrypoints(
    context: AgentGatewayRequestContext,
    account: Account,
    input: { appId?: unknown },
  ): Promise<unknown> {
    this.assertInputKeys(input, new Set(["appId"]));
    const { appId, grant } = await this.assertTaskContext(
      context,
      account,
      "list_flow_entrypoints",
      input.appId,
    );
    const apps = await this.runWithAccount(
      account,
      () => this.formFlowService.listGatewayFlowEntrypoints(
        appId ? { nocodeId: appId } : {},
      ),
    );
    const allowedAppIds = grant?.appScope?.mode === "selected"
      ? new Set(grant.appScope.appIds)
      : null;
    return {
      apps: (apps as Array<{ appId: string }>).filter(item => (
        !allowedAppIds || allowedAppIds.has(item.appId)
      )),
    };
  }

  async getTask(
    context: AgentGatewayRequestContext,
    account: Account,
    input: AgentTaskGetInput,
  ): Promise<AgentTaskTodoView> {
    this.assertInputKeys(input, GET_INPUT_KEYS);
    const { appId } = await this.assertTaskContext(context, account, "get_task", input.appId);
    const resolvedTodoId = normalizeText(input.todoId);
    if (!resolvedTodoId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供待办 ID。");
    }
    const inspected = await this.runWithAccount(account, () => this.formFlowService.inspectGatewayTodo({
      nocodeId: appId,
      todoId: resolvedTodoId,
    }, String(account.id || "")));
    if (!inspected) {
      throw new AgentGatewayError("TASK_NOT_FOUND", "待办不存在或当前账号不可见。", {
        details: { todoId: resolvedTodoId },
      });
    }
    if (!inspected.isOwner && !inspected.isInitiator && !inspected.isAdmin) {
      throw new AgentGatewayError("TASK_NOT_FOUND", "待办不存在或当前账号不可见。", {
        details: { todoId: resolvedTodoId },
      });
    }
    return {
      ...this.projectTodo(inspected.todo),
      actions: { ...inspected.actions },
      rollbackTargets: inspected.rollbackTargets,
    };
  }

  async propose(
    context: AgentGatewayRequestContext,
    account: Account,
    input: AgentTaskProposalInput,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    this.assertInputKeys(input, PROPOSE_INPUT_KEYS);
    if (!this.employeeAccess.isTaskActionsEnabled(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前部署未开启 Agent 审批代办能力。");
    }
    const { appId } = await this.assertTaskContext(
      context,
      account,
      "propose_task_decision",
      input.appId,
    );
    const resolvedTodoId = normalizeText(input.todoId);
    if (!resolvedTodoId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供待办 ID。");
    }
    const decision = normalizeText(input.decision) as AgentTaskDecision;
    if (!DECISION_VALUES.has(decision)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `审批决定只能是 ${DECISION_VALUES_LIST}。`);
    }
    const comment = normalizeText(input.comment);
    const transferOwner = normalizeText(input.transferOwner);
    const targetNodeId = normalizeText(input.targetNodeId);
    if (decision === AGENT_TASK_DECISION.TRANSFER && !transferOwner) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "转交决定必须指定转交对象。");
    }
    if (decision !== AGENT_TASK_DECISION.TRANSFER && transferOwner) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有转交决定可以指定转交对象。");
    }
    const commentDecisions: AgentTaskDecision[] = [
      AGENT_TASK_DECISION.APPROVE,
      AGENT_TASK_DECISION.REJECT,
      AGENT_TASK_DECISION.ROLLBACK,
      AGENT_TASK_DECISION.STASH,
    ];
    if (!commentDecisions.includes(decision) && comment) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有通过、驳回、退回与暂存决定支持填写意见。");
    }
    if (decision === AGENT_TASK_DECISION.ROLLBACK && !targetNodeId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "退回决定必须指定目标节点。");
    }
    if (decision !== AGENT_TASK_DECISION.ROLLBACK && targetNodeId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "只有退回决定可以指定目标节点。");
    }
    const inspected = await this.runWithAccount(account, () => this.formFlowService.inspectGatewayTodo({
      nocodeId: appId,
      todoId: resolvedTodoId,
    }, String(account.id || "")));
    if (!inspected) {
      throw new AgentGatewayError("TASK_NOT_FOUND", "待办不存在或当前账号不可见。", {
        details: { todoId: resolvedTodoId },
      });
    }
    if (!inspected.isOwner && !inspected.isInitiator && !inspected.isAdmin) {
      throw new AgentGatewayError("TASK_NOT_FOUND", "待办不存在或当前账号不可见。", {
        details: { todoId: resolvedTodoId },
      });
    }
    if (decision === AGENT_TASK_DECISION.URGE) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前版本不支持催办待办。");
    }
    this.assertDecisionAllowed(inspected, decision);
    const rollbackTarget = decision === AGENT_TASK_DECISION.ROLLBACK
      ? inspected.rollbackTargets.find(item => item.flowId === targetNodeId)
      : null;
    if (decision === AGENT_TASK_DECISION.ROLLBACK && !rollbackTarget) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "目标节点不在当前可退回范围内。", {
        details: { targetNodeId, rollbackTargets: inspected.rollbackTargets },
      });
    }
    if (decision === AGENT_TASK_DECISION.REJECT && inspected.todo.requireComments && !comment) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "当前节点要求填写驳回意见。");
    }
    if (decision === AGENT_TASK_DECISION.TRANSFER) {
      await this.assertTransferOwner(account, inspected, transferOwner);
    }
    const identity: TaskIdentity = {
      recordId: inspected.pinned.recordId,
      flowId: inspected.pinned.flowId,
      tableId: inspected.pinned.tableId,
      uuid: inspected.pinned.uuid,
      todoId: inspected.pinned.todoId,
      nodeType: inspected.pinned.nodeType,
    };
    const meta: AgentTaskDecisionMeta = {
      ...identity,
      decision,
      flowName: inspected.todo.flowName || "",
      formName: inspected.todo.formName || "",
      requireComments: Boolean(inspected.todo.requireComments),
      comment: comment || null,
      transferOwner: transferOwner || null,
      targetNodeId: rollbackTarget?.flowId || null,
      targetNodeName: rollbackTarget?.name || null,
    };
    const decisionLabel = decision === AGENT_TASK_DECISION.ROLLBACK && rollbackTarget?.name
      ? `${DECISION_LABELS[decision]}到「${rollbackTarget.name}」`
      : DECISION_LABELS[decision];
    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: normalizeText(context.sessionId),
      grantId: normalizeText(context.grantId),
      kind: AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION,
      action: AGENT_WRITE_ACTION.TASK_DECIDE,
      riskLevel: "L2",
      appId,
      tableId: identity.tableId,
      taskId: identity.todoId,
      taskDecision: decision,
      taskComment: comment || null,
      taskTransferOwner: transferOwner || null,
      taskTargetNodeId: meta.targetNodeId,
      diffSummary: `${meta.formName || appId} / ${meta.flowName || identity.nodeType}：${decisionLabel}`,
      operationMeta: meta as unknown as Record<string, unknown>,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode || AGENT_APPROVAL_MODE.ASK,
    });
    return created;
  }

  
  async assertConfirmable(proposal: AgentWriteProposal, account: Account): Promise<void> {
    if (!this.employeeAccess.isTaskActionsEnabled(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前部署未开启 Agent 审批代办能力。");
    }
    if (proposal.kind !== AGENT_WRITE_PROPOSAL_KIND.TASK_DECISION) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请类型与执行器不匹配。");
    }
    const meta = proposal.operationMeta as unknown as Partial<AgentTaskDecisionMeta> | null;
    if (!meta?.decision || !meta.todoId || !meta.flowId || !meta.recordId) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    const inspected = await this.runWithAccount(account, () => this.formFlowService.inspectGatewayTodo({
      nocodeId: proposal.appId,
      todoId: String(meta.todoId),
    }, String(account.id || "")));
    if (!inspected || !inspected.inProgress) {
      throw new AgentGatewayError("RUN_STATE_INVALID", "待办已处理或状态已变化，请重新发起。");
    }
    const identity = inspected.pinned;
    if (identity.recordId !== meta.recordId
      || identity.flowId !== meta.flowId
      || identity.tableId !== meta.tableId
      || identity.uuid !== meta.uuid
      || identity.todoId !== meta.todoId) {
      throw new AgentGatewayError("RUN_STATE_INVALID", "待办节点已变化，请重新发起。");
    }
    if (meta.decision === AGENT_TASK_DECISION.URGE) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前版本不支持催办待办。");
    }
    this.assertDecisionAllowed(inspected, meta.decision);
    if (meta.decision === AGENT_TASK_DECISION.ROLLBACK) {
      const targetNodeId = normalizeText(meta.targetNodeId);
      if (!targetNodeId || !inspected.rollbackTargets.some(item => item.flowId === targetNodeId)) {
        throw new AgentGatewayError("RUN_STATE_INVALID", "退回目标节点已不可用，请重新发起。");
      }
    }
    if (meta.decision === AGENT_TASK_DECISION.REJECT
      && inspected.todo.requireComments
      && !normalizeText(meta.comment)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "当前节点要求填写驳回意见。");
    }
    if (meta.decision === AGENT_TASK_DECISION.TRANSFER) {
      await this.assertTransferOwner(account, inspected, normalizeText(meta.transferOwner));
    }
  }

  async execute(proposal: AgentWriteProposal, account: Account): Promise<AgentWriteProposalResult> {
    await this.assertConfirmable(proposal, account);
    const meta = proposal.operationMeta as unknown as AgentTaskDecisionMeta;
    const options = {
      nocodeId: proposal.appId,
      tableId: meta.tableId as `t_${string}`,
      uuid: meta.uuid,
      todoId: meta.todoId,
      flowId: meta.flowId,
      id: meta.recordId,
    };
    const userId = String(account.id || "");
    const before = await this.runWithAccount(account, () => this.formFlowService.inspectGatewayTodo({
      nocodeId: proposal.appId,
      todoId: meta.todoId,
    }, userId));
    await this.runWithAccount(account, async () => {
      switch (meta.decision) {
      case AGENT_TASK_DECISION.APPROVE: {
        const comment = normalizeText(meta.comment);
        if (comment) {
          await this.formFlowService.submitTodo({
            ...options,
            row: (before?.todo.data || {}) as Record<string, unknown>,
            comment,
          }, userId);
          return;
        }
        await this.formFlowService.finishTodo(options, userId, isSystemAdminAccount(account));
        return;
      }
      case AGENT_TASK_DECISION.REJECT:
        await this.formFlowService.rejectTodo({
          ...options,
          ...(normalizeText(meta.comment) ? { comment: normalizeText(meta.comment) } : {}),
        }, userId);
        return;
      case AGENT_TASK_DECISION.TRANSFER:
        await this.formFlowService.transferTodo({
          ...options,
          transferOwner: normalizeText(meta.transferOwner),
        }, userId);
        return;
      case AGENT_TASK_DECISION.URGE: {
        throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前版本不支持催办待办。");
      }
      case AGENT_TASK_DECISION.CANCEL:
        await this.formFlowService.cancelTodo(options, userId);
        return;
      case AGENT_TASK_DECISION.ROLLBACK:
        await this.formFlowService.backTodo({
          ...options,
          row: (before?.todo.data || {}) as Record<string, unknown>,
          ...(normalizeText(meta.comment) ? { comment: normalizeText(meta.comment) } : {}),
          backId: normalizeText(meta.targetNodeId),
        }, userId);
        return;
      case AGENT_TASK_DECISION.CONTINUE:
        await this.formFlowService.continueTodo(options, userId);
        return;
      case AGENT_TASK_DECISION.STASH:
        await this.formFlowService.stashTodo({
          ...options,
          row: (before?.todo.data || {}) as Record<string, unknown>,
          ...(normalizeText(meta.comment) ? { comment: normalizeText(meta.comment) } : {}),
        }, userId);
        return;
      default:
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "不支持的审批决定。");
      }
    });
    const verified = await this.verifyDecision(account, proposal.appId, meta);
    if (!verified) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "审批决定已提交，但回读状态不一致。");
    }
    return {
      recordCreated: false,
      recordUpdated: false,
      flowTriggeredByProposal: false,
      verified: true,
      partial: false,
      fieldCount: 0,
      taskDecisionApplied: true,
      appId: proposal.appId,
    };
  }

  private async verifyDecision(
    account: Account,
    appId: string,
    meta: AgentTaskDecisionMeta,
  ): Promise<boolean> {
    const inspected = await this.runWithAccount(account, () => this.formFlowService.inspectGatewayTodo({
      nocodeId: appId,
      todoId: meta.todoId,
    }, String(account.id || "")).catch(() => null));
    if (meta.decision === AGENT_TASK_DECISION.STASH) {
      return Boolean(inspected?.inProgress && inspected.todo.isStashed);
    }
    if (!inspected) return true;
    if (meta.decision === AGENT_TASK_DECISION.ROLLBACK
      || meta.decision === AGENT_TASK_DECISION.CONTINUE) {
      return !inspected.inProgress
        || inspected.pinned.flowId !== meta.flowId
        || inspected.pinned.todoId !== meta.todoId;
    }
    if (meta.decision === AGENT_TASK_DECISION.TRANSFER) {
      return !inspected.isOwner;
    }
    return !inspected.inProgress;
  }

  private assertDecisionAllowed(
    inspected: NonNullable<Awaited<ReturnType<FormFlowService["inspectGatewayTodo"]>>>,
    decision: AgentTaskDecision,
  ) {
    const allowed = inspected.actions[decision];
    if (!allowed) {
      throw new AgentGatewayError("TASK_DECISION_DENIED", "当前待办不允许该审批决定。", {
        details: {
          decision,
          inProgress: inspected.inProgress,
          isOwner: inspected.isOwner,
          isInitiator: inspected.isInitiator,
          isAdmin: inspected.isAdmin,
        },
      });
    }
  }

  private async assertTransferOwner(
    account: Account,
    inspected: NonNullable<Awaited<ReturnType<FormFlowService["inspectGatewayTodo"]>>>,
    transferOwner: string,
  ) {
    if (!transferOwner) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "转交决定必须指定转交对象。");
    }
    if (transferOwner === String(account.id || "")) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "不能转交给自己。");
    }
    let candidates: string[] = [];
    try {
      candidates = await this.runWithAccount(account, () => this.formFlowService.getTransferTodoUsers({
        nocodeId: inspected.todo.nocodeId,
        tableId: inspected.pinned.tableId as `t_${string}`,
        uuid: inspected.pinned.uuid,
        todoId: inspected.pinned.todoId,
        flowId: inspected.pinned.flowId,
        id: inspected.pinned.recordId,
      }, String(account.id || "")));
    } catch {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "转交对象不可用，请重新选择。");
    }
    if (!candidates.includes(transferOwner)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "转交对象不在当前可转交范围内。", {
        details: { transferOwner },
      });
    }
  }

  private projectTodo(todo: TODO): AgentTaskTodoView {
    return {
      todoId: String(todo.todoId || ""),
      appId: String(todo.nocodeId || ""),
      tableId: String(todo.tableId || ""),
      recordUuid: String(todo.uuid || ""),
      flowId: String(todo.flowId || ""),
      flowName: String(todo.flowName || ""),
      formName: String(todo.formName || ""),
      nodeType: String(todo.type || ""),
      status: String(todo.status || ""),
      startTime: Number(todo.startTime || 0),
      endTime: todo.endTime ?? null,
      paddingOperators: Array.isArray(todo.paddingOperators)
        ? todo.paddingOperators.map(item => String(item || "")).filter(Boolean)
        : [],
      urgedAt: null,
      deadlineAt: todo.processingTime?.deadlineAt ?? null,
      requireComments: Boolean(todo.requireComments),
      operationTriggerActionName: todo.operationTriggerActionName || null,
      data: toPlainRecord(todo.data),
      reportData: toPlainRecord(todo.reportData),
      canViewCurrentData: todo.canViewCurrentData !== false,
    };
  }

  private assertInputKeys(input: Record<string, unknown>, allowed: Set<string>) {
    for (const key of Object.keys(input)) {
      if (allowed.has(key)) continue;
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "请求包含不支持的参数。", {
        details: { key },
      });
    }
  }

  private async assertTaskContext(
    context: AgentGatewayRequestContext,
    account: Account,
    tool: "list_tasks" | "get_task" | "list_flow_entrypoints" | "propose_task_decision",
    appIdInput: unknown,
  ): Promise<{ appId: string; grantId: string; grant: Awaited<ReturnType<AgentGrantService["getValidGrant"]>> }> {
    const principalAccountId = String(account.id || "").trim();
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前读取缺少明确的账号上下文，已拒绝执行。");
    }
    if (normalizeText(context.runAsAccountId) !== principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "执行主体必须与授权主体一致。");
    }
    if (context.runAsAccountType !== "human" || context.executionMode !== "interactive") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少交互式人工执行上下文，已拒绝执行。");
    }
    const appId = normalizeText(appIdInput);
    if (!appId && tool !== "list_flow_entrypoints") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    const now = Date.now();
    const session = await this.sessionService.getValidSession(normalizeText(context.sessionId), now);
    if (session.principalAccountId !== context.principalAccountId
      || session.agentClientId !== context.clientId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    const grant = await this.grantService.getValidGrant(
      normalizeText(context.grantId),
      context.principalAccountId,
      context.clientId,
      now,
    );
    if (grant.sessionId && grant.sessionId !== session.id) {
      throw new AgentGatewayError("GRANT_REVOKED", "授权与会话不匹配，请重新授权。");
    }
    if (!grant.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)
      || !context.scopes.includes(AGENT_GATEWAY_SCOPE.DATA_READ)) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前授权不包含待办读取所需的数据读权限。");
    }
    this.grantService.assertToolAllowed(grant, tool);
    if (!appId && tool === "list_flow_entrypoints") {
      return { appId, grantId: grant.id, grant };
    }
    if (grant.appScope.mode === "selected" && !grant.appScope.appIds.includes(appId)) {
      throw new AgentGatewayError("GRANT_APP_DENIED", "应用不在当前授权范围内。", {
        details: { appId },
      });
    }
    const readable = await this.projectService.canReadNocodeByAccount(appId, account).catch(() => false);
    if (!readable) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    if (tool === "propose_task_decision" && !this.employeeAccess.isTaskActionsEnabled(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前部署未开启 Agent 审批代办能力。");
    }
    return { appId, grantId: grant.id, grant };
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
