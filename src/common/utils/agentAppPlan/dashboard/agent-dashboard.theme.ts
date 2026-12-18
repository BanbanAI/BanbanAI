import type {
  AgentDashboardTheme,
  AgentDashboardThemePreset,
} from "../agent-app-plan.types";

export type AgentDashboardThemeTokens = {
  background?: string;
  surface?: string;
  text?: string;
  titleSize?: number;
};

export const AGENT_DASHBOARD_THEME_COLOR_PATTERN =
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const AGENT_DASHBOARD_THEME_TITLE_SIZE_MIN = 10;
export const AGENT_DASHBOARD_THEME_TITLE_SIZE_MAX = 48;


export const AGENT_DASHBOARD_THEME_PRESET_NAMES = [
  "classic",
  "slate",
  "warm",
] as const satisfies readonly AgentDashboardThemePreset[];

export const AGENT_DASHBOARD_THEME_PRESETS: Record<
  AgentDashboardThemePreset,
  AgentDashboardThemeTokens
> = {
  classic: {},
  slate: {
    background: "#F1F5F9",
    surface: "#FFFFFF",
    text: "#0F172A",
    titleSize: 16,
  },
  warm: {
    background: "#FAF7F2",
    surface: "#FFFDF9",
    text: "#3F3A33",
    titleSize: 16,
  },
};

export const resolveAgentDashboardTheme = (
  theme?: AgentDashboardTheme | null,
): AgentDashboardThemeTokens => {
  if (!theme) return {};
  const preset = theme.preset ? AGENT_DASHBOARD_THEME_PRESETS[theme.preset] : {};
  return {
    ...preset,
    ...(theme.background ? { background: theme.background } : {}),
    ...(theme.surface ? { surface: theme.surface } : {}),
    ...(theme.text ? { text: theme.text } : {}),
    ...(theme.titleSize ? { titleSize: theme.titleSize } : {}),
  };
};

export const isAgentDashboardThemeEmpty = (tokens: AgentDashboardThemeTokens): boolean => (
  !tokens.background && !tokens.surface && !tokens.text && !tokens.titleSize
);

const isThemeColor = (value: unknown): value is string => (
  typeof value === "string" && AGENT_DASHBOARD_THEME_COLOR_PATTERN.test(value)
);


export const readAgentDashboardTheme = (value: unknown): AgentDashboardTheme | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const preset = typeof record.preset === "string"
    && AGENT_DASHBOARD_THEME_PRESET_NAMES.includes(record.preset as AgentDashboardThemePreset)
    ? record.preset as AgentDashboardThemePreset
    : undefined;
  const titleSize = typeof record.titleSize === "number"
    && Number.isInteger(record.titleSize)
    && record.titleSize >= AGENT_DASHBOARD_THEME_TITLE_SIZE_MIN
    && record.titleSize <= AGENT_DASHBOARD_THEME_TITLE_SIZE_MAX
    ? record.titleSize
    : undefined;
  const theme: AgentDashboardTheme = {
    ...(preset ? { preset } : {}),
    ...(isThemeColor(record.background) ? { background: record.background } : {}),
    ...(isThemeColor(record.surface) ? { surface: record.surface } : {}),
    ...(isThemeColor(record.text) ? { text: record.text } : {}),
    ...(titleSize !== undefined ? { titleSize } : {}),
  };
  return Object.keys(theme).length ? theme : null;
};
