import type { NocodeBody, FormCondition } from '@common/types/nocode'
import type { ConfigInspectionIssueDraft } from '@common/types/configInspection'
import { FormConditionValueType } from '@common/types/nocode'
import {
  ProcessNodeType,
  isDataChangeTriggerConditionsEnabled,
  isTimeTaskTriggerConditionsEnabled,
  type Field,
  type ProcessFlow,
  type Table,
} from '@common/types/project'
import { getFlows } from '@common/utils/flow'
import {
  collectFormulaFunctionNamesFromCode,
  isKnownFormulaFunctionName,
  parseFormulaForInspection,
} from '@common/utils/formula'
import { getConfigInspectionRuleDefinition } from '@common/utils/configInspection/registry'

const FORMULA_SYNTAX_CODE = 'FLOW_NODE_FORMULA_SYNTAX_ERROR'
const FORMULA_UNKNOWN_FUNCTION_CODE = 'FLOW_NODE_FORMULA_UNKNOWN_FUNCTION'
const DETAIL_MAX_LENGTH = 160
const EVIDENCE_MAX_LENGTH = 200

type FlowFormulaLocation = 'targetField' | 'batchField' | 'condition' | 'finishCondition' | 'filterCondition'

type FlowFormulaEntry = {
  formula: string
  location: FlowFormulaLocation
  locationParams?: Record<string, unknown>
  path: string
}

type FlowNodeRecord = {
  node: ProcessFlow
  path: string
}

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
)

const asArray = <T = unknown>(value: unknown): T[] => (
  Array.isArray(value) ? value as T[] : []
)

const asText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
)

const truncateText = (value: string, maxLength: number) => {
  const text = String(value || '')
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength)}…`
}

const translate = (key: string, params?: Record<string, unknown>) => (
  String(global.i18next?.t?.(key, params) || key)
)

const collectFlowNodes = (flows: ProcessFlow[], pathPrefix = ''): FlowNodeRecord[] => {
  const records: FlowNodeRecord[] = []
  flows.forEach((node, index) => {
    const path = `${pathPrefix}[${index}]`
    records.push({ node, path })
    asArray<{ flows?: ProcessFlow[] }>(node.branches).forEach((branch, branchIndex) => {
      records.push(...collectFlowNodes(
        asArray<ProcessFlow>(branch?.flows),
        `${path}.branches[${branchIndex}].flows`,
      ))
    })
  })
  return records
}

const getFieldLabel = (field?: Field | null) => (
  asText(field?.alias) || asText(field?.meta?.name) || asText(field?.uid) || asText(field?.meta?.uid)
)

const findFieldByKey = (fields: Field[] | undefined, key: string) => (
  (fields || []).find(field => asText(field?.uid) === key || asText(field?.meta?.uid) === key)
)

const resolveTargetFieldLabel = (
  tablesByUID: Map<string, Table>,
  targetTableUID: string,
  fieldPath: string,
) => {
  const segments = asText(fieldPath).split('.').map(segment => segment.trim()).filter(Boolean)
  if (!segments.length) return ''
  const table = tablesByUID.get(asText(targetTableUID))
  const parentField = findFieldByKey(table?.fields, segments[0])
  if (!parentField) return asText(fieldPath)
  const parentLabel = getFieldLabel(parentField)
  if (segments.length === 1) return parentLabel || asText(fieldPath)
  const subField = findFieldByKey(parentField.subTableFields, segments[1])
  if (!subField) return asText(fieldPath)
  const subLabel = getFieldLabel(subField)
  return subLabel ? `${parentLabel}.${subLabel}` : asText(fieldPath)
}

const collectFillRuleFormulas = (
  entries: FlowFormulaEntry[],
  fillRules: unknown,
  location: FlowFormulaLocation,
  path: string,
  resolveFieldParams: (fieldUID: string) => Record<string, unknown>,
) => {
  for (const item of asArray<Record<string, unknown>>(fillRules)) {
    if (asText(item?.type) !== 'formula') continue
    const formula = typeof item?.value === 'string' ? item.value.trim() : ''
    if (!formula) continue
    entries.push({
      formula,
      location,
      locationParams: resolveFieldParams(asText(item?.fieldUID)),
      path,
    })
  }
}

const collectConditionGroupFormulas = (
  entries: FlowFormulaEntry[],
  groups: unknown,
  location: FlowFormulaLocation,
  path: string,
) => {
  for (const group of asArray<unknown>(groups)) {
    for (const condition of asArray<FormCondition>(group)) {
      if (asText(condition?.type) !== FormConditionValueType.FORMULA) continue
      const formula = asText(condition?.formula) || asText(condition?.value)
      if (!formula) continue
      entries.push({ formula, location, path })
    }
  }
}

const collectFilterRuleFormulas = (
  entries: FlowFormulaEntry[],
  filterRule: unknown,
  path: string,
) => {
  for (const condition of asArray<FormCondition>(asRecord(filterRule).conditions)) {
    if (asText(condition?.type) !== FormConditionValueType.FORMULA) continue
    const formula = asText(condition?.formula) || asText(condition?.value)
    if (!formula) continue
    entries.push({ formula, location: 'filterCondition', path })
  }
}

const collectSourceTableFilterFormulas = (
  entries: FlowFormulaEntry[],
  sourceTables: unknown,
  path: string,
) => {
  asArray<Record<string, unknown>>(sourceTables).forEach((sourceTable, index) => {
    collectFilterRuleFormulas(entries, sourceTable?.filterRule, `${path}.sourceTables[${index}].filterRule`)
  })
}

const shouldInspectTriggerSourceFilters = (
  type: string,
  options: Record<string, unknown>,
) => {
  if (type === ProcessNodeType.TRIGGER_DATA_CHANGE) {
    return isDataChangeTriggerConditionsEnabled(
      options as unknown as Parameters<typeof isDataChangeTriggerConditionsEnabled>[0],
    )
  }
  if (type === ProcessNodeType.TRIGGER_TIME_TASK) {
    return isTimeTaskTriggerConditionsEnabled(
      options as unknown as Parameters<typeof isTimeTaskTriggerConditionsEnabled>[0],
    )
  }
  return true
}

const collectNodeFormulaEntries = (
  node: ProcessFlow,
  nodePath: string,
  tablesByUID: Map<string, Table>,
): FlowFormulaEntry[] => {
  const type = asText(node.type)
  const options = asRecord(node.options)
  const targetTableUID = asText(options.targetTableUID)
  const resolveFieldParams = (fieldUID: string) => ({
    fieldName: resolveTargetFieldLabel(tablesByUID, targetTableUID, fieldUID),
  })
  const entries: FlowFormulaEntry[] = []
  const optionsPath = `${nodePath}.options`

  collectFillRuleFormulas(entries, options.targetFields, 'targetField', `${optionsPath}.targetFields`, resolveFieldParams)
  if (type === ProcessNodeType.ADD_DATA) {
    collectFillRuleFormulas(entries, options.batchFields, 'batchField', `${optionsPath}.batchFields`, resolveFieldParams)
  }

  if (type === ProcessNodeType.CONDITION_BRANCH || type === ProcessNodeType.BRANCH_SETTING) {
    collectConditionGroupFormulas(entries, options.conditions, 'condition', `${optionsPath}.conditions`)
  }
  if (type === ProcessNodeType.TRIGGER_DATA_CHANGE && isDataChangeTriggerConditionsEnabled(
    options as unknown as Parameters<typeof isDataChangeTriggerConditionsEnabled>[0],
  )) {
    collectConditionGroupFormulas(entries, options.conditions, 'condition', `${optionsPath}.conditions`)
  }
  if (type === ProcessNodeType.TRIGGER_TIME_TASK && isTimeTaskTriggerConditionsEnabled(
    options as unknown as Parameters<typeof isTimeTaskTriggerConditionsEnabled>[0],
  )) {
    collectConditionGroupFormulas(entries, options.conditions, 'condition', `${optionsPath}.conditions`)
  }

  if (options.requireSatisfyCondition === true) {
    const finishCondition = asRecord(options.finishCondition)
    collectConditionGroupFormulas(
      entries,
      finishCondition.conditions,
      'finishCondition',
      `${optionsPath}.finishCondition.conditions`,
    )
    collectSourceTableFilterFormulas(
      entries,
      finishCondition.sourceTables,
      `${optionsPath}.finishCondition`,
    )
  }

  collectFilterRuleFormulas(entries, options.targetTableFilterRule, `${optionsPath}.targetTableFilterRule`)
  if (shouldInspectTriggerSourceFilters(type, options)) {
    collectSourceTableFilterFormulas(entries, options.sourceTables, optionsPath)
  }
  collectFilterRuleFormulas(entries, asRecord(options.primarySourceTable).filterRule, `${optionsPath}.primarySourceTable.filterRule`)
  collectFilterRuleFormulas(entries, options.currentSubTableFilter ? asRecord(options.currentSubTableFilter).filterRule : undefined, `${optionsPath}.currentSubTableFilter.filterRule`)
  asArray<Record<string, unknown>>(options.currentSubTableFilters).forEach((filter, index) => {
    collectFilterRuleFormulas(entries, filter?.filterRule, `${optionsPath}.currentSubTableFilters[${index}].filterRule`)
  })

  return entries
}

const buildFormulaIssue = (input: {
  code: string
  tableUID: string
  tableName: string
  node: ProcessFlow
  path: string
  formula: string
  location: FlowFormulaLocation
  locationParams?: Record<string, unknown>
  params?: Record<string, unknown>
}): ConfigInspectionIssueDraft => {
  const definition = getConfigInspectionRuleDefinition(input.code)
  const nodeName = asText(input.node?.options?.name) || asText(input.node?.uid)
  const locationLabel = translate(`configInspection.flowFormulaLabels.${input.location}`, input.locationParams)
  return {
    code: input.code,
    severity: definition.severity,
    layer: definition.layer,
    target: {
      tableUID: input.tableUID,
      tableName: input.tableName,
      ...(asText(input.node?.uid) ? { nodeUID: asText(input.node.uid) } : {}),
      ...(nodeName ? { nodeName, fieldName: nodeName } : {}),
    },
    path: input.path,
    evidence: truncateText(input.formula, EVIDENCE_MAX_LENGTH),
    params: {
      ...(nodeName ? { nodeName } : {}),
      locationLabel,
      ...(input.params || {}),
    },
  }
}

export const inspectFlowNodeFormulas = (
  body: NocodeBody,
  processVersions?: Record<string, number>,
): ConfigInspectionIssueDraft[] => {
  const formData = body.formData
  if (!formData) {
    return []
  }

  const tablesByUID = new Map<string, Table>()
  for (const table of formData.tables || []) {
    const tableUID = asText(table.uid)
    if (tableUID) tablesByUID.set(tableUID, table)
  }

  const issues: ConfigInspectionIssueDraft[] = []
  for (const [formTableUID, formOption] of Object.entries(formData.formOptions || {})) {
    const tableUID = asText(formTableUID)
    const currentTable = tablesByUID.get(tableUID)
    const process = formOption?.process
    if (!currentTable || !process) {
      continue
    }

    const version = processVersions?.[tableUID] ?? (Number(process.version) || 1)
    const flows = getFlows(process, version) || []
    if (!flows.length) {
      continue
    }

    const tableName = asText(currentTable.alias) || asText(currentTable.meta?.name) || tableUID
    const flowPath = `formOptions.${tableUID}.process.flowsByVersion.v${version}`
    for (const { node, path } of collectFlowNodes(flows, flowPath)) {
      for (const entry of collectNodeFormulaEntries(node, path, tablesByUID)) {
        const parseResult = parseFormulaForInspection(entry.formula)
        if (parseResult.ok === false) {
          issues.push(buildFormulaIssue({
            code: FORMULA_SYNTAX_CODE,
            tableUID,
            tableName,
            node,
            path: entry.path,
            formula: entry.formula,
            location: entry.location,
            locationParams: entry.locationParams,
            params: { detail: truncateText(parseResult.message, DETAIL_MAX_LENGTH) },
          }))
          continue
        }
        for (const functionName of collectFormulaFunctionNamesFromCode(entry.formula)) {
          if (isKnownFormulaFunctionName(functionName)) continue
          issues.push(buildFormulaIssue({
            code: FORMULA_UNKNOWN_FUNCTION_CODE,
            tableUID,
            tableName,
            node,
            path: entry.path,
            formula: entry.formula,
            location: entry.location,
            locationParams: entry.locationParams,
            params: { functionName },
          }))
        }
      }
    }
  }

  return issues
}