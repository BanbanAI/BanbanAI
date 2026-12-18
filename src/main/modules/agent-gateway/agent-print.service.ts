import { Injectable } from "@nestjs/common";
import type { Account } from "@common/types/account";
import type { AgentWriteProposalResult } from "@common/types/agentGateway";
import { AGENT_WRITE_PROPOSAL_KIND } from "@common/types/agentGateway";
import {
  PrintTemplateMode,
  type PrintTemplate,
} from "@common/types/nocode";
import type { TableUID } from "@common/types/project";
import { RequestStorage } from "@main/middleware/request.middleware";
import { ProjectService } from "@main/modules/project/project.services";
import { basename, join } from "path";
import os from "os";
import { statSync } from "fs";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentTempFileService } from "./agent-temp-file.service";
import type { AgentWriteProposal } from "./entities";

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

export type AgentPrintTemplateView = {
  uid: string;
  name: string;
  type: string;
  mode: string;
  enabled: boolean;
  range: {
    all: boolean;
    userCount: number;
    roleCount: number;
    departmentCount: number;
  };
};

type AgentPrintProposalPayload = {
  kind?: string;
  action?: string;
  appId?: string;
  tableId?: string;
  printTemplateUID?: string;
  recordUuids?: string[];
  excelPrintSheetName?: string | string[];
};

@Injectable()
export class AgentPrintService {
  constructor(
    private readonly appPermission: AgentAppPermissionService,
    private readonly projectService: ProjectService,
    private readonly tempFileService: AgentTempFileService,
  ) {}

  async listTemplates(account: Account, appId: string, tableId: string) {
    const templates = await this.loadTemplates(account, appId, tableId);
    return {
      appId,
      tableId,
      total: templates.length,
      templates: templates.map(template => this.toTemplateView(template)),
    };
  }

  async describeTemplate(
    account: Account,
    appId: string,
    tableId: string,
    printTemplateUID: string,
  ): Promise<PrintTemplate> {
    const templates = await this.loadTemplates(account, appId, tableId);
    const template = templates.find(item => item.uid === printTemplateUID);
    if (!template) {
      throw new AgentGatewayError(
        "PRINT_TEMPLATE_NOT_FOUND",
        "打印模板不存在或当前账号不在模板适用范围内。",
        { details: { appId, tableId, printTemplateUID } },
      );
    }
    if (template.mode !== PrintTemplateMode.SINGLE) {
      throw new AgentGatewayError(
        "PRINT_TEMPLATE_UNSUPPORTED",
        "该模板为拆分多文件打印，暂不支持通过 Agent 生成单个 PDF；请选择合并打印模板。",
      );
    }
    return template;
  }

  async execute(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalResult> {
    await this.appPermission.assertCanEditApp(account.id!, proposal.appId);
    const payload = (proposal.payload || {}) as AgentPrintProposalPayload;
    if (payload.kind && payload.kind !== AGENT_WRITE_PROPOSAL_KIND.PRINT_RENDER) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请类型与执行器不匹配。");
    }
    const tableId = normalizeText(payload.tableId) || proposal.tableId;
    const printTemplateUID = normalizeText(payload.printTemplateUID);
    const recordUuids = Array.isArray(payload.recordUuids)
      ? payload.recordUuids.map(item => normalizeText(item)).filter(Boolean)
      : [];
    if (!tableId || !printTemplateUID || !recordUuids.length) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    await this.describeTemplate(account, proposal.appId, tableId, printTemplateUID);
    const generated = await this.runWithAccount(account, () => (
      this.projectService.generatePrintFile(
        proposal.appId,
        tableId as TableUID,
        printTemplateUID,
        recordUuids,
      )
    )).catch((error: unknown) => {
      throw this.toRenderError(error);
    });
    if (!generated?.record) {
      throw new AgentGatewayError("PRINT_RENDER_FAILED", "打印文件生成失败。");
    }
    if (generated.selectRows.length !== recordUuids.length) {
      throw new AgentGatewayError(
        "RESOURCE_NOT_ACCESSIBLE",
        "部分记录不存在或当前账号不可见，已取消本次打印。",
        { details: { requested: recordUuids.length, readable: generated.selectRows.length } },
      );
    }
    const converted = await this.runWithAccount(account, () => (
      this.projectService.generatePrintFileUrl(
        proposal.appId,
        tableId as TableUID,
        generated.record.uid,
        {
          isTemporary: false,
          excelPrintSheetName: payload.excelPrintSheetName as string,
        },
      )
    )).catch((error: unknown) => {
      throw this.toRenderError(error);
    });
    const pdfFileName = basename(String(converted?.url || ""));
    const pdfFilePath = join(os.tmpdir(), "static", pdfFileName);
    let size = 0;
    try {
      size = statSync(pdfFilePath).size;
    } catch {
      throw new AgentGatewayError("PRINT_RENDER_FAILED", "打印 PDF 未生成成功。");
    }
    const link = this.tempFileService.issue(account.id!, pdfFilePath, pdfFileName);
    return {
      recordCreated: false,
      recordUpdated: false,
      flowTriggeredByProposal: false,
      verified: true,
      partial: false,
      fieldCount: 0,
      printRendered: true,
      printRecordUid: generated.record.uid,
      printFileName: pdfFileName,
      printFileSize: size,
      printDownloadPath: link.path,
      printDownloadExpiresAt: link.expiresAt,
      recordCount: recordUuids.length,
      appId: proposal.appId,
    };
  }

  private async loadTemplates(
    account: Account,
    appId: string,
    tableId: string,
  ): Promise<PrintTemplate[]> {
    if (!appId || !tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用与表单标识。");
    }
    const templates = await this.runWithAccount(account, () => (
      this.projectService.getFilteredPrintTemplate(appId, tableId)
    ));
    return (Array.isArray(templates) ? templates : [])
      .filter(template => template && template.enabled !== false);
  }

  private toTemplateView(template: PrintTemplate): AgentPrintTemplateView {
    const range = template.range || ({} as PrintTemplate["range"]);
    const userCount = Array.isArray(range.users) ? range.users.length : 0;
    const roleCount = Array.isArray(range.roles) ? range.roles.length : 0;
    const departmentCount = Array.isArray(range.departments) ? range.departments.length : 0;
    return {
      uid: template.uid,
      name: template.name,
      type: template.type,
      mode: template.mode,
      enabled: template.enabled !== false,
      range: {
        all: !userCount && !roleCount && !departmentCount,
        userCount,
        roleCount,
        departmentCount,
      },
    };
  }

  private toRenderError(error: unknown): AgentGatewayError {
    if (error instanceof AgentGatewayError) return error;
    const message = error instanceof Error ? error.message : "";
    return new AgentGatewayError(
      "PRINT_RENDER_FAILED",
      message
        ? `打印文件生成失败：${message}`
        : "打印文件生成失败，请确认打印插件可用。",
    );
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
