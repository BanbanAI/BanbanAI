import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import quarterOfYear from 'dayjs/plugin/quarterOfYear';
import i18next from 'i18next';
import { FormTableViewMeta, GanttViewConfig, GanttZoomLevel } from '@common/types/nocode';
import type { FieldUID } from '@common/types/project';
import { formatNumberFieldDisplayValue } from '@common/utils/fieldValue';

dayjs.extend(isoWeek);
dayjs.extend(quarterOfYear);

export type GanttField = {
  uid: string;
  type: string;
  label?: string;
  options?: Record<string, unknown> & { type?: string; 'date-format'?: string };
  systemName?: string;
  subType?: string;
  extra?: Record<string, unknown> & {
    isPercent?: boolean;
    completeZero?: boolean;
    decimalPlaces?: number;
    decimalRoundingRule?: string;
    thousandSeparator?: string;
    decimalSeparator?: string;
  };
  subTableFields?: GanttField[];
};

export type GanttRawField = {
  uid: string;
  alias?: string;
  type?: string;
  options?: Record<string, unknown> & { type?: string; 'date-format'?: string };
  meta?: { name?: string; subType?: string; extra?: Record<string, unknown> & { widgetType?: string; subTableUID?: unknown } };
  subTableFields?: GanttRawField[];
};

export type GanttSourceTable = {
  uid: string;
  fields?: GanttRawField[];
};

type GanttTableViewSetting = {
  hiddenColumns?: FieldUID[];
  columnOrders?: FormTableViewMeta['columnOrders'];
  tableViewMeta?: FormTableViewMeta;
};

export const resolveGanttTableViewMeta = (view?: GanttTableViewSetting): FormTableViewMeta => ({
  ...(view?.tableViewMeta || {}),
  hiddenColumns: view?.hiddenColumns ?? view?.tableViewMeta?.hiddenColumns ?? [],
  columnOrders: view?.columnOrders ?? view?.tableViewMeta?.columnOrders ?? {},
});

export const resolveGanttFieldsWithSubTables = (
  fields: GanttRawField[],
  tables: GanttSourceTable[],
) => fields.map((field) => {
  const subTableUID = Array.isArray(field.meta?.extra?.subTableUID)
    ? field.meta.extra.subTableUID[1]
    : undefined;
  const subTable = tables.find(item => item.uid === subTableUID);
  return subTable?.fields ? { ...field, subTableFields: subTable.fields } : field;
});

export const normalizeGanttFields = (fields: GanttRawField[]): GanttField[] => fields.map((field) => ({
  uid: field.uid,
  type: field.meta?.extra?.widgetType || field.type || '',
  label: field.alias || field.meta?.name || field.uid,
  options: field.options,
  systemName: field.meta?.name,
  subType: field.meta?.subType,
  extra: field.meta?.extra,
  subTableFields: field.subTableFields ? normalizeGanttFields(field.subTableFields) : undefined,
}));

export const getGanttGroupFieldUIDs = (config: Pick<GanttViewConfig, 'groupFieldUIDs' | 'groupFieldUID'>) => (
  Array.from(new Set([
    ...(config.groupFieldUIDs || []),
    ...(config.groupFieldUID ? [config.groupFieldUID] : []),
  ].filter(Boolean))).slice(0, 3) as FieldUID[]
);

export type GanttFieldSource = {
  mode: 'main' | 'subform';
  subformFieldUID?: string;
};

export type GanttConfigValidation = {
  valid: boolean;
  reason?: 'display-fields-required' | 'mixed-subforms' | 'field-not-found' | 'time-fields-required' | 'time-fields-must-differ' | 'time-fields-invalid' | 'field-source-mismatch' | 'progress-field-invalid' | 'group-field-invalid' | 'color-field-required' | 'color-field-invalid';
  source?: GanttFieldSource;
};

type GanttFieldReference = {
  field: GanttField;
  source: GanttFieldSource;
};

const resolveFieldReference = (fields: GanttField[], fieldUID?: string): GanttFieldReference | undefined => {
  if (!fieldUID) return undefined;

  const mainField = fields.find(field => field.uid === fieldUID);
  if (mainField) {
    return {
      field: mainField,
      source: { mode: 'main' },
    };
  }

  for (const field of fields) {
    const subField = field.subTableFields?.find(item => item.uid === fieldUID);
    if (subField) {
      return {
        field: subField,
        source: {
          mode: 'subform',
          subformFieldUID: field.uid,
        },
      };
    }
  }
};

const isSameSource = (left: GanttFieldSource, right: GanttFieldSource) => (
  left.mode === right.mode && left.subformFieldUID === right.subformFieldUID
);

const GANTT_DATE_FORMATS = new Set(['date', 'datetime-minute', 'datetime']);
export const isGanttDateTimeField = (field: GanttField) => {
  if (field.type !== 'widget.form.datePicker' || field.options?.type === 'yearMonth') return false;
  const dateFormat = field.options?.['date-format'];
  return !dateFormat || GANTT_DATE_FORMATS.has(dateFormat);
};

const isNumberField = (field: GanttField) => field.type === 'widget.form.numberInput';
const GANTT_GROUP_FIELD_TYPES = new Set([
  'widget.form.textInput',
  'widget.form.numberInput',
  'widget.form.datePicker',
  'widget.form.radioGroup',
  'widget.form.singleSelect',
  'widget.form.treeSelect',
  'widget.form.memberSelect',
  'widget.form.departmentSelect',
  'widget.form.address',
  'widget.form.position',
  'widget.form.relatedData',
  'widget.form.selectData',
]);
export const isGanttGroupField = (field: GanttField) => (
  GANTT_GROUP_FIELD_TYPES.has(field.type)
  && !(['widget.form.memberSelect', 'widget.form.departmentSelect'].includes(field.type) && field.extra?.isMultiple)
);
const GANTT_EMPTY_FIELD_COLOR = '#D9DCE1';

