import { Injectable } from "@nestjs/common";
import type { Account } from "@common/types/account";
import { AGENT_GATEWAY_DATA_TOOL, type AgentGatewayRequestContext } from "@common/types/agentGateway";
import { FormWidgetType } from "@common/types/nocode";
import type { Field, QueryOptions, SortType, Table, TableUID } from "@common/types/project";
import { FormDataStage } from "@common/utils";
import { getNocodeDataSourceByUID } from "@common/utils/connection";
import type { Request } from "express";
import { RequestStorage } from "@main/middleware/request.middleware";
import { FormDataService } from "@main/modules/formData/form-data.service";
import { ProjectService } from "@main/modules/project/project.services";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentReadCapabilityService } from "./agent-read-capability.service";

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizePositiveInt = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
};


@Injectable()
export class AgentViewReadService {
  constructor(
    private readonly readCapability: AgentReadCapabilityService,
    private readonly configService: AgentGatewayConfigService,
    private readonly projectService: ProjectService,
    private readonly formDataService: FormDataService,
  ) {}

  async readViewData(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const appId = normalizeText(input.appId);
    const nocodeId = normalizeText(input.nocodeId) || appId;
    const widgetNocodeId = normalizeText(input.widgetNocodeId);
    const widgetUID = normalizeText(input.widgetUID);
    if (!appId || !widgetNocodeId || !widgetUID) {
      throw new AgentGatewayError(
        "WRITE_PAYLOAD_INVALID",
        "必须同时提供 appId、widgetNocodeId 与 widgetUID。",
        { details: { required: ["appId", "widgetNocodeId", "widgetUID"] } },
      );
    }
    if (nocodeId !== appId || widgetNocodeId !== appId) {
      throw new AgentGatewayError(
        "VIEW_ACCESS_DENIED",
        "当前版本只支持读取授权应用自身的视图，跨应用视图暂不开放。",
      );
    }
    const tableUIDs = Array.isArray(input.tableUIDs)
      ? input.tableUIDs.map(item => normalizeText(item)).filter(Boolean) as TableUID[]
      : [];
    if (!tableUIDs.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须指定要读取的表单。");
    }
    const { account } = await this.readCapability.authorizeDataRead(
      context,
      AGENT_GATEWAY_DATA_TOOL.READ_VIEW_DATA,
      { appId },
    );
    return await this.runWithAccount(account, async () => {
      await this.assertViewAccess(appId, widgetUID, tableUIDs, account);
      const maxRows = this.configService.get().maxRowsPerRead;
      const requestedPageSize = normalizePositiveInt(input.pageSize)
        || normalizePositiveInt(input.limit)
        || maxRows;
      const pageSize = Math.min(requestedPageSize, maxRows);
      const page = normalizePositiveInt(input.page) || 1;
      const filters = input.filters && typeof input.filters === "object" && !Array.isArray(input.filters)
        ? input.filters as QueryOptions["filters"]
        : undefined;
      const sort = input.sort && typeof input.sort === "object" && !Array.isArray(input.sort)
        ? input.sort as Record<string, SortType>
        : undefined;
      const buckets = await this.formDataService.getData(appId, tableUIDs, {
        pageNumber: page,
        pageSize,
        ...(filters ? { filters } : {}),
        ...(sort ? { orderBy: sort } : {}),
        stage: { $nin: [FormDataStage.DRAFT, FormDataStage.DELETED] },
        formatData: true,
        useEditorSources: true,
      }, {
        skipReadPermission: true,
        enforceFieldReadAuth: false,
      });
      const tables = Array.isArray(buckets) ? buckets : [];
      const rowCount = tables.reduce((sum, bucket) => (
        sum + (Array.isArray(bucket?.rows) ? bucket.rows.length : 0)
      ), 0);
      return {
        appId,
        nocodeId,
        widgetUID,
        page,
        pageSize,
        tables,
        rowCount,
      };
    });
  }

  private async assertViewAccess(
    appId: string,
    widgetUID: string,
    tableUIDs: TableUID[],
    account: Account,
  ) {
    const widgetTarget = await this.projectService.findPageWidgetSoul(appId, widgetUID);
    const widgetSoul = widgetTarget?.widget;
    if (!widgetSoul || widgetSoul.type !== FormWidgetType.VIEW_TABLE) {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "目标组件不是可读取的数据视图。");
    }
    const widgetTableUID = widgetSoul.options?.["form-table"]?.[0]?.uid;
    const widgetPermissionMode = widgetSoul.options?.["table-permission-mode"] || "form";
    if (widgetPermissionMode !== "all") {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "该视图未配置为读取全部数据，不能通过 Agent 取数。");
    }
    if (!Array.isArray(widgetTableUID) || widgetTableUID.length < 2) {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "视图的数据表配置不完整。");
    }
    const [widgetConnectionUID, widgetTargetTableUID] = widgetTableUID;
    const hostBody = await this.projectService.getEditorNocodeBodyWithOtherDataSources(appId, account);
    const targetConnection = getNocodeDataSourceByUID(hostBody, widgetConnectionUID, { nocodeId: appId });
    const targetNocodeId = targetConnection?.nocodeId || appId;
    const tableMap = new Map((targetConnection?.tables || []).map(table => [table.uid, table] as const));
    const readableTableUIDSet = this.collectReadableTableUIDs(tableMap, widgetTargetTableUID);
    if (!tableUIDs.every(tableUID => readableTableUIDSet.has(tableUID))) {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "目标表单不在该视图中。", {
        details: { tableUIDs },
      });
    }
    if (targetNocodeId !== appId) {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "视图数据源属于其他应用，暂不开放读取。");
    }
    const canViewLayer = await this.projectService.canViewNocodeLayer(
      appId,
      widgetTarget.pageId,
      { account } as unknown as Request,
    );
    if (!canViewLayer) {
      throw new AgentGatewayError("VIEW_ACCESS_DENIED", "当前账号无权查看该视图所在页面。");
    }
  }

  private collectReadableTableUIDs(
    tableMap: Map<TableUID, Table>,
    tableUID: TableUID,
    result = new Set<TableUID>(),
  ): Set<TableUID> {
    if (!tableUID || result.has(tableUID)) return result;
    result.add(tableUID);
    const table = tableMap.get(tableUID);
    for (const field of table?.fields || []) {
      this.collectReadableTableUIDsByField(tableMap, field, result);
    }
    return result;
  }

  private collectReadableTableUIDsByField(
    tableMap: Map<TableUID, Table>,
    field: Field | undefined,
    result: Set<TableUID>,
  ) {
    const subTableUID = field?.meta?.extra?.subTableUID?.[1];
    if (subTableUID && !result.has(subTableUID)) {
      this.collectReadableTableUIDs(tableMap, subTableUID, result);
    }
    const relatedTableUID = field?.meta?.extra?.relatedTableUID?.[1];
    if (relatedTableUID) result.add(relatedTableUID);
  }

  private async runWithAccount<T>(account: Account, factory: () => Promise<T>): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      RequestStorage.runWithRequest({ account } as never, () => {
        void factory().then(resolve).catch(reject);
      });
    });
  }
}
