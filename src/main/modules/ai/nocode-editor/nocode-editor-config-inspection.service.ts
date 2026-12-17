import { Injectable, Inject } from '@nestjs/common'
import { readdir, stat } from 'fs/promises'
import { join } from 'path'
import { NOCODES_DIR } from '@main/constants'
import { ProjectService } from '@main/modules/project/project.services'
import { getFormReleaseNocodeBody } from '@main/utils/nocode'
import type { NocodeBody } from '@common/types/nocode'
import type { Table } from '@common/types/project'
import type {
  ConfigInspectionIssue,
  ConfigInspectionIssueDraft,
  ConfigInspectionLayer,
  ConfigInspectionLiveSnapshot,
  ConfigInspectionOptions,
  ConfigInspectionOrigin,
  ConfigInspectionResult,
  ConfigInspectionScope,
  ConfigInspectionSeverity,
  ConfigInspectionStats,
  ConfigInspectionSummary,
  ConfigInspectionTargetForm,
} from '@common/types/configInspection'
import { inspectFormFormulas } from '@common/utils/configInspection/formulaInspection'
import { inspectFormFields } from '@common/utils/configInspection/fieldInspection'
import { inspectFormRules } from '@common/utils/configInspection/formInspection'
import { inspectFlows } from '@common/utils/configInspection/flowInspection'
import { buildInspectionSnapshot } from '@common/utils/configInspection/snapshot'
import { getConfigInspectionRuleDefinition } from '@common/utils/configInspection/registry'
import { inspectFlowFieldReferences } from './nocode-editor-flow-field-inspection'
import { inspectFlowNodeFormulas } from './nocode-editor-flow-formula-inspection'

type InspectOrigin = ConfigInspectionOrigin

type CachedInspection = {
  version: string
  expiresAt: number
  issues: ConfigInspectionIssue[]
  stats: ConfigInspectionStats
  notices: string[]
  tableParents: Record<string, string>
  tableNames: Record<string, string>
}

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
const MAX_RESULT_CHARS = 12000
const CURRENT_FORM_MAX_RESULT_CHARS = 24000
const CACHE_TTL_MS = 10 * 60 * 1000
const CACHE_MAX_APPS = 8
const SUMMARY_TOP_ERROR_LIMIT = 10

const SUBFORM_RULE_CONFIG_LABEL_KEYS: Record<string, string> = {
  'aggregation-rules': 'configInspection.subformRuleLabels.aggregationRules',
  'data-fill-rules': 'configInspection.subformRuleLabels.dataFillRules',
  'deduplication-field': 'configInspection.subformRuleLabels.deduplicationField',
  'sub-fields-visible.conditions': 'configInspection.subformRuleLabels.subFieldsVisibleConditions',
  'sub-fields-visible.widgetIds': 'configInspection.subformRuleLabels.subFieldsVisibleWidgetIds',
}

const FLOW_NODE_CONFIG_LABEL_KEYS: Record<string, string> = {
  changeType: 'configInspection.flowNodeConfigLabels.changeType',
  method: 'configInspection.flowNodeConfigLabels.method',
  category: 'configInspection.flowNodeConfigLabels.approvalType',
  branches: 'configInspection.flowNodeConfigLabels.branches',
  targetTableUID: 'configInspection.flowNodeConfigLabels.targetTableUID',
}

const FLOW_NODE_REFERENCE_LABEL_KEYS: Record<string, string> = {
  revertRange: 'configInspection.flowNodeReferenceLabels.revertRange',
  rejectSkipNodeIds: 'configInspection.flowNodeReferenceLabels.rejectSkipNodeIds',
  'timeout.rules.backNodeId': 'configInspection.flowNodeReferenceLabels.timeoutBackNode',
}

const SEVERITY_RANK: Record<ConfigInspectionSeverity, number> = {
  error: 0,
  warning: 1,
}

const ORIGIN_RANK: Record<ConfigInspectionOrigin, number> = {
  draft: 0,
  release: 1,
}

const LAYER_RANK: Record<ConfigInspectionLayer, number> = {
  field: 0,
  form: 1,
  flow: 2,
}

const normalizeText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
)

