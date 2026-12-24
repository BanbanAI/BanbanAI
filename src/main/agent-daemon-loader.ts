import { createHash, randomUUID } from "crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { basename, join, sep } from "path";
import { AGENT_BROKER_PROTOCOL_VERSION, AGENT_DAEMON_PROTOCOL_VERSION } from "./modules/agent-gateway/daemon/agent-daemon.protocol";
import { loadAgentBytecodeModule } from "./modules/agent-gateway/daemon/agent-bytecode.loader";
import { getRuntime } from "./runtime";

type AgentDaemonVariant = {
  flavor: "electron" | "server";
  filename: string;
  bytes: number;
  sha256: string;
  executorSha256: string;
  node: string;
  v8: string;
  electron: string | null;
  platform: string;
  arch: string;
};

type AgentDaemonNativeVariant = {
  name: string;
  filename: string;
  bytes: number;
  sha256: string;
  protocolVersion: number;
  platform: string;
  arch: string;
};

type AgentDaemonManifest = {
  protocolVersion: number;
  variants: AgentDaemonVariant[];
  nativeVariants?: AgentDaemonNativeVariant[];
};

const broker = Boolean(process.env.BANBAN_BROKER_SESSION);
const protocol = broker ? AGENT_BROKER_PROTOCOL_VERSION : AGENT_DAEMON_PROTOCOL_VERSION;
const nativeName = broker ? "banban-quota-broker" : "agent-executor";
const ARTIFACT_DIR = join(__dirname, "assets", "agent-daemon", broker ? "broker" : "");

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

if (manifest.protocolVersion !== protocol) {
  fail(`协议版本不兼容：产物 ${manifest.protocolVersion}，宿主 ${protocol}`);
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
if (sha256 !== variant.sha256 || buffer.length !== variant.bytes) {
  fail(`字节码哈希不匹配：清单 ${variant.sha256}，实际 ${sha256}`);
}

// Electron 打包后从 app.asar.unpacked 启动原生模块。
const resolveUnpackedArtifactPath = (filePath: string): string => {
  const asarSegment = `${sep}app.asar${sep}`;
  return filePath.includes(asarSegment)
    ? filePath.replace(asarSegment, `${sep}app.asar.unpacked${sep}`)
    : filePath;
};

const nativeVariant = (manifest.nativeVariants || []).find((item: AgentDaemonNativeVariant): boolean => (
  item
  && item.name === nativeName
  && item.protocolVersion === protocol
  && item.platform === hostPlatform
  && item.arch === hostArch
));
if (!nativeVariant) {
  fail(`产物清单缺少 ${hostPlatform}-${hostArch} 的原生模块（${nativeName}）。`
    + `请在对应平台的 banban-client-api 运行 yarn build:agent 并同步。`);
}
const nativePath = resolveUnpackedArtifactPath(join(ARTIFACT_DIR, nativeVariant.filename));
if (!existsSync(nativePath)) fail(`缺少原生模块产物 ${nativePath}`);
const nativeBuffer = readFileSync(nativePath);
const nativeSha256 = createHash("sha256").update(nativeBuffer).digest("hex");
if (nativeSha256 !== variant.executorSha256 || nativeSha256 !== nativeVariant.sha256 || nativeBuffer.length !== nativeVariant.bytes) {
  fail(`原生模块哈希不匹配：清单 ${nativeVariant.sha256}，实际 ${nativeSha256}`);
}

// pkg 的快照可读，但操作系统不能直接执行其中的文件。
const preparePkgExecutor = (): string => {
  const dir = join(getRuntime().getUserDataPath(), ".agent-daemon", nativeSha256.slice(0, 16));
  const target = join(dir, basename(nativePath));
  const canReuse = (): boolean => {
    const stat = lstatSync(target, { throwIfNoEntry: false });
    return !!stat?.isFile() && stat.size === nativeBuffer.length
      && (hostPlatform === "win32" || (stat.mode & 0o100) !== 0)
      && readFileSync(target).equals(nativeBuffer);
  };
  if (canReuse()) return target;

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, nativeBuffer, { flag: "wx", mode: 0o700 });
    if (hostPlatform !== "win32") chmodSync(temp, 0o755);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    // 并发启动时，另一个进程可能已经写入并启动了同一执行器。
    if (!canReuse()) throw error;
  }
  return target;
};

// JSC 在启动前再核对构建时绑定的可执行文件摘要。
if (!broker) {
  try {
    process.env.BANBAN_AGENT_EXECUTOR = (process as NodeJS.Process & { pkg?: unknown }).pkg
      ? preparePkgExecutor()
      : nativePath;
  } catch (error) {
    fail(`无法准备 Agent 执行器：${error instanceof Error ? error.message : String(error)}`);
  }
}

try {
  loadAgentBytecodeModule(buffer, artifactPath, module);
} catch (error) {
  fail(`字节码加载失败：${error instanceof Error ? (error.stack || error.message) : String(error)}`);
}