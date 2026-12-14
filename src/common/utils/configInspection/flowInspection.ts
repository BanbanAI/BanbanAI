import { ApprovalCategory, ProcessNodeType, type ProcessFlow, type ProcessTimeoutConfig } from '@common/types/project'
import type { ConfigInspectionIssueDraft } from '@common/types/configInspection'
import { getFlows } from '@common/utils/flow'
import { hasConfiguredTimeout } from '@common/utils/process-timeout'
import { getConfigInspectionRuleDefinition } from './registry'
import {
  type InspectionSnapshot,
  getTableFieldKeySet,
  truncateInspectionText,
} from './snapshot'

type FlowNodeRecord = {
  node: ProcessFlow
  parentUID: string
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

const buildFlowIssue = (input: {
  code: string
  tableUID: string
  tableName?: string
  node?: ProcessFlow
  path: string
  params?: Record<string, unknown>
  evidence?: string
}): ConfigInspectionIssueDraft => {
  const definition = getConfigInspectionRuleDefinition(input.code)
  const nodeName = asText(input.node?.options?.name) || asText(input.node?.uid)
  return {
    code: input.code,
    severity: definition.severity,
    layer: definition.layer,
    target: {
      tableUID: input.tableUID,
      ...(input.tableName ? { tableName: input.tableName } : {}),
      ...(input.node ? { nodeUID: asText(input.node.uid), nodeName } : {}),
      ...(nodeName ? { fieldName: nodeName } : {}),
    },
    path: input.path,
    ...(input.evidence ? { evidence: truncateInspectionText(input.evidence) } : {}),
    params: {
      ...(nodeName ? { nodeName } : {}),
      ...(input.params || {}),
      ...((input.params?.referenceName || input.params?.referenceUID)
        ? { referenceName: input.params?.referenceName || input.params?.referenceUID }
        : {}),
    },
  }
}

const collectFlowNodes = (flows: ProcessFlow[], parentUID = '', pathPrefix = ''): FlowNodeRecord[] => {
  const records: FlowNodeRecord[] = []
  flows.forEach((node, index) => {
    const path = `${pathPrefix}[${index}]`
    records.push({ node, parentUID, path })
    asArray<{ uid?: string; flows?: ProcessFlow[] }>(node.branches).forEach((branch, branchIndex) => {
      records.push(...collectFlowNodes(
        asArray<ProcessFlow>(branch.flows),
        asText(node.uid),
        `${path}.branches[${branchIndex}].flows`,
      ))
    })
  })
  return records
}

const shouldSkipApprovalDetailChecks = (node: ProcessFlow): boolean => {
  if (asText(node.type) !== 'approval') {
    return false
  }
  const category = asText(asRecord(node.options).category)
  return !category
    || category === ApprovalCategory.AUTO_APPROVE
    || category === ApprovalCategory.AUTO_REJECT
}

const hasOwnerConfig = (owner: Record<string, unknown>): boolean => {
  if (owner.submitter === true) return true
  const assignee = asRecord(owner.assignee)
  if (asArray(assignee.roles).length || asArray(assignee.users).length) return true
  const departmentManager = asRecord(owner['department-manager'])
  if (asText(departmentManager.level) || asText(departmentManager.mode)) return true
  const multiLevel = asRecord(owner['multi-level-department-manager'])
  if (Object.keys(multiLevel).length) return true
  const formMember = asArray(asRecord(owner['form-member']).fieldUID)
  if (formMember.length) return true
  const formDepartment = asRecord(owner['form-department'])
  if (asText(formDepartment.value) || asText(formDepartment.level)) return true
  return false
}

const inspectFlowStructure = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  flows: ProcessFlow[],
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const rootPath = `formOptions.${tableUID}.process`
  const uidCounts = new Map<string, number>()
  for (const { node } of nodes) {
    const uid = asText(node.uid)
    if (!uid) {
      push(buildFlowIssue({
        code: 'FLOW_STRUCTURE_INVALID',
        tableUID,
        tableName,
        node,
        path: rootPath,
        params: { reason: 'missingUID', detail: 'missingUID' },
      }))
      continue
    }
    uidCounts.set(uid, (uidCounts.get(uid) || 0) + 1)
  }
  for (const [uid, count] of uidCounts) {
    if (count <= 1) continue
    push(buildFlowIssue({
      code: 'FLOW_STRUCTURE_INVALID',
      tableUID,
      tableName,
      path: rootPath,
      params: { reason: 'duplicateUID', referenceUID: uid, count, detail: `duplicateUID:${uid}` },
    }))
  }

  if (!flows.length || asText(flows[0]?.type) !== 'start') {
    push(buildFlowIssue({
      code: 'FLOW_STRUCTURE_INVALID',
      tableUID,
      tableName,
      node: flows[0],
      path: rootPath,
      params: { reason: 'missingStart', detail: 'missingStart' },
    }))
  }
  if (!nodes.some(item => asText(item.node.type) === 'end')) {
    push(buildFlowIssue({
      code: 'FLOW_STRUCTURE_INVALID',
      tableUID,
      tableName,
      path: rootPath,
      params: { reason: 'missingEnd', detail: 'missingEnd' },
    }))
  }
  for (const { node } of nodes) {
    for (const branch of asArray<{ uid?: string; flows?: ProcessFlow[] }>(node.branches)) {
      if (!asArray<ProcessFlow>(branch.flows).length) {
        push(buildFlowIssue({
          code: 'FLOW_STRUCTURE_INVALID',
          tableUID,
          tableName,
          node,
          path: rootPath,
          params: { reason: 'emptyBranch', branchUID: asText(branch.uid), detail: `emptyBranch:${asText(branch.uid)}` },
        }))
      }
    }
  }
}

