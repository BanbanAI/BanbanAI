import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { createHash } from "crypto";
import { readFileSync } from "fs";
import { join, sep } from "path";
import { createInterface } from "readline";
import { AgentGatewayError } from "../agent-gateway.error";
import { AGENT_BROKER_PROTOCOL_VERSION as version, type AgentDaemonEnvelope } from "./agent-daemon.protocol";

export const useDesktopBroker = Boolean(process.versions.electron && process.platform === "win32" && process.arch === "x64");
type Settings = { enabled: boolean; port: number; origin: string };
type Frame = AgentDaemonEnvelope & { session?: string };
const unavailable = (message: string) => new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", message);

export function resolveBroker(dir: string) {
  const manifest = JSON.parse(readFileSync(join(dir, "agent-daemon.json"), "utf8"));
  const native = manifest.nativeVariants?.find((item: any) => item.name === "banban-quota-broker"
    && item.platform === process.platform && item.arch === process.arch && item.protocolVersion === version);
  if (manifest.protocolVersion !== version || native?.filename !== "banban-quota-broker-win-x64.exe") {
    throw unavailable(`额度管理器协议不兼容，需要 v${version}。`);
  }
  const path = join(dir, native.filename).replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
  const bytes = readFileSync(path);
  if (bytes.length !== native.bytes || createHash("sha256").update(bytes).digest("hex") !== native.sha256) {
    throw unavailable("额度管理器校验失败，请修复安装包。");
  }
  return path;
}

export class AgentBrokerClient {
  private child?: ChildProcessWithoutNullStreams;
  private session = "";
  private initialized = false;
  private closing?: Promise<void>;
  private settings?: Settings;
  private failure = "";
  private endpoint = "";

  constructor(
    private readonly receive: (frame: Frame) => void,
    private readonly status: (endpoint: string, reason?: string, workerPid?: number) => void,
    private readonly fatal: (error: Error) => void,
  ) {}

  async start(config: Settings) {
    const binary = resolveBroker(join(__dirname, "assets", "agent-daemon", "broker"));
    const env: NodeJS.ProcessEnv = { ...process.env, BANBAN_WORKER_RUNTIME: process.execPath,
      BANBAN_WORKER_ENTRY: join(__dirname, "agent-daemon-loader.js") };
    for (const key of ["NODE_OPTIONS", "NODE_DEBUG", "NODE_CHANNEL_FD", "ELECTRON_RUN_AS_NODE"]) delete env[key];
    const child = this.child = spawn(binary, [], { env, windowsHide: true });
    this.settings = config;
    await new Promise<void>((resolve, reject) => {
      let failed = false;
      const fail = (error: Error) => {
        if (failed || this.closing) return;
        failed = true;
        clearTimeout(timer);
        this.session = "";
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
            if (msg.kind !== "initialized" || msg.protocolVersion !== version || msg.pid !== child.pid || msg.sandboxed !== false) {
              throw unavailable("额度管理器握手失败。");
            }
            clearTimeout(timer);
            this.initialized = true;
            resolve();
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
    return this.closing ||= new Promise<void>(resolve => {
      const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.stdin.end(JSON.stringify({ kind: "shutdown" }) + "\n");
    });
  }
}
