import { Injectable } from "@nestjs/common";
import { EntityManager, FilterQuery } from "@mikro-orm/core";
import { bindQuota, completeAttempt } from "./agent-quota-receipts";
import AsyncLock from "async-lock";
import { createHash } from "crypto";
import {
  AGENT_RUN_ACTIVE_STATUSES,
  canTransitionAgentRunStatus,
  decideAgentRunIdempotency,
  getInitialAgentRunSteps,
  getInitialAgentUpdateRunSteps,
  getResumeAgentRunStep,
  isAgentRunTerminalStatus,
  computeAgentGatewayRequestHash,
} from "@common/utils/agentGateway";
import {
  AGENT_RUN_KIND,
  AGENT_RUN_STATUS,
  AGENT_RUN_STEP,
  type AgentGatewayRequestContext,
  type AgentRunError,
  type AgentRunEvent,
  type AgentRunKind,
  type AgentRunStatus,
  type AgentRunStepId,
} from "@common/types/agentGateway";
import { AGENT_GATEWAY_IDEMPOTENCY_KEY_MAX_LENGTH } from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentQuotaReceipt, AgentRun } from "./entities";

export type CreateAgentRunResult = {
  run: AgentRun;
  reused: boolean;
  retried: boolean;
};

export type AgentRunListFilters = {
  principalAccountId?: string;
  agentClientId?: string;
  agentClientIds?: string[];
  appId?: string;
  kind?: AgentRunKind;
  sessionId?: string;
  statuses?: AgentRunStatus[];
};

const isUniqueConstraintError = (error: unknown): boolean => {
  const candidate = error as { code?: string; name?: string; message?: string };
  return candidate?.code === "SQLITE_CONSTRAINT_UNIQUE"
    || candidate?.name === "UniqueConstraintViolationException"
    || /unique constraint/i.test(candidate?.message || "");
};

@Injectable()
export class AgentRunService {
  private readonly lock = new AsyncLock({ timeout: 60_000 });

  constructor(private readonly entityManager: EntityManager) {}

  private getRepository(entityManager: EntityManager = this.entityManager) {
    return entityManager.getRepository(AgentRun);
  }

