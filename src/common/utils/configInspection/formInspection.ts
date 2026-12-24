import { FormWidgetType, type FormLinkageRule } from '@common/types/nocode'
import type { Field, WidgetSoul } from '@common/types/project'
import type { ConfigInspectionIssueDraft } from '@common/types/configInspection'
import { getCircularLinkageRuleIndexes } from '@common/utils/linkage-fill'
import { getConfigInspectionRuleDefinition } from './registry'
import {
  type InspectionSnapshot,
  getFieldKeys,
  getFieldLabel,
  getSubTableUID,
  getTableFieldKeySet,
  getTableFields,
  getUserTableFields,
  getWidgetChildren,
  getWidgetOption,
  hasSelectedTable,
  isDeletedWidgetReference,
  isKnownConnection,
  isSystemField,
  resolveInspectionReferenceLabel,
  truncateInspectionText,
  walkWidgets,
} from './snapshot'

const NON_FIELD_WIDGET_TYPES = new Set<string>([
  FormWidgetType.FORM,
  FormWidgetType.TITLE_BAR,
  FormWidgetType.IMAGE_TEXT_SHOW,
  FormWidgetType.MULTIPLE_TABS,
  FormWidgetType.TAB_PANEL,
  FormWidgetType.SEARCH_FORM,
  FormWidgetType.SELECT_DATA,
  FormWidgetType.SPLIT_LINE,
  FormWidgetType.TABLE,
  FormWidgetType.VIEW_TABLE,
  FormWidgetType.FILTER,
  FormWidgetType.MENU_FILTER,
  FormWidgetType.SUBMIT_FORM,
  FormWidgetType.UPLOADER,
])

