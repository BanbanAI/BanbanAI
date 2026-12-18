import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";
import type { EntityManager } from "@mikro-orm/core";
import { AgentQuotaReceipt, type AgentRun, type AgentWriteProposal } from "./entities";
import { AgentGatewayError } from "./agent-gateway.error";
import type { AgentQuotaScope } from "./daemon/agent-daemon.protocol";

export const generation = randomUUID();
export const quotaContext = new AsyncLocalStorage<AgentQuotaScope>();
export const bindingOf = (row: AgentQuotaReceipt) => row.runId
  ? { runId: row.runId, attempt: row.attempt }
  : row.proposalId ? { proposalId: row.proposalId } : null;

export function newReceipt(scope: AgentQuotaScope) {
  return Object.assign(new AgentQuotaReceipt(), {
    id: scope.operationId, accountId: scope.accountId, deploymentId: scope.deploymentId,
    tool: scope.tool, generation, ownerPid: process.pid, checkedAt: Date.now(),
  });
}
export function verifyScope(row: AgentQuotaReceipt, scope: AgentQuotaScope) {
  if (row.deploymentId !== scope.deploymentId || row.tool !== scope.tool || row.accountId !== scope.accountId) {
    throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "操作与额度凭据不匹配。");
  }
}

// The caller flushes the same unit of work as the business mutation.
export async function bindQuota(em: EntityManager, business: { run?: AgentRun; proposal?: AgentWriteProposal }, reused: boolean) {
  const scope = quotaContext.getStore();
  if (!scope?.estimate) return;
  const row = await em.findOneOrFail(AgentQuotaReceipt, scope.operationId);
  verifyScope(row, scope);
  if (row.outcome || row.acknowledged || row.runId || row.proposalId || row.generation !== generation) {
    throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "该操作已关闭或已绑定。");
  }
  if (business.run) {
    row.runId = business.run.id;
    row.attempt = business.run.attempt;
  } else if (business.proposal) {
    row.proposalId = business.proposal.id;
    const meta = business.proposal.operationMeta;
    row.units = Number(meta?.rowCount || meta?.recordCount || 0);
    if (["update_app", "rollback_app", "activate_flow"].includes(scope.tool) || scope.manual) row.outcome = "accepted";
  }
  if (reused) {
    row.outcome = "reused";
    await em.flush();
  }
}

// A failed attempt can still have changed the application. Only return credit
// when the original attempt is known to have left no business effect.
export function recordAttempt(row: AgentQuotaReceipt, run: AgentRun) {
  const attempt = run.attempts.find(a => a.attempt === row.attempt);
  if (!attempt?.finishedAt) return;
  if (attempt.status === "failed" || attempt.status === "cancelled") {
    const cp = run.objectCheckpoints || {};
    const touched = run.steps.some(step => !["validating", "normalizing"].includes(step.step)
      && !["pending", "skipped"].includes(step.status));
    if (run.attempt !== row.attempt || cp.rollbackFailed || cp.appCreated || cp.manualTakeover
      || (touched && !(cp.operation === "update" && cp.rolledBackAttempt === row.attempt))) {
      row.reason = "需核对应用变更及回滚结果，暂保留预扣";
      return;
    }
  }
  row.outcome = attempt.status;
}

export async function completeAttempt(em: EntityManager, run: AgentRun) {
  const row = await em.findOne(AgentQuotaReceipt, { runId: run.id, attempt: run.attempt, outcome: "" });
  if (!row) return;
  recordAttempt(row, run);
}

export function measure(tool: string, value: any): number {
  const data = tool === "read_app_data" ? value?.result?.result ?? value?.result ?? value : value;
  const count = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0;
  if (tool === "read_app_data") return count(data?.mergedReturnedRows) || count(data?.returnedRows)
    || data?.mergedRecords?.length || data?.records?.length || count(data?.resultCount);
  if (tool === "read_view_data") return count(data?.rowCount)
    || data?.tables?.reduce((sum: number, table: any) => sum + (table.rows?.length || 0), 0) || 0;
  if (tool === "get_record_history") return data?.list?.length ?? count(data?.rowCount ?? data?.total);
  return 0;
}
