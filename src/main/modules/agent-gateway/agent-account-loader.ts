import type { Account } from "@common/types/account";

export const AGENT_GATEWAY_ACCOUNT_LOADER = "AGENT_GATEWAY_ACCOUNT_LOADER";

export type AgentGatewayAccountLoader = {
  loadAccount(id: string): Promise<Account>;
  resolveAccountId(input: string): Promise<string | null>;
};
