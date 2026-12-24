import { SetMetadata } from "@nestjs/common";
import type { AgentGatewayScope } from "@common/types/agentGateway";

export const AGENT_GATEWAY_SCOPES_KEY = "AGENT_GATEWAY_SCOPES";

export const AgentScopes = (...scopes: AgentGatewayScope[]) => (
  SetMetadata(AGENT_GATEWAY_SCOPES_KEY, scopes)
);
