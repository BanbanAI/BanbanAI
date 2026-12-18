import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { AnyEntity, EntityManager, EntityName, FilterQuery } from "@mikro-orm/core";
import { AGENT_WRITE_TERMINAL_STATUSES } from "@common/types/agentGateway";
import { AGENT_RUN_TERMINAL_STATUSES } from "@common/utils/agentGateway";
import {
  AGENT_GATEWAY_AUTHORIZATION_CODE_RETENTION_DAYS,
  AGENT_GATEWAY_RECORD_RETENTION_DAYS,
  AGENT_GATEWAY_RETENTION_BATCH_SIZE,
  AGENT_GATEWAY_RETENTION_BUDGET_MS,
  AGENT_GATEWAY_RETENTION_CLEANUP_INTERVAL_MS,
  AGENT_GATEWAY_RETENTION_DRY_RUN_ENV,
  AGENT_GATEWAY_RETENTION_INITIAL_DELAY_MS,
  AGENT_GATEWAY_TOKEN_RETENTION_DAYS,
} from "./agent-gateway.constants";
import {
  AgentAppBinding,
  AgentAudit,
  AgentAuthorizationCode,
  AgentClient,
  AgentDelegationGrant,
  AgentQuotaReceipt,
  AgentRun,
  AgentSession,
  AgentToken,
  AgentWriteProposal,
} from "./entities";

const DAY_MS = 24 * 60 * 60 * 1000;

type CleanupStep = {
  table: string;
  remove: () => Promise<number>;
};

export type AgentRetentionCleanupResult = {
  deleted: Record<string, number>;
  stoppedByBudget: boolean;
  skipped: boolean;
};