const clampInteger = (value: unknown, fallback: number, min: number, max: number) => {
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(numberValue)))
}

const translate = (key: string, params?: Record<string, unknown>) => (
  global.i18next.t(key, params)
)

const getIssueTokenParam = (issue: ConfigInspectionIssue) => {
  const params = issue.params || {}
  return normalizeText(params.referencePath)
    || normalizeText(params.functionName)
    || normalizeText(params.detail)
}

const buildIssueDedupeKey = (issue: ConfigInspectionIssue) => [
  issue.origin,
  issue.code,
  issue.target.tableUID || '',
  issue.target.fieldUID || '',
  issue.path,
  normalizeText(issue.params?.formulaKind),
  getIssueTokenParam(issue),
  normalizeText(issue.evidence).slice(0, 120),
].join('|')

const buildInspectedIssue = (input: {
  draft: ConfigInspectionIssueDraft
  origin: InspectOrigin
}): ConfigInspectionIssue => {
  const definition = getConfigInspectionRuleDefinition(input.draft.code)
  const params: Record<string, unknown> = { ...(input.draft.params || {}) }
  if (!normalizeText(params.tableName)) {
    params.tableName = normalizeText(input.draft.target.tableName) || normalizeText(input.draft.target.tableUID)
  }
  if (!normalizeText(params.fieldName)) {
    params.fieldName = normalizeText(input.draft.target.fieldName) || normalizeText(input.draft.target.fieldUID)
  }
  const formulaKind = normalizeText(params.formulaKind)
  if (formulaKind) {
    params.formulaKindLabel = formulaKind === 'compute'
      ? translate('configInspection.formulaKind.compute')
      : translate('configInspection.formulaKind.defaultValue')
  } else if (!normalizeText(params.formulaKindLabel)) {
    params.formulaKindLabel = translate('configInspection.formulaKind.config')
  }
  const referenceLabel = normalizeText(params.referenceLabel)
  if (referenceLabel) {
    params.referenceName = referenceLabel
  } else if (normalizeText(params.referencePath)) {
    params.referenceName = normalizeText(params.referencePath)
  }
  if (input.draft.code === 'FIELD_SUBFORM_RULE_REFERENCE_NOT_FOUND') {
    const configKey = normalizeText(params.configKey)
    if (configKey) {
      const labelKey = SUBFORM_RULE_CONFIG_LABEL_KEYS[configKey]
      params.configKeyLabel = labelKey ? translate(labelKey) : configKey
    }
  }
  if (input.draft.code === 'FLOW_NODE_CONFIG_MISSING') {
    const configKey = normalizeText(params.configKey)
    if (configKey) {
      const labelKey = FLOW_NODE_CONFIG_LABEL_KEYS[configKey]
      params.configKeyLabel = labelKey ? translate(labelKey) : configKey
    }
  }
  if (input.draft.code === 'FLOW_NODE_REFERENCE_INVALID') {
    const configKey = normalizeText(params.configKey)
    if (configKey) {
      const labelKey = FLOW_NODE_REFERENCE_LABEL_KEYS[configKey]
      params.configKeyLabel = labelKey ? translate(labelKey) : configKey
    }
  }
  const duplicateLabels = Array.isArray(params.duplicateLabels)
    ? params.duplicateLabels.map(normalizeText).filter(Boolean)
    : []
  const duplicateUID = normalizeText(params.duplicateUID)
  if (duplicateLabels.length) {
    params.duplicateUIDLabel = translate('configInspection.duplicateUIDLabel', {
      labels: duplicateLabels.join(translate('configInspection.listSeparator')),
      uid: duplicateUID,
    })
  } else if (duplicateUID) {
    params.duplicateUIDLabel = duplicateUID
  }
  const referenceUID = normalizeText(params.referenceUID)
  if (referenceUID) {
    const referenceType = normalizeText(params.referenceType) === 'widget' ? 'widget' : 'field'
    const typeLabel = translate(`configInspection.idLabels.${referenceType}`)
    const typeIDLabel = translate('configInspection.idLabels.item', {
      typeLabel,
      id: referenceUID,
    })
    const referenceName = normalizeText(params.referenceName)
    params.referenceDisplay = referenceName && referenceName !== referenceUID
      ? translate('configInspection.idLabels.referenceWithName', {
        typeLabel,
        name: referenceName,
        idLabel: typeIDLabel,
      })
      : translate('configInspection.idLabels.referenceWithoutName', {
        typeLabel,
        idLabel: typeIDLabel,
      })
  }
  const ruleID = normalizeText(params.ruleID)
  if (ruleID) {
    params.ruleIDLabel = translate('configInspection.idLabels.item', {
      typeLabel: translate('configInspection.idLabels.rule'),
      id: ruleID,
    })
  }

  return {
    ...input.draft,
    severity: definition.severity,
    layer: definition.layer,
    origin: input.origin,
    params,
    message: translate(definition.messageKey, params),
    fixHint: translate(definition.fixHintKey, params),
  }
}

