import { deserialize, serialize } from "v8";
import type { AgentGatewayErrorCode, AgentGatewayRequestContext } from "@common/types/agentGateway";
import type { AgentGatewayConfig } from "@main/config";
import { AgentGatewayError } from "../agent-gateway.error";

export const AGENT_DAEMON_PROTOCOL_VERSION = 7;
export const AGENT_BROKER_PROTOCOL_VERSION = 8;

export const AGENT_DAEMON_HOST_CALL_TIMEOUT_MS = 240_000;
export const AGENT_DAEMON_MCP_ROUNDTRIP_TIMEOUT_MS = 290_000;
export const AGENT_DAEMON_REQUEST_TIMEOUT_MS = 300_000;
export const AGENT_DAEMON_MAX_ENVELOPE_CHARS = 64 * 1024 * 1024;

export type AgentDaemonOp = "ping" | "tools.call" | "capabilities.describe" | "mcp.handle" | "quota.describe" | "quota.reconcile";

export type AgentDaemonCapabilitiesOptions = {
  detail?: "compact" | "full";
  tools?: string[];
};

export type AgentDaemonAccountFlags = {
  isWriteEnabled: boolean;
  isBuildEnabled: boolean;
  isTaskActionsEnabled: boolean;
};

// 协议 v3：请求不再携带 runtime 路径，daemon 启动后数据根不可变（防请求间路径切换清空计数）。
export type AgentDaemonRequestPayloads = {
  ping: { config?: AgentGatewayConfig };
  "tools.call": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    body: Record<string, unknown>;
    ip?: string;
    config: AgentGatewayConfig;
  };
  "capabilities.describe": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    options?: AgentDaemonCapabilitiesOptions;
    config: AgentGatewayConfig;
  };
  "mcp.handle": {
    authorization?: string;
    context: AgentGatewayRequestContext;
    message: unknown;
    ip?: string;
    config: AgentGatewayConfig;
  };
  "quota.reconcile": { config?: AgentGatewayConfig };
  "quota.describe": {
    context: AgentGatewayRequestContext;
    config?: AgentGatewayConfig;
  };
};

export type SerializedAgentError = {
  name: string;
  code?: string;
  message: string;
  details?: unknown;
  stack?: string;
};

export type AgentDaemonEnvelope =
  | { kind: "ready"; protocolVersion: number; pid: number; endpoint?: string }
  | { kind: "daemon-request"; id: number; op: AgentDaemonOp; payload: string }
  | { kind: "daemon-response"; id: number; ok: boolean; payload?: string; error?: SerializedAgentError }
  | { kind: "host-request"; scope?: AgentQuotaScope; id: number; service: string; method: string; payload: string }
  | { kind: "host-response"; id: number; ok: boolean; payload?: string; error?: SerializedAgentError };

export const encodeDaemonPayload = (value: unknown): string => {
  const encoded = serialize(value).toString("base64");
  if (encoded.length > AGENT_DAEMON_MAX_ENVELOPE_CHARS) {
    throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程通信载荷超出大小限制。", {
      details: { bytes: encoded.length, limit: AGENT_DAEMON_MAX_ENVELOPE_CHARS },
    });
  }
  return encoded;
};

export const decodeDaemonPayload = <T = unknown>(payload: string | undefined): T => {
  if (!payload) return undefined as T;
  return deserialize(Buffer.from(payload, "base64")) as T;
};

export const serializeAgentError = (error: unknown): SerializedAgentError => {
  if (error instanceof AgentGatewayError) {
    return {
      name: error.name,
      code: error.code,
      message: error.message,
      details: error.details,
      stack: error.stack,
    };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { name: "Error", message: String(error) };
};

export const deserializeAgentError = (error: SerializedAgentError | undefined): Error => {
  if (!error) return new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "Agent 进程返回了未知错误。");
  if (error.code) {
    return new AgentGatewayError(error.code as AgentGatewayErrorCode, error.message, {
      ...(error.details && typeof error.details === "object"
        ? { details: error.details as Record<string, unknown> }
        : {}),
    });
  }
  const instance = new Error(error.message);
  instance.name = error.name || "Error";
  return instance;
};
export type AgentQuotaScope = {
  operationId: string; deploymentId: string; accountId: string; principal: string;
  clientId: string; grantId: string; tool: string; estimate: number; inputHash: string;
  action: string; resource: string; hostAction: string; manual?: boolean;
};
