import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "crypto";
import { existsSync } from "fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { quotaContext } from "./agent-quota-receipts";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import {
  AGENT_GATEWAY_DATA_TOOL,
  type AgentGatewayRequestContext,
} from "@common/types/agentGateway";
import { FormWidgetType, type NocodeBody } from "@common/types/nocode";
import type { QueryOptions, Table, TableUID } from "@common/types/project";
import { SortType } from "@common/types/project";
import { FormDataStage, replaceIllegalChars } from "@common/utils";
import { PREFERENCES, UPLOADS_DIR } from "@main/constants";
import { RequestStorage } from "@main/middleware/request.middleware";
import { FormDataService } from "@main/modules/formData/form-data.service";
import { ProjectService } from "@main/modules/project/project.services";
import type { Preferences } from "../common";
import {
  AGENT_GATEWAY_DEFAULT_EXPORT_ROWS,
  AGENT_GATEWAY_MAX_ATTACHMENT_FILES,
  AGENT_GATEWAY_MAX_EXPORT_ROWS,
  AGENT_GATEWAY_MAX_UPLOAD_BYTES,
} from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentReadCapabilityService } from "./agent-read-capability.service";
import { AgentTempFileService } from "./agent-temp-file.service";
import { AgentWriteCapabilityService } from "./agent-write-capability.service";
import { decodeAgentUploadBase64 } from "./agent-upload-staging";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const ATTACHMENT_WIDGET_TYPES = new Set<string>([
  FormWidgetType.FILE_UPLOADER,
  FormWidgetType.IMAGE_UPLOADER,
  FormWidgetType.UPLOADER,
]);

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic",
  ".pdf",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".csv", ".txt", ".md", ".json", ".xml",
  ".zip", ".rar", ".7z",
]);

type AttachmentFile = { name?: unknown; url?: unknown; size?: unknown };

const isAttachmentFile = (value: unknown): value is AttachmentFile => (
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && typeof (value as AttachmentFile).url === "string"
);

const collectAttachmentFiles = (value: unknown): AttachmentFile[] => {
  if (Array.isArray(value)) return value.filter(isAttachmentFile);
  if (isAttachmentFile(value)) return [value];
  return [];
};

const formatCellValue = (value: unknown): string | number | boolean => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map(item => (item && typeof item === "object" ? JSON.stringify(item) : String(item ?? "")))
      .join("，");
  }
  return JSON.stringify(value);
};


@Injectable()
export class AgentFileService {
  constructor(
    private readonly readCapability: AgentReadCapabilityService,
    private readonly writeCapability: AgentWriteCapabilityService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly tempFileService: AgentTempFileService,
    private readonly formDataService: FormDataService,
    private readonly projectService: ProjectService,
    @Inject(UPLOADS_DIR) private readonly uploadsDir: string,
    @Inject(PREFERENCES) private readonly preferences: Preferences,
  ) {}

