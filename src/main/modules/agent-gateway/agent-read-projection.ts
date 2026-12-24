import type { AgentExecutionSummary } from "@common/types/agentGateway";
import type {
  AiGetAppMemoryOutput,
  AiReadAppDataOutput,
  AiSearchAppsOutput,
} from "@main/modules/ai/ai.types";

export type AgentReadProjectionOptions = {
  isAdmin: boolean;
  maxRows: number;
  hiddenFieldTokens?: string[];
  internalTableTokens?: string[];
};

export type AgentReadProjectionResult<T> = {
  value: T;
  permission: AgentExecutionSummary;
  warnings: Array<{ code: string; message: string; details?: Record<string, unknown> }>;
  redactedTextCount: number;
  truncated: boolean;
};

const STRUCTURAL_FORBIDDEN_KEYS = new Set([
  "accessibleAppsSignature",
  "warmupState",
  "levels",
  "tableId",
  "tableName",
  "score",
  "topScore",
  "topScoreGap",
  "topScoreRatio",
  "convergence",
  "resultSignature",
  "candidateWeakSignature",
  "noNewCandidates",
  "topCandidateStable",
  "stableTopCandidateRounds",
  "evidenceBreakdown",
  "ambiguitySignals",
  "achievedConcurrency",
  "circuitBroken",
]);

const EMPLOYEE_FORBIDDEN_KEYS = new Set([
  "rowCountApprox",
  "enumSketches",
]);

const IDENTIFIER_KEYS = new Set([
  "appId",
  "sourceId",
  "targetId",
  "fieldId",
  "uid",
  "id",
  "traceId",
  "runId",
  "tokenId",
  "grantId",
  "sessionId",
  "clientId",
  "appName",
  "sourceName",
  "label",
]);

const PATH_PATTERN = /(?:[A-Za-z]:[\\/]|(?:^|\s)\/(?:Users|home|var|tmp|opt)\/|\.(?:sqlite|sqlite3|db)\b|(?:[A-Za-z0-9_.-]+[\\/]){2,}[A-Za-z0-9_.-]+)/i;

const normalizeTokens = (values?: string[]) => new Set(
  (Array.isArray(values) ? values : [])
    .map(item => String(item || "").trim().toLowerCase())
    .filter(item => item.length > 1),
);

const createTextScanner = (options: AgentReadProjectionOptions) => {
  const hiddenTokens = normalizeTokens(options.hiddenFieldTokens);
  const tableTokens = normalizeTokens(options.internalTableTokens);
  let redacted = 0;
  let truncated = false;

  const isSensitive = (text: string) => {
    const normalized = text.toLowerCase();
    for (const token of hiddenTokens) {
      if (normalized.includes(token)) return true;
    }
    for (const token of tableTokens) {
      if (normalized.includes(token)) return true;
    }
    return PATH_PATTERN.test(text);
  };

  const scan = (value: any, key = ""): any => {
    if (typeof value === "string") {
      if (IDENTIFIER_KEYS.has(key)) {
        return value;
      }
      if (isSensitive(value)) {
        redacted += 1;
        return "";
      }
      return value;
    }
    if (Array.isArray(value)) {
      const items = value
        .map(item => scan(item, key))
        .filter(item => item !== "" && item !== undefined && item !== null);
      return items;
    }
    if (value && typeof value === "object") {
      const result: Record<string, any> = {};
      for (const [entryKey, entryValue] of Object.entries(value)) {
        if (STRUCTURAL_FORBIDDEN_KEYS.has(entryKey)) {
          continue;
        }
        if (!options.isAdmin && EMPLOYEE_FORBIDDEN_KEYS.has(entryKey)) {
          continue;
        }
        const scanned = scan(entryValue, entryKey);
        if (scanned !== undefined) {
          result[entryKey] = scanned;
        }
      }
      return result;
    }
    return value;
  };

  return {
    scan,
    markTruncated: () => {
      truncated = true;
    },
    finish: () => ({ redactedTextCount: redacted, truncated }),
  };
};

const toArray = (value: any): any[] => (Array.isArray(value) ? value : []);