type FormIssueInput = {
  code: string
  tableUID: string
  tableName?: string
  field?: Field | null
  widgetUID?: string
  fieldName?: string
  path: string
  params?: Record<string, unknown>
  evidence?: string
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

const buildFormIssue = (input: FormIssueInput): ConfigInspectionIssueDraft => {
  const definition = getConfigInspectionRuleDefinition(input.code)
  return {
    code: input.code,
    severity: definition.severity,
    layer: definition.layer,
    target: {
      tableUID: input.tableUID,
      ...(input.tableName ? { tableName: input.tableName } : {}),
      ...(input.field ? { fieldUID: input.field.uid } : {}),
      ...(input.widgetUID ? { widgetUID: input.widgetUID } : {}),
      ...(input.fieldName ? { fieldName: input.fieldName } : {}),
    },
    path: input.path,
    ...(input.evidence ? { evidence: truncateInspectionText(input.evidence) } : {}),
    params: {
      ...(input.fieldName ? { fieldName: input.fieldName } : {}),
      ...(input.params || {}),
      ...((input.params?.referenceName || input.params?.referenceUID)
        ? { referenceName: input.params?.referenceName || input.params?.referenceUID }
        : {}),
    },
  }
}

const buildIssueDedupeKey = (issue: ConfigInspectionIssueDraft) => [
  issue.code,
  issue.target.tableUID || '',
  issue.target.fieldUID || '',
  issue.target.widgetUID || '',
  issue.path,
  truncateInspectionText(issue.params?.detail || '', 100),
].join('|')

const getWidgetFieldName = (widget: WidgetSoul): string => (
  asText(getWidgetOption(widget, 'title-text'))
  || asText(widget.name)
  || asText(widget.uid)
)

const getWidgetUID = (widget: WidgetSoul): string => asText(widget.uid)

const isFieldWidget = (widget: WidgetSoul): boolean => (
  Boolean(getWidgetUID(widget)) && !NON_FIELD_WIDGET_TYPES.has(asText(widget.type))
)

const collectFieldWidgets = (
  root: WidgetSoul,
  stopAtSubform = true,
): WidgetSoul[] => {
  const result: WidgetSoul[] = []
  const visit = (widget: WidgetSoul) => {
    if (isFieldWidget(widget)) {
      result.push(widget)
      if (stopAtSubform && asText(widget.type) === FormWidgetType.SUBFORM) {
        return
      }
    }
    for (const child of getWidgetChildren(widget)) {
      visit(child)
    }
  }
  visit(root)
  return result
}

const collectAllWidgetUIDs = (root: WidgetSoul): Map<string, number> => {
  const counts = new Map<string, number>()
  walkWidgets([root], (widget) => {
    const uid = getWidgetUID(widget)
    if (!uid) return
    counts.set(uid, (counts.get(uid) || 0) + 1)
  })
  return counts
}

const findSubformWidget = (root: WidgetSoul, field: Field): WidgetSoul | null => {
  const fieldKeys = new Set(getFieldKeys(field))
  let result: WidgetSoul | null = null
  walkWidgets([root], (widget) => {
    if (result) return
    if (asText(widget.type) !== FormWidgetType.SUBFORM) return
    if (fieldKeys.has(getWidgetUID(widget))) {
      result = widget
    }
  })
  return result
}

const buildSubTableWidgetIndex = (snapshot: InspectionSnapshot): Map<string, Set<string>> => {
  const index = new Map<string, Set<string>>()
  for (const rootWidget of snapshot.rootWidgetByTable.values()) {
    walkWidgets([rootWidget], (widget) => {
      if (asText(widget.type) !== FormWidgetType.SUBFORM) return
      const subTableUID = getSubTableUID(snapshot.fieldByMetaUID.get(getWidgetUID(widget))?.field)
      if (!subTableUID) return
      const widgetUIDs = index.get(subTableUID) || new Set<string>()
      const visit = (node: WidgetSoul) => {
        for (const child of getWidgetChildren(node)) {
          if (isFieldWidget(child)) {
            widgetUIDs.add(getWidgetUID(child))
            if (asText(child.type) === FormWidgetType.SUBFORM) continue
          }
          visit(child)
        }
      }
      visit(widget)
      index.set(subTableUID, widgetUIDs)
    })
  }
  return index
}

const inspectSchemaMismatch = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  subTableWidgetIndex: Map<string, Set<string>>,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const rootTable = snapshot.tableByUID.get(rootTableUID)
  const rootTableName = asText(rootTable?.alias) || rootTableUID
  const rootFields = getUserTableFields(rootTable)
  const rootFieldUIDs = new Map<string, Field>()
  for (const field of getTableFields(rootTable)) {
    for (const key of getFieldKeys(field)) {
      rootFieldUIDs.set(key, field)
    }
  }

  const rootWidgets = collectFieldWidgets(rootWidget, true)
  const rootWidgetUIDs = new Set(rootWidgets.map(widget => getWidgetUID(widget)).filter(Boolean))

  for (const widget of rootWidgets) {
    const widgetUID = getWidgetUID(widget)
    if (!rootFieldUIDs.has(widgetUID)) {
      push(buildFormIssue({
        code: 'FORM_WIDGET_SCHEMA_MISMATCH',
        tableUID: rootTableUID,
        tableName: rootTableName,
        widgetUID,
        fieldName: getWidgetFieldName(widget),
        path: `formOptions.${rootTableUID}.widget.widgets.${widgetUID}`,
        params: {
          direction: 'widgetOnly',
          referenceType: 'widget',
          referenceUID: widgetUID,
          referenceName: getWidgetFieldName(widget),
          detail: `widgetOnly:${widgetUID}`,
        },
      }))
    }
  }

  for (const field of rootFields) {
    const fieldUID = asText(field.meta?.uid) || asText(field.uid)
    if (!fieldUID || rootWidgetUIDs.has(fieldUID)) continue
    if (!asText(field.meta?.extra?.widgetType)) continue
    if (asText(field.meta?.extra?.widgetType) === FormWidgetType.SUBFORM) {
      const subformWidget = findSubformWidget(rootWidget, field)
      if (subformWidget) continue
    }
    push(buildFormIssue({
      code: 'FORM_WIDGET_SCHEMA_MISMATCH',
      tableUID: rootTableUID,
      tableName: rootTableName,
      field,
      fieldName: getFieldLabel(field),
      path: `tables.${rootTableUID}.fields.${field.uid}`,
      params: {
        direction: 'fieldOnly',
        referenceType: 'field',
        referenceUID: fieldUID,
        referenceName: getFieldLabel(field),
        detail: `fieldOnly:${fieldUID}`,
      },
    }))
  }

  for (const field of rootFields) {
    if (asText(field.meta?.extra?.widgetType) !== FormWidgetType.SUBFORM) continue
    const subTableUID = getSubTableUID(field)
    const subTable = subTableUID ? snapshot.tableByUID.get(subTableUID) : null
    if (!subTable) continue
    const subformWidget = findSubformWidget(rootWidget, field)
    if (!subformWidget) continue
    const subFields = getUserTableFields(subTable)
    const subFieldUIDs = new Map<string, Field>()
    for (const subField of getTableFields(subTable)) {
      for (const key of getFieldKeys(subField)) {
        subFieldUIDs.set(key, subField)
      }
    }
    const childWidgets = collectFieldWidgets(subformWidget, true)
      .filter(widget => widget !== subformWidget)
    const childWidgetUIDs = new Set(childWidgets.map(widget => getWidgetUID(widget)).filter(Boolean))

    for (const widget of childWidgets) {
      const widgetUID = getWidgetUID(widget)
      if (!subFieldUIDs.has(widgetUID)) {
        push(buildFormIssue({
          code: 'FORM_WIDGET_SCHEMA_MISMATCH',
          tableUID: subTableUID,
          tableName: asText(subTable.alias) || subTableUID,
          widgetUID,
          fieldName: getWidgetFieldName(widget),
          path: `formOptions.${rootTableUID}.widget.widgets.${getWidgetUID(subformWidget)}.widgets.${widgetUID}`,
          params: {
            direction: 'widgetOnly',
            referenceType: 'widget',
            referenceUID: widgetUID,
            referenceName: getWidgetFieldName(widget),
            detail: `widgetOnly:${widgetUID}`,
          },
        }))
      }
    }

    const subTableWidgetUIDs = subTableWidgetIndex.get(subTableUID) || childWidgetUIDs
    for (const subField of subFields) {
      const subFieldUID = asText(subField.meta?.uid) || asText(subField.uid)
      if (!subFieldUID || subTableWidgetUIDs.has(subFieldUID)) continue
      if (!asText(subField.meta?.extra?.widgetType)) continue
      push(buildFormIssue({
        code: 'FORM_WIDGET_SCHEMA_MISMATCH',
        tableUID: subTableUID,
        tableName: asText(subTable.alias) || subTableUID,
        field: subField,
        fieldName: getFieldLabel(subField),
        path: `tables.${subTableUID}.fields.${subField.uid}`,
        params: {
          direction: 'fieldOnly',
          referenceType: 'field',
          referenceUID: subFieldUID,
          referenceName: getFieldLabel(subField),
          detail: `fieldOnly:${subFieldUID}`,
        },
      }))
    }
  }
}

