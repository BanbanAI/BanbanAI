import { Injectable } from "@nestjs/common";
import type { Account } from "@common/types/account";
import type { AgentGatewayDataToolName, AgentGatewayRequestContext } from "@common/types/agentGateway";
import { AGENT_GATEWAY_DATA_TOOL } from "@common/types/agentGateway";
import type { TableUID } from "@common/types/project";
import { RequestStorage } from "@main/middleware/request.middleware";
import { FormDataService } from "@main/modules/formData/form-data.service";
import { FormFlowService } from "@main/modules/formData/form-flow.service";
import { ProjectService } from "@main/modules/project/project.services";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentReadCapabilityService } from "./agent-read-capability.service";

const DEFAULT_HISTORY_PAGE_SIZE = 20;
const MAX_HISTORY_PAGE_SIZE = 200;

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizePositiveInt = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
};

@Injectable()
export class AgentRecordInsightService {
  constructor(
    private readonly readCapability: AgentReadCapabilityService,
    private readonly projectService: ProjectService,
    private readonly formDataService: FormDataService,
    private readonly formFlowService: FormFlowService,
  ) {}

  async getRecordHistory(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const target = await this.resolveRecordTarget(
      context,
      AGENT_GATEWAY_DATA_TOOL.GET_RECORD_HISTORY,
      input,
    );
    const readable = await this.runWithAccount(target.account, () => (
      this.formDataService.canReadDataByUUID(target.appId, target.tableId, target.recordUuid)
    ));
    if (!readable) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "记录不存在或当前账号不可见。", {
        details: { appId: target.appId, tableId: target.tableId, recordUuid: target.recordUuid },
      });
    }
    const page = normalizePositiveInt(input.page) || 1;
    const pageSize = Math.min(
      normalizePositiveInt(input.pageSize) || DEFAULT_HISTORY_PAGE_SIZE,
      MAX_HISTORY_PAGE_SIZE,
    );
    return {
      list: [],
      total: 0,
      page,
      pageSize,
      note: "当前版本未启用记录变更历史采集，查询结果为空；记录存在性与行权限校验仍然生效。",
    };
  }

  async getFlowRecords(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const target = await this.resolveRecordTarget(
      context,
      AGENT_GATEWAY_DATA_TOOL.GET_FLOW_RECORDS,
      input,
    );
    const readable = await this.runWithAccount(target.account, () => (
      this.formDataService.canReadDataByUUID(target.appId, target.tableId, target.recordUuid)
    ));
    if (!readable) {
      throw new AgentGatewayError("RESOURCE_NOT_ACCESSIBLE", "记录不存在或当前账号不可见。", {
        details: { appId: target.appId, tableId: target.tableId, recordUuid: target.recordUuid },
      });
    }
    const flows = await this.runWithAccount(target.account, () => this.formFlowService.getFlowRecords({
      nocodeId: target.appId,
      tableId: target.tableId,
      uuid: target.recordUuid,
      todoId: "",
    }));
    return Array.isArray(flows) ? { list: flows, total: flows.length } : flows;
  }

  private async resolveRecordTarget(
    context: AgentGatewayRequestContext,
    tool: AgentGatewayDataToolName,
    input: Record<string, unknown>,
  ): Promise<{
    account: Account;
    isAdmin: boolean;
    appId: string;
    tableId: TableUID;
    recordUuid: string;
  }> {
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
    const { account, isAdmin } = await this.readCapability.authorizeDataRead(
      context,
      tool,
      { appId },
    );
    return {
      account,
      isAdmin,
      appId,
      tableId: tableId as TableUID,
      recordUuid,
    };
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
