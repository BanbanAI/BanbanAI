/**
 * Agent daemon 产物完整性检查（发布前置门禁）。
 * - 清单协议版本必须与宿主协议常量一致
 * - 每个变体文件存在、字节数与 sha256 与清单一致，文件名不得重复
 * - 构建输出中不得存在可直接替代 jsc 的 daemon 实现
 * 运行：yarn check:agent-daemon-artifacts
 */
import { createHash } from "crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { basename, join, resolve } from "path";

const repoRoot = resolve(__dirname, "../..");
const artifactDir = join(repoRoot, "src", "main", "assets", "agent-daemon");
const manifestPath = join(artifactDir, "agent-daemon.json");
const protocolPath = join(
  repoRoot,
  "src",
  "main",
  "modules",
  "agent-gateway",
  "daemon",
  "agent-daemon.protocol.ts",
);

type AgentDaemonVariant = {
  executorSha256?: string;
  flavor?: string;
  platform?: string;
  arch?: string;
  filename?: string;
  bytes?: number;
  sha256?: string;
};

type AgentDaemonNativeVariant = {
  name?: string;
  protocolVersion?: number;
  filename?: string;
  bytes?: number;
  sha256?: string;
  platform?: string;
  arch?: string;
  permitKid?: string;
  permitPublicKeyHex?: string;
};

type AgentDaemonManifest = {
  protocolVersion?: number;
  variants?: AgentDaemonVariant[];
  nativeVariants?: AgentDaemonNativeVariant[];
};

const REQUIRED_NATIVE_TARGETS = [
  "agent-executor:win32:x64",
  "agent-executor:linux:x64",
  "agent-executor:linux:arm64",
  "agent-executor:darwin:x64",
];

const nativePlatformTag = (platform: string): string => (
  platform === "win32" ? "win" : platform === "darwin" ? "mac" : platform
);

const failures: string[] = [];
const notes: string[] = [];

const fail = (message: string): void => {
  failures.push(message);
};

