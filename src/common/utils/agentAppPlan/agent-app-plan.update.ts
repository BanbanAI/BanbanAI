import {
  collectAgentAppPlanStorageChanges,
  toNormalizedAgentAppPlanForm,
  type AgentAppPlanStorageField,
  type AgentAppPlanStorageForm,
  type AgentAppPlanStorageIndex,
  type AgentAppPlanStoragePage,
  type AgentAppPlanStorageView,
} from "./agent-app-plan.storage";
import { compileAgentAppPlanFormula } from "./agent-app-plan.formula";
import type {
  AgentAppPlan,
  AgentAppPlanPatch,
  AgentFlowTriggerType,
  NormalizedAgentAppPlan,
  NormalizedAgentDashboardBlock,
  NormalizedAgentFlow,
} from "./agent-app-plan.types";

export type AgentFlowChangeSummary = {
  triggerType: AgentFlowTriggerType;
  schedule?: string;
  changeType: string[];
  nodeCount: number;
  branchCount: number;
};

export type AgentAppUpdateFieldDiff = {
  key: string;
  name: string;
  changedPaths: string[];
};

export type AgentAppUpdateFormDiff = {
  key: string;
  name: string;
  action: "add" | "update";
  beforeName?: string;
  addedFields: Array<{ key: string; name: string; widgetType: string }>;
  changedFields: AgentAppUpdateFieldDiff[];
  addedViews: Array<{ key: string; name: string; type: string }>;
  changedViews: Array<{ key: string; name: string; changedPaths: string[] }>;
};

export type AgentAppUpdateBlockDiff = {
  key: string;
  type: string;
  action: "add" | "update" | "remove";
  changedPaths: string[];
};

export type AgentAppUpdatePageDiff = {
  key: string;
  name: string;
  action: "add" | "update";
  changedPaths: string[];
  afterBlockCount?: number;
  blockChanges?: AgentAppUpdateBlockDiff[];
  manualWidgetCount?: number;
  
  manualModifiedBlocks?: string[];
};

export type AgentAppUpdateSettingsDiff = {
  field: "homePageKey";
  before: string | null;
  after: string | null;
};

export type AgentAppUpdateDiff = {
  app: Array<{
    field: "name" | "description" | "groupId" | "icon";
    before: string;
    after: string;
  }>;
  settings: AgentAppUpdateSettingsDiff[];
  forms: AgentAppUpdateFormDiff[];
  pages: AgentAppUpdatePageDiff[];
  flows: Array<{
    key: string;
    action: "add" | "update";
    formKey: string;
    name: string;
    before?: AgentFlowChangeSummary;
    after: AgentFlowChangeSummary;
    changedPaths: string[];
    draftVersion?: number;
    runningVersion?: number;
  }>;
};

export const mergeAgentAppPlanPatch = (
  baseline: AgentAppPlan,
  patch: AgentAppPlanPatch,
): AgentAppPlan => {
  const flows = [...(baseline.flows || [])];
  for (const flow of patch.flows || []) {
    const index = flows.findIndex(item => item.key === flow.key);
    if (index >= 0) {
      flows[index] = flow;
    } else {
      flows.push(flow);
    }
  }
  return {
    ...baseline,
    app: { ...baseline.app, ...(patch.app || {}) },
    ...(patch.flows?.length ? { flows } : {}),
  };
};

const readTriggerOptions = (flow: NormalizedAgentFlow): Record<string, unknown> => (
  (flow.triggerBranches?.[0]?.trigger?.options || {}) as Record<string, unknown>
);

export const extractAgentFlowChangeSummary = (
  flow: NormalizedAgentFlow,
): AgentFlowChangeSummary => {
  const options = readTriggerOptions(flow);
  return {
    triggerType: flow.triggerType,
    ...(typeof options.triggerTime === "string" ? { schedule: options.triggerTime } : {}),
    changeType: Array.isArray(options.changeType)
      ? options.changeType.map(item => String(item))
      : [],
    nodeCount: flow.nodeCount,
    branchCount: flow.branchCount,
  };
};

