import md5 from "md5";
import { mappingSystemFieldAlias } from "@common/utils/connection";
import { SystemField } from "@common/types/system-field";
import {
  LogicalOperator,
  NocodeStructureType,
  ViewActionTriggerMode,
  type FormDataColumn,
  type FormDataTable,
  type FormDataTableExtra,
  type FormSortField,
  type FormTableViewMeta,
  type NocodeBody,
  type NocodeFormData,
  type NocodeHomePageSetting,
  type NocodeStructure,
  type TOC,
  type ViewAction,
  type ViewSetting,
} from "@common/types/nocode";
import type {
  BoardSoul,
  ConnectionUID,
  Field,
  FieldExtra,
  FormOption,
  NocodeProcess,
  OptionTableUID,
  ProjectBody,
  Table,
  TableUID,
  WidgetSoul,
} from "@common/types/project";
import { SortType } from "@common/types/project";
import {
  AGENT_APP_PLAN_LIMITS,
  getAgentAppPlanFieldDataType,
  isAgentAppPlanDataWidgetType,
} from "./agent-app-plan.constants";
import {
  buildAgentDashboardPage,
  type AgentDashboardFormContext,
} from "./dashboard/agent-dashboard.builder";
import { degradeAgentDashboardBlocks } from "./dashboard/agent-dashboard.pageBlocks";
import {
  isAgentDashboardThemeEmpty,
  resolveAgentDashboardTheme,
} from "./dashboard/agent-dashboard.theme";
import type {
  AgentDashboardFieldRef,
  AgentDashboardRefResolver,
} from "./dashboard/agent-dashboard.widgetFactory";
import { compileAgentAppPlanFormula } from "./agent-app-plan.formula";
import {
  buildAgentAppPlanProcesses,
  type AgentAppFlowProcessSummary,
} from "./flowMapper";
import {
  buildAgentAppPlanConditionRule,
  buildAgentAppPlanFieldExtra,
  buildAgentAppPlanSerialNumberRules,
  buildAgentAppPlanWidget,
  buildAgentAppPlanWidgetOptions,
  type CompiledAgentAppPlanQuickCompute,
} from "./agent-app-plan.widgetFactory";
import {
  buildAgentAppPlanViewActionSettings,
  type AgentAppPlanFlowTriggerBinding,
} from "./agent-app-plan.viewActions";
import type {
  AgentAppPlanDegradation,
  AgentAppPlanField,
  AgentAppPlanFilterRule,
  AgentAppPlanPageTypography,
  AgentAppPlanQuickCompute,
  AgentAppPlanQuickComputeAggregate,
  AgentAppPlanRequirement,
  NormalizedAgentAppPlan,
  NormalizedAgentAppPlanField,
  NormalizedAgentAppPlanForm,
  NormalizedAgentAppPlanPage,
  NormalizedAgentAppPlanView,
} from "./agent-app-plan.types";

export const createAgentAppPlanContentIdGenerator = (seed: string) => {
  let counter = 0;
  return () => md5(`${seed}:content:${counter++}`).slice(0, 12);
};

const SYSTEM_COLUMN_ORDER: SystemField[] = [
  SystemField.DATA_TITLE,
  SystemField.UUID,
  SystemField.CREATE_OWNER,
  SystemField.DATA_OWNER,
  SystemField.UPDATE_OWNER,
  SystemField.CREATE_TIME,
  SystemField.UPDATE_TIME,
  SystemField.STATUS,
  SystemField.CURRENT_NODE,
  SystemField.CURRENT_OWNER,
  SystemField.SORT,
  SystemField.DATA_STAGE,
];

const getSystemColumnType = (name: SystemField) => {
  if (name === SystemField.CURRENT_NODE || name === SystemField.CURRENT_OWNER) {
    return "array";
  }
  if (name === SystemField.SORT) {
    return "number";
  }
  return "string";
};

type BuiltSystemColumns = {
  columns: FormDataColumn[];
  fields: Field[];
};

const buildSystemColumns = (
  nextId: () => string,
  includeDataOwner: boolean,
): BuiltSystemColumns => {
  const columns: FormDataColumn[] = [];
  const fields: Field[] = [];
  for (const name of SYSTEM_COLUMN_ORDER) {
    if (name === SystemField.DATA_OWNER && !includeDataOwner) continue;
    const uid = nextId();
    
    if (name !== SystemField.DATA_TITLE) {
      columns.push({
        name,
        type: getSystemColumnType(name) as FormDataColumn["type"],
        uid,
        isSystem: true,
        alias: mappingSystemFieldAlias(name),
      });
    }
    fields.push({
      uid: `f_${uid}`,
      alias: mappingSystemFieldAlias(name),
      type: getSystemColumnType(name) as Field["type"],
      meta: {
        name,
        
        uid: name === SystemField.DATA_TITLE ? SystemField.DATA_TITLE : uid,
        isSystem: true,
      },
    });
  }
  return { columns, fields };
};

export type AgentAppPlanBuiltField = {
  key: string;
  name: string;
  widgetId: string;
  fieldId: string;
  subTableUID?: string;
  widget: WidgetSoul;
  column: FormDataColumn;
  tableField: Field;
  
  dataField: boolean;
  children: AgentAppPlanBuiltField[];
};

