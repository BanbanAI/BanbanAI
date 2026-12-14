import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { AGENT_DAEMON_PROTOCOL_VERSION } from "./modules/agent-gateway/daemon/agent-daemon.protocol";
import { loadAgentBytecodeModule } from "./modules/agent-gateway/daemon/agent-bytecode.loader";

type AgentDaemonVariant = {
  flavor: "electron" | "server";
  filename: string;
  bytes: number;
  sha256: string;
  node: string;
  v8: string;
  electron: string | null;
  platform: string;
  arch: string;
};

type AgentDaemonManifest = {
  protocolVersion: number;
  variants: AgentDaemonVariant[];
};

const ARTIFACT_DIR = join(__dirname, "assets", "agent-daemon");

const fail = (message: string): never => {
  console.error(`[agent-daemon-loader] ${message}`);
  process.exit(1);
};

const manifestPath = join(ARTIFACT_DIR, "agent-daemon.json");
if (!existsSync(manifestPath)) {
  fail(`缺少产物清单 ${manifestPath}，请先在 banban-client-api 运行 yarn build:agent`);
}

let manifest: AgentDaemonManifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AgentDaemonManifest;
} catch (error) {
  fail(`产物清单无法解析：${error instanceof Error ? error.message : String(error)}`);
}

if (manifest.protocolVersion !== AGENT_DAEMON_PROTOCOL_VERSION) {
  fail(`协议版本不兼容：产物 ${manifest.protocolVersion}，宿主 ${AGENT_DAEMON_PROTOCOL_VERSION}`);
}

const hostNode = process.versions.node;
const hostV8 = process.versions.v8;
const hostElectron = process.versions.electron ?? null;
const hostPlatform = process.platform;
const hostArch = process.arch;

const matchesHostRuntime = (item: AgentDaemonVariant): boolean => (
  item.platform === hostPlatform
  && item.arch === hostArch
  && (item.electron
    ? item.electron === hostElectron && item.v8 === hostV8
    : hostElectron === null && item.node === hostNode && item.v8 === hostV8)
);

const describeVariant = (item: AgentDaemonVariant): string => {
  const platform = `${item.platform || "?"}-${item.arch || "?"}`;
  return item.electron
    ? `electron ${item.electron} ${platform} (v8 ${item.v8}) → ${item.filename}`
    : `node ${item.node} ${platform} (v8 ${item.v8}) → ${item.filename}`;
};

const variant = (manifest.variants || []).find(matchesHostRuntime);
if (!variant) {
  const host = hostElectron
    ? `electron ${hostElectron} / v8 ${hostV8} / ${hostPlatform}-${hostArch}`
    : `node ${hostNode} / v8 ${hostV8} / ${hostPlatform}-${hostArch}`;
  const available = (manifest.variants || []).map(describeVariant).join("；") || "（空）";
  fail(`没有与当前运行时匹配的产物：当前 ${host}。清单可用变体：${available}。`
    + `请在对应平台的 banban-client-api 运行 yarn build:agent 并同步。`);
}

const artifactPath = join(ARTIFACT_DIR, variant.filename);
if (!existsSync(artifactPath)) fail(`缺少字节码产物 ${artifactPath}`);

const buffer = readFileSync(artifactPath);
const sha256 = createHash("sha256").update(buffer).digest("hex");
if (variant.sha256 && sha256 !== variant.sha256) {
  fail(`字节码哈希不匹配：清单 ${variant.sha256}，实际 ${sha256}`);
}

try {
  loadAgentBytecodeModule(buffer, artifactPath, module);
} catch (error) {
  fail(`字节码加载失败：${error instanceof Error ? (error.stack || error.message) : String(error)}`);
}