  async createOrGetRun(input: {
    token: AgentGatewayRequestContext;
    idempotencyKey: string;
    plan: unknown;
    planHash: string;
    requestHash?: string;
    failOnWarning?: boolean;
    originalPlan?: Record<string, unknown>;
    retryOfRunId?: string;
    appId?: string;
    operation?: "create" | "update";
    updateCheckpoints?: Record<string, unknown>;
    normalizedPlan?: Record<string, unknown> | null;
    now?: number;
  }): Promise<CreateAgentRunResult> {
    const idempotencyKey = String(input.idempotencyKey || "").trim();
    if (!idempotencyKey) {
      throw new AgentGatewayError("RUN_IDEMPOTENCY_KEY_INVALID", "idempotencyKey 不能为空。");
    }
    if (idempotencyKey.length > AGENT_GATEWAY_IDEMPOTENCY_KEY_MAX_LENGTH) {
      throw new AgentGatewayError(
        "RUN_IDEMPOTENCY_KEY_INVALID",
        `idempotencyKey 不能超过 ${AGENT_GATEWAY_IDEMPOTENCY_KEY_MAX_LENGTH} 个字符。`,
      );
    }

    const now = input.now ?? Date.now();
    const requestHash = input.requestHash || computeAgentGatewayRequestHash({
      plan: input.plan,
      failOnWarning: input.failOnWarning,
    });
    const lockKey = [
      "agent-run-idempotency",
      input.token.principalAccountId,
      input.token.clientId,
      idempotencyKey,
    ].join(":");

    return this.lock.acquire(lockKey, async () => {
      const existing = await this.getRepository().findOne({
        principalAccountId: input.token.principalAccountId,
        agentClientId: input.token.clientId,
        idempotencyKey,
      });

      const decision = decideAgentRunIdempotency({
        existing: existing
          ? { id: existing.id, requestHash: existing.requestHash, status: existing.status }
          : null,
        requestHash,
        retryOfRunId: input.retryOfRunId,
      });

      if (decision.action === "conflict") {
        throw new AgentGatewayError(
          decision.code || "RUN_IDEMPOTENCY_CONFLICT",
          decision.message || "幂等键冲突。",
          { details: { runId: existing?.id, idempotencyKey } },
        );
      }
      if (decision.action === "reuse" && existing) {
        await bindQuota(this.entityManager, { run: existing }, true);
        return { run: existing, reused: true, retried: false };
      }
      if (decision.action === "retry" && existing) {
        const pending = await this.entityManager.findOne(AgentQuotaReceipt, {
          runId: existing.id, attempt: existing.attempt, outcome: "",
        });
        if (pending) throw new AgentGatewayError("RUN_STATE_INVALID", "上一尝试的业务效果待核对，暂不能重试。");
        this.resetRunForRetry(existing, now);
        if (input.updateCheckpoints) Object.assign(existing.objectCheckpoints, input.updateCheckpoints);
        await bindQuota(this.entityManager, { run: existing }, false);
        await this.getRepository().flush();
        return { run: existing, reused: false, retried: true };
      }

      const run = new AgentRun();
      run.tokenId = input.token.tokenId;
      run.principalAccountId = input.token.principalAccountId;
      run.agentClientId = input.token.clientId;
      run.kind = AGENT_RUN_KIND.APP_BUILD;
      run.sessionId = input.token.sessionId || null;
      run.grantId = input.token.grantId || null;
      run.traceId = input.token.traceId || null;
      run.executionMode = input.token.executionMode || "interactive";
      run.runAsAccountType = input.token.runAsAccountType || "human";
      run.idempotencyKey = idempotencyKey;
      run.requestHash = requestHash;
      run.planHash = input.planHash;
      run.originalPlan = input.originalPlan || (input.plan as Record<string, unknown>) || null;
      run.appId = input.appId;
      run.status = AGENT_RUN_STATUS.QUEUED;
      run.attempt = 1;
      run.attempts = [{ attempt: 1, startedAt: now, status: AGENT_RUN_STATUS.QUEUED }];
      run.steps = input.operation === "update"
        ? getInitialAgentUpdateRunSteps(1)
        : getInitialAgentRunSteps(1);
      run.currentStep = AGENT_RUN_STATUS.VALIDATING;
      run.normalizedPlan = input.normalizedPlan || null;
      run.objectCheckpoints = input.operation === "update"
        ? { operation: "update", ...input.updateCheckpoints }
        : { failOnWarning: input.failOnWarning !== false };
      run.createdAt = now;
      run.updatedAt = now;

      try {
        await bindQuota(this.entityManager, { run }, false);
        await this.getRepository().persistAndFlush(run);
        return { run, reused: false, retried: false };
      } catch (error) {
        if (!isUniqueConstraintError(error)) {
          throw error;
        }
        const raced = await this.entityManager.fork().getRepository(AgentRun).findOne({
          principalAccountId: input.token.principalAccountId,
          agentClientId: input.token.clientId,
          idempotencyKey,
        });
        if (!raced) {
          throw error;
        }
        const racedDecision = decideAgentRunIdempotency({
          existing: { id: raced.id, requestHash: raced.requestHash, status: raced.status },
          requestHash,
          retryOfRunId: input.retryOfRunId,
        });
        if (racedDecision.action === "conflict") {
          throw new AgentGatewayError(
            racedDecision.code || "RUN_IDEMPOTENCY_CONFLICT",
            racedDecision.message || "幂等键冲突。",
            { details: { runId: raced.id, idempotencyKey } },
          );
        }
        await bindQuota(this.entityManager.fork(), { run: raced }, true);
        return { run: raced, reused: true, retried: false };
      }
    });
  }