const uniqueStrings = (values: any[]): string[] => Array.from(new Set(
  values.map(item => String(item || "").trim()).filter(Boolean),
));

const projectRecord = (record: any) => (record && typeof record === "object" ? { ...record } : {});

const projectTargetRef = (target: any) => {
  if (!target || typeof target !== "object") return undefined;
  return {
    type: target.type,
    id: target.id,
    ...(target.appId ? { appId: target.appId } : {}),
    ...(target.name ? { name: target.name } : {}),
  };
};

const projectViewProfile = (profile: any, visibleSourceIds: Set<string>) => {
  if (!profile || typeof profile !== "object") return undefined;
  const documentViews = toArray(profile.documentViews)
    .filter(item => visibleSourceIds.has(String(item?.sourceId || "").trim()))
    .map(item => ({
      viewId: item.viewId,
      viewName: item.viewName,
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      contract: item.contract,
    }));
  return {
    summary: String(profile.summary || ""),
    documentViews,
    formViewSourceIds: uniqueStrings(toArray(profile.formViewSourceIds))
      .filter(id => visibleSourceIds.has(id)),
    tableViewSourceIds: uniqueStrings(toArray(profile.tableViewSourceIds))
      .filter(id => visibleSourceIds.has(id)),
  };
};

const projectWorkflowProfile = (profile: any, visibleSourceIds: Set<string>) => {
  if (!profile || typeof profile !== "object") return undefined;
  const sourceIds = uniqueStrings(toArray(profile.sourceIds))
    .filter(id => visibleSourceIds.has(id));
  return {
    hasWorkflow: sourceIds.length > 0 && Boolean(profile.hasWorkflow),
    sourceIds,
    summary: String(profile.summary || ""),
  };
};

const projectSemanticProfile = (profile: any) => {
  if (!profile || typeof profile !== "object") return undefined;
  return {
    summary: profile.summary,
    derivedSummary: profile.derivedSummary,
    businessDomain: profile.businessDomain,
    primaryUseCases: toArray(profile.primaryUseCases),
    keyEntities: toArray(profile.keyEntities),
    keyActions: toArray(profile.keyActions),
    featureTags: toArray(profile.featureTags),
    relationOverview: toArray(profile.relationOverview),
    sourceRoleHints: toArray(profile.sourceRoleHints),
    doNotUseFor: toArray(profile.doNotUseFor),
    confidence: profile.confidence,
    evidenceCount: profile.evidenceCount,
    lastVerifiedAt: profile.lastVerifiedAt,
    generatedBy: profile.generatedBy,
  };
};

const projectDataProfile = (profile: any, isAdmin: boolean) => {
  if (!profile || typeof profile !== "object") return undefined;
  return {
    rowCountBucket: profile.rowCountBucket || "unknown",
    ...(isAdmin && profile.rowCountApprox !== undefined ? { rowCountApprox: profile.rowCountApprox } : {}),
    lastCountedAt: profile.lastCountedAt,
    viewTypes: profile.viewTypes,
    hasWorkflow: profile.hasWorkflow,
    ...(isAdmin ? { enumSketches: toArray(profile.enumSketches) } : {}),
  };
};

const projectSourceKeyFields = (fields: any) => toArray(fields).map(field => ({
  id: field?.id,
  name: field?.name,
  type: field?.type,
  semanticType: field?.semanticType,
  displayMeta: field?.displayMeta,
}));

const projectSourceFields = (fields: any) => toArray(fields).map(field => ({
  id: field?.id,
  name: field?.name,
  type: field?.type,
  semanticType: field?.semanticType,
  nullable: field?.nullable,
  displayMeta: field?.displayMeta,
}));

const projectQueryHints = (hints: any) => ({
  keywordFields: uniqueStrings(toArray(hints?.keywordFields)),
  filterFields: uniqueStrings(toArray(hints?.filterFields)),
  timeFields: uniqueStrings(toArray(hints?.timeFields)),
  metricFields: uniqueStrings(toArray(hints?.metricFields)),
  entityFields: uniqueStrings(toArray(hints?.entityFields)),
});

