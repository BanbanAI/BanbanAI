import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { createHash, randomUUID } from "crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join, sep } from "path";
import { createInterface } from "readline";
import { getRuntime } from "../../../runtime";
import { AgentGatewayError } from "../agent-gateway.error";
import {
  AGENT_BROKER_PROTOCOL_VERSION as version,
  type AgentDaemonEnvelope,
  type AgentQuotaPermit,
  type AgentQuotaPermitPayload,
} from "./agent-daemon.protocol";

// 全平台统一强制 broker：额度的余额判定、账本与 permit 签发只在闭源原生 broker 内发生。
export const useAgentBroker = true;
type Settings = { enabled: boolean; port: number; origin: string };
type Frame = AgentDaemonEnvelope & { session?: string; snapshot?: unknown };
const unavailable = (message: string) => new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", message);

const platformTag = (platform = process.platform): string => (
  platform === "win32" ? "win" : platform === "darwin" ? "mac" : platform
);

const brokerFilename = (platform = process.platform, arch = process.arch): string => (
  `banban-quota-broker-${platformTag(platform)}-${arch}${platform === "win32" ? ".exe" : ""}`
);

const resolveUnpackedPath = (filePath: string): string => (
  filePath.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`)
);

const preparePkgBroker = (fileName: string, bytes: Buffer, sha256: string): string => {
  const dir = join(getRuntime().getUserDataPath(), ".agent-daemon", sha256.slice(0, 16));
  const target = join(dir, fileName);
  const canReuse = (): boolean => {
    const stat = lstatSync(target, { throwIfNoEntry: false });
    return !!stat?.isFile() && stat.size === bytes.length
      && (process.platform === "win32" || (stat.mode & 0o100) !== 0)
      && readFileSync(target).equals(bytes);
  };
  if (canReuse()) return target;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, bytes, { flag: "wx", mode: 0o700 });
    if (process.platform !== "win32") chmodSync(temp, 0o755);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    if (!canReuse()) throw error;
  }
  return target;
};

export function resolveBroker(dir: string) {
  const manifestPath = join(dir, "agent-daemon.json");
  if (!existsSync(manifestPath)) throw unavailable("缺少额度管理器产物清单，请重新构建并同步 Agent 产物。");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const native = manifest.nativeVariants?.find((item: any) => item.name === "banban-quota-broker"
    && item.platform === process.platform && item.arch === process.arch && item.protocolVersion === version);
  const expected = brokerFilename();
  if (manifest.protocolVersion !== version || !native || native.filename !== expected) {
    throw unavailable(`额度管理器协议不兼容或缺少 ${process.platform}-${process.arch} 产物，需要 v${version}。`);
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(native.permitKid || ""))
    || !/^[0-9a-f]{64}$/.test(String(native.permitPublicKeyHex || ""))) {
    throw unavailable("额度管理器清单缺少有效的许可公钥元数据，请重新构建并同步 Agent 产物。");
  }
  let binary = resolveUnpackedPath(join(dir, native.filename));
  if (!existsSync(binary)) throw unavailable("缺少额度管理器产物，请修复安装包。");
  const bytes = readFileSync(binary);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== native.bytes || sha256 !== native.sha256) {
    throw unavailable("额度管理器校验失败，请修复安装包。");
  }
  if ((process as NodeJS.Process & { pkg?: unknown }).pkg) {
    binary = preparePkgBroker(native.filename, bytes, sha256);
  } else if (process.platform !== "win32") {
    try { chmodSync(binary, 0o755); } catch { /* 只读安装目录由安装包保留可执行位 */ }
  }
  return {
    binary,
    permitKid: String(native.permitKid),
    permitPublicKeyHex: String(native.permitPublicKeyHex),
  };
}

export class AgentBrokerClient {
  private child?: ChildProcessWithoutNullStreams;
  private session = "";
  private initialized = false;
  private closing?: Promise<void>;
  private settings?: Settings;
  private failure = "";
  private endpoint = "";
  private permitSeq = 1;
  private readonly permitRequests = new Map<number, {
    resolve: (value: AgentQuotaPermitPayload) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(
    private readonly receive: (frame: Frame) => void,
    private readonly status: (endpoint: string, reason?: string, workerPid?: number) => void,
    private readonly fatal: (error: Error) => void,
    private readonly options: { allowSandboxed?: boolean } = {},
  ) {}

  async start(config: Settings) {
    const resolved = resolveBroker(join(__dirname, "assets", "agent-daemon", "broker"));
    const { binary } = resolved;
    const env: NodeJS.ProcessEnv = { ...process.env, BANBAN_WORKER_RUNTIME: process.execPath,
      BANBAN_WORKER_ENTRY: join(__dirname, "agent-daemon-loader.js") };
    if ((process as NodeJS.Process & { pkg?: unknown }).pkg) {
      env.BANBAN_WORKER_PKG_EXECPATH = process.execPath;
    }
    for (const key of ["NODE_OPTIONS", "NODE_DEBUG", "NODE_CHANNEL_FD", "ELECTRON_RUN_AS_NODE", "PKG_EXECPATH"]) delete env[key];
    const child = this.child = spawn(binary, [], { env, windowsHide: true });
    this.settings = config;
    await new Promise<void>((resolve, reject) => {
      let failed = false;
      const fail = (error: Error) => {
        if (failed || this.closing) return;
        failed = true;
        clearTimeout(timer);
        this.session = "";
        this.rejectPermitRequests(error);
        this.status("", error.message);
        child.kill();
        if (this.initialized) this.fatal(error);
        else reject(error);
      };
      const timer = setTimeout(() => fail(unavailable("额度管理器初始化超时。")), 20000);
      child.once("error", fail);
      child.stdin.once("error", fail);
      child.stderr.on("data", chunk => { this.failure = String(chunk).trim().slice(-500); });
      child.once("exit", code => fail(unavailable(`额度管理器退出 (${code})：${this.failure}`)));
      const lines = createInterface({ input: child.stdout });
      lines.once("close", () => fail(unavailable(`额度管理通道断开：${this.failure}`)));
      lines.on("line", line => {
        try {
          const msg = JSON.parse(line);
          if (!this.initialized) {
            if (msg.kind !== "initialized" || msg.protocolVersion !== version || msg.pid !== child.pid
              || (msg.sandboxed !== false && !this.options.allowSandboxed)
              || msg.permitKid !== resolved.permitKid
              || msg.permitPublicKeyHex !== resolved.permitPublicKeyHex) {
              throw unavailable("额度管理器握手失败。");
            }
            clearTimeout(timer);
            this.initialized = true;
            resolve();
          } else if (msg.kind === "permit-response") {
            const pending = this.permitRequests.get(msg.id);
            if (!pending) return;
            this.permitRequests.delete(msg.id);
            clearTimeout(pending.timer);
            if (msg.ok) {
              pending.resolve(msg.payload as AgentQuotaPermitPayload);
            } else {
              const code = ["AGENT_PERMIT_INVALID", "AGENT_PERMIT_EXPIRED", "AGENT_PERMIT_VERIFIER_UNAVAILABLE"].includes(msg.code)
                ? msg.code
                : "AGENT_PERMIT_INVALID";
              const message = code === "AGENT_PERMIT_EXPIRED" ? "额度凭据已过期。"
                : code === "AGENT_PERMIT_VERIFIER_UNAVAILABLE" ? "额度凭据校验模块不可用。"
                  : "额度凭据无效。";
              pending.reject(new AgentGatewayError(code, message, { details: { reason: msg.reason || "invalid" } }));
            }
          } else if (msg.kind === "offline") {
            this.session = this.endpoint = "";
            this.status("", `${msg.reason}: ${this.failure}`);
          } else if (msg.kind === "ready") {
            if (msg.protocolVersion !== version || !msg.session || (msg.endpoint && !/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(msg.endpoint))) {
              throw unavailable("Agent 工作进程协议不兼容。");
            }
            this.session = msg.session;
            this.endpoint = msg.endpoint || "";
            this.status(this.endpoint, undefined, msg.pid);
          } else if (msg.kind === "daemon-response" && msg.snapshot) {
            this.receive(msg);
          } else if (msg.session === this.session && this.session && ["host-request", "daemon-response"].includes(msg.kind)) {
            this.receive(msg);
          }
        } catch (error) { fail(error as Error); }
      });
      this.write({ kind: "initialize", version, config });
    });
  }

  async verifyPermit(permit: AgentQuotaPermit, requireFresh = true): Promise<AgentQuotaPermitPayload> {
    if (!this.initialized || !this.child || this.closing) {
      throw new AgentGatewayError("AGENT_PERMIT_VERIFIER_UNAVAILABLE", "额度凭据校验模块不可用。");
    }
    const id = this.permitSeq++;
    return await new Promise<AgentQuotaPermitPayload>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.permitRequests.delete(id);
        reject(new AgentGatewayError("AGENT_PERMIT_VERIFIER_UNAVAILABLE", "额度凭据校验超时。"));
      }, 5000);
      this.permitRequests.set(id, { resolve, reject, timer });
      try {
        this.write({ kind: "verify-permit", id, permit, requireFresh });
      } catch (error) {
        this.permitRequests.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private rejectPermitRequests(error: Error) {
    for (const [id, pending] of this.permitRequests) {
      clearTimeout(pending.timer);
      pending.reject(new AgentGatewayError("AGENT_PERMIT_VERIFIER_UNAVAILABLE", error.message));
      this.permitRequests.delete(id);
    }
  }

  configure(config: Settings) {
    if (JSON.stringify(this.settings) === JSON.stringify(config)) return;
    this.settings = config;
    this.session = this.endpoint = "";
    this.status("", "reconfigure");
    this.write({ kind: "configure", config });
  }

  private write(message: object) {
    if (!this.child?.stdin.writable) throw unavailable("额度管理器连接已关闭。");
    this.child.stdin.write(JSON.stringify(message) + "\n");
  }

  send(frame: Frame, accountId?: string) {
    if (frame.kind === "daemon-request" && frame.op === "quota.describe") {
      this.write({ kind: "snapshot", id: frame.id, accountId });
      return;
    }
    if (frame.kind === "host-response" && frame.session !== this.session) return;
    if (!this.session || (frame.kind === "daemon-request" && frame.op !== "quota.reconcile" && !this.endpoint)) {
      throw unavailable("Agent 工作进程尚未就绪。");
    }
    this.write({ ...frame, session: this.session });
  }

  stop(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return this.closing ||= new Promise(resolve => {
      const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.stdin.end(JSON.stringify({ kind: "shutdown" }) + "\n");
    });
  }
}
