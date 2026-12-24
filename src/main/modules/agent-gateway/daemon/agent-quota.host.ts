import { EntityManager, RequestContext } from "@mikro-orm/core";
import { AGENT_GATEWAY_TEMP_FILE_TTL_MS } from "../agent-gateway.constants";
import { createHash } from "crypto";
import AsyncLock from "async-lock";
import { AgentAudit, AgentQuotaReceipt, AgentRun, AgentWriteProposal } from "../entities";
import { bindingOf, generation, measure, newReceipt, quotaContext, recordAttempt, verifyScope } from "../agent-quota-receipts";
import {
  AGENT_HOST_ACTION_POLICY,
  AGENT_QUOTA_FREE_READS,
  AGENT_QUOTA_READ_TOOLS,
  AGENT_QUOTA_TOOL_HOST_ACTIONS,
  type AgentHostActionPolicy,
  type AgentQuotaPermit,
  type AgentQuotaPermitPayload,
  type AgentQuotaScope,
} from "./agent-daemon.protocol";
import { AgentGatewayError } from "../agent-gateway.error";

export type AgentPermitVerifier = (
  permit: AgentQuotaPermit,
  options: { requireFresh: boolean },
) => Promise<AgentQuotaPermitPayload>;
export type AgentAccessChecker = (scope: AgentQuotaScope, context?: any) => Promise<void>;

const conflict = () => new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "该动作不在当前 Agent 操作范围内。");
const mismatch = (reason: string) => new AgentGatewayError(
  "AGENT_PERMIT_MISMATCH",
  "操作授权凭据与请求不匹配。",
  { details: { reason } },
);
const permitInvalid = (reason: string, message = "操作授权凭据无效。") => new AgentGatewayError(
  "AGENT_PERMIT_INVALID",
  message,
  { details: { reason } },
);
const permitReplayed = () => new AgentGatewayError("AGENT_PERMIT_REPLAYED", "该操作授权已使用，不能重复执行。");
const boundTools = new Set(["activate_flow", "rollback_app", "create_app", "update_app", "propose_write", "propose_task_decision", "propose_app_change",
  "manage_org", "manage_app_group", "render_print_pdf", "import_records_excel", "import_app_package"]);