const buildExecutionSummary = (summary: any) => {
  if (!summary || typeof summary !== "object") return undefined;
  return {
    strategy: summary.strategy,
    executionPreference: summary.executionPreference,
    returnMode: summary.returnMode,
    partialPolicy: summary.partialPolicy,
    partial: Boolean(summary.partial),
    succeededCount: summary.succeededCount,
    failedCount: summary.failedCount,
    queuedCount: summary.queuedCount,
    timedOutCount: summary.timedOutCount,
    ...(summary.durationMs !== undefined ? { durationMs: summary.durationMs } : {}),
  };
};

const truncateRecords = (
  records: any,
  maxRows: number,
  onTruncated: () => void,
): any[] => {
  const rows = toArray(records);
  if (rows.length <= maxRows) return rows.map(projectRecord);
  onTruncated();
  return rows.slice(0, maxRows).map(projectRecord);
};

const projectPerTargetResult = (
  item: any,
  maxRows: number,
  onTruncated: () => void,
) => ({
  target: projectTargetRef(item?.target),
  ok: Boolean(item?.ok),
  kind: item?.kind,
  ...(item?.answerText !== undefined ? { answerText: item.answerText } : {}),
  ...(item?.itemsText !== undefined ? { itemsText: item.itemsText } : {}),
  ...(item?.total !== undefined ? { total: item.total } : {}),
  ...(item?.matchedCount !== undefined ? { matchedCount: item.matchedCount } : {}),
  ...(item?.returnedRows !== undefined ? { returnedRows: item.returnedRows } : {}),
  ...(item?.resultCount !== undefined ? { resultCount: item.resultCount } : {}),
  fields: uniqueStrings(toArray(item?.fields)),
  records: truncateRecords(item?.records, maxRows, onTruncated),
  aggregation: item?.aggregation || null,
  analysisResult: item?.analysisResult || undefined,
  ...(item?.error ? { error: item.error } : {}),
  durationMs: item?.durationMs,
  ...(item?.timedOut ? { timedOut: true } : {}),
  ...(item?.queued ? { queued: true } : {}),
});

const projectReadResult = (
  result: any,
  maxRows: number,
  onTruncated: () => void,
) => {
  if (!result || typeof result !== "object") return result;
  const base = {
    kind: result.kind,
    summary: result.summary,
    answerText: result.answerText,
    itemsText: result.itemsText,
    fields: uniqueStrings(toArray(result.fields)),
    records: truncateRecords(result.records, maxRows, onTruncated),
    aggregation: result.aggregation || null,
    executionSummary: buildExecutionSummary(result.executionSummary),
  };
  if (result.kind === "record_analysis") {
    return {
      ...base,
      total: result.total,
      matchedCount: result.matchedCount,
      returnedRows: result.returnedRows,
      resultCount: result.resultCount,
      analysisResult: result.analysisResult,
    };
  }
  if (result.kind === "record_total") {
    return {
      ...base,
      total: result.total,
      matchedCount: result.matchedCount,
    };
  }
  if (result.kind === "batch_record_rows" || result.kind === "batch_record_total" || result.kind === "batch_record_aggregate") {
    return {
      ...base,
      mergedTotal: result.mergedTotal,
      mergedResultCount: result.mergedResultCount,
      mergedReturnedRows: result.mergedReturnedRows,
      mergedFields: uniqueStrings(toArray(result.mergedFields)),
      mergedRecords: truncateRecords(result.mergedRecords, maxRows, onTruncated),
      mergedAggregation: result.mergedAggregation || null,
      perTargetResults: toArray(result.perTargetResults)
        .map(item => projectPerTargetResult(item, maxRows, onTruncated)),
      partial: Boolean(result.partial),
      failedTargets: toArray(result.failedTargets).map(item => ({
        id: item?.id,
        name: item?.name,
        error: item?.error,
        ...(item?.timedOut ? { timedOut: true } : {}),
        ...(item?.queued ? { queued: true } : {}),
      })),
      succeededTargets: toArray(result.succeededTargets).map(item => ({
        id: item?.id,
        name: item?.name,
      })),
    };
  }
  return {
    ...base,
    total: result.total,
    matchedCount: result.matchedCount,
    returnedRows: result.returnedRows,
    resultCount: result.resultCount,
  };
};

