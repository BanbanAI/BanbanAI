import type { NocodeBody, NocodeFormData } from '@common/types/nocode'
import type { Connection, Field, Table, WidgetSoul } from '@common/types/project'

export type FieldContext = {
  table: Table
  field: Field
  parentFields: Field[]
}

export type InspectionSnapshot = {
  body: NocodeBody
  formData: NocodeFormData
  tables: Table[]
  tableByUID: Map<string, Table>
  fieldContexts: FieldContext[]
  fieldByMetaUID: Map<string, FieldContext>
  selectedTableKeys: Set<string>
  selectedFieldKeys: Set<string>
  connectionUIDs: Set<string>
  allFieldKeys: Set<string>
  widgetByUID: Map<string, WidgetSoul>
  widgetTableByUID: Map<string, string>
  rootWidgetByTable: Map<string, WidgetSoul>
  deletedWidgetUIDsByTable: Map<string, Set<string>>
}

const normalizeText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
)

export const getFieldKeys = (field?: Field | null): string[] => (
  [
    normalizeText(field?.uid),
    normalizeText(field?.meta?.uid),
  ].filter(Boolean)
)

export const getFieldLabel = (field?: Field | null): string => (
  normalizeText(field?.alias)
  || normalizeText(field?.meta?.name)
  || normalizeText(field?.uid)
)

export const getWidgetLabel = (widget?: WidgetSoul | null): string => (
  normalizeText(widget?.options?.['title-text'])
  || normalizeText(widget?.name)
)

export const resolveInspectionReferenceLabel = (
  snapshot: InspectionSnapshot,
  uid: unknown,
): string => {
  const normalizedUID = normalizeText(uid).split('.').at(-1) || ''
  if (!normalizedUID) return ''
  const widgetLabel = getWidgetLabel(snapshot.widgetByUID.get(normalizedUID))
  if (widgetLabel && widgetLabel !== normalizedUID) return widgetLabel
  const fieldContext = snapshot.fieldContexts.find(context => (
    getFieldKeys(context.field).includes(normalizedUID)
  ))
  const fieldLabel = normalizeText(fieldContext?.field?.alias)
    || normalizeText(fieldContext?.field?.meta?.name)
  return fieldLabel && fieldLabel !== normalizedUID ? fieldLabel : ''
}

export const isSystemField = (field?: Field | null): boolean => (
  field?.meta?.isSystem === true
  || normalizeText(field?.meta?.uid).startsWith('_')
)

export const getWidgetChildren = (widget?: WidgetSoul | null): WidgetSoul[] => (
  Array.isArray(widget?.widgets) ? widget!.widgets! : []
)

export const walkWidgets = (
  roots: WidgetSoul[],
  visitor: (widget: WidgetSoul, parent?: WidgetSoul) => void,
  parent?: WidgetSoul,
) => {
  for (const widget of roots) {
    visitor(widget, parent)
    walkWidgets(getWidgetChildren(widget), visitor, widget)
  }
}

export const getWidgetOption = <T = unknown>(widget: WidgetSoul | undefined, key: string): T | undefined => (
  widget?.options?.[key] as T | undefined
)

const collectSubTableFields = (
  table: Table,
  field: Field,
  parentFields: Field[],
  contexts: FieldContext[],
  widgetTableByUID: Map<string, string>,
) => {
  for (const child of field.subTableFields || []) {
    contexts.push({ table, field: child, parentFields: [...parentFields, field] })
    for (const key of getFieldKeys(child)) {
      widgetTableByUID.set(key, normalizeText(table.uid))
    }
    if (child.subTableFields?.length) {
      collectSubTableFields(table, child, [...parentFields, field], contexts, widgetTableByUID)
    }
  }
}

const buildFieldIndexes = (
  tables: Table[],
  widgetTableByUID: Map<string, string>,
) => {
  const fieldContexts: FieldContext[] = []
  for (const table of tables) {
    for (const field of table.fields || []) {
      fieldContexts.push({ table, field, parentFields: [] })
      for (const key of getFieldKeys(field)) {
        widgetTableByUID.set(key, normalizeText(table.uid))
      }
      if (Array.isArray(field.subTableFields) && field.subTableFields.length) {
        collectSubTableFields(table, field, [], fieldContexts, widgetTableByUID)
      }
    }
  }
  return fieldContexts
}