const inspectUidAndLabelDuplicates = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const checkTable = (tableUID: string) => {
    if (scope && !scope.has(tableUID)) return
    const table = snapshot.tableByUID.get(tableUID)
    if (!table) return
    const tableName = asText(table.alias) || tableUID
    const fields = getUserTableFields(table)
    const uidCounts = new Map<string, number>()
    const uidLabels = new Map<string, Set<string>>()
    const labelCounts = new Map<string, number>()

    for (const field of fields) {
      const fieldUID = asText(field.uid)
      const metaUID = asText(field.meta?.uid)
      const label = getFieldLabel(field)
      for (const key of [fieldUID, metaUID]) {
        if (!key) continue
        uidCounts.set(key, (uidCounts.get(key) || 0) + 1)
        if (!label) continue
        const labels = uidLabels.get(key) || new Set<string>()
        labels.add(label)
        uidLabels.set(key, labels)
      }
      if (label) labelCounts.set(label, (labelCounts.get(label) || 0) + 1)
    }

    for (const [uid, count] of uidCounts) {
      if (count <= 1) continue
      const labels = Array.from(uidLabels.get(uid) || []).filter(label => label && label !== uid)
      push(buildFormIssue({
        code: 'FORM_FIELD_UID_DUPLICATE',
        tableUID,
        tableName,
        path: `tables.${tableUID}.fields`,
        params: { duplicateUID: uid, duplicateLabels: labels, count, detail: uid },
      }))
    }

    for (const [label, count] of labelCounts) {
      if (count <= 1) continue
      push(buildFormIssue({
        code: 'FORM_FIELD_LABEL_DUPLICATE',
        tableUID,
        tableName,
        path: `tables.${tableUID}.fields`,
        params: { duplicateLabel: label, count, detail: label },
      }))
    }
  }

  for (const table of snapshot.tables) {
    checkTable(asText(table.uid))
  }

  const widgetCounts = collectAllWidgetUIDs(rootWidget)
  const widgetLabels = new Map<string, Set<string>>()
  walkWidgets([rootWidget], (widget) => {
    const uid = getWidgetUID(widget)
    if (!uid) return
    const label = getWidgetFieldName(widget)
    if (!label || label === uid) return
    const labels = widgetLabels.get(uid) || new Set<string>()
    labels.add(label)
    widgetLabels.set(uid, labels)
  })
  for (const [uid, count] of widgetCounts) {
    if (count <= 1) continue
    push(buildFormIssue({
      code: 'FORM_FIELD_UID_DUPLICATE',
      tableUID: rootTableUID,
      tableName: asText(snapshot.tableByUID.get(rootTableUID)?.alias) || rootTableUID,
      widgetUID: uid,
      path: `formOptions.${rootTableUID}.widget.widgets`,
      params: { duplicateUID: uid, duplicateLabels: Array.from(widgetLabels.get(uid) || []), count, detail: `widget:${uid}` },
    }))
  }
}

