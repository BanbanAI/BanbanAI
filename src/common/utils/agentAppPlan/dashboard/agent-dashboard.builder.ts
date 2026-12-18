import type { RuleFunc } from "@common/types/nocode";
import type { WidgetSoul } from "@common/types/project";
import { AGENT_APP_PLAN_LIMITS } from "../agent-app-plan.constants";
import type {
  AgentAppPlanIssue,
  AgentAppPlanLimits,
  AgentDashboardBlockType,
  AgentDashboardFilterBlock,
  AgentDashboardFilterTarget,
  AgentDashboardLayout,
  NormalizedAgentDashboardBlock,
} from "../agent-app-plan.types";
import { resolveDashboardLayout } from "./agent-dashboard.layout";
import type { AgentDashboardThemeTokens } from "./agent-dashboard.theme";
import {
  AgentDashboardBuildError,
  buildAgentDashboardWidget,
  resolveAgentDashboardFilterFunc,
  type AgentDashboardFieldBinding,
  type AgentDashboardFieldRef,
  type AgentDashboardLinkage,
  type AgentDashboardRefResolver,
} from "./agent-dashboard.widgetFactory";
import { flattenAgentDashboardBlocks } from "./agent-dashboard.pageBlocks";

export type AgentDashboardFormContext = {
  name?: string;
  fields?: AgentDashboardFieldBinding[];
  
  recordRef?: AgentDashboardFieldRef;
};

export type BuildAgentDashboardPageInput = {
  blocks: readonly NormalizedAgentDashboardBlock[];
  resolver: AgentDashboardRefResolver;
  
  formContexts?: Record<string, AgentDashboardFormContext>;
  limits?: Pick<AgentAppPlanLimits, "gridColumns">;
  pageIndex?: number;
  
  pageTemplate?: "home" | "dashboard";
  
  theme?: AgentDashboardThemeTokens;
};

export type BuildAgentDashboardPageResult = {
  widgets: WidgetSoul[];
  layouts: Map<string, AgentDashboardLayout>;
  issues: AgentAppPlanIssue[];
};

const LINKABLE_BLOCK_TYPES: ReadonlySet<AgentDashboardBlockType> = new Set([
  "metric",
  "trend",
  "chart",
  "table",
  "pivot",
]);

const requireLayout = (
  layouts: Map<string, AgentDashboardLayout>,
  blockKey: string,
): AgentDashboardLayout => {
  const layout = layouts.get(blockKey);
  if (!layout) {
    throw new Error(`dashboard block has no layout: ${blockKey}`);
  }
  return layout;
};


const resolveFillRemainingHeightBlock = (
  blocks: readonly NormalizedAgentDashboardBlock[],
  layouts: Map<string, AgentDashboardLayout>,
  columns: number,
): string | undefined => {
  let maxBottom = 0;
  for (const block of blocks) {
    const layout = layouts.get(block.key);
    if (layout && layout.y + layout.h > maxBottom) maxBottom = layout.y + layout.h;
  }
  let blockKey: string | undefined;
  for (const block of blocks) {
    const layout = layouts.get(block.key);
    if (!layout) continue;
    if (
      (block.type === "table" || block.type === "pivot")
      && layout.w === columns
      && layout.y + layout.h === maxBottom
    ) {
      blockKey = block.key;
    }
  }
  return blockKey;
};

const resolveTargetBlock = (
  block: AgentDashboardFilterBlock,
  target: AgentDashboardFilterTarget,
  blocksByKey: Map<string, NormalizedAgentDashboardBlock>,
): { block: NormalizedAgentDashboardBlock; formKey: string } => {
  const targetBlock = blocksByKey.get(target.blockKey);
  if (!targetBlock) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
      `筛选块 "${block.key}" 的联动目标不存在: ${target.blockKey}`,
      { blockKey: block.key, targetBlockKey: target.blockKey },
    );
  }
  if (!LINKABLE_BLOCK_TYPES.has(targetBlock.type)) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FILTER_TARGET_UNSUPPORTED",
      `筛选块 "${block.key}" 不能联动到 ${targetBlock.type} 块: ${target.blockKey}`,
      { blockKey: block.key, targetBlockKey: target.blockKey, targetType: targetBlock.type },
    );
  }
  if (!targetBlock.formKey) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FILTER_TARGET_UNSUPPORTED",
      `筛选块 "${block.key}" 的联动目标缺少 formKey: ${target.blockKey}`,
      { blockKey: block.key, targetBlockKey: target.blockKey },
    );
  }
  return { block: targetBlock, formKey: targetBlock.formKey };
};


