import { Entity, Index, Property, Unique } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";
import type {
  AgentGatewayExecutionMode,
  AgentGatewayRunAsAccountType,
  AgentRunAttemptRecord,
  AgentRunError,
  AgentRunKind,
  AgentRunStatus,
  AgentRunStepRecord,
} from "@common/types/agentGateway";

@Entity({ tableName: "agent_run" })
@Unique({ name: "agent_run_idempotency_unique", properties: ["principalAccountId", "agentClientId", "idempotencyKey"] })
@Index({ name: "agent_run_created_at_idx", properties: ["createdAt"] })
export class AgentRun {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    tokenId: string = "";

  @Property()
    principalAccountId: string = "";

  @Property()
    agentClientId: string = "";

  @Property({ nullable: true })
    kind?: AgentRunKind = null;

  @Property({ nullable: true })
    sessionId?: string = null;

  @Property({ nullable: true })
    grantId?: string = null;

  @Property({ nullable: true })
    traceId?: string = null;

  @Property({ nullable: true })
    executionMode?: AgentGatewayExecutionMode = null;

  @Property({ nullable: true })
    runAsAccountType?: AgentGatewayRunAsAccountType = null;

  @Property({ nullable: true, type: "json" })
    requestSummary: Record<string, unknown> | null = null;

  @Property({ nullable: true, type: "json" })
    resultSummary: Record<string, unknown> | null = null;

  @Property({ nullable: true, type: "json" })
    events: Record<string, unknown>[] | null = null;

  @Property({ length: 128 })
    idempotencyKey: string = "";

  @Property({ length: 64 })
    requestHash: string = "";

  @Property({ length: 64 })
    planHash: string = "";

  @Property({ nullable: true, type: "json" })
    originalPlan: Record<string, unknown> | null = null;

  @Property({ nullable: true, type: "json" })
    normalizedPlan: Record<string, unknown> | null = null;

  @Property({ nullable: true })
    appId?: string = null;

  @Property()
    status: AgentRunStatus = "queued";

  @Property()
    attempt: number = 1;

  @Property({ type: "json" })
    attempts: AgentRunAttemptRecord[] = [];

  @Property({ nullable: true })
    currentStep?: string = null;

  @Property({ type: "json" })
    steps: AgentRunStepRecord[] = [];

  @Property({ type: "json" })
    objectCheckpoints: Record<string, unknown> = {};

  @Property({ type: "json" })
    expectedDesignSigns: Record<string, unknown> = {};

  @Property({ nullable: true, type: "json" })
    error: AgentRunError | null = null;

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();

  @Property({ columnType: "bigint" })
    updatedAt: number = Date.now();

  @Property({ nullable: true, columnType: "bigint" })
    completedAt?: number = null;
}