const collectChangedPaths = (
  before: NormalizedAgentFlow,
  after: NormalizedAgentFlow,
  beforeSummary: AgentFlowChangeSummary,
  afterSummary: AgentFlowChangeSummary,
): string[] => {
  const prefix = `flows.${after.key}`;
  const paths: string[] = [];
  if (before.triggerType !== after.triggerType) {
    paths.push(`${prefix}.trigger.type`);
  }
  if ((beforeSummary.schedule || "") !== (afterSummary.schedule || "")) {
    paths.push(`${prefix}.trigger.schedule`);
  }
  if (beforeSummary.changeType.join(",") !== afterSummary.changeType.join(",")) {
    paths.push(`${prefix}.trigger.options.changeType`);
  }
  if (before.name !== after.name) {
    paths.push(`${prefix}.name`);
  }
  if (
    !paths.includes(`${prefix}.triggerBranches`)
    && JSON.stringify(before.triggerBranches) !== JSON.stringify(after.triggerBranches)
  ) {
    paths.push(`${prefix}.triggerBranches`);
  }
  return paths;
};

export const diffAgentAppPlanUpdate = (input: {
  baselineNormalized: NormalizedAgentAppPlan;
  nextNormalized: NormalizedAgentAppPlan;
  changedFlowKeys: string[];
  patch: AgentAppPlanPatch;
}): AgentAppUpdateDiff => {
  const app: AgentAppUpdateDiff["app"] = [];
  const patchApp = input.patch.app || {};
  for (const field of ["name", "description", "groupId"] as const) {
    if (!Object.prototype.hasOwnProperty.call(patchApp, field)) continue;
    const before = String(input.baselineNormalized.app[field] ?? "");
    const after = String(input.nextNormalized.app[field] ?? "");
    if (before !== after) {
      app.push({ field, before, after });
    }
  }

  const beforeByKey = new Map(input.baselineNormalized.flows.map(flow => [flow.key, flow]));
  const changedKeys = new Set(input.changedFlowKeys);
  const flows: AgentAppUpdateDiff["flows"] = [];
  for (const next of input.nextNormalized.flows) {
    if (!changedKeys.has(next.key)) continue;
    const before = beforeByKey.get(next.key);
    const beforeSummary = before ? extractAgentFlowChangeSummary(before) : undefined;
    const afterSummary = extractAgentFlowChangeSummary(next);
    flows.push({
      key: next.key,
      action: before ? "update" : "add",
      formKey: next.formKey,
      name: next.name,
      ...(beforeSummary ? { before: beforeSummary } : {}),
      after: afterSummary,
      changedPaths: before
        ? collectChangedPaths(before, next, beforeSummary as AgentFlowChangeSummary, afterSummary)
        : [],
    });
  }
  return { app, settings: [], forms: [], pages: [], flows };
};

const compareJson = (left: unknown, right: unknown): boolean => (
  JSON.stringify(left) === JSON.stringify(right)
);


const canonicalQuickCompute = (field: AgentAppPlanStorageField): unknown => {
  const quickCompute = field.quickCompute;
  if (!quickCompute) return null;
  return {
    formKey: quickCompute.formKey,
    fieldKey: quickCompute.fieldKey,
    aggregate: quickCompute.aggregate || "sum",
    filter: quickCompute.filter
      ? {
        logic: quickCompute.filter.logic,
        conditions: quickCompute.filter.conditions.map(condition => ({
          fieldKey: condition.fieldKey,
          func: condition.func,
          valueFieldKey: condition.valueFieldKey ?? null,
          value: condition.value ?? null,
        })),
      }
      : null,
  };
};

export type AgentDashboardManualBlockConflict = {
  pageKey: string;
  blockKeys: string[];
};