const resolveFilterLinkage = (input: {
  block: AgentDashboardFilterBlock;
  blocksByKey: Map<string, NormalizedAgentDashboardBlock>;
  uidByBlockKey: Map<string, string>;
  resolver: AgentDashboardRefResolver;
}): AgentDashboardLinkage => {
  const { block, blocksByKey, uidByBlockKey, resolver } = input;
  if (!block.targets?.length) {
    throw new AgentDashboardBuildError(
      "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
      `筛选块缺少联动目标: ${block.key}`,
      { blockKey: block.key },
    );
  }

  const targetUids: string[] = [];
  const linkageFields: Record<string, string[]> = {};
  let filterFunc: RuleFunc | undefined;
  let sourceFieldRef: AgentDashboardFieldRef | undefined;
  for (const target of block.targets) {
    const resolvedTarget = resolveTargetBlock(block, target, blocksByKey);
    const targetBlock = resolvedTarget.block;
    const targetUid = uidByBlockKey.get(targetBlock.key);
    if (!targetUid) {
      throw new AgentDashboardBuildError(
        "PLAN_DASHBOARD_FILTER_TARGET_NOT_FOUND",
        `筛选块 "${block.key}" 的联动目标尚未生成: ${target.blockKey}`,
        { blockKey: block.key, targetBlockKey: target.blockKey },
      );
    }
    const fieldKey = target.fieldKey || block.fieldKey;
    const fieldRef = resolver.resolveField(resolvedTarget.formKey, fieldKey);
    if (!fieldRef) {
      throw new AgentDashboardBuildError(
        "PLAN_DASHBOARD_FILTER_FIELD_NOT_ON_TARGET",
        `目标块 "${target.blockKey}" 的表单 ${resolvedTarget.formKey} 不存在字段 ${fieldKey}`,
        { blockKey: block.key, targetBlockKey: target.blockKey, fieldKey },
      );
    }
    
    filterFunc = filterFunc ?? resolveAgentDashboardFilterFunc(block.control, fieldRef.widgetType);
    sourceFieldRef = sourceFieldRef ?? fieldRef;
    targetUids.push(targetUid);
    const fieldsOfUid = linkageFields[fieldRef.fieldUID]
      || (linkageFields[fieldRef.fieldUID] = []);
    fieldsOfUid.push(targetUid);
  }

  return {
    targetUids,
    linkageFields,
    filterFunc,
    ...(sourceFieldRef ? { fieldRef: sourceFieldRef } : {}),
  };
};


export const buildAgentDashboardPage = (
  input: BuildAgentDashboardPageInput,
): BuildAgentDashboardPageResult => {
  const { blocks, resolver } = input;
  const limits = input.limits ?? AGENT_APP_PLAN_LIMITS;
  const pageIndex = input.pageIndex ?? 0;
  const layouts = new Map<string, AgentDashboardLayout>();
  const issues: AgentAppPlanIssue[] = [];
  const blocksByKey = new Map(
    flattenAgentDashboardBlocks(blocks).map(block => [block.key, block] as const),
  );
  const uidByBlockKey = new Map<string, string>();

  
  function buildBlock(
    block: NormalizedAgentDashboardBlock,
    layout: AgentDashboardLayout,
    fillRemainingHeight = false,
  ): WidgetSoul {
    const context = block.formKey ? input.formContexts?.[block.formKey] : undefined;
    const children = block.type === "group" ? buildContainer(block.blocks) : undefined;
    const widget = buildAgentDashboardWidget({
      block,
      layout,
      resolver,
      ...(fillRemainingHeight ? { fillRemainingHeight: true } : {}),
      ...(input.theme ? { theme: input.theme } : {}),
      ...(context?.name ? { formName: context.name } : {}),
      ...(context?.fields?.length ? { formFields: context.fields } : {}),
      ...(context?.recordRef ? { recordRef: context.recordRef } : {}),
      ...(children?.length ? { children } : {}),
    });
    uidByBlockKey.set(block.key, widget.uid as string);
    return widget;
  }

  function buildContainer(
    containerBlocks: readonly NormalizedAgentDashboardBlock[],
    fillRemainingHeight = false,
  ): WidgetSoul[] {
    const resolved = resolveDashboardLayout(containerBlocks, limits, pageIndex);
    issues.push(...resolved.issues);
    for (const [key, layout] of resolved.layouts) layouts.set(key, layout);
    const fillBlockKey = fillRemainingHeight
      ? resolveFillRemainingHeightBlock(containerBlocks, resolved.layouts, limits.gridColumns)
      : undefined;
    const containerWidgets: WidgetSoul[] = new Array(containerBlocks.length);
    containerBlocks.forEach((block, index) => {
      if (block.type === "filter") return;
      containerWidgets[index] = buildBlock(
        block,
        requireLayout(resolved.layouts, block.key),
        block.key === fillBlockKey,
      );
    });
    return containerWidgets;
  }

  
  const widgets = buildContainer(blocks, true);

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block.type !== "filter") continue;
    widgets[index] = buildAgentDashboardWidget({
      block,
      layout: requireLayout(layouts, block.key),
      resolver,
      linkage: resolveFilterLinkage({ block, blocksByKey, uidByBlockKey, resolver }),
      ...(input.theme ? { theme: input.theme } : {}),
    });
  }

  const pageTemplate = input.pageTemplate;
  if (pageTemplate) {
    const mark = (list: WidgetSoul[]) => {
      for (const widget of list) {
        if (widget?.aiBlueprintBinding) widget.aiBlueprintBinding.pageTemplate = pageTemplate;
        mark(widget.widgets || []);
      }
    };
    mark(widgets);
  }

  return { widgets, layouts, issues };
};