const getGanttColorOption = (field: GanttField) => {
  const key = field.type === 'widget.form.radioGroup'
    ? 'radiogroup-value-text-color-option'
    : field.type === 'widget.form.checkboxGroup'
      ? 'checkbox-option'
      : ['widget.form.singleSelect', 'widget.form.treeSelect', 'widget.form.treeMultipleSelect'].includes(field.type)
        ? 'treeselect-value-text-option'
        : undefined;
  const option = key ? field.options?.[key] : undefined;
  if (option && typeof option === 'object') {
    return option as { isColored?: boolean; options?: Array<{ value?: unknown; color?: unknown }> };
  }
  if (!key || field.subType !== 'tag' || !Array.isArray(field.extra?.choices)) return undefined;
  return {
    isColored: true,
    options: field.extra.choices.map((choice) => {
      const choiceOption = choice && typeof choice === 'object'
        ? choice as Record<string, unknown>
        : undefined;
      const value = choiceOption && 'value' in choiceOption ? choiceOption.value : choice;
      const savedColor = value === undefined || value === null
        ? undefined
        : field.extra?.[String(value)];
      return {
        value,
        color: typeof savedColor === 'string' ? savedColor : choiceOption?.color,
      };
    }),
  };
};

export const isGanttColorField = (field: GanttField) => !!getGanttColorOption(field)?.isColored;

export const getGanttOptionColor = (field: GanttField, value: unknown) => {
  const selected = Array.isArray(value) ? value[0] : value;
  const color = getGanttColorOption(field)?.options?.find(option => option.value === selected)?.color;
  return typeof color === 'string' ? color : GANTT_EMPTY_FIELD_COLOR;
};

export const getGanttDisplayFieldUIDs = (fields: GanttField[], hiddenFieldUIDs: string[] = []) => {
  const hidden = new Set(hiddenFieldUIDs);
  return fields.flatMap((field) => {
    if (field.subTableFields?.length) {
      if (hidden.has(field.uid)) return [];
      return field.subTableFields.filter(subField => !hidden.has(subField.uid)).map(subField => subField.uid);
    }
    return hidden.has(field.uid) ? [] : [field.uid];
  });
};

export const expandGanttDisplayFieldUIDs = (
  fields: GanttField[],
  fieldUIDs: string[] = [],
  availableFieldUIDs?: string[],
) => {
  const selected = new Set(fieldUIDs);
  const available = availableFieldUIDs ? new Set(availableFieldUIDs) : undefined;
  return fields.flatMap((field) => {
    if (field.subTableFields?.length) {
      return selected.has(field.uid)
        ? field.subTableFields.filter(subField => !available || available.has(subField.uid)).map(subField => subField.uid)
        : field.subTableFields
          .filter(subField => selected.has(subField.uid) && (!available || available.has(subField.uid)))
          .map(subField => subField.uid);
    }
    return selected.has(field.uid) && (!available || available.has(field.uid)) ? [field.uid] : [];
  });
};

export const resolveGanttDisplayFieldChange = (
  fields: GanttField[],
  previousFieldUIDs: string[] = [],
  nextFieldUIDs: string[] = [],
  availableFieldUIDs?: string[],
) => {
  let nextDisplayFieldUIDs = expandGanttDisplayFieldUIDs(fields, nextFieldUIDs, availableFieldUIDs);
  const previous = new Set(previousFieldUIDs);
  const addedFieldUIDs = nextDisplayFieldUIDs.filter(fieldUID => !previous.has(fieldUID));
  if (!addedFieldUIDs.length) return nextDisplayFieldUIDs;
  const addedSource = resolveGanttFieldSource(fields, addedFieldUIDs);
  if (!addedSource || addedSource.mode === 'main') return nextDisplayFieldUIDs;

  nextDisplayFieldUIDs = nextDisplayFieldUIDs.filter((fieldUID) => {
    const fieldSource = resolveGanttFieldSource(fields, [fieldUID]);
    if (fieldSource?.mode === 'main') return true;
    return fieldSource?.mode === addedSource.mode
      && fieldSource.subformFieldUID === addedSource.subformFieldUID;
  });
  return nextDisplayFieldUIDs;
};

export const getGanttVisibleFieldUIDs = (
  fields: GanttField[],
  editorHiddenFieldUIDs: string[] = [],
  ganttHiddenFieldUIDs: string[] = [],
) => {
  const editorHidden = new Set(editorHiddenFieldUIDs);
  const visibleFieldUIDs = getGanttDisplayFieldUIDs(fields, ganttHiddenFieldUIDs);
  const hiddenSubFieldUIDs = new Set(fields.flatMap((field) => (
    field.subTableFields && editorHidden.has(field.uid)
      ? field.subTableFields.map(subField => subField.uid)
      : []
  )));
  return visibleFieldUIDs.filter(fieldUID => !editorHidden.has(fieldUID) && !hiddenSubFieldUIDs.has(fieldUID));
};

