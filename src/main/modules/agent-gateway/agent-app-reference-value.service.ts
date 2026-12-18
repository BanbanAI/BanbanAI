import { Injectable } from "@nestjs/common";
import type { Field } from "@common/types/project";
import {
  checkAgentAppPlanFieldValue,
  getAgentAppPlanFieldDataType,
  getAgentAppPlanWidgetTypeByDataType,
} from "@common/utils/agentAppPlan";
import { readDateRangeBounds } from "@common/utils/dateRange";
import { AgentGatewayError } from "./agent-gateway.error";
import { OrganizeCacheService } from "../workbench/organize-cache.service";

export type AgentReferenceFieldKind = "member" | "department" | "related" | "shape";

export type AgentReferenceNormalizeContext = {
  errorCode: "WRITE_PAYLOAD_INVALID";
  fieldKey: string;
  fieldName?: string;
  
  details?: Record<string, unknown>;
};

const MEMBER_WIDGET_TYPE = "widget.form.memberSelect";
const DEPARTMENT_WIDGET_TYPE = "widget.form.departmentSelect";
const RELATED_WIDGET_TYPE = "widget.form.relatedData";
const SWITCH_WIDGET_TYPE = "widget.form.switch";
const DATE_RANGE_WIDGET_TYPE = "widget.form.dateRangePicker";
export const ATTACHMENT_WIDGET_TYPES = new Set<string>([
  "widget.form.file-uploader",
  "widget.form.image-uploader",
  "widget.form.uploader",
]);
const RELATED_RECORD_ID_PATTERN = /^[a-z0-9]{12,32}$/i;

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

export const resolveFieldWidgetType = (field: Field): string => (
  normalizeText(field.meta?.extra?.widgetType)
  || getAgentAppPlanWidgetTypeByDataType(String(field.type || ""), field.meta?.subType)
  || ""
);

@Injectable()
export class AgentAppReferenceValueService {
  constructor(private readonly organizeCache: OrganizeCacheService) {}

