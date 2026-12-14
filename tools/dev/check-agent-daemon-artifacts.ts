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
  flavor?: string;
  filename?: string;
  bytes?: number;
  sha256?: string;
};

type AgentDaemonManifest = {
  protocolVersion?: number;
  variants?: AgentDaemonVariant[];
};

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
    if (variant.sha256 && String(variant.sha256) !== sha256Of(filePath)) {
      fail(`变体哈希不一致：${filename}`);
    }
  }
  notes.push(`已校验 ${variants.length} 个变体，协议版本 v${manifest.protocolVersion}`);
};

const main = (): void => {
  checkManifest();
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
