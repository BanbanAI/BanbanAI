import { Injectable, Logger } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentDelegationGrant, AgentSession } from "./entities";

@Injectable()
export class AgentGrantRenewalService {
  private readonly logger = new Logger(AgentGrantRenewalService.name);

  constructor(
    private readonly entityManager: EntityManager,
    private readonly configService: AgentGatewayConfigService,
  ) {}

  async renewForAccount(accountId: string, now = Date.now()): Promise<number> {
    const config = this.configService.get();
    const principalAccountId = String(accountId || "").trim();
    if (!config.employeeAccessEnabled || !principalAccountId) {
      return 0;
    }
    try {
      const sessions = await this.entityManager.getRepository(AgentSession).find({
        principalAccountId,
        status: "active",
      });
      let renewed = 0;
      for (const session of sessions) {
        if (session.revokedAt || session.expiresAt <= now) continue;
        const grants = await this.entityManager.getRepository(AgentDelegationGrant).find({
          sessionId: session.id,
          status: "active",
        });
        for (const grant of grants) {
          if (grant.revokedAt || grant.expiresAt <= now) continue;
          
          const requestedTtlMs = Number(grant.consentSnapshot?.ttlMs);
          const ttlMs = Number.isFinite(requestedTtlMs) && requestedTtlMs > 0
            ? requestedTtlMs
            : config.grantTtlMs;
          const nextExpiresAt = now + ttlMs;
          if (nextExpiresAt <= grant.expiresAt && nextExpiresAt <= session.expiresAt) continue;
          grant.expiresAt = Math.max(grant.expiresAt, nextExpiresAt);
          grant.updatedAt = now;
          session.expiresAt = Math.max(session.expiresAt, nextExpiresAt);
          session.updatedAt = now;
          renewed += 1;
        }
      }
      if (renewed) {
        await this.entityManager.flush();
      }
      return renewed;
    } catch (error) {
      this.logger.warn(`agent grant auto renew failed: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }
}
