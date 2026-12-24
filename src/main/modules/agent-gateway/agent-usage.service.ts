import { Inject, Injectable } from "@nestjs/common";
import type { Account } from "@common/types/account";
import { AGENT_RUN_ACTIVE_STATUSES } from "@common/utils/agentGateway";
import { AGENT_GATEWAY_ACCOUNT_LOADER, AgentGatewayAccountLoader } from "./agent-account-loader";
import { resolveAgentAppKey } from "./agent-app-identity";
import { AgentAuditService } from "./agent-audit.service";
import { AgentRunService } from "./agent-run.service";
import { AgentTokenService } from "./agent-token.service";
import type { AgentClient } from "./entities";

const DAY_MS = 24 * 60 * 60 * 1000;
const ALLOWED_WINDOW_DAYS = [7, 30];
const DEFAULT_WINDOW_DAYS = 7;

export type AgentUsageWindow = {
  days: number;
  from: number;
  to: number;
};

export type AgentUsageClientRegistration = {
  clientId: string;
  redirectUris: string[];
  createdAt: number | null;
  revokedAt: number | null;
};

export type AgentUsageOverviewRow = {
  appKey: string;
  name: string;
  clientType: string;
  clientCount: number;
  connectedMembers: number;
  callCount: number;
  failureCount: number;
  activeRuns: number;
  lastUsedAt: number | null;
  clients: AgentUsageClientRegistration[];
};

export type AgentUsageMemberRow = {
  accountId: string;
  name: string;
  user: string;
  callCount: number;
  failureCount: number;
  lastUsedAt: number | null;
};

type ClientUsageEntry = {
  client: AgentClient;
  accountIds: string[];
  lastUsedAt: number | null;
};

@Injectable()
export class AgentUsageService {
  constructor(
    private readonly tokenService: AgentTokenService,
    private readonly auditService: AgentAuditService,
    private readonly runService: AgentRunService,
    @Inject(AGENT_GATEWAY_ACCOUNT_LOADER)
    private readonly accountLoader: AgentGatewayAccountLoader,
  ) {}

  resolveWindow(days?: number, now = Date.now()): AgentUsageWindow {
    const windowDays = ALLOWED_WINDOW_DAYS.includes(Number(days)) ? Number(days) : DEFAULT_WINDOW_DAYS;
    return { days: windowDays, from: now - windowDays * DAY_MS, to: now };
  }

  async getOverview(days?: number): Promise<{
    window: AgentUsageWindow;
    totals: { callCount: number; failureCount: number; activeRuns: number; connectedMembers: number };
    agents: AgentUsageOverviewRow[];
  }> {
    const window = this.resolveWindow(days);
    const usage = await this.tokenService.listClientUsage(window.to);
    const built = await Promise.all(
      this.groupByApp(usage).map(group => this.buildOverviewRow(group, window)),
    );
    const members = new Set<string>();
    for (const agent of built) {
      for (const accountId of agent.accountIds) members.add(accountId);
    }
    const agents = built.map(agent => agent.row);
    return {
      window,
      totals: {
        callCount: agents.reduce((sum, agent) => sum + agent.callCount, 0),
        failureCount: agents.reduce((sum, agent) => sum + agent.failureCount, 0),
        activeRuns: agents.reduce((sum, agent) => sum + agent.activeRuns, 0),
        connectedMembers: members.size,
      },
      agents: agents.sort((left, right) => (right.lastUsedAt || 0) - (left.lastUsedAt || 0)),
    };
  }

