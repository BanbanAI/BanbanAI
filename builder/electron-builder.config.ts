/**
 * @type {import('electron-builder').Configuration}
 * @see https://www.electron.build/configuration/configuration
 */
import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { Configuration } from "electron-builder";
import { join } from "path";

export type OEMConfig = {
  appId: string,
  productName: string,
  resourceDir: string,
  fileAssociations?: any[]
}

export type BuilderConfig = {
  lang: string,
  appDir: string,
  appId: string,
  appIdSuffix: string,
  copyright?: string,
  oemId?: string,
  resourceDir?: string,
  productName?: string,
  executableName?: string,
  fileAssociations?: any[],
  license?: string,
  flavor: 'main' | 'viewer',
  is32bit: boolean,
  packageDir: string,
  releaseInfo?: {
    add: string[],
    fix: string[],
    opt: string[],
  },
  version: string,
}

const getArmArchSuffix = () => {
  return process.platform === 'linux' && process.arch.startsWith('arm') ? `-${process.arch}` : '';
}

const getFileAssociationIcon = (resourceDir: string) => {
  const extension = process.platform === "win32" ? "ico" : process.platform === "darwin" ? "icns" : "png";
  return join(resourceDir, "ext", `bb.${extension}`);
};

const hasDeveloperIdCertificate = () => {
  const result = spawnSync("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"], {
    encoding: "utf8",
  });
  return result.status === 0 && String(result.stdout).includes("Developer ID Application");
};

const isPython3 = (executable: string) => spawnSync(
  executable,
  ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 6) else 1)"],
  { encoding: "utf8" },
).status === 0;

// dmg-builder 的脚本需要 Python 3；找不到 python3 时它会静默回退到 `python`，
// 而 macOS 上的 /usr/bin/python 可能是 Python 2，会报 f-string SyntaxError。
const ensureMacDmgPython = () => {
  if (process.platform !== "darwin") return;
  if (process.env.PYTHON_PATH) {
    if (!isPython3(process.env.PYTHON_PATH)) {
      throw new Error(`PYTHON_PATH 不是可用的 Python 3（需要 3.6+）：${process.env.PYTHON_PATH}`);
    }
    return;
  }
  const python3 = ["python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"]
    .find(candidate => isPython3(candidate));
  if (!python3) {
    throw new Error("未找到 Python 3，无法构建 dmg：请先安装 Python 3（xcode-select --install 或 brew install python3）。");
  }
  process.env.PYTHON_PATH = python3;
};

