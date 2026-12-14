import type { Field, Row } from "../../../../../../../common/types/project";
import { cloneDeep as deepClone } from "lodash";
import { equals } from "@common/utils/object";
import { getFormulaFields, rowsDefaultValueCalculation } from "@common/utils/formula";
import type { VirtualTableEditCommitResult } from "@renderer/components/virtual-table";
import type { CommitNocodeTableCellEditOptions, CommitNocodeTableCellEditsOptions, NocodeTableColumnLike, NocodeTableEditingTableProps } from "./types";

type NocodeTableLike = {
  fields: any[];
};

const UUID_SYSTEM_FIELD = "_uuid";
const KEY_SYSTEM_FIELD = "_key";

const getNocodeUuidField = (fields: any[] = []) => {
  return fields.find((field) => field?.meta?.name === UUID_SYSTEM_FIELD);
};

const resolvePermissionRow = (
  options: {
    widget: any;
    row: Record<string, any>;
  },
) => {
  const rowKeyField = options.widget?.rowKey;
  const rowKey = rowKeyField ? options.row?.[rowKeyField] : undefined;
  if ((typeof rowKey !== "string" && typeof rowKey !== "number")) {
    return options.row;
  }
  return options.widget?.getRow?.(rowKey, options.row) || options.row;
};

type NocodeTableEditingDeps = {
  cloneRow?: <T>(value: T) => T;
  getFormulaFields?: (...args: any[]) => any[];
  rowsDefaultValueCalculation?: (...args: any[]) => void;
};

const resolveNocodeTableEditingDeps = (
  deps?: NocodeTableEditingDeps,
) => {
  if (deps?.getFormulaFields && deps?.rowsDefaultValueCalculation) {
    return {
      cloneRow: deps.cloneRow || deepClone,
      getFormulaFields: deps.getFormulaFields,
      rowsDefaultValueCalculation: deps.rowsDefaultValueCalculation,
    };
  }

  return {
    cloneRow: deps?.cloneRow || deepClone,
    getFormulaFields,
    rowsDefaultValueCalculation,
  };
};

const getFilterRules = (
  widget: { filterRule?: any },
  tableProps?: NocodeTableEditingTableProps,
) => {
  return [
    widget.filterRule,
    ...(tableProps?.preViewFilterRules || []),
    tableProps?.preFilterRule,
  ].filter(Boolean);
};

export const isNocodeTableColumnUsedInFilters = (
  options: {
    column: NocodeTableColumnLike;
    widget: { filterRule?: any };
    tableProps?: NocodeTableEditingTableProps;
  },
) => {
  const currentColumnFilterKey = options.column.params.isSubColumn
    ? `${options.column.params.parentUID}.${options.column.field}`
    : String(options.column.field || "");

  if (!currentColumnFilterKey) {
    return false;
  }

  return getFilterRules(options.widget, options.tableProps).some((rule) => {
    return rule?.conditions?.some((condition) => condition?.uid === currentColumnFilterKey);
  });
};

export const buildNocodeTableRowDiff = (
  options: {
    oldRow: Record<string, any>;
    newRow: Record<string, any>;
    table: NocodeTableLike;
    getTable: (uid: string) => NocodeTableLike | null | undefined;
    startRow?: Record<string, any>;
  },
): Record<string, any> => {
  const uuidField = getNocodeUuidField(options.table.fields);
  const uuid = uuidField?.uid;
  const result = {
    ...(options.startRow || {}),
    ...(uuid ? { [uuid]: options.newRow?.[uuid] } : {}),
  };

  for (const key of Object.keys(options.newRow || {})) {
    if (uuid && key === uuid) {
      continue;
    }
    if (equals(options.newRow[key], options.oldRow?.[key])) {
      continue;
    }

    const field = options.table.fields.find((item) => item.uid === key);
    if (field?.meta?.subType === "subform") {
      const subTableUID = field.meta?.extra?.subTableUID?.[1];
      const subTable = subTableUID ? options.getTable(subTableUID) : null;
      if (!subTable?.fields?.length) {
        continue;
      }
      const subUuidField = subTable ? getNocodeUuidField(subTable.fields) : null;
      const subUuid = subUuidField?.uid;
      const keyField = subTable?.fields?.find((item) => item.meta?.name === KEY_SYSTEM_FIELD)?.uid;
      const subTableRows = options.newRow[key] || [];
      const oldSubTableRows = options.oldRow?.[key] || [];
      result[key] = [];

      for (const subRow of subTableRows) {
        const oldSubRow = oldSubTableRows.find((item) => item?.[subUuid] === subRow?.[subUuid]);
        const subDiff = buildNocodeTableRowDiff({
          oldRow: oldSubRow || {},
          newRow: subRow,
          table: subTable,
          getTable: options.getTable,
          startRow: keyField ? { [keyField]: options.newRow?.[uuid] } : {},
        });
        if (Object.keys(subDiff).length > 0) {
          result[key].push(subDiff);
        }
      }
      continue;
    }

    result[key] = options.newRow[key];
  }

  return result;
};