const inspectSubmitRules = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  const inspectWidget = (widget: WidgetSoul, tableUID: string) => {
    const submitValid = asRecord(getWidgetOption(widget, 'submit-valid'))
    if (!Object.keys(submitValid).length) return
    if (scope && !scope.has(tableUID)) return
    const tableName = asText(snapshot.tableByUID.get(tableUID)?.alias) || tableUID
    const conditions = asArray(submitValid.validConditions)
    if (!conditions.length) {
      push(buildFormIssue({
        code: 'FORM_SUBMIT_RULE_EMPTY',
        tableUID,
        tableName,
        widgetUID: getWidgetUID(widget),
        fieldName: getWidgetFieldName(widget),
        path: `formOptions.${rootTableUID}.widget.widgets.${getWidgetUID(widget)}.options.submit-valid`,
        params: { detail: `submit-valid:${getWidgetUID(widget)}` },
      }))
    }
  }

  inspectWidget(rootWidget, rootTableUID)
  walkWidgets(getWidgetChildren(rootWidget), (widget) => {
    if (asText(widget.type) !== FormWidgetType.SUBFORM) return
    const subTableUID = getSubTableUID(snapshot.fieldByMetaUID.get(getWidgetUID(widget))?.field)
    inspectWidget(widget, subTableUID || rootTableUID)
  })
}

