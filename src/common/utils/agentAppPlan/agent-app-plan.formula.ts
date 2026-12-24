import {
  resolveNocodeEditorFormulaReferences,
  type NocodeEditorFormulaFieldBinding,
} from "@common/utils/nocodeEditorFormulaReference";
import type {
  AgentAppPlanFormulaPath,
  AgentAppPlanIssue,
} from "./agent-app-plan.types";

export type AgentAppPlanFormulaPlaceholder = {
  raw: string;
  fieldKey: string;
  title: string;
  start: number;
  end: number;
};

export type AgentAppPlanFormulaReferenceKind =
  | "same-form"
  | "cross-form"
  | "unknown-form";

export const getAgentAppPlanFormulaReferenceKind = (
  fieldKey: string,
  knownFormKeys: ReadonlySet<string>,
): AgentAppPlanFormulaReferenceKind => {
  const separatorIndex = fieldKey.indexOf(".");
  if (separatorIndex <= 0) {
    return "same-form";
  }
  return knownFormKeys.has(fieldKey.slice(0, separatorIndex))
    ? "cross-form"
    : "unknown-form";
};

export const parseAgentAppPlanFormulaPlaceholders = (
  expression: string,
  path: string,
): { placeholders: AgentAppPlanFormulaPlaceholder[]; issues: AgentAppPlanIssue[] } => {
  const placeholders: AgentAppPlanFormulaPlaceholder[] = [];
  const issues: AgentAppPlanIssue[] = [];
  let index = 0;
  let quote = "";

  while (index < expression.length) {
    const character = expression[index];
    if (quote) {
      if (character === "\\" && index + 1 < expression.length) {
        index += 2;
        continue;
      }
      if (character === quote) {
        quote = "";
      }
      index += 1;
      continue;
    }

    if (character === "\"" || character === "'") {
      quote = character;
      index += 1;
      continue;
    }

    if (!expression.startsWith("[[", index)) {
      index += 1;
      continue;
    }

    const endIndex = expression.indexOf("]]", index + 2);
    if (endIndex === -1) {
      issues.push({
        severity: "error",
        code: "PLAN_FORMULA_INVALID",
        path,
        message: "公式包含未闭合的字段引用占位符。",
        hint: "字段引用必须使用 [[field:fieldKey,字段标题]] 并闭合。",
      });
      break;
    }

    const raw = expression.slice(index, endIndex + 2);
    const content = expression.slice(index + 2, endIndex);
    const match = /^field:([^,\]\r\n]*),([^\]\r\n]+)$/.exec(content);
    const fieldKey = (match?.[1] || "").trim();
    const title = (match?.[2] || "").trim();
    if (!match || !title) {
      issues.push({
        severity: "error",
        code: "PLAN_FORMULA_INVALID",
        path,
        message: `公式引用 ${raw} 不符合 [[field:fieldKey,字段标题]] 格式。`,
        hint: "字段标题不能为空；跨表单引用在 v1 不支持。",
      });
      index = endIndex + 2;
      continue;
    }

    placeholders.push({ raw, fieldKey, title, start: index, end: endIndex + 2 });
    index = endIndex + 2;
  }

  return { placeholders, issues };
};

export type CompileAgentAppPlanFormulaInput = {
  formKey: string;
  fieldKey: string;
  fieldName: string;
  expression: string;
  path?: AgentAppPlanFormulaPath;
  bindings: NocodeEditorFormulaFieldBinding[];
};

export const compileAgentAppPlanFormula = (
  input: CompileAgentAppPlanFormulaInput,
): { formula?: string; issues: AgentAppPlanIssue[] } => {
  const formulaPath = input.path || "default-formula";
  const result = resolveNocodeEditorFormulaReferences({
    item: {
      itemKey: `${input.formKey}.${input.fieldKey}`,
      target: {
        formKey: input.formKey,
        fieldKey: input.fieldKey,
        fieldName: input.fieldName,
      },
      formulaSettings: [{
        formulaPath,
        formula: input.expression,
      }],
    },
    setting: {
      formulaPath,
      formula: input.expression,
    },
    bindings: input.bindings,
  });

  return {
    ...(result.formula === undefined ? {} : { formula: result.formula }),
    issues: result.issues.map(issue => ({
      severity: "error",
      code: issue.code === "reference_ambiguous" ? "PLAN_REF_AMBIGUOUS" : "PLAN_REF_MISSING",
      path: `${input.formKey}.${input.fieldKey}.formula`,
      message: issue.message,
      hint: "公式字段引用必须指向同一表单内已定义的 fieldKey。",
      details: {
        itemKey: issue.itemKey,
        referenceCode: issue.code,
      },
    })),
  };
};