const applyNextValueToWorkingRow = (
  options: {
    workingRow: Record<string, any>;
    sourceRow: Record<string, any>;
    column: NocodeTableColumnLike;
    widget: any;
    nextValue: any;
  },
): Field | undefined => {
  if (!options.workingRow || typeof options.workingRow !== "object") {
    return undefined;
  }

  if (options.column.params.isSubColumn) {
    const subTable = options.widget.getTable(options.column.params.tableUID);
    if (!subTable?.fields?.length) {
      return undefined;
    }
    const subUuid = getNocodeUuidField(subTable.fields)?.uid;
    const subTableRows = Array.isArray(options.workingRow[options.column.params.parentUID])
      ? options.workingRow[options.column.params.parentUID]
      : [];
    const sourceSubRowId = options.sourceRow?.__ganttSubformRowId ?? options.sourceRow?.[subUuid];
    const targetSubRow = subTableRows.find((item) => String(item?.[subUuid]) === String(sourceSubRowId));
    if (targetSubRow) {
      targetSubRow[options.column.field] = options.nextValue;
    }
    return subTable.fields.find((item) => item.uid === options.column.field);
  }

  options.workingRow[options.column.field] = options.nextValue;
  return options.widget.table.fields.find((item) => item.uid === options.column.field);
};

const applyCellValueToRowSnapshot = (
  options: {
    rowSnapshot: Record<string, any>;
    sourceRow: Record<string, any>;
    column: NocodeTableColumnLike;
    widget: any;
    value: any;
  },
) => {
  if (!options.rowSnapshot || typeof options.rowSnapshot !== "object") {
    return;
  }

  if (options.column.params.isSubColumn) {
    const subTable = options.widget.getTable(options.column.params.tableUID);
    if (!subTable?.fields?.length) {
      return;
    }
    const subUuid = getNocodeUuidField(subTable.fields)?.uid;
    const subTableRows = Array.isArray(options.rowSnapshot[options.column.params.parentUID])
      ? options.rowSnapshot[options.column.params.parentUID]
      : [];
    const sourceSubRowId = options.sourceRow?.__ganttSubformRowId ?? options.sourceRow?.[subUuid];
    const targetSubRow = subTableRows.find((item) => String(item?.[subUuid]) === String(sourceSubRowId));
    if (targetSubRow) {
      targetSubRow[options.column.field] = options.value;
    }
    return;
  }

  options.rowSnapshot[options.column.field] = options.value;
};

