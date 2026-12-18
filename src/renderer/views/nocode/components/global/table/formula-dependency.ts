import { findIdByFormula, getFormulaStr } from "@common/utils/formula";
import type { Field, FieldUID, Table, TableUID } from "@common/types/project";
import { isAutoComputeFormula } from "@common/utils/autoComputeConfig";

type FormulaTable = Pick<Table, "uid" | "fields">;

export interface FormulaDependency {
  fieldUID: FieldUID;
  tableUID: TableUID;
}

const isFormulaField = (field?: Field) => {
  const extra = field?.meta?.extra;
  return Boolean(
    extra
    && (isAutoComputeFormula(extra) || (extra.defaultValueType === "formula" && extra.formula)),
  );
};

const findFieldByFormulaId = (table: FormulaTable | undefined, id?: string) => {
  if (!table || !id) return undefined;
  return id.startsWith("f_")
    ? table.fields?.find(field => field.uid === id)
    : table.fields?.find(field => String(field.meta?.uid || "") === id);
};


export const collectFormulaDependencies = (
  table: FormulaTable,
  displayedFields: Field[] = [],
  getTable?: (tableUID: TableUID) => FormulaTable | undefined,
): FormulaDependency[] => {
  const dependencies = new Map<string, FormulaDependency>();
  const visited = new Set<string>();
  const resolveTable = (tableUID: string) => (
    tableUID === table.uid ? table : getTable?.(tableUID as TableUID)
  );
  const add = (field: Field | undefined, owner: FormulaTable | undefined) => {
    if (!field || !owner) return;
    dependencies.set(`${owner.uid}.${field.uid}`, {
      fieldUID: field.uid,
      tableUID: owner.uid as TableUID,
    });
  };
  const visit = (field: Field | undefined, owner: FormulaTable) => {
    if (!field) return;
    const visitKey = `${owner.uid}.${field.uid}`;
    if (visited.has(visitKey)) return;
    visited.add(visitKey);
    if (!isFormulaField(field)) return;
    const formulaStr = getFormulaStr(field.meta?.extra?.formula);
    for (const id of findIdByFormula(formulaStr)) {
      const [sourceTableUID, sourceFieldId, sourceSubFieldId] = id.split(".");
      const sourceTable = resolveTable(sourceTableUID);
      const parentField = findFieldByFormulaId(sourceTable, sourceFieldId);
      if (!parentField) continue;
      if (!sourceSubFieldId) {
        add(parentField, sourceTable);
        if (sourceTable) visit(parentField, sourceTable);
        continue;
      }
      const subTableUID = parentField.meta?.extra?.subTableUID?.at(-1);
      if (!subTableUID) continue;
      if (sourceTableUID === table.uid) {
        add(parentField, sourceTable);
      }
      const subTable = resolveTable(subTableUID);
      const subField = findFieldByFormulaId(subTable, sourceSubFieldId);
      add(subField, subTable);
      if (subField && subTable) visit(subField, subTable);
    }
  };

  for (const field of displayedFields) {
    if (field?.meta?.extra?.widgetType === "widget.form.autoCompute") {
      visit(field, table);
    }
  }
  return Array.from(dependencies.values());
};
