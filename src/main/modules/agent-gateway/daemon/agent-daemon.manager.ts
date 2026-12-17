import { AgentBrokerClient, useDesktopBroker } from "./agent-broker.client";
import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { fork } from "child_process";
import { join } from "path";
import { AgentGatewayConfigService } from "../agent-gateway-config.service";
import { AgentGatewayError } from "../agent-gateway.error";
import { AgentRpcHost } from "./agent-rpc.host";
import {
  AGENT_DAEMON_PROTOCOL_VERSION,
  AGENT_DAEMON_REQUEST_TIMEOUT_MS,
  decodeDaemonPayload,
  deserializeAgentError,
  encodeDaemonPayload,
  serializeAgentError,
  type AgentDaemonEnvelope,
  type AgentDaemonOp,
  type AgentDaemonRequestPayloads,
} from "./agent-daemon.protocol";

const READY_TIMEOUT_MS = 20_000;
const RESPAWN_MIN_INTERVAL_MS = 2_000;

type ChildPort = {
  send(envelope: AgentDaemonEnvelope): void;
  onMessage(handler: (envelope: AgentDaemonEnvelope) => void): void;
  onExit(handler: (code: number | null) => void): void;
  kill(): void;
};

type ReadyWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

@Injectable()
export class AgentDaemonManager implements OnModuleDestroy {
  private readonly logger = new Logger("AgentDaemonManager");
  private broker?: AgentBrokerClient;
  private origin = "";
  private closing = false;
  private child: ChildPort | null = null;
  private ready = false;
  private starting: Promise<void> | null = null;
  private readyWaiter: ReadyWaiter | null = null;
  private lastSpawnAt = 0;
  private requestSeq = 1;
  private readonly pendingRequests = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(
    private readonly configService: AgentGatewayConfigService,
    private readonly rpcHost: AgentRpcHost,
  ) {}

