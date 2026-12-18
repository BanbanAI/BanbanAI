import { Entity, Property } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type {
  AgentApprovalMode,
  AgentDelegationAppScope,
  AgentDelegationConsentSnapshot,
  AgentDelegationDataScope,
  AgentDelegationFieldScope,
  AgentDelegationGrantStatus,
  AgentDelegationToolScope,
  AgentGatewayRiskLevel,
  AgentGatewayScope,
} from "@common/types/agentGateway";

@Entity({ tableName: "agent_delegation_grant" })
export class AgentDelegationGrant {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    principalAccountId: string = "";

  @Property()
    agentClientId: string = "";

  @Property()
    sessionId: string = "";

  @Property({ type: "json" })
    scopes: AgentGatewayScope[] = [];

  @Property({ type: "json" })
    appScope: AgentDelegationAppScope = { mode: "all_visible" };

  @Property({ type: "json" })
    toolScope: AgentDelegationToolScope = { tools: [] };

  @Property({ type: "json" })
    fieldScope: AgentDelegationFieldScope = { mode: "all_readable" };

  @Property({ type: "json" })
    dataScope: AgentDelegationDataScope = { mode: "inherit" };

  @Property()
    riskCeiling: AgentGatewayRiskLevel = "L0";

  
  @Property({ nullable: true })
    approvalMode?: AgentApprovalMode = "ask";

  @Property()
    status: AgentDelegationGrantStatus = "active";

  @Property()
    version: number = 1;

  @Property({ type: "json" })
    consentSnapshot: AgentDelegationConsentSnapshot | null = null;

  @Property({ columnType: "bigint" })
    expiresAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    revokedAt?: number = null;

  @Property({ nullable: true })
    revokedByAccountId?: string = null;

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ columnType: "bigint" })
    updatedAt: number = Date.now();
}