const flattenAgentDashboardBlockKeys = (
  blocks: ReadonlyArray<{ key: string; blocks?: unknown }>,
): string[] => blocks.flatMap(block => [
  block.key,
  ...(Array.isArray(block.blocks)
    ? flattenAgentDashboardBlockKeys(block.blocks as Array<{ key: string; blocks?: unknown }>)
    : []),
]);


export const collectAgentDashboardManualBlockConflicts = (input: {
  baselinePages: AgentAppPlanStoragePage[];
  patchPages?: AgentAppPlanPatch["pages"];
}): AgentDashboardManualBlockConflict[] => {
  const baselineByKey = new Map(input.baselinePages.map(page => [page.key, page]));
  const conflicts: AgentDashboardManualBlockConflict[] = [];
  for (const patchPage of input.patchPages || []) {
    if (!patchPage.blocks) continue;
    const baseline = baselineByKey.get(patchPage.key);
    const modified = baseline?.manualModifiedBlocks || [];
    if (!modified.length) continue;
    const nextKeys = new Set(flattenAgentDashboardBlockKeys(patchPage.blocks));
    const blockKeys = modified.filter(key => nextKeys.has(key));
    if (blockKeys.length) conflicts.push({ pageKey: patchPage.key, blockKeys });
  }
  return conflicts;
};

const FIELD_COMPARE_PATHS: Array<{
  path: string;
  read: (field: AgentAppPlanStorageField) => unknown;
}> = [
  { path: "name", read: field => field.name },
  { path: "required", read: field => field.required ?? false },
  { path: "requiredRule", read: field => field.requiredRule || null },
  { path: "unique", read: field => field.unique || null },
  { path: "readonly", read: field => field.readonly ?? false },
  { path: "hidden", read: field => field.hidden ?? false },
  { path: "description", read: field => field.description ?? "" },
  { path: "placeholder", read: field => field.placeholder ?? "" },
  { path: "defaultValue", read: field => field.defaultValue ?? null },
  { path: "defaultValueType", read: field => field.defaultValueType ?? null },
  { path: "quickCompute", read: field => field.quickCompute || null },
  { path: "enumOptions", read: field => field.enumOptions || [] },
  { path: "validation", read: field => field.validation || null },
  
  { path: "source", read: field => field.source || null },
];

const diffFields = (input: {
  formKey: string;
  form: AgentAppPlanStorageForm;
  before: AgentAppPlanStorageField[];
  after: AgentAppPlanStorageField[];
}): Pick<AgentAppUpdateFormDiff, "addedFields" | "changedFields"> => {
  const beforeByKey = new Map<string, AgentAppPlanStorageField>();
  const indexBefore = (fields: AgentAppPlanStorageField[]) => {
    for (const field of fields) {
      beforeByKey.set(field.key, field);
      if (field.children?.length) indexBefore(field.children);
    }
  };
  indexBefore(input.before);

  const bindings = toNormalizedAgentAppPlanForm(input.form).formulaBindings;
  
  const canonicalFormula = (field: AgentAppPlanStorageField): string | null | undefined => {
    if (field.compiledFormula) return field.compiledFormula;
    if (!field.formula) return null;
    const compiled = compileAgentAppPlanFormula({
      formKey: input.formKey,
      fieldKey: field.key,
      fieldName: field.name,
      expression: field.formula.expression,
      path: field.formula.path,
      bindings,
    });
    if (compiled.issues.length || !compiled.formula) return undefined;
    return compiled.formula;
  };
  const isFieldChanged = (
    item: (typeof FIELD_COMPARE_PATHS)[number],
    existing: AgentAppPlanStorageField,
    field: AgentAppPlanStorageField,
  ) => {
    if (item.path === "quickCompute") {
      return !compareJson(canonicalQuickCompute(existing), canonicalQuickCompute(field));
    }
    if (item.path !== "formula") return !compareJson(item.read(existing), item.read(field));
    const left = canonicalFormula(existing);
    const right = canonicalFormula(field);
    if (left !== undefined && right !== undefined) return left !== right;
    return !compareJson(existing.formula || null, field.formula || null);
  };

  const addedFields: AgentAppUpdateFormDiff["addedFields"] = [];
  const changedFields: AgentAppUpdateFieldDiff[] = [];
  const visit = (fields: AgentAppPlanStorageField[]) => {
    for (const field of fields) {
      const existing = beforeByKey.get(field.key);
      if (!existing) {
        addedFields.push({ key: field.key, name: field.name, widgetType: field.widgetType });
        if (field.children?.length) visit(field.children);
        continue;
      }
      const changedPaths = FIELD_COMPARE_PATHS
        .filter(item => isFieldChanged(item, existing, field))
        .map(item => `forms.${input.formKey}.fields.${field.key}.${item.path}`);
      if (changedPaths.length) {
        changedFields.push({ key: field.key, name: field.name, changedPaths });
      }
      if (field.children?.length) visit(field.children);
    }
  };
  visit(input.after);
  return { addedFields, changedFields };
};

