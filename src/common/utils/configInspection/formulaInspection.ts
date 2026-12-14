import { FormWidgetType } from '@common/types/nocode'
import type { NocodeFormData } from '@common/types/nocode'
import type { Field, Table, WidgetSoul } from '@common/types/project'
import type {
  ConfigInspectionIssueDraft,
  ConfigInspectionStats,
} from '@common/types/configInspection'
import {
  collectFormulaFunctionNamesFromCode,
  isKnownFormulaFunctionName,
  parseFormulaForInspection,
} from '@common/utils/formula'
import { getConfigInspectionRuleDefinition } from './registry'
import { walkWidgets } from './snapshot'

type FormulaSettingKind = 'defaultValue' | 'compute'

type FormulaOwner = {
  table: Table
  field: Field
  kind: FormulaSettingKind
  formula: string
  configPath: string
  scopeFields: Field[]
  identity: string
}

type IndexedField = {
  table: Table
  field: Field
  identity: string
  parentFields: Field[]
  scopeFields: Field[]
}

type TableIndex = {
  table: Table
  allFields: IndexedField[]
  byKey: Map<string, IndexedField[]>
}

type ReferenceToken = {
  raw: string
  path: string
  label: string
}

type ReferenceResolution =
  | { type: 'field'; target: IndexedField }
  | { type: 'count' }
  | { type: 'external' }
  | { type: 'missing' }
  | { type: 'recycle' }
  | { type: 'invalid' }

const HISTORY_TABLE_UID_PREFIX = 'hist_'
const RECORD_COUNT_FIELD_UID = '_count'
const EVIDENCE_MAX_LENGTH = 200
const REFERENCE_NAME_MAX_LENGTH = 120

const normalizeText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
)

const truncateText = (value: string, maxLength: number) => {
  const text = String(value || '')
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength)}…`
}

const readFormulaText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value.trim()
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const formula = (value as Record<string, unknown>).formula
    return typeof formula === 'string' ? formula.trim() : ''
  }
  return ''
}

const getFieldDisplayName = (field: Field) => (
  normalizeText(field?.alias)
  || normalizeText(field?.meta?.name)
  || normalizeText(field?.uid)
)

const getFieldKeys = (field: Field): string[] => (
  [
    normalizeText(field?.uid),
    normalizeText(field?.meta?.uid),
  ].filter(Boolean)
)

const getFieldConfigPath = (table: Table, parentFields: Field[], field: Field) => {
  const root = `tables.${normalizeText(table.uid)}.fields`
  if (!parentFields.length) {
    return `${root}.${normalizeText(field.uid)}.meta.extra.formula`
  }

  return parentFields.reduce((path, parentField) => (
    `${path}.${normalizeText(parentField.uid)}.subTableFields`
  ), root) + `.${normalizeText(field.uid)}.meta.extra.formula`
}

const buildFieldIdentity = (table: Table, field: Field) => (
  `${normalizeText(table.uid)}:${normalizeText(field.uid)}`
)

const buildIssueDedupeKey = (issue: ConfigInspectionIssueDraft) => {
  const params = issue.params || {}
  const tokenKey = normalizeText(params.referencePath)
    || normalizeText(params.functionName)
    || normalizeText(params.detail)
  return [
    issue.code,
    issue.target.tableUID || '',
    issue.target.fieldUID || '',
    issue.path,
    normalizeText(params.formulaKind),
    tokenKey,
    normalizeText(issue.evidence).slice(0, 120),
  ].join('|')
}

const collectFormulaTokens = (formula: string): ReferenceToken[] => {
  const tokens: ReferenceToken[] = []
  const tokenRegex = /\[\[([^\]]*)\]\]/g
  let match: RegExpExecArray | null = null

  while ((match = tokenRegex.exec(formula))) {
    const raw = match[1]
    const commaIndex = raw.indexOf(',')
    const path = normalizeText(commaIndex >= 0 ? raw.slice(0, commaIndex) : raw)
    const label = normalizeText(commaIndex >= 0 ? raw.slice(commaIndex + 1) : '')
    if (path) {
      tokens.push({ raw, path, label })
    }
  }

  return tokens
}

const findFieldInScope = (fields: Field[], key: string): Field | null => {
  for (const field of fields || []) {
    if (getFieldKeys(field).includes(key)) {
      return field
    }
  }
  return null
}

type TableIndexState = {
  index: TableIndex
  inspectedFields: number
}

const addIndexedField = (
  state: TableIndexState,
  field: Field,
  scopeFields: Field[],
  parentFields: Field[],
) => {
  if (!field) return
  state.inspectedFields += 1
  const indexedField: IndexedField = {
    table: state.index.table,
    field,
    identity: buildFieldIdentity(state.index.table, field),
    parentFields,
    scopeFields,
  }
  state.index.allFields.push(indexedField)
  for (const key of getFieldKeys(field)) {
    const existing = state.index.byKey.get(key) || []
    existing.push(indexedField)
    state.index.byKey.set(key, existing)
  }

  if (Array.isArray(field.subTableFields) && field.subTableFields.length) {
    for (const child of field.subTableFields) {
      addIndexedField(state, child, field.subTableFields, [...parentFields, field])
    }
  }
}

const buildTableIndexes = (tables: Table[]) => {
  const byTable = new Map<string, TableIndex>()
  let inspectedFields = 0

  for (const table of tables || []) {
    const state: TableIndexState = {
      index: {
        table,
        allFields: [],
        byKey: new Map(),
      },
      inspectedFields: 0,
    }

    for (const field of table.fields || []) {
      addIndexedField(state, field, table.fields || [], [])
    }

    inspectedFields += state.inspectedFields
    byTable.set(normalizeText(table.uid), state.index)
  }

  return { byTable, inspectedFields }
}

const DEFAULT_QUICK_COMPUTE_WIDGET_TYPES = new Set<string>([
  FormWidgetType.NUMBER_INPUT,
  FormWidgetType.AMOUNT_INPUT,
])

const hasWidgetOption = (widget: WidgetSoul | undefined, key: string) => (
  !!widget?.options && Object.prototype.hasOwnProperty.call(widget.options, key)
)

const getWidgetOptionText = (widget: WidgetSoul | undefined, key: string) => (
  hasWidgetOption(widget, key) ? normalizeText(widget?.options?.[key]).toLowerCase() : ''
)

const resolveWidgetType = (extra: Record<string, unknown>, widget?: WidgetSoul) => (
  normalizeText(widget?.type) || normalizeText(extra.widgetType)
)

const isDefaultValueFormulaEnabled = (
  extra: Record<string, unknown>,
  widget?: WidgetSoul,
) => {
  const defaultValueType = widget
    ? getWidgetOptionText(widget, 'default-type')
    : normalizeText(extra.defaultValueType).toLowerCase()
  if (defaultValueType !== 'formula') return false
  if (!DEFAULT_QUICK_COMPUTE_WIDGET_TYPES.has(resolveWidgetType(extra, widget))) return true

  if (hasWidgetOption(widget, 'default-compute-type')) {
    const defaultComputeType = getWidgetOptionText(widget, 'default-compute-type')
    if (defaultComputeType !== 'formula') return false
    return true
  }

  const extraComputeType = normalizeText(extra.defaultComputeType).toLowerCase()
  if (extraComputeType === 'quickCompute') return false
  if (extraComputeType === 'formula') return true

  return readFormulaText(extra.formula) !== ''
    || readFormulaText(widget?.options?.['default-formula']) !== ''
}

const isComputeFormulaEnabled = (
  extra: Record<string, unknown>,
  widget?: WidgetSoul,
) => {
  if (widget) {
    return getWidgetOptionText(widget, 'compute-type') === 'formula'
  }
  return normalizeText(extra.computeType).toLowerCase() === 'formula'
}

const collectWidgetByUID = (formData: NocodeFormData) => {
  const widgetByUID = new Map<string, WidgetSoul>()
  for (const formOption of Object.values(formData?.formOptions || {})) {
    walkWidgets(formOption?.widget ? [formOption.widget] : [], (widget) => {
      const uid = normalizeText(widget?.uid)
      if (uid && !widgetByUID.has(uid)) {
        widgetByUID.set(uid, widget)
      }
    })
  }
  return widgetByUID
}

const collectFormulaOwners = (
  byTable: Map<string, TableIndex>,
  widgetByUID: Map<string, WidgetSoul>,
) => {
  const owners: FormulaOwner[] = []

  for (const index of byTable.values()) {
    for (const indexedField of index.allFields) {
      const extra = indexedField.field?.meta?.extra || {}
      const widget = widgetByUID.get(normalizeText(indexedField.field?.meta?.uid))
        || widgetByUID.get(normalizeText(indexedField.field?.uid))
      const settings: Array<{ kind: FormulaSettingKind; enabled: boolean }> = [
        {
          kind: 'defaultValue',
          enabled: isDefaultValueFormulaEnabled(extra, widget),
        },
        {
          kind: 'compute',
          enabled: isComputeFormulaEnabled(extra, widget),
        },
      ]

      for (const setting of settings) {
        if (!setting.enabled) continue
        owners.push({
          table: indexedField.table,
          field: indexedField.field,
          kind: setting.kind,
          formula: readFormulaText(extra.formula)
            || readFormulaText(
              setting.kind === 'compute'
                ? widget?.options?.['compute-formula']
                : widget?.options?.['default-formula'],
            ),
          configPath: getFieldConfigPath(
            indexedField.table,
            indexedField.parentFields,
            indexedField.field,
          ),
          scopeFields: indexedField.scopeFields,
          identity: indexedField.identity,
        })
      }
    }
  }

  return owners
}

const collectDeletedWidgetUIDs = (formData: NocodeFormData) => {
  const byTable = new Map<string, Set<string>>()

  for (const [tableUID, formOption] of Object.entries(formData?.formOptions || {})) {
    const deletedWidgets = Array.isArray(formOption?.deletedWidgets)
      ? formOption.deletedWidgets
      : []
    const tableSet = new Set<string>()
    for (const widget of deletedWidgets) {
      const uid = normalizeText(widget?.uid)
      if (!uid) continue
      tableSet.add(uid)
    }
    if (tableSet.size) {
      byTable.set(normalizeText(tableUID), tableSet)
    }
  }

  return { byTable }
}

const pickCandidateField = (candidates: IndexedField[], pathSegments: string[]) => {
  if (candidates.length <= 1) {
    return candidates[0] || null
  }

  const middleSegments = pathSegments.slice(1, -1)
  if (!middleSegments.length) {
    return candidates.find(item => !item.parentFields.length) || candidates[0]
  }

  let best = candidates[0]
  let bestScore = -1
  for (const candidate of candidates) {
    const parentKeys = candidate.parentFields.flatMap(getFieldKeys)
    const score = middleSegments.reduce((total, segment) => (
      total + (parentKeys.includes(segment) ? 1 : 0)
    ), 0)
    if (score > bestScore) {
      best = candidate
      bestScore = score
    }
  }

  return best
}

const resolveFormulaReference = (input: {
  owner: FormulaOwner
  token: ReferenceToken
  byTable: Map<string, TableIndex>
  deletedWidgets: ReturnType<typeof collectDeletedWidgetUIDs>
}): ReferenceResolution => {
  const pathSegments = input.token.path
    .split('.')
    .map(segment => normalizeText(segment))
    .filter(Boolean)

  if (!pathSegments.length) {
    return { type: 'invalid' }
  }

  const targetKey = pathSegments[pathSegments.length - 1]
  if (targetKey === RECORD_COUNT_FIELD_UID) {
    return { type: 'count' }
  }

  const resolveMissing = (table: Table | null): ReferenceResolution => {
    const tableUID = normalizeText(table?.uid)
    const ownerTableUID = normalizeText(input.owner.table.uid)
    const tableDeleted = tableUID ? input.deletedWidgets.byTable.get(tableUID) : null
    const ownerTableDeleted = input.deletedWidgets.byTable.get(ownerTableUID)
    if (tableDeleted?.has(targetKey) || ownerTableDeleted?.has(targetKey)) {
      return { type: 'recycle' }
    }
    return { type: 'missing' }
  }

  if (pathSegments.length === 1) {
    const scopeField = findFieldInScope(input.owner.scopeFields, targetKey)
    if (scopeField) {
      const ownerTableIndex = input.byTable.get(normalizeText(input.owner.table.uid))
      const target = ownerTableIndex?.byKey.get(targetKey)
        ?.find(item => item.field === scopeField)
      if (target) {
        return { type: 'field', target }
      }
    }

    const fallback = input.byTable.get(normalizeText(input.owner.table.uid))?.byKey.get(targetKey)
    if (fallback?.length) {
      return { type: 'field', target: fallback[0] }
    }
    return resolveMissing(input.owner.table)
  }

  const rawTableUID = pathSegments[0]
  const tableUID = rawTableUID.startsWith(HISTORY_TABLE_UID_PREFIX)
    ? rawTableUID.slice(HISTORY_TABLE_UID_PREFIX.length)
    : rawTableUID
  const targetTableIndex = input.byTable.get(tableUID)
  if (!targetTableIndex) {
    return { type: 'external' }
  }

  const candidates = targetTableIndex.byKey.get(targetKey)
  if (!candidates?.length) {
    return resolveMissing(targetTableIndex.table)
  }

  const target = pickCandidateField(candidates, pathSegments)
  return target ? { type: 'field', target } : resolveMissing(targetTableIndex.table)
}

const buildOwnerIssue = (input: {
  code: string
  owner: FormulaOwner
  params?: Record<string, unknown>
  evidence?: string
}): ConfigInspectionIssueDraft => {
  const definition = getConfigInspectionRuleDefinition(input.code)
  return {
    code: input.code,
    severity: definition.severity,
    layer: definition.layer,
    target: {
      tableUID: normalizeText(input.owner.table.uid),
      tableName: normalizeText(input.owner.table.alias),
      fieldUID: normalizeText(input.owner.field.uid),
      widgetUID: normalizeText(input.owner.field.meta?.uid),
      fieldName: getFieldDisplayName(input.owner.field),
    },
    path: input.owner.configPath,
    evidence: truncateText(input.evidence ?? input.owner.formula, EVIDENCE_MAX_LENGTH),
    params: {
      fieldName: getFieldDisplayName(input.owner.field),
      formulaKind: input.owner.kind,
      ...(input.params || {}),
    },
  }
}

const detectFormulaCycles = (
  owners: FormulaOwner[],
  byTable: Map<string, TableIndex>,
  deletedWidgets: ReturnType<typeof collectDeletedWidgetUIDs>,
) => {
  const ownerByIdentity = new Map<string, FormulaOwner>()
  for (const owner of owners) {
    if (!ownerByIdentity.has(owner.identity)) {
      ownerByIdentity.set(owner.identity, owner)
    }
  }

  const adjacency = new Map<string, Set<string>>()
  for (const owner of owners) {
    if (!adjacency.has(owner.identity)) {
      adjacency.set(owner.identity, new Set())
    }
    if (!owner.formula) continue

    for (const token of collectFormulaTokens(owner.formula)) {
      const resolution = resolveFormulaReference({ owner, token, byTable, deletedWidgets })
      if (resolution.type !== 'field') continue
      if (resolution.target.identity === owner.identity) continue
      if (!ownerByIdentity.has(resolution.target.identity)) continue
      adjacency.get(owner.identity)?.add(resolution.target.identity)
    }
  }

  let index = 0
  const indexes = new Map<string, number>()
  const lowLinks = new Map<string, number>()
  const stack: string[] = []
  const stackNodes = new Set<string>()
  const components: string[][] = []

  const visit = (node: string) => {
    indexes.set(node, index)
    lowLinks.set(node, index)
    index += 1
    stack.push(node)
    stackNodes.add(node)

    for (const next of adjacency.get(node) || []) {
      if (!indexes.has(next)) {
        visit(next)
        lowLinks.set(node, Math.min(lowLinks.get(node)!, lowLinks.get(next)!))
      } else if (stackNodes.has(next)) {
        lowLinks.set(node, Math.min(lowLinks.get(node)!, indexes.get(next)!))
      }
    }

    if (lowLinks.get(node) !== indexes.get(node)) return

    const component: string[] = []
    let current = ''
    do {
      current = stack.pop()!
      stackNodes.delete(current)
      component.push(current)
    } while (current !== node)

    if (component.length > 1) {
      components.push(component)
    }
  }

  for (const identity of adjacency.keys()) {
    if (!indexes.has(identity)) {
      visit(identity)
    }
  }

  return components
    .map(component => {
      const cycleOwners = component
        .map(identity => ownerByIdentity.get(identity))
        .filter((owner): owner is FormulaOwner => !!owner)
      const cyclePath = cycleOwners
        .map(owner => getFieldDisplayName(owner.field))
        .concat(cycleOwners[0] ? getFieldDisplayName(cycleOwners[0].field) : '')
        .join(' → ')
      return { cycleOwners, cyclePath: truncateText(cyclePath, REFERENCE_NAME_MAX_LENGTH) }
    })
    .filter(item => item.cycleOwners.length > 1)
}

export const inspectFormFormulas = (
  formData: NocodeFormData,
  options?: { tableUIDs?: string[] },
): {
  issues: ConfigInspectionIssueDraft[]
  stats: ConfigInspectionStats
} => {
  const tables = Array.isArray(formData?.tables) ? formData.tables : []
  const { byTable, inspectedFields } = buildTableIndexes(tables)
  const scopedTableUIDs = Array.isArray(options?.tableUIDs) && options.tableUIDs.length
    ? new Set(options.tableUIDs.map(uid => normalizeText(uid)).filter(Boolean))
    : null
  const owners = collectFormulaOwners(byTable, collectWidgetByUID(formData)).filter(owner => (
    !scopedTableUIDs || scopedTableUIDs.has(normalizeText(owner.table.uid))
  ))
  const deletedWidgets = collectDeletedWidgetUIDs(formData)
  const issues: ConfigInspectionIssueDraft[] = []
  const issueKeys = new Set<string>()
  let skippedExternalReferences = 0

  const pushIssue = (issue: ConfigInspectionIssueDraft) => {
    const key = buildIssueDedupeKey(issue)
    if (issueKeys.has(key)) return
    issueKeys.add(key)
    issues.push(issue)
  }

  for (const owner of owners) {
    if (!owner.formula) {
      if (owner.kind !== 'compute') {
        pushIssue(buildOwnerIssue({ code: 'FORMULA_EMPTY', owner }))
      }
      continue
    }

    const parseResult = parseFormulaForInspection(owner.formula)
    if (parseResult.ok === false) {
      pushIssue(buildOwnerIssue({
        code: 'FORMULA_SYNTAX_ERROR',
        owner,
        params: { detail: truncateText(parseResult.message, 160) },
      }))
    } else {
      for (const functionName of collectFormulaFunctionNamesFromCode(owner.formula)) {
        if (isKnownFormulaFunctionName(functionName)) continue
        pushIssue(buildOwnerIssue({
          code: 'FORMULA_UNKNOWN_FUNCTION',
          owner,
          params: { functionName },
        }))
      }
    }

    for (const token of collectFormulaTokens(owner.formula)) {
      const resolution = resolveFormulaReference({
        owner,
        token,
        byTable,
        deletedWidgets,
      })

      if (resolution.type === 'external') {
        skippedExternalReferences += 1
        continue
      }
      if (resolution.type === 'count' || resolution.type === 'invalid') {
        continue
      }
      if (resolution.type === 'recycle') {
        pushIssue(buildOwnerIssue({
          code: 'REFERENCE_IN_RECYCLE_BIN',
          owner,
          params: {
            referencePath: truncateText(token.path, REFERENCE_NAME_MAX_LENGTH),
            referenceLabel: truncateText(token.label, REFERENCE_NAME_MAX_LENGTH),
          },
        }))
        continue
      }
      if (resolution.type === 'missing') {
        pushIssue(buildOwnerIssue({
          code: 'FORMULA_REFERENCE_NOT_FOUND',
          owner,
          params: {
            referencePath: truncateText(token.path, REFERENCE_NAME_MAX_LENGTH),
            referenceLabel: truncateText(token.label, REFERENCE_NAME_MAX_LENGTH),
          },
        }))
        continue
      }

      if (resolution.target.identity === owner.identity) {
        pushIssue(buildOwnerIssue({
          code: 'FORMULA_SELF_REFERENCE',
          owner,
          params: {
            referencePath: truncateText(token.path, REFERENCE_NAME_MAX_LENGTH),
            referenceLabel: truncateText(token.label, REFERENCE_NAME_MAX_LENGTH),
          },
        }))
      }
    }
  }

  for (const cycle of detectFormulaCycles(owners, byTable, deletedWidgets)) {
    const owner = cycle.cycleOwners[0]
    if (!owner) continue
    pushIssue(buildOwnerIssue({
      code: 'FORMULA_CIRCULAR_REFERENCE',
      owner,
      params: { cyclePath: cycle.cyclePath },
    }))
  }

  const scopedTables = scopedTableUIDs
    ? tables.filter(table => scopedTableUIDs.has(normalizeText(table.uid)))
    : tables
  const inspectedFieldsInScope = scopedTableUIDs
    ? scopedTables.reduce((total, table) => (
      total + (byTable.get(normalizeText(table.uid))?.allFields.length || 0)
    ), 0)
    : inspectedFields

  return {
    issues,
    stats: {
      inspectedTables: scopedTables.length,
      inspectedFields: inspectedFieldsInScope,
      inspectedFormulas: owners.length,
      skippedExternalReferences,
    },
  }
}