const buildSearchPermissionReport = (
  output: AiSearchAppsOutput,
  projectedApps: any[],
  isAdmin: boolean,
  hiddenFieldTokens: string[],
): AgentExecutionSummary => ({
  appCount: projectedApps.length,
  sourceCount: projectedApps.reduce((sum, app) => sum + Number(app?.capabilities?.sourceCount || 0), 0),
  fieldCount: 0,
  dataScope: "row_permission",
  hasHiddenSources: false,
  hasHiddenFields: !isAdmin && hiddenFieldTokens.length > 0,
  countsSuppressed: !isAdmin,
  partiallyFailed: false,
});

const buildMemoryPermissionReport = (
  output: AiGetAppMemoryOutput,
  projected: any,
  isAdmin: boolean,
  hiddenFieldTokens: string[],
): AgentExecutionSummary => ({
  appCount: 1,
  sourceCount: projected.sources.length,
  fieldCount: projected.sources.reduce((sum: number, source: any) => sum + toArray(source.fields).length, 0),
  dataScope: "row_permission",
  hasHiddenSources: Number(output?.app?.counts?.sourceCount || 0) > projected.sources.length,
  hasHiddenFields: !isAdmin && hiddenFieldTokens.length > 0,
  countsSuppressed: !isAdmin,
  partiallyFailed: false,
});

const buildReadPermissionReport = (
  output: AiReadAppDataOutput,
  projected: any,
  isAdmin: boolean,
  hiddenFieldTokens: string[],
): AgentExecutionSummary => ({
  appCount: 1,
  sourceCount: uniqueStrings(toArray(projected?.resolved?.targets).map((item: any) => item?.id)).length,
  fieldCount: uniqueStrings(toArray(projected?.result?.fields)).length,
  dataScope: "row_permission",
  hasHiddenSources: false,
  hasHiddenFields: !isAdmin && hiddenFieldTokens.length > 0,
  countsSuppressed: !isAdmin,
  partiallyFailed: output.status === "partial",
});

export const projectAgentSearchAppsOutput = (
  output: AiSearchAppsOutput,
  options: AgentReadProjectionOptions,
): AgentReadProjectionResult<Record<string, any>> => {
  const scanner = createTextScanner(options);
  const apps = toArray(output.apps).map(app => ({
    appId: app?.appId,
    appName: app?.appName,
    summary: app?.summary,
    matchReasons: toArray(app?.matchReasons),
    memoryStatus: app?.memoryStatus,
    capabilities: {
      sourceCount: Number(app?.capabilities?.sourceCount || 0),
      supportsRecords: Boolean(app?.capabilities?.supportsRecords),
    },
    evidenceStrength: app?.evidenceStrength,
  }));
  const projected = {
    tool: "search_apps",
    status: "ok",
    summary: output.summary,
    intent: output.intent,
    apps,
    totalAccessible: output.totalAccessible,
    totalMatched: output.totalMatched,
    totalReturned: apps.length,
    returned: apps.length,
    offset: Number(output.offset || 0),
    truncated: Boolean(output.truncated),
    ...(output.truncated ? { nextOffset: Number(output.offset || 0) + apps.length } : {}),
    requiresDisambiguation: Boolean(output.requiresDisambiguation),
  };
  const scanned = scanner.scan(projected);
  const meta = scanner.finish();
  return {
    value: scanned,
    permission: buildSearchPermissionReport(output, apps, options.isAdmin, options.hiddenFieldTokens || []),
    warnings: [],
    redactedTextCount: meta.redactedTextCount,
    truncated: false,
  };
};