  private resetRunForRetry(run: AgentRun, now: number): void {
    const nextAttempt = (run.attempt || 1) + 1;
    const existingSteps = Array.isArray(run.steps) && run.steps.length
      ? run.steps
      : getInitialAgentRunSteps(nextAttempt);
    run.steps = existingSteps.map(step => (
      step.status === "completed" || step.status === "skipped"
        ? step
        : { step: step.step, status: "pending" as const, attempt: nextAttempt }
    ));
    if (run.objectCheckpoints?.operation === "update") {
      
      run.steps = run.steps.map(step => (
        step.step === AGENT_RUN_STEP.APPLYING_FORMS
        || step.step === AGENT_RUN_STEP.APPLYING_PAGES
        || step.step === AGENT_RUN_STEP.APPLYING_FLOWS
        || step.step === AGENT_RUN_STEP.VERIFYING
          ? { step: step.step, status: "pending" as const, attempt: nextAttempt }
          : step
      ));
    }
    run.attempt = nextAttempt;
    run.status = AGENT_RUN_STATUS.QUEUED;
    run.currentStep = getResumeAgentRunStep(run.steps) || AGENT_RUN_STATUS.VALIDATING;
    run.error = null;
    run.completedAt = null;
    run.updatedAt = now;
    run.attempts = [
      ...(Array.isArray(run.attempts) ? run.attempts : []),
      { attempt: nextAttempt, startedAt: now, status: AGENT_RUN_STATUS.QUEUED },
    ];
  }

  async getRun(runId: string): Promise<AgentRun | null> {
    return this.getRepository().findOne({ id: runId });
  }

  async findSummariesByIds(
    runIds: string[],
  ): Promise<Array<{ id: string; kind: AgentRunKind; createdAt: number }>> {
    const ids = Array.from(new Set(runIds.filter(Boolean)));
    if (!ids.length) return [];
    const rows = await this.getRepository().find({ id: { $in: ids } }, {
      fields: ["id", "kind", "createdAt"],
    });
    return rows.map(row => ({ id: row.id, kind: row.kind, createdAt: row.createdAt }));
  }

  async createReadRun(input: {
    token: AgentGatewayRequestContext;
    tool: string;
    requestSummary: Record<string, unknown>;
    appId?: string;
    now?: number;
  }): Promise<AgentRun> {
    const now = input.now ?? Date.now();
    const traceId = String(input.token.traceId || "").trim();
    const run = new AgentRun();
    run.tokenId = input.token.tokenId;
    run.principalAccountId = input.token.principalAccountId;
    run.agentClientId = input.token.clientId;
    run.kind = AGENT_RUN_KIND.APP_READ;
    run.sessionId = input.token.sessionId || null;
    run.grantId = input.token.grantId || null;
    run.traceId = traceId || run.id;
    run.executionMode = input.token.executionMode || "interactive";
    run.runAsAccountType = input.token.runAsAccountType || "human";
    run.idempotencyKey = traceId || run.id;
    run.requestHash = createHash("md5")
      .update(JSON.stringify(input.requestSummary))
      .digest("hex");
    run.planHash = "";
    run.appId = input.appId;
    run.status = AGENT_RUN_STATUS.RUNNING;
    run.currentStep = null;
    run.steps = [];
    run.requestSummary = input.requestSummary;
    run.events = [{
      seq: 1,
      type: "run.started",
      at: now,
      data: {
        runId: run.id,
        tool: input.tool,
        traceId: run.traceId,
        startedAt: now,
      },
    }];
    run.createdAt = now;
    run.updatedAt = now;
    await this.getRepository().persistAndFlush(run);
    return run;
  }

  async createVerifyRun(input: {
    token: AgentGatewayRequestContext;
    requestSummary: Record<string, unknown>;
    appId: string;
    now?: number;
  }): Promise<AgentRun> {
    const now = input.now ?? Date.now();
    const traceId = String(input.token.traceId || "").trim();
    const run = new AgentRun();
    run.tokenId = input.token.tokenId;
    run.principalAccountId = input.token.principalAccountId;
    run.agentClientId = input.token.clientId;
    run.kind = AGENT_RUN_KIND.APP_VERIFY;
    run.sessionId = input.token.sessionId || null;
    run.grantId = input.token.grantId || null;
    run.traceId = traceId || run.id;
    run.executionMode = input.token.executionMode || "interactive";
    run.runAsAccountType = input.token.runAsAccountType || "human";
    run.idempotencyKey = `verify:${traceId || run.id}`;
    run.requestHash = createHash("md5")
      .update(JSON.stringify(input.requestSummary))
      .digest("hex");
    run.planHash = "";
    run.appId = input.appId;
    run.status = AGENT_RUN_STATUS.RUNNING;
    run.currentStep = null;
    run.steps = [];
    run.requestSummary = input.requestSummary;
    run.events = [{
      seq: 1,
      type: "run.started",
      at: now,
      data: {
        runId: run.id,
        tool: "validate_app_runtime",
        traceId: run.traceId,
        startedAt: now,
      },
    }];
    run.createdAt = now;
    run.updatedAt = now;
    await this.getRepository().persistAndFlush(run);
    return run;
  }