const VIEW_COMPARE_PATHS: Array<{
  path: string;
  read: (view: AgentAppPlanStorageView) => unknown;
}> = [
  { path: "name", read: view => view.name },
  { path: "type", read: view => view.type },
  { path: "columns", read: view => view.columns || [] },
  { path: "hiddenColumns", read: view => view.hiddenColumns || [] },
  { path: "columnOrder", read: view => view.columnOrder || [] },
  { path: "filters", read: view => view.filters || null },
  { path: "actions", read: view => view.actions || [] },
];

const diffViews = (input: {
  formKey: string;
  before: AgentAppPlanStorageView[];
  after: AgentAppPlanStorageView[];
}): Pick<AgentAppUpdateFormDiff, "addedViews" | "changedViews"> => {
  const beforeByKey = new Map(input.before.map(view => [view.key, view]));
  const addedViews: AgentAppUpdateFormDiff["addedViews"] = [];
  const changedViews: AgentAppUpdateFormDiff["changedViews"] = [];
  for (const view of input.after) {
    const existing = beforeByKey.get(view.key);
    if (!existing) {
      addedViews.push({ key: view.key, name: view.name, type: view.type });
      continue;
    }
    const changedPaths = VIEW_COMPARE_PATHS
      .filter(item => !compareJson(item.read(existing), item.read(view)))
      .map(item => `forms.${input.formKey}.views.${view.key}.${item.path}`);
    if (changedPaths.length) {
      changedViews.push({ key: view.key, name: view.name, changedPaths });
    }
  }
  return { addedViews, changedViews };
};

const diffForm = (
  before: AgentAppPlanStorageForm | undefined,
  after: AgentAppPlanStorageForm,
): AgentAppUpdateFormDiff => {
  if (!before) {
    return {
      key: after.key,
      name: after.name,
      action: "add",
      addedFields: after.fields.map(field => ({
        key: field.key,
        name: field.name,
        widgetType: field.widgetType,
      })),
      changedFields: [],
      addedViews: after.views.map(view => ({
        key: view.key,
        name: view.name,
        type: view.type,
      })),
      changedViews: [],
    };
  }
  const { addedFields, changedFields } = diffFields({
    formKey: after.key,
    form: after,
    before: before.fields,
    after: after.fields,
  });
  const { addedViews, changedViews } = diffViews({
    formKey: after.key,
    before: before.views,
    after: after.views,
  });
  return {
    key: after.key,
    name: after.name,
    action: "update",
    ...(before.name !== after.name ? { beforeName: before.name } : {}),
    addedFields,
    changedFields,
    addedViews,
    changedViews,
  };
};

