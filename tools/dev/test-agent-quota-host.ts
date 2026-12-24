import { strict as assert } from "assert";
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from "crypto";
import { MikroORM, RequestContext } from "@mikro-orm/core";
import { BetterSqliteDriver } from "@mikro-orm/better-sqlite";
import { AgentRun, AgentQuotaReceipt, AgentWriteProposal, AgentAudit } from "../../src/main/modules/agent-gateway/entities";
import { AgentQuotaHost } from "../../src/main/modules/agent-gateway/daemon/agent-quota.host";
import { AgentRunService } from "../../src/main/modules/agent-gateway/agent-run.service";
import { bindQuota, quotaContext } from "../../src/main/modules/agent-gateway/agent-quota-receipts";
import { AgentGatewayError } from "../../src/main/modules/agent-gateway/agent-gateway.error";
import {
  AGENT_QUOTA_PERMIT_SIGN_CONTEXT,
  AGENT_QUOTA_PERMIT_VERSION,
  canonicalizeAgentQuotaPermitPayload,
  type AgentQuotaPermit,
  type AgentQuotaPermitPayload,
} from "../../src/main/modules/agent-gateway/daemon/agent-daemon.protocol";

async function main() {
  const orm = await MikroORM.init({ driver: BetterSqliteDriver, dbName: ":memory:", entities: [AgentQuotaReceipt, AgentRun, AgentWriteProposal, AgentAudit] });
  try {
    await orm.getSchemaGenerator().createSchema();
    const em = orm.em;
    const runs = new AgentRunService(em);
    const resumed: string[] = [];
    const host = new AgentQuotaHost(em, async id => { resumed.push(id); });
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const b64url = (bytes: Buffer): string => bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const fromB64url = (text: string): Buffer => Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4), "base64");
    let ledgerSeq = 0;
    const issue = (scope: any, overrides: Partial<AgentQuotaPermitPayload> = {}): AgentQuotaPermit => {
      const payload: AgentQuotaPermitPayload = {
        v: AGENT_QUOTA_PERMIT_VERSION, operationId: scope.operationId, deploymentId: scope.deploymentId,
        tool: scope.tool, hostAction: scope.hostAction, inputHash: scope.inputHash, accountId: scope.accountId,
        principal: scope.principal, clientId: scope.clientId, grantId: scope.grantId, estimate: scope.estimate,
        issuedAt: Date.now() - 1000, expiresAt: Date.now() + 60000,
        ledgerSeq: ++ledgerSeq, stateHead: createHash("sha256").update(String(ledgerSeq)).digest("hex"),
        ...overrides,
      };
      const canonical = Buffer.from(canonicalizeAgentQuotaPermitPayload(payload), "utf8");
      const signature = sign(null, Buffer.concat([Buffer.from(AGENT_QUOTA_PERMIT_SIGN_CONTEXT, "utf8"), canonical]), privateKey);
      return { kid: "host-test", alg: "ed25519", payload: b64url(canonical), sig: b64url(signature) };
    };
    host.setPermitVerifier(async (permit, { requireFresh }) => {
      assert.equal(permit.kid, "host-test");
      assert.equal(permit.alg, "ed25519");
      const payloadBytes = fromB64url(permit.payload);
      const payload = JSON.parse(payloadBytes.toString("utf8")) as AgentQuotaPermitPayload;
      assert.equal(canonicalizeAgentQuotaPermitPayload(payload), payloadBytes.toString("utf8"));
      const message = Buffer.concat([Buffer.from(AGENT_QUOTA_PERMIT_SIGN_CONTEXT, "utf8"), payloadBytes]);
      assert.equal(verify(null, message, publicKey, fromB64url(permit.sig)), true);
      if (requireFresh && payload.expiresAt <= Date.now()) {
        throw new AgentGatewayError("AGENT_PERMIT_EXPIRED", "额度凭据已过期。");
      }
      return payload;
    });
    host.setAccessChecker(async () => undefined);
    const ctx = { tokenId: "token", principalAccountId: "user", clientId: "client" } as any;
    const auth = (tool: string) => {
      const scope: any = { operationId: randomUUID(), tool, accountId: "user", deploymentId: "deployment", estimate: 3,
        principal: "user", clientId: "client", grantId: "", inputHash: createHash("sha256").update("{}").digest("hex"),
        hostAction: ({ create_app: "builder.createApp", update_app: "builder.updateApp", upload_attachment: "fileService.uploadAttachment", propose_write: "writeCapability.propose", export_records_excel: "fileService.exportRecordsExcel" })[tool], resource: "", action: "" };
      scope.permit = issue(scope);
      return scope;
    };
    const call = (op: any, method: string, ...args: any[]) => host.call(op, "quotaHost", method, args, async () => assert.fail("unexpected action"));
    const create = async (op: any, retry?: string) => {
      await call(op, "register");
      return host.call(op, "builder", "createApp", [ctx, {}], () => runs.createOrGetRun({
        token: ctx, plan: {}, planHash: "hash", requestHash: "same", idempotencyKey: "create", retryOfRunId: retry,
      }));
    };
    const op = auth("create_app");
    const { run } = await create(op);
    assert.deepEqual((await call(op, "observe", "returned")).binding, { runId: run.id, attempt: 1 });
    const duplicate = auth("create_app");
    assert.equal((await create(duplicate)).run.id, run.id);
    assert.equal((await call(duplicate, "observe", "returned")).receipt.outcome, "reused");
    await RequestContext.createAsync(em, () => runs.failRun(run.id, { code: "APPLY_WRITE_FAILED", message: "failure", step: "validating", retryable: true }));
    const next = auth("create_app");
    const second = await create(next, run.id);
    assert.equal(second.run.attempt, 2);
    assert.equal((await call(op, "observe", "expired")).receipt.outcome, "failed");
    assert.equal((await call(next, "observe", "check")).receipt, null);
    await RequestContext.createAsync(em, () => runs.cancelRun(run.id, "user"));
    assert.equal((await call(next, "observe", "check")).receipt.outcome, "cancelled");
    assert.equal(await em.fork().count(AgentRun, {}), 1);
    console.log("PASS real SQLite run, reuse, retry, late attempt receipt and cancellation");
    for (const checkpoints of [{ operation: "update", rollbackFailed: true }, { appCreated: true }]) {
      const uncertain = auth("create_app");
      const key = uncertain.operationId;
      await call(uncertain, "register");
      const input = { token: ctx, plan: {}, planHash: "hash", requestHash: "same", idempotencyKey: key };
      const job = await host.call(uncertain, "builder", "createApp", [ctx, {}], () => runs.createOrGetRun(input));
      await RequestContext.createAsync(em, async () => {
        await runs.patchRun(job.run.id, { objectCheckpoints: checkpoints });
        await runs.failRun(job.run.id, { code: "APPLY_WRITE_FAILED", message: "partial", step: "creating_app", retryable: true });
        await assert.rejects(() => runs.createOrGetRun({ ...input, retryOfRunId: job.run.id }), { code: "RUN_STATE_INVALID" });
      });
      const facts = await call(uncertain, "observe", "expired");
      assert.equal(facts.receipt, null);
      assert.match(facts.reason, /保留预扣/);
    }
    console.log("PASS uncertain rollback and partial creation keep the hold and reject retry");
    const closed = auth("create_app");
    assert.equal((await call(closed, "observe", "expired")).receipt.outcome, "failed");
    await assert.rejects(() => create(closed));
    await assert.rejects(() => host.call(auth("update_app"), "builder", "createApp", [ctx, {}], async () => assert.fail()));
    const write = auth("propose_write");
    await call(write, "register");
    await host.call(write, "writeCapability", "propose", [ctx, {}], async () => {
      quotaContext.getStore()!.manual = true;
      const proposal = new AgentWriteProposal();
      await bindQuota(em, { proposal }, false);
      await em.persistAndFlush(proposal);
    });
    const accepted = await call(write, "observe", "expired");
    assert.equal(accepted.receipt.outcome, "accepted");
    await em.fork().nativeUpdate(AgentWriteProposal, { id: accepted.binding.proposalId }, { status: "rejected" });
    assert.equal((await call(write, "observe", "expired")).receipt.outcome, "accepted");
    console.log("PASS closed authorization, scope restriction, accepted manual proposal and rejection");
    const pending = auth("create_app");
    await call(pending, "register");
    const created = await host.call(pending, "builder", "createApp", [ctx, {}], () => runs.createOrGetRun({
      token: ctx, plan: {}, planHash: "hash", idempotencyKey: "resume", appId: "stable-id",
    }));
    await em.fork().nativeUpdate(AgentQuotaReceipt, { id: pending.operationId }, { generation: "old", ownerPid: process.ppid });
    assert.equal((await call(pending, "observe", "expired")).receipt, null);
    assert.equal(resumed.length, 0);
    await em.fork().nativeUpdate(AgentQuotaReceipt, { id: pending.operationId }, { ownerPid: 0 });
    await Promise.all([call(pending, "observe", "expired"), call(pending, "observe", "expired")]);
    assert.deepEqual(resumed, [created.run.id]);
    const missing = auth("create_app");
    await call(missing, "register");
    await em.fork().nativeUpdate(AgentQuotaReceipt, { id: missing.operationId }, { dispatched: true });
    assert.equal((await call(missing, "observe", "expired")).receipt.outcome, "failed");
    const upload = auth("upload_attachment");
    await call(upload, "register");
    await em.fork().nativeUpdate(AgentQuotaReceipt, { id: upload.operationId }, { dispatched: true });
    const uncertain = await call(upload, "observe", "expired");
    assert.equal(uncertain.receipt, null);
    assert.ok(uncertain.reason && uncertain.retryAt > uncertain.checkedAt);
    console.log("PASS live worker excluded, one recovery owner, closed unbound attempt and ambiguous upload held");
    const excel = auth("export_records_excel");
    await call(excel, "register");
    const meta = await host.call(excel, "fileService", "exportRecordsExcel", [ctx, {}], async () => ({
      fileName: "导出.xlsx", header: ["名字"], dataRows: Array.from({ length: 257 }, (_, i) => [i]),
    }));
    assert.equal(meta.dataRows, undefined);
    assert.equal((await call(excel, "exportBatch", 0)).rows.length, 256);
    await assert.rejects(() => call(excel, "exportBatch", 0));
    assert.deepEqual(await call(excel, "exportBatch", 256), { rows: [[256]], done: true });
    const deliver = (token: string) => {
      const args: any[] = [{ token, rows: 257 }];
      return host.call(excel, "fileService", "deliverRecordsExcel", args, async () => args[2]);
    };
    const expires = await deliver("a".repeat(32));
    assert.ok(expires > Date.now());
    assert.equal(await deliver("a".repeat(32)), expires);
    await assert.rejects(() => deliver("b".repeat(32)));
    console.log("PASS ordered export batches and idempotent delivery credentials");
    const unsigned = auth("create_app");
    delete unsigned.permit;
    await call(unsigned, "register");
    await assert.rejects(() => host.call(unsigned, "builder", "createApp", [ctx, {}], async () => assert.fail("must not run")),
      { code: "AGENT_PERMIT_INVALID" });
    const tampered = auth("create_app");
    await call(tampered, "register");
    await assert.rejects(() => host.call(tampered, "builder", "createApp", [ctx, { appName: "changed" }], async () => assert.fail("must not run")),
      { code: "AGENT_PERMIT_MISMATCH" });
    const replay = auth("upload_attachment");
    await call(replay, "register");
    let uploads = 0;
    await host.call(replay, "fileService", "uploadAttachment", [ctx, {}], async () => { uploads += 1; return { ok: true }; });
    await assert.rejects(() => host.call(replay, "fileService", "uploadAttachment", [ctx, {}], async () => { uploads += 1; }),
      { code: "AGENT_PERMIT_REPLAYED" });
    assert.equal(uploads, 1);
    const expired = auth("create_app");
    expired.permit = issue(expired, { issuedAt: Date.now() - 120000, expiresAt: Date.now() - 60000 });
    await call(expired, "register");
    await assert.rejects(() => host.call(expired, "builder", "createApp", [ctx, {}], async () => assert.fail("must not run")),
      { code: "AGENT_PERMIT_EXPIRED" });
    const revoked = auth("create_app");
    await call(revoked, "register");
    host.setAccessChecker(async () => { throw new AgentGatewayError("GRANT_REVOKED", "授权已撤销。"); });
    await assert.rejects(() => host.call(revoked, "builder", "createApp", [ctx, {}], async () => assert.fail("must not run")),
      { code: "GRANT_REVOKED" });
    host.setAccessChecker(async () => undefined);
    host.setPermitVerifier(undefined);
    await assert.rejects(() => host.call(auth("create_app"), "builder", "createApp", [ctx, {}], async () => assert.fail("must not run")),
      { code: "AGENT_PERMIT_VERIFIER_UNAVAILABLE" });
    console.log("PASS missing/tampered/expired permit, revoked identity and verifier unavailable denied before business execution");
  } finally { await orm.close(true); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