  async completeReadRun(run: AgentRun, input: {
    status: "completed" | "failed";
    resultSummary?: Record<string, unknown>;
    events?: AgentRunEvent[];
    error?: AgentRunError | null;
    now?: number;
  }): Promise<AgentRun> {
    return this.completeRun(run, input);
  }

  async completeWriteRun(run: AgentRun, input: {
    status: "completed" | "failed";
    resultSummary?: Record<string, unknown>;
    events?: AgentRunEvent[];
    error?: AgentRunError | null;
    now?: number;
  }): Promise<AgentRun> {
    return this.completeRun(run, input);
  }

  private async completeRun(run: AgentRun, input: {
    status: "completed" | "failed";
    resultSummary?: Record<string, unknown>;
    events?: AgentRunEvent[];
    error?: AgentRunError | null;
    now?: number;
  }): Promise<AgentRun> {
    const now = input.now ?? Date.now();
    run.status = input.status;
    run.resultSummary = input.resultSummary ?? null;
    run.events = [...(Array.isArray(run.events) ? run.events : []), ...(input.events || [])];
    run.error = input.error ?? null;
    run.completedAt = now;
    run.updatedAt = now;
    await this.getRepository().flush();
    return run;
  }

  async createWriteRun(input: {
    tokenId: string;
    principalAccountId: string;
    agentClientId: string;
    sessionId: string;
    grantId: string;
    traceId?: string | null;
    proposalId: string;
    appId: string;
    requestSummary: Record<string, unknown>;
    now?: number;
  }): Promise<AgentRun> {
    const now = input.now ?? Date.now();
    const run = new AgentRun();
    run.tokenId = input.tokenId;
    run.principalAccountId = input.principalAccountId;
    run.agentClientId = input.agentClientId;
    run.kind = AGENT_RUN_KIND.APP_WRITE;
    run.sessionId = input.sessionId;
    run.grantId = input.grantId;
    run.traceId = String(input.traceId || "").trim() || run.id;
    run.executionMode = "interactive";
    run.runAsAccountType = "human";
    run.idempotencyKey = `write:${input.proposalId}`;
    run.requestHash = createHash("md5")
      .update(JSON.stringify(input.requestSummary))
      .digest("hex");
    run.planHash = "";
    run.appId = input.appId;
    run.status = AGENT_RUN_STATUS.RUNNING;
    run.currentStep = null;
    run.steps = [];
    run.requestSummary = input.requestSummary;
    run.events = [{
      seq: 1,
      type: "run.started",
      at: now,
      data: {
        runId: run.id,
        tool: "write.confirm",
        traceId: run.traceId,
        startedAt: now,
      },
    }];
    run.createdAt = now;
    run.updatedAt = now;
    await this.getRepository().persistAndFlush(run);
    return run;
  }

  async findWriteRun(
    proposalId: string,
    principalAccountId: string,
    agentClientId: string,
  ): Promise<AgentRun | null> {
    return this.getRepository().findOne({
      principalAccountId,
      agentClientId,
      idempotencyKey: `write:${proposalId}`,
    });
  }

  async getRunForPrincipal(runId: string, principalAccountId: string): Promise<AgentRun> {
    const run = await this.getRepository().findOne({ id: runId, principalAccountId });
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    return run;
  }

  async findRunByAppId(principalAccountId: string, appId: string): Promise<AgentRun | null> {
    return this.getRepository().findOne({
      principalAccountId,
      appId,
    }, { orderBy: { createdAt: "desc" } });
  }

  async findLatestCompletedRunForApp(
    principalAccountId: string,
    appId: string,
  ): Promise<AgentRun | null> {
    return this.getRepository().findOne({
      principalAccountId,
      appId,
      status: AGENT_RUN_STATUS.COMPLETED,
    }, { orderBy: { createdAt: "desc" } });
  }

