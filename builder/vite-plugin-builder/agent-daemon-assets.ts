import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

const PLATFORM_TAGS: Record<string, string> = { win32: "win", darwin: "mac" };

export const resolveAgentArtifactPlatformTag = (
  platform: string = process.platform,
  arch: string = process.arch,
): string => `${PLATFORM_TAGS[platform] || platform}-${arch}`;

const brokerNativeFilename = (platform: string, arch: string): string => (
  `banban-quota-broker-${resolveAgentArtifactPlatformTag(platform, arch)}${platform === "win32" ? ".exe" : ""}`
);

/**
 * 输出目录中的 agent 产物（jsc 字节码 + 原生模块）只保留当前系统/架构的那份
 * （源目录中的其他平台文件不受影响），并按同样条件裁剪产物清单。
 * 桌面与无桌面形态统一使用闭源 broker：broker 目录按当前平台/架构裁剪，缺少时直接阻止打包。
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
  const filterManifest = (dir: string, flavor: "electron" | "server" | null): { variants: number; native: number } => {
    const manifestPath = join(dir, "agent-daemon.json");
    if (!existsSync(manifestPath)) return { variants: 0, native: 0 };
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        variants?: Array<{ platform?: string; arch?: string; flavor?: string }>;
        nativeVariants?: Array<{ platform?: string; arch?: string; filename?: string }>;
      };
      const filtered = (manifest.variants || []).filter(item => item?.platform === platform
        && item?.arch === arch
        && (flavor === null || (item as { flavor?: string }).flavor === flavor));
      const nextManifest: Record<string, unknown> = { ...manifest, variants: filtered };
      let nativeCount = 0;
      if (Array.isArray(manifest.nativeVariants)) {
        const filteredNative = manifest.nativeVariants.filter(item => item?.platform === platform && item?.arch === arch);
        nextManifest.nativeVariants = filteredNative;
        nativeCount = filteredNative.length;
      }
      writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`);
      return { variants: filtered.length, native: nativeCount };
    } catch {
      // 清单损坏时保留原样，由运行时加载器给出明确错误。
      return { variants: 0, native: 0 };
    }
  };

  // 主产物（非 broker 路径）继续按平台裁剪，仅保留构建/调试与校验用途。
  for (const name of readdirSync(artifactDir)) {
    if (name.endsWith(".jsc") || name.endsWith(".jsc.meta.json")) {
      if (!name.startsWith(`electron-`) && !name.startsWith(`node-`)) continue;
      if (!name.endsWith(`-${tag}.jsc`) && !name.endsWith(`-${tag}.jsc.meta.json`)) {
        rmSync(join(artifactDir, name), { force: true });
      }
      continue;
    }
    if (name.startsWith("agent-executor-")) {
      const expected = `agent-executor-${tag}${platform === "win32" ? ".exe" : ""}`;
      if (name === expected) {
        if (platform !== "win32") chmodSync(join(artifactDir, name), 0o755);
      } else if (name !== `${expected}.sig`) {
        rmSync(join(artifactDir, name), { force: true });
      }
      continue;
    }
    if (name.endsWith(".node") || name.startsWith("quota-store-")) {
      rmSync(join(artifactDir, name), { force: true });
    }
  }
  const mainFiltered = filterManifest(artifactDir, null);
  if (!mainFiltered.variants) {
    console.warn(`[agent-daemon] 缺少 ${tag} 的字节码产物：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent 并同步到当前仓库");
  }

  // 闭源 broker 为唯一额度权威：桌面与无桌面形态都必须具备当前平台/架构的 broker 清单与产物。
  if (!existsSync(join(broker, "agent-daemon.json"))) {
    throw new Error(`缺少 ${tag} 的 Broker 清单（assets/agent-daemon/broker/agent-daemon.json）：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent:broker 并同步到当前仓库");
  }
  const flavor: "electron" | "server" = desktop ? "electron" : "server";
  const brokerFiltered = filterManifest(broker, flavor);
  if (!brokerFiltered.variants || !brokerFiltered.native) {
    throw new Error(`缺少 ${tag} 的 ${flavor} Broker 产物：`
      + "请在对应平台的 banban-client-api 运行 yarn build:agent:broker 并同步到当前仓库");
  }
  for (const name of readdirSync(broker)) {
    if (name === "agent-daemon.json") continue;
    if (name.endsWith(".jsc") || name.endsWith(".jsc.meta.json")) {
      if (!name.endsWith(`-${tag}.jsc`) && !name.endsWith(`-${tag}.jsc.meta.json`)) {
        rmSync(join(broker, name), { force: true });
      }
      continue;
    }
    const expectedBroker = brokerNativeFilename(platform, arch);
    if (name === expectedBroker) {
      if (platform !== "win32") chmodSync(join(broker, name), 0o755);
    } else if (name !== `${expectedBroker}.sig`) {
      if (name.startsWith("banban-quota-broker-")) rmSync(join(broker, name), { force: true });
    }
  }
};
