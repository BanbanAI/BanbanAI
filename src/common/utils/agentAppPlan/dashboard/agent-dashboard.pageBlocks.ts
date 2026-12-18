import type {
  AgentDashboardBlock,
  AgentDashboardBlockType,
} from "../agent-app-plan.types";


export const AGENT_HOME_PAGE_BLOCK_TYPES: readonly AgentDashboardBlockType[] = [
  "metric",
  "table",
  "text",
  "quick-entry",
];


export const AGENT_HOME_RENDER_BLOCK_TYPES: readonly AgentDashboardBlockType[] = [
  "metric",
  "table",
  "text",
];

export const AGENT_QUICK_ENTRY_FALLBACK_REASON = "平台暂无可渲染的快捷入口组件";

export type AgentDashboardBlockDegradation = {
  blockKey: string;
  requestedType: "quick-entry";
  fallbackType: "text";
  reason: string;
  labels: string[];
};

type DeformableBlock = AgentDashboardBlock & { widgetUid?: string };

export const isAgentHomeBlockPage = (page: {
  template: string;
  blocks?: readonly unknown[];
}): boolean => page.template === "home" && !!page.blocks?.length;

export const isAgentBlockPage = (page: {
  template: string;
  blocks?: readonly unknown[];
}): boolean => page.template === "dashboard" || isAgentHomeBlockPage(page);

const buildQuickEntryContent = (
  block: Extract<AgentDashboardBlock, { type: "quick-entry" }>,
): string => {
  const labels = block.items
    .map(item => item.label.trim())
    .filter(Boolean);
  return `快捷入口：${labels.join("、")}`;
};


export const degradeAgentDashboardBlocks = <T extends DeformableBlock>(
  blocks: readonly T[],
): { blocks: T[]; degradations: AgentDashboardBlockDegradation[] } => {
  const degradations: AgentDashboardBlockDegradation[] = [];
  const result = blocks.map(block => {
    if (block.type !== "quick-entry") return block;
    const { items, ...rest } = block;
    degradations.push({
      blockKey: block.key,
      requestedType: "quick-entry",
      fallbackType: "text",
      reason: AGENT_QUICK_ENTRY_FALLBACK_REASON,
      labels: items.map(item => item.label),
    });
    return {
      ...rest,
      type: "text",
      content: buildQuickEntryContent(block),
    } as unknown as T;
  });
  return { blocks: result, degradations };
};

export const isAgentHomeRenderBlockType = (type: AgentDashboardBlockType): boolean => (
  AGENT_HOME_RENDER_BLOCK_TYPES.includes(type)
);


export const flattenAgentDashboardBlocks = <Block extends AgentDashboardBlock>(
  blocks: readonly Block[],
): Block[] => blocks.flatMap(block => (
  block.type === "group"
    
    ? [block, ...flattenAgentDashboardBlocks(block.blocks) as Block[]]
    : [block]
));
