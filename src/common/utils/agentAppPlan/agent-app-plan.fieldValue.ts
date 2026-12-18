import { getAgentAppPlanFieldDataType } from "./agent-app-plan.constants";

export type AgentAppPlanFieldValueIssue = { expected: string; actual: string };

const describeActualValue = (value: unknown): string => {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
};

const describeExpectedArray = (subType?: string): string => (
  subType === "daterange" ? "array（[开始, 结束]）" : "array"
);


export const checkAgentAppPlanFieldValue = (
  widgetType: string,
  value: unknown,
): AgentAppPlanFieldValueIssue | null => {
  const dataType = getAgentAppPlanFieldDataType(widgetType);
  if (!dataType) return null;
  const valueType = dataType.valueType || dataType.type;
  switch (valueType) {
    case "string":
      return typeof value === "string"
        ? null
        : { expected: "string", actual: describeActualValue(value) };
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : { expected: "number", actual: describeActualValue(value) };
    case "array": {
      if (!Array.isArray(value)) {
        return { expected: describeExpectedArray(dataType.subType), actual: describeActualValue(value) };
      }
      if (dataType.subType === "daterange" && value.length !== 0 && value.length !== 2) {
        return {
          expected: describeExpectedArray(dataType.subType),
          actual: `array(${value.length})`,
        };
      }
      const idArray = dataType.subType === "related"
        || dataType.subType === "account"
        || dataType.subType === "department";
      if (idArray) {
        const bad = value.find(item => typeof item !== "string" || !item.trim());
        if (bad !== undefined) return { expected: "string[]", actual: JSON.stringify(bad) };
      }
      return null;
    }
    case "object":
      return value && typeof value === "object" && !Array.isArray(value)
        ? null
        : { expected: "object", actual: describeActualValue(value) };
    default:
      return null;
  }
};