const buildFieldWidgetIdIndex = (
  fields: NormalizedAgentAppPlanField[],
  parentWidgetIds: string[] = [],
  result: Map<string, string> = new Map(),
): Map<string, string> => {
  for (const field of fields) {
    result.set(field.key, [...parentWidgetIds, field.widgetId].join("."));
    if (field.children?.length) {
      buildFieldWidgetIdIndex(field.children, [...parentWidgetIds, field.widgetId], result);
    }
  }
  return result;
};

const buildAgentAppPlanRelationFilter = (
  filter: AgentAppPlanFilterRule | undefined,
  targetForm: NormalizedAgentAppPlanForm,
): Record<string, unknown> | undefined => {
  if (!filter?.conditions?.length) return undefined;
  const fieldByKey = new Map(targetForm.fields.map(item => [item.key, item]));
  const conditions = filter.conditions.flatMap(condition => {
    const target = fieldByKey.get(condition.fieldKey);
    return target
      ? [{ uid: target.fieldId, func: condition.func, value: condition.value ?? null, fieldType: "INPUT" }]
      : [];
  });
  return conditions.length
    ? {
      logic: filter.logic === "OR" ? LogicalOperator.OR : LogicalOperator.AND,
      conditions,
    }
    : undefined;
};

const AGENT_APP_PLAN_QUICK_COMPUTE_AGGREGATE_TYPES: Record<
  AgentAppPlanQuickComputeAggregate,
  CompiledAgentAppPlanQuickCompute["aggregateType"]
> = {
  sum: "summation",
  avg: "average",
  max: "maximum",
  min: "minimum",
  count: "count",
};

const buildFieldIdIndex = (
  fields: NormalizedAgentAppPlanField[],
  result: Map<string, string> = new Map(),
): Map<string, string> => {
  for (const field of fields) {
    result.set(field.key, field.fieldId);
    if (field.children?.length) {
      buildFieldIdIndex(field.children, result);
    }
  }
  return result;
};

const compileAgentAppPlanQuickCompute = (input: {
  quickCompute: AgentAppPlanQuickCompute;
  form: NormalizedAgentAppPlanForm;
  formsByKey: Map<string, NormalizedAgentAppPlanForm>;
  connectionUID: string;
}): CompiledAgentAppPlanQuickCompute => {
  const { quickCompute, form, formsByKey, connectionUID } = input;
  const targetForm = formsByKey.get(quickCompute.formKey);
  const targetField = targetForm?.fields.find(item => item.key === quickCompute.fieldKey);
  if (!targetForm || !targetField) {
    throw new Error(
      `字段 ${form.key}.${quickCompute.formKey}.${quickCompute.fieldKey} 的快捷计算目标字段不存在。`,
    );
  }
  const currentFieldIdByKey = buildFieldIdIndex(form.fields);
  const dataFilter = quickCompute.filter
    ? {
      logic: quickCompute.filter.logic === "OR" ? "OR" as const : "AND" as const,
      conditions: quickCompute.filter.conditions.map(condition => {
        const target = targetForm.fields.find(item => item.key === condition.fieldKey);
        if (!target) {
          throw new Error(
            `字段 ${form.key}.${quickCompute.formKey}.${condition.fieldKey} 的快捷计算筛选字段不存在。`,
          );
        }
        if (condition.valueFieldKey !== undefined) {
          const current = currentFieldIdByKey.get(condition.valueFieldKey);
          if (!current) {
            throw new Error(
              `字段 ${form.key}.${condition.valueFieldKey} 的快捷计算对比字段不存在。`,
            );
          }
          return {
            uid: target.fieldId,
            func: condition.func,
            type: "FORM" as const,
            fieldType: "FORM" as const,
            comparisonUid: current,
            value: current,
          };
        }
        return {
          uid: target.fieldId,
          func: condition.func,
          type: "CUSTOM" as const,
          fieldType: "CUSTOM" as const,
          value: condition.value ?? null,
          fixedValue: condition.value ?? null,
        };
      }),
    }
    : undefined;
  return {
    fieldToken: [connectionUID, targetForm.tableUID, targetField.fieldId].join("."),
    aggregateType: AGENT_APP_PLAN_QUICK_COMPUTE_AGGREGATE_TYPES[quickCompute.aggregate || "sum"],
    ...(dataFilter ? { dataFilter } : {}),
  };
};

export type AgentAppPlanCrossAppTarget = {
  appId: string;
  tableUID: string;
  connectionUID: string;
};

export type AgentAppPlanCrossAppTargetMap = Map<string, AgentAppPlanCrossAppTarget>;

export const getAgentAppPlanCrossAppTargetKey = (appId: string, tableUID: string) => (
  `${appId}:${tableUID}`
);

