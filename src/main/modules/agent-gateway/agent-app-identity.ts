import { AGENT_GATEWAY_DEFAULT_CLIENT_NAME } from "./agent-gateway.constants";

const DEFAULT_CLIENT_NAME = AGENT_GATEWAY_DEFAULT_CLIENT_NAME.toLowerCase();

export const resolveAgentClientHost = (uri?: string): string => {
  if (!uri) return "";
  try {
    return new URL(uri).hostname.toLowerCase();
  } catch {
    return "";
  }
};

export const resolveAgentAppName = (name: string, redirectUri?: string): string => {
  const normalized = String(name || "").trim().toLowerCase();
  if (normalized && normalized !== DEFAULT_CLIENT_NAME) return normalized;
  const host = resolveAgentClientHost(redirectUri);
  return host ? `${normalized || "default"}@${host}` : normalized;
};

export const resolveAgentAppKey = (client: {
  name: string;
  clientType?: string;
  redirectUris?: string[];
}): string => `${client.clientType || "oauth"}:${resolveAgentAppName(client.name, client.redirectUris?.[0])}`;