const inspectLinkageRules = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  if (scope && !scope.has(rootTableUID)) return
  const rules = asArray<Record<string, unknown>>(getWidgetOption(rootWidget, 'fields-filling'))
  if (!rules.length) return
  const tableName = asText(snapshot.tableByUID.get(rootTableUID)?.alias) || rootTableUID
  const rootWidgetUIDs = collectAllWidgetUIDs(rootWidget)

  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index]
    const ruleID = asText(rule?.id) || String(index + 1)
    const linkageTable = asArray<string>(rule?.linkageTable)
    const linkageTableUID = asText(linkageTable.at(-1))
    const linkageTableKey = linkageTable.length >= 2 ? `${asText(linkageTable[0])},${linkageTableUID}` : linkageTableUID
    const path = `formOptions.${rootTableUID}.widget.options.fields-filling[${index}]`

    if (!linkageTableUID || !hasSelectedTable(snapshot, linkageTableKey)) {
      const connectionUID = asText(linkageTable[0])
      if (connectionUID && !isKnownConnection(snapshot, connectionUID)) {
        continue
      }
      push(buildFormIssue({
        code: 'FORM_LINKAGE_SOURCE_INVALID',
        tableUID: rootTableUID,
        tableName,
        widgetUID: getWidgetUID(rootWidget),
        path,
        params: { ruleIndex: index, ruleID, detail: `rule:${ruleID}` },
      }))
      continue
    }

    const linkageTableKeys = getTableFieldKeySet(snapshot.tableByUID.get(linkageTableUID))
    const conditionGroups: Array<{ key: string; conditions: Record<string, unknown>[]; keys: Set<string> }> = [
      {
        key: 'conditions',
        conditions: asArray<Record<string, unknown>>(rule?.conditions),
        keys: linkageTableKeys,
      },
      {
        key: 'subTableSetting.conditions',
        conditions: asArray<Record<string, unknown>>(asRecord(rule?.subTableSetting).conditions),
        keys: snapshot.allFieldKeys,
      },
    ]
    for (const group of conditionGroups) {
      for (const condition of group.conditions) {
        const conditionUID = asText(condition?.uid)
        const conditionFieldUID = conditionUID.split('.').at(-1) || ''
        if (!conditionUID || (conditionFieldUID && !group.keys.has(conditionFieldUID))) {
          push(buildFormIssue({
            code: 'FORM_LINKAGE_REFERENCE_NOT_FOUND',
            tableUID: rootTableUID,
            tableName,
            widgetUID: getWidgetUID(rootWidget),
            path: `${path}.${group.key}`,
            params: { ruleIndex: index, ruleID, configKey: group.key, referenceType: 'field', referenceUID: conditionUID, referenceName: resolveInspectionReferenceLabel(snapshot, conditionUID), detail: `condition:${conditionUID}` },
          }))
        }
      }
    }

    for (const fillRule of asArray<Record<string, unknown>>(rule?.fillWidgets)) {
      const fillWidget = asText(fillRule?.fillWidget)
      const linkageField = asText(fillRule?.linkageField)
      if (fillWidget && !rootWidgetUIDs.has(fillWidget)) {
        push(buildFormIssue({
          code: 'FORM_LINKAGE_REFERENCE_NOT_FOUND',
          tableUID: rootTableUID,
          tableName,
          widgetUID: getWidgetUID(rootWidget),
          path: `${path}.fillWidgets`,
          params: { ruleIndex: index, ruleID, configKey: 'fillWidget', referenceType: 'widget', referenceUID: fillWidget, referenceName: resolveInspectionReferenceLabel(snapshot, fillWidget), detail: `fillWidget:${fillWidget}` },
        }))
      }
      if (linkageField && !linkageTableKeys.has(linkageField.split('.').at(-1) || '')) {
        push(buildFormIssue({
          code: 'FORM_LINKAGE_REFERENCE_NOT_FOUND',
          tableUID: rootTableUID,
          tableName,
          widgetUID: getWidgetUID(rootWidget),
          path: `${path}.fillWidgets`,
          params: { ruleIndex: index, ruleID, configKey: 'linkageField', referenceType: 'field', referenceUID: linkageField, referenceName: resolveInspectionReferenceLabel(snapshot, linkageField), detail: `linkageField:${linkageField}` },
        }))
      }
      for (const subField of asArray<Record<string, unknown>>(fillRule?.linkageSubFields)) {
        const subFillWidget = asText(subField?.fillWidget)
        const subLinkageField = asText(subField?.linkageField)
        if (subFillWidget && !rootWidgetUIDs.has(subFillWidget)) {
          push(buildFormIssue({
            code: 'FORM_LINKAGE_REFERENCE_NOT_FOUND',
            tableUID: rootTableUID,
            tableName,
            widgetUID: getWidgetUID(rootWidget),
            path: `${path}.fillWidgets.linkageSubFields`,
            params: { ruleIndex: index, ruleID, configKey: 'linkageSubFields.fillWidget', referenceType: 'widget', referenceUID: subFillWidget, referenceName: resolveInspectionReferenceLabel(snapshot, subFillWidget), detail: `subFillWidget:${subFillWidget}` },
          }))
        }
        if (subLinkageField && !linkageTableKeys.has(subLinkageField.split('.').at(-1) || '')) {
          push(buildFormIssue({
            code: 'FORM_LINKAGE_REFERENCE_NOT_FOUND',
            tableUID: rootTableUID,
            tableName,
            widgetUID: getWidgetUID(rootWidget),
            path: `${path}.fillWidgets.linkageSubFields`,
            params: { ruleIndex: index, ruleID, configKey: 'linkageSubFields.linkageField', referenceType: 'field', referenceUID: subLinkageField, referenceName: resolveInspectionReferenceLabel(snapshot, subLinkageField), detail: `subLinkageField:${subLinkageField}` },
          }))
        }
      }
    }
  }

  const circularRuleIndexes = getCircularLinkageRuleIndexes(rules as FormLinkageRule[])
  for (const ruleIndex of circularRuleIndexes) {
    const ruleID = asText(rules[ruleIndex]?.id) || String(ruleIndex + 1)
    push(buildFormIssue({
      code: 'FORM_LINKAGE_CIRCULAR',
      tableUID: rootTableUID,
      tableName,
      widgetUID: getWidgetUID(rootWidget),
      path: `formOptions.${rootTableUID}.widget.options.fields-filling[${ruleIndex}]`,
      params: { ruleIndex, ruleID, detail: `rule:${ruleID}` },
    }))
  }
}