const buildField = (
  input: {
    field: NormalizedAgentAppPlanField;
    form: NormalizedAgentAppPlanForm;
    connectionUID: string;
    formsByKey: Map<string, NormalizedAgentAppPlanForm>;
    crossAppTargets?: AgentAppPlanCrossAppTargetMap;
    nextId: () => string;
    compiledFormula?: string;
    fieldUidByKey?: Map<string, string>;
  },
): AgentAppPlanBuiltField => {
  const { field, form, connectionUID, formsByKey } = input;
  const fieldUidByKey = input.fieldUidByKey || buildFieldWidgetIdIndex(form.fields);
  const dataType = getAgentAppPlanFieldDataType(field.widgetType) || { type: "string" };
  const formulaBindings = form.formulaBindings.map(binding => ({
    fieldKey: binding.fieldKey,
    fieldName: binding.fieldName,
    widgetId: binding.widgetId,
    widgetType: binding.widgetType,
    token: binding.token,
    ...(binding.fieldPath ? { fieldPath: binding.fieldPath } : {}),
    formulaPaths: binding.formulaPaths,
  }));

  let compiledFormula = input.compiledFormula || field.compiledFormula;
  if (field.formula) {
    const compiled = compileAgentAppPlanFormula({
      formKey: form.key,
      fieldKey: field.key,
      fieldName: field.name,
      expression: field.formula.expression,
      path: field.formula.path,
      bindings: formulaBindings,
    });
    if (!compiled.formula || compiled.issues.length) {
      const issue = compiled.issues[0];
      throw new Error(issue?.message || `字段 ${form.key}.${field.key} 的公式无法编译。`);
    }
    compiledFormula = compiled.formula;
  }

  const compiledQuickCompute = !field.formula && field.quickCompute
    ? compileAgentAppPlanQuickCompute({
      quickCompute: field.quickCompute,
      form,
      formsByKey,
      connectionUID,
    })
    : undefined;

  const compiledRequiredRule = field.requiredRule
    ? buildAgentAppPlanConditionRule({
      rule: field.requiredRule,
      resolveWidgetId: fieldKey => fieldUidByKey.get(fieldKey),
    })
    : undefined;

  const children = (field.children || []).map(child => buildField({
    ...input,
    field: child,
    compiledFormula: undefined,
    fieldUidByKey,
  }));

  const serialNumberRules = field.serialNumber
    ? buildAgentAppPlanSerialNumberRules(field.serialNumber, key => fieldUidByKey.get(key))
    : undefined;
  const extra = buildAgentAppPlanFieldExtra({
    field: plainField(field),
    compiledFormula,
    compiledQuickCompute,
    compiledRequiredRule,
    serialNumberRules,
  });
  const dataField = isAgentAppPlanDataWidgetType(field.widgetType);
  const sourceOptions: Record<string, unknown> = {};
  const source = field.source;
  if (source && source.type === "other-data-source") {
    const target = input.crossAppTargets?.get(
      getAgentAppPlanCrossAppTargetKey(source.appId, source.tableUID),
    );
    if (!target) {
      throw new Error(
        `跨应用数据源未解析：${source.appId}/${source.tableUID}；请确认目标应用可读且表单存在。`,
      );
    }
    const dataMode = source.multiple ? "multiple" : "single";
    extra.relatedTableUID = [target.connectionUID, target.tableUID];
    extra.relatedDataMode = dataMode;
    sourceOptions.connectionTable = [target.connectionUID, target.tableUID].join(",");
    sourceOptions.dataMode = dataMode;
  } else if (source && source.type === "related-form") {
    const targetForm = formsByKey.get(source.formKey);
    if (targetForm) {
      const dataMode = source.multiple ? "multiple" : "single";
      extra.relatedTableUID = [connectionUID, targetForm.tableUID];
      extra.relatedDataMode = dataMode;
      sourceOptions.connectionTable = [connectionUID, targetForm.tableUID].join(",");
      sourceOptions.dataMode = dataMode;
      const filter = buildAgentAppPlanRelationFilter(source.filter, targetForm);
      if (filter) sourceOptions["form-data-filter"] = filter;
    }
  } else if (source && source.type === "select-data") {
    const targetForm = formsByKey.get(source.formKey);
    if (targetForm) {
      sourceOptions.connectionTable = [connectionUID, targetForm.tableUID].join(",");
      const targetDataFields = targetForm.fields
        .filter(item => isAgentAppPlanDataWidgetType(item.widgetType));
      
      sourceOptions.showFields = targetDataFields.map(item => item.fieldId);
      const filter = buildAgentAppPlanRelationFilter(source.filter, targetForm);
      if (filter) sourceOptions["form-data-filter"] = filter;
      const sourceFieldIdByKey = new Map(
        targetDataFields.map(item => [item.key, item.fieldId]),
      );
      sourceOptions.fillRules = source.fillMappings.flatMap(mapping => {
        const targetWidgetId = fieldUidByKey.get(mapping.targetFieldKey);
        const sourceFieldId = sourceFieldIdByKey.get(mapping.sourceFieldKey);
        return targetWidgetId && sourceFieldId
          ? [{ targetUID: targetWidgetId, sourceUID: sourceFieldId }]
          : [];
      });
    }
  } else if (source && "fieldKey" in source) {
    const targetForm = formsByKey.get(source.formKey);
    const targetField = targetForm?.fields.find(item => item.key === source.fieldKey);
    if (targetForm && targetField) {
      extra["other-table-field"] = [
        connectionUID,
        targetForm.tableUID,
        targetField.fieldId,
      ].join(".");
    }
  }
  if (field.children?.length && field.subTableUID) {
    extra.subTableUID = [connectionUID, field.subTableUID];
    extra.subColumns = children.filter(child => child.dataField).map(child => child.column);
  }

  const widgetOptions = {
    ...buildAgentAppPlanWidgetOptions({
      field: plainField(field),
      compiledFormula,
      compiledQuickCompute,
      compiledRequiredRule,
      sourceToken: typeof extra["other-table-field"] === "string"
        ? String(extra["other-table-field"])
        : undefined,
    }),
    ...sourceOptions,
  };
  
  const fieldSubType = source && (source.type === "related-form" || source.type === "other-data-source")
    ? "related"
    : dataType.subType;

  const widget = buildAgentAppPlanWidget({
    uid: field.widgetId,
    type: field.widgetType,
    name: field.name,
    options: widgetOptions,
    children: children.map(child => child.widget),
  });

  return {
    key: field.key,
    name: field.name,
    widgetId: field.widgetId,
    fieldId: field.fieldId,
    ...(field.subTableUID ? { subTableUID: field.subTableUID } : {}),
    widget,
    dataField,
    column: {
      name: field.name,
      alias: field.name,
      uid: field.widgetId,
      type: dataType.type as FormDataColumn["type"],
      ...(fieldSubType ? { subType: fieldSubType } : {}),
      extra: extra as FieldExtra,
    },
    tableField: {
      uid: field.fieldId as Field["uid"],
      alias: field.name,
      type: dataType.type as Field["type"],
      meta: {
        name: field.name,
        uid: field.widgetId,
        ...(fieldSubType ? { subType: fieldSubType } : {}),
        extra: extra as FieldExtra,
      },
    },
    children,
  };
};