const collectFieldSelectionKeys = (
  fields: Field[],
  connectionUID: string,
  tableUID: string,
  selectedFieldKeys: Set<string>,
  parentPath = '',
) => {
  for (const field of fields) {
    const fieldUID = normalizeText(field.uid)
    if (!fieldUID) continue
    const fieldPath = parentPath ? `${parentPath}.${fieldUID}` : fieldUID
    selectedFieldKeys.add(fieldUID)
    selectedFieldKeys.add(fieldPath)
    if (tableUID) {
      selectedFieldKeys.add(`${tableUID}.${fieldPath}`)
    }
    if (connectionUID && tableUID) {
      selectedFieldKeys.add(`${connectionUID}.${tableUID}.${fieldPath}`)
    }
    if (field.subTableFields?.length) {
      collectFieldSelectionKeys(field.subTableFields, connectionUID, tableUID, selectedFieldKeys, fieldPath)
    }
  }
}

const buildSelectionKeys = (
  connections: Connection[],
  tables: Table[],
  selectedTableKeys: Set<string>,
  selectedFieldKeys: Set<string>,
) => {
  for (const table of tables) {
    const tableUID = normalizeText(table.uid)
    if (!tableUID) continue
    selectedTableKeys.add(tableUID)
    collectFieldSelectionKeys(table.fields || [], '', tableUID, selectedFieldKeys)
  }

  for (const connection of connections || []) {
    const connectionUID = normalizeText(connection?.uid)
    for (const table of connection?.tables || []) {
      const tableUID = normalizeText(table.uid)
      if (!tableUID) continue
      if (connectionUID) {
        selectedTableKeys.add(`${connectionUID},${tableUID}`)
      }
      selectedTableKeys.add(tableUID)
      collectFieldSelectionKeys(table.fields || [], connectionUID, tableUID, selectedFieldKeys)
    }
  }
}

const buildDeletedWidgetIndex = (formData: NocodeFormData) => {
  const deletedWidgetUIDsByTable = new Map<string, Set<string>>()
  const add = (tableUID: string, uid: string) => {
    if (!tableUID || !uid) return
    const set = deletedWidgetUIDsByTable.get(tableUID) || new Set<string>()
    set.add(uid)
    deletedWidgetUIDsByTable.set(tableUID, set)
  }

  for (const [formTableUID, formOption] of Object.entries(formData?.formOptions || {})) {
    for (const widget of formOption?.deletedWidgets || []) {
      const recycleTableUID = normalizeText(widget?.recycleInfo?.tableUID) || normalizeText(formTableUID)
      add(recycleTableUID, normalizeText(widget?.uid))
      add(recycleTableUID, normalizeText(widget?.recycleInfo?.fieldId))
      add(recycleTableUID, normalizeText(widget?.recycleInfo?.widgetUID))
    }
  }

  return deletedWidgetUIDsByTable
}

export const buildInspectionSnapshot = (body: NocodeBody): InspectionSnapshot => {
  const formData = body.formData || ({} as NocodeFormData)
  const tables = Array.isArray(formData.tables) ? formData.tables : []
  const tableByUID = new Map<string, Table>()
  for (const table of tables) {
    const tableUID = normalizeText(table.uid)
    if (tableUID) {
      tableByUID.set(tableUID, table)
    }
  }

  const widgetTableByUID = new Map<string, string>()
  const fieldContexts = buildFieldIndexes(tables, widgetTableByUID)
  const fieldByMetaUID = new Map<string, FieldContext>()
  for (const context of fieldContexts) {
    const metaUID = normalizeText(context.field?.meta?.uid)
    if (metaUID && !fieldByMetaUID.has(metaUID)) {
      fieldByMetaUID.set(metaUID, context)
    }
  }

  const selectedTableKeys = new Set<string>()
  const selectedFieldKeys = new Set<string>()
  buildSelectionKeys(body.connections || [], tables, selectedTableKeys, selectedFieldKeys)

  const connectionUIDs = new Set<string>()
  for (const connection of body.connections || []) {
    const connectionUID = normalizeText(connection?.uid)
    if (connectionUID) connectionUIDs.add(connectionUID)
  }
  for (const source of [...(body.otherDataSources || []), ...(body.otherDataSourceSchemas || [])]) {
    const connectionUID = normalizeText(source?.uid)
    if (connectionUID) connectionUIDs.add(connectionUID)
    for (const table of source?.tables || []) {
      const tableUID = normalizeText(table.uid)
      if (!tableUID) continue
      selectedTableKeys.add(tableUID)
      if (connectionUID) selectedTableKeys.add(`${connectionUID},${tableUID}`)
      collectFieldSelectionKeys(table.fields || [], connectionUID, tableUID, selectedFieldKeys)
    }
  }

  const allFieldKeys = new Set<string>()
  for (const context of fieldContexts) {
    for (const key of getFieldKeys(context.field)) {
      allFieldKeys.add(key)
    }
  }

  const widgetByUID = new Map<string, WidgetSoul>()
  const rootWidgetByTable = new Map<string, WidgetSoul>()
  for (const [tableUID, formOption] of Object.entries(formData?.formOptions || {})) {
    const rootWidget = formOption?.widget
    if (!rootWidget) continue
    rootWidgetByTable.set(normalizeText(tableUID), rootWidget)
    walkWidgets([rootWidget], (widget) => {
      const widgetUID = normalizeText(widget.uid)
      if (widgetUID) {
        widgetByUID.set(widgetUID, widget)
      }
    })
  }

  return {
    body,
    formData,
    tables,
    tableByUID,
    fieldContexts,
    fieldByMetaUID,
    selectedTableKeys,
    selectedFieldKeys,
    connectionUIDs,
    allFieldKeys,
    widgetByUID,
    widgetTableByUID,
    rootWidgetByTable,
    deletedWidgetUIDsByTable: buildDeletedWidgetIndex(formData),
  }
}

