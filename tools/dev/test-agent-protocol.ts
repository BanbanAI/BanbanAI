/**
 * 开源宿主侧协议策略表检查（阶段 1 · S1-1）：
 * - AGENT_HOST_ACTION_POLICY 与 AGENT_DAEMON_HOST_METHODS 白名单一一对应（外加 quotaHost 控制面）
 * - 免费/付费/预览/混合/跟进工具集合自洽
 * - 共享 permit 测试向量（fixtures/agent-quota-permit-vectors.json）的 canonical 序列化一致
 * 运行：yarn test:agent:protocol
 */
import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { AGENT_DAEMON_HOST_METHODS } from "../../src/main/modules/agent-gateway/daemon/agent-daemon.host-methods";
import {
  AGENT_HOST_ACTION_POLICY,
  AGENT_QUOTA_FREE_READS,
  AGENT_QUOTA_FREE_TOOLS,
  AGENT_QUOTA_PERMIT_ALG,
  AGENT_QUOTA_PERMIT_SIGN_CONTEXT,
  AGENT_QUOTA_PERMIT_TTL_MS,
  AGENT_QUOTA_PERMIT_VERSION,
  AGENT_QUOTA_PREVIEW_TOOLS,
  AGENT_QUOTA_READ_TOOLS,
  AGENT_QUOTA_TOOL_HOST_ACTIONS,
  canonicalizeAgentQuotaPermitPayload,
  type AgentQuotaPermit,
  type AgentQuotaPermitPayload,
} from "../../src/main/modules/agent-gateway/daemon/agent-daemon.protocol";

let passed = 0;
const check = (name: string, condition: boolean, detail?: unknown) => {
  if (!condition) {
    console.error(`FAIL  ${name}${detail === undefined ? "" : `  → ${JSON.stringify(detail)}`}`);
    process.exitCode = 1;
  } else {
    passed += 1;
  }
};

type VectorCase = {
  name: string;
  permit: AgentQuotaPermit;
  payload: Record<string, unknown>;
  canonicalPayload: string | null;
  signatureValid: boolean;
  now: number;
  requireFresh: boolean;
  expect: { ok: true } | { ok: false; code: string };
};

type VectorDoc = {
  version: number;
  alg: string;
  signContext: string;
  kid: string;
  publicKeyHex: string;
  cases: VectorCase[];
};