  async getAttachment(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    const recordUuid = normalizeText(input.recordUuid);
    if (!appId || !tableId || !recordUuid) {
      throw new AgentGatewayError(
        "WRITE_PAYLOAD_INVALID",
        "必须同时提供 appId、tableId 与 recordUuid。",
        { details: { required: ["appId", "tableId", "recordUuid"] } },
      );
    }
    const { account } = await this.readCapability.authorizeDataRead(
      context,
      AGENT_GATEWAY_DATA_TOOL.GET_ATTACHMENT,
      { appId },
    );
    const fieldIds = Array.isArray(input.fieldIds)
      ? input.fieldIds.map(item => normalizeText(item)).filter(Boolean)
      : [];
    return await this.runWithAccount(account, async () => {
      const body = await this.requireBody(appId);
      const table = this.requireTable(body, tableId);
      const row = await this.formDataService.findOneByUUID(appId, tableId as TableUID, recordUuid, {
        formatData: true,
        useEditorSources: true,
        stage: { $nin: [FormDataStage.DRAFT, FormDataStage.DELETED] },
      });
      if (!row) {
        throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "记录不存在或当前账号不可读。", {
          details: { appId, tableId, recordUuid },
        });
      }
      const fields = (table.fields || []).filter(field => (
        ATTACHMENT_WIDGET_TYPES.has(field.meta?.extra?.widgetType as string)
        && (!fieldIds.length || fieldIds.includes(field.uid))
      ));
      const files: Array<Record<string, unknown>> = [];
      let missingFileCount = 0;
      let truncatedFileCount = 0;
      for (const field of fields) {
        for (const file of collectAttachmentFiles(row[field.uid])) {
          if (files.length >= AGENT_GATEWAY_MAX_ATTACHMENT_FILES) {
            truncatedFileCount += 1;
            continue;
          }
          const filePath = this.resolveUploadPath(appId, String(file.url || ""));
          if (!filePath) {
            missingFileCount += 1;
            continue;
          }
          const info = await stat(filePath).catch(() => null);
          if (!info?.isFile()) {
            missingFileCount += 1;
            continue;
          }
          const fileName = normalizeText(file.name) || path.basename(filePath);
          const link = this.tempFileService.issue(account.id!, filePath, fileName);
          files.push({
            fieldId: field.uid,
            fieldName: field.alias || field.uid,
            name: fileName,
            size: info.size,
            downloadPath: link.path,
            expiresAt: link.expiresAt,
          });
        }
      }
      return {
        appId,
        tableId,
        recordUuid,
        files,
        fileCount: files.length,
        missingFileCount,
        ...(truncatedFileCount
          ? {
            truncatedFileCount,
            limit: AGENT_GATEWAY_MAX_ATTACHMENT_FILES,
          }
          : {}),
      };
    });
  }

  async uploadAttachment(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const appId = normalizeText(input.appId);
    const fileName = normalizeText(input.fileName);
    if (!appId || !fileName) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供 appId 与 fileName。");
    }
    const account = await this.writeCapability.assertDirectDataWriteContext(
      context,
      appId,
      "上传附件",
    );
    const safeName = path.basename(fileName);
    const ext = path.extname(safeName).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      throw new AgentGatewayError(
        "WRITE_PAYLOAD_INVALID",
        `不支持的文件类型「${ext || "无扩展名"}」，仅支持图片、PDF、Office 文档、文本与压缩包。`,
      );
    }
    const readable = await this.projectService.canReadNocodeByAccount(appId, account).catch(() => false);
    if (!readable) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    const buffer = decodeAgentUploadBase64(
      input.contentBase64,
      AGENT_GATEWAY_MAX_UPLOAD_BYTES,
      "附件",
    );
    const md5 = createHash("md5").update(buffer).digest("hex");
    const storedName = `${md5}${ext}`;
    const dir = path.join(this.uploadsDir, appId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, storedName), buffer);
    return {
      appId,
      name: safeName,
      url: `uploads/${appId}/${storedName}`,
      size: buffer.length,
      md5,
    };
  }

  async exportRecordsExcel(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const appId = normalizeText(input.appId);
    const tableId = normalizeText(input.tableId);
    if (!appId || !tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须同时提供 appId 与 tableId。");
    }
    const { account } = await this.readCapability.authorizeDataRead(
      context,
      AGENT_GATEWAY_DATA_TOOL.EXPORT_RECORDS_EXCEL,
      { appId },
    );
    const limit = Math.min(
      Math.max(Number(input.limit) || AGENT_GATEWAY_DEFAULT_EXPORT_ROWS, 1),
      AGENT_GATEWAY_MAX_EXPORT_ROWS,
    );
    const filters = input.filters && typeof input.filters === "object" && !Array.isArray(input.filters)
      ? input.filters as QueryOptions["filters"]
      : undefined;
    const sortFieldId = normalizeText(input.sortFieldId);
    const sortOrder: SortType = input.sortOrder === "desc" ? SortType.DESC : SortType.ASC;
    return await this.runWithAccount(account, async () => {
      const body = await this.requireBody(appId);
      const table = this.requireTable(body, tableId);
      const meta = await this.projectService.getNocodeMeta(appId).catch(() => null);
      const buckets = await this.formDataService.getData(appId, [tableId], {
        pageNumber: 1,
        pageSize: limit,
        ...(filters ? { filters } : {}),
        ...(sortFieldId ? { orderBy: { [sortFieldId]: sortOrder } } : {}),
        stage: { $nin: [FormDataStage.DRAFT, FormDataStage.DELETED] },
        formatData: true,
        useEditorSources: true,
      }, { enforceFieldReadAuth: true });
      const rows = (Array.isArray(buckets) ? buckets : [])
        .find(bucket => bucket?.tableId === table?.uid)?.rows || [];
      const fields = (table.fields || []).filter(field => !field.meta?.extra?.primaryTable);
      const header = fields.map(field => field.alias || field.uid);
      const dataRows = rows.map(row => fields.map(field => formatCellValue(row[field.uid])));
      const fileName = `${replaceIllegalChars(meta?.name || appId)}_${replaceIllegalChars(table.alias || table.uid)}_${Date.now()}.xlsx`;
      return { appId, tableId, fileName, limit, header, dataRows };
    });
  }

  async deliverRecordsExcel(delivery: { path: string; token: string; sha256: string; rows: number }, fileName: string, expiresAt: number) {
    const scope = quotaContext.getStore();
    if (!scope?.accountId || scope.tool !== "export_records_excel" || !/^[a-f0-9]{32}$/.test(delivery.token)
      || path.basename(delivery.path) !== `${delivery.token}.xlsx` || path.basename(path.dirname(delivery.path)) !== "executor-exports"
      || path.basename(fileName) !== fileName || !fileName.endsWith(".xlsx")) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "导出交付凭据无效。");
    }
    const staticDir = path.join(os.tmpdir(), "static");
    await mkdir(staticDir, { recursive: true });
    const filePath = path.join(staticDir, `${delivery.token}.xlsx`);
    await copyFile(delivery.path, filePath);
    if (createHash("sha256").update(await readFile(filePath)).digest("hex") !== delivery.sha256) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "导出文件校验失败。");
    }
    const link = this.tempFileService.issue(scope.accountId, filePath, fileName, undefined, { token: delivery.token, expiresAt });
    return { rowCount: delivery.rows, downloadPath: link.path, expiresAt: link.expiresAt };
  }

  async exportAppPackage(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const appId = normalizeText(input.appId);
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "只有系统管理员可以导出应用包。");
    }
    await this.employeeAccess.assertAppInGrantScope(
      appId,
      normalizeText(context.principalAccountId),
      context.clientId,
      context.grantId,
    );
    const meta = await this.projectService.getNocodeMeta(appId).catch(() => null);
    if (!meta) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在。", { details: { appId } });
    }
    const ext = this.preferences.$p("nocodeExt") || ".zip";
    const fileName = `${meta.name || appId}${ext}`;
    await this.projectService.zipNocode(appId, ext, {
      exportData: input.exportData === true,
      exportUser: input.exportUser === true,
    }, account);
    const filePath = path.join(os.tmpdir(), "static", fileName);
    if (!existsSync(filePath)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "应用包导出后未找到文件。");
    }
    const info = await stat(filePath);
    const link = this.tempFileService.issue(account.id!, filePath, fileName);
    return {
      appId,
      appName: meta.name || appId,
      fileName,
      size: info.size,
      downloadPath: link.path,
      expiresAt: link.expiresAt,
    };
  }

  private resolveUploadPath(appId: string, url: string): string | null {
    const normalized = url.trim().replace(/^\/+/, "").split(/[?#]/)[0];
    const expectedPrefix = `uploads/${appId}/`;
    if (!normalized.startsWith(expectedPrefix)) return null;
    let decoded = normalized.slice("uploads/".length);
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    const root = path.resolve(this.uploadsDir);
    const filePath = path.resolve(root, decoded);
    const relativePath = path.relative(root, filePath);
    if (!relativePath || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      return null;
    }
    if (!relativePath.startsWith(`${appId}${path.sep}`)) return null;
    return filePath;
  }

  private async requireBody(appId: string): Promise<NocodeBody> {
    const body = await this.projectService.getNocodeBody(appId).catch(() => null);
    if (!body) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    return body;
  }

  private requireTable(body: NocodeBody, tableId: string): Table {
    const table = (body.formData?.tables || []).find(item => (
      item.uid === tableId || item.meta?.uid === tableId
    ));
    if (!table) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表不属于该应用。", {
        details: { tableId },
      });
    }
    return table;
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
