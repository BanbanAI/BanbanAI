import { AGENT_APP_PLAN_LIMITS } from "../agent-app-plan.constants";
import type {
  AgentAppPlanPage,
  AgentDashboardBlock,
  AgentDashboardLayout,
  AgentDashboardTheme,
} from "../agent-app-plan.types";
import { resolveDashboardLayout } from "./agent-dashboard.layout";
import {
  isAgentDashboardThemeEmpty,
  resolveAgentDashboardTheme,
  type AgentDashboardThemeTokens,
} from "./agent-dashboard.theme";


export const AGENT_DASHBOARD_VISUAL_CANVAS_WIDTH = 1280;

const MAX_VISUAL_DIFF_ENTRIES = 200;

export type AgentDashboardVisualStyle = {
  background?: string;
  textColor?: string;
  titleSize?: number;
};

export type AgentDashboardVisualBlock = {
  
  path: string;
  key: string;
  type: AgentDashboardBlock["type"];
  title: string | null;
  
  layout: AgentDashboardLayout;
  depth: number;
  parentPath?: string;
  style: AgentDashboardVisualStyle;
  content: Record<string, unknown>;
};

export type AgentDashboardVisualTheme = AgentDashboardThemeTokens & {
  preset?: AgentDashboardTheme["preset"];
};

export type AgentDashboardVisualPage = {
  pageKey: string;
  name: string;
  template: AgentAppPlanPage["template"];
  theme: AgentDashboardVisualTheme;
  canvas: { columns: number; width: number };
  blocks: AgentDashboardVisualBlock[];
};

export type AgentAppVisualSnapshot = {
  pages: AgentDashboardVisualPage[];
  summary: {
    pageCount: number;
    blockCount: number;
    themedPageCount: number;
  };
};

export type AgentDashboardVisualChangeKind =
  | "added"
  | "removed"
  | "type"
  | "layout"
  | "style"
  | "title"
  | "content";

export type AgentDashboardVisualBlockChange = {
  path: string;
  key: string;
  type: string;
  kinds: AgentDashboardVisualChangeKind[];
  before?: AgentDashboardVisualBlock;
  after?: AgentDashboardVisualBlock;
  layout?: { moved: boolean; resized: boolean };
};

export type AgentDashboardVisualPageDiff = {
  pageKey: string;
  name: string;
  status: "added" | "removed" | "changed" | "unchanged";
  theme?: { before: AgentDashboardVisualTheme; after: AgentDashboardVisualTheme };
  added: AgentDashboardVisualBlock[];
  removed: AgentDashboardVisualBlock[];
  changed: AgentDashboardVisualBlockChange[];
  truncated?: boolean;
};

export type AgentAppVisualDiff = {
  identical: boolean;
  
  score: number;
  summary: {
    pages: {
      before: number;
      after: number;
      added: number;
      removed: number;
      changed: number;
      unchanged: number;
    };
    blocks: {
      before: number;
      after: number;
      added: number;
      removed: number;
      changed: number;
    };
  };
  pages: AgentDashboardVisualPageDiff[];
  truncated?: boolean;
};

const stableJson = (value: unknown): string => JSON.stringify(value ?? null);

const isSame = (left: unknown, right: unknown): boolean => (
  stableJson(left) === stableJson(right)
);

const readThemePreset = (theme?: AgentDashboardTheme | null): AgentDashboardTheme["preset"] => (
  theme?.preset
);

const buildVisualTheme = (
  page: AgentAppPlanPage,
): AgentDashboardVisualTheme => {
  const tokens = resolveAgentDashboardTheme(page.theme);
  return {
    ...(readThemePreset(page.theme) ? { preset: readThemePreset(page.theme) } : {}),
    ...tokens,
  };
};