export const getGanttHiddenFieldUIDs = (
  fields: GanttField[],
  displayFieldUIDs: string[],
  previousHiddenFieldUIDs: string[] = [],
) => {
  const display = new Set(displayFieldUIDs);
  const knownFieldUIDs = new Set<string>();
  const hidden = new Set(previousHiddenFieldUIDs);
  for (const field of fields) {
    if (field.subTableFields?.length) {
      knownFieldUIDs.add(field.uid);
      const visibleSubFields = field.subTableFields.filter(subField => display.has(subField.uid));
      if (visibleSubFields.length) hidden.delete(field.uid);
      else hidden.add(field.uid);
      for (const subField of field.subTableFields) {
        knownFieldUIDs.add(subField.uid);
        if (display.has(subField.uid)) hidden.delete(subField.uid);
        else hidden.add(subField.uid);
      }
      continue;
    }
    knownFieldUIDs.add(field.uid);
    if (display.has(field.uid)) hidden.delete(field.uid);
    else hidden.add(field.uid);
  }
  return Array.from(hidden).filter(uid => !knownFieldUIDs.has(uid) || hidden.has(uid)) as FieldUID[];
};

export const getGanttHeaderHiddenFieldUIDs = (
  fields: GanttField[],
  displayFieldUIDs: string[] = [],
  hiddenFieldUIDs: string[] = [],
) => {
  const display = new Set(displayFieldUIDs);
  const hidden = new Set(hiddenFieldUIDs);
  const result: FieldUID[] = [];

  for (const field of fields) {
    if (!field.subTableFields?.length) {
      if (display.has(field.uid) && hidden.has(field.uid)) {
        result.push(field.uid as FieldUID);
      }
      continue;
    }

    const displayAllSubFields = display.has(field.uid);
    const displayedSubFields = field.subTableFields.filter(
      subField => displayAllSubFields || display.has(subField.uid),
    );
    if (!displayedSubFields.length) continue;
    const hiddenSubFields = displayedSubFields.filter(
      subField => hidden.has(field.uid) || hidden.has(subField.uid),
    );
    if (hiddenSubFields.length === displayedSubFields.length) {
      result.push(field.uid as FieldUID);
    }
    result.push(...hiddenSubFields.map(subField => subField.uid as FieldUID));
  }

  return result;
};

export const resolveGanttFieldSource = (fields: GanttField[], fieldUIDs: string[]): GanttFieldSource | undefined => {
  let subformFieldUID: string | undefined;

  for (const fieldUID of fieldUIDs) {
    const reference = resolveFieldReference(fields, fieldUID);
    if (!reference) return undefined;
    if (reference.source.mode !== 'subform') continue;
    if (subformFieldUID && subformFieldUID !== reference.source.subformFieldUID) {
      return undefined;
    }
    subformFieldUID = reference.source.subformFieldUID;
  }

  return subformFieldUID
    ? { mode: 'subform', subformFieldUID }
    : { mode: 'main' };
};

export const resolveGanttConfigFieldSource = (
  fields: GanttField[],
  config: Pick<GanttViewConfig,
    'displayFieldUIDs'
    | 'sourceMode'
    | 'sourceSubTableFieldUID'
    | 'startDateFieldUID'
    | 'endDateFieldUID'
    | 'progressFieldUID'
    | 'labelFieldUID'
    | 'colorFieldUID'
  >,
): GanttFieldSource | undefined => {
  const displaySource = resolveGanttFieldSource(fields, config.displayFieldUIDs || []);
  if (config.displayFieldUIDs?.length) return displaySource;

  const configuredFieldUIDs = [
    config.startDateFieldUID,
    config.endDateFieldUID,
    config.progressFieldUID,
    config.labelFieldUID,
    config.colorFieldUID,
  ].filter(Boolean) as string[];
  const configuredSource = resolveGanttFieldSource(fields, configuredFieldUIDs);
  if (configuredFieldUIDs.length && configuredSource) return configuredSource;

  if (config.sourceMode === 'main') return { mode: 'main' };
  if (config.sourceSubTableFieldUID) {
    const subform = fields.find(field => field.uid === config.sourceSubTableFieldUID);
    return subform?.subTableFields?.length
      ? { mode: 'subform', subformFieldUID: subform.uid }
      : undefined;
  }
  return resolveGanttFieldSource(fields, config.displayFieldUIDs || []);
};

export const validateGanttConfig = (fields: GanttField[], config: GanttViewConfig): GanttConfigValidation => {
  if (!config.displayFieldUIDs?.length) {
    return { valid: false, reason: 'display-fields-required' };
  }

  const displaySource = resolveGanttFieldSource(fields, config.displayFieldUIDs);
  if (!displaySource) {
    return { valid: false, reason: 'mixed-subforms' };
  }

  const source = resolveGanttConfigFieldSource(fields, config);
  if (!source) {
    return { valid: false, reason: 'mixed-subforms' };
  }

  const startReference = resolveFieldReference(fields, config.startDateFieldUID);
  const endReference = resolveFieldReference(fields, config.endDateFieldUID);
  if (!startReference || !endReference) {
    return { valid: false, reason: 'time-fields-required', source };
  }
  if (startReference.field.uid === endReference.field.uid) {
    return { valid: false, reason: 'time-fields-must-differ', source };
  }
  if (!isGanttDateTimeField(startReference.field) || !isGanttDateTimeField(endReference.field)) {
    return { valid: false, reason: 'time-fields-invalid', source };
  }
  if (!isSameSource(source, startReference.source) || !isSameSource(source, endReference.source)) {
    return { valid: false, reason: 'field-source-mismatch', source };
  }

  const optionalFieldUIDs = [
    config.progressFieldUID,
    config.labelFieldUID,
    config.colorFieldUID,
  ].filter(Boolean) as string[];
  if (config.colorMode === 'field' && !config.colorFieldUID) {
    return { valid: false, reason: 'color-field-required', source };
  }
  for (const fieldUID of optionalFieldUIDs) {
    const reference = resolveFieldReference(fields, fieldUID);
    if (!reference || !isSameSource(source, reference.source)) {
      return { valid: false, reason: 'field-source-mismatch', source };
    }
    if (fieldUID === config.progressFieldUID && !isNumberField(reference.field)) {
      return { valid: false, reason: 'progress-field-invalid', source };
    }
    if (fieldUID === config.colorFieldUID && !isGanttColorField(reference.field)) {
      return { valid: false, reason: 'color-field-invalid', source };
    }
  }

  for (const fieldUID of getGanttGroupFieldUIDs(config)) {
    const reference = resolveFieldReference(fields, fieldUID);
    if (!reference || reference.source.mode !== 'main' || !isGanttGroupField(reference.field)) {
      return { valid: false, reason: 'group-field-invalid', source };
    }
  }

  return { valid: true, source };
};