@Injectable()
export class AgentRetentionService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AgentRetentionService.name);
  private readonly dryRun = process.env[AGENT_GATEWAY_RETENTION_DRY_RUN_ENV] === "1";
  private timer?: ReturnType<typeof setInterval>;
  private startupTimer?: ReturnType<typeof setTimeout>;
  private running = false;
  private round = 0;

  constructor(private readonly entityManager: EntityManager) {}

  onApplicationBootstrap() {
    this.startupTimer = setTimeout(() => {
      this.runCleanup();
      this.timer = setInterval(() => this.runCleanup(), AGENT_GATEWAY_RETENTION_CLEANUP_INTERVAL_MS);
      this.unref(this.timer);
    }, AGENT_GATEWAY_RETENTION_INITIAL_DELAY_MS);
    this.unref(this.startupTimer);
  }

  onApplicationShutdown() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.timer) clearInterval(this.timer);
  }

  async cleanupExpiredRecords(now = Date.now()): Promise<AgentRetentionCleanupResult> {
    if (this.running) {
      return { deleted: {}, stoppedByBudget: false, skipped: true };
    }
    this.running = true;
    const startedAt = Date.now();
    const em = this.entityManager.fork();
    const recordCutoff = now - AGENT_GATEWAY_RECORD_RETENTION_DAYS * DAY_MS;
    const tokenCutoff = now - AGENT_GATEWAY_TOKEN_RETENTION_DAYS * DAY_MS;
    const codeCutoff = now - AGENT_GATEWAY_AUTHORIZATION_CODE_RETENTION_DAYS * DAY_MS;
    const steps: CleanupStep[] = [
      {
        table: "agent_app_binding",
        remove: () => this.deleteBatch(em, AgentAppBinding, { createdAt: { $lt: recordCutoff } }, { createdAt: "asc" }),
      },
      {
        table: "agent_audit",
        remove: () => this.deleteBatch(em, AgentAudit, { createdAt: { $lt: recordCutoff } }, { createdAt: "asc" }),
      },
      {
        table: "agent_write_proposal",
        remove: () => this.deleteBatch(em, AgentWriteProposal, {
          status: { $in: AGENT_WRITE_TERMINAL_STATUSES },
          updatedAt: { $lt: recordCutoff },
        }, { updatedAt: "asc" }),
      },
      {
        table: "agent_run",
        remove: () => this.deleteBatch(em, AgentRun, {
          status: { $in: AGENT_RUN_TERMINAL_STATUSES },
          createdAt: { $lt: recordCutoff },
        }, { createdAt: "asc" }),
      },
      {
        table: "agent_authorization_code",
        remove: () => this.deleteBatch(em, AgentAuthorizationCode, { expiresAt: { $lt: codeCutoff } }, { expiresAt: "asc" }),
      },
      {
        table: "agent_token",
        remove: () => this.deleteBatch(em, AgentToken, {
          $or: [
            { expiresAt: { $lt: tokenCutoff } },
            { revokedAt: { $ne: null, $lt: tokenCutoff } },
          ],
        }, { expiresAt: "asc" }),
      },
      {
        table: "agent_session",
        remove: () => this.deleteBatch(em, AgentSession, {
          $or: [
            { expiresAt: { $lt: recordCutoff } },
            { revokedAt: { $ne: null, $lt: recordCutoff } },
          ],
        }, { expiresAt: "asc" }),
      },
      {
        table: "agent_delegation_grant",
        remove: () => this.deleteBatch(em, AgentDelegationGrant, {
          $or: [
            { expiresAt: { $lt: recordCutoff } },
            { revokedAt: { $ne: null, $lt: recordCutoff } },
          ],
        }, { expiresAt: "asc" }),
      },
      {
        table: "agent_client",
        remove: () => this.deleteRevokedClients(em, recordCutoff),
      },
    ];

    const offset = this.round % steps.length;
    this.round += 1;
    const orderedSteps = [...steps.slice(offset), ...steps.slice(0, offset)];
    const deleted: Record<string, number> = {};
    let stoppedByBudget = false;
    try {
      for (const step of orderedSteps) {
        if (Date.now() - startedAt >= AGENT_GATEWAY_RETENTION_BUDGET_MS) {
          stoppedByBudget = true;
          break;
        }
        try {
          const count = await step.remove();
          if (count > 0) deleted[step.table] = count;
        } catch (error) {
          this.logger.warn(
            `agent retention cleanup failed for ${step.table}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const total = Object.values(deleted).reduce((sum, count) => sum + count, 0);
      if (total > 0 || stoppedByBudget) {
        const detail = Object.entries(deleted).map(([table, count]) => `${table}=${count}`).join(", ") || "none";
        this.logger.log(
          `agent retention cleanup completed: total=${total}, ${detail}, duration=${Date.now() - startedAt}ms, stoppedByBudget=${stoppedByBudget}${this.dryRun ? ", dryRun=true" : ""}`,
        );
      } else {
        this.logger.debug("agent retention cleanup: nothing to remove");
      }
      return { deleted, stoppedByBudget, skipped: false };
    } finally {
      this.running = false;
    }
  }

  private runCleanup() {
    void this.cleanupExpiredRecords().catch(error => {
      this.logger.warn(
        `agent retention cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async deleteBatch(
    em: EntityManager,
    entity: EntityName<AnyEntity>,
    where: FilterQuery<AnyEntity>,
    orderBy: Record<string, "asc" | "desc">,
  ): Promise<number> {
    const repository = em.getRepository(entity);
    const rows = await repository.find(where, {
      fields: ["id"],
      orderBy,
      limit: AGENT_GATEWAY_RETENTION_BATCH_SIZE,
    });
    if (!rows.length) return 0;
    let ids = rows.map(row => row.id);
    if (entity === AgentWriteProposal || entity === AgentRun || entity === AgentAudit) {
      const field = entity === AgentWriteProposal ? "proposalId" : entity === AgentRun ? "runId" : "auditId";
      const pending = await em.find(AgentQuotaReceipt, { acknowledged: false, [field]: { $in: ids } });
      const protectedIds = new Set(pending.map(row => row[field]));
      ids = ids.filter(id => !protectedIds.has(id));
    }
    if (this.dryRun || !ids.length) return ids.length;
    return repository.nativeDelete({ id: { $in: ids } } as FilterQuery<AnyEntity>);
  }

  private async deleteRevokedClients(em: EntityManager, cutoff: number): Promise<number> {
    const clientRepository = em.getRepository(AgentClient);
    const candidates = await clientRepository.find({
      revokedAt: { $ne: null, $lt: cutoff },
    } as FilterQuery<AgentClient>, {
      fields: ["id"],
      orderBy: { revokedAt: "asc" },
      limit: AGENT_GATEWAY_RETENTION_BATCH_SIZE,
    });
    if (!candidates.length) return 0;

    const ids = candidates.map(client => client.id);
    const [tokens, sessions, grants, codes] = await Promise.all([
      em.getRepository(AgentToken).find({ clientId: { $in: ids } }),
      em.getRepository(AgentSession).find({ agentClientId: { $in: ids } }),
      em.getRepository(AgentDelegationGrant).find({ agentClientId: { $in: ids } }),
      em.getRepository(AgentAuthorizationCode).find({ clientId: { $in: ids } }),
    ]);
    const inUse = new Set([
      ...tokens.map(item => item.clientId),
      ...sessions.map(item => item.agentClientId),
      ...grants.map(item => item.agentClientId),
      ...codes.map(item => item.clientId),
    ]);
    const removableIds = ids.filter(id => !inUse.has(id));
    if (!removableIds.length) return 0;
    if (this.dryRun) return removableIds.length;
    return clientRepository.nativeDelete({ id: { $in: removableIds } } as FilterQuery<AgentClient>);
  }

  private unref(timer: ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>) {
    (timer as unknown as { unref?: () => void }).unref?.();
  }
}