const main = () => {
  // ---- 白名单 ↔ 策略表一一对应 ----
  const hostActions = new Set<string>();
  for (const [service, methods] of Object.entries(AGENT_DAEMON_HOST_METHODS)) {
    for (const method of methods) hostActions.add(`${service}.${method}`);
  }
  const policyKeys = Object.keys(AGENT_HOST_ACTION_POLICY);
  const controlKeys = policyKeys.filter(key => AGENT_HOST_ACTION_POLICY[key].class === "control").sort();
  check("control policy is exactly quotaHost.*", JSON.stringify(controlKeys) === JSON.stringify([
    "quotaHost.ack", "quotaHost.exportBatch", "quotaHost.observe", "quotaHost.register",
  ]), controlKeys);
  const nonControl = policyKeys.filter(key => !key.startsWith("quotaHost."));
  const missing = [...hostActions].filter(action => !policyKeys.includes(action));
  const extra = nonControl.filter(action => !hostActions.has(action));
  check("every AGENT_DAEMON_HOST_METHODS entry has a policy", missing.length === 0, missing);
  check("no policy entry outside host methods (except quotaHost control)", extra.length === 0, extra);

  // 付费动作不得标成 free
  for (const [action, policy] of Object.entries(AGENT_HOST_ACTION_POLICY)) {
    if (policy.class === "paid") check(`${action}: paid has tools`, policy.tools.length > 0, policy.tools);
    if (policy.class === "followup") check(`${action}: followup has tools`, policy.tools.length > 0, policy.tools);
    if (policy.class === "mixed") {
      check(`${action}: mixed has paid and free tools`, policy.paidTools.length > 0 && policy.freeTools.length > 0);
      for (const tool of policy.freeTools) check(`${action}: mixed free tool in FREE_TOOLS`, AGENT_QUOTA_FREE_TOOLS.includes(tool), tool);
    }
  }

  // ---- 工具集合自洽 ----
  const paidTools = new Set<string>();
  for (const policy of Object.values(AGENT_HOST_ACTION_POLICY)) {
    if (policy.class === "paid") policy.tools.forEach(tool => paidTools.add(tool));
    if (policy.class === "mixed") policy.paidTools.forEach(tool => paidTools.add(tool));
  }
  check("free tools is 21", AGENT_QUOTA_FREE_TOOLS.length === 21, AGENT_QUOTA_FREE_TOOLS.length);
  check("paid tools is 20", paidTools.size === 20, paidTools.size);
  check("free/paid disjoint", [...paidTools].every(tool => !AGENT_QUOTA_FREE_TOOLS.includes(tool)));
  check("free + paid = 41", AGENT_QUOTA_FREE_TOOLS.length + paidTools.size === 41);
  check("preview tools are paid with preview flag", AGENT_QUOTA_PREVIEW_TOOLS.every(tool => {
    const entry = Object.values(AGENT_HOST_ACTION_POLICY).find(policy => policy.class === "paid" && policy.tools.includes(tool));
    return entry?.class === "paid" && entry.preview === true;
  }));
  check("free reads are free tools", AGENT_QUOTA_FREE_READS.every(tool => AGENT_QUOTA_FREE_TOOLS.includes(tool)));
  check("read tools are 6", AGENT_QUOTA_READ_TOOLS.length === 6 && new Set(AGENT_QUOTA_READ_TOOLS).size === 6);
  for (const [tool, action] of Object.entries(AGENT_QUOTA_TOOL_HOST_ACTIONS)) {
    const policy = AGENT_HOST_ACTION_POLICY[action];
    const allowed = policy && (policy.class === "paid"
      ? policy.tools.includes(tool)
      : policy.class === "mixed"
        ? [...policy.paidTools, ...policy.freeTools].includes(tool)
        : false);
    check(`tool → hostAction ${tool} → ${action}`, Boolean(allowed));
  }
  // 每个付费/混合工具都有 hostAction 映射；followup 工具是 read/executeRun 白名单
  for (const tool of paidTools) check(`paid tool ${tool} has hostAction mapping`, Boolean(AGENT_QUOTA_TOOL_HOST_ACTIONS[tool]));
  for (const [action, policy] of Object.entries(AGENT_HOST_ACTION_POLICY)) {
    if (policy.class !== "followup") continue;
    for (const tool of policy.tools) {
      check(`${action}: followup tool ${tool} maps to a paid action or is free read`,
        paidTools.has(tool) || AGENT_QUOTA_FREE_READS.includes(tool));
    }
  }

  // ---- 共享测试向量（canonical 序列化一致性） ----
  const fixturePath = join(__dirname, "fixtures", "agent-quota-permit-vectors.json");
  const doc = JSON.parse(readFileSync(fixturePath, "utf8")) as VectorDoc;
  check("fixture version matches", doc.version === AGENT_QUOTA_PERMIT_VERSION, doc.version);
  check("fixture alg matches", doc.alg === AGENT_QUOTA_PERMIT_ALG, doc.alg);
  check("fixture signContext matches", doc.signContext === AGENT_QUOTA_PERMIT_SIGN_CONTEXT, doc.signContext);
  check("fixture has no test seed", !("testSeedHex" in doc));
  check("fixture public key is hex 32 bytes", /^[0-9a-f]{64}$/.test(doc.publicKeyHex));
  assert.ok(doc.cases.length >= 20, "fixture cases too few");
  for (const item of doc.cases) {
    let canonical: string | null = null;
    try {
      canonical = canonicalizeAgentQuotaPermitPayload(item.payload as unknown as AgentQuotaPermitPayload);
    } catch {
      canonical = null;
    }
    check(`${item.name}: canonicalPayload matches host serializer`, canonical === item.canonicalPayload, { canonical, expected: item.canonicalPayload });
    check(`${item.name}: permit shape`, typeof item.permit.kid === "string" && typeof item.permit.alg === "string"
      && typeof item.permit.payload === "string" && typeof item.permit.sig === "string");
  }
  const sample = doc.cases.find(item => item.expect.ok)!;
  const samplePayload = sample.payload as unknown as AgentQuotaPermitPayload;
  check("fixture ttl equals AGENT_QUOTA_PERMIT_TTL_MS", samplePayload.expiresAt - samplePayload.issuedAt === AGENT_QUOTA_PERMIT_TTL_MS);

  if (process.exitCode) {
    console.error(`\nHOST AGENT PROTOCOL: FAILED (passed ${passed})`);
    return;
  }
  console.log(`\nHOST AGENT PROTOCOL: ${passed} passed (${doc.cases.length} permit vectors, ${hostActions.size} host methods)`);
};

main();