export const projectAgentGetAppMemoryOutput = (
  output: AiGetAppMemoryOutput,
  options: AgentReadProjectionOptions,
): AgentReadProjectionResult<Record<string, any>> => {
  const scanner = createTextScanner(options);
  const sources = toArray(output.sources);
  const visibleSourceIds = new Set(sources.map(source => String(source?.sourceId || "").trim()).filter(Boolean));
  const projected = {
    tool: "get_app_memory",
    app: {
      appId: output.app.appId,
      appName: output.app.appName,
      appKind: output.app.appKind,
      summary: output.app.summary,
      domainKeywords: toArray(output.app.domainKeywords),
      answerBoundaries: toArray(output.app.answerBoundaries),
      memoryStatus: output.app.memoryStatus,
      viewProfile: projectViewProfile(output.app.viewProfile, visibleSourceIds),
      workflowProfile: projectWorkflowProfile(output.app.workflowProfile, visibleSourceIds),
      entryPoints: toArray(output.app.entryPoints)
        .filter(item => visibleSourceIds.has(String(item?.targetId || "").trim()))
        .map(item => ({
          mode: item.mode,
          targetType: item.targetType,
          targetId: item.targetId,
          label: item.label,
          summary: item.summary,
          priority: item.priority,
        })),
      semanticProfile: projectSemanticProfile(output.app.semanticProfile),
      counts: { sourceCount: sources.length },
    },
    sources: sources.map(source => ({
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      kind: source.kind,
      role: source.role,
      memoryStatus: source.memoryStatus,
      summary: source.summary,
      whenToUse: source.whenToUse,
      viewTypes: toArray(source.viewTypes),
      hasWorkflow: Boolean(source.hasWorkflow),
      rowCountBucket: source.rowCountBucket,
      dataProfile: projectDataProfile(source.dataProfile, options.isAdmin),
      keyFields: projectSourceKeyFields(source.keyFields),
      recordRouteHints: toArray(source.recordRouteHints),
      typicalQuestions: toArray(source.typicalQuestions),
      fields: projectSourceFields(source.fields),
      relations: toArray(source.relations),
      queryHints: projectQueryHints(source.queryHints),
      doNotUseFor: toArray(source.doNotUseFor),
    })),
    evidenceProfile: output.evidenceProfile,
  };
  const scanned = scanner.scan(projected);
  const meta = scanner.finish();
  return {
    value: scanned,
    permission: buildMemoryPermissionReport(output, projected, options.isAdmin, options.hiddenFieldTokens || []),
    warnings: [],
    redactedTextCount: meta.redactedTextCount,
    truncated: false,
  };
};

export const projectAgentReadAppDataOutput = (
  output: AiReadAppDataOutput,
  options: AgentReadProjectionOptions,
): AgentReadProjectionResult<Record<string, any>> => {
  const scanner = createTextScanner(options);
  const onTruncated = () => scanner.markTruncated();
  const projected = {
    tool: "read_app_data",
    status: output.status,
    summary: output.summary,
    relativeTimeFilterMissing: output.relativeTimeFilterMissing,
    decision: output.decision,
    resolved: {
      appId: output.resolved?.appId,
      appName: output.resolved?.appName,
      mode: output.resolved?.mode,
      ...(output.resolved?.target ? { target: projectTargetRef(output.resolved.target) } : {}),
      targets: toArray(output.resolved?.targets).map(projectTargetRef).filter(Boolean),
    },
    result: projectReadResult(output.result, options.maxRows, onTruncated),
    evidence: toArray(output.evidence).map(item => ({
      kind: item?.kind,
      index: item?.index,
      preview: item?.preview,
      record: projectRecord(item?.record),
    })),
  };
  const scanned = scanner.scan(projected);
  const meta = scanner.finish();
  const warnings = [
    ...(Array.isArray(output.warnings) ? output.warnings : []),
    ...(meta.truncated
      ? [{
        code: "READ_RESULT_TRUNCATED",
        message: `结果已按网关单次读取上限 ${options.maxRows} 行截断。`,
        details: { maxRows: options.maxRows },
      }]
      : []),
  ];
  if (meta.truncated) {
    scanned.truncated = true;
    if (scanned.result && typeof scanned.result === "object") {
      (scanned.result as Record<string, any>).truncated = true;
    }
  }
  return {
    value: scanned,
    permission: buildReadPermissionReport(output, projected, options.isAdmin, options.hiddenFieldTokens || []),
    warnings,
    redactedTextCount: meta.redactedTextCount,
    truncated: meta.truncated,
  };
};
