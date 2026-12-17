import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

const PLATFORM_TAGS: Record<string, string> = { win32: "win", darwin: "mac" };

export const resolveAgentArtifactPlatformTag = (
  platform: string = process.platform,
  arch: string = process.arch,
): string => `${PLATFORM_TAGS[platform] || platform}-${arch}`;

/**
 * 输出目录中的 agent 产物（jsc 字节码 + Rust Executor）只保留当前系统/架构的那份
 * （源目录中的其他平台文件不受影响），并按同样条件裁剪产物清单，避免安装包携带
 * 无法加载的 jsc / 其他平台的原生二进制。
 */
export const filterAgentDaemonArtifacts = (
  mainDir: string,
  platform: string = process.platform,
  arch: string = process.arch,
  desktop = false,
): void => {
  const artifactDir = join(mainDir, "assets", "agent-daemon");
  if (!existsSync(artifactDir)) return;
  const tag = resolveAgentArtifactPlatformTag(platform, arch);
  const broker = join(artifactDir, "broker");
  if (desktop && tag === "win-x64") {
    if (!existsSync(join(broker, "agent-daemon.json"))) throw new Error("缺少 Windows x64 Broker 清单");
    for (const name of readdirSync(artifactDir)) {
      if (/^(?:agent-executor-|quota-store-|electron-|node-)/.test(name) || name === "agent-daemon.json") {
        rmSync(join(artifactDir, name), { force: true });
      }
    }
    return;
  }
  if (existsSync(broker)) rmSync(broker, { recursive: true, force: true });
  for (const name of readdirSync(artifactDir)) {
    if (name.endsWith(".jsc")) {
      if (!name.endsWith(`-${tag}.jsc`)) rmSync(join(artifactDir, name), { force: true });
      continue;
    }
    if (name === `agent-executor-${tag}${platform === "win32" ? ".exe" : ""}`) {
      if (platform !== "win32") chmodSync(join(artifactDir, name), 0o755);
    } else if (name.endsWith(".node") || name.startsWith("agent-executor-")) {
      rmSync(join(artifactDir, name), { force: true });
    }
  }
  const manifestPath = join(artifactDir, "agent-daemon.json");
  if (!existsSync(manifestPath)) return;
  let variants = 0;
  let nativeVariants = 0;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      variants?: Array<{ platform?: string; arch?: string }>;
      nativeVariants?: Array<{ platform?: string; arch?: string }>;
    };
    const filtered = (manifest.variants || []).filter(item => item?.platform === platform && item?.arch === arch);
    const nextManifest: Record<string, unknown> = { ...manifest, variants: filtered };
    if (Array.isArray(manifest.nativeVariants)) {
      const filteredNative = manifest.nativeVariants.filter(item => item?.platform === platform && item?.arch === arch);
      nextManifest.nativeVariants = filteredNative;
      nativeVariants = filteredNative.length;
    }
    writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`);
    variants = filtered.length;
  } catch {
    // 清单损坏时保留原样，由运行时加载器给出明确错误。
    return;
  }
  if (!variants) {
    console.warn(`[agent-daemon] 缺少 ${tag} 的字节码产物：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent 并同步到当前仓库");
  }
  if (!nativeVariants) {
    console.warn(`[agent-daemon] 缺少 ${tag} 的原生模块产物（agent-executor）：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent 并同步到当前仓库");
  }
};