export const shiftDateByNaturalDays = (value: string | number | Date, days: number) => {
  const date = dayjs(value);
  return date.add(days, 'day').format('YYYY-MM-DD HH:mm:ss');
};

export type GanttTask = {
  renderKey: string;
  parentIndex: number;
  rowIndex: number;
  recordId: string;
  subformRowId?: string;
  title: string;
  labelFieldUID?: FieldUID;
  labelValue?: unknown;
  start: string;
  end: string;
  progress?: number;
  progressText?: string;
  color?: string;
  editable: { start: boolean; end: boolean };
};

const getGanttSourceRows = (
  record: Record<string, unknown>,
  source: GanttFieldSource,
) => {
  if (source.mode !== 'subform') return [record];
  const subformRows = record[source.subformFieldUID || ''];
  if (Array.isArray(subformRows)) return subformRows as Record<string, unknown>[];
  return [];
};

export const GANTT_PARENT_RECORD_ID_KEY = '__ganttParentRecordId';

export const getGanttRecordId = (record: Record<string, unknown>) => String(
  record[GANTT_PARENT_RECORD_ID_KEY] || record._uuid || record._id || record.id || record.uuid || '',
);

export const getGanttFlattenedRowIndexes = (records: Record<string, unknown>[] = []) => {
  const rowCounts = new Map<string, number>();
  return records.map((record, index) => {
    const recordId = getGanttRecordId(record);
    const key = recordId || `row:${index}`;
    const rowIndex = rowCounts.get(key) || 0;
    rowCounts.set(key, rowIndex + 1);
    return rowIndex;
  });
};

export const replaceGanttRecord = <T extends Record<string, unknown>>(
  records: T[],
  recordId: string,
  nextRecord: T,
) => records.map((record) => (
    getGanttRecordId(record) === recordId ? nextRecord : record
  ));

const getRecordValue = (record: Record<string, unknown>, fieldUID?: string) => {
  if (!fieldUID) return undefined;
  return fieldUID.split('.').reduce<unknown>((value, key) => (
    value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  ), record);
};

export const flattenGanttSourceRows = (
  records: Record<string, unknown>[],
  source: GanttFieldSource = { mode: 'main' },
  fields: GanttField[] = [],
) => {
  const mainUuidFieldUID = fields.find(field => field.systemName === '_uuid')?.uid;
  const getParentRecordId = (row: Record<string, unknown>) => String(
    (mainUuidFieldUID ? row[mainUuidFieldUID] : undefined) || getGanttRecordId(row) || '',
  );
  if (source.mode !== 'subform' || !source.subformFieldUID) {
    return (records || []).map((sourceRow) => {
      const parentRecordId = getParentRecordId(sourceRow);
      const row = parentRecordId
        ? { ...sourceRow, [GANTT_PARENT_RECORD_ID_KEY]: parentRecordId }
        : sourceRow;
      return { row, subformRowIndex: 0 };
    });
  }

  return (records || []).flatMap((parentRow) => {
    const parentRecordId = getParentRecordId(parentRow);
    const sourceRows = getGanttSourceRows(parentRow, source);
    const rows = sourceRows.length ? sourceRows : [{}];
    return rows.map((subRow, subformRowIndex) => {
      const subformField = fields.find(field => field.uid === source.subformFieldUID);
      const subUuidField = subformField?.subTableFields?.find(field => field.systemName === '_uuid');
      const subformRowId = String(
        (subUuidField?.uid ? subRow[subUuidField.uid] : undefined)
        || getGanttRecordId(subRow)
        || '',
      );
      const row = {
        ...parentRow,
        ...subRow,
        _merge: rows.length > 1,
        _mergeRow: subformRowIndex === 0 && rows.length > 1 ? rows.length : undefined,
        ...(parentRecordId ? { [GANTT_PARENT_RECORD_ID_KEY]: parentRecordId } : {}),
        ...(subformRowId ? { __ganttSubformRowId: subformRowId } : {}),
      };
      for (const identityKey of ['_uuid', '_id', 'id', 'uuid']) {
        if (Object.prototype.hasOwnProperty.call(parentRow, identityKey)) {
          row[identityKey] = parentRow[identityKey];
        }
      }
      return { row, subformRowIndex };
    });
  });
};

export const GANTT_EXPAND_ALL_LIMIT = 500;

const getGanttField = (fields: GanttField[], fieldUID: string) => (
  fields.find(field => field.uid === fieldUID)
  || fields.flatMap(field => field.subTableFields || []).find(field => field.uid === fieldUID)
);