const inspectFlowReferences = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const nodeUIDs = new Set(nodes.map(item => asText(item.node.uid)).filter(Boolean))
  const pushMissingNode = (node: ProcessFlow, path: string, configKey: string, referenceUID: string) => {
    if (!referenceUID || nodeUIDs.has(referenceUID)) return
    push(buildFlowIssue({
      code: 'FLOW_NODE_REFERENCE_INVALID',
      tableUID,
      tableName,
      node,
      path,
      params: { configKey, referenceUID, detail: `node:${referenceUID}` },
    }))
  }

  for (const { node, path } of nodes) {
    if (shouldSkipApprovalDetailChecks(node)) continue
    const options = asRecord(node.options)
    const revertEnabled = asText(node.type) === 'transact'
      ? options.allowRevert !== false
      : options.allowRevert === true
    if (revertEnabled) {
      for (const referenceUID of asArray<string>(options.revertRange)) {
        pushMissingNode(node, `${path}.options.revertRange`, 'revertRange', asText(referenceUID))
      }
    }
    if (options.allowReject === true && options.continueAfterReject === true) {
      for (const referenceUID of asArray<string>(options.rejectSkipNodeIds)) {
        pushMissingNode(node, `${path}.options.rejectSkipNodeIds`, 'rejectSkipNodeIds', asText(referenceUID))
      }
    }
    const timeout = asRecord(options.timeout)
    if (hasConfiguredTimeout(timeout as ProcessTimeoutConfig)) {
      for (const rule of asArray<Record<string, unknown>>(timeout.rules)) {
        pushMissingNode(node, `${path}.options.timeout.rules`, 'timeout.rules.backNodeId', asText(rule?.backNodeId))
      }
    }
  }
}

const inspectFlowApprovers = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const ownerTypes = new Set(['approval', 'transact', 'notify', 'report-data'])
  for (const { node, path } of nodes) {
    if (shouldSkipApprovalDetailChecks(node)) continue
    if (!ownerTypes.has(asText(node.type))) continue
    const options = asRecord(node.options)
    const owner = asRecord(options.approver || options.notifier || options.reporter)
    if (hasOwnerConfig(owner)) continue
    if (asText(options.approverEmpty) || asText(options.notifierEmpty)) continue
    push(buildFlowIssue({
      code: 'FLOW_APPROVER_EMPTY',
      tableUID,
      tableName,
      node,
      path: `${path}.options`,
      params: { nodeType: asText(node.type), detail: `approverEmpty:${asText(node.uid)}` },
    }))
  }
}

const inspectFlowBranches = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  for (const { node, path } of nodes) {
    if (asText(node.type) !== 'condition-branch') continue
    const branches = asArray<{ uid?: string; flows?: ProcessFlow[] }>(node.branches)
    for (let index = 0; index < branches.length; index += 1) {
      if (index === branches.length - 1) continue
      const branch = branches[index]
      const branchFlows = asArray<ProcessFlow>(branch.flows)
      const branchSettingNode = branchFlows.find(item => asText(item.type) === ProcessNodeType.BRANCH_SETTING) || null
      const options = asRecord(branchSettingNode?.options)
      const groups = asArray<unknown[]>(options.conditions)
      const hasCondition = groups.some(group => asArray(group).length > 0)
      if (hasCondition) continue
      push(buildFlowIssue({
        code: 'FLOW_BRANCH_EMPTY',
        tableUID,
        tableName,
        node: branchSettingNode || node,
        path: `${path}.branches[${index}]`,
        params: { branchUID: asText(branch.uid), detail: `branch:${asText(branch.uid)}` },
      }))
    }
  }
}

const inspectFlowMessageBindings = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const tableFieldKeys = getTableFieldKeySet(snapshot.tableByUID.get(tableUID))
  for (const { node, path } of nodes) {
    if (shouldSkipApprovalDetailChecks(node)) continue
    const options = asRecord(node.options)
    const bindings = asArray<Record<string, unknown>>(options.messagePushList)
    for (const binding of bindings) {
      for (const fieldBinding of asArray<Record<string, unknown>>(binding?.contentFieldBindings)) {
        const fieldUID = asText(fieldBinding?.fieldUID)
        const lastKey = fieldUID.split('.').at(-1) || ''
        if (!fieldUID || tableFieldKeys.has(lastKey)) continue
        push(buildFlowIssue({
          code: 'FLOW_MESSAGE_FIELD_BINDING_INVALID',
          tableUID,
          tableName,
          node,
          path: `${path}.options.messagePushList`,
          params: { referenceUID: fieldUID, detail: `messageField:${fieldUID}` },
        }))
      }
    }
  }
}