  async findRunByIdempotency(
    principalAccountId: string,
    agentClientId: string,
    idempotencyKey: string,
  ): Promise<AgentRun | null> {
    return this.getRepository().findOne({
      principalAccountId,
      agentClientId,
      idempotencyKey,
    });
  }

  
  async patchRun(
    runId: string,
    patch: {
      currentStep?: string | null;
      error?: AgentRunError | null;
      appId?: string;
      normalizedPlan?: Record<string, unknown> | null;
      objectCheckpoints?: Record<string, unknown>;
      expectedDesignSigns?: Record<string, unknown>;
      now?: number;
    } = {},
  ): Promise<AgentRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    const now = patch.now ?? Date.now();
    run.updatedAt = now;
    if (patch.currentStep !== undefined) run.currentStep = patch.currentStep;
    if (patch.error !== undefined) run.error = patch.error;
    if (patch.appId) run.appId = patch.appId;
    if (patch.normalizedPlan !== undefined) run.normalizedPlan = patch.normalizedPlan;
    if (patch.objectCheckpoints) run.objectCheckpoints = patch.objectCheckpoints;
    if (patch.expectedDesignSigns) run.expectedDesignSigns = patch.expectedDesignSigns;
    await this.getRepository().flush();
    return run;
  }

  private buildRunQuery(input: AgentRunListFilters): FilterQuery<AgentRun> {
    const query: FilterQuery<AgentRun> = {};
    if (input.principalAccountId) query.principalAccountId = input.principalAccountId;
    if (input.agentClientId) query.agentClientId = input.agentClientId;
    if (input.agentClientIds?.length) query.agentClientId = { $in: input.agentClientIds };
    if (input.appId) query.appId = input.appId;
    if (input.kind) query.kind = input.kind;
    if (input.sessionId) query.sessionId = input.sessionId;
    if (input.statuses?.length) query.status = { $in: input.statuses };
    return query;
  }

  async listRuns(input: AgentRunListFilters & { limit?: number; offset?: number } = {}): Promise<AgentRun[]> {
    return this.getRepository().find(this.buildRunQuery(input), {
      orderBy: { createdAt: "desc" },
      limit: Math.min(Math.max(input.limit ?? 50, 1), 200),
      offset: Math.max(input.offset ?? 0, 0),
    });
  }

  async countRuns(input: AgentRunListFilters = {}): Promise<number> {
    return this.getRepository().count(this.buildRunQuery(input));
  }

  async assertCanStartRun(input: {
    principalAccountId: string;
    agentClientId: string;
    maxConcurrentRuns?: number;
  }): Promise<void> {
    const running = await this.getRepository().find({
      agentClientId: input.agentClientId,
      status: { $in: AGENT_RUN_ACTIVE_STATUSES },
    });
    if (running.some(run => run.principalAccountId === input.principalAccountId)) {
      throw new AgentGatewayError("RUN_ACTIVE_CONFLICT", "该 Agent 已有正在执行的构建任务。");
    }
    const allRunning = await this.getRepository().count({
      status: { $in: AGENT_RUN_ACTIVE_STATUSES },
    });
    if (allRunning >= (input.maxConcurrentRuns ?? 2)) {
      throw new AgentGatewayError("RUN_ACTIVE_CONFLICT", "全局构建任务已达并发上限，请稍后重试。");
    }
  }

  async updateStatus(
    runId: string,
    status: AgentRunStatus,
    patch: {
      currentStep?: string | null;
      error?: AgentRunError | null;
      appId?: string;
      normalizedPlan?: Record<string, unknown> | null;
      objectCheckpoints?: Record<string, unknown>;
      expectedDesignSigns?: Record<string, unknown>;
      now?: number;
    } = {},
  ): Promise<AgentRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    if (!canTransitionAgentRunStatus(run.status, status)) {
      throw new AgentGatewayError(
        "RUN_STATE_INVALID",
        `运行状态不能从 ${run.status} 变为 ${status}。`,
        { details: { from: run.status, to: status } },
      );
    }
    const now = patch.now ?? Date.now();
    run.status = status;
    run.updatedAt = now;
    if (patch.currentStep !== undefined) run.currentStep = patch.currentStep;
    if (patch.error !== undefined) run.error = patch.error;
    if (patch.appId) run.appId = patch.appId;
    if (patch.normalizedPlan !== undefined) run.normalizedPlan = patch.normalizedPlan;
    if (patch.objectCheckpoints) run.objectCheckpoints = patch.objectCheckpoints;
    if (patch.expectedDesignSigns) run.expectedDesignSigns = patch.expectedDesignSigns;
    if (isAgentRunTerminalStatus(status)) {
      run.completedAt = now;
      this.finishCurrentAttempt(run, status, patch.error, now);
      await completeAttempt(this.entityManager, run);
    }
    await this.getRepository().flush();
    return run;
  }

  async startStep(runId: string, step: AgentRunStepId, now = Date.now()): Promise<AgentRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    if (run.status === AGENT_RUN_STATUS.CANCELLED) {
      throw new AgentGatewayError("RUN_CANCELLED", "运行已取消。");
    }
    const stepRecord = run.steps.find(item => item.step === step);
    if (!stepRecord) {
      throw new AgentGatewayError("RUN_STATE_INVALID", `运行不包含步骤 ${step}。`);
    }
    stepRecord.status = "running";
    stepRecord.attempt = run.attempt;
    stepRecord.startedAt = now;
    run.currentStep = step;
    run.status = step;
    run.updatedAt = now;
    await this.getRepository().flush();
    return run;
  }

  async completeStep(
    runId: string,
    step: AgentRunStepId,
    input: { outputSummary?: string; now?: number } = {},
  ): Promise<AgentRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    const now = input.now ?? Date.now();
    const stepRecord = run.steps.find(item => item.step === step);
    if (!stepRecord) {
      throw new AgentGatewayError("RUN_STATE_INVALID", `运行不包含步骤 ${step}。`);
    }
    stepRecord.status = "completed";
    stepRecord.finishedAt = now;
    if (input.outputSummary) {
      stepRecord.outputSummary = input.outputSummary;
    }
    run.currentStep = getResumeAgentRunStep(run.steps) || step;
    run.updatedAt = now;
    await this.getRepository().flush();
    return run;
  }

  async failRun(runId: string, error: AgentRunError, now = Date.now()): Promise<AgentRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new AgentGatewayError("RUN_NOT_FOUND", "运行记录不存在。");
    }
    if (run.currentStep) {
      const stepRecord = run.steps.find(item => item.step === run.currentStep);
      if (stepRecord) {
        stepRecord.status = "failed";
        stepRecord.finishedAt = now;
        stepRecord.errorCode = error.code;
        stepRecord.errorMessage = error.message;
        stepRecord.retryable = error.retryable;
      }
    }
    run.status = AGENT_RUN_STATUS.FAILED;
    run.error = error;
    run.updatedAt = now;
    run.completedAt = now;
    this.finishCurrentAttempt(run, AGENT_RUN_STATUS.FAILED, error, now);
    await completeAttempt(this.entityManager, run);
    await this.getRepository().flush();
    return run;
  }

  async cancelRun(runId: string, principalAccountId: string, now = Date.now()): Promise<AgentRun> {
    const run = await this.getRunForPrincipal(runId, principalAccountId);
    if (isAgentRunTerminalStatus(run.status)) {
      return run;
    }
    run.status = AGENT_RUN_STATUS.CANCELLED;
    run.updatedAt = now;
    run.completedAt = now;
    this.finishCurrentAttempt(run, AGENT_RUN_STATUS.CANCELLED, null, now);
    await completeAttempt(this.entityManager, run);
    await this.getRepository().flush();
    return run;
  }

  private finishCurrentAttempt(
    run: AgentRun,
    status: AgentRunStatus,
    error: AgentRunError | null | undefined,
    now: number,
  ): void {
    const attempts = Array.isArray(run.attempts) ? run.attempts : [];
    const currentAttempt = attempts.find(item => item.attempt === run.attempt);
    if (currentAttempt) {
      currentAttempt.finishedAt = now;
      currentAttempt.status = status;
      if (error) {
        currentAttempt.errorCode = error.code;
        currentAttempt.errorMessage = error.message;
      }
    }
    run.attempts = attempts;
  }
}
