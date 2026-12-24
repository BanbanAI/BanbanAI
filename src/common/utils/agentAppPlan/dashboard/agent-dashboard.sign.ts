import md5 from "md5";
import type { WidgetSoul } from "@common/types/project";


export const AGENT_DASHBOARD_BLOCK_SIGN_OPTION = "agent-dashboard-block-sign";

const canonicalize = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter(key => record[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalize(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

export const computeAgentDashboardWidgetSign = (
  widgetType: string,
  options: Record<string, unknown> | undefined,
): string => {
  const rest = { ...(options || {}) };
  delete rest[AGENT_DASHBOARD_BLOCK_SIGN_OPTION];
  return md5(`${widgetType}\n${canonicalize(rest)}`);
};

export const applyAgentDashboardWidgetSign = (widget: WidgetSoul): WidgetSoul => {
  const options = (widget.options || {}) as Record<string, unknown>;
  widget.options = {
    ...options,
    [AGENT_DASHBOARD_BLOCK_SIGN_OPTION]: computeAgentDashboardWidgetSign(String(widget.type || ""), options),
  };
  return widget;
};


export const hasAgentDashboardWidgetManualModification = (widget: WidgetSoul): boolean => {
  const options = (widget.options || {}) as Record<string, unknown>;
  const stored = options[AGENT_DASHBOARD_BLOCK_SIGN_OPTION];
  if (typeof stored !== "string" || !stored) return false;
  return stored !== computeAgentDashboardWidgetSign(String(widget.type || ""), options);
};
