import { Entity, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type { AgentGatewayScope, AgentGatewayTokenType } from "@common/types/agentGateway";

@Entity({ tableName: "agent_token" })
export class AgentToken {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    clientId: string = "";

  @Property()
    principalAccountId: string = "";

  @Property()
    runAsAccountId: string = "";

  @Property({ nullable: true })
    sessionId?: string = null;

  @Property({ nullable: true })
    grantId?: string = null;

  @Property()
    tokenType: AgentGatewayTokenType = "access";

  @Property({ unique: true })
    tokenHash: string = "";

  @Property({ nullable: true })
    tokenHint: string = "";

  @Property({ type: "json" })
    scopes: AgentGatewayScope[] = [];

  @Property({ columnType: "bigint" })
    expiresAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    revokedAt?: number = null;

  @Property({ nullable: true, columnType: "bigint" })
    lastUsedAt?: number = null;

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ nullable: true })
    rotatedFromTokenId?: string = null;
}