function ownerAlive(pid: number) {
  if (!pid || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

const sha256Json = (value: unknown): string => {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string") throw mismatch("input");
  return createHash("sha256").update(serialized).digest("hex");
};

export class AgentQuotaHost {
  private readonly exports = new Map<string, { rows: unknown[][]; offset: number; timer: NodeJS.Timeout }>();
  private readonly locks = new AsyncLock();
  private permitVerifier?: AgentPermitVerifier;
  private accessChecker?: AgentAccessChecker;
  constructor(private readonly em: EntityManager, private readonly resume: (id: string, attempt: number) => Promise<unknown>) {}

  setPermitVerifier(verifier: AgentPermitVerifier | undefined) {
    this.permitVerifier = verifier;
  }

  setAccessChecker(checker: AgentAccessChecker | undefined) {
    this.accessChecker = checker;
  }

  async hasPending() {
    return await this.em.fork().count(AgentQuotaReceipt, { acknowledged: false }) > 0;
  }

  private async verifyPermit(scope: AgentQuotaScope, requireFresh: boolean): Promise<AgentQuotaPermitPayload> {
    if (!scope.permit) throw permitInvalid("missing", "付费操作缺少有效授权凭据。");
    if (!this.permitVerifier) {
      throw new AgentGatewayError("AGENT_PERMIT_VERIFIER_UNAVAILABLE", "额度凭据校验模块不可用。");
    }
    try {
      return await this.permitVerifier(scope.permit, { requireFresh });
    } catch (error) {
      if (error instanceof AgentGatewayError
        && ["AGENT_PERMIT_INVALID", "AGENT_PERMIT_EXPIRED", "AGENT_PERMIT_MISMATCH", "AGENT_PERMIT_VERIFIER_UNAVAILABLE"].includes(error.code)) {
        throw error;
      }
      throw new AgentGatewayError("AGENT_PERMIT_INVALID", "额度凭据校验失败。", {
        details: { cause: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async assertScopeAccess(scope: AgentQuotaScope, context?: any): Promise<void> {
    if (!this.accessChecker) {
      throw permitInvalid("access_unavailable", "身份复查模块不可用，已拒绝付费操作。");
    }
    await this.accessChecker(scope, context);
  }

  private assertCommonBindings(
    payload: AgentQuotaPermitPayload,
    scope: AgentQuotaScope,
    ctx: any,
    checkContext: boolean,
  ): void {
    if (payload.operationId !== scope.operationId) throw mismatch("operationId");
    if (payload.deploymentId !== scope.deploymentId) throw mismatch("deploymentId");
    if (payload.tool !== scope.tool) throw mismatch("tool");
    if (payload.accountId !== scope.accountId) throw mismatch("accountId");
    if (payload.principal !== scope.principal) throw mismatch("principal");
    if (payload.clientId !== scope.clientId) throw mismatch("clientId");
    if (payload.grantId !== scope.grantId) throw mismatch("grantId");
    if (payload.estimate !== scope.estimate || payload.estimate <= 0) throw mismatch("estimate");
    if (payload.hostAction !== scope.hostAction) throw mismatch("hostAction");
    if (!checkContext) return;
    if (String(ctx?.runAsAccountId || ctx?.principalAccountId || "") !== payload.accountId) throw mismatch("accountId");
    if (String(ctx?.principalAccountId || "") !== payload.principal) throw mismatch("principal");
    if (String(ctx?.clientId || "") !== payload.clientId) throw mismatch("clientId");
    if (String(ctx?.grantId || "") !== payload.grantId) throw mismatch("grantId");
  }

  private assertEntryBindings(
    payload: AgentQuotaPermitPayload,
    scope: AgentQuotaScope,
    action: string,
    ctx: any,
    input: any,
    toolArg: unknown,
    policy: Extract<AgentHostActionPolicy, { class: "paid" | "mixed" }>,
  ): void {
    this.assertCommonBindings(payload, scope, ctx, true);
    if (payload.hostAction !== action) throw mismatch("hostAction");
    const allowedTools = policy.class === "mixed" ? policy.paidTools : policy.tools;
    if (!allowedTools.includes(payload.tool)) throw mismatch("tool");
    if (policy.class === "mixed" && toolArg !== payload.tool) throw mismatch("tool");
    if (input === undefined || input === null) throw mismatch("input");
    const inputHash = sha256Json(input);
    if (payload.inputHash !== inputHash || scope.inputHash !== payload.inputHash) throw mismatch("inputHash");
    if (scope.resource && scope.resource !== input?.appId) throw mismatch("resource");
    if (scope.action && scope.action !== input?.action) throw mismatch("action");
  }

  private assertFollowupBindings(
    payload: AgentQuotaPermitPayload,
    scope: AgentQuotaScope,
    policy: Extract<AgentHostActionPolicy, { class: "followup" }>,
  ): void {
    this.assertCommonBindings(payload, scope, undefined, false);
    if (!policy.tools.includes(payload.tool)) throw mismatch("tool");
    if (payload.hostAction !== AGENT_QUOTA_TOOL_HOST_ACTIONS[payload.tool]) throw mismatch("hostAction");
  }

  private assertControlBindings(payload: AgentQuotaPermitPayload, scope: AgentQuotaScope): void {
    this.assertCommonBindings(payload, scope, undefined, false);
  }

  async call(scope: AgentQuotaScope | undefined, service: string, method: string, args: any[], invoke: () => Promise<any>) {
    const action = `${service}.${method}`;
    const policy = AGENT_HOST_ACTION_POLICY[action];
    if (!policy) throw conflict();
    if (action === "fileService.deliverRecordsExcel" && (!scope?.estimate || scope.tool !== "export_records_excel")) throw conflict();
    if (!scope) {
      if (policy.class !== "free") throw conflict();
      return RequestContext.createAsync(this.em, invoke);
    }
    const mixed = policy.class === "mixed";
    const offset = mixed ? 1 : 0;
    const ctx = args[offset];
    const input = args[offset + 1];
    let entryPaid = false;
    if (policy.class === "paid" || policy.class === "mixed") {
      const isMixedFree = policy.class === "mixed"
        && policy.freeTools.includes(scope.tool) && args[0] === scope.tool && scope.estimate === 0;
      const isPreviewFree = policy.class === "paid"
        && policy.preview === true && input?.dryRun === true && scope.estimate === 0;
      if (isMixedFree) {
        if (scope.hostAction !== action) throw mismatch("hostAction");
      } else if (isPreviewFree) {
        if (scope.hostAction !== action || !policy.tools.includes(scope.tool)) throw mismatch("preview");
      } else {
        entryPaid = true;
        const payload = await this.verifyPermit(scope, true);
        this.assertEntryBindings(payload, scope, action, ctx, input, args[0], policy);
        await this.assertScopeAccess(scope, ctx);
      }
    } else if (policy.class === "followup") {
      if (scope.permit) {
        const payload = await this.verifyPermit(scope, false);
        this.assertFollowupBindings(payload, scope, policy);
        await this.assertScopeAccess(scope);
      } else if (!AGENT_QUOTA_FREE_READS.includes(scope.tool)) {
        throw permitInvalid("missing", "付费操作缺少有效授权凭据。");
      }
    } else if (policy.class === "control") {
      if (scope.permit) {
        const payload = await this.verifyPermit(scope, false);
        this.assertControlBindings(payload, scope);
      }
    } else if (policy.class === "free") {
      if (policy.tools && !policy.tools.includes(scope.tool)) throw mismatch("tool");
    }

    if (service === "runService" && !AGENT_QUOTA_READ_TOOLS.includes(scope.tool)) throw conflict();
    if (action === "runService.createReadRun" && args[0]?.tool !== scope.tool) throw conflict();
    if (action === "builder.executeRun" && !["create_app", "update_app"].includes(scope.tool)) throw conflict();
    if (!scope.estimate && service !== "quotaHost") {
      if (action === "builder.executeRun") throw conflict();
      return RequestContext.createAsync(this.em, invoke);
    }
    return this.locks.acquire(scope.operationId, () => RequestContext.createAsync(this.em, async () => {
      let row = await this.em.findOne(AgentQuotaReceipt, scope.operationId, { refresh: true });
      if (row) verifyScope(row, scope);
      if (service === "quotaHost") {
        if (method === "register" && !row) {
          row = newReceipt(scope);
          await this.em.persistAndFlush(row);
          return true;
        }
        if (method === "observe" && !row && args[0] === "expired") {
          row = newReceipt(scope);
          row.outcome = "failed";
          await this.em.persistAndFlush(row);
        }
        if (!row) throw conflict();
        if (method === "exportBatch" && row.tool === "export_records_excel" && !row.acknowledged && row.generation === generation) {
          const batch = this.exports.get(row.id);
          if (!batch || args[0] !== batch.offset) throw conflict();
          const rows = batch.rows.slice(batch.offset, batch.offset + 256);
          batch.offset += rows.length;
          const done = batch.offset === batch.rows.length;
          if (done) {
            this.exports.delete(row.id);
            clearTimeout(batch.timer);
          }
          return { rows, done };
        }
        if (method === "ack") {
          if (row.acknowledged) return true;
          if (!Number.isSafeInteger(args[0]) || args[0] < 0) throw conflict();
          if (!row.auditId && row.dispatched) {
            const audit = Object.assign(new AgentAudit(), {
              accountId: scope.principal, runAsAccountId: scope.accountId, agentClientId: scope.clientId,
              toolName: row.tool, runId: row.runId, grantId: scope.grantId, quotaCost: args[0],
              resultStatus: ["cancelled", "failed"].includes(row.outcome) ? "failed" : "success",
              inputSummary: { operationId: row.id, recovered: true },
            });
            this.em.persist(audit);
            row.auditId = audit.id;
          } else if (row.auditId) await this.em.nativeUpdate(AgentAudit, { id: row.auditId }, { quotaCost: args[0] });
          row.acknowledged = true;
          await this.em.flush();
          return true;
        }
        if (method !== "observe") throw conflict();
        return this.observe(row, args[0]);
      }
      if (!row) throw permitInvalid("receipt", "操作回执不存在。");
      if (row.acknowledged) {
        if (action === "fileService.deliverRecordsExcel" && row.deliveryToken && row.deliveryToken === args[0]?.token) {
          return { rowCount: row.units, downloadPath: `/agent/v1/files/${row.deliveryToken}`, expiresAt: row.deliveryExpiresAt };
        }
        throw permitReplayed();
      }
      if (action === "fileService.deliverRecordsExcel") {
        const token = args[0]?.token;
        if (!row.deliveryName || !/^[a-f0-9]{32}$/.test(token) || (row.deliveryToken && row.deliveryToken !== token)) throw conflict();
        args[1] = row.deliveryName;
        args[2] = row.deliveryExpiresAt || Date.now() + AGENT_GATEWAY_TEMP_FILE_TTL_MS;
        const result = await quotaContext.run(scope, invoke);
        row.deliveryToken = token;
        row.deliveryExpiresAt = args[2];
        row.outcome = "completed";
        row.units = args[0].rows;
        await this.em.flush();
        return result;
      }
      if (row.generation !== generation) throw conflict();
      if (action === "builder.executeRun" && (args.length !== 1 || !row.runId || args[0] !== row.runId || row.outcome === "reused")) throw conflict();
      if (entryPaid) {
        if (row.dispatched || row.outcome) throw permitReplayed();
        row.dispatched = true;
        await this.em.flush();
      }
      const value = await quotaContext.run(scope, invoke);
      if (entryPaid && !row.runId && !row.proposalId && scope.tool !== "export_records_excel") {
        if (boundTools.has(scope.tool)) throw conflict();
        row.units = measure(scope.tool, value);
        row.outcome = "completed";
      }
      if (action === "fileService.exportRecordsExcel") {
        row.deliveryName = value.fileName;
        const timer = setTimeout(() => this.exports.delete(scope.operationId), 300000) as unknown as NodeJS.Timeout;
        timer.unref?.();
        this.exports.set(scope.operationId, { rows: value.dataRows, offset: 0, timer });
        delete value.dataRows;
      }
      if (action === "auditService.record" && value?.id) row.auditId = value.id;
      await this.em.flush();
      return value;
    }));
  }

  private async observe(row: AgentQuotaReceipt, signal: string) {
    if (!row.outcome && row.runId) {
      const run = await this.em.findOneOrFail(AgentRun, row.runId, { refresh: true });
      const attempt = run.attempts.find(a => a.attempt === row.attempt);
      if (attempt?.finishedAt) recordAttempt(row, run);
      else if (row.generation !== generation && run.attempt === row.attempt && attempt) {
        if (ownerAlive(row.ownerPid)) {
          row.reason = "等待旧工作进程退出";
        } else {
          const claimed = await this.em.nativeUpdate(AgentQuotaReceipt, {
            id: row.id, generation: row.generation, outcome: "", attempt: run.attempt,
          }, { generation, ownerPid: process.pid });
          if (claimed) {
            row.generation = generation;
            row.ownerPid = process.pid;
            row.reason = "正在核对任务检查点";
            await this.em.flush();
            void RequestContext.createAsync(this.em, () => this.resume(run.id, row.attempt)).catch(async () => {
              await this.em.fork().nativeUpdate(AgentQuotaReceipt, { id: row.id, generation, outcome: "" }, {
                reason: "需核对应用版本、人工接管状态和步骤检查点", generation: "", ownerPid: 0,
              });
            }).catch(() => undefined);
          }
        }
      }
    } else if (!row.outcome && row.proposalId) {
      const proposal = await this.em.findOneOrFail(AgentWriteProposal, row.proposalId, { refresh: true });
      if (proposal.confirmedBy === "policy") {
        if (proposal.status === "failed" || proposal.status === "cancelled") row.outcome = proposal.status;
        if (proposal.status === "succeeded") row.outcome = "completed";
      } else if (signal === "returned" || proposal.confirmedBy === "human" || proposal.status === "rejected") row.outcome = "accepted";
      else if (signal === "failed") row.outcome = "failed";
    } else if (!row.outcome) {
      // The per-operation lock excludes in-flight calls in this process. A closed row rejects late dispatch.
      const closed = signal === "expired" && (row.generation === generation || !ownerAlive(row.ownerPid));
      if (signal === "failed" || (closed && (!row.dispatched || boundTools.has(row.tool) || row.tool === "export_records_excel"))) {
        row.outcome = "failed";
      }
    }
    row.checkedAt = Date.now();
    row.retryAt = row.outcome ? 0 : row.checkedAt + 30000;
    if (!row.outcome && !row.reason) row.reason = row.runId ? "等待任务终态" : "待核对业务执行结果";
    await this.em.flush();
    const binding = bindingOf(row);
    return { binding, receipt: row.outcome ? { id: row.id, outcome: row.outcome, units: row.units, binding } : null,
      reason: row.reason, checkedAt: row.checkedAt, retryAt: row.retryAt };
  }
}