const canonicalDashboardBlock = (
  block: NormalizedAgentDashboardBlock,
): Record<string, unknown> => {
  const clone = JSON.parse(JSON.stringify(block)) as Record<string, unknown>;
  const stripUids = (item: Record<string, unknown>) => {
    delete item.widgetUid;
    if (Array.isArray(item.blocks)) {
      for (const child of item.blocks as Array<Record<string, unknown>>) stripUids(child);
    }
  };
  stripUids(clone);
  
  if (clone.type === "filter" && Array.isArray(clone.targets)) {
    for (const target of clone.targets as Array<Record<string, unknown>>) {
      if (target.fieldKey === clone.fieldKey) delete target.fieldKey;
    }
  }
  return clone;
};

const diffBlocks = (input: {
  pageKey: string;
  before: NormalizedAgentDashboardBlock[];
  after: NormalizedAgentDashboardBlock[];
}): AgentAppUpdateBlockDiff[] => {
  const beforeByKey = new Map(input.before.map(block => [block.key, block]));
  const afterByKey = new Map(input.after.map(block => [block.key, block]));
  const changes: AgentAppUpdateBlockDiff[] = [];
  for (const block of input.after) {
    const existing = beforeByKey.get(block.key);
    if (!existing) {
      changes.push({ key: block.key, type: block.type, action: "add", changedPaths: [] });
      continue;
    }
    const beforeCanonical = canonicalDashboardBlock(existing);
    const afterCanonical = canonicalDashboardBlock(block);
    const changedPaths = Object.keys(afterCanonical)
      .filter(key => (
        key !== "key"
        && JSON.stringify(beforeCanonical[key]) !== JSON.stringify(afterCanonical[key])
      ))
      .map(key => `pages.${input.pageKey}.blocks.${block.key}.${key}`);
    if (changedPaths.length) {
      changes.push({ key: block.key, type: block.type, action: "update", changedPaths });
    }
  }
  for (const block of input.before) {
    if (!afterByKey.has(block.key)) {
      changes.push({ key: block.key, type: block.type, action: "remove", changedPaths: [] });
    }
  }
  return changes;
};

const PAGE_COMPARE_PATHS: Array<{
  path: string;
  read: (page: AgentAppPlanStoragePage) => unknown;
}> = [
  { path: "name", read: page => page.name },
  { path: "group", read: page => page.group || null },
  { path: "typography", read: page => page.typography },
  { path: "template", read: page => page.template },
  { path: "theme", read: page => page.theme || null },
  { path: "blocks", read: page => (page.blocks || []).map(canonicalDashboardBlock) },
];

const diffPage = (
  before: AgentAppPlanStoragePage | undefined,
  after: AgentAppPlanStoragePage,
): AgentAppUpdatePageDiff => {
  if (!before) {
    return {
      key: after.key,
      name: after.name,
      action: "add",
      changedPaths: [],
      afterBlockCount: after.blocks?.length || 0,
    };
  }
  const changedPaths = PAGE_COMPARE_PATHS
    .filter(item => !compareJson(item.read(before), item.read(after)))
    .map(item => `pages.${after.key}.${item.path}`);
  const blockChanges = diffBlocks({
    pageKey: after.key,
    before: before.blocks || [],
    after: after.blocks || [],
  });
  return {
    key: after.key,
    name: after.name,
    action: "update",
    changedPaths,
    ...(blockChanges.length ? { blockChanges } : {}),
    ...(after.manualWidgetCount ? { manualWidgetCount: after.manualWidgetCount } : {}),
  };
};