  async getMembers(
    appKey: string,
    days?: number,
  ): Promise<{ window: AgentUsageWindow; members: AgentUsageMemberRow[] }> {
    const window = this.resolveWindow(days);
    const usage = await this.tokenService.listClientUsage(window.to);
    const group = this.groupByApp(usage).find(item => item.appKey === appKey);
    if (!group) {
      return { window, members: [] };
    }
    const clientIds = group.entries.map(entry => entry.client.id);
    const merged = new Map<string, number | null>();
    for (const clientId of clientIds) {
      const members = await this.tokenService.listClientMemberUsage(clientId, window.to);
      for (const member of members) {
        const previous = merged.get(member.accountId);
        const latest = Math.max(previous || 0, member.lastUsedAt || 0) || null;
        merged.set(member.accountId, latest);
      }
    }
    const rows = await Promise.all(Array.from(merged.entries()).map(async ([accountId, lastUsedAt]) => {
      const [callCount, failureCount, account] = await Promise.all([
        this.auditService.count({
          principalAccountId: accountId,
          agentClientIds: clientIds,
          from: window.from,
          to: window.to,
        }),
        this.auditService.count({
          principalAccountId: accountId,
          agentClientIds: clientIds,
          from: window.from,
          to: window.to,
          onlyFailures: true,
        }),
        this.loadAccount(accountId),
      ]);
      return {
        accountId,
        name: account?.realname || account?.user || accountId,
        user: account?.user || "",
        callCount,
        failureCount,
        lastUsedAt,
      };
    }));
    return {
      window,
      members: rows.sort((left, right) => (right.lastUsedAt || 0) - (left.lastUsedAt || 0)),
    };
  }

  async resolveClientIds(appKey: string, now = Date.now()): Promise<string[]> {
    const usage = await this.tokenService.listClientUsage(now);
    return this.groupByApp(usage)
      .find(item => item.appKey === appKey)
      ?.entries.map(entry => entry.client.id) || [];
  }

  private groupByApp(usage: ClientUsageEntry[]): Array<{ appKey: string; entries: ClientUsageEntry[] }> {
    const groups = new Map<string, ClientUsageEntry[]>();
    for (const item of usage) {
      const appKey = resolveAgentAppKey(item.client);
      const entries = groups.get(appKey) || [];
      entries.push(item);
      groups.set(appKey, entries);
    }
    return Array.from(groups.entries())
      .filter(([, entries]) => entries.some(entry => !entry.client.revokedAt))
      .map(([appKey, entries]) => ({
        appKey,
        entries: entries.filter(entry => !entry.client.revokedAt),
      }));
  }

  private async buildOverviewRow(
    group: { appKey: string; entries: ClientUsageEntry[] },
    window: AgentUsageWindow,
  ): Promise<{ row: AgentUsageOverviewRow; accountIds: string[] }> {
    const clientIds = group.entries.map(entry => entry.client.id);
    const [callCount, failureCount, activeRuns] = await Promise.all([
      this.auditService.count({ agentClientIds: clientIds, from: window.from, to: window.to }),
      this.auditService.count({
        agentClientIds: clientIds,
        from: window.from,
        to: window.to,
        onlyFailures: true,
      }),
      this.runService.countRuns({
        agentClientIds: clientIds,
        statuses: [...AGENT_RUN_ACTIVE_STATUSES],
      }),
    ]);
    const accountIds = new Set<string>();
    for (const entry of group.entries) {
      for (const accountId of entry.accountIds) accountIds.add(accountId);
    }
    const latest = group.entries.reduce<ClientUsageEntry | null>((current, entry) => (
      !current || (entry.client.createdAt || 0) > (current.client.createdAt || 0) ? entry : current
    ), null);
    const lastUsedAt = group.entries.reduce<number | null>((value, entry) => {
      const usedAt = entry.lastUsedAt || 0;
      return usedAt > (value || 0) ? usedAt : value;
    }, null);
    return {
      row: {
        appKey: group.appKey,
        name: latest?.client.name || latest?.client.id || group.appKey,
        clientType: latest?.client.clientType || "",
        clientCount: group.entries.length,
        connectedMembers: accountIds.size,
        callCount,
        failureCount,
        activeRuns,
        lastUsedAt,
        clients: group.entries
          .sort((left, right) => (right.client.createdAt || 0) - (left.client.createdAt || 0))
          .map(entry => ({
            clientId: entry.client.id,
            redirectUris: entry.client.redirectUris || [],
            createdAt: entry.client.createdAt || null,
            revokedAt: entry.client.revokedAt || null,
          })),
      },
      accountIds: Array.from(accountIds),
    };
  }

  private async loadAccount(accountId: string): Promise<Account | null> {
    try {
      return await this.accountLoader.loadAccount(accountId);
    } catch {
      return null;
    }
  }
}
