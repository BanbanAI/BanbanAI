import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

const PLATFORM_TAGS: Record<string, string> = { win32: "win", darwin: "mac" };

export const resolveAgentArtifactPlatformTag = (
  platform: string = process.platform,
  arch: string = process.arch,
): string => `${PLATFORM_TAGS[platform] || platform}-${arch}`;

/**
 * 输出目录中的 agent 字节码只保留当前系统/架构的产物（源目录中的其他平台文件不受影响），
 * 并按同样条件裁剪产物清单，避免安装包携带无法加载的 jsc。
 */
export const filterAgentDaemonArtifacts = (
  mainDir: string,
  platform: string = process.platform,
  arch: string = process.arch,
): void => {
  const artifactDir = join(mainDir, "assets", "agent-daemon");
  if (!existsSync(artifactDir)) return;
  const tag = resolveAgentArtifactPlatformTag(platform, arch);
  for (const name of readdirSync(artifactDir)) {
    if (!name.endsWith(".jsc")) continue;
    if (name.endsWith(`-${tag}.jsc`)) continue;
    rmSync(join(artifactDir, name), { force: true });
  }
  const manifestPath = join(artifactDir, "agent-daemon.json");
  if (!existsSync(manifestPath)) return;
  let variants = 0;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      variants?: Array<{ platform?: string; arch?: string }>;
    };
    const filtered = (manifest.variants || []).filter(item => item?.platform === platform && item?.arch === arch);
    writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, variants: filtered }, null, 2)}\n`);
    variants = filtered.length;
  } catch {
    // 清单损坏时保留原样，由运行时加载器给出明确错误。
    return;
  }
  if (!variants) {
    console.warn(`[agent-daemon] 缺少 ${tag} 的字节码产物：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent 并同步到当前仓库");
  }
};