  async normalizeFieldValue(
    field: Field,
    value: unknown,
    context: AgentReferenceNormalizeContext,
  ): Promise<unknown> {
    if (value === undefined || value === null) return value;
    const widgetType = resolveFieldWidgetType(field);
    if (!widgetType) return value;
    if (widgetType === MEMBER_WIDGET_TYPE) {
      return await this.normalizeMemberValue(value, context);
    }
    if (widgetType === DEPARTMENT_WIDGET_TYPE) {
      return await this.normalizeDepartmentValue(value, context);
    }
    if (widgetType === RELATED_WIDGET_TYPE) {
      return this.normalizeRelatedValue(value, context);
    }
    if (widgetType === SWITCH_WIDGET_TYPE && typeof value === "boolean") {
      return value;
    }
    if (widgetType === DATE_RANGE_WIDGET_TYPE) {
      const range = readDateRangeBounds(value);
      if (range) return this.assertShape(widgetType, range, context);
    }
    if (ATTACHMENT_WIDGET_TYPES.has(widgetType)) {
      return this.normalizeAttachmentValue(value, context, widgetType);
    }
    if (getAgentAppPlanFieldDataType(widgetType)?.type === "number"
      && typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
    return this.assertShape(widgetType, value, context);
  }

  
  async findUnresolvedReferences(
    field: Field,
    value: unknown,
  ): Promise<{ kind: AgentReferenceFieldKind; values: string[] } | null> {
    return await this.findUnresolvedReferencesByWidgetType(resolveFieldWidgetType(field), value);
  }

  async findUnresolvedReferencesByWidgetType(
    widgetType: string,
    value: unknown,
  ): Promise<{ kind: AgentReferenceFieldKind; values: string[] } | null> {
    if (!widgetType) return null;
    if (widgetType === MEMBER_WIDGET_TYPE) {
      const unresolved = await this.findUnresolvedMembers(this.readTokens(value));
      return unresolved.length ? { kind: "member", values: unresolved } : null;
    }
    if (widgetType === DEPARTMENT_WIDGET_TYPE) {
      const unresolved = await this.findUnresolvedDepartments(this.readTokens(value));
      return unresolved.length ? { kind: "department", values: unresolved } : null;
    }
    if (widgetType === RELATED_WIDGET_TYPE) {
      const unresolved = this.readTokens(value).filter(token => !RELATED_RECORD_ID_PATTERN.test(token));
      return unresolved.length ? { kind: "related", values: unresolved } : null;
    }
    return null;
  }

  private assertShape(
    widgetType: string,
    value: unknown,
    context: AgentReferenceNormalizeContext,
  ): unknown {
    const issue = checkAgentAppPlanFieldValue(widgetType, value);
    if (!issue) return value;
    throw this.payloadError(
      context,
      `字段 ${this.describeField(context)} 的值类型不符合 ${widgetType}：期望 ${issue.expected}，实际 ${issue.actual}。`,
      { expected: issue.expected, actual: issue.actual, widgetType },
    );
  }

  private normalizeAttachmentValue(
    value: unknown,
    context: AgentReferenceNormalizeContext,
    widgetType: string,
  ): Array<Record<string, unknown>> {
    const items = Array.isArray(value) ? value : [value];
    return items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw this.payloadError(
          context,
          `字段 ${this.describeField(context)} 的附件值必须是 upload_attachment 返回对象的数组（含 url），不接受文件名字符串。`,
          { widgetType, expected: "array<{url};name/size/md5 可选>" },
        );
      }
      const record = item as Record<string, unknown>;
      const url = normalizeText(record.url);
      if (!url) {
        throw this.payloadError(
          context,
          `字段 ${this.describeField(context)} 的附件对象缺少 url。`,
          { widgetType, expected: "array<{url};name/size/md5 可选>" },
        );
      }
      return { ...record, url };
    });
  }

  private async normalizeMemberValue(
    value: unknown,
    context: AgentReferenceNormalizeContext,
  ): Promise<string[]> {
    const tokens = this.readTokens(value);
    const ids: string[] = [];
    for (const token of tokens) {
      const direct = await this.organizeCache.getUserById(token)
        || await this.organizeCache.getUserByAccount(token);
      if (direct) {
        ids.push(direct.id);
        continue;
      }
      const hits = (await this.organizeCache.getAllUsers())
        .filter(user => user.realname === token || user.user === token);
      if (hits.length === 1) {
        ids.push(hits[0].id);
        continue;
      }
      if (hits.length > 1) {
        throw new AgentGatewayError(
          "AMBIGUOUS_REFERENCE",
          `字段 ${this.describeField(context)} 的成员「${token}」匹配到 ${hits.length} 个账号，无法自动选择。`,
          {
            details: {
              ...context.details,
              fieldKey: context.fieldKey,
              fieldName: context.fieldName,
              token,
              candidates: hits.map(user => ({ id: user.id, name: user.realname, account: user.user })),
            },
          },
        );
      }
      throw this.payloadError(
        context,
        `字段 ${this.describeField(context)} 的成员值「${token}」不是有效账号。`,
        {
          expected: "userId 数组",
          actual: token,
          hint: "成员字段请传 search_org_members 返回的 id（或唯一账号/姓名）；"
            + "部门 ID、记录 UUID、团队成员子表行 ID 都不可用。",
        },
      );
    }
    return Array.from(new Set(ids));
  }

  private async normalizeDepartmentValue(
    value: unknown,
    context: AgentReferenceNormalizeContext,
  ): Promise<string[]> {
    const tokens = this.readTokens(value);
    const ids: string[] = [];
    for (const token of tokens) {
      const direct = await this.organizeCache.getDepartmentById(token);
      if (direct) {
        ids.push(direct.id);
        continue;
      }
      const hits = (await this.organizeCache.getAllDepartments())
        .filter(department => department.name === token);
      if (hits.length === 1) {
        ids.push(hits[0].id);
        continue;
      }
      if (hits.length > 1) {
        throw new AgentGatewayError(
          "AMBIGUOUS_REFERENCE",
          `字段 ${this.describeField(context)} 的部门「${token}」匹配到 ${hits.length} 个部门，无法自动选择。`,
          {
            details: {
              ...context.details,
              fieldKey: context.fieldKey,
              fieldName: context.fieldName,
              token,
              candidates: hits.map(department => ({ id: department.id, name: department.name })),
            },
          },
        );
      }
      throw this.payloadError(
        context,
        `字段 ${this.describeField(context)} 的部门值「${token}」不是有效部门。`,
        {
          expected: "部门 ID 数组",
          actual: token,
          hint: "部门字段请传组织部门 ID（或唯一部门名称）。",
        },
      );
    }
    return Array.from(new Set(ids));
  }

  private normalizeRelatedValue(
    value: unknown,
    context: AgentReferenceNormalizeContext,
  ): string[] {
    const entries = this.readRawArray(value, context);
    const ids: string[] = [];
    for (const entry of entries) {
      const recordId = typeof entry === "string"
        ? entry.trim()
        : normalizeText((entry as { recordId?: unknown } | null)?.recordId);
      if (!RELATED_RECORD_ID_PATTERN.test(recordId)) {
        throw this.payloadError(
          context,
          `字段 ${this.describeField(context)} 的关联记录 ID 无效：${String(recordId || entry)}。`,
          {
            expected: "记录 UUID 数组",
            actual: typeof entry === "string" ? entry : JSON.stringify(entry),
            hint: "关联字段只接受关联记录的 UUID（读取结果里的 <field>_ids）；业务编号请先查出记录 ID。",
          },
        );
      }
      if (!ids.includes(recordId)) ids.push(recordId);
    }
    return ids;
  }

  private async findUnresolvedMembers(tokens: string[]): Promise<string[]> {
    const unresolved: string[] = [];
    for (const token of tokens) {
      const direct = await this.organizeCache.getUserById(token)
        || await this.organizeCache.getUserByAccount(token);
      if (direct) continue;
      const hits = (await this.organizeCache.getAllUsers())
        .filter(user => user.realname === token || user.user === token);
      if (hits.length !== 1) unresolved.push(token);
    }
    return unresolved;
  }

  private async findUnresolvedDepartments(tokens: string[]): Promise<string[]> {
    const unresolved: string[] = [];
    for (const token of tokens) {
      const direct = await this.organizeCache.getDepartmentById(token);
      if (direct) continue;
      const hits = (await this.organizeCache.getAllDepartments())
        .filter(department => department.name === token);
      if (hits.length !== 1) unresolved.push(token);
    }
    return unresolved;
  }

  private readTokens(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return [];
      if (text.startsWith("[")) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) return this.readTokens(parsed);
        } catch {}
      }
      return [text];
    }
    if (Array.isArray(value)) {
      return value.flatMap(item => this.readTokens(item));
    }
    if (typeof value === "number") return [String(value)];
    return [];
  }

  private readRawArray(value: unknown, context: AgentReferenceNormalizeContext): unknown[] {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return [];
      if (text.startsWith("[")) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) return parsed;
        } catch {}
      }
      return [text];
    }
    if (value && typeof value === "object") return [value];
    throw this.payloadError(
      context,
      `字段 ${this.describeField(context)} 的关联记录值必须是 UUID 或 UUID 数组。`,
      { expected: "记录 UUID 数组", actual: typeof value },
    );
  }

  private describeField(context: AgentReferenceNormalizeContext): string {
    return context.fieldName
      ? `${context.fieldName}（${context.fieldKey}）`
      : context.fieldKey;
  }

  private payloadError(
    context: AgentReferenceNormalizeContext,
    message: string,
    extra: Record<string, unknown>,
  ): AgentGatewayError {
    return new AgentGatewayError(context.errorCode, message, {
      details: {
        ...context.details,
        fieldKey: context.fieldKey,
        fieldName: context.fieldName,
        ...extra,
      },
    });
  }
}
