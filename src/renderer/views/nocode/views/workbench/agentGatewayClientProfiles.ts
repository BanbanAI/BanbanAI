import type { AgentGatewayClientId } from '@common/types/agentGateway';

export type AgentGatewayClientGroupId = AgentGatewayClientId | 'other';

export type AgentGatewayOnboardingStep = {
  titleKey: string;
  descriptionKey: string;
};

const step = (name: string): AgentGatewayOnboardingStep => ({
  titleKey: `workbenchHomeAgentGateway.step${name}Title`,
  descriptionKey: `workbenchHomeAgentGateway.step${name}Description`,
});


export const AGENT_GATEWAY_ONBOARDING_STEPS: AgentGatewayOnboardingStep[] = [
  step('GenericAddress'),
  step('GenericTransport'),
  step('GenericConfirm'),
];


export const AGENT_GATEWAY_CLIENT_GROUPS: AgentGatewayClientGroupId[] = [
  'workbuddy',
  'qwen-office',
  'other',
];


export const formatAgentGatewayStep = (
  template: string,
  values: { mcpUrl: string },
): string => template.replace(/\{\{mcpUrl\}\}/g, values.mcpUrl);

export const AGENT_GATEWAY_CLIENT_LABELS: Record<AgentGatewayClientGroupId, string> = {
  workbuddy: 'workbenchHomeAgentGateway.clientWorkbuddy',
  'qwen-office': 'workbenchHomeAgentGateway.clientQwenOffice',
  other: 'workbenchHomeAgentGateway.clientOther',
};

export type AgentGatewayConnectionClient = {
  id: string;
  appKey?: string;
  name: string;
  redirectUris?: string[];
  revokedAt?: number | null;
  accountIds?: string[];
  lastUsedAt?: number | null;
};

export type AgentGatewayClientConnection = {
  connected: boolean;
  lastUsedAt: number | null;
  accountCount: number;
};

const CLIENT_FAMILY_MATCHERS: Array<[AgentGatewayClientGroupId, RegExp]> = [
  ['workbuddy', /work\s*buddy/i],
  ['qwen-office', /qwen|qianwen|tongyi|千问|通义/i],
];


export const getAgentGatewayClientFamily = (
  client: Pick<AgentGatewayConnectionClient, 'name' | 'redirectUris'>,
): AgentGatewayClientGroupId => {
  const source = `${client.name || ''} ${(client.redirectUris || []).join(' ')}`;
  return CLIENT_FAMILY_MATCHERS.find(([, matcher]) => matcher.test(source))?.[0] || 'other';
};

export const getAgentGatewayClientConnection = (
  clientId: AgentGatewayClientGroupId,
  clients: AgentGatewayConnectionClient[],
): AgentGatewayClientConnection => {
  const familyClients = clients.filter(client => getAgentGatewayClientFamily(client) === clientId);
  const connectedClients = familyClients.filter(client => (
    !client.revokedAt
    && Boolean(client.accountIds?.length)
  ));
  
  const lastUsedAt = familyClients.reduce<number | null>((latest, client) => {
    const usedAt = client.lastUsedAt || 0;
    return usedAt > (latest || 0) ? usedAt : latest;
  }, null);
  const accountIds = new Set(connectedClients.flatMap(client => client.accountIds || []));
  return {
    connected: connectedClients.length > 0,
    lastUsedAt,
    accountCount: accountIds.size,
  };
};