export const buildAgentAppPlanFieldContent = (
  input: Parameters<typeof buildField>[0],
): AgentAppPlanBuiltField => buildField(input);

const plainField = (field: NormalizedAgentAppPlanField): AgentAppPlanField => ({
  key: field.key,
  name: field.name,
  widgetType: field.widgetType,
  ...(field.required !== undefined ? { required: field.required } : {}),
  ...(field.requiredRule ? { requiredRule: field.requiredRule } : {}),
  ...(field.unique ? { unique: field.unique } : {}),
  ...(field.readonly !== undefined ? { readonly: field.readonly } : {}),
  ...(field.hidden !== undefined ? { hidden: field.hidden } : {}),
  ...(field.description ? { description: field.description } : {}),
  ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
  ...(field.defaultValueType ? { defaultValueType: field.defaultValueType } : {}),
  ...(field.enumOptions?.length ? { enumOptions: field.enumOptions } : {}),
  ...(field.validation ? { validation: field.validation } : {}),
  ...(field.formula ? { formula: field.formula } : {}),
  ...(field.quickCompute ? { quickCompute: field.quickCompute } : {}),
  ...(field.source ? { source: field.source } : {}),
});

const applyTopLevelGrid = (widgets: WidgetSoul[]) => {
  widgets.forEach((widget, index) => {
    if (index === 0) return;
    widget.options = {
      ...(widget.options || {}),
      "grid-top": (widgets.length - index) * 10,
    };
  });
};

type BuiltSubTable = {
  table: Table;
  optionTable: FormDataTable;
  uuidFieldUID: Field["uid"] | "";
};

export type AgentAppPlanBuiltForm = {
  form: NormalizedAgentAppPlanForm;
  table: Table;
  optionTable: FormDataTable;
  subTables: BuiltSubTable[];
  formOption: FormOption;
  tableMetaUID: string;
};

const buildSubTable = (
  input: {
    form: NormalizedAgentAppPlanForm;
    parentField: AgentAppPlanBuiltField;
    connectionUID: string;
    parentUUIDColumnUID: string;
    nextId: () => string;
  },
): BuiltSubTable => {
  const { form, parentField, connectionUID, parentUUIDColumnUID, nextId } = input;
  const tableMetaUID = nextId();
  const tableUID = parentField.subTableUID || "";
  if (!tableUID) {
    throw new Error(`子表单 ${form.key}.${parentField.key} 缺少子表 ID。`);
  }
  const tableName = `${form.name}--子表(${parentField.name}-${parentField.widgetId})`;
  const system = buildSystemColumns(nextId, false);
  const subTableUID = tableUID as TableUID;
  const extra: FormDataTableExtra = {
    primaryTable: [connectionUID, form.tableUID] as [ConnectionUID, TableUID],
  };

  const keyField: Field = {
    uid: `f_${nextId()}`,
    alias: "关联数据ID",
    type: "string",
    meta: {
      name: SystemField.KEY,
      
      uid: parentUUIDColumnUID,
    },
  };
  const dataChildren = parentField.children.filter(child => child.dataField);
  const childFields = dataChildren.map(child => child.tableField);

  return {
    table: {
      uid: subTableUID,
      alias: tableName,
      meta: {
        name: tableName,
        uid: tableMetaUID,
        extra,
      },
      fields: [...system.fields, keyField, ...childFields],
      publish: { sharing: true },
    },
    optionTable: {
      uid: tableMetaUID,
      tableName,
      columns: [
        ...system.columns,
        { name: SystemField.KEY, uid: parentUUIDColumnUID, type: "string" },
        ...dataChildren.map(child => child.column),
      ],
      extra,
    },
    uuidFieldUID: system.fields.find(field => field.meta?.name === SystemField.UUID)?.uid || "",
  };
};

