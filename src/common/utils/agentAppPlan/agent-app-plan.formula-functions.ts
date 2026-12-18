export type AgentAppPlanFormulaFunctionGroup = {
  label: string;
  functions: readonly string[];
};


export const AGENT_APP_PLAN_FORMULA_FUNCTION_GROUPS: readonly AgentAppPlanFormulaFunctionGroup[] = [
  {
    label: "聚合与统计",
    functions: [
      "SUM", "AVERAGE", "MAX", "MIN", "LARGE", "SMALL", "PRODUCT", "SUMPRODUCT",
      "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS",
    ],
  },
  {
    label: "数值计算",
    functions: [
      "ABS", "ADD", "CEILING", "FLOOR", "FIXED", "INT", "LOG", "MOD", "POWER",
      "RADIANS", "RAND", "ROUND", "ROUNDDOWN", "SQRT", "SIN", "COS", "TAN", "COT",
    ],
  },
  {
    label: "子表整列",
    functions: [
      "SUMCOLUMN", "AVERAGECOLUMN", "LARGECOLUMN", "SMALLCOLUMN", "CONTAINSCOLUMN", "EQUALCOLUMN",
    ],
  },
  {
    label: "文本",
    functions: [
      "CHAR", "CONCATENATE", "CONTAINS", "EQUAL", "EXACT", "JOIN", "LEFT", "LEN",
      "LOWER", "MID", "REGEXREPLACE", "REPLACE", "REPT", "RIGHT", "RMBFORMAT",
      "SEARCH", "SPLIT", "TEXT", "TRIM", "UNION", "UPPER", "VALUE",
    ],
  },
  {
    label: "日期与时间",
    functions: [
      "DATE", "DATEDELTA", "DATEDIF", "DAY", "DAYS", "DAYS360", "EDATE", "EOMONTH",
      "HOUR", "ISOWEEKNUM", "MINUTE", "MONTH", "NETWORKDAYS", "NOW", "SECOND",
      "TIME", "TIMESTAMP", "TODAY", "WEEKDAY", "WEEKNUM", "WORKDAY", "YEAR",
    ],
  },
  {
    label: "逻辑",
    functions: ["AND", "FALSE", "IF", "IFS", "NOT", "OR", "TRUE", "XOR", "ISEMPTY"],
  },
  {
    label: "其他",
    functions: ["ARRAYGET", "DISTANCE", "INDEX", "TEXTLOCATION", "TEXTPHONE", "UUID"],
  },
];

export const AGENT_APP_PLAN_FORMULA_FUNCTIONS: readonly string[] = Object.freeze(
  AGENT_APP_PLAN_FORMULA_FUNCTION_GROUPS.flatMap(group => group.functions),
);

export const formatAgentAppPlanFormulaFunctionGroups = (): string =>
  AGENT_APP_PLAN_FORMULA_FUNCTION_GROUPS
    .map(group => `${group.label}：${group.functions.join("、")}`)
    .join("；");