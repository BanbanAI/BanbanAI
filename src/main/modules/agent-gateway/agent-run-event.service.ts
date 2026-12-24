import { Injectable } from "@nestjs/common";
import {
  AGENT_GATEWAY_SCOPE,
  AGENT_RUN_KIND,
  type AgentGatewayRequestContext,
  type AgentRunEvent,
  type AgentRunEventType,
} from "@common/types/agentGateway";
import { hasAgentGatewayScopes, isAgentRunTerminalStatus } from "@common/utils/agentGateway";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import type { AgentRun } from "./entities";

const EVENT_DATA_KEYS: Record<AgentRunEventType, string[]> = {
  "run.started": ["runId", "tool", "traceId", "startedAt"],
  "tool.started": ["tool", "targetCount", "startedAt"],
  "tool.completed": ["status", "rowCount", "fieldCount", "durationMs", "trimmingSummary"],
  "tool.failed": ["errorCode", "message", "retryable"],
  "run.completed": ["status", "summary", "durationMs"],
  heartbeat: ["timestamp"],
  error: ["errorCode", "message"],
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
);

const parseLastEventId = (value: unknown): number => {
  const parsed = Number(String(value ?? "").trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
};

const pickKeys = (source: Record<string, unknown>, keys: string[]) => (
  keys.reduce<Record<string, unknown>>((result, key) => {
    if (source[key] !== undefined) result[key] = source[key];
    return result;
  }, {})
);

@Injectable()
export class AgentRunEventService {
  constructor(private readonly configService: AgentGatewayConfigService) {}

  assertReadRunAccess(context: AgentGatewayRequestContext, run: AgentRun): void {
    if (run.kind !== AGENT_RUN_KIND.APP_READ && run.kind !== AGENT_RUN_KIND.APP_WRITE) {
      throw new AgentGatewayError("RUN_EVENTS_UNAVAILABLE", "该运行不提供读取事件。");
    }
    if (!hasAgentGatewayScopes(context.scopes, [AGENT_GATEWAY_SCOPE.DATA_READ])) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "访问令牌缺少所需权限。", {
        details: { requiredScopes: [AGENT_GATEWAY_SCOPE.DATA_READ], grantedScopes: context.scopes },
      });
    }
    if (!context.sessionId || !run.sessionId) {
      throw new AgentGatewayError("SESSION_REQUIRED", "缺少授权会话，请重新授权。");
    }
    if (context.sessionId !== run.sessionId) {
      throw new AgentGatewayError("RUN_EVENTS_UNAVAILABLE", "运行记录不存在。");
    }
  }

  getSummary(context: AgentGatewayRequestContext, run: AgentRun) {
    this.assertReadRunAccess(context, run);
    return {
      runId: run.id,
      kind: run.kind,
      tool: typeof run.requestSummary?.tool === "string" ? run.requestSummary.tool : null,
      appId: run.appId || null,
      status: run.status,
      traceId: run.traceId || null,
      sessionId: run.sessionId || null,
      grantId: run.grantId || null,
      requestSummary: run.requestSummary || {},
      resultSummary: run.resultSummary || null,
      error: run.error || null,
      events: this.projectEvents(run),
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      completedAt: run.completedAt || null,
    };
  }

  replay(
    context: AgentGatewayRequestContext,
    run: AgentRun,
    lastEventId?: string,
  ): AgentRunEvent[] {
    this.assertReadRunAccess(context, run);
    return this.replayEvents(run, lastEventId);
  }

  replayEvents(run: AgentRun, lastEventId?: string): AgentRunEvent[] {
    const events = this.projectEvents(run);
    const lastSeq = parseLastEventId(lastEventId);
    return lastSeq > 0 ? events.filter(event => event.seq > lastSeq) : events;
  }

  projectEvents(run: AgentRun): AgentRunEvent[] {
    const rawEvents = Array.isArray(run.events) ? run.events : [];
    const events: AgentRunEvent[] = [];
    for (const item of rawEvents) {
      if (!isRecord(item)) continue;
      const type = String(item.type || "") as AgentRunEventType;
      const keys = EVENT_DATA_KEYS[type];
      if (!keys) continue;
      const seq = Number(item.seq);
      if (!Number.isInteger(seq) || seq < 1) continue;
      events.push({
        seq,
        type,
        at: Number(item.at) || 0,
        data: pickKeys(isRecord(item.data) ? item.data : {}, keys),
      });
    }
    return events.sort((left, right) => left.seq - right.seq);
  }

  formatEvent(event: AgentRunEvent): string {
    return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
  }

  formatHeartbeat(now = Date.now()): string {
    return `event: heartbeat\ndata: ${JSON.stringify({ timestamp: now })}\n\n`;
  }

  formatError(error: unknown): string {
    const errorCode = error instanceof AgentGatewayError
      ? error.code
      : "AGENT_GATEWAY_INTERNAL_ERROR";
    const message = error instanceof Error ? error.message : "事件流已中断。";
    return `event: error\ndata: ${JSON.stringify({ errorCode, message })}\n\n`;
  }

  isTerminal(run: AgentRun): boolean {
    return isAgentRunTerminalStatus(run.status);
  }

  getHeartbeatMs(): number {
    return Math.max(1, this.configService.get().eventHeartbeatSeconds) * 1000;
  }
}