export const buildAgentAppPlanFormContent = (input: {
  form: NormalizedAgentAppPlanForm;
  connectionUID: string;
  formsByKey: Map<string, NormalizedAgentAppPlanForm>;
  crossAppTargets?: AgentAppPlanCrossAppTargetMap;
  nextId: () => string;
  process?: NocodeProcess;
}): AgentAppPlanBuiltForm => {
  const { form, connectionUID, formsByKey, crossAppTargets, nextId, process } = input;
  const tableMetaUID = nextId();
  const system = buildSystemColumns(nextId, true);
  const builtFields = form.fields.map(field => buildField({
    field,
    form,
    connectionUID,
    formsByKey,
    crossAppTargets,
    nextId,
  }));
  const dataFields = builtFields.filter(field => field.dataField);
  const widgets = builtFields.map(field => field.widget);
  applyTopLevelGrid(widgets);

  const subTables: BuiltSubTable[] = [];
  const parentUUIDColumnUID = system.columns.find(column => column.name === SystemField.UUID)?.uid;
  if (!parentUUIDColumnUID) {
    throw new Error("主表缺少 _uuid 系统列。");
  }
  for (const field of builtFields) {
    if (!field.children.length) continue;
    subTables.push(buildSubTable({ form, parentField: field, connectionUID, nextId, parentUUIDColumnUID }));
  }

  
  const explicitTitleField = form.titleFieldKey
    ? dataFields.find(field => field.key === form.titleFieldKey)
    : undefined;
  const titleField = explicitTitleField
    || dataFields.find(field => field.widget.type === "widget.form.textInput")
    || dataFields.find(field => [
      "widget.form.radioGroup",
      "widget.form.treeSelect",
      "widget.form.memberSelect",
    ].includes(field.widget.type))
    || dataFields.find(field => field.widget.type === "widget.form.serialNumber");
  const extra: FormDataTableExtra = {
    dataTitle: { value: titleField ? `{:${titleField.widgetId}}` : null },
  };
  const table: Table = {
    uid: form.tableUID as TableUID,
    alias: form.name,
    meta: {
      name: form.name,
      uid: tableMetaUID,
      extra,
    },
    fields: [...system.fields, ...dataFields.map(field => field.tableField)],
    publish: { sharing: true },
  };
  const optionTable: FormDataTable = {
    uid: tableMetaUID,
    tableName: form.name,
    columns: [...system.columns, ...dataFields.map(field => field.column)],
    extra,
  };

  return {
    form,
    table,
    optionTable,
    subTables,
    tableMetaUID,
    formOption: {
      widget: {
        uid: nextId(),
        type: "widget.form.form",
        name: "数据表单",
        widgets,
        options: {
          visiable: ["all-members"],
          editable: ["all-members"],
          deleteable: ["all-members"],
          "data-owner": "submitter",
        },
      } as WidgetSoul,
      process: process || {
        enabled: false,
        flowsByVersion: {},
        versionStatusByVersion: { v1: "designing" },
        version: 1,
      },
      deletedWidgets: [],
    } as FormOption,
  };
};

export const buildAgentAppPlanViewSetting = (input: {
  view: NormalizedAgentAppPlanView;
  businessFields: Array<{ key: string; fieldId: string }>;
  actions?: ViewAction[];
}): ViewSetting => {
  const { view, businessFields, actions } = input;
  const fieldIdByKey = new Map(businessFields.map(field => [field.key, field.fieldId]));
  const isTable = view.type === "table";
  const hiddenFieldKeys = isTable
    ? Array.from(new Set([
      ...(view.hiddenColumns || []),
      ...(view.columns?.length
        ? businessFields.filter(field => !view.columns?.includes(field.key)).map(field => field.key)
        : []),
    ]))
    : [];
  const hiddenColumns = hiddenFieldKeys
    .map(fieldKey => fieldIdByKey.get(fieldKey))
    .filter((fieldId): fieldId is string => Boolean(fieldId));
  
  const columnFieldIds = isTable
    ? (view.columnOrder?.length ? view.columnOrder : (view.columns || []))
      .map(fieldKey => fieldIdByKey.get(fieldKey))
      .filter((fieldId): fieldId is string => Boolean(fieldId))
    : [];
  const filterConditions = (view.filters?.conditions || []).flatMap(condition => {
    const fieldId = fieldIdByKey.get(condition.fieldKey);
    return fieldId
      ? [{ uid: fieldId, func: condition.func, value: condition.value }]
      : [];
  });
  return {
    uid: view.viewUID,
    name: view.name,
    type: view.type,
    ...(hiddenColumns.length
      ? { hiddenColumns: hiddenColumns as ViewSetting["hiddenColumns"] }
      : {}),
    ...(columnFieldIds.length
      ? {
        columnOrders: {
          __root__: Object.fromEntries(columnFieldIds.map((fieldId, index) => [fieldId, index])),
        } as ViewSetting["columnOrders"],
      }
      : {}),
    ...(view.filters && filterConditions.length
      ? {
        viewFilterRules: {
          logic: view.filters.logic === "OR" ? LogicalOperator.OR : LogicalOperator.AND,
          conditions: filterConditions,
        },
      }
      : {}),
    ...(actions?.length ? { actions } : {}),
  };
};