const inspectFlowTimeouts = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const tableFieldKeys = getTableFieldKeySet(snapshot.tableByUID.get(tableUID))
  const nodeUIDs = new Set(nodes.map(item => asText(item.node.uid)).filter(Boolean))
  for (const { node, path } of nodes) {
    if (shouldSkipApprovalDetailChecks(node)) continue
    const options = asRecord(node.options)
    const timeout = asRecord(options.timeout)
    if (!hasConfiguredTimeout(timeout as ProcessTimeoutConfig)) continue
    const deadline = asRecord(timeout.deadline)
    const deadlineFieldId = asText(timeout.deadlineFieldId) || asText(asRecord(deadline.value).fieldId)
    if (asText(deadline.type) === 'field' && (!deadlineFieldId || !tableFieldKeys.has(deadlineFieldId))) {
      push(buildFlowIssue({
        code: 'FLOW_TIMEOUT_INVALID',
        tableUID,
        tableName,
        node,
        path: `${path}.options.timeout.deadline`,
        params: { configKey: 'deadline', referenceUID: deadlineFieldId, detail: `deadline:${deadlineFieldId}` },
      }))
    }
    for (const rule of asArray<Record<string, unknown>>(timeout.rules)) {
      const backNodeId = asText(rule?.backNodeId)
      if (backNodeId && !nodeUIDs.has(backNodeId)) {
        push(buildFlowIssue({
          code: 'FLOW_TIMEOUT_INVALID',
          tableUID,
          tableName,
          node,
          path: `${path}.options.timeout.rules`,
          params: { configKey: 'backNodeId', referenceUID: backNodeId, detail: `backNode:${backNodeId}` },
        }))
      }
    }
  }
}

const inspectFlowConfigMissing = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  tableName: string,
  nodes: FlowNodeRecord[],
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  for (const { node, path } of nodes) {
    const type = asText(node.type)
    const options = asRecord(node.options)
    let missingKey = ''
    if (type === 'trigger-data-change' && !asArray(options.changeType).length) {
      missingKey = 'changeType'
    } else if (type === 'trigger-time-task' && !asText(options.method)) {
      missingKey = 'method'
    } else if (type === 'approval' && !asText(options.category)) {
      missingKey = 'category'
    } else if (type === 'condition-branch' && !asArray(node.branches).length) {
      missingKey = 'branches'
    } else if (['add-data', 'edit-data', 'report-data', 'delete-data'].includes(type) && !asText(options.targetTableUID)) {
      missingKey = 'targetTableUID'
    }
    if (!missingKey) continue
    push(buildFlowIssue({
      code: 'FLOW_NODE_CONFIG_MISSING',
      tableUID,
      tableName,
      node,
      path: `${path}.options`,
      params: { nodeType: type, configKey: missingKey, detail: `${type}:${missingKey}` },
    }))
  }
}

export const inspectFlows = (
  snapshot: InspectionSnapshot,
  options: {
    tableUIDs?: Set<string> | null
    processVersions?: Record<string, number>
  } = {},
): {
  issues: ConfigInspectionIssueDraft[]
  stats: { inspectedFlows: number }
} => {
  const scope = options.tableUIDs || null
  const issues: ConfigInspectionIssueDraft[] = []
  const issueKeys = new Set<string>()
  const push = (issue: ConfigInspectionIssueDraft) => {
    const key = [
      issue.code,
      issue.target.tableUID || '',
      issue.target.nodeUID || '',
      issue.path,
      truncateInspectionText(issue.params?.detail || '', 100),
    ].join('|')
    if (issueKeys.has(key)) return
    issueKeys.add(key)
    issues.push(issue)
  }

  let inspectedFlows = 0
  for (const [tableUID, formOption] of Object.entries(snapshot.formData.formOptions || {})) {
    if (scope && !scope.has(tableUID)) continue
    const process = formOption?.process
    if (!process) continue
    const version = options.processVersions?.[tableUID] ?? process.version
    const flows = getFlows(process, version) || []
    if (!flows.length) continue
    inspectedFlows += 1
    const tableName = asText(snapshot.tableByUID.get(tableUID)?.alias) || tableUID
    const nodes = collectFlowNodes(flows, '', `formOptions.${tableUID}.process.flowsByVersion.v${version}`)
    inspectFlowStructure(snapshot, tableUID, tableName, flows, nodes, push)
    inspectFlowReferences(snapshot, tableUID, tableName, nodes, push)
    inspectFlowApprovers(snapshot, tableUID, tableName, nodes, push)
    inspectFlowBranches(snapshot, tableUID, tableName, nodes, push)
    inspectFlowMessageBindings(snapshot, tableUID, tableName, nodes, push)
    inspectFlowTimeouts(snapshot, tableUID, tableName, nodes, push)
    inspectFlowConfigMissing(snapshot, tableUID, tableName, nodes, push)
  }

  return { issues, stats: { inspectedFlows } }
}