export const isDeletedWidgetReference = (
  snapshot: InspectionSnapshot,
  tableUID: string,
  uid: string,
): boolean => {
  const normalizedUID = normalizeText(uid).split('.').at(-1) || ''
  if (!normalizedUID) return false
  const tableSet = snapshot.deletedWidgetUIDsByTable.get(normalizeText(tableUID))
  if (tableSet?.has(normalizedUID)) return true
  for (const set of snapshot.deletedWidgetUIDsByTable.values()) {
    if (set.has(normalizedUID)) return true
  }
  return false
}

export const getSourceConnectionUID = (value: string): string => {
  const normalized = normalizeText(value)
  if (!normalized || normalized.includes(',')) return ''
  const segments = normalized.split('.').filter(Boolean)
  return segments.length >= 3 ? segments[0] : ''
}

export const isKnownConnection = (snapshot: InspectionSnapshot, connectionUID: string): boolean => (
  !connectionUID || snapshot.connectionUIDs.has(connectionUID)
)

export const hasSelectedTable = (snapshot: InspectionSnapshot, value: string): boolean => {
  const normalized = normalizeText(value)
  if (!normalized) return false
  if (snapshot.selectedTableKeys.has(normalized)) return true
  const tableUID = normalized.split(',').at(-1)?.trim() || ''
  return Boolean(tableUID) && snapshot.tableByUID.has(tableUID)
}

export const hasSelectedField = (snapshot: InspectionSnapshot, value: string): boolean => {
  const normalized = normalizeText(value)
  if (!normalized) return false
  if (snapshot.selectedFieldKeys.has(normalized)) return true
  const fieldUID = normalized.split('.').at(-1)?.trim() || ''
  return Boolean(fieldUID) && snapshot.selectedFieldKeys.has(fieldUID)
}

export const getTableFields = (table?: Table | null): Field[] => (
  Array.isArray(table?.fields) ? table!.fields! : []
)

export const getUserTableFields = (table?: Table | null): Field[] => (
  getTableFields(table).filter(field => !isSystemField(field))
)

export const getSubTableUID = (field?: Field | null): string => {
  const subTableUID = field?.meta?.extra?.subTableUID
  if (Array.isArray(subTableUID) && subTableUID.length) {
    return normalizeText(subTableUID.at(-1))
  }
  return normalizeText(subTableUID)
}

export const getTableFieldKeySet = (table?: Table | null): Set<string> => {
  const keys = new Set<string>()
  for (const field of getTableFields(table)) {
    for (const key of getFieldKeys(field)) {
      keys.add(key)
    }
    for (const child of field.subTableFields || []) {
      for (const key of getFieldKeys(child)) {
        keys.add(key)
      }
    }
  }
  return keys
}

export const truncateInspectionText = (value: unknown, maxLength = 200): string => {
  const text = normalizeText(value)
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength)}…`
}