const resolveViewActionFlow = (
  flows: NormalizedAgentAppPlan["flows"],
  formKey: string,
  flowKey: string,
): AgentAppPlanFlowTriggerBinding | undefined => {
  const flow = flows.find(item => item.key === flowKey && item.formKey === formKey);
  const trigger = flow?.triggerBranches[0]?.trigger;
  if (!flow || !trigger) return undefined;
  return {
    triggerNodeId: trigger.uid,
    triggerMode: flow.triggerType === "manual"
      ? ViewActionTriggerMode.VIEW_CONTEXT_ONCE
      : ViewActionTriggerMode.EACH_RECORD,
  };
};

const buildViews = (
  builtForms: AgentAppPlanBuiltForm[],
  flows: NormalizedAgentAppPlan["flows"],
): TOC => {
  const toc: TOC = {};
  for (const built of builtForms) {
    const resolveFlow = (flowKey: string) => resolveViewActionFlow(flows, built.form.key, flowKey);
    toc[built.form.tableUID] = built.form.views.map(view => buildAgentAppPlanViewSetting({
      view,
      businessFields: built.form.fields
        .filter(field => isAgentAppPlanDataWidgetType(field.widgetType))
        .map(field => ({
          key: field.key,
          fieldId: field.fieldId,
        })),
      actions: buildAgentAppPlanViewActionSettings({
        actions: view.actions,
        tableUID: built.form.tableUID,
        resolveFlow,
      }),
    }));
  }
  return toc;
};

export const buildAgentAppPlanGroupNodeId = (group: string): string => (
  `group-${md5(group).slice(0, 12)}`
);

const buildStructure = (
  normalized: NormalizedAgentAppPlan,
): { structure: NocodeStructure[]; homePage?: NocodeHomePageSetting } => {
  const ungroupedPages: NocodeStructure[] = [];
  const groupOrder: string[] = [];
  const grouped = new Map<string, NocodeStructure[]>();
  const ungroupedForms: NocodeStructure[] = [];
  const addToGroup = (node: NocodeStructure, group?: string): boolean => {
    if (!group) return false;
    if (!grouped.has(group)) {
      grouped.set(group, []);
      groupOrder.push(group);
    }
    grouped.get(group)?.push(node);
    return true;
  };

  for (const page of normalized.pages) {
    const node: NocodeStructure = {
      id: page.pageId,
      name: page.name,
      type: NocodeStructureType.PAGE,
    };
    if (!addToGroup(node, page.group)) ungroupedPages.push(node);
  }
  for (const form of normalized.forms) {
    const node: NocodeStructure = {
      id: form.tableUID,
      name: form.name,
      type: NocodeStructureType.FORM,
    };
    if (!addToGroup(node, form.group)) ungroupedForms.push(node);
  }

  const structure: NocodeStructure[] = [...ungroupedPages];
  for (const group of groupOrder) {
    structure.push({
      id: buildAgentAppPlanGroupNodeId(group),
      name: group,
      type: NocodeStructureType.GROUP,
      children: grouped.get(group) || [],
    });
  }
  structure.push(...ungroupedForms);

  const home = normalized.homePageKey
    ? normalized.pages.find(page => page.key === normalized.homePageKey)
    : undefined;
  return {
    structure,
    ...(home
      ? { homePage: { enabled: true, nodeId: home.pageId } }
      : { homePage: { enabled: false } }),
  };
};

export type AgentAppPlanPageContent = {
  key: string;
  name: string;
  pageId: string;
  typography: AgentAppPlanPageTypography;
  body: ProjectBody;
};

export type AgentAppPlanContentSigns = {
  connectionUID: string;
  formCount: number;
  fieldCount: number;
  businessFieldCount: number;
  tableCount: number;
  viewCount: number;
  pageCount: number;
  flowCount: number;
  flowNodeCount: number;
  flowBranchCount: number;
  tableUIDs: string[];
  subTableUIDs: string[];
  pageIds: string[];
  flowTableUIDs: string[];
};

export type AgentAppPlanStoredMeta = {
  requirements?: AgentAppPlanRequirement[];
  degradations?: AgentAppPlanDegradation[];
};

export type AgentAppPlanContent = {
  connectionUID: string;
  formData: NocodeFormData;
  views: TOC;
  structure: NocodeStructure[];
  homePage?: NocodeHomePageSetting;
  agentPlan?: AgentAppPlanStoredMeta;
  permissions?: NocodeBody["permissions"];
  crossAppForms?: Array<{ nocodeId: string; tableUID: string }>;
  pages: AgentAppPlanPageContent[];
  flowSummaries: AgentAppFlowProcessSummary[];
  signs: AgentAppPlanContentSigns;
};

export const collectAgentAppPlanCrossAppForms = (
  forms: Array<{ fields: NormalizedAgentAppPlanField[] }>,
): AgentAppPlanContent["crossAppForms"] => {
  const result = new Map<string, { nocodeId: string; tableUID: string }>();
  const visit = (fields: NormalizedAgentAppPlanField[]) => {
    for (const field of fields) {
      if (field.source?.type === "other-data-source") {
        result.set(getAgentAppPlanCrossAppTargetKey(field.source.appId, field.source.tableUID), {
          nocodeId: field.source.appId,
          tableUID: field.source.tableUID,
        });
      }
      if (field.children?.length) visit(field.children);
    }
  };
  forms.forEach(form => visit(form.fields));
  return result.size ? [...result.values()] : undefined;
};

