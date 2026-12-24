import { spawnSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { patchBetterSqlite3LinuxGlibc } from "./patch-better-sqlite3-glibc";

const projectRoot = resolve(__dirname, "../..");
const packageDir = join(projectRoot, "node_modules", "better-sqlite3");
const releaseDir = join(packageDir, "build", "Release");
const nodeBinding = join(releaseDir, "better_sqlite3.node");
const electronBinding = join(releaseDir, "better_sqlite3.electron.node");

const dev = process.argv.includes("--dev");

function checkElectronSqlite() {
  const result = spawnSync(require("electron"), ["-e", "new (require('better-sqlite3'))(':memory:').close()"], {
    cwd: projectRoot,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return result;
}

if (existsSync(nodeBinding)) {
  patchBetterSqlite3LinuxGlibc(nodeBinding);
}
if (existsSync(electronBinding)) {
  patchBetterSqlite3LinuxGlibc(electronBinding);
}

if (dev) {
  const dbType = require("../../src/main/config").serverConfig.db?.type;
  if (dbType && dbType !== "sqlite") process.exit(0);
  if (checkElectronSqlite().status === 0) process.exit(0);
} else if (existsSync(electronBinding)) {
  process.exit(0);
}

// node-gyp rebuild 会清空整个 build 目录，不能把 Node 版备份放在其中。
const nodeBackup = existsSync(nodeBinding) ? readFileSync(nodeBinding) : null;
console.log("正在为 Electron 准备 better-sqlite3 原生模块…");
try {
  const electronRebuild = require.resolve("@electron/rebuild/lib/cli.js");
  const result = spawnSync(process.execPath, [electronRebuild, "--module-dir", ".", "--force", "--only", "better-sqlite3"], {
    cwd: projectRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      npm_config_dist_url: "https://www.electronjs.org/headers",
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`better-sqlite3 重建失败（electron-rebuild: ${result.status}），请检查上方下载或编译日志。`);
  renameSync(nodeBinding, electronBinding);
  patchBetterSqlite3LinuxGlibc(electronBinding);
} finally {
  if (nodeBackup) {
    mkdirSync(releaseDir, { recursive: true });
    writeFileSync(nodeBinding, nodeBackup);
    patchBetterSqlite3LinuxGlibc(nodeBinding);
  }
}

if (dev) {
  const check = checkElectronSqlite();
  if (check.status !== 0) {
    console.error(check.stderr);
    throw new Error("Electron 无法加载 better-sqlite3，请检查安装脚本及补丁是否执行成功，运行 yarn install --frozen-lockfile --force 后重试。");
  }
}