export const commitNocodeTableCellEdits = async (
  options: CommitNocodeTableCellEditsOptions,
  deps?: NocodeTableEditingDeps,
): Promise<VirtualTableEditCommitResult<Record<string, any>>> => {
  if (!options.edits.length) {
    return { status: "rejected", message: "missing_edits" };
  }
  const resolvedDeps = resolveNocodeTableEditingDeps(deps);
  const permissionRow = resolvePermissionRow({
    widget: options.widget,
    row: options.row,
  });
  if (options.widget.canEditRow?.(permissionRow) === false) {
    return {
      status: "refreshed",
    };
  }
  const rowUUID = options.row?.[options.widget.rowKey];
  const subTableParentUIDs = Array.from(new Set(
    options.edits
      .filter(edit => edit.column.params.isSubColumn)
      .map(edit => edit.column.params.parentUID)
      .filter((parentUID): parentUID is string => Boolean(parentUID)),
  ));
  if (subTableParentUIDs.length > 1) {
    return { status: "rejected", message: "multiple_sub_tables" };
  }
  const workingRow = subTableParentUIDs.length
    ? await options.widget.getFullRow(rowUUID, subTableParentUIDs[0], false, options.row)
    : options.widget.getRow(rowUUID, options.row);

  if (!workingRow || typeof workingRow !== "object") {
    return {
      status: "rejected",
      message: "missing_working_row",
    };
  }

  const previousRow = resolvedDeps.cloneRow(workingRow);
  const changedFields: Field[] = [];
  for (const edit of options.edits) {
    applyCellValueToRowSnapshot({
      rowSnapshot: previousRow,
      sourceRow: options.row,
      column: edit.column,
      widget: options.widget,
      value: edit.previousValue,
    });
    const changedField = applyNextValueToWorkingRow({
      workingRow,
      sourceRow: options.row,
      column: edit.column,
      widget: options.widget,
      nextValue: edit.nextValue,
    });
    if (!changedField) {
      return {
        status: "rejected",
        message: "missing_edit_field",
      };
    }
    changedFields.push(changedField);
  }

  const formulaFields = resolvedDeps.getFormulaFields(changedFields, options.widget.table.fields, options.widget.tables);
  const hydratedEmptySubTableFieldUIDs = new Set<string>();
  if (!options.edits.some(edit => edit.column.params.isSubColumn)) {
    const dependentSubTableFieldUIDs = new Set(formulaFields
      .map((field) => String(field?.uid || ""))
      .filter((fieldUID) => fieldUID.includes("."))
      .map((fieldUID) => fieldUID.split(".")[0]));
    for (const subTableFieldUID of dependentSubTableFieldUIDs) {
      if (options.widget.isSubTableFullyLoaded?.(subTableFieldUID) !== false) {
        continue;
      }
      const fullRow = await options.widget.getFullRow?.(rowUUID, subTableFieldUID);
      if (!fullRow || !Array.isArray(fullRow[subTableFieldUID])) {
        continue;
      }
      workingRow[subTableFieldUID] = fullRow[subTableFieldUID];
      previousRow[subTableFieldUID] = resolvedDeps.cloneRow(fullRow[subTableFieldUID]);
      if (!workingRow[subTableFieldUID].length) {
        hydratedEmptySubTableFieldUIDs.add(subTableFieldUID);
      }
    }
  }
  resolvedDeps.rowsDefaultValueCalculation(
    [workingRow],
    { formulaFields, defaultFields: [] },
    options.widget.table,
    options.widget.formData,
  );
  for (const fieldUID of hydratedEmptySubTableFieldUIDs) {
    workingRow[fieldUID] = [];
  }

  const diffRow = buildNocodeTableRowDiff({
    oldRow: previousRow,
    newRow: workingRow,
    table: options.widget.table,
    getTable: (uid) => options.widget.getTable(uid),
  });

  await options.widget.updateRows([diffRow]);

  if (
    options.edits.some(edit => edit.column.params.isSubColumn || isNocodeTableColumnUsedInFilters({
      column: edit.column,
      widget: options.widget,
      tableProps: options.tableProps,
    }))
  ) {
    options.widget.refreshData();
    return {
      status: "refreshed",
    };
  }

  options.widget.patchLocalRow(diffRow);
  return {
    status: "patched",
    row: diffRow,
  };
};

export const commitNocodeTableCellEdit = async (
  options: CommitNocodeTableCellEditOptions,
  deps?: NocodeTableEditingDeps,
): Promise<VirtualTableEditCommitResult<Record<string, any>>> => commitNocodeTableCellEdits({
  widget: options.widget,
  row: options.row,
  tableProps: options.tableProps,
  edits: [{
    column: options.column,
    previousValue: options.previousValue,
    nextValue: options.nextValue,
  }],
}, deps);

export const commitNocodeTablePreparedRow = async (
  options: {
    widget: any;
    column: NocodeTableColumnLike;
    nextRow: Record<string, any>;
    tableProps?: NocodeTableEditingTableProps;
  },
): Promise<VirtualTableEditCommitResult<Record<string, any>>> => {
  await options.widget.updateRows([options.nextRow]);

  if (
    options.column.params.isSubColumn
    || isNocodeTableColumnUsedInFilters({
      column: options.column,
      widget: options.widget,
      tableProps: options.tableProps,
    })
  ) {
    options.widget.refreshData();
    return {
      status: "refreshed",
    };
  }

  options.widget.patchLocalRow(options.nextRow);
  return {
    status: "patched",
    row: options.nextRow,
  };
};
