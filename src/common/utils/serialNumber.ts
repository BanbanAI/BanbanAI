import { unique } from "./unique";

export type SerialNumberCountingRuleValue = {
  digitLength: number;
  digitFixed: boolean;
  resetCycle: "none" | "daily" | "weekly" | "monthly" | "yearly";
  startValue: number;
  resetOnSubmit?: boolean;
};

export type SerialNumberRule =
  | { id?: string; type: "counting"; value: SerialNumberCountingRuleValue }
  | { id?: string; type: "prefix"; value: string }
  | { id?: string; type: "date"; value: { optionalFormat: string; customFormat?: string } }
  | { id?: string; type: "field"; value: string };


export const createDefaultSerialNumberRules = (): SerialNumberRule[] => ([
  {
    id: unique(),
    type: "counting",
    value: {
      digitLength: 5,
      digitFixed: false,
      resetCycle: "none",
      startValue: 1,
    },
  },
]);


export const resolveSerialNumberRules = (rules: unknown): SerialNumberRule[] => {
  const normalized = Array.isArray(rules)
    ? rules.filter((rule): rule is SerialNumberRule => Boolean(rule) && typeof rule === "object")
    : [];
  if (!normalized.length) {
    return createDefaultSerialNumberRules();
  }
  if (normalized.some(rule => rule.type === "counting")) {
    return normalized;
  }
  return [...normalized, ...createDefaultSerialNumberRules()];
};

export const findSerialNumberCountingRule = (rules: SerialNumberRule[]) => (
  rules.find((rule): rule is Extract<SerialNumberRule, { type: "counting" }> => rule.type === "counting")
);
