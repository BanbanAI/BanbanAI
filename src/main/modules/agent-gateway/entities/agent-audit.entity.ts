import { Entity, Index, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type { AgentAuditResultStatus } from "@common/types/agentGateway";

@Entity({ tableName: "agent_audit" })
@Index({ name: "agent_audit_created_at_idx", properties: ["createdAt"] })
export class AgentAudit {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property({ nullable: true })
    accountId: string = "";

  @Property({ nullable: true })
    agentClientId: string = "";

  @Property({ nullable: true })
    tokenId: string = "";

  @Property({ nullable: true })
    runId: string = "";

  @Property({ nullable: true })
    sessionId?: string = null;

  @Property({ nullable: true })
    grantId?: string = null;

  @Property({ nullable: true })
    runAsAccountId?: string = null;

  @Property({ nullable: true })
    executionMode?: string = null;

  @Property({ nullable: true })
    riskLevel?: string = null;

  @Property({ nullable: true, type: "json" })
    trimmingSummary: Record<string, unknown> | null = null;

  @Property({ nullable: true })
    traceId?: string = null;

  @Property()
    toolName: string = "";

  @Property({ nullable: true })
    appId: string = "";

  @Property({ nullable: true })
    planHash: string = "";

  @Property({ nullable: true, type: "json" })
    inputSummary: Record<string, unknown> | null = null;

  @Property()
    resultStatus: AgentAuditResultStatus = "success";

  @Property({ nullable: true })
    errorCode: string = "";

  @Property({ default: 0 })
    quotaCost: number = 0;

  @Property()
    durationMs: number = 0;

  @Property({ nullable: true })
    ip: string = "";

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();
}
