import { AGENT_APP_PLAN_LIMITS } from "../agent-app-plan.constants";
import type {
  AgentAppPlanIssue,
  AgentAppPlanLimits,
  AgentDashboardBlock,
  AgentDashboardLayout,
} from "../agent-app-plan.types";
import { getAgentDashboardCatalogEntry } from "./agent-dashboard.catalog";

export type AgentDashboardLayoutIssue = AgentAppPlanIssue;

export type ResolveAgentDashboardLayoutResult = {
  layouts: Map<string, AgentDashboardLayout>;
  issues: AgentDashboardLayoutIssue[];
};

type LayoutLimits = Pick<AgentAppPlanLimits, "gridColumns">;

const isAutoLayout = (block: AgentDashboardBlock): boolean => (
  block.layout === undefined || block.layout === "auto"
);

const layoutPath = (pageIndex: number, blockIndex: number): string => (
  `/pages/${pageIndex}/blocks/${blockIndex}/layout`
);

const createIssue = (input: {
  code: AgentAppPlanIssue["code"];
  path: string;
  message: string;
  hint: string;
  details?: Record<string, unknown>;
}): AgentAppPlanIssue => ({
  severity: "error",
  code: input.code,
  path: input.path,
  message: input.message,
  hint: input.hint,
  ...(input.details ? { details: input.details } : {}),
});

const intersect = (left: AgentDashboardLayout, right: AgentDashboardLayout): boolean => (
  left.x < right.x + right.w
  && right.x < left.x + left.w
  && left.y < right.y + right.h
  && right.y < left.y + left.h
);

const validateExplicitLayout = (input: {
  block: AgentDashboardBlock;
  layout: AgentDashboardLayout;
  blockIndex: number;
  pageIndex: number;
  columns: number;
}): AgentAppPlanIssue[] => {
  const { block, layout, blockIndex, pageIndex, columns } = input;
  const issues: AgentAppPlanIssue[] = [];
  const path = layoutPath(pageIndex, blockIndex);
  const entry = getAgentDashboardCatalogEntry(block);

  const outOfBounds = layout.x < 0
    || layout.x > columns - 1
    || layout.w < 1
    || layout.w > columns
    || layout.x + layout.w > columns
    || layout.y < 0;
  if (outOfBounds) {
    issues.push(createIssue({
      code: "PLAN_DASHBOARD_LAYOUT_OUT_OF_BOUNDS",
      path,
      message: `块 "${block.key}" 的布局超出画布范围`,
      hint: `x 取 0-${columns - 1}、w 取 1-${columns}、x+w ≤ ${columns}、y ≥ 0。`,
      details: { blockKey: block.key, layout },
    }));
  }

  if (layout.w < entry.minSize.w || layout.h < entry.minSize.h) {
    issues.push(createIssue({
      code: "PLAN_DASHBOARD_LAYOUT_TOO_SMALL",
      path,
      message: `块 "${block.key}" 的尺寸小于组件最小尺寸`,
      hint: `最小尺寸为 ${entry.minSize.w}×${entry.minSize.h}（宽×高，单位格）。`,
      details: { blockKey: block.key, layout, minSize: entry.minSize },
    }));
  }

  return issues;
};

type AutoLayoutRow = {
  family: AutoLayoutFamily;
  blocks: Array<{ block: AgentDashboardBlock; w: number }>;
  width: number;
  height: number;
};


type AutoLayoutFamily = "filter" | "compact" | "chart" | "table";

const resolveAutoLayoutFamily = (block: AgentDashboardBlock): AutoLayoutFamily => {
  if (block.type === "filter") return "filter";
  if (block.type === "metric" || block.type === "trend") return "compact";
  if (block.type === "chart") return "chart";
  return "table";
};


const distributeRowWidths = (row: AutoLayoutRow, columns: number): void => {
  if (row.blocks.length === 0 || row.width >= columns) return;
  const base = Math.floor(columns / row.blocks.length);
  const remainder = columns % row.blocks.length;
  const blocks = row.blocks.map((item, index) => ({
    ...item,
    w: Math.max(
      getAgentDashboardCatalogEntry(item.block).minSize.w,
      base + (index < remainder ? 1 : 0),
    ),
  }));
  if (blocks.reduce((total, item) => total + item.w, 0) > columns) return;
  row.blocks = blocks;
  row.width = blocks.reduce((total, item) => total + item.w, 0);
};


const groupAutoLayoutRows = (blocks: readonly AgentDashboardBlock[], columns: number): AutoLayoutRow[] => {
  const rows: AutoLayoutRow[] = [];
  for (const block of blocks) {
    const size = getAgentDashboardCatalogEntry(block).defaultSize;
    const w = Math.min(size.w, columns);
    const family = resolveAutoLayoutFamily(block);
    const current = rows[rows.length - 1];
    if (!current || current.family !== family || current.width + w > columns) {
      rows.push({ family, blocks: [{ block, w }], width: w, height: size.h });
      continue;
    }
    current.blocks.push({ block, w });
    current.width += w;
    current.height = Math.max(current.height, size.h);
  }
  rows.forEach(row => distributeRowWidths(row, columns));
  return rows;
};

const applyAutoLayout = (input: {
  filters: readonly AgentDashboardBlock[];
  others: readonly AgentDashboardBlock[];
  layouts: Map<string, AgentDashboardLayout>;
  columns: number;
  startY: number;
}): void => {
  const { filters, others, layouts, columns, startY } = input;
  const rows = [
    ...groupAutoLayoutRows(filters, columns),
    ...groupAutoLayoutRows(others, columns),
  ];
  let y = startY;
  for (const row of rows) {
    let x = 0;
    for (const { block, w } of row.blocks) {
      layouts.set(block.key, { x, y, w, h: row.height });
      x += w;
    }
    y += row.height;
  }
};


export const resolveDashboardLayout = (
  blocks: readonly AgentDashboardBlock[],
  limits: LayoutLimits = AGENT_APP_PLAN_LIMITS,
  pageIndex = 0,
): ResolveAgentDashboardLayoutResult => {
  const layouts = new Map<string, AgentDashboardLayout>();
  const issues: AgentAppPlanIssue[] = [];
  const columns = limits.gridColumns;

  const explicitBlocks: Array<{ block: AgentDashboardBlock; layout: AgentDashboardLayout; index: number }> = [];
  blocks.forEach((block, index) => {
    if (isAutoLayout(block)) return;
    const layout = block.layout as AgentDashboardLayout;
    layouts.set(block.key, { ...layout });
    explicitBlocks.push({ block, layout, index });
    issues.push(...validateExplicitLayout({ block, layout, blockIndex: index, pageIndex, columns }));
  });

  const autoStartY = explicitBlocks.reduce(
    (max, item) => Math.max(max, item.layout.y + item.layout.h),
    0,
  );
  const autoBlocks = blocks.filter(isAutoLayout);
  applyAutoLayout({
    filters: autoBlocks.filter(block => block.type === "filter"),
    others: autoBlocks.filter(block => block.type !== "filter"),
    layouts,
    columns,
    startY: autoStartY,
  });

  for (let i = 0; i < explicitBlocks.length; i += 1) {
    for (let j = i + 1; j < explicitBlocks.length; j += 1) {
      const current = explicitBlocks[i];
      const other = explicitBlocks[j];
      if (!intersect(current.layout, other.layout)) continue;
      issues.push(createIssue({
        code: "PLAN_DASHBOARD_LAYOUT_OVERLAP",
        path: layoutPath(pageIndex, other.index),
        message: `块 "${other.block.key}" 与块 "${current.block.key}" 的布局重叠`,
        hint: "显式布局不得相交；不指定 layout 时由服务端自动排布。",
        details: {
          blockKey: other.block.key,
          otherBlockKey: current.block.key,
          layout: other.layout,
          otherLayout: current.layout,
        },
      }));
    }
  }

  return { layouts, issues };
};