const compactIssueForSummary = (issue: ConfigInspectionIssue) => ({
  code: issue.code,
  severity: issue.severity,
  layer: issue.layer,
  origin: issue.origin,
  target: {
    tableUID: issue.target.tableUID,
    tableName: issue.target.tableName,
    fieldUID: issue.target.fieldUID,
    fieldName: issue.target.fieldName,
  },
  path: issue.path,
  message: issue.message,
})

const buildSummary = (
  issues: ConfigInspectionIssue[],
  stats: ConfigInspectionStats,
): ConfigInspectionSummary => {
  const byOrigin: Record<ConfigInspectionOrigin, number> = { draft: 0, release: 0 }
  const byLayer: Record<ConfigInspectionLayer, number> = { field: 0, form: 0, flow: 0 }
  const byCode: Record<string, number> = {}
  let errorCount = 0
  let warningCount = 0

  for (const issue of issues) {
    byOrigin[issue.origin] += 1
    byLayer[issue.layer] += 1
    byCode[issue.code] = (byCode[issue.code] || 0) + 1
    if (issue.severity === 'error') {
      errorCount += 1
    } else {
      warningCount += 1
    }
  }

  return {
    total: issues.length,
    errorCount,
    warningCount,
    byOrigin,
    byLayer,
    byCode,
    topErrors: issues
      .filter(issue => issue.severity === 'error')
      .slice(0, SUMMARY_TOP_ERROR_LIMIT)
      .map(compactIssueForSummary),
    stats,
  }
}

@Injectable()
export class NocodeEditorConfigInspectionService {
  private readonly cache = new Map<string, CachedInspection>()

  constructor(
    @Inject(NOCODES_DIR) private readonly nocodesDir: string,
    private readonly projectService: ProjectService,
  ) {
  }

