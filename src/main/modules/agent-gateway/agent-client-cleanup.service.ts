import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import {
  AGENT_GATEWAY_ANONYMOUS_CLIENT_CLEANUP_INTERVAL_MS,
  AGENT_GATEWAY_ANONYMOUS_CLIENT_TTL_MS,
} from "./agent-gateway.constants";
import {
  AgentAuthorizationCode,
  AgentClient,
  AgentDelegationGrant,
  AgentSession,
  AgentToken,
} from "./entities";


@Injectable()
export class AgentClientCleanupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AgentClientCleanupService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(private readonly entityManager: EntityManager) {}

  onApplicationBootstrap() {
    void this.cleanupAnonymousClients();
    this.timer = setInterval(
      () => void this.cleanupAnonymousClients(),
      AGENT_GATEWAY_ANONYMOUS_CLIENT_CLEANUP_INTERVAL_MS,
    );
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  onApplicationShutdown() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  async cleanupAnonymousClients(now = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const clientRepository = this.entityManager.getRepository(AgentClient);
      const candidates = await clientRepository.find({
        ownerAccountId: "",
        createdAt: { $lt: now - AGENT_GATEWAY_ANONYMOUS_CLIENT_TTL_MS },
      });
      if (!candidates.length) return 0;

      const ids = candidates.map(client => client.id);
      const [tokens, sessions, grants, codes] = await Promise.all([
        this.entityManager.getRepository(AgentToken).find({ clientId: { $in: ids } }),
        this.entityManager.getRepository(AgentSession).find({ agentClientId: { $in: ids } }),
        this.entityManager.getRepository(AgentDelegationGrant).find({ agentClientId: { $in: ids } }),
        this.entityManager.getRepository(AgentAuthorizationCode).find({ clientId: { $in: ids } }),
      ]);
      const inUse = new Set([
        ...tokens.map(item => item.clientId),
        ...sessions.map(item => item.agentClientId),
        ...grants.map(item => item.agentClientId),
        ...codes.map(item => item.clientId),
      ]);
      const removableIds = ids.filter(id => !inUse.has(id));
      if (!removableIds.length) return 0;

      await clientRepository.nativeDelete({ id: { $in: removableIds } });
      this.logger.log(`removed ${removableIds.length} stale anonymous agent client(s)`);
      return removableIds.length;
    } catch (error) {
      this.logger.warn(
        `agent anonymous client cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }
}