const isEmptyGanttGroupValue = (value: unknown) => (
  value === null
  || value === undefined
  || value === ''
  || (Array.isArray(value) && value.length === 0)
);

const formatGanttGroupValuePart = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  const item = value as Record<string, unknown>;
  const label = item.label ?? item.name ?? item.title ?? item.text ?? item.address ?? item.value;
  if (label !== undefined && label !== null) return String(label);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const getGanttGroupIdentity = (value: unknown): string => {
  if (value === null || value === undefined) return 'empty';
  if (Array.isArray(value)) return `array:${JSON.stringify(value.map(getGanttGroupIdentity))}`;
  if (typeof value !== 'object') return `scalar:${String(value)}`;
  const item = value as Record<string, unknown>;
  const identity = item._uuid ?? item._id ?? item.id ?? item.uuid ?? item.value;
  if (identity !== undefined && identity !== null) return `scalar:${String(identity)}`;
  const normalized = Object.keys(item).sort().reduce<Record<string, unknown>>((result, key) => {
    result[key] = item[key];
    return result;
  }, {});
  return `object:${JSON.stringify(normalized)}`;
};

export const formatGanttGroupValue = (
  value: unknown,
  field?: GanttField,
  emptyLabel = i18next.t('GanttView.emptyGroup'),
) => {
  if (isEmptyGanttGroupValue(value)) return emptyLabel;
  if (field?.type === 'widget.form.numberInput') {
    const formatted = formatNumberFieldDisplayValue(value, field.extra);
    return field.extra?.isPercent ? `${formatted}%` : formatted;
  }
  if (Array.isArray(value)) {
    const labels = value.map(formatGanttGroupValuePart).filter(Boolean);
    return labels.length ? labels.join(', ') : emptyLabel;
  }
  return formatGanttGroupValuePart(value) || emptyLabel;
};

export type GanttGroupRow = {
  kind: 'group';
  key: string;
  renderKey: string;
  path: string[];
  sourceIndexes: number[];
  fieldUID: FieldUID;
  value: unknown;
  empty: boolean;
  label: string;
  depth: number;
  count: number;
  expanded: boolean;
};

export type GanttGroupedDataRow = {
  kind: 'data';
  key: string;
  renderKey: string;
  sourceIndex: number;
  row: Record<string, unknown>;
};

export type GanttGroupedRow = GanttGroupRow | GanttGroupedDataRow;

export const buildGanttGroupedRows = (
  records: Record<string, unknown>[],
  config: Pick<GanttViewConfig, 'groupFieldUIDs' | 'groupFieldUID'>,
  fields: GanttField[] = [],
  collapsedGroupKeys?: ReadonlySet<string>,
  totalRecordCount = records.length,
): GanttGroupedRow[] => {
  const groupFieldUIDs = getGanttGroupFieldUIDs(config);
  const entries = (records || []).map((row, sourceIndex) => ({ row, sourceIndex }));
  if (!groupFieldUIDs.length) {
    return entries.map(({ row, sourceIndex }) => {
      const key = `data:${getGanttRecordId(row) || sourceIndex}:${sourceIndex}`;
      return { kind: 'data', key, renderKey: key, sourceIndex, row };
    });
  }

  const defaultCollapsed = collapsedGroupKeys === undefined && totalRecordCount >= GANTT_EXPAND_ALL_LIMIT;
  const result: GanttGroupedRow[] = [];
  const appendLevel = (levelEntries: typeof entries, depth: number, parentPath: string[], parentIdentityPath: string[]) => {
    const fieldUID = groupFieldUIDs[depth];
    if (!fieldUID) {
      levelEntries.forEach(({ row, sourceIndex }) => {
        const key = `data:${getGanttRecordId(row) || sourceIndex}:${sourceIndex}`;
        result.push({ kind: 'data', key, renderKey: key, sourceIndex, row });
      });
      return;
    }

    const field = getGanttField(fields, fieldUID);
    const groups = new Map<string, { identity: string; value: unknown; label: string; empty: boolean; entries: typeof entries }>();
    levelEntries.forEach((entry) => {
      const value = getRecordValue(entry.row, fieldUID);
      const empty = isEmptyGanttGroupValue(value);
      const label = formatGanttGroupValue(value, field);
      const identity = empty ? 'empty' : getGanttGroupIdentity(value);
      const group = groups.get(identity) || { identity, value, label, empty, entries: [] };
      group.entries.push(entry);
      groups.set(identity, group);
    });

    Array.from(groups.values())
      .sort((left, right) => Number(left.empty) - Number(right.empty))
      .forEach((group) => {
        const path = [...parentPath, group.label];
        const identityPath = [...parentIdentityPath, group.identity];
        const key = JSON.stringify(identityPath);
        const expanded = !defaultCollapsed && !collapsedGroupKeys?.has(key);
        result.push({
          kind: 'group',
          key,
          renderKey: `group:${key}`,
          path,
          sourceIndexes: group.entries.map(entry => entry.sourceIndex),
          fieldUID,
          value: group.value,
          empty: group.empty,
          label: group.label,
          depth,
          count: new Set(group.entries.map(entry => (
            getGanttRecordId(entry.row) || `row:${entry.sourceIndex}`
          ))).size,
          expanded,
        });
        if (expanded) appendLevel(group.entries, depth + 1, path, identityPath);
      });
  };

  appendLevel(entries, 0, [], []);
  return result;
};