  async inspect(
    nocodeId: string,
    options: ConfigInspectionOptions = {},
    liveSnapshot?: ConfigInspectionLiveSnapshot | null,
  ): Promise<ConfigInspectionResult> {
    const safeNocodeId = normalizeText(nocodeId)
    if (!safeNocodeId) {
      throw new Error(translate('configInspection.configNotSaved'))
    }

    const configVersion = await this.readConfigVersion(safeNocodeId)
    const activeFormId = normalizeText(options.activeFormId)
    const activeProcessVersion = Number(options.processVersion)
    const baseVersion = activeFormId && Number.isInteger(activeProcessVersion) && activeProcessVersion > 0
      ? `${configVersion}|process:${activeFormId}:${activeProcessVersion}`
      : configVersion
    const version = liveSnapshot
      ? `${baseVersion}|live:${Number(liveSnapshot.capturedAt) || 0}`
      : baseVersion
    const cached = liveSnapshot ? null : this.getCachedInspection(safeNocodeId, version)
    const base = cached || await this.buildInspection(safeNocodeId, version, options, liveSnapshot)

    const scope: ConfigInspectionScope = options.scope === 'current-form' ? 'current-form' : 'app'
    const scopedTableUIDs = scope === 'current-form'
      ? this.resolveScopeTableUIDs(base, options)
      : null
    const filteredIssues = this.filterIssues(base.issues, options, scopedTableUIDs)
    filteredIssues.sort(this.compareIssues)

    const targetForm: ConfigInspectionTargetForm | null = scope === 'current-form'
      ? {
        tableUID: activeFormId,
        tableName: base.tableNames[activeFormId]
          || normalizeText(options.activeFormName)
          || activeFormId,
      }
      : null

    const total = filteredIssues.length
    const offset = clampInteger(options.offset, 0, 0, 100000)
    const defaultLimit = scope === 'current-form' ? MAX_LIMIT : DEFAULT_LIMIT
    const limit = clampInteger(options.limit, defaultLimit, 1, MAX_LIMIT)
    let pageIssues = filteredIssues.slice(offset, offset + limit)
    const summary = buildSummary(filteredIssues, base.stats)
    const notices = [...base.notices]
    if (liveSnapshot) {
      notices.push(translate('configInspection.notices.liveSnapshotIncluded'))
    }
    const maxResultChars = scope === 'current-form'
      ? CURRENT_FORM_MAX_RESULT_CHARS
      : MAX_RESULT_CHARS

    const buildOutput = (issues: ConfigInspectionIssue[]): ConfigInspectionResult => ({
      nocodeId: safeNocodeId,
      generatedAt: Date.now(),
      configVersion: version,
      scope,
      targetForm,
      summary,
      issues,
      pagination: {
        offset,
        limit: issues.length,
        total,
        hasMore: offset + issues.length < total,
        nextOffset: offset + issues.length,
      },
      truncated: false,
      notices,
    })

    let output = buildOutput(pageIssues)
    let truncatedByBudget = false
    while (pageIssues.length > 0 && JSON.stringify(output).length > maxResultChars) {
      pageIssues = pageIssues.slice(0, -1)
      truncatedByBudget = true
      output = buildOutput(pageIssues)
    }

    if (truncatedByBudget) {
      notices.push(translate('configInspection.notices.resultTruncated'))
      output = {
        ...output,
        truncated: true,
      }
      output.pagination = {
        ...output.pagination,
        hasMore: offset + pageIssues.length < total,
        nextOffset: offset + pageIssues.length,
      }
    }

    return output
  }

  private compareIssues(left: ConfigInspectionIssue, right: ConfigInspectionIssue) {
    return SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity]
      || ORIGIN_RANK[left.origin] - ORIGIN_RANK[right.origin]
      || LAYER_RANK[left.layer] - LAYER_RANK[right.layer]
      || normalizeText(left.target.tableUID).localeCompare(normalizeText(right.target.tableUID))
      || normalizeText(left.target.fieldUID).localeCompare(normalizeText(right.target.fieldUID))
      || left.path.localeCompare(right.path)
      || left.code.localeCompare(right.code)
  }

  private resolveScopeTableUIDs(
    inspection: CachedInspection,
    options: ConfigInspectionOptions,
  ) {
    const activeFormId = normalizeText(options.activeFormId)
    if (!activeFormId) {
      throw new Error(translate('configInspection.noActiveForm'))
    }
    if (!inspection.tableNames[activeFormId]) {
      throw new Error(translate('configInspection.currentFormNotSaved'))
    }

    const childrenByParent = new Map<string, string[]>()
    for (const [tableUID, parentTableUID] of Object.entries(inspection.tableParents)) {
      const children = childrenByParent.get(parentTableUID) || []
      children.push(tableUID)
      childrenByParent.set(parentTableUID, children)
    }

    const scopedTableUIDs = new Set<string>([activeFormId])
    const queue = [activeFormId]
    while (queue.length > 0) {
      const tableUID = queue.shift()
      if (!tableUID) continue
      for (const childTableUID of childrenByParent.get(tableUID) || []) {
        if (scopedTableUIDs.has(childTableUID)) continue
        scopedTableUIDs.add(childTableUID)
        queue.push(childTableUID)
      }
    }
    return scopedTableUIDs
  }

  private filterIssues(
    issues: ConfigInspectionIssue[],
    options: ConfigInspectionOptions,
    scopedTableUIDs: Set<string> | null,
  ) {
    const tableUID = normalizeText(options.tableUID)
    const severity = normalizeText(options.severity) as ConfigInspectionSeverity
    const layer = normalizeText(options.layer) as ConfigInspectionLayer
    const origin = normalizeText(options.origin) as ConfigInspectionOrigin
    const includeRelease = options.includeRelease !== false

    return issues.filter(issue => {
      if (scopedTableUIDs && !scopedTableUIDs.has(normalizeText(issue.target.tableUID))) {
        return false
      }
      if (!includeRelease && issue.origin === 'release') return false
      if (tableUID && normalizeText(issue.target.tableUID) !== tableUID) return false
      if (severity && issue.severity !== severity) return false
      if (layer && issue.layer !== layer) return false
      if (origin && issue.origin !== origin) return false
      return true
    })
  }

  private getCachedInspection(nocodeId: string, version: string) {
    const cached = this.cache.get(nocodeId)
    if (!cached) return null
    if (cached.version !== version || cached.expiresAt <= Date.now()) {
      this.cache.delete(nocodeId)
      return null
    }
    this.cache.delete(nocodeId)
    this.cache.set(nocodeId, cached)
    return cached
  }

  private setCachedInspection(nocodeId: string, inspection: CachedInspection) {
    this.cache.delete(nocodeId)
    this.cache.set(nocodeId, inspection)
    while (this.cache.size > CACHE_MAX_APPS) {
      const oldestKey = this.cache.keys().next().value
      if (!oldestKey) break
      this.cache.delete(oldestKey)
    }
  }

  private async readConfigVersion(nocodeId: string) {
    const draftPath = join(this.nocodesDir, nocodeId, 'main.json')
    const draftStat = await stat(draftPath).catch(() => null)
    const parts = [
      draftStat ? `${draftStat.mtimeMs}:${draftStat.size}` : 'missing',
    ]

    const releaseFormsDir = join(this.nocodesDir, nocodeId, 'release', 'forms')
    const entries = await readdir(releaseFormsDir, { withFileTypes: true }).catch(() => [])
    const tableUIDs = entries
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()

    for (const tableUID of tableUIDs) {
      const releaseStat = await stat(join(releaseFormsDir, tableUID, 'main.json')).catch(() => null)
      if (!releaseStat) continue
      parts.push(`${tableUID}:${releaseStat.mtimeMs}:${releaseStat.size}`)
    }

    return parts.join('|')
  }

  private async listReleaseTableUIDs(nocodeId: string) {
    const releaseFormsDir = join(this.nocodesDir, nocodeId, 'release', 'forms')
    const entries = await readdir(releaseFormsDir, { withFileTypes: true }).catch(() => [])
    return entries
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
  }

  private mergeLiveSnapshot(
    body: NocodeBody,
    liveSnapshot?: ConfigInspectionLiveSnapshot | null,
  ): NocodeBody {
    if (!liveSnapshot?.tables?.length && !Object.keys(liveSnapshot?.formOptions || {}).length) {
      return body
    }
    if (!body.formData) {
      return body
    }

    const liveTablesByUID = new Map<string, Table>()
    for (const table of liveSnapshot.tables || []) {
      const tableUID = normalizeText(table?.uid)
      if (tableUID) liveTablesByUID.set(tableUID, table)
    }
    const formTables = body.formData.tables || []
    const nextTables = formTables.map(table => liveTablesByUID.get(normalizeText(table.uid)) || table)
    const existingTableUIDs = new Set(nextTables.map(table => normalizeText(table.uid)))
    for (const [tableUID, table] of liveTablesByUID) {
      if (!existingTableUIDs.has(tableUID)) nextTables.push(table)
    }

    const nextFormOptions = { ...(body.formData.formOptions || {}) }
    for (const [tableUID, formOption] of Object.entries(liveSnapshot.formOptions || {})) {
      if (!normalizeText(tableUID) || !formOption) continue
      nextFormOptions[tableUID] = formOption
    }

    return {
      ...body,
      formData: {
        ...body.formData,
        tables: nextTables,
        formOptions: nextFormOptions,
      },
    }
  }

  private async buildInspection(
    nocodeId: string,
    version: string,
    options: ConfigInspectionOptions = {},
    liveSnapshot?: ConfigInspectionLiveSnapshot | null,
  ): Promise<CachedInspection> {
    const diskDraftBody = await this.projectService.getNocodeBody(nocodeId).catch(() => null)
    const draftBody = diskDraftBody?.formData
      ? this.mergeLiveSnapshot(diskDraftBody, liveSnapshot)
      : diskDraftBody
    if (!draftBody?.formData) {
      throw new Error(translate('configInspection.configNotSaved'))
    }

    const issues: ConfigInspectionIssue[] = []
    const stats: ConfigInspectionStats = {
      inspectedTables: 0,
      inspectedFields: 0,
      inspectedFormulas: 0,
      skippedExternalReferences: 0,
    }
    const notices: string[] = []
    const issueKeys = new Set<string>()
    const tableParents: Record<string, string> = {}
    const tableNames: Record<string, string> = {}

    for (const table of draftBody.formData.tables || []) {
      const tableUID = normalizeText(table.uid)
      if (!tableUID) continue
      tableNames[tableUID] = normalizeText(table.alias)
        || normalizeText(table.meta?.name)
        || tableUID
      const parentTableUID = normalizeText(table.meta?.extra?.primaryTable?.[1])
      if (parentTableUID) {
        tableParents[tableUID] = parentTableUID
      }
    }

    const activeFormId = normalizeText(options.activeFormId)
    const activeProcessVersion = Number(options.processVersion)
    const draftProcessVersions = activeFormId && Number.isInteger(activeProcessVersion) && activeProcessVersion > 0
      ? { [activeFormId]: activeProcessVersion }
      : undefined

    const inspectBody = (
      body: NocodeBody,
      origin: InspectOrigin,
      tableUIDs?: string[],
      processVersions?: Record<string, number>,
    ) => {
      const tableScope = tableUIDs ? new Set(tableUIDs) : null
      const snapshot = buildInspectionSnapshot(body)
      const inspection = inspectFormFormulas(body.formData!, tableUIDs ? { tableUIDs } : undefined)
      const fieldInspection = inspectFormFields(snapshot, { tableUIDs: tableScope })
      const formInspection = inspectFormRules(snapshot, { tableUIDs: tableScope })
      const flowInspection = inspectFlows(snapshot, { tableUIDs: tableScope, processVersions })
      const flowFieldInspection = inspectFlowFieldReferences(body, nocodeId, processVersions)
      const flowFormulaInspection = inspectFlowNodeFormulas(body, processVersions)
      stats.inspectedTables += inspection.stats.inspectedTables
      stats.inspectedFields += inspection.stats.inspectedFields
      stats.inspectedFormulas += inspection.stats.inspectedFormulas
      stats.skippedExternalReferences += inspection.stats.skippedExternalReferences

      for (const draft of [
        ...inspection.issues,
        ...fieldInspection.issues,
        ...formInspection.issues,
        ...flowInspection.issues,
        ...flowFieldInspection,
        ...flowFormulaInspection,
      ]) {
        const issue = buildInspectedIssue({ draft, origin })
        const dedupeKey = buildIssueDedupeKey(issue)
        if (issueKeys.has(dedupeKey)) continue
        issueKeys.add(dedupeKey)
        delete issue.params
        issues.push(issue)
      }
    }

    inspectBody(draftBody, 'draft', undefined, draftProcessVersions)

    for (const tableUID of await this.listReleaseTableUIDs(nocodeId)) {
      const releaseBody = await getFormReleaseNocodeBody(this.nocodesDir, nocodeId, tableUID)
        .catch(() => null)
      if (!releaseBody?.formData) {
        notices.push(translate('configInspection.notices.releaseFormUnavailable', { tableUID }))
        continue
      }
      inspectBody(releaseBody, 'release', [tableUID])
    }

    if (stats.skippedExternalReferences > 0) {
      notices.push(translate('configInspection.notices.crossAppReferencesSkipped', {
        count: stats.skippedExternalReferences,
      }))
    }

    const cached: CachedInspection = {
      version,
      expiresAt: Date.now() + CACHE_TTL_MS,
      issues,
      stats,
      notices,
      tableParents,
      tableNames,
    }
    if (!liveSnapshot) {
      this.setCachedInspection(nocodeId, cached)
    }
    return cached
  }
}