const findDashboardField = (
  fields: NormalizedAgentAppPlanField[],
  fieldKey: string,
): NormalizedAgentAppPlanField | undefined => {
  for (const field of fields) {
    if (field.key === fieldKey) return field;
    const nested = field.children?.length
      ? findDashboardField(field.children, fieldKey)
      : undefined;
    if (nested) return nested;
  }
  return undefined;
};

const buildDashboardPageBody = (input: {
  page: NormalizedAgentAppPlanPage;
  formsByTableUID: Map<string, NormalizedAgentAppPlanForm>;
  connectionUID: string;
  nextId: () => string;
  recordRefsByTableUID?: Map<string, AgentDashboardFieldRef>;
}): ProjectBody => {
  const { page, formsByTableUID, connectionUID, nextId, recordRefsByTableUID } = input;
  
  const storedTheme = page.template === "dashboard" ? page.theme : undefined;
  const themeTokens = resolveAgentDashboardTheme(storedTheme);
  const formsByKey = new Map(
    Array.from(formsByTableUID.values()).map(form => [form.key, form]),
  );
  const describeField = (
    form: NormalizedAgentAppPlanForm,
    field: NormalizedAgentAppPlanField,
  ) => ({
    connectionUID,
    tableUID: form.tableUID,
    fieldUID: field.fieldId,
    name: field.name,
    widgetType: field.widgetType,
  });
  const resolver: AgentDashboardRefResolver = {
    resolveForm: formKey => {
      const form = formsByKey.get(formKey);
      return form ? { tableUID: form.tableUID, connectionUID } : undefined;
    },
    resolveField: (formKey, fieldKey) => {
      const form = formsByKey.get(formKey);
      if (!form) return undefined;
      const field = findDashboardField(form.fields, fieldKey);
      return field ? describeField(form, field) : undefined;
    },
    resolveView: (formKey, viewKey) => {
      const view = formsByKey.get(formKey)?.views.find(item => item.key === viewKey);
      return view
        ? {
          key: view.key,
          ...(view.columns ? { columns: view.columns } : {}),
          ...(view.hiddenColumns ? { hiddenColumns: view.hiddenColumns } : {}),
          ...(view.columnOrder ? { columnOrder: view.columnOrder } : {}),
          ...(view.filters ? { filters: view.filters } : {}),
        }
        : undefined;
    },
  };
  const formContexts: Record<string, AgentDashboardFormContext> = {};
  for (const form of formsByKey.values()) {
    const recordRef = recordRefsByTableUID?.get(form.tableUID);
    formContexts[form.key] = {
      name: form.name,
      fields: form.fields
        .filter(field => !field.children?.length)
        .map(field => ({ fieldKey: field.key, ref: describeField(form, field) })),
      ...(recordRef ? { recordRef } : {}),
    };
  }

  const { widgets } = buildAgentDashboardPage({
    blocks: degradeAgentDashboardBlocks(page.blocks || []).blocks,
    resolver,
    formContexts,
    limits: { gridColumns: AGENT_APP_PLAN_LIMITS.gridColumns },
    ...(page.template === "home" || page.template === "dashboard"
      ? { pageTemplate: page.template }
      : {}),
    ...(themeTokens && !isAgentDashboardThemeEmpty(themeTokens) ? { theme: themeTokens } : {}),
  });

  const themeOptions: NonNullable<BoardSoul["options"]> = {
    ...(themeTokens?.background ? { "background-color": themeTokens.background } : {}),
    ...(storedTheme ? { "agent-dashboard-theme": { ...storedTheme } } : {}),
  };
  const board: BoardSoul = {
    type: "board",
    name: page.name,
    uid: nextId(),
    ...(Object.keys(themeOptions).length ? { options: themeOptions } : {}),
    widgets,
  };
  return {
    typography: page.typography,
    boards: [board],
    version: 4,
    traceId: nextId(),
    sharing: true,
  };
};

export const buildAgentAppPlanPageBody = (input: {
  page: NormalizedAgentAppPlanPage;
  formsByTableUID: Map<string, NormalizedAgentAppPlanForm>;
  connectionUID: string;
  nextId: () => string;
  recordRefsByTableUID?: Map<string, AgentDashboardFieldRef>;
}): ProjectBody => buildDashboardPageBody(input);

const buildPageContent = (input: {
  page: NormalizedAgentAppPlanPage;
  formsByTableUID: Map<string, NormalizedAgentAppPlanForm>;
  connectionUID: string;
  nextId: () => string;
  recordRefsByTableUID?: Map<string, AgentDashboardFieldRef>;
}): AgentAppPlanPageContent => ({
  key: input.page.key,
  name: input.page.name,
  pageId: input.page.pageId,
  typography: input.page.typography,
  body: buildAgentAppPlanPageBody(input),
});


export const buildAgentAppPlanTableSortFields = (
  form: NormalizedAgentAppPlanForm,
): FormSortField[] => {
  if (!form.defaultSort?.length) return [];
  const fieldIdByKey = new Map(form.fields.map(field => [field.key, field.fieldId]));
  const result: FormSortField[] = [];
  for (const item of form.defaultSort) {
    const fieldId = fieldIdByKey.get(item.fieldKey);
    if (!fieldId) continue;
    result.push({
      field: fieldId as FormSortField["field"],
      value: item.order === "desc" ? SortType.DESC : SortType.ASC,
    });
  }
  return result;
};

