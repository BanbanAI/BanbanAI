import { Injectable } from "@nestjs/common";
import type { AgentApprovalMode } from "@common/types/agentGateway";
import { serverConfig, updateConfig, type AgentGatewayConfig } from "@main/config";
import { AgentGatewayError } from "./agent-gateway.error";
import {
  AGENT_GATEWAY_ACCESS_TOKEN_TTL_MS,
  AGENT_GATEWAY_DEFAULT_EVENT_HEARTBEAT_SECONDS,
  AGENT_GATEWAY_DEFAULT_GRANT_TTL_MS,
  AGENT_GATEWAY_DEFAULT_MAX_CONCURRENT_READS,
  AGENT_GATEWAY_DEFAULT_MAX_REQUESTS_PER_MINUTE,
  AGENT_GATEWAY_DEFAULT_MAX_ROWS_PER_READ,
  AGENT_GATEWAY_DEFAULT_MAX_TARGETS_PER_BATCH,
  AGENT_GATEWAY_DEFAULT_MAX_BATCH_WRITE_RECORDS,
  AGENT_GATEWAY_DEFAULT_READ_TIMEOUT_MS,
  AGENT_GATEWAY_DEFAULT_MAX_WRITE_PROPOSALS_PER_HOUR,
  AGENT_GATEWAY_DEFAULT_WRITE_PROPOSAL_TTL_MS,
  AGENT_GATEWAY_MAX_BATCH_WRITE_ENV,
  AGENT_GATEWAY_MAX_BATCH_WRITE_RECORDS_LIMIT,
  AGENT_GATEWAY_MAX_GRANT_TTL_MS,
  AGENT_GATEWAY_MAX_WRITE_PROPOSAL_TTL_MINUTES,
  AGENT_GATEWAY_MIN_WRITE_PROPOSAL_TTL_MINUTES,
  AGENT_GATEWAY_WRITE_PROPOSAL_TTL_STEP_MINUTES,
  AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS,
} from "./agent-gateway.constants";

const MINUTE = 60 * 1000;
const MINUTES_PER_HOUR = 60;
const DAY = 24 * 60 * MINUTE;

export type ResolvedAgentGatewayConfig = {
  enabled: boolean;
  mcpPort: number;
  employeeAccessEnabled: boolean;
  employeeWriteEnabled: boolean;
  agentApprovalModesEnabled: boolean;
  agentMaxApprovalMode: AgentApprovalMode;
  agentEmployeeBuildEnabled: boolean;
  agentTaskActionsEnabled: boolean;
  accessTokenTtlMs: number;
  refreshTokenTtlMs: number;
  maxConcurrentRuns: number;
  failedAppRetentionDays: number;
  grantTtlMs: number;
  maxGrantTtlMs: number;
  writeProposalTtlMs: number;
  maxWriteProposalsPerHour: number;
  maxRowsPerRead: number;
  maxTargetsPerBatch: number;
  maxBatchWriteRecords: number;
  maxRequestsPerMinute: number;
  maxConcurrentReads: number;
  readTimeoutMs: number;
  eventHeartbeatSeconds: number;
};

export const AGENT_GATEWAY_DEFAULT_CONFIG: ResolvedAgentGatewayConfig = {
  enabled: true,
  mcpPort: 16667,
  employeeAccessEnabled: false,
  employeeWriteEnabled: true,
  agentApprovalModesEnabled: true,
  agentMaxApprovalMode: "full",
  agentEmployeeBuildEnabled: true,
  agentTaskActionsEnabled: true,
  accessTokenTtlMs: AGENT_GATEWAY_ACCESS_TOKEN_TTL_MS,
  refreshTokenTtlMs: AGENT_GATEWAY_REFRESH_TOKEN_TTL_MS,
  maxConcurrentRuns: 2,
  failedAppRetentionDays: 7,
  grantTtlMs: AGENT_GATEWAY_DEFAULT_GRANT_TTL_MS,
  maxGrantTtlMs: AGENT_GATEWAY_MAX_GRANT_TTL_MS,
  writeProposalTtlMs: AGENT_GATEWAY_DEFAULT_WRITE_PROPOSAL_TTL_MS,
  maxWriteProposalsPerHour: AGENT_GATEWAY_DEFAULT_MAX_WRITE_PROPOSALS_PER_HOUR,
  maxRowsPerRead: AGENT_GATEWAY_DEFAULT_MAX_ROWS_PER_READ,
  maxTargetsPerBatch: AGENT_GATEWAY_DEFAULT_MAX_TARGETS_PER_BATCH,
  maxBatchWriteRecords: AGENT_GATEWAY_DEFAULT_MAX_BATCH_WRITE_RECORDS,
  maxRequestsPerMinute: AGENT_GATEWAY_DEFAULT_MAX_REQUESTS_PER_MINUTE,
  maxConcurrentReads: AGENT_GATEWAY_DEFAULT_MAX_CONCURRENT_READS,
  readTimeoutMs: AGENT_GATEWAY_DEFAULT_READ_TIMEOUT_MS,
  eventHeartbeatSeconds: AGENT_GATEWAY_DEFAULT_EVENT_HEARTBEAT_SECONDS,
};

const toPositiveNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};


const alignWriteProposalTtlMinutes = (minutes: number): number => Math.min(
  AGENT_GATEWAY_MAX_WRITE_PROPOSAL_TTL_MINUTES,
  Math.max(
    AGENT_GATEWAY_MIN_WRITE_PROPOSAL_TTL_MINUTES,
    Math.round(minutes / AGENT_GATEWAY_WRITE_PROPOSAL_TTL_STEP_MINUTES)
      * AGENT_GATEWAY_WRITE_PROPOSAL_TTL_STEP_MINUTES,
  ),
);

const toBoolean = (value: unknown, fallback: boolean): boolean => (
  typeof value === "boolean" ? value : fallback
);

const toApprovalMode = (value: unknown, fallback: AgentApprovalMode): AgentApprovalMode => (
  value === "ask" || value === "auto" || value === "full" ? value : fallback
);

const EMPLOYEE_ACCESS_ENV = "AGENT_GATEWAY_EMPLOYEE_ACCESS";
const EMPLOYEE_WRITE_ENV = "AGENT_GATEWAY_EMPLOYEE_WRITE";
const APPROVAL_MODES_ENV = "AGENT_GATEWAY_APPROVAL_MODES";
const MAX_APPROVAL_MODE_ENV = "AGENT_GATEWAY_MAX_APPROVAL_MODE";
const EMPLOYEE_BUILD_ENV = "AGENT_GATEWAY_EMPLOYEE_BUILD";
const TASK_ACTIONS_ENV = "AGENT_GATEWAY_TASK_ACTIONS";

@Injectable()
export class AgentGatewayConfigService {
  // Undefined means a legacy platform. An empty string means no worker is ready.
  desktopEndpoint?: string;
  desktopError?: string;
  onChange?: () => void;