export const buildGanttTasks = (
  records: Record<string, unknown>[],
  config: GanttViewConfig,
  source: GanttFieldSource = { mode: 'main' },
  fields: GanttField[] = [],
  isFlattenedRows = false,
  flattenedRowIndexes: number[] = [],
) => {
  const tasks: GanttTask[] = [];
  const unscheduledRows: Record<string, unknown>[] = [];
  for (const [parentIndex, parentRecord] of (records || []).entries()) {
    const rows = isFlattenedRows ? [parentRecord] : getGanttSourceRows(parentRecord, source);
    for (const [rowPosition, record] of rows.entries()) {
      const rowIndex = isFlattenedRows
        ? flattenedRowIndexes[parentIndex] ?? rowPosition
        : rowPosition;
      const start = getRecordValue(record, config.startDateFieldUID);
      const end = getRecordValue(record, config.endDateFieldUID);
      const startDate = dayjs(start as string | number | Date);
      const endDate = dayjs(end as string | number | Date);
      if (!start || !end || !startDate.isValid() || !endDate.isValid() || startDate.isAfter(endDate)) {
        unscheduledRows.push(record);
        continue;
      }
      const label = getRecordValue(record, config.labelFieldUID);
      const rawProgress = getRecordValue(record, config.progressFieldUID);
      const progressValue = typeof rawProgress === 'string' && rawProgress.trim()
        ? Number(rawProgress)
        : rawProgress;
      const progress = typeof progressValue === 'number'
        && Number.isFinite(progressValue)
        ? Math.min(Math.max(progressValue, 0), 1)
        : undefined;
      const progressField = config.progressFieldUID
        ? resolveFieldReference(fields, config.progressFieldUID)?.field
        : undefined;
      const colorField = config.colorFieldUID ? resolveFieldReference(fields, config.colorFieldUID)?.field : undefined;
      const color = config.colorMode === 'field' && colorField
        ? getGanttOptionColor(colorField, getRecordValue(record, config.colorFieldUID))
        : config.uniformColor;
      tasks.push({
        renderKey: `${getGanttRecordId(parentRecord)}:${source.mode === 'subform' ? getGanttRecordId(record) : ''}:${parentIndex}:${rowIndex}`,
        parentIndex,
        rowIndex,
        recordId: getGanttRecordId(parentRecord),
        subformRowId: source.mode === 'subform'
          ? String(record.__ganttSubformRowId || getGanttRecordId(record) || '') || undefined
          : undefined,
        title: config.labelFieldUID ? String(label ?? '') : '',
        labelFieldUID: config.labelFieldUID,
        labelValue: label,
        start: startDate.format('YYYY-MM-DD HH:mm:ss'),
        end: endDate.format('YYYY-MM-DD HH:mm:ss'),
        progress,
        progressText: progress === undefined ? undefined : formatGanttProgress(progress, progressField?.extra),
        color: color === undefined || color === null ? undefined : String(color),
        editable: { start: true, end: true },
      });
    }
  }
  return { tasks, unscheduledRows };
};

export const getGanttTaskPixels = ({
  start,
  end,
  windowStart,
  windowEnd,
  dayWidth,
}: {
  start: string;
  end: string;
  windowStart: string;
  windowEnd?: string;
  dayWidth: number;
}) => {
  const safeDayWidth = Math.max(dayWidth, 1);
  const windowStartDate = dayjs(windowStart).startOf('day');
  const windowEndDate = windowEnd ? dayjs(windowEnd).startOf('day') : undefined;
  const taskStart = dayjs(start);
  const taskEnd = dayjs(end);
  if (windowEndDate && (taskEnd.isBefore(windowStartDate, 'day') || taskStart.isAfter(windowEndDate, 'day'))) {
    return null;
  }
  const visibleStart = taskStart.isBefore(windowStartDate, 'day') ? windowStartDate : taskStart.startOf('day');
  const visibleEnd = windowEndDate && taskEnd.isAfter(windowEndDate, 'day') ? windowEndDate : taskEnd.startOf('day');
  const offsetDays = visibleStart.diff(windowStartDate, 'day');
  const durationDays = Math.max(visibleEnd.diff(visibleStart, 'day') + 1, 1);
  return {
    left: offsetDays * safeDayWidth,
    width: durationDays * safeDayWidth,
  };
};

export const getGanttTimelineCanvasWidth = (windowDays: number, dayWidth: number) => (
  Math.max(1, Math.floor(windowDays)) * Math.max(1, dayWidth)
);

export const getGanttHorizontalScrollbarThumbSize = (
  trackSize: number,
  preferredSize = 300,
  minThumbSize = 32,
  minTravelSize = 64,
) => {
  const safeTrackSize = Math.max(0, Math.floor(trackSize));
  if (!safeTrackSize) return 0;
  return Math.min(
    safeTrackSize,
    Math.max(0, preferredSize),
    Math.max(Math.min(safeTrackSize, Math.max(0, minThumbSize)), safeTrackSize - Math.max(0, minTravelSize)),
  );
};

const GANTT_DAY_WIDTHS: Record<GanttZoomLevel, number> = {
  day: 40,
  week: 20,
  month: 8,
  quarter: 4,
  year: 2,
};

export const formatGanttProgress = (
  value: unknown,
  extra: GanttField['extra'] = {},
) => {
  if (value === null || value === undefined || value === '') return '';
  const formatted = formatNumberFieldDisplayValue(value, extra);
  return extra?.isPercent ? `${formatted}%` : formatted;
};