const inspectVisibilityRules = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  if (scope && !scope.has(rootTableUID)) return
  const tableName = asText(snapshot.tableByUID.get(rootTableUID)?.alias) || rootTableUID
  const rootWidgetUIDs = collectAllWidgetUIDs(rootWidget)
  const rootTableKeys = getTableFieldKeySet(snapshot.tableByUID.get(rootTableUID))

  const inspectRuleList = (rules: Record<string, unknown>[], path: string) => {
    for (let index = 0; index < rules.length; index += 1) {
      const rule = rules[index]
      const ruleID = asText(rule?.id) || String(index + 1)
      for (const condition of asArray<Record<string, unknown>>(rule?.conditions)) {
        const conditionUID = asText(condition?.uid)
        const conditionFieldUID = conditionUID.split('.').at(-1) || ''
        if (conditionUID && !rootWidgetUIDs.has(conditionFieldUID) && !rootTableKeys.has(conditionFieldUID)) {
          push(buildFormIssue({
            code: 'FORM_VISIBILITY_RULE_INVALID',
            tableUID: rootTableUID,
            tableName,
            widgetUID: getWidgetUID(rootWidget),
            path: `${path}[${index}].conditions`,
            params: { ruleIndex: index, ruleID, configKey: 'conditions', referenceType: 'field', referenceUID: conditionUID, referenceName: resolveInspectionReferenceLabel(snapshot, conditionUID), detail: `condition:${conditionUID}` },
          }))
        }
      }
      for (const widgetUID of asArray<string>(rule?.widgetIds)) {
        const targetUID = asText(widgetUID).split('.').at(-1) || ''
        if (targetUID && !rootWidgetUIDs.has(targetUID) && !rootTableKeys.has(targetUID)) {
          push(buildFormIssue({
            code: 'FORM_VISIBILITY_RULE_INVALID',
            tableUID: rootTableUID,
            tableName,
            widgetUID: getWidgetUID(rootWidget),
            path: `${path}[${index}].widgetIds`,
            params: { ruleIndex: index, ruleID, configKey: 'widgetIds', referenceType: 'widget', referenceUID: widgetUID, referenceName: resolveInspectionReferenceLabel(snapshot, widgetUID), detail: `widget:${widgetUID}` },
          }))
        }
      }
    }
  }

  inspectRuleList(
    asArray<Record<string, unknown>>(getWidgetOption(rootWidget, 'fields-visible')),
    `formOptions.${rootTableUID}.widget.options.fields-visible`,
  )

  walkWidgets(getWidgetChildren(rootWidget), (widget) => {
    if (asText(widget.type) !== FormWidgetType.SUBFORM) return
    inspectRuleList(
      asArray<Record<string, unknown>>(getWidgetOption(widget, 'sub-fields-visible')),
      `formOptions.${rootTableUID}.widget.widgets.${getWidgetUID(widget)}.options.sub-fields-visible`,
    )
  })
}

