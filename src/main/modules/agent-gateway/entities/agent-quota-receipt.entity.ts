import { Entity, Index, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";

// One durable outbox row per authorization, independent of business retention.
@Entity({ tableName: "agent_quota_receipt" })
@Index({ properties: ["runId", "attempt"] })
@Index({ properties: ["acknowledged"] })
export class AgentQuotaReceipt {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 64 })
    id: string;
  @Property() deploymentId: string = "";
  @Property() tool: string = "";
  @Property() accountId: string = "";
  @Property() runId: string = "";
  @Property() attempt: number = 0;
  @Property() proposalId: string = "";
  @Property() units: number = 0;
  @Property() outcome: string = "";
  @Property() acknowledged: boolean = false;
  @Property() auditId: string = "";
  @Property() reason: string = "";
  @Property() checkedAt: number = 0;
  @Property() retryAt: number = 0;
  @Property() generation: string = "";
  @Property() ownerPid: number = 0;
  @Property() deliveryToken: string = "";
  @Property() deliveryExpiresAt: number = 0;
  @Property() deliveryName: string = "";
  @Property() dispatched: boolean = false;
}
