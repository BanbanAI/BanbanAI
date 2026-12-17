import { FormWidgetType } from '@common/types/nocode'
import type { Field, WidgetSoul } from '@common/types/project'
import type { ConfigInspectionIssueDraft } from '@common/types/configInspection'
import { getConfigInspectionRuleDefinition } from './registry'
import {
  type InspectionSnapshot,
  getFieldLabel,
  getSubTableUID,
  getTableFieldKeySet,
  getWidgetChildren,
  getSourceConnectionUID,
  getWidgetOption,
  hasSelectedField,
  hasSelectedTable,
  isDeletedWidgetReference,
  isKnownConnection,
  isSystemField,
  resolveInspectionReferenceLabel,
  truncateInspectionText,
  walkWidgets,
} from './snapshot'

type FieldIssueInput = {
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

const asNumber = (value: unknown): number | null => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? numberValue : null
}

const buildFieldIssue = (input: FieldIssueInput): ConfigInspectionIssueDraft => {
  const definition = getConfigInspectionRuleDefinition(input.code)
  const fieldName = input.fieldName || getFieldLabel(input.field)
  const widgetUID = input.widgetUID || asText(input.field?.meta?.uid)
  return {
    code: input.code,
    severity: definition.severity,
    layer: definition.layer,
    target: {
      tableUID: input.tableUID,
      ...(input.tableName ? { tableName: input.tableName } : {}),
      ...(input.field ? { fieldUID: input.field.uid } : {}),
      ...(widgetUID ? { widgetUID } : {}),
      ...(fieldName ? { fieldName } : {}),
    },
    path: input.path,
    ...(input.evidence ? { evidence: truncateInspectionText(input.evidence) } : {}),
    params: {
      ...(fieldName ? { fieldName } : {}),
      ...(widgetUID ? { widgetUID } : {}),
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
  truncateInspectionText(issue.params?.detail || issue.params?.configKey || '', 80),
].join('|')

const hasOptionItems = (value: unknown): boolean => {
  const items = asArray<Record<string, unknown>>(value)
  return items.some(item => asText(item?.value ?? item?.label))
}

const collectOptionDuplicates = (value: unknown): string[] => {
  const items = asArray<Record<string, unknown>>(value)
  const values = new Set<string>()
  const labels = new Set<string>()
  const duplicates = new Set<string>()
  for (const item of items) {
    const optionValue = asText(item?.value)
    const optionLabel = asText(item?.label)
    if (optionValue) {
      if (values.has(optionValue)) duplicates.add(optionValue)
      values.add(optionValue)
    }
    if (optionLabel) {
      if (labels.has(optionLabel)) duplicates.add(optionLabel)
      labels.add(optionLabel)
    }
  }
  return [...duplicates]
}

const resolveWidgetField = (snapshot: InspectionSnapshot, widget: WidgetSoul): Field | null => {
  const widgetUID = asText(widget.uid)
  if (!widgetUID) return null
  return snapshot.fieldByMetaUID.get(widgetUID)?.field || null
}

const resolveSubTableUIDByWidget = (snapshot: InspectionSnapshot, widget: WidgetSoul): string => (
  getSubTableUID(resolveWidgetField(snapshot, widget))
)

const getWidgetFieldName = (snapshot: InspectionSnapshot, widget: WidgetSoul): string => {
  const field = resolveWidgetField(snapshot, widget)
  return getFieldLabel(field) || asText(getWidgetOption(widget, 'title-text')) || asText(widget.name) || asText(widget.uid)
}

const checkRangePair = (
  value: unknown,
): { min: number; max: number } | null => {
  if (!Array.isArray(value) || value.length < 2) return null
  const min = asNumber(value[0])
  const max = asNumber(value[1])
  if (min === null || max === null) return null
  return { min, max }
}

const inspectFieldStructure = (
  snapshot: InspectionSnapshot,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  let inspectedFields = 0

  for (const context of snapshot.fieldContexts) {
    const tableUID = asText(context.table.uid)
    if (scope && !scope.has(tableUID)) continue
    const field = context.field
    if (isSystemField(field)) continue
    inspectedFields += 1

    const extra = asRecord(field.meta?.extra)
    const tableName = asText(context.table.alias) || asText(context.table.meta?.name) || tableUID
    const fieldLabel = getFieldLabel(field)
    const fieldPath = `tables.${tableUID}.fields.${asText(field.uid)}`

    if (!fieldLabel) {
      push(buildFieldIssue({
        code: 'FIELD_LABEL_EMPTY',
        tableUID,
        tableName,
        field,
        path: `${fieldPath}.alias`,
      }))
    }

    if (asText(extra.widgetType) === FormWidgetType.SUBFORM) {
      const childFields = (field.subTableFields || []).filter(item => !isSystemField(item))
      if (!childFields.length) {
        push(buildFieldIssue({
          code: 'FIELD_SUBFORM_EMPTY',
          tableUID,
          tableName,
          field,
          path: `${fieldPath}.subTableFields`,
        }))
      }

      const subTableUID = getSubTableUID(field)
      const subTable = subTableUID ? snapshot.tableByUID.get(subTableUID) : null
      const subTableKeys = getTableFieldKeySet(subTable)
      const columns = asArray<Record<string, unknown>>(extra.subColumns)
      for (const column of columns) {
        const columnUID = asText(column?.uid) || asText(column?.meta && asRecord(column.meta).uid)
        if (!columnUID || subTableKeys.has(columnUID)) continue
        push(buildFieldIssue({
          code: 'FIELD_SUBFORM_COLUMN_MISSING',
          tableUID,
          tableName,
          field,
          path: `${fieldPath}.meta.extra.subColumns`,
          params: {
            columnUID,
            columnName: asText(column?.alias) || asText(column?.name) || columnUID,
            detail: columnUID,
          },
        }))
      }
    }

    const rangeKeys = ['range', 'wordRange', 'optionCountRange', 'limitCountRange', 'limitSizeRange']
    for (const rangeKey of rangeKeys) {
      const pair = checkRangePair(extra[rangeKey])
      if (!pair) continue
      if (pair.min < 0 || pair.max < 0 || pair.min > pair.max) {
        push(buildFieldIssue({
          code: 'FIELD_RANGE_INVALID',
          tableUID,
          tableName,
          field,
          path: `${fieldPath}.meta.extra.${rangeKey}`,
          params: { configKey: rangeKey, min: pair.min, max: pair.max, detail: rangeKey },
          evidence: JSON.stringify(pair),
        }))
      }
    }

    const extraOptions = asArray(extra.choices)
    const widgetType = asText(snapshot.widgetByUID.get(asText(field.meta?.uid))?.type)
    const optionDuplicatesHandledByWidget = [
      FormWidgetType.RADIO_GROUP,
      FormWidgetType.CHECKBOX_GROUP,
      FormWidgetType.TREE_SELECT,
      FormWidgetType.TREE_MULTIPLE_SELECT,
    ].includes(widgetType as FormWidgetType)
    const duplicateOptions = optionDuplicatesHandledByWidget ? [] : collectOptionDuplicates(extraOptions)
    if (duplicateOptions.length) {
      push(buildFieldIssue({
        code: 'FIELD_CHOICE_OPTIONS_DUPLICATE',
        tableUID,
        tableName,
        field,
        path: `${fieldPath}.meta.extra.choices`,
        params: { duplicateOptions: duplicateOptions.join('、'), detail: duplicateOptions.join('、') },
      }))
    }

    if (asText(extra.widgetType) === FormWidgetType.SERIAL_NUMBER) {
      const rules = asArray<Record<string, unknown>>(asRecord(extra.serialNumber).rules)
      const hasCounting = rules.some(rule => asText(rule?.type) === 'counting')
      const dateRule = rules.find(rule => asText(rule?.type) === 'date')
      const dateValue = asRecord(dateRule?.value)
      const dateFormat = asText(dateValue.optionalFormat) || asText(dateValue.customFormat)
      if (!rules.length || !hasCounting || (dateRule && !dateFormat)) {
        push(buildFieldIssue({
          code: 'FIELD_SERIAL_RULE_INCOMPLETE',
          tableUID,
          tableName,
          field,
          path: `${fieldPath}.meta.extra.serialNumber.rules`,
          params: {
            reason: !rules.length || !hasCounting ? 'missingCounting' : 'invalidDate',
            detail: !rules.length || !hasCounting ? 'missingCounting' : 'invalidDate',
          },
        }))
      }
    }

    if (asText(extra.widgetType) === FormWidgetType.FILE_UPLOADER || asText(extra.widgetType) === FormWidgetType.IMAGE_UPLOADER) {
      const limitCountEnabled = extra.limitCount === true
      const limitSizeEnabled = extra.limitSize === true
      const limitTypeEnabled = extra.limitType === true
      const countPair = checkRangePair(extra.limitCountRange)
      const sizePair = checkRangePair(extra.limitSizeRange)
      const typeItems = asArray(extra.limitTypeRange ?? extra.limitTypes ?? extra.fileTypes)
      if (
        (limitCountEnabled && (!countPair || countPair.min < 0 || countPair.min > countPair.max))
        || (limitSizeEnabled && (!sizePair || sizePair.min < 0 || sizePair.min > sizePair.max))
        || (limitTypeEnabled && !typeItems.length)
      ) {
        push(buildFieldIssue({
          code: 'FIELD_FILE_LIMIT_INVALID',
          tableUID,
          tableName,
          field,
          path: `${fieldPath}.meta.extra`,
          params: { detail: 'fileLimit' },
        }))
      }
    }
  }

  return inspectedFields
}

const inspectDesignValidationWidgets = (
  snapshot: InspectionSnapshot,
  scope: Set<string> | null,
  push: (issue: ConfigInspectionIssueDraft) => void,
) => {
  let inspectedRules = 0

  for (const [rootTableUID, rootWidget] of snapshot.rootWidgetByTable) {
    const visit = (widget: WidgetSoul, tableUID: string) => {
      const widgetTableUID = snapshot.widgetTableByUID.get(asText(widget.uid)) || tableUID
      const type = asText(widget.type)
      const inScope = !scope || scope.has(widgetTableUID)
      if (inScope) {
        inspectedRules += inspectSingleWidgetRule(snapshot, widget, widgetTableUID, type, push)
      }

      const childTableUID = type === FormWidgetType.SUBFORM
        ? resolveSubTableUIDByWidget(snapshot, widget) || widgetTableUID
        : widgetTableUID
      for (const child of getWidgetChildren(widget)) {
        visit(child, childTableUID)
      }
    }

    if (rootWidget) {
      visit(rootWidget, rootTableUID)
    }
  }

  return { inspectedRules }
}

const inspectSingleWidgetRule = (
  snapshot: InspectionSnapshot,
  widget: WidgetSoul,
  tableUID: string,
  type: string,
  push: (issue: ConfigInspectionIssueDraft) => void,
): number => {
  const field = resolveWidgetField(snapshot, widget)
  const fieldName = getWidgetFieldName(snapshot, widget)
  const tableName = asText(snapshot.tableByUID.get(tableUID)?.alias) || tableUID
  const widgetUID = asText(widget.uid)
  const path = `formOptions.${tableUID}.widget.widgets.${widgetUID}.options`
  const pushWidgetIssue = (code: string, params: Record<string, unknown> = {}) => {
    push(buildFieldIssue({
      code,
      tableUID,
      tableName,
      field,
      widgetUID,
      fieldName,
      path,
      params: { ...params, detail: params.detail ?? params.configKey ?? code },
    }))
  }

  let count = 0
  const connectionTable = asText(getWidgetOption(widget, 'connectionTable'))
  const pushTableSourceIssue = (missingCode: string, invalidCode: string, source: string) => {
    if (!source) {
      count += 1
      pushWidgetIssue(missingCode, { configKey: 'connectionTable' })
      return
    }
    if (!hasSelectedTable(snapshot, source)) {
      const connectionUID = source.includes(',')
        ? asText(source.split(',')[0])
        : getSourceConnectionUID(source)
      if (connectionUID && !isKnownConnection(snapshot, connectionUID)) {
        return
      }
      count += 1
      pushWidgetIssue(invalidCode, { configKey: 'connectionTable', sourceTable: source })
    }
  }

  if (type === FormWidgetType.AMOUNT_INPUT) {
    const amountCase = asText(getWidgetOption(widget, 'amount-case'))
    if (amountCase === 'upperAmount') {
      const relatedLowerAmount = asText(getWidgetOption(widget, 'related-lower-amount'))
      if (!relatedLowerAmount) {
        count += 1
        pushWidgetIssue('amount_uppercase_missing_lower_amount', { configKey: 'related-lower-amount' })
      } else {
        const relatedWidgetUID = relatedLowerAmount.split('.').at(-1) || ''
        const relatedWidget = snapshot.widgetByUID.get(relatedWidgetUID)
        const relatedIsValid = relatedWidget
          ? asText(relatedWidget.type) === FormWidgetType.AMOUNT_INPUT
            && asText(getWidgetOption(relatedWidget, 'amount-case')) !== 'upperAmount'
          : hasSelectedField(snapshot, relatedLowerAmount)
        if (!relatedIsValid) {
          count += 1
          pushWidgetIssue('amount_uppercase_invalid_lower_amount', { configKey: 'related-lower-amount', relatedWidgetUID })
        }
      }
    }
  }

  if (type === FormWidgetType.SELECT_DATA) {
    pushTableSourceIssue('select_data_missing_source', 'select_data_invalid_source', connectionTable)
  }
  if (type === FormWidgetType.RELATED_DATA) {
    pushTableSourceIssue('related_data_missing_source', 'related_data_invalid_source', connectionTable)
  }
  if (type === FormWidgetType.SEARCH_FORM) {
    pushTableSourceIssue(
      'search_form_missing_source',
      'search_form_invalid_source',
      asText(getWidgetOption(widget, 'select-search-form')),
    )
  }

  if (type === FormWidgetType.TREE_SELECT || type === FormWidgetType.TREE_MULTIPLE_SELECT) {
    const choicesType = asText(getWidgetOption(widget, 'select-choices-type'))
    if (choicesType === 'custom') {
      const options = asRecord(getWidgetOption(widget, 'treeselect-value-text-option')).options
      if (!hasOptionItems(options)) {
        count += 1
        pushWidgetIssue('enum_options_missing', { configKey: 'treeselect-value-text-option' })
      }
    }
    if (choicesType === 'from-table') {
      const otherTableField = asText(getWidgetOption(widget, 'other-table-field'))
      if (!otherTableField) {
        count += 1
        pushWidgetIssue('enum_source_field_missing', { configKey: 'other-table-field' })
      } else if (!hasSelectedField(snapshot, otherTableField)) {
        count += 1
        if (isDeletedWidgetReference(snapshot, tableUID, otherTableField)) {
          pushWidgetIssue('REFERENCE_IN_RECYCLE_BIN', { configKey: 'other-table-field', referenceName: otherTableField })
        } else if (isKnownConnection(snapshot, getSourceConnectionUID(otherTableField))) {
          pushWidgetIssue('enum_source_field_invalid', { configKey: 'other-table-field', sourceField: otherTableField })
        }
      }
    }
  }

  if (type === FormWidgetType.RADIO_GROUP) {
    const options = asRecord(getWidgetOption(widget, 'radiogroup-value-text-color-option')).options
    if (!hasOptionItems(options)) {
      count += 1
      pushWidgetIssue('enum_options_missing', { configKey: 'radiogroup-value-text-color-option' })
    }
  }

  if (type === FormWidgetType.CHECKBOX_GROUP) {
    const options = asRecord(getWidgetOption(widget, 'checkbox-option')).options
    if (!hasOptionItems(options)) {
      count += 1
      pushWidgetIssue('enum_options_missing', { configKey: 'checkbox-option' })
    }
  }

  if (type === FormWidgetType.TREE_SELECT || type === FormWidgetType.TREE_MULTIPLE_SELECT) {
    const options = asRecord(getWidgetOption(widget, 'treeselect-value-text-option')).options
    const duplicates = collectOptionDuplicates(options)
    if (duplicates.length) {
      count += 1
      pushWidgetIssue('FIELD_CHOICE_OPTIONS_DUPLICATE', { duplicateOptions: duplicates.join('、') })
    }
  }
  if (type === FormWidgetType.RADIO_GROUP) {
    const duplicates = collectOptionDuplicates(asRecord(getWidgetOption(widget, 'radiogroup-value-text-color-option')).options)
    if (duplicates.length) {
      count += 1
      pushWidgetIssue('FIELD_CHOICE_OPTIONS_DUPLICATE', { duplicateOptions: duplicates.join('、') })
    }
  }
  if (type === FormWidgetType.CHECKBOX_GROUP) {
    const duplicates = collectOptionDuplicates(asRecord(getWidgetOption(widget, 'checkbox-option')).options)
    if (duplicates.length) {
      count += 1
      pushWidgetIssue('FIELD_CHOICE_OPTIONS_DUPLICATE', { duplicateOptions: duplicates.join('、') })
    }
  }

  if (type === FormWidgetType.AUTO_COMPUTE) {
    const computeType = asText(getWidgetOption(widget, 'compute-type'))
    if (computeType === 'quickCompute') {
      const otherTableField = asText(getWidgetOption(widget, 'other-table-field'))
      if (!otherTableField) {
        count += 1
        pushWidgetIssue('auto_compute_missing_field', { configKey: 'other-table-field' })
      } else if (!hasSelectedField(snapshot, otherTableField)) {
        count += 1
        if (isDeletedWidgetReference(snapshot, tableUID, otherTableField)) {
          pushWidgetIssue('REFERENCE_IN_RECYCLE_BIN', { configKey: 'other-table-field', referenceName: otherTableField })
        } else if (isKnownConnection(snapshot, getSourceConnectionUID(otherTableField))) {
          pushWidgetIssue('auto_compute_invalid_field', { configKey: 'other-table-field', sourceField: otherTableField })
        }
      }
    }
    if (computeType === 'formula') {
      const formulaValue = getWidgetOption(widget, 'compute-formula')
      const formulaText = asText(formulaValue) || asText(asRecord(formulaValue).formula)
      if (!formulaText) {
        count += 1
        pushWidgetIssue('auto_compute_missing_formula', { configKey: 'compute-formula' })
      }
    }
  }

  if (type === FormWidgetType.TITLE_BAR) {
    const content = asText(getWidgetOption(widget, 'text-default-value'))
      || asText(getWidgetOption(widget, 'main-default-value'))
    if (!content) {
      count += 1
      pushWidgetIssue('FIELD_DISPLAY_CONTENT_EMPTY', { configKey: 'text-default-value' })
    }
  }
  if (type === FormWidgetType.IMAGE_TEXT_SHOW) {
    const content = asText(getWidgetOption(widget, 'image-text-content'))
    if (!content) {
      count += 1
      pushWidgetIssue('FIELD_DISPLAY_CONTENT_EMPTY', { configKey: 'image-text-content' })
    }
  }
  if (type === FormWidgetType.MULTIPLE_TABS) {
    const tabs = asArray(asRecord(getWidgetOption(widget, 'tabs-option-content')).options)
    if (!tabs.length) {
      count += 1
      pushWidgetIssue('FIELD_DISPLAY_CONTENT_EMPTY', { configKey: 'tabs-option-content' })
    }
  }

  if (type === FormWidgetType.SUBFORM) {
    count += inspectSubformWidgetRules(snapshot, widget, tableUID, fieldName, path, push, field)
  }

  return count
}

const inspectSubformWidgetRules = (
  snapshot: InspectionSnapshot,
  widget: WidgetSoul,
  tableUID: string,
  fieldName: string,
  path: string,
  push: (issue: ConfigInspectionIssueDraft) => void,
  field: Field | null,
): number => {
  const subTableUID = resolveSubTableUIDByWidget(snapshot, widget)
  const subTable = subTableUID ? snapshot.tableByUID.get(subTableUID) : null
  const subTableKeys = getTableFieldKeySet(subTable)
  const childWidgetUIDs = new Set<string>()
  walkWidgets(getWidgetChildren(widget), (child) => {
    const childUID = asText(child.uid)
    if (childUID) childWidgetUIDs.add(childUID)
  })

  let count = 0
  const pushMissing = (configKey: string, referenceUID: string, referenceName?: string) => {
    count += 1
    const deleted = isDeletedWidgetReference(snapshot, subTableUID, referenceUID)
    push(buildFieldIssue({
      code: deleted ? 'REFERENCE_IN_RECYCLE_BIN' : 'FIELD_SUBFORM_RULE_REFERENCE_NOT_FOUND',
      tableUID,
      tableName: asText(snapshot.tableByUID.get(tableUID)?.alias) || tableUID,
      field,
      widgetUID: asText(widget.uid),
      fieldName,
      path: `${path}.${configKey}`,
      params: {
        configKey,
        referenceUID,
        referenceName: referenceName
          || resolveInspectionReferenceLabel(snapshot, referenceUID)
          || referenceUID,
        detail: `${configKey}:${referenceUID}`,
      },
    }))
  }

  const deduplicationEnabled = getWidgetOption(widget, 'deduplication-aggregation') === true
  if (deduplicationEnabled) {
    const deduplicationField = asText(getWidgetOption(widget, 'deduplication-field'))
    if (deduplicationField && !subTableKeys.has(deduplicationField)) {
      pushMissing('deduplication-field', deduplicationField)
    }

    for (const rule of asArray<Record<string, unknown>>(getWidgetOption(widget, 'aggregation-rules'))) {
      const ruleField = asText(rule?.field)
      if (ruleField && !subTableKeys.has(ruleField)) {
        pushMissing('aggregation-rules', ruleField)
      }
    }
  }

  const dataFillRuleOption = getWidgetOption(widget, 'data-fill-rules')
  const dataFillRules = dataFillRuleOption && !Array.isArray(dataFillRuleOption)
    && typeof dataFillRuleOption === 'object'
    ? [dataFillRuleOption as Record<string, unknown>]
    : asArray<Record<string, unknown>>(dataFillRuleOption)
  const hasSelectableDataFillSource = (rule: Record<string, unknown>) => {
    const sourceTableUID = asText(rule?.sourceTableUID)
    if (!sourceTableUID) return false
    const sourceTable = snapshot.tableByUID.get(sourceTableUID)
    if (!sourceTable) return true
    const primaryTable = asRecord(asRecord(sourceTable.meta).extra).primaryTable
    return !(Array.isArray(primaryTable) ? primaryTable.length : asText(primaryTable))
  }
  for (const rule of dataFillRules) {
    if (!hasSelectableDataFillSource(rule)) continue
    const fillEntries = Array.isArray(rule?.fillWidgets)
      ? rule.fillWidgets as Array<Record<string, unknown>>
      : null
    if (fillEntries) {
      for (const entry of fillEntries) {
        const fillWidget = asText(entry?.fillWidget)
        if (fillWidget && !childWidgetUIDs.has(fillWidget) && !subTableKeys.has(fillWidget)) {
          pushMissing('data-fill-rules', fillWidget)
        }
      }
      continue
    }
    const fillWidget = asText(rule?.fillWidget) || asText(rule?.linkageWidget)
    if (fillWidget && !childWidgetUIDs.has(fillWidget) && !subTableKeys.has(fillWidget)) {
      pushMissing('data-fill-rules', fillWidget)
    }
  }

  for (const rule of asArray<Record<string, unknown>>(getWidgetOption(widget, 'sub-fields-visible'))) {
    for (const condition of asArray<Record<string, unknown>>(rule?.conditions)) {
      const conditionUID = asText(condition?.uid)
      const conditionFieldUID = conditionUID.split('.').at(-1) || ''
      if (conditionUID && !childWidgetUIDs.has(conditionFieldUID) && !subTableKeys.has(conditionFieldUID)) {
        pushMissing('sub-fields-visible.conditions', conditionUID)
      }
    }
    for (const targetUID of asArray<string>(rule?.widgetIds)) {
      if (targetUID && !childWidgetUIDs.has(targetUID) && !subTableKeys.has(targetUID)) {
        pushMissing('sub-fields-visible.widgetIds', targetUID)
      }
    }
  }

  return count
}

export const inspectFormFields = (
  snapshot: InspectionSnapshot,
  options: { tableUIDs?: Set<string> | null } = {},
): {
  issues: ConfigInspectionIssueDraft[]
  stats: { inspectedFields: number; inspectedFieldRules: number }
} => {
  const scope = options.tableUIDs || null
  const issues: ConfigInspectionIssueDraft[] = []
  const issueKeys = new Set<string>()
  const push = (issue: ConfigInspectionIssueDraft) => {
    const key = buildIssueDedupeKey(issue)
    if (issueKeys.has(key)) return
    issueKeys.add(key)
    issues.push(issue)
  }

  const inspectedFields = inspectFieldStructure(snapshot, scope, push)
  const { inspectedRules } = inspectDesignValidationWidgets(snapshot, scope, push)

  return {
    issues,
    stats: {
      inspectedFields,
      inspectedFieldRules: inspectedRules,
    },
  }
}
