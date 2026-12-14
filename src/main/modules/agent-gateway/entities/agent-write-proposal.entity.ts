import { Entity, Property, Unique } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type {
  AgentApprovalMode,
  AgentGatewayConfirmedBy,
  AgentGatewayWriteRiskLevel,
  AgentWriteAction,
  AgentWriteProposalError,
  AgentWriteProposalKind,
  AgentWriteProposalResult,
  AgentWriteProposalStatus,
  AgentWriteUndoSnapshot,
} from "@common/types/agentGateway";

@Entity({ tableName: "agent_write_proposal" })
@Unique({
  name: "agent_write_proposal_idempotency_unique",
  properties: ["principalAccountId", "agentClientId", "idempotencyKey"],
})
export class AgentWriteProposal {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    tokenId: string = "";

  @Property({ nullable: true })
    traceId?: string = null;

  @Property()
    principalAccountId: string = "";

  @Property()
    agentClientId: string = "";

  @Property()
    sessionId: string = "";

  @Property()
    grantId: string = "";

  @Property()
    kind: AgentWriteProposalKind = "record_write";

  @Property()
    action: AgentWriteAction = "create_record";

  @Property({ nullable: true })
    targetType?: string = null;

  @Property()
    riskLevel: AgentGatewayWriteRiskLevel = "L1";

  @Property()
    appId: string = "";

  @Property()
    tableId: string = "";

  @Property({ nullable: true })
    recordUuid?: string = null;

  @Property()
    targetUuid: string = "";

  @Property({ type: "json" })
    fieldIds: string[] = [];

  @Property({ nullable: true })
    flowId?: string = null;

  @Property({ nullable: true, type: "json" })
    payload: Record<string, unknown> | null = null;

  @Property({ length: 64 })
    payloadHash: string = "";

  
  @Property({ nullable: true, length: 64 })
    baseSign?: string = null;

  @Property({ nullable: true, length: 4000 })
    diffSummary?: string = null;

  @Property({ nullable: true, type: "json" })
    operationMeta: Record<string, unknown> | null = null;

  @Property({ length: 128 })
    idempotencyKey: string = "";

  @Property()
    status: AgentWriteProposalStatus = "pending_approval";

  @Property({ nullable: true })
    approvalMode?: AgentApprovalMode = "ask";

  
  @Property({ nullable: true })
    confirmedBy?: AgentGatewayConfirmedBy;

  @Property({ nullable: true, columnType: "bigint" })
    approvedAt?: number = null;

  @Property({ nullable: true })
    approvedByAccountId?: string = null;

  @Property({ nullable: true, columnType: "bigint" })
    rejectedAt?: number = null;

  @Property({ nullable: true })
    rejectedByAccountId?: string = null;

  @Property({ nullable: true, columnType: "bigint" })
    executedAt?: number = null;

  @Property({ nullable: true, columnType: "bigint" })
    cancelledAt?: number = null;

  @Property({ nullable: true })
    cancelReason?: string = null;

  @Property({ nullable: true, type: "json" })
    result: AgentWriteProposalResult | null = null;

  @Property({ nullable: true, type: "json" })
    error: AgentWriteProposalError | null = null;

  
  @Property({ nullable: true, type: "json" })
    undoSnapshot: AgentWriteUndoSnapshot | null = null;

  @Property({ nullable: true, columnType: "bigint" })
    undoExpiresAt?: number = null;

  @Property({ nullable: true, columnType: "bigint" })
    undoneAt?: number = null;

  
  @Property({ nullable: true })
    undoProposalId?: string = null;

  
  @Property({ nullable: true })
    undoOfProposalId?: string = null;

  @Property({ nullable: true })
    runId?: string = null;

  @Property({ columnType: "bigint" })
    expiresAt: number = Date.now();

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ columnType: "bigint" })
    updatedAt: number = Date.now();
}