const buildBlockStyle = (
  block: AgentDashboardBlock,
  tokens: AgentDashboardThemeTokens,
): AgentDashboardVisualStyle => {
  const style: AgentDashboardVisualStyle = {};
  if (tokens.surface) style.background = tokens.surface;
  if (block.type === "text") {
    if (tokens.text) style.textColor = tokens.text;
    return style;
  }
  if (block.type === "section") {
    if (tokens.text) style.textColor = tokens.text;
    style.titleSize = tokens.titleSize ?? 24;
    return style;
  }
  if (tokens.text) style.textColor = tokens.text;
  
  if (block.type !== "filter" && tokens.titleSize) style.titleSize = tokens.titleSize;
  return style;
};

const buildBlockContent = (block: AgentDashboardBlock): Record<string, unknown> => {
  switch (block.type) {
    case "metric":
      return {
        fieldKey: block.value.fieldKey ?? null,
        aggregate: block.value.aggregate,
        format: block.format ?? block.value.format ?? "number",
        currencyCode: block.currencyCode ?? block.value.currencyCode ?? null,
      };
    case "chart":
      return {
        chart: block.chart,
        dimensions: block.dimensions.map(dimension => ({
          fieldKey: dimension.fieldKey,
          bucket: dimension.bucket ?? null,
        })),
        measures: block.measures.map(measure => ({
          fieldKey: measure.fieldKey ?? null,
          aggregate: measure.aggregate,
          label: measure.label ?? null,
        })),
        seriesBy: block.seriesBy ?? null,
        stack: Boolean(block.stack),
        sort: block.sort ? { ...block.sort } : null,
        limit: block.limit ?? null,
        showLegend: block.showLegend ?? null,
        showLabel: block.showLabel ?? null,
      };
    case "table":
      return {
        formKey: block.formKey,
        fields: [...(block.fields || [])],
        viewKey: block.viewKey ?? null,
        sort: (block.sort || []).map(item => ({ ...item })),
        limit: block.limit ?? null,
        showIndex: block.showIndex ?? null,
        exportable: block.exportable ?? null,
      };
    case "filter":
      return {
        fieldKey: block.fieldKey,
        control: block.control,
        targets: block.targets.map(target => ({
          blockKey: target.blockKey,
          fieldKey: target.fieldKey ?? null,
        })),
        defaultValue: block.defaultValue ?? null,
      };
    case "text":
      return { content: block.content, align: block.align ?? null };
    case "section":
      return { title: block.title };
    case "group":
      return {};
    case "trend":
      return {
        fieldKey: block.value.fieldKey ?? null,
        aggregate: block.value.aggregate,
        format: block.format ?? block.value.format ?? "number",
      };
    case "pivot":
      return {
        rows: block.rows.map(row => row.fieldKey),
        columns: block.columns.map(column => column.fieldKey),
        indicators: block.indicators.map(indicator => ({
          fieldKey: indicator.fieldKey ?? null,
          aggregate: indicator.aggregate,
        })),
      };
    case "quick-entry":
      return {
        items: block.items.map(item => ({
          label: item.label,
          formKey: item.formKey ?? null,
        })),
      };
    default:
      return {};
  }
};

const fallbackLayout: AgentDashboardLayout = { x: 0, y: 0, w: 0, h: 0 };

const resolveLayoutMap = (
  blocks: readonly AgentDashboardBlock[],
): Map<string, AgentDashboardLayout> => (
  resolveDashboardLayout(blocks, AGENT_APP_PLAN_LIMITS).layouts
);

const collectVisualBlocks = (input: {
  blocks: readonly AgentDashboardBlock[];
  tokens: AgentDashboardThemeTokens;
  parentPath?: string;
  depth: number;
  target: AgentDashboardVisualBlock[];
}): void => {
  const { blocks, tokens, parentPath, depth, target } = input;
  const layouts = resolveLayoutMap(blocks);
  for (const block of blocks) {
    const path = parentPath ? `${parentPath}/${block.key}` : block.key;
    target.push({
      path,
      key: block.key,
      type: block.type,
      title: block.title ?? null,
      layout: layouts.get(block.key) || (
        block.layout && block.layout !== "auto" ? { ...block.layout } : { ...fallbackLayout }
      ),
      depth,
      ...(parentPath ? { parentPath } : {}),
      style: buildBlockStyle(block, tokens),
      content: buildBlockContent(block),
    });
    if (block.type === "group") {
      collectVisualBlocks({
        blocks: block.blocks,
        tokens,
        parentPath: path,
        depth: depth + 1,
        target,
      });
    }
  }
};