export const buildAgentAppPlanContent = (
  normalized: NormalizedAgentAppPlan,
  options: {
    idGenerator?: () => string;
    crossAppTargets?: AgentAppPlanCrossAppTargetMap;
  } = {},
): AgentAppPlanContent => {
  const nextId = options.idGenerator
    || createAgentAppPlanContentIdGenerator(normalized.planHash);
  const formsByKey = new Map(normalized.forms.map(form => [form.key, form]));
  const flowContent = buildAgentAppPlanProcesses(normalized.flows || []);
  const builtForms = normalized.forms.map(form => buildAgentAppPlanFormContent({
    form,
    connectionUID: normalized.connectionUID,
    formsByKey,
    crossAppTargets: options.crossAppTargets,
    nextId,
    process: flowContent.processes[form.tableUID],
  }));

  const tables: Table[] = [];
  const optionTables: FormDataTable[] = [];
  const metas: Record<TableUID, FormTableViewMeta> = {};
  const formOptions: NocodeFormData["formOptions"] = {};
  const subTableUIDs: string[] = [];

  for (const built of builtForms) {
    tables.push(built.table);
    optionTables.push(built.optionTable);
    formOptions[built.form.tableUID] = built.formOption;

    const uuidFieldUID = built.table.fields.find(field => field.meta?.name === SystemField.UUID)?.uid;
    const hiddenColumns: Field["uid"][] = uuidFieldUID ? [uuidFieldUID] : [];
    const sortFields = buildAgentAppPlanTableSortFields(built.form);
    for (const subTable of built.subTables) {
      tables.push(subTable.table);
      optionTables.push(subTable.optionTable);
      subTableUIDs.push(subTable.table.uid);
      if (subTable.uuidFieldUID) {
        hiddenColumns.push(subTable.uuidFieldUID);
      }
      metas[subTable.table.uid] = {
        hiddenColumns: subTable.uuidFieldUID ? [subTable.uuidFieldUID] : [],
      };
    }
    metas[built.form.tableUID] = {
      hiddenColumns: Array.from(new Set(hiddenColumns)),
      ...(sortFields.length ? { sort: sortFields } : {}),
    };
  }

  const formData: NocodeFormData = {
    uid: normalized.connectionUID as ConnectionUID,
    tables,
    formOptions,
    options: { tables: optionTables },
    metas,
  };

  const { structure, homePage } = buildStructure(normalized);
  const formsByTableUID = new Map(normalized.forms.map(form => [form.tableUID, form]));
  const recordRefsByTableUID = new Map<string, AgentDashboardFieldRef>();
  for (const built of builtForms) {
    const uuidField = built.table.fields.find(field => field.meta?.name === SystemField.UUID);
    if (!uuidField) continue;
    recordRefsByTableUID.set(built.form.tableUID, {
      connectionUID: normalized.connectionUID,
      tableUID: built.form.tableUID,
      fieldUID: uuidField.uid,
    });
  }
  const pages = normalized.pages.map(page => buildPageContent({
    page,
    formsByTableUID,
    connectionUID: normalized.connectionUID,
    nextId,
    recordRefsByTableUID,
  }));

  const views = buildViews(builtForms, normalized.flows || []);
  const crossAppForms = collectAgentAppPlanCrossAppForms(normalized.forms);
  const businessFieldCount = builtForms.reduce(
    (total, built) => total
      + built.form.fields.filter(field => isAgentAppPlanDataWidgetType(field.widgetType)).length,
    0,
  );
  const childFieldCount = builtForms.reduce(
    (total, built) => total
      + built.form.fields.reduce(
        (sum, field) => sum
          + (field.children?.filter(child => isAgentAppPlanDataWidgetType(child.widgetType)).length
            || 0),
        0,
      ),
    0,
  );

  return {
    connectionUID: normalized.connectionUID,
    formData,
    views,
    structure,
    homePage,
    ...(normalized.requirements?.length || normalized.degradations?.length
      ? {
        agentPlan: {
          ...(normalized.requirements?.length ? { requirements: normalized.requirements } : {}),
          ...(normalized.degradations?.length ? { degradations: normalized.degradations } : {}),
        },
      }
      : {}),
    ...(normalized.permissions ? { permissions: normalized.permissions } : {}),
    ...(crossAppForms?.length ? { crossAppForms } : {}),
    pages,
    flowSummaries: flowContent.summaries,
    signs: {
      connectionUID: normalized.connectionUID,
      formCount: normalized.forms.length,
      fieldCount: businessFieldCount,
      businessFieldCount: businessFieldCount + childFieldCount,
      tableCount: tables.length,
      viewCount: Object.values(views).reduce((total, items) => total + items.length, 0),
      pageCount: normalized.pages.length,
      flowCount: flowContent.flowCount,
      flowNodeCount: flowContent.nodeCount,
      flowBranchCount: flowContent.branchCount,
      tableUIDs: normalized.forms.map(form => form.tableUID),
      subTableUIDs,
      pageIds: normalized.pages.map(page => page.pageId),
      flowTableUIDs: flowContent.summaries.map(summary => summary.tableUID),
    },
  };
};