export const electronBuilderConfig = (config: BuilderConfig): Configuration => {
  ensureMacDmgPython();
  const resourceDir = config.resourceDir ? config.resourceDir: "builder/resource/";
  const appId = (config.appId || "work.banban") + (config.appIdSuffix || "");
  const dmgIcon = join(resourceDir, "dmg/dmg-icon.icns");
  const dmgBackground = join(resourceDir, "dmg/zh-CN/dmg-bg.png");
  const armArchSuffix = getArmArchSuffix();
  return {
    appId,
    productName: config.productName,
    copyright: config.copyright,
    directories: {
      output: config.packageDir,
      app: config.appDir,
      buildResources: join(resourceDir, "license", config.lang),
    },
    npmRebuild: false,
    buildDependenciesFromSource: true,
    electronDist: join(process.cwd(), "node_modules/electron/dist"),
    electronFuses: {
      // broker 通过 ELECTRON_RUN_AS_NODE=1 复用宿主 exe 拉起 worker，禁用该 fuse 会导致 worker 无法启动。
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
    disableSanityCheckAsar: true,
    files: [
      "**/*",
    ],
    // 原生模块无法从 asar 内 dlopen，必须解包到 app.asar.unpacked。
    asarUnpack: [
      "**/assets/agent-daemon/agent-executor-*",
      "**/assets/agent-daemon/broker/banban-quota-broker-*",
    ],
    fileAssociations: config.fileAssociations || [
      {
        ext: "bb",
        description: "斑斑低代码应用文件",
        icon: getFileAssociationIcon(resourceDir),
        role: "Viewer",
      },
    ],
    win: {
      executableName: config.executableName,
      target: [
        {
          target: "nsis",
          arch: config.is32bit ? ['ia32'] : ['x64']
        }
      ],
      icon: join(resourceDir, "icon/ic_launcher.ico"),
      verifyUpdateCodeSignature: false,
    },
    nsis: {
      artifactName: config.is32bit ? "${productName}-${version}(32位).${ext}" : "${productName}-${version}.${ext}",
      oneClick: false,
      perMachine: false,
      allowElevation: true,
      packElevateHelper: true,
      allowToChangeInstallationDirectory: true,
      menuCategory: config.productName,
      createStartMenuShortcut: true,
      license: config.license || join(resourceDir, "license", config.lang, `license_${config.lang.replace(/\-/g, "_")}.txt`),
      installerIcon: join(resourceDir, "nsis/icon_install.ico"),
      uninstallerIcon: join(resourceDir, "nsis/icon_uninstall.ico"),
      installerSidebar: join(resourceDir, "nsis/side_install.bmp"),
      uninstallerSidebar: join(resourceDir, "nsis/side_uninstall.bmp"),
      include: join(resourceDir, "nsis/installer.nsh"),
      installerLanguages: [
        config.lang
      ],
      warningsAsErrors: false,
      createDesktopShortcut: true,
    },
    linux: {
      executableName: config.executableName,
      target: [
        "appImage", "deb", "rpm"
      ],
      maintainer: "多算科技",
      artifactName: armArchSuffix ? `${"${productName}"}${armArchSuffix}-${"${version}"}.${"${ext}"}` : "${productName}-${version}.${ext}",
      icon: join(resourceDir, "icon/ic_launcher.icns"),
      category: "Utility",
      synopsis: "私有化部署的低代码平台",
      description: "斑斑低代码是一款面向中小企业的低代码数字化应用搭建平台，致力于提供“真免费、零门槛”的数字化转型解决方案，帮助企业零成本构建安全、高效、可拓展的业务系统，轻松开启数字化转型。"
    },
    rpm: {
      // electron-builder 默认用 --rpm-compression xzmt（_binary_payload w9T.xzdio），
      // xz -9 多线程每线程约 700MB 内存，内存较小的 ARM 机器上 rpmbuild 会直接失败。
      fpm: ["--rpm-compression-level", "6"]
    },
    mac: {
      // executableName: config.executableName,
      artifactName: "${productName}-${version}.${ext}",
      target: [
        "dmg",
        "zip"
      ],
      icon: join(resourceDir, "icon/ic_launcher.icns"),
      category: "public.app-category.developer-tools",
      bundleVersion: "",
      electronLanguages: [
        "zh_CN"
      ],
      extraResources: {
        "from": join(resourceDir, "mac/resources")
      },
      hardenedRuntime: true,
      gatekeeperAssess: false,
      // 执行器/额度管理器在生成 Agent 字节码前已签名，重复签名会改变绑定的摘要。
      signIgnore: [
        "/Contents/Resources/app\\.asar\\.unpacked/main/assets/agent-daemon/agent-executor-mac-(x64|arm64)$",
        "/Contents/Resources/app\\.asar\\.unpacked/main/assets/agent-daemon/broker/banban-quota-broker-mac-(x64|arm64)$",
      ],
      entitlements: join(resourceDir, "mac/entitlements.mac.plist"),
      entitlementsInherit: join(resourceDir, "mac/entitlements.mac.plist")
    },
    dmg: {
      icon: dmgIcon,
      background: dmgBackground,
      contents: [
        {
          x: 180,
          y: 210,
          type: "file"
        },
        {
          x: 420,
          y: 210,
          type: "link",
          name: "应用程序",
          path: "/Applications"
        }
      ],
      window: {
        x: 200,
        y: 300,
        width: 600,
        height: 420
      },
      sign: false
    },
    beforePack: async (context) => {
      console.log("beforePack");
      if (context.electronPlatformName === "darwin") {
        const agentDir = join(config.appDir, "main/assets/agent-daemon");
        const executor = join(agentDir, `agent-executor-mac-${process.arch}`);
        if (!existsSync(executor)) {
          throw new Error("缺少 Mac Agent 执行器，请先在对应架构的 Mac 构建并同步 Agent 产物。");
        }
        const manifestPath = join(agentDir, "agent-daemon.json");
        if (!existsSync(manifestPath)) throw new Error("缺少 Mac Agent 产物清单，请重新构建并同步 Agent 产物。");
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        const native = manifest.nativeVariants?.find(item => item.name === "agent-executor"
          && item.platform === "darwin" && item.arch === process.arch);
        const variant = manifest.variants?.find(item => item.flavor === "electron"
          && item.platform === "darwin" && item.arch === process.arch);
        const actual = readFileSync(executor);
        const digest = createHash("sha256").update(actual).digest("hex");
        if (!native || !variant || !existsSync(join(agentDir, variant.filename))
          || native.bytes !== actual.length || native.sha256 !== digest || variant.executorSha256 !== digest) {
          throw new Error("Mac Agent 清单与执行器不匹配，请重新构建并同步完整 Agent 产物。");
        }
        const result = spawnSync("/usr/bin/codesign", ["--verify", "--strict", executor], { encoding: "utf8" });
        if (result.status !== 0) {
          throw new Error(`Mac Agent 执行器未正确签名，请重新构建并同步 Agent 产物：${result.stderr || result.error || ""}`);
        }
        const brokerDir = join(agentDir, "broker");
        const brokerManifestPath = join(brokerDir, "agent-daemon.json");
        if (!existsSync(brokerManifestPath)) {
          throw new Error("缺少 Mac Broker 清单，请先在对应架构的 Mac 构建并同步 Broker 产物。");
        }
        const brokerManifest = JSON.parse(readFileSync(brokerManifestPath, "utf8"));
        const brokerNative = brokerManifest.nativeVariants?.find((item: any) => item.name === "banban-quota-broker"
          && item.platform === "darwin" && item.arch === process.arch);
        const brokerVariant = brokerManifest.variants?.find((item: any) => item.flavor === "electron"
          && item.platform === "darwin" && item.arch === process.arch);
        const brokerPath = join(brokerDir, `banban-quota-broker-mac-${process.arch}`);
        if (!brokerNative || !brokerVariant || !existsSync(brokerPath)) {
          throw new Error("Mac Broker 清单与产物不匹配，请重新构建并同步完整 Broker 产物。");
        }
        const brokerBytes = readFileSync(brokerPath);
        const brokerDigest = createHash("sha256").update(brokerBytes).digest("hex");
        if (brokerNative.bytes !== brokerBytes.length || brokerNative.sha256 !== brokerDigest
          || brokerVariant.executorSha256 !== brokerDigest || !existsSync(join(brokerDir, brokerVariant.filename))) {
          throw new Error("Mac Broker 清单与产物不匹配，请重新构建并同步完整 Broker 产物。");
        }
        const brokerSign = spawnSync("/usr/bin/codesign", ["--verify", "--strict", brokerPath], { encoding: "utf8" });
        if (brokerSign.status !== 0) {
          throw new Error(`Mac 额度管理器未正确签名，请重新构建并同步 Broker 产物：${brokerSign.stderr || brokerSign.error || ""}`);
        }
      }
    },
    afterSign: async (context) => {
      console.log("afterSign");
      //公证notarizing
      if (context.electronPlatformName === "darwin") {
        if (!hasDeveloperIdCertificate()) {
          console.log("未检测到 Developer ID 证书，跳过签名校验与公证（产物未签名/未公证，仅供本地使用）");
          return;
        }
        const executor = join("main/assets/agent-daemon", `agent-executor-mac-${process.arch}`);
        const original = join(config.appDir, executor);
        if (existsSync(original)) {
          const appPath = join(context.appOutDir, `${context.packager.appInfo.productName}.app`);
          const packaged = join(appPath, "Contents/Resources/app.asar.unpacked", executor);
          if (!existsSync(packaged) || !readFileSync(original).equals(readFileSync(packaged))) {
            throw new Error("Mac Agent 执行器在打包签名后发生变化，无法通过完整性校验。");
          }
          const signingTeam = (file: string) => {
            const result = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=4", file], { encoding: "utf8" });
            if (result.status !== 0) throw new Error(`无法读取 Mac 签名信息：${result.stderr || result.error || ""}`);
            return String(result.stderr).match(/^TeamIdentifier=(.+)$/m)?.[1]?.trim();
          };
          const appTeam = signingTeam(appPath);
          const executorTeam = signingTeam(packaged);
          if (!appTeam || !executorTeam || appTeam !== executorTeam) {
            throw new Error(`Mac Agent 执行器和应用的签名团队不一致（应用：${appTeam || "未知"}，执行器：${executorTeam || "未知"}），请使用相同证书重新构建 Agent。`);
          }
        }
        const { notarize } = await import("@electron/notarize");
        const options = {
          tool: "notarytool",
          appPath: join(context.appOutDir, context.packager.appInfo.productName+".app"),
          keychainProfile: "NOTARY_BANBAN",   // 改成本机的 keychain profile 名称
        };
        console.log("notarize", options);
        return await notarize(options as any);
      }
    },
    afterAllArtifactBuild: async () => {
      console.log("afterAllArtifactBuild");
      return null;
    },
  };
};