const buildVisualPage = (page: AgentAppPlanPage): AgentDashboardVisualPage => {
  const tokens = resolveAgentDashboardTheme(page.theme);
  const blocks: AgentDashboardVisualBlock[] = [];
  collectVisualBlocks({
    blocks: page.blocks || [],
    tokens,
    depth: 0,
    target: blocks,
  });
  return {
    pageKey: page.key,
    name: page.name,
    template: page.template,
    theme: buildVisualTheme(page),
    canvas: {
      columns: AGENT_APP_PLAN_LIMITS.gridColumns,
      width: AGENT_DASHBOARD_VISUAL_CANVAS_WIDTH,
    },
    blocks,
  };
};

const isVisualPage = (page: AgentAppPlanPage): boolean => (
  page.template === "dashboard" || (page.template === "home" && Boolean(page.blocks?.length))
);

export const buildAgentDashboardVisualSnapshot = (
  pages: readonly AgentAppPlanPage[],
): AgentAppVisualSnapshot => {
  const visualPages = pages.filter(isVisualPage).map(buildVisualPage);
  return {
    pages: visualPages,
    summary: {
      pageCount: visualPages.length,
      blockCount: visualPages.reduce((total, page) => total + page.blocks.length, 0),
      themedPageCount: visualPages.filter(page => !isAgentDashboardThemeEmpty(page.theme)).length,
    },
  };
};

const diffBlock = (
  before: AgentDashboardVisualBlock,
  after: AgentDashboardVisualBlock,
): AgentDashboardVisualBlockChange | null => {
  const kinds: AgentDashboardVisualChangeKind[] = [];
  const moved = before.layout.x !== after.layout.x || before.layout.y !== after.layout.y;
  const resized = before.layout.w !== after.layout.w || before.layout.h !== after.layout.h;
  if (before.type !== after.type) kinds.push("type");
  if (moved || resized) kinds.push("layout");
  if (!isSame(before.style, after.style)) kinds.push("style");
  if (!isSame(before.title, after.title)) kinds.push("title");
  if (!isSame(before.content, after.content)) kinds.push("content");
  if (!kinds.length) return null;
  return {
    path: before.path,
    key: before.key,
    type: after.type,
    kinds,
    before,
    after,
    ...(moved || resized ? { layout: { moved, resized } } : {}),
  };
};