export const diffAgentAppPlanStorageUpdate = (input: {
  baseline: AgentAppPlanStorageIndex;
  next: AgentAppPlanStorageIndex;
  baselineNormalizedFlows?: NormalizedAgentFlow[];
  nextNormalizedFlows?: NormalizedAgentFlow[];
  changedFlowKeys?: string[];
  patch?: AgentAppPlanPatch;
}): AgentAppUpdateDiff => {
  const changes = collectAgentAppPlanStorageChanges(input.baseline, input.next);

  const app: AgentAppUpdateDiff["app"] = [];
  for (const field of ["name", "description", "groupId", "icon"] as const) {
    if (!changes.appFields.includes(field)) continue;
    app.push({
      field,
      before: String(input.baseline.app[field] ?? ""),
      after: String(input.next.app[field] ?? ""),
    });
  }

  const settings: AgentAppUpdateDiff["settings"] = changes.settingsChanged
    ? [{
      field: "homePageKey",
      before: input.baseline.homePageKey,
      after: input.next.homePageKey,
    }]
    : [];

  const beforeForms = new Map(input.baseline.forms.map(form => [form.key, form]));
  const forms = input.next.forms
    .map(form => diffForm(beforeForms.get(form.key), form))
    .filter(form => (
      form.action === "add"
      || !!form.beforeName
      || form.addedFields.length > 0
      || form.changedFields.length > 0
      || form.addedViews.length > 0
      || form.changedViews.length > 0
    ));

  const beforePages = new Map(input.baseline.pages.map(page => [page.key, page]));
  const pages = input.next.pages
    .map(page => diffPage(beforePages.get(page.key), page))
    .filter(page => page.action === "add" || page.changedPaths.length > 0);

  let flows: AgentAppUpdateDiff["flows"] = [];
  if (input.baselineNormalizedFlows && input.nextNormalizedFlows) {
    flows = diffAgentAppPlanUpdate({
      baselineNormalized: {
        ...emptyNormalizedApp(input.baseline),
        flows: input.baselineNormalizedFlows,
      },
      nextNormalized: {
        ...emptyNormalizedApp(input.next),
        flows: input.nextNormalizedFlows,
      },
      changedFlowKeys: input.changedFlowKeys || [],
      patch: input.patch || {},
    }).flows;
  }

  return {
    app,
    settings,
    forms,
    pages,
    flows,
  };
};

const emptyNormalizedApp = (
  index: AgentAppPlanStorageIndex,
): NormalizedAgentAppPlan => ({
  schemaVersion: "1.0",
  planHash: "",
  app: { ...index.app },
  connectionUID: index.connectionUID,
  forms: [],
  pages: [],
  flows: [],
  bindings: {},
});

const CHANGE_TYPE_LABELS: Record<string, string> = {
  add: "新增",
  edit: "编辑",
  delete: "删除",
};

const TRIGGER_TYPE_LABELS: Record<AgentFlowTriggerType, string> = {
  submit: "提交触发",
  update: "数据变化触发",
  manual: "手动触发",
  schedule: "定时触发",
};

const APP_FIELD_LABELS: Record<AgentAppUpdateDiff["app"][number]["field"], string> = {
  name: "名称",
  description: "描述",
  groupId: "分组",
  icon: "图标",
};

const formatChangeTypes = (values: string[]): string => (
  values.length
    ? values.map(value => CHANGE_TYPE_LABELS[value] || value).join("/")
    : "未限定"
);

const describeFlowDiff = (flow: AgentAppUpdateDiff["flows"][number]): string => {
  const prefix = `flows.${flow.key}`;
  const details: string[] = [];
  if (flow.changedPaths.includes(`${prefix}.trigger.type`)) {
    const beforeType = flow.before?.triggerType;
    details.push(
      `${beforeType ? TRIGGER_TYPE_LABELS[beforeType] : "原触发"} -> ${TRIGGER_TYPE_LABELS[flow.after.triggerType]}`,
    );
  }
  if (flow.changedPaths.includes(`${prefix}.trigger.options.changeType`)) {
    details.push(
      `${formatChangeTypes(flow.before?.changeType || [])} -> ${formatChangeTypes(flow.after.changeType)}`,
    );
  }
  if (flow.changedPaths.includes(`${prefix}.trigger.schedule`)) {
    details.push(`触发时间 ${flow.before?.schedule || "未设置"} -> ${flow.after.schedule || "未设置"}`);
  }
  if (flow.changedPaths.includes(`${prefix}.name`)) {
    details.push("流程名称已修改");
  }
  if (flow.changedPaths.includes(`${prefix}.triggerBranches`)) {
    details.push("流程节点或分支已调整");
  }
  if (flow.draftVersion && flow.runningVersion) {
    details.push(`写入设计态 v${flow.draftVersion}，运行版本 v${flow.runningVersion} 不变`);
  }
  return details.length ? `${flow.name}（${details.join("；")}）` : flow.name;
};