  get(): ResolvedAgentGatewayConfig {
    const source: AgentGatewayConfig = serverConfig.agentGateway || {};
    const envEmployeeAccess = process.env[EMPLOYEE_ACCESS_ENV];
    const employeeAccessEnabled = toBoolean(
      source.employeeAccessEnabled,
      envEmployeeAccess === undefined
        ? AGENT_GATEWAY_DEFAULT_CONFIG.employeeAccessEnabled
        : envEmployeeAccess === "1" || envEmployeeAccess === "true",
    );
    const envEmployeeWrite = process.env[EMPLOYEE_WRITE_ENV];
    const employeeWriteEnabled = toBoolean(
      source.employeeWriteEnabled,
      envEmployeeWrite === undefined
        ? AGENT_GATEWAY_DEFAULT_CONFIG.employeeWriteEnabled
        : envEmployeeWrite === "1" || envEmployeeWrite === "true",
    );
    const envApprovalModes = process.env[APPROVAL_MODES_ENV];
    const agentApprovalModesEnabled = toBoolean(
      source.agentApprovalModesEnabled,
      envApprovalModes === undefined
        ? AGENT_GATEWAY_DEFAULT_CONFIG.agentApprovalModesEnabled
        : envApprovalModes !== "0" && envApprovalModes !== "false",
    );
    const agentMaxApprovalMode = toApprovalMode(
      source.agentMaxApprovalMode,
      toApprovalMode(
        process.env[MAX_APPROVAL_MODE_ENV],
        AGENT_GATEWAY_DEFAULT_CONFIG.agentMaxApprovalMode,
      ),
    );
    const envEmployeeBuild = process.env[EMPLOYEE_BUILD_ENV];
    const agentEmployeeBuildEnabled = toBoolean(
      source.agentEmployeeBuildEnabled,
      envEmployeeBuild === undefined
        ? AGENT_GATEWAY_DEFAULT_CONFIG.agentEmployeeBuildEnabled
        : envEmployeeBuild === "1" || envEmployeeBuild === "true",
    );
    const envTaskActions = process.env[TASK_ACTIONS_ENV];
    const agentTaskActionsEnabled = toBoolean(
      source.agentTaskActionsEnabled,
      envTaskActions === undefined
        ? AGENT_GATEWAY_DEFAULT_CONFIG.agentTaskActionsEnabled
        : envTaskActions === "1" || envTaskActions === "true",
    );
    const grantTtlDays = toPositiveNumber(
      source.grantTtlDays,
      AGENT_GATEWAY_DEFAULT_CONFIG.grantTtlMs / DAY,
    );
    const maxGrantTtlDays = Math.max(
      grantTtlDays,
      toPositiveNumber(source.maxGrantTtlDays, AGENT_GATEWAY_DEFAULT_CONFIG.maxGrantTtlMs / DAY),
    );
    const maxBatchWriteRecords = Math.min(
      AGENT_GATEWAY_MAX_BATCH_WRITE_RECORDS_LIMIT,
      Math.max(1, Math.floor(toPositiveNumber(
        source.maxBatchWriteRecords ?? process.env[AGENT_GATEWAY_MAX_BATCH_WRITE_ENV],
        AGENT_GATEWAY_DEFAULT_CONFIG.maxBatchWriteRecords,
      ))),
    );

    const writeProposalTtlMinutes = alignWriteProposalTtlMinutes(
      toPositiveNumber(
        source.writeProposalTtlMinutes,
        AGENT_GATEWAY_DEFAULT_CONFIG.writeProposalTtlMs / MINUTE,
      ),
    );

    return {
      enabled: source.enabled !== false,
      mcpPort: Number.isInteger(source.mcpPort) && source.mcpPort! > 0 && source.mcpPort! <= 65535
        ? source.mcpPort! : AGENT_GATEWAY_DEFAULT_CONFIG.mcpPort,
      employeeAccessEnabled,
      employeeWriteEnabled,
      agentApprovalModesEnabled,
      agentMaxApprovalMode,
      agentEmployeeBuildEnabled,
      agentTaskActionsEnabled,
      accessTokenTtlMs: toPositiveNumber(source.accessTokenTtlMinutes, AGENT_GATEWAY_DEFAULT_CONFIG.accessTokenTtlMs / MINUTE) * MINUTE,
      refreshTokenTtlMs: toPositiveNumber(source.refreshTokenTtlDays, AGENT_GATEWAY_DEFAULT_CONFIG.refreshTokenTtlMs / DAY) * DAY,
      maxConcurrentRuns: toPositiveNumber(source.maxConcurrentRuns, AGENT_GATEWAY_DEFAULT_CONFIG.maxConcurrentRuns),
      failedAppRetentionDays: toPositiveNumber(source.failedAppRetentionDays, AGENT_GATEWAY_DEFAULT_CONFIG.failedAppRetentionDays),
      grantTtlMs: grantTtlDays * DAY,
      maxGrantTtlMs: maxGrantTtlDays * DAY,
      writeProposalTtlMs: writeProposalTtlMinutes * MINUTE,
      maxWriteProposalsPerHour: toPositiveNumber(
        source.maxWriteProposalsPerHour,
        AGENT_GATEWAY_DEFAULT_CONFIG.maxWriteProposalsPerHour,
      ),
      maxRowsPerRead: toPositiveNumber(source.maxRowsPerRead, AGENT_GATEWAY_DEFAULT_CONFIG.maxRowsPerRead),
      maxTargetsPerBatch: toPositiveNumber(source.maxTargetsPerBatch, AGENT_GATEWAY_DEFAULT_CONFIG.maxTargetsPerBatch),
      maxBatchWriteRecords,
      maxRequestsPerMinute: toPositiveNumber(source.maxRequestsPerMinute, AGENT_GATEWAY_DEFAULT_CONFIG.maxRequestsPerMinute),
      maxConcurrentReads: toPositiveNumber(source.maxConcurrentReads, AGENT_GATEWAY_DEFAULT_CONFIG.maxConcurrentReads),
      readTimeoutMs: toPositiveNumber(source.readTimeoutMs, AGENT_GATEWAY_DEFAULT_CONFIG.readTimeoutMs),
      eventHeartbeatSeconds: toPositiveNumber(source.eventHeartbeatSeconds, AGENT_GATEWAY_DEFAULT_CONFIG.eventHeartbeatSeconds),
    };
  }

