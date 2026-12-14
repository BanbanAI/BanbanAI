import { Injectable, Logger } from "@nestjs/common";
import { EntityManager, FilterQuery } from "@mikro-orm/core";
import type { AgentAuditResultStatus, AgentGatewayToolName } from "@common/types/agentGateway";
import { AgentAudit } from "./entities";

export type AgentAuditRecordInput = {
  accountId?: string;
  agentClientId?: string;
  tokenId?: string;
  runId?: string;
  sessionId?: string;
  grantId?: string;
  runAsAccountId?: string;
  executionMode?: string;
  riskLevel?: string;
  trimmingSummary?: Record<string, unknown>;
  traceId?: string;
  toolName: AgentGatewayToolName | string;
  appId?: string;
  planHash?: string;
  inputSummary?: Record<string, unknown>;
  resultStatus?: AgentAuditResultStatus;
  errorCode?: string;
  durationMs?: number;
  ip?: string;
  quotaCost?: number;
};

export type AgentAuditUsageFloorRow = {
  accountId: string;
  cost: number;
  createdAt: number;
};

export type AgentAuditListFilters = {
  principalAccountId?: string;
  agentClientId?: string;
  agentClientIds?: string[];
  appId?: string;
  runId?: string;
  sessionId?: string;
  grantId?: string;
  traceId?: string;
  from?: number;
  to?: number;
  onlyFailures?: boolean;
};

const AGENT_AUDIT_FLOOR_MAX_ROWS = 20_000;

@Injectable()
export class AgentAuditService {
  private readonly logger = new Logger(AgentAuditService.name);

  constructor(private readonly entityManager: EntityManager) {}

  private get repository() {
    return this.entityManager.getRepository(AgentAudit);
  }

  async record(input: AgentAuditRecordInput): Promise<AgentAudit | null> {
    try {
      const entity = new AgentAudit();
      entity.accountId = input.accountId || "";
      entity.agentClientId = input.agentClientId || "";
      entity.tokenId = input.tokenId || "";
      entity.runId = input.runId || "";
      entity.sessionId = input.sessionId || null;
      entity.grantId = input.grantId || null;
      entity.runAsAccountId = input.runAsAccountId || null;
      entity.executionMode = input.executionMode || null;
      entity.riskLevel = input.riskLevel || null;
      entity.trimmingSummary = input.trimmingSummary || null;
      entity.traceId = input.traceId || null;
      entity.toolName = input.toolName;
      entity.appId = input.appId || "";
      entity.planHash = input.planHash || "";
      entity.inputSummary = input.inputSummary || null;
      entity.resultStatus = input.resultStatus || "success";
      entity.errorCode = input.errorCode || "";
      entity.durationMs = input.durationMs || 0;
      entity.ip = input.ip || "";
      entity.quotaCost = Number.isFinite(input.quotaCost) && Number(input.quotaCost) > 0
        ? Math.floor(Number(input.quotaCost))
        : 0;
      await this.repository.persistAndFlush(entity);
      return entity;
    } catch (error) {
      this.logger.warn(`agent audit record failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  private buildListQuery(input: AgentAuditListFilters): FilterQuery<AgentAudit> {
    const query: FilterQuery<AgentAudit> = {};
    if (input.principalAccountId) query.accountId = input.principalAccountId;
    if (input.agentClientId) query.agentClientId = input.agentClientId;
    if (input.agentClientIds?.length) query.agentClientId = { $in: input.agentClientIds };
    if (input.appId) query.appId = input.appId;
    if (input.runId) query.runId = input.runId;
    if (input.sessionId) query.sessionId = input.sessionId;
    if (input.grantId) query.grantId = input.grantId;
    if (input.traceId) query.traceId = input.traceId;
    if (input.onlyFailures) query.resultStatus = { $ne: "success" };
    if (input.from !== undefined || input.to !== undefined) {
      query.createdAt = {
        ...(input.from !== undefined ? { $gte: input.from } : {}),
        ...(input.to !== undefined ? { $lte: input.to } : {}),
      };
    }
    return query;
  }

  async list(input: AgentAuditListFilters & { limit?: number; offset?: number } = {}): Promise<AgentAudit[]> {
    return this.repository.find(this.buildListQuery(input), {
      orderBy: { createdAt: "desc" },
      limit: Math.min(Math.max(input.limit ?? 50, 1), 200),
      offset: Math.max(input.offset ?? 0, 0),
    });
  }

  async count(input: AgentAuditListFilters = {}): Promise<number> {
    return this.repository.count(this.buildListQuery(input));
  }

  // 审计用量底线：返回窗口内已计费的审计行（quotaCost > 0），
  // 供 daemon 在额度账本缺失/回滚时把已用点数抬回真实值。
  async quotaUsageFloor(input: { from: number; to: number }): Promise<AgentAuditUsageFloorRow[]> {
    const from = Number(input?.from);
    const to = Number(input?.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return [];
    const rows = await this.repository.find(
      {
        createdAt: { $gte: from, $lte: to },
        quotaCost: { $gt: 0 },
      },
      {
        fields: ["accountId", "quotaCost", "createdAt"],
        limit: AGENT_AUDIT_FLOOR_MAX_ROWS,
      },
    );
    if (rows.length >= AGENT_AUDIT_FLOOR_MAX_ROWS) {
      this.logger.warn(`agent audit usage floor truncated at ${AGENT_AUDIT_FLOOR_MAX_ROWS} rows`);
    }
    return rows.map(row => ({
      accountId: String(row.accountId || ""),
      cost: Math.max(0, Math.floor(Number(row.quotaCost) || 0)),
      createdAt: Number(row.createdAt) || 0,
    }));
  }

  async countByRunIds(runIds: string[], scope: AgentAuditListFilters = {}): Promise<Record<string, number>> {
    const ids = Array.from(new Set(runIds.filter(Boolean)));
    const counts: Record<string, number> = {};
    if (!ids.length) return counts;
    const rows = await this.repository.find(
      { ...(this.buildListQuery(scope) as Record<string, unknown>), runId: { $in: ids } } as FilterQuery<AgentAudit>,
      { fields: ["runId"] },
    );
    for (const row of rows) {
      counts[row.runId] = (counts[row.runId] || 0) + 1;
    }
    return counts;
  }
}