const describeFormDiff = (form: AgentAppUpdateFormDiff): string => {
  if (form.action === "add") {
    return `新增表单：${form.name}（${form.addedFields.length} 个字段）`;
  }
  const details: string[] = [];
  if (form.beforeName) {
    details.push(`名称 ${form.beforeName} -> ${form.name}`);
  }
  if (form.addedFields.length) {
    details.push(`新增字段：${form.addedFields.map(field => field.name).join("、")}`);
  }
  if (form.changedFields.length) {
    details.push(`修改字段：${form.changedFields.map(field => field.name).join("、")}`);
  }
  if (form.addedViews.length) {
    details.push(`新增视图：${form.addedViews.map(view => view.name).join("、")}`);
  }
  if (form.changedViews.length) {
    details.push(`调整视图：${form.changedViews.map(view => view.name).join("、")}`);
  }
  return `更新表单：${form.name}${details.length ? `（${details.join("；")}）` : ""}`;
};

const BLOCK_ACTION_LABELS: Record<AgentAppUpdateBlockDiff["action"], string> = {
  add: "新增",
  update: "调整",
  remove: "移除",
};

const describePageDiff = (page: AgentAppUpdatePageDiff): string => {
  if (page.action === "add") {
    return `新增页面：${page.name}（${page.afterBlockCount || 0} 个块）`;
  }
  const prefix = `pages.${page.key}`;
  const details: string[] = [];
  if (page.changedPaths.includes(`${prefix}.name`)) {
    details.push("页面名称已修改");
  }
  if (page.changedPaths.includes(`${prefix}.group`)) {
    details.push("页面分组已调整");
  }
  if (page.changedPaths.includes(`${prefix}.template`)) {
    details.push("页面模板已调整");
  }
  if (page.changedPaths.includes(`${prefix}.typography`)) {
    details.push("页面排版已调整");
  }
  if (page.changedPaths.includes(`${prefix}.blocks`) && page.blockChanges?.length) {
    details.push(
      `看板块：${page.blockChanges
        .map(change => `${change.key}（${BLOCK_ACTION_LABELS[change.action]}）`)
        .join("、")}`,
    );
    if (page.manualWidgetCount) {
      details.push(`保留 ${page.manualWidgetCount} 个手工组件`);
    }
  }
  return `更新页面：${page.name}${details.length ? `（${details.join("；")}）` : ""}`;
};

export const buildAgentAppUpdateSummary = (diff: AgentAppUpdateDiff): string => {
  const parts: string[] = [];
  for (const item of diff.app) {
    if (item.field === "icon") {
      parts.push("应用图标已更新");
      continue;
    }
    parts.push(
      `应用${APP_FIELD_LABELS[item.field]}：${item.before || "（空）"} -> ${item.after || "（空）"}`,
    );
  }
  for (const item of diff.settings) {
    parts.push(`首页：${item.before || "关闭"} -> ${item.after || "关闭"}`);
  }
  for (const form of diff.forms) {
    parts.push(describeFormDiff(form));
  }
  for (const page of diff.pages) {
    parts.push(describePageDiff(page));
  }
  for (const flow of diff.flows) {
    if (flow.action === "add") {
      parts.push(`新增流程：${flow.name}`);
      continue;
    }
    parts.push(`更新流程：${describeFlowDiff(flow)}`);
  }
  return parts.length ? `将${parts.join("；")}。` : "没有需要更新的内容。";
};