  async update(patch: Partial<AgentGatewayConfig>): Promise<ResolvedAgentGatewayConfig> {
    const next: AgentGatewayConfig = {
      ...(serverConfig.agentGateway || {}),
      ...patch,
    };
    if (next.writeProposalTtlMinutes !== undefined) {
      const writeProposalTtlMinutes = Number(next.writeProposalTtlMinutes);
      if (
        !Number.isInteger(writeProposalTtlMinutes)
        || writeProposalTtlMinutes % AGENT_GATEWAY_WRITE_PROPOSAL_TTL_STEP_MINUTES !== 0
        || writeProposalTtlMinutes < AGENT_GATEWAY_MIN_WRITE_PROPOSAL_TTL_MINUTES
        || writeProposalTtlMinutes > AGENT_GATEWAY_MAX_WRITE_PROPOSAL_TTL_MINUTES
      ) {
        throw new AgentGatewayError(
          "CONFIG_INVALID",
          `操作确认窗口需为 ${AGENT_GATEWAY_MIN_WRITE_PROPOSAL_TTL_MINUTES / MINUTES_PER_HOUR}`
            + ` 到 ${AGENT_GATEWAY_MAX_WRITE_PROPOSAL_TTL_MINUTES / MINUTES_PER_HOUR} 小时，`
            + `按 ${AGENT_GATEWAY_WRITE_PROPOSAL_TTL_STEP_MINUTES / MINUTES_PER_HOUR} 小时递增。`,
        );
      }
      next.writeProposalTtlMinutes = writeProposalTtlMinutes;
    }
    if (next.maxWriteProposalsPerHour !== undefined) {
      const maxWriteProposalsPerHour = Number(next.maxWriteProposalsPerHour);
      if (!Number.isInteger(maxWriteProposalsPerHour) || maxWriteProposalsPerHour < 1) {
        throw new AgentGatewayError("CONFIG_INVALID", "每小时写入申请上限需为正整数。");
      }
      next.maxWriteProposalsPerHour = maxWriteProposalsPerHour;
    }
    await updateConfig("agentGateway", next);
    this.onChange?.();
    return this.get();
  }

  toPublicConfig(config = this.get(), publicBaseUrl?: string, local = true) {
    const origin = publicBaseUrl ? publicBaseUrl.replace(/\/+$/, "") : "";
    const mcpUrl = !config.enabled || this.desktopEndpoint === "" ? ""
      : local && this.desktopEndpoint ? this.desktopEndpoint : origin ? `${origin}/mcp` : "";
    const isLocalAddress = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(local && this.desktopEndpoint ? new URL(this.desktopEndpoint).origin : origin);
    return {
      enabled: config.enabled,
      agentError: this.desktopError,
      employeeAccessEnabled: config.employeeAccessEnabled,
      
      employeeWriteEnabled: config.employeeAccessEnabled && config.employeeWriteEnabled,
      agentApprovalModesEnabled: config.agentApprovalModesEnabled,
      agentMaxApprovalMode: config.agentMaxApprovalMode,
      agentEmployeeBuildEnabled: config.employeeAccessEnabled && config.agentEmployeeBuildEnabled,
      agentTaskActionsEnabled: config.employeeAccessEnabled && config.agentTaskActionsEnabled,
      mcpUrl,
      publicBaseUrl: origin,
      isLocalAddress,
      accessTokenTtlMinutes: Math.round(config.accessTokenTtlMs / MINUTE),
      refreshTokenTtlDays: Math.round(config.refreshTokenTtlMs / DAY),
      maxConcurrentRuns: config.maxConcurrentRuns,
      grantTtlDays: Math.round(config.grantTtlMs / DAY),
      maxGrantTtlDays: Math.round(config.maxGrantTtlMs / DAY),
      writeProposalTtlMinutes: Math.round(config.writeProposalTtlMs / MINUTE),
      maxWriteProposalsPerHour: config.maxWriteProposalsPerHour,
      maxRowsPerRead: config.maxRowsPerRead,
      maxTargetsPerBatch: config.maxTargetsPerBatch,
      maxBatchWriteRecords: config.maxBatchWriteRecords,
      maxRequestsPerMinute: config.maxRequestsPerMinute,
      maxConcurrentReads: config.maxConcurrentReads,
      eventHeartbeatSeconds: config.eventHeartbeatSeconds,
    };
  }
}