const inspectNoInputFields = (
  snapshot: InspectionSnapshot,
  rootTableUID: string,
  rootWidget: WidgetSoul,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  if (scope && !scope.has(rootTableUID)) return
  const table = snapshot.tableByUID.get(rootTableUID)
  const inputFields = getUserTableFields(table).filter(field => (
    asText(field.meta?.extra?.widgetType) !== FormWidgetType.SUBFORM
    || (field.subTableFields || []).some(child => !isSystemField(child))
  ))
  if (inputFields.length) return
  if (collectFieldWidgets(rootWidget, true).length) return
  push(buildFormIssue({
    code: 'FORM_NO_INPUT_FIELDS',
    tableUID: rootTableUID,
    tableName: asText(table?.alias) || rootTableUID,
    widgetUID: getWidgetUID(rootWidget),
    path: `formOptions.${rootTableUID}.widget`,
    params: { detail: `form:${rootTableUID}` },
  }))
}

export const inspectFormRules = (
  snapshot: InspectionSnapshot,
  options: { tableUIDs?: Set<string> | null } = {},
): {
  issues: ConfigInspectionIssueDraft[]
  stats: { inspectedForms: number; inspectedFormRules: number }
} => {
  const scope = options.tableUIDs || null
  const issues: ConfigInspectionIssueDraft[] = []
  const issueKeys = new Set<string>()
  let inspectedRules = 0
  const push = (issue: ConfigInspectionIssueDraft) => {
    const key = buildIssueDedupeKey(issue)
    if (issueKeys.has(key)) return
    issueKeys.add(key)
    issues.push(issue)
  }

  const subTableWidgetIndex = buildSubTableWidgetIndex(snapshot)

  for (const [rootTableUID, rootWidget] of snapshot.rootWidgetByTable) {
    inspectedRules += 1
    inspectSchemaMismatch(snapshot, rootTableUID, rootWidget, subTableWidgetIndex, push)
    inspectUidAndLabelDuplicates(snapshot, rootTableUID, rootWidget, scope, push)
    inspectSubmitRules(snapshot, rootTableUID, rootWidget, scope, push)
    inspectLinkageRules(snapshot, rootTableUID, rootWidget, scope, push)
    inspectVisibilityRules(snapshot, rootTableUID, rootWidget, scope, push)
    inspectNoInputFields(snapshot, rootTableUID, rootWidget, scope, push)
  }

  const normalizedIssues = issues.map((issue): ConfigInspectionIssueDraft => {
    if (issue.code !== 'FORM_LINKAGE_REFERENCE_NOT_FOUND' && issue.code !== 'FORM_VISIBILITY_RULE_INVALID') {
      return issue
    }
    const referenceUID = asText(issue.params?.referenceUID)
    if (!referenceUID || !isDeletedWidgetReference(snapshot, issue.target.tableUID || '', referenceUID)) {
      return issue
    }
    return {
      ...issue,
      code: 'REFERENCE_IN_RECYCLE_BIN',
      severity: 'warning',
      params: {
        ...issue.params,
        referenceName: referenceUID,
      },
    }
  })

  const filteredIssues = scope
    ? normalizedIssues.filter(issue => !issue.target.tableUID || scope.has(issue.target.tableUID))
    : normalizedIssues

  return {
    issues: filteredIssues,
    stats: {
      inspectedForms: snapshot.rootWidgetByTable.size,
      inspectedFormRules: inspectedRules,
    },
  }
}