  async request<K extends AgentDaemonOp>(
    op: K,
    payload: Omit<AgentDaemonRequestPayloads[K], "config">,
  ): Promise<unknown> {
    const config = this.configService.get();
    if (this.closing || (!config.enabled && op !== "quota.describe" && op !== "quota.reconcile")) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 服务已关闭。");
    }
    if (!useDesktopBroker) await this.ensureStarted();
    const child = this.broker || this.child;
    if (!child) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程不可用。");
    }
    const id = this.requestSeq++;
    const envelope: AgentDaemonEnvelope = {
      kind: "daemon-request",
      id,
      op,
      payload: encodeDaemonPayload({
        ...payload,
        config,
      }),
    };
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 请求处理超时。"));
      }, AGENT_DAEMON_REQUEST_TIMEOUT_MS);
      this.pendingRequests.set(id, { resolve, reject, timer });
      try {
        if (this.broker) {
          const context = (payload as Partial<AgentDaemonRequestPayloads["quota.describe"]>).context;
          this.broker.send(envelope, context?.runAsAccountId || context?.principalAccountId);
        } else child.send(envelope);
      } catch (error) {
        this.pendingRequests.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private recoveryTimer?: ReturnType<typeof setInterval>;
  private recovering = false;
  private recoveryNeeded = true;

  private settings() {
    const config = this.configService.get();
    return { enabled: !!this.origin && config.enabled, port: config.mcpPort, origin: this.origin };
  }

  setDesktopOrigin(url: string) {
    this.origin = new URL(url).origin;
    this.broker?.configure(this.settings());
  }

  async onApplicationBootstrap() {
    if (useDesktopBroker) {
      this.configService.desktopEndpoint = "";
      this.broker = new AgentBrokerClient(
        frame => void this.handleEnvelope(frame).catch(error => this.logger.warn("Agent IPC", error)),
        (endpoint, reason) => {
          this.configService.desktopEndpoint = endpoint;
          this.configService.desktopError = reason && !/^(reconfigure|disabled)/.test(reason) ? reason : undefined;
          if (this.configService.desktopError) this.logger.warn(this.configService.desktopError);
          if (reason) this.rejectPending();
        },
        error => {
          this.logger.error(error.message);
          void import("electron").then(({ app }) => app.exit(1));
        },
      );
      await this.broker.start(this.settings());
      this.configService.onChange = () => this.broker?.configure(this.settings());
      return;
    }
    const reconcile = async () => {
      if (this.recovering) return;
      this.recovering = true;
      try {
        if (this.recoveryNeeded || this.ready || await this.rpcHost.quota.hasPending()) {
          await this.request("quota.reconcile", {});
          this.recoveryNeeded = false;
        }
      } catch (error) {
        this.logger.warn("Agent 额度核对暂不可用", error);
      } finally {
        this.recovering = false;
      }
    };
    void reconcile();
    this.recoveryTimer = setInterval(() => void reconcile(), 30000);
    (this.recoveryTimer as unknown as NodeJS.Timeout).unref?.();
  }

  async onModuleDestroy() {
    this.closing = true;
    this.configService.onChange = undefined;
    clearInterval(this.recoveryTimer);
    await this.broker?.stop();
    this.rejectPending();
    this.disposeChild();
  }

  private async ensureStarted(): Promise<void> {
    if (this.ready && this.child) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    this.starting = this.start();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<void> {
    if (this.child) this.disposeChild();
    const sinceLastSpawn = Date.now() - this.lastSpawnAt;
    if (sinceLastSpawn < RESPAWN_MIN_INTERVAL_MS) {
      await delay(RESPAWN_MIN_INTERVAL_MS - sinceLastSpawn);
    }
    this.lastSpawnAt = Date.now();
    const scriptPath = join(__dirname, "agent-daemon-loader.js");
    const child = await this.spawn(scriptPath);
    this.child = child;
    child.onMessage((envelope) => {
      if (this.child !== child) return;
      void this.handleEnvelope(envelope).catch((error) => {
        this.logger.warn("agent daemon envelope failed", error);
      });
    });
    child.onExit((code) => {
      if (this.child !== child) return;
      this.recoveryNeeded = true;
      this.handleExit(code);
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.readyWaiter = null;
        if (this.child === child) this.disposeChild();
        reject(new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程启动超时。"));
      }, READY_TIMEOUT_MS);
      this.readyWaiter = { resolve, reject, timer };
    });
    if (this.child !== child) return;
    this.ready = true;
    this.logger.log("agent daemon ready");
  }

  // 注入 NODE_OPTIONS/execArgv 可让子进程预加载任意模块劫持 daemon，spawn 前一律剥掉。
  private childEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
    };
    delete env.NODE_OPTIONS;
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_DEBUG;
    return env;
  }

  private async spawn(scriptPath: string): Promise<ChildPort> {
    if (process.versions.electron) {
      const electron = await import("electron") as unknown as {
        utilityProcess: {
          fork(path: string, args: string[], options: Record<string, unknown>): {
            postMessage(message: unknown): void;
            on(event: "message", listener: (message: unknown) => void): void;
            on(event: "exit", listener: (code: number) => void): void;
            kill(): void;
            stdout?: NodeJS.ReadableStream | null;
            stderr?: NodeJS.ReadableStream | null;
          };
        };
      };
      const child = electron.utilityProcess.fork(scriptPath, [], {
        serviceName: "banban-agent-daemon",
        stdio: "pipe",
        execArgv: [],
        env: this.childEnv(),
      });
      this.forwardChildOutput(child.stdout, "log");
      this.forwardChildOutput(child.stderr, "warn");
      return {
        send: (envelope) => child.postMessage(envelope),
        onMessage: (handler) => child.on("message", (message) => handler(message as AgentDaemonEnvelope)),
        onExit: (handler) => child.on("exit", (code) => handler(code)),
        kill: () => child.kill(),
      };
    }
    const child = fork(scriptPath, [], {
      execArgv: [],
      env: this.childEnv(),
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    this.forwardChildOutput(child.stdout, "log");
    this.forwardChildOutput(child.stderr, "warn");
    return {
      send: (envelope) => { child.send(envelope); },
      onMessage: (handler) => child.on("message", (message) => handler(message as AgentDaemonEnvelope)),
      onExit: (handler) => child.on("exit", (code) => handler(code)),
      kill: () => child.kill(),
    };
  }

  private forwardChildOutput(stream: NodeJS.ReadableStream | null | undefined, level: "log" | "warn") {
    if (!stream) return;
    let buffered = "";
    stream.on("data", (chunk: Buffer | string) => {
      buffered += String(chunk);
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const text = line.trim();
        if (text) this.logger[level](`[daemon] ${text}`);
      }
    });
  }

  private async handleEnvelope(envelope: AgentDaemonEnvelope & { session?: string; snapshot?: unknown }) {
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.kind === "ready") {
      const waiter = this.readyWaiter;
      if (waiter) {
        clearTimeout(waiter.timer);
        this.readyWaiter = null;
        if (envelope.protocolVersion !== AGENT_DAEMON_PROTOCOL_VERSION) {
          this.disposeChild();
          waiter.reject(new AgentGatewayError(
            "AGENT_DAEMON_UNAVAILABLE",
            `Agent 进程协议版本不兼容：${envelope.protocolVersion}`,
          ));
          return;
        }
        waiter.resolve();
      }
      return;
    }
    if (envelope.kind === "daemon-response") {
      const pending = this.pendingRequests.get(envelope.id);
      if (!pending) return;
      this.pendingRequests.delete(envelope.id);
      clearTimeout(pending.timer);
      if (envelope.ok) pending.resolve(envelope.snapshot ?? decodeDaemonPayload(envelope.payload));
      else pending.reject(deserializeAgentError(envelope.error));
      return;
    }
    if (envelope.kind === "host-request") {
      const child = this.broker || this.child;
      if (!child) return;
      const requestId = envelope.id;
      const sendResponse = (ok: boolean, value?: unknown, error?: unknown) => {
        let response: AgentDaemonEnvelope;
        try {
          response = ok
            ? { kind: "host-response", id: requestId, ok: true, payload: encodeDaemonPayload(value) }
            : { kind: "host-response", id: requestId, ok: false, error: serializeAgentError(error) };
        } catch (encodeError) {
          response = { kind: "host-response", id: requestId, ok: false, error: serializeAgentError(encodeError) };
        }
        try {
          if (this.broker) this.broker.send({ ...response, session: envelope.session });
          else child.send(response);
        } catch (sendError) {
          this.logger.warn("agent daemon host response failed", sendError);
        }
      };
      try {
        const value = await this.rpcHost.call(
          envelope.service,
          envelope.method,
          decodeDaemonPayload<unknown[]>(envelope.payload) || [],
          envelope.scope,
        );
        sendResponse(true, value);
      } catch (error) {
        sendResponse(false, undefined, error);
      }
    }
  }

  private handleExit(code: number | null) {
    this.logger.warn(`agent daemon exited: ${code ?? "unknown"}`);
    this.ready = false;
    this.child = null;
    const waiter = this.readyWaiter;
    if (waiter) {
      clearTimeout(waiter.timer);
      this.readyWaiter = null;
      waiter.reject(new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程启动失败。"));
    }
    this.rejectPending();
  }

  private rejectPending() {
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程已退出。"));
      this.pendingRequests.delete(id);
    }
  }

  private disposeChild() {
    const child = this.child;
    this.child = null;
    this.ready = false;
    if (!child) return;
    try {
      child.kill();
    } catch {
    }
  }
}