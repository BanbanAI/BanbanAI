import type { NocodeBody } from '@common/types/nocode'
import type { ConfigInspectionIssueDraft } from '@common/types/configInspection'
import type { ProcessFlow, Table, TableUID } from '@common/types/project'
import { getFlows } from '@common/utils/flow'
import { getConfigInspectionRuleDefinition } from '@common/utils/configInspection/registry'
import {
  validateEditDataNodeFieldReferences,
  type FlowFieldReferenceIssue,
} from '@main/modules/formData/flow-field-reference-validator'

const DATA_NODE_TYPES = new Set(['add-data', 'edit-data'])
const FLOW_FIELD_REFERENCE_DEFINITION = getConfigInspectionRuleDefinition('FLOW_FIELD_REFERENCE_INVALID')

const normalizeText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
)

const getTableName = (table: Table, fallback: string) => (
  normalizeText(table.alias) || normalizeText(table.meta?.name) || fallback
)

const collectProcessNodes = (flows: ProcessFlow[], pathPrefix: string): Array<{ node: ProcessFlow; path: string }> => {
  const records: Array<{ node: ProcessFlow; path: string }> = []
  flows.forEach((node, index) => {
    const path = `${pathPrefix}[${index}]`
    records.push({ node, path })
    ;(node.branches || []).forEach((branch, branchIndex) => {
      records.push(...collectProcessNodes(branch.flows || [], `${path}.branches[${branchIndex}].flows`))
    })
  })
  return records
}

const buildFieldReferenceDraft = (input: {
  tableUID: string
  tableName: string
  node: ProcessFlow
  nodePath: string
  issue: FlowFieldReferenceIssue
}): ConfigInspectionIssueDraft => {
  const nodeUID = normalizeText(input.node.uid)
  const nodeName = normalizeText(input.node.options?.name) || nodeUID
  const fieldUID = normalizeText(input.issue.fieldUID) || normalizeText(input.issue.sourceFieldUID)
  const fieldName = normalizeText(input.issue.fieldName)
    || normalizeText(input.issue.sourceFieldName)
    || fieldUID
    || normalizeText(input.issue.sourceTableName)
    || normalizeText(input.issue.tableName)
    || normalizeText(input.issue.kind)
  const fallbackLocation = normalizeText(global.i18next?.t?.('configInspection.flowFieldReferenceLabels.fallbackLocation'))
  const location = normalizeText(input.issue.location)
    || fallbackLocation
    || normalizeText(input.issue.kind)
  return {
    code: 'FLOW_FIELD_REFERENCE_INVALID',
    severity: FLOW_FIELD_REFERENCE_DEFINITION.severity,
    layer: FLOW_FIELD_REFERENCE_DEFINITION.layer,
    target: {
      tableUID: input.tableUID,
      tableName: input.tableName,
      ...(nodeUID ? { nodeUID, nodeName } : {}),
      ...(fieldUID ? { fieldUID, fieldName } : {}),
    },
    path: `${input.nodePath}.options`,
    params: {
      nodeName,
      referenceUID: fieldUID,
      referenceName: fieldName,
      referenceType: 'field',
      locationLabel: location,
      detail: `${input.issue.kind}:${input.issue.reason}:${fieldUID || fieldName}:${location}`,
    },
    ...(location ? { evidence: location } : {}),
  }
}

export const inspectFlowFieldReferences = (
  body: NocodeBody,
  nocodeId: string,
  processVersions?: Record<string, number>,
): ConfigInspectionIssueDraft[] => {
  const formData = body.formData
  if (!formData) {
    return []
  }

  const tablesByUID = new Map<string, Table>()
  for (const table of formData.tables || []) {
    const tableUID = normalizeText(table.uid)
    if (tableUID) {
      tablesByUID.set(tableUID, table)
    }
  }

  const issues: ConfigInspectionIssueDraft[] = []
  for (const [formTableUID, formOption] of Object.entries(formData.formOptions || {})) {
    const tableUID = normalizeText(formTableUID)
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

    const tableName = getTableName(currentTable, tableUID)
    const nodes = collectProcessNodes(flows, `formOptions.${tableUID}.process.flowsByVersion.v${version}`)
    for (const { node, path } of nodes) {
      if (!DATA_NODE_TYPES.has(normalizeText(node.type))) {
        continue
      }
      const options = (node.options || {}) as Record<string, unknown>
      const targetTableUID = normalizeText(options.targetTableUID)
      const targetTable = targetTableUID ? tablesByUID.get(targetTableUID) : null
      if (!targetTableUID || !targetTable) {
        continue
      }

      const referenceIssues = validateEditDataNodeFieldReferences({
        node,
        nocodeId,
        nocodeBody: body,
        currentTable,
        targetTable,
        targetFormData: formData,
        targetTableUID: targetTableUID as TableUID,
      })
      for (const issue of referenceIssues) {
        issues.push(buildFieldReferenceDraft({
          tableUID,
          tableName,
          node,
          nodePath: path,
          issue,
        }))
      }
    }
  }

  return issues
}