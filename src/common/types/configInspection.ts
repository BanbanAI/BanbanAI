import type { FormOption, Table } from './project'

export type ConfigInspectionSeverity = 'error' | 'warning'

export type ConfigInspectionScope = 'current-form' | 'app'

export type ConfigInspectionLayer = 'field' | 'form' | 'flow'

export type ConfigInspectionOrigin = 'draft' | 'release'

export type ConfigInspectionTarget = {
  tableUID?: string
  tableName?: string
  fieldUID?: string
  widgetUID?: string
  fieldName?: string
  nodeUID?: string
  nodeName?: string
}

export type ConfigInspectionIssue = {
  code: string
  severity: ConfigInspectionSeverity
  layer: ConfigInspectionLayer
  origin: ConfigInspectionOrigin
  target: ConfigInspectionTarget
  path: string
  evidence?: string
  params?: Record<string, unknown>
  message?: string
  fixHint?: string
  dedupeKey?: string
}

export type ConfigInspectionIssueDraft = Omit<
  ConfigInspectionIssue,
  'origin' | 'message' | 'fixHint' | 'dedupeKey'
>

export type ConfigInspectionRuleDefinition = {
  severity: ConfigInspectionSeverity
  layer: ConfigInspectionLayer
  messageKey: string
  fixHintKey: string
}

export type ConfigInspectionStats = {
  inspectedTables: number
  inspectedFields: number
  inspectedFormulas: number
  skippedExternalReferences: number
}

export type ConfigInspectionOptions = {
  scope?: ConfigInspectionScope
  activeFormId?: string
  activeFormName?: string
  processVersion?: number
  tableUID?: string
  severity?: ConfigInspectionSeverity
  layer?: ConfigInspectionLayer
  origin?: ConfigInspectionOrigin
  includeRelease?: boolean
  limit?: number
  offset?: number
}

export type ConfigInspectionLiveSnapshot = {
  activeFormId: string
  activeFormName?: string
  processVersion?: number
  tables: Table[]
  formOptions: Record<string, FormOption>
  capturedAt?: number
}

export type ConfigInspectionSummary = {
  total: number
  errorCount: number
  warningCount: number
  byOrigin: Record<ConfigInspectionOrigin, number>
  byLayer: Record<ConfigInspectionLayer, number>
  byCode: Record<string, number>
  topErrors: ConfigInspectionIssue[]
  stats: ConfigInspectionStats
}

export type ConfigInspectionTargetForm = {
  tableUID: string
  tableName: string
}

export type ConfigInspectionResult = {
  nocodeId: string
  generatedAt: number
  configVersion: string
  scope: ConfigInspectionScope
  targetForm: ConfigInspectionTargetForm | null
  summary: ConfigInspectionSummary
  issues: ConfigInspectionIssue[]
  pagination: {
    offset: number
    limit: number
    total: number
    hasMore: boolean
    nextOffset: number
  }
  truncated: boolean
  notices: string[]
}