const diffPage = (
  before: AgentDashboardVisualPage | undefined,
  after: AgentDashboardVisualPage | undefined,
  budget: { remaining: number },
): AgentDashboardVisualPageDiff => {
  if (!before && after) {
    const added: AgentDashboardVisualBlock[] = [];
    let truncated = false;
    for (const block of after.blocks) {
      if (budget.remaining <= 0) {
        truncated = true;
        break;
      }
      budget.remaining -= 1;
      added.push(block);
    }
    return {
      pageKey: after.pageKey,
      name: after.name,
      status: "added",
      added,
      removed: [],
      changed: [],
      ...(truncated ? { truncated } : {}),
    };
  }
  if (before && !after) {
    const removed: AgentDashboardVisualBlock[] = [];
    let truncated = false;
    for (const block of before.blocks) {
      if (budget.remaining <= 0) {
        truncated = true;
        break;
      }
      budget.remaining -= 1;
      removed.push(block);
    }
    return {
      pageKey: before.pageKey,
      name: before.name,
      status: "removed",
      added: [],
      removed,
      changed: [],
      ...(truncated ? { truncated } : {}),
    };
  }
  const base = before as AgentDashboardVisualPage;
  const next = after as AgentDashboardVisualPage;
  const beforeByPath = new Map(base.blocks.map(block => [block.path, block] as const));
  const afterByPath = new Map(next.blocks.map(block => [block.path, block] as const));
  const added: AgentDashboardVisualBlock[] = [];
  const removed: AgentDashboardVisualBlock[] = [];
  const changed: AgentDashboardVisualBlockChange[] = [];
  let truncated = false;
  for (const block of next.blocks) {
    if (beforeByPath.has(block.path)) continue;
    if (budget.remaining <= 0) {
      truncated = true;
      break;
    }
    budget.remaining -= 1;
    added.push(block);
  }
  for (const block of base.blocks) {
    if (afterByPath.has(block.path)) continue;
    if (budget.remaining <= 0) {
      truncated = true;
      break;
    }
    budget.remaining -= 1;
    removed.push(block);
  }
  for (const block of base.blocks) {
    const nextBlock = afterByPath.get(block.path);
    if (!nextBlock) continue;
    const change = diffBlock(block, nextBlock);
    if (!change) continue;
    if (budget.remaining <= 0) {
      truncated = true;
      break;
    }
    budget.remaining -= 1;
    changed.push(change);
  }
  const themeChanged = !isSame(base.theme, next.theme);
  return {
    pageKey: next.pageKey,
    name: next.name,
    status: added.length || removed.length || changed.length || themeChanged
      ? "changed"
      : "unchanged",
    ...(themeChanged ? { theme: { before: base.theme, after: next.theme } } : {}),
    added,
    removed,
    changed,
    ...(truncated ? { truncated } : {}),
  };
};

export const diffAgentDashboardVisualSnapshots = (
  before: AgentAppVisualSnapshot,
  after: AgentAppVisualSnapshot,
): AgentAppVisualDiff => {
  const beforeByKey = new Map(before.pages.map(page => [page.pageKey, page] as const));
  const afterByKey = new Map(after.pages.map(page => [page.pageKey, page] as const));
  const budget = { remaining: MAX_VISUAL_DIFF_ENTRIES };
  const pageDiffs: AgentDashboardVisualPageDiff[] = [];
  for (const page of before.pages) {
    pageDiffs.push(diffPage(page, afterByKey.get(page.pageKey), budget));
  }
  for (const page of after.pages) {
    if (beforeByKey.has(page.pageKey)) continue;
    pageDiffs.push(diffPage(undefined, page, budget));
  }
  const summary = pageDiffs.reduce((result, page) => {
    result.pages.added += page.status === "added" ? 1 : 0;
    result.pages.removed += page.status === "removed" ? 1 : 0;
    result.pages.changed += page.status === "changed" ? 1 : 0;
    result.pages.unchanged += page.status === "unchanged" ? 1 : 0;
    result.blocks.added += page.added.length;
    result.blocks.removed += page.removed.length;
    result.blocks.changed += page.changed.length;
    return result;
  }, {
    pages: {
      before: before.pages.length,
      after: after.pages.length,
      added: 0,
      removed: 0,
      changed: 0,
      unchanged: 0,
    },
    blocks: {
      before: before.summary.blockCount,
      after: after.summary.blockCount,
      added: 0,
      removed: 0,
      changed: 0,
    },
  });
  const changedWeight = summary.pages.added
    + summary.pages.removed
    + summary.pages.changed
    + summary.blocks.added
    + summary.blocks.removed
    + summary.blocks.changed;
  const totalWeight = Math.max(
    before.summary.blockCount,
    after.summary.blockCount,
    1,
  ) + Math.max(before.pages.length, after.pages.length, 1);
  const score = Math.max(0, Math.min(1, Math.round((1 - changedWeight / totalWeight) * 1000) / 1000));
  return {
    identical: changedWeight === 0,
    score,
    summary,
    pages: pageDiffs,
    ...(pageDiffs.some(page => page.truncated) ? { truncated: true } : {}),
  };
};
