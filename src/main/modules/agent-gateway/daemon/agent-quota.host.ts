import { EntityManager, RequestContext } from "@mikro-orm/core";
import { AGENT_GATEWAY_TEMP_FILE_TTL_MS } from "../agent-gateway.constants";
import { createHash } from "crypto";
import AsyncLock from "async-lock";
import { AgentAudit, AgentQuotaReceipt, AgentRun, AgentWriteProposal } from "../entities";
import { bindingOf, generation, measure, newReceipt, quotaContext, recordAttempt, verifyScope } from "../agent-quota-receipts";
import type { AgentQuotaScope } from "./agent-daemon.protocol";
import { AgentGatewayError } from "../agent-gateway.error";

const actions: Record<string, string[]> = {
  "builder.createApp": ["create_app"], "builder.updateApp": ["update_app"],
  "builder.activateFlow": ["activate_flow"], "builder.rollbackApp": ["rollback_app"],
  "fileService.exportRecordsExcel": ["export_records_excel"], "fileService.uploadAttachment": ["upload_attachment"],
  "fileService.getAttachment": ["get_attachment"], "writeCapability.propose": ["propose_write"],
  "writeCapability.proposeAppChange": ["propose_app_change", "import_app_package"],
  "writeCapability.proposeAppGroupChange": ["manage_app_group"], "writeCapability.proposeOrgChange": ["manage_org"],
  "writeCapability.proposePrintRender": ["render_print_pdf"], "writeCapability.proposeRecordImport": ["import_records_excel"],
  "writeCapability.proposeTaskDecision": ["propose_task_decision"], "writeCapability.listTasks": ["list_tasks"],
  "recordInsight.getFlowRecords": ["get_flow_records"], "recordInsight.getRecordHistory": ["get_record_history"],
  "viewRead.readViewData": ["read_view_data"], "readCapability.invoke": ["read_app_data", "get_app_memory", "search_apps"],
};
const conflict = () => new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "该动作不在当前 Agent 操作范围内。");
const previews = ["update_app", "activate_flow", "rollback_app"];
const boundTools = new Set(["activate_flow", "rollback_app", "create_app", "update_app", "propose_write", "propose_task_decision", "propose_app_change",
  "manage_org", "manage_app_group", "render_print_pdf", "import_records_excel", "import_app_package"]);
function ownerAlive(pid: number) {
  if (!pid || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}
const freeReads = ["get_app_memory", "search_apps"];

export class AgentQuotaHost {
  private readonly exports = new Map<string, { rows: unknown[][]; offset: number; timer: NodeJS.Timeout }>();
  private readonly locks = new AsyncLock();
  constructor(private readonly em: EntityManager, private readonly resume: (id: string, attempt: number) => Promise<unknown>) {}

  async hasPending() {
    return await this.em.fork().count(AgentQuotaReceipt, { acknowledged: false }) > 0;
  }

  async call(scope: AgentQuotaScope | undefined, service: string, method: string, args: any[], invoke: () => Promise<any>) {
    const action = `${service}.${method}`;
    const paid = Object.prototype.hasOwnProperty.call(actions, action) && actions[action];
    if (action === "fileService.deliverRecordsExcel" && (!scope?.estimate || scope.tool !== "export_records_excel")) throw conflict();
    if (!scope) {
      if (paid || service === "runService" || service === "quotaHost" || action === "builder.executeRun" || service === "runtimeVerifier") throw conflict();
      return RequestContext.createAsync(this.em, invoke);
    }
    if (paid) {
      const offset = action === "readCapability.invoke" ? 1 : 0;
      const ctx = args[offset];
      const input = args[offset + 1];
      if (scope.hostAction !== action || !input || createHash("sha256").update(JSON.stringify(input)).digest("hex") !== scope.inputHash
        || !paid.includes(scope.tool) || (offset && args[0] !== scope.tool)
        || String(ctx?.runAsAccountId || ctx?.principalAccountId || "") !== scope.accountId
        || String(ctx?.principalAccountId || "") !== scope.principal || String(ctx?.clientId || "") !== scope.clientId
        || String(ctx?.grantId || "") !== scope.grantId || (scope.resource && scope.resource !== input?.appId)
        || (scope.action && scope.action !== input?.action) || (!scope.estimate && !freeReads.includes(scope.tool)
          && !(previews.includes(scope.tool) && input?.dryRun === true))) throw conflict();
    }
    if (service === "runService" && !["read_app_data", "get_app_memory", "search_apps", "get_record_history", "read_view_data", "get_flow_records"].includes(scope.tool)) throw conflict();
    if (action === "runService.createReadRun" && args[0]?.tool !== scope.tool) throw conflict();
    if (service === "runtimeVerifier" && !["validate_app_runtime", "create_app", "update_app"].includes(scope.tool)) throw conflict();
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
      if (!row) throw conflict();
      if (row.acknowledged) {
        if (action === "fileService.deliverRecordsExcel" && row.deliveryToken && row.deliveryToken === args[0]?.token) {
          return { rowCount: row.units, downloadPath: `/agent/v1/files/${row.deliveryToken}`, expiresAt: row.deliveryExpiresAt };
        }
        throw conflict();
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
      if (paid) {
        if (row.dispatched || row.outcome) throw conflict();
        row.dispatched = true;
        await this.em.flush();
      }
      const value = await quotaContext.run(scope, invoke);
      if (paid && !row.runId && !row.proposalId && scope.tool !== "export_records_excel") {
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
