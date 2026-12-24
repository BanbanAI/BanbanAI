import { AgentBrokerClient } from "./agent-broker.client";
import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { AgentGatewayConfigService } from "../agent-gateway-config.service";
import { AgentGatewayError } from "../agent-gateway.error";
import { AgentRpcHost } from "./agent-rpc.host";
import {
  AGENT_DAEMON_REQUEST_TIMEOUT_MS,
  decodeDaemonPayload,
  deserializeAgentError,
  encodeDaemonPayload,
  serializeAgentError,
  type AgentDaemonEnvelope,
  type AgentDaemonOp,
  type AgentDaemonRequestPayloads,
} from "./agent-daemon.protocol";

// 阶段 1 修订：所有桌面与无桌面形态统一由闭源原生 broker 托管额度账本与工作进程。
@Injectable()
export class AgentDaemonManager implements OnModuleDestroy {
  private readonly logger = new Logger("AgentDaemonManager");
  private broker?: AgentBrokerClient;
  private origin = "";
  private closing = false;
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
    if (!this.broker) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", this.configService.desktopError || "Agent 额度管理器不可用。");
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
        const context = (payload as Partial<AgentDaemonRequestPayloads["quota.describe"]>).context;
        this.broker!.send(envelope, context?.runAsAccountId || context?.principalAccountId);
      } catch (error) {
        this.pendingRequests.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private settings() {
    const config = this.configService.get();
    return { enabled: !!this.origin && config.enabled, port: config.mcpPort, origin: this.origin };
  }

  setDesktopOrigin(url: string) {
    this.origin = new URL(url).origin;
    this.broker?.configure(this.settings());
  }

  async onApplicationBootstrap() {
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
        if (process.versions.electron) {
          void import("electron").then(({ app }) => app.exit(1)).catch(() => undefined);
        }
      },
    );
    this.rpcHost.setPermitVerifier(async (permit, options) => {
      const broker = this.broker;
      if (!broker) {
        throw new AgentGatewayError("AGENT_PERMIT_VERIFIER_UNAVAILABLE", "额度凭据校验模块不可用。");
      }
      return await broker.verifyPermit(permit, options.requireFresh);
    });
    try {
      await this.broker.start(this.settings());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.configService.desktopEndpoint = "";
      this.configService.desktopError = message;
      this.logger.error(`额度管理器启动失败：${message}`);
    }
    this.configService.onChange = () => this.broker?.configure(this.settings());
  }

  async onModuleDestroy() {
    this.closing = true;
    this.configService.onChange = undefined;
    this.rpcHost.setPermitVerifier(undefined);
    await this.broker?.stop();
    this.rejectPending();
  }

  private async handleEnvelope(envelope: AgentDaemonEnvelope & { session?: string; snapshot?: unknown }) {
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.kind === "ready") return;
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
      if (!this.broker) return;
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

  private rejectPending() {
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程已退出。"));
      this.pendingRequests.delete(id);
    }
  }
}