export const getGanttDayWidth = (zoomLevel: GanttZoomLevel) => GANTT_DAY_WIDTHS[zoomLevel] ?? GANTT_DAY_WIDTHS.week;

export const getGanttTimelineWindowDays = (
  viewportWidth: number,
  dayWidth: number,
  bufferDays: number,
) => Math.max(1, Math.ceil(Math.max(viewportWidth, 0) / Math.max(dayWidth, 1)) + Math.max(0, Math.floor(bufferDays)));

export const getGanttInitialScrollLeft = (
  windowStart: string,
  referenceDate: string | number | Date,
  dayWidth: number,
  viewportWidth: number,
) => Math.max(0, (
  dayjs(referenceDate).startOf('day').diff(dayjs(windowStart).startOf('day'), 'day') * Math.max(dayWidth, 1)
) - Math.max(viewportWidth, 0) / 2);

export const getGanttTimelineCenterDate = (
  windowStart: string,
  scrollLeft: number,
  dayWidth: number,
  viewportWidth: number,
) => dayjs(windowStart).startOf('day').add(
  Math.round((Math.max(scrollLeft, 0) + Math.max(viewportWidth, 0) / 2) / Math.max(dayWidth, 1)),
  'day',
).format('YYYY-MM-DD');

export const getGanttTimelineCenterScrollLeft = (scrollWidth: number, viewportWidth: number) => (
  Math.max(0, (Math.max(scrollWidth, 0) - Math.max(viewportWidth, 0)) / 2)
);

export const resolveGanttInitialTimelineWindow = (
  tasks: Array<Pick<GanttTask, 'start' | 'end'>>,
  windowDays: number,
  referenceDate: string | number | Date = new Date(),
) => resolveGanttTimelineWindow(tasks, windowDays, referenceDate);

export const resolveGanttTimelineWindow = (
  tasks: Array<Pick<GanttTask, 'start' | 'end'>>,
  windowDays: number,
  referenceDate: string | number | Date = new Date(),
) => {
  const days = Math.max(1, Math.floor(windowDays));
  const reference = dayjs(referenceDate).startOf('day');
  const validTasks = (tasks || []).filter(task => dayjs(task.start).isValid() && dayjs(task.end).isValid());
  if (!validTasks.length) {
    const start = reference.subtract(days, 'day');
    return { start: start.format('YYYY-MM-DD'), end: start.add(days * 2 - 1, 'day').format('YYYY-MM-DD') };
  }
  const earliest = validTasks.reduce((value, task) => (
    dayjs(task.start).isBefore(value) ? dayjs(task.start).startOf('day') : value
  ), dayjs(validTasks[0].start).startOf('day'));
  const latest = validTasks.reduce((value, task) => (
    dayjs(task.end).isAfter(value) ? dayjs(task.end).startOf('day') : value
  ), dayjs(validTasks[0].end).startOf('day'));
  const start = earliest.subtract(days, 'day').isBefore(reference.subtract(days, 'day'))
    ? earliest.subtract(days, 'day')
    : reference.subtract(days, 'day');
  const end = latest.add(days, 'day').isAfter(reference.add(days, 'day'))
    ? latest.add(days, 'day')
    : reference.add(days, 'day');
  return {
    start: start.format('YYYY-MM-DD'),
    end: end.format('YYYY-MM-DD'),
  };
};

export const buildGanttAxisUnits = (
  zoomLevel: GanttZoomLevel,
  start: string,
  end: string,
) => {
  const unit = zoomLevel === 'quarter' ? 'quarter' : zoomLevel;
  const labels: Array<{ start: string; end: string; label: string }> = [];
  let cursor = zoomLevel === 'week'
    ? dayjs(start).subtract((dayjs(start).day() + 6) % 7, 'day').startOf('day')
    : dayjs(start).startOf(unit);
  const last = dayjs(end).endOf('day');
  while (cursor.isBefore(last)) {
    const unitEnd = zoomLevel === 'week' ? cursor.add(6, 'day').endOf('day') : cursor.endOf(unit);
    const visibleEnd = unitEnd.isBefore(last) ? unitEnd : last;
    const visibleStart = cursor.isBefore(dayjs(start), 'day') ? dayjs(start).startOf('day') : cursor;
    const label = zoomLevel === 'day'
      ? i18next.t('GanttView.axisDay', { day: visibleStart.format('DD') })
      : zoomLevel === 'week'
        ? i18next.t('GanttView.axisWeek', { week: visibleStart.isoWeek() })
        : zoomLevel === 'month'
          ? i18next.t('GanttView.axisMonth', { month: visibleStart.format('M') })
          : zoomLevel === 'quarter'
            ? i18next.t('GanttView.axisQuarter', { quarter: Math.floor(cursor.month() / 3) + 1 })
            : i18next.t('GanttView.axisYear', { year: cursor.format('YYYY') });
    labels.push({ start: visibleStart.format('YYYY-MM-DD'), end: visibleEnd.format('YYYY-MM-DD'), label });
    cursor = zoomLevel === 'week'
      ? unitEnd.add(1, 'day').startOf('day')
      : unitEnd.add(1, 'day').startOf(unit);
  }
  return labels;
};

export type GanttTrack = {
  renderKey: string;
  tableRowIndex: number;
  recordId: string;
  group?: boolean;
  groupSummary?: GanttGroupSummary;
  groupFieldUID?: FieldUID;
  groupValue?: unknown;
  groupEmpty?: boolean;
  groupRow?: Record<string, unknown>;
  subformRowId?: string;
  task?: GanttTask;
};