const readHostProtocolVersion = (): number | null => {
  try {
    const text = readFileSync(protocolPath, "utf8");
    const match = text.match(/AGENT_DAEMON_PROTOCOL_VERSION\s*=\s*(\d+)/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
};

const sha256Of = (file: string): string => (
  createHash("sha256").update(readFileSync(file)).digest("hex")
);

// 构建输出里若重新出现 daemon 实现入口，等价于把执行域搬回开源仓。
const scanForDaemonImplementation = (dir: string, depth: number): void => {
  if (depth < 0 || !existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      scanForDaemonImplementation(fullPath, depth - 1);
      continue;
    }
    if (basename(entry.name) === "agent-daemon.js") {
      fail(`构建产物中出现 daemon 实现：${fullPath}`);
    }
  }
};

const checkManifest = (): void => {
  if (!existsSync(manifestPath)) {
    fail(`缺少产物清单：${manifestPath}（请先在 banban-client-api 运行 yarn build:agent）`);
    return;
  }
  let manifest: AgentDaemonManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AgentDaemonManifest;
  } catch (error) {
    fail(`产物清单无法解析：${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  const hostProtocolVersion = readHostProtocolVersion();
  if (hostProtocolVersion === null) {
    fail("无法从协议源码读取 AGENT_DAEMON_PROTOCOL_VERSION");
  } else if (manifest.protocolVersion !== hostProtocolVersion) {
    fail(`协议版本不一致：清单 ${manifest.protocolVersion}，宿主 ${hostProtocolVersion}`);
  }

  const variants = Array.isArray(manifest.variants) ? manifest.variants : [];
  if (!variants.length) {
    fail("产物清单不含任何变体");
    return;
  }
  const seen = new Set<string>();
  for (const variant of variants) {
    const filename = String(variant?.filename || "");
    if (manifest.protocolVersion === hostProtocolVersion && !(manifest.nativeVariants || []).some(n =>
      n.platform === variant.platform && n.arch === variant.arch && n.sha256 && n.sha256 === variant.executorSha256)) {
      fail(`变体的 Executor 摘要不匹配：${filename}`);
    }
    if (!filename) {
      fail("变体缺少 filename");
      continue;
    }
    if (seen.has(filename)) {
      fail(`变体文件名重复：${filename}`);
      continue;
    }
    seen.add(filename);
    const filePath = join(artifactDir, filename);
    if (!existsSync(filePath)) {
      fail(`缺少变体文件：${filename}`);
      continue;
    }
    const bytes = statSync(filePath).size;
    if (Number(variant.bytes) !== bytes) {
      fail(`变体大小不一致：${filename} 清单 ${variant.bytes} 实际 ${bytes}`);
    }
    if (String(variant.sha256) !== sha256Of(filePath)) {
      fail(`变体哈希不一致：${filename}`);
    }
  }
  notes.push(`已校验 ${variants.length} 个变体，协议版本 v${manifest.protocolVersion}`);

  // 原生模块变体（agent-executor）：四目标全覆盖，文件名/大小/哈希与清单一致。
  const nativeVariants = Array.isArray(manifest.nativeVariants) ? manifest.nativeVariants : [];
  if (!nativeVariants.length) {
    fail("产物清单不含任何原生模块变体（nativeVariants，需在 banban-client-api 重新运行 yarn build:agent）");
  }
  const seenNative = new Set<string>();
  const missingNativeTargets = new Set(REQUIRED_NATIVE_TARGETS);
  for (const nativeVariant of nativeVariants) {
    const name = String(nativeVariant?.name || "");
    const platform = String(nativeVariant?.platform || "");
    const arch = String(nativeVariant?.arch || "");
    const filename = String(nativeVariant?.filename || "");
    if (name !== "agent-executor") {
      fail(`未知原生模块：${name || "（空）"}`);
      continue;
    }
    if (nativeVariant.protocolVersion !== hostProtocolVersion) fail(`Executor 协议不一致：${filename}`);
    if (!platform || !arch) {
      fail("原生变体缺少 platform/arch");
      continue;
    }
    if (!filename) {
      fail("原生变体缺少 filename");
      continue;
    }
    const expectedSuffix = `agent-executor-${nativePlatformTag(platform)}-${arch}${platform === "win32" ? ".exe" : ""}`;
    if (filename !== expectedSuffix) {
      fail(`原生变体文件名与平台不一致：${filename} 应以 ${expectedSuffix} 结尾`);
    }
    const identity = `${name}:${platform}:${arch}`;
    if (seenNative.has(identity)) {
      fail(`原生变体重复：${identity}`);
      continue;
    }
    seenNative.add(identity);
    missingNativeTargets.delete(identity);
    const filePath = join(artifactDir, filename);
    if (!existsSync(filePath)) {
      fail(`缺少原生变体文件：${filename}`);
      continue;
    }
    const bytes = statSync(filePath).size;
    if (Number(nativeVariant.bytes) !== bytes) {
      fail(`原生变体大小不一致：${filename} 清单 ${nativeVariant.bytes} 实际 ${bytes}`);
    }
    if (!nativeVariant.sha256 || String(nativeVariant.sha256) !== sha256Of(filePath)) {
      fail(`原生变体哈希不一致：${filename}`);
    }
  }
  for (const target of new Set(variants.map(v => `agent-executor:${v.platform}:${v.arch}`))) {
    if (!seenNative.has(target)) missingNativeTargets.add(target);
  }
  if (missingNativeTargets.size) {
    fail(`缺少原生变体：${Array.from(missingNativeTargets).join("、")}`);
  }
  if (nativeVariants.length) {
    notes.push(`已校验 ${nativeVariants.length} 个原生变体（${seenNative.size} 个目标）`);
  }
};

const REQUIRED_BROKER_TARGETS = [
  "win32:x64",
  "linux:x64",
  "linux:arm64",
  "darwin:x64",
];
const REQUIRED_BROKER_SERVER_TARGETS = ["linux:x64", "linux:arm64"];

const checkBroker = (desktopWinOnly: boolean): void => {
  const dir = join(artifactDir, "broker");
  try {
    const manifestPath = join(dir, "agent-daemon.json");
    if (!existsSync(manifestPath)) throw new Error("缺少 Broker 产物清单：assets/agent-daemon/broker/agent-daemon.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const protocolText = readFileSync(protocolPath, "utf8");
    const version = Number(protocolText.match(/AGENT_BROKER_PROTOCOL_VERSION\s*=\s*(\d+)/)?.[1]);
    const hostElectron = require("electron/package.json").version;
    if (manifest.protocolVersion !== version) {
      throw new Error(`Broker 协议版本不一致：清单 ${manifest.protocolVersion}，宿主 ${version}`);
    }
    const natives = Array.isArray(manifest.nativeVariants) ? manifest.nativeVariants : [];
    const variants = Array.isArray(manifest.variants) ? manifest.variants : [];
    if (!natives.length || !variants.length) throw new Error("Broker 产物清单缺少变体");
    const nativeByTarget = new Map<string, any>();
    for (const native of natives) {
      const platform = String(native?.platform || "");
      const arch = String(native?.arch || "");
      const filename = String(native?.filename || "");
      const expected = `banban-quota-broker-${nativePlatformTag(platform)}-${arch}${platform === "win32" ? ".exe" : ""}`;
      if (native?.name !== "banban-quota-broker" || native?.protocolVersion !== version || !platform || !arch || filename !== expected) {
        throw new Error(`无效的 Broker 原生变体：${filename || "（空）"}`);
      }
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(native.permitKid || ""))
        || !/^[0-9a-f]{64}$/.test(String(native.permitPublicKeyHex || ""))) {
        throw new Error(`Broker 原生变体缺少 permit 公钥元数据：${filename}`);
      }
      const fullPath = join(dir, filename);
      if (!existsSync(fullPath)) throw new Error(`缺少 Broker 原生产物：${filename}`);
      const bytes = statSync(fullPath).size;
      if (Number(native.bytes) !== bytes || String(native.sha256) !== sha256Of(fullPath)) {
        throw new Error(`Broker 原生产物大小或哈希不一致：${filename}`);
      }
      nativeByTarget.set(`${platform}:${arch}`, native);
    }
    const variantKeys = new Set<string>();
    const coveredElectron = new Set<string>();
    const coveredServer = new Set<string>();
    for (const variant of variants) {
      const platform = String(variant?.platform || "");
      const arch = String(variant?.arch || "");
      const filename = String(variant?.filename || "");
      if (!filename || !platform || !arch) throw new Error("Broker 变体缺少平台/架构/文件名");
      const fullPath = join(dir, filename);
      if (!existsSync(fullPath)) throw new Error(`缺少 Broker 变体文件：${filename}`);
      const native = nativeByTarget.get(`${platform}:${arch}`);
      if (!native || variant.executorSha256 !== native.sha256) {
        throw new Error(`Broker 变体与原生模块摘要不匹配：${filename}`);
      }
      if (Number(variant.bytes) !== statSync(fullPath).size || String(variant.sha256) !== sha256Of(fullPath)) {
        throw new Error(`Broker 变体大小或哈希不一致：${filename}`);
      }
      if (variant.flavor === "electron") {
        if (variant.electron !== hostElectron) {
          throw new Error(`Broker Electron 版本不一致：${filename}（${variant.electron} ≠ ${hostElectron}）`);
        }
        coveredElectron.add(`${platform}:${arch}`);
      } else if (variant.flavor === "server") {
        if (variant.electron !== null) throw new Error(`Broker server 变体不应绑定 Electron：${filename}`);
        coveredServer.add(`${platform}:${arch}`);
      } else {
        throw new Error(`Broker 变体 flavor 无效：${filename}`);
      }
      const key = `${variant.flavor}|${platform}|${arch}|${variant.node}|${variant.electron}|${filename}`;
      if (variantKeys.has(key)) throw new Error(`Broker 变体重复：${filename}`);
      variantKeys.add(key);
    }
    const requiredTargets = desktopWinOnly ? ["win32:x64"] : REQUIRED_BROKER_TARGETS;
    for (const target of requiredTargets) {
      if (!nativeByTarget.has(target)) fail(`缺少 Broker 原生变体：${target}`);
      if (!coveredElectron.has(target)) fail(`缺少 Broker 桌面（Electron）变体：${target}`);
    }
    if (!desktopWinOnly) {
      for (const target of REQUIRED_BROKER_SERVER_TARGETS) {
        if (!coveredServer.has(target)) fail(`缺少 Broker 无桌面（server）变体：${target}`);
      }
    }
    notes.push(`已校验 Broker v${version}：${natives.length} 个原生变体、${variants.length} 个字节码变体（Electron ${hostElectron}）`);
  } catch (error) { fail(`Broker 校验失败：${error instanceof Error ? error.message : String(error)}`); }
};

const main = (): void => {
  const desktopWinOnly = process.argv.includes("--desktop-win-x64");
  checkBroker(desktopWinOnly);
  if (!desktopWinOnly) checkManifest();
  scanForDaemonImplementation(join(repoRoot, "dist", "main"), 6);
  scanForDaemonImplementation(join(repoRoot, "dist", "server", "main"), 6);

  for (const note of notes) console.log(`  INFO  ${note}`);
  if (failures.length) {
    for (const failure of failures) console.error(`  FAIL  ${failure}`);
    console.error(`\nAGENT DAEMON ARTIFACTS: ${failures.length} failed`);
    process.exit(1);
  }
  console.log("\nAGENT DAEMON ARTIFACTS: OK");
};

main();
