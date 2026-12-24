import { Entity, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type {
  AgentGatewayScope,
  AgentSessionAuthMethod,
  AgentSessionStatus,
} from "@common/types/agentGateway";

@Entity({ tableName: "agent_session" })
export class AgentSession {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    principalAccountId: string = "";

  @Property()
    agentClientId: string = "";

  @Property()
    authMethod: AgentSessionAuthMethod = "oauth";

  @Property({ nullable: true })
    grantId?: string = null;

  @Property({ type: "json" })
    scopes: AgentGatewayScope[] = [];

  @Property()
    status: AgentSessionStatus = "active";

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ columnType: "bigint" })
    expiresAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    lastSeenAt?: number = null;

  @Property({ nullable: true, columnType: "bigint" })
    revokedAt?: number = null;

  @Property({ nullable: true })
    revokeReason?: string = null;

  @Property({ nullable: true })
    sourceIp?: string = null;

  @Property({ nullable: true })
    userAgent?: string = null;

  @Property({ columnType: "bigint" })
    updatedAt: number = Date.now();
}