export type GanttGroupSummary = Pick<GanttTask, 'title' | 'start' | 'end'>;

export const buildGanttGroupSummary = (
  group: Pick<GanttGroupRow, 'label' | 'sourceIndexes'>,
  tracks: GanttTrack[],
): GanttGroupSummary | undefined => {
  const tasks = group.sourceIndexes
    .map(sourceIndex => tracks[sourceIndex]?.task)
    .filter((task): task is GanttTask => Boolean(
      task
      && dayjs(task.start).isValid()
      && dayjs(task.end).isValid()
    ));
  if (!tasks.length) return undefined;
  return {
    title: group.label,
    start: tasks.reduce((start, task) => (
      dayjs(task.start).isBefore(start) ? task.start : start
    ), tasks[0].start),
    end: tasks.reduce((end, task) => (
      dayjs(task.end).isAfter(end) ? task.end : end
    ), tasks[0].end),
  };
};

export type GanttRow = {
  renderKey: string;
  parentIndex: number;
  rowIndex: number;
  recordId: string;
  subformRowId?: string;
  task?: GanttTask;
};

export type GanttRowGroup = {
  parentIndex: number;
  recordId: string;
  rows: GanttRow[];
};

export const buildGanttRowGroups = (
  records: Record<string, unknown>[],
  config: GanttViewConfig,
  source: GanttFieldSource = { mode: 'main' },
  fields: GanttField[] = [],
) => {
  const taskMap = new Map(buildGanttTasks(records, config, source, fields).tasks.map(task => [task.renderKey, task]));
  return records.map((parentRecord, parentIndex): GanttRowGroup => {
    const recordId = getGanttRecordId(parentRecord);
    const sourceRows = getGanttSourceRows(parentRecord, source);
    const rows = sourceRows.length ? sourceRows : [{}];

    return {
      parentIndex,
      recordId,
      rows: rows.map((row, rowPosition) => {
        const rowIndex = rowPosition;
        const subformRowId = source.mode === 'subform' ? getGanttRecordId(row) : undefined;
        const renderKey = `${recordId}:${subformRowId || ''}:${parentIndex}:${rowIndex}`;
        return {
          renderKey,
          parentIndex,
          rowIndex,
          recordId,
          subformRowId,
          task: taskMap.get(renderKey),
        };
      }),
    };
  });
};

export const buildGanttTracks = (
  records: Record<string, unknown>[],
  config: GanttViewConfig,
  source: GanttFieldSource = { mode: 'main' },
  fields: GanttField[] = [],
  isFlattenedRows = false,
  flattenedRowIndexes: number[] = [],
) => {
  const taskMap = new Map(buildGanttTasks(
    records,
    config,
    source,
    fields,
    isFlattenedRows,
    flattenedRowIndexes,
  ).tasks.map(task => [task.renderKey, task]));
  return records.flatMap((parentRecord, parentIndex) => {
    const sourceRows = isFlattenedRows ? [parentRecord] : getGanttSourceRows(parentRecord, source);
    const rows = sourceRows.length ? sourceRows : [{}];
    return rows.map((row, rowPosition) => {
      const rowIndex = isFlattenedRows
        ? flattenedRowIndexes[parentIndex] ?? rowPosition
        : rowPosition;
      const subformRowId = source.mode === 'subform' ? getGanttRecordId(row) : undefined;
      const renderKey = `${getGanttRecordId(parentRecord)}:${subformRowId || ''}:${parentIndex}:${rowIndex}`;
      return {
        renderKey,
        tableRowIndex: parentIndex,
        recordId: getGanttRecordId(parentRecord),
        subformRowId,
        task: taskMap.get(renderKey),
      };
    });
  });
};

export const buildGanttDateUpdate = ({
  start,
  end,
  offsetDays,
  resizeEnd,
  resizeStart = false,
}: {
  start: string;
  end: string;
  startFieldUID: string;
  endFieldUID: string;
  offsetDays: number;
  resizeEnd: boolean;
  resizeStart?: boolean;
}) => ({
  start: resizeEnd ? start : shiftDateByNaturalDays(start, offsetDays),
  end: resizeStart ? end : shiftDateByNaturalDays(end, offsetDays),
});

export const patchGanttSubformRow = (
  row: Record<string, unknown>,
  subformFieldUID: string,
  rowIndex: number,
  patch: Record<string, unknown>,
) => ({
  ...row,
  [subformFieldUID]: (row[subformFieldUID] as Record<string, unknown>[] || []).map((item, index) => (
    index === rowIndex ? { ...item, ...patch } : item
  )),
});

export const buildGanttDragPreview = buildGanttDateUpdate;

export const shiftGanttTimelineWindow = (
  window: { start: string; end: string },
  direction: 'left' | 'right',
  days: number,
) => {
  const offset = Math.max(1, Math.floor(days));
  if (direction === 'left') {
    return {
      start: dayjs(window.start).subtract(offset, 'day').format('YYYY-MM-DD'),
      end: dayjs(window.end).subtract(offset, 'day').format('YYYY-MM-DD'),
      scrollOffsetDays: offset,
    };
  }
  return {
    start: dayjs(window.start).add(offset, 'day').format('YYYY-MM-DD'),
    end: dayjs(window.end).add(offset, 'day').format('YYYY-MM-DD'),
    scrollOffsetDays: -offset,
  };
};

export const shouldExtendGanttTimeline = (
  direction: 'left' | 'right',
  lockedDirection: 'left' | 'right' | null,
  hasLeftEdge: boolean,
) => hasLeftEdge || lockedDirection !== direction;
