import { Entity, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type { AgentGatewayClientType } from "@common/types/agentGateway";

@Entity({ tableName: "agent_client" })
export class AgentClient {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    name: string = "";

  @Property({ nullable: true })
    description: string = "";

  @Property()
    ownerAccountId: string = "";

  @Property({ nullable: true, type: "json" })
    redirectUris: string[] = [];

  @Property({ nullable: true })
    clientType: AgentGatewayClientType = "oauth";

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ columnType: "bigint" })
    updatedAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    revokedAt?: number = null;

  @Property({ nullable: true, columnType: "bigint" })
    lastSeenAt?: number = null;
}
