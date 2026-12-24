import { Entity, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type { AgentGatewayScope } from "@common/types/agentGateway";

@Entity({ tableName: "agent_authorization_code" })
export class AgentAuthorizationCode {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property({ unique: true })
    codeHash: string = "";

  @Property()
    clientId: string = "";

  @Property()
    principalAccountId: string = "";

  @Property({ nullable: true })
    sessionId?: string = null;

  @Property({ nullable: true })
    grantId?: string = null;

  @Property()
    redirectUri: string = "";

  @Property({ type: "json" })
    scopes: AgentGatewayScope[] = [];

  @Property()
    codeChallenge: string = "";

  @Property()
    codeChallengeMethod: string = "S256";

  @Property({ columnType: "bigint" })
    expiresAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    consumedAt?: number = null;

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();
}
