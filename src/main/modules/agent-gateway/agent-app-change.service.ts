import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import dayjs from "dayjs";
import md5 from "md5";
import path from "path";
import yauzl from "yauzl";
import {
  AGENT_APP_PERMISSION_PROPOSAL_TYPE,
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  type AgentAppPermissionProposalType,
  type AgentGatewayRequestContext,
  type AgentWriteAction,
  type AgentWriteProposalResult,
} from "@common/types/agentGateway";
import type { Account } from "@common/types/account";
import { isSystemAdminAccount } from "@common/types/account";
import {
  PermissionFilterMode,
  PermissionRangeType,
  type ApplicationPermission,
  type NocodeBody,
  type NocodeFormData,
  type PagePermission,
} from "@common/types/nocode";
import type { ProjectBody, Table } from "@common/types/project";
import { getAllForms, getAllPages, getUUIDSystemField } from "@common/utils";
import { aes256Decode, aes256Encode } from "@main/utils/crypto";
import { encodePassword } from "@main/utils";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentGatewayError } from "./agent-gateway.error";
import {
  AGENT_GATEWAY_MAX_APP_PACKAGE_BYTES,
} from "./agent-gateway.constants";
import {
  decodeAgentUploadBase64,
  removeStagedAgentUpload,
  stageAgentUpload,
  verifyAgentStagedUpload,
} from "./agent-upload-staging";
import {
  AgentWriteProposalService,
  computeAgentAppAccessProposalHash,
  computeAgentAppLifecycleProposalHash,
  computeAgentAppPublishProposalHash,
  computeAgentAppShareProposalHash,
  computeAgentAppStructureProposalHash,
} from "./agent-write-proposal.service";
import { AgentAppBinding, type AgentWriteProposal } from "./entities";
import type { CopiedNocodeInternalIdMaps } from "../project/copy-nocode-internal-id-map";
import { DesignLockService } from "../project/design-lock.service";
import { FormDataService } from "../formData/form-data.service";
import { ProjectService } from "../project/project.services";

const SHARE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.PUBLISH_PUBLIC,
  AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC,
  AGENT_WRITE_ACTION.CREATE_ROW_SHARE,
  AGENT_WRITE_ACTION.UPDATE_ROW_SHARE,
  AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY,
  AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY,
]);

const STRUCTURE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.DELETE_FORM,
  AGENT_WRITE_ACTION.DELETE_PAGE,
]);

const PROPOSE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.UPDATE_PERMISSIONS,
  AGENT_WRITE_ACTION.PUBLISH_INTERNAL,
  ...SHARE_ACTIONS,
  ...STRUCTURE_ACTIONS,
]);


const SHARE_PASSWORD_KEY = "652a6227894b94e67b6123aa38bb6dd8";
const SHARE_PASSWORD_IV = "399d5d0f45823e5a";

const APP_LIFECYCLE_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.DELETE_APP,
  AGENT_WRITE_ACTION.RESTORE_APP,
  AGENT_WRITE_ACTION.COPY_APP,
  AGENT_WRITE_ACTION.IMPORT_APP,
]);

const GROUP_ACTIONS = new Set<string>([
  AGENT_WRITE_ACTION.CREATE_GROUP,
  AGENT_WRITE_ACTION.RENAME_GROUP,
  AGENT_WRITE_ACTION.DELETE_GROUP,
  AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP,
  AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP,
  AGENT_WRITE_ACTION.SORT_GROUPS,
  AGENT_WRITE_ACTION.SORT_APPS,
]);

const MAX_GROUP_NAME_LENGTH = 100;
const MAX_GROUP_BATCH_APPS = 200;
const MAX_SORT_ITEMS = 500;

const APPLICATION_PERMISSION_KEYS = ["get", "update", "delete"] as const;
const APPLICATION_PERMISSION_EXAMPLE = {
  get: {
    rangeType: "whitelist",
    blacklist: { users: [], departments: [], roles: [] },
    whitelist: { users: ["<accountId>"], departments: [], roles: [] },
  },
  update: {
    rangeType: "whitelist",
    blacklist: { users: [], departments: [], roles: [] },
    whitelist: { users: ["<accountId>"], departments: [], roles: [] },
  },
  delete: {
    rangeType: "whitelist",
    blacklist: { users: [], departments: [], roles: [] },
    whitelist: { users: ["<accountId>"], departments: [], roles: [] },
  },
};
const PAGE_PERMISSION_EXAMPLE = {
  "<pageId>": {
    get: {
      rangeType: "custom",
      range: { users: ["<accountId>"], departments: [], roles: [] },
    },
  },
};

export type AgentAppChangeProposalInput = {
  action?: unknown;
  appId?: unknown;
  idempotencyKey?: unknown;
  permissionType?: unknown;
  permissions?: unknown;
  pageIds?: unknown;
  tableIds?: unknown;
  groupId?: unknown;
  name?: unknown;
  appIds?: unknown;
  parentId?: unknown;
  copyData?: unknown;
  items?: unknown;
  
  expireAt?: unknown;
  password?: unknown;
  rowShareEnabled?: unknown;
  conditionFieldUIDs?: unknown;
  displayFieldUIDs?: unknown;
  recordUuid?: unknown;
  pageId?: unknown;
  tableId?: unknown;
  token?: unknown;
  scope?: unknown;
  isNeedPassword?: unknown;
  
  allowDataLoss?: unknown;
  
  fileName?: unknown;
  contentBase64?: unknown;
};

export type AgentAppSettingsView = {
  appId: string;
  appName: string;
  permissionTypes: AgentAppPermissionProposalType[];
  permissions: {
    application: unknown;
    page: unknown;
  };
  pages: Array<{ pageId: string; name: string; internalPublished: boolean }>;
  forms: Array<{ tableId: string; name: string; internalPublished: boolean }>;
  note: string;
};

type AppAccessMeta = {
  permissionType: AgentAppPermissionProposalType;
  before: unknown;
  after: unknown;
  impact: {
    users: number;
    roles: number;
    departments: number;
    pages: number;
  };
};

type AppPublishMeta = {
  pageIds: string[];
  tableIds: string[];
  pageNames: string[];
  tableNames: string[];
  beforePages: Array<{ id: string; sharing: boolean }>;
  beforeTables: Array<{ id: string; sharing: boolean }>;
};

type AppSharePageState = {
  id: string;
  name: string;
  sharing: boolean;
  isPublicShare: boolean;
  shareExpireTime: number | null;
  isNeedPassword: boolean;
};

type AppShareTableState = AppSharePageState & {
  rowShareEnabled: boolean;
};

type AppShareMeta = {
  shareType: "public" | "public_query" | "row_share";
  pageIds: string[];
  tableIds: string[];
  pageNames: string[];
  tableNames: string[];
  expireAt: number | null;
  isNeedPassword: boolean;
  before: unknown;
  tableId?: string;
  recordUuid?: string;
  token?: string;
  scope?: "internal" | "public";
};

type AppStructureMeta = {
  targetType: "form" | "page";
  targetId: string;
  targetName: string;
  allowDataLoss: boolean;
  tableIds: string[];
  recordCount: number;
};

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map(key => (
      `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

const fingerprint = (value: unknown): string => md5(stableStringify(value));

const normalizeStringList = (value: unknown, label: string): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}必须是数组。`);
  }
  const normalized = value.map(item => normalizeText(item)).filter(Boolean);
  if (normalized.length !== value.length) {
    throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不能包含空值。`);
  }
  return Array.from(new Set(normalized));
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
);

const requireIdempotencyKey = (input: AgentAppChangeProposalInput): string => {
  const key = normalizeText(input.idempotencyKey);
  if (!key) {
    throw new AgentGatewayError("WRITE_IDEMPOTENCY_KEY_INVALID", "必须提供幂等键。");
  }
  return key;
};

const countMemberRange = (range: unknown, counts: { users: number; roles: number; departments: number }) => {
  if (!isRecord(range)) return;
  for (const key of ["users", "roles", "departments"] as const) {
    const value = range[key];
    if (Array.isArray(value)) counts[key] += value.length;
  }
};

@Injectable()
export class AgentAppChangeService {
  constructor(
    private readonly projectService: ProjectService,
    private readonly proposalService: AgentWriteProposalService,
    private readonly appPermission: AgentAppPermissionService,
    private readonly formDataService: FormDataService,
    private readonly designLock: DesignLockService,
    private readonly entityManager: EntityManager,
  ) {}

  async getSettings(account: Account, appIdInput: unknown): Promise<AgentAppSettingsView> {
    const appId = normalizeText(appIdInput);
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    await this.appPermission.assertCanManageApp(account.id!, appId);
    const [body, meta] = await Promise.all([
      this.loadBody(appId),
      this.projectService.getNocodeMeta(appId).catch(() => null),
    ]);
    const pages = getAllPages(body.structure || []);
    const pageBodies = await Promise.all(pages.map(page => (
      this.projectService.getProjectBody(appId, page.id).catch(() => null)
    )));
    const tables = body.formData?.tables || [];
    return {
      appId,
      appName: meta?.name || appId,
      permissionTypes: [
        AGENT_APP_PERMISSION_PROPOSAL_TYPE.APPLICATION,
        AGENT_APP_PERMISSION_PROPOSAL_TYPE.PAGE,
      ],
      permissions: {
        application: body.permissions?.application || null,
        page: body.permissions?.page || null,
      },
      pages: pages.map((page, index) => ({
        pageId: page.id,
        name: page.name || page.id,
        internalPublished: pageBodies[index]?.sharing === true,
      })),
      forms: tables.map(table => ({
        tableId: table.uid,
        name: table.alias || table.uid,
        internalPublished: table.publish?.sharing === true,
      })),
      note: "只读返回权限摘要与内部发布状态；不包含 API 密钥、打印模板内容和公共分享链接。",
    };
  }

  async propose(
    context: AgentGatewayRequestContext,
    account: Account,
    input: AgentAppChangeProposalInput,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const action = normalizeText(input.action);
    if (APP_LIFECYCLE_ACTIONS.has(action)) {
      return await this.proposeLifecycle(context, account, action, input);
    }
    if (GROUP_ACTIONS.has(action)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "分组操作请使用 manage_app_group。");
    }
    if (!PROPOSE_ACTIONS.has(action)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "只支持权限、发布与应用生命周期变更。");
    }
    const appId = normalizeText(input.appId);
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    const sessionId = normalizeText(context.sessionId);
    const grantId = normalizeText(context.grantId);
    if (!sessionId) {
      throw new AgentGatewayError("SESSION_REQUIRED", "当前调用缺少工作台会话。");
    }
    if (!grantId) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前调用缺少有效授权。");
    }
    await this.appPermission.assertCanManageApp(account.id!, appId);
    const body = await this.loadBody(appId);

    if (action === AGENT_WRITE_ACTION.UPDATE_PERMISSIONS) {
      const permissionType = normalizeText(input.permissionType) as AgentAppPermissionProposalType;
      if (permissionType !== AGENT_APP_PERMISSION_PROPOSAL_TYPE.APPLICATION
        && permissionType !== AGENT_APP_PERMISSION_PROPOSAL_TYPE.PAGE) {
        throw new AgentGatewayError(
          "WRITE_FIELD_NOT_ALLOWED",
          "权限变更申请只支持应用级（application）与页面级（page）权限。",
        );
      }
      const before = body.permissions?.[permissionType] ?? (permissionType === "page" ? {} : null);
      const after = this.validatePermissions(body, permissionType, input.permissions);
      if (fingerprint(before) === fingerprint(after)) {
        throw new AgentGatewayError("UPDATE_NO_CHANGES", "权限没有实际变化，无需创建申请。");
      }
      const baseSign = fingerprint(before);
      const meta: AppAccessMeta = {
        permissionType,
        before,
        after,
        impact: this.buildPermissionImpact(permissionType, after),
      };
      const created = await this.proposalService.create({
        tokenId: context.tokenId,
        traceId: context.traceId,
        principalAccountId: context.principalAccountId,
        agentClientId: context.clientId,
        sessionId,
        grantId,
        kind: AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS,
        action: AGENT_WRITE_ACTION.UPDATE_PERMISSIONS,
        riskLevel: "L2",
        appId,
        baseSign,
        permissionType,
        permissions: after,
        diffSummary: this.buildPermissionSummary(permissionType, after),
        operationMeta: meta as unknown as Record<string, unknown>,
        idempotencyKey: normalizeText(input.idempotencyKey),
        approvalMode: context.approvalMode,
      });
      this.assertProposalIntegrity(created.proposal);
      return created;
    }

    if (SHARE_ACTIONS.has(action)) {
      return await this.proposeShare(context, account, action, input, body);
    }
    if (STRUCTURE_ACTIONS.has(action)) {
      return await this.proposeStructure(context, account, action, input, body);
    }

    const pageIds = normalizeStringList(input.pageIds, "页面列表");
    const tableIds = normalizeStringList(input.tableIds, "表单列表");
    if (!pageIds.length && !tableIds.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "内部发布必须指定页面或表单。");
    }
    const targets = await this.resolvePublishTargets(appId, body, pageIds, tableIds, { rejectPublicOnly: true });
    if (targets.pages.every(page => page.sharing) && targets.tables.every(table => table.sharing)) {
      throw new AgentGatewayError("UPDATE_NO_CHANGES", "所选页面与表单已发布到内部，无需创建申请。");
    }
    const baseSign = fingerprint({
      pages: targets.pages.map(page => [page.id, page.sharing]),
      tables: targets.tables.map(table => [table.id, table.sharing]),
    });
    const meta: AppPublishMeta = {
      pageIds: targets.pages.map(page => page.id),
      tableIds: targets.tables.map(table => table.id),
      pageNames: targets.pages.map(page => page.name),
      tableNames: targets.tables.map(table => table.name),
      beforePages: targets.pages.map(page => ({ id: page.id, sharing: page.sharing })),
      beforeTables: targets.tables.map(table => ({ id: table.id, sharing: table.sharing })),
    };
    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId,
      grantId,
      kind: AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH,
      action: AGENT_WRITE_ACTION.PUBLISH_INTERNAL,
      riskLevel: "L2",
      appId,
      baseSign,
      publishPages: meta.pageIds,
      publishTables: meta.tableIds,
      diffSummary: this.buildPublishSummary(meta),
      operationMeta: meta as unknown as Record<string, unknown>,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode,
    });
    this.assertProposalIntegrity(created.proposal);
    return created;
  }

  
  private async proposeLifecycle(
    context: AgentGatewayRequestContext,
    account: Account,
    action: string,
    input: AgentAppChangeProposalInput,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    this.assertAdminAccount(account);
    const { sessionId, grantId } = this.requireProposalContext(context);
    if (action === AGENT_WRITE_ACTION.IMPORT_APP) {
      return await this.proposeAppImport(context, input, sessionId, grantId);
    }
    const appId = normalizeText(input.appId);
    if (!appId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供应用标识。");
    }
    const lifecycle: Record<string, unknown> = {};
    let diffSummary = "";
    let riskLevel: "L1" | "L2" = "L1";

    if (action === AGENT_WRITE_ACTION.DELETE_APP) {
      const meta = await this.projectService.getNocodeMeta(appId, false).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或已删除。", { details: { appId } });
      }
      lifecycle.appName = meta.name || appId;
      riskLevel = "L2";
      diffSummary = `删除应用：${lifecycle.appName}`;
    } else if (action === AGENT_WRITE_ACTION.RESTORE_APP) {
      const meta = await this.projectService.getNocodeMeta(appId, true).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "回收站中不存在该应用。", { details: { appId } });
      }
      lifecycle.appName = meta.name || appId;
      diffSummary = `恢复应用：${lifecycle.appName}`;
    } else {
      const meta = await this.projectService.getNocodeMeta(appId, false).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或已删除。", { details: { appId } });
      }
      const parentId = normalizeText(input.parentId);
      if (parentId) {
        const group = await this.projectService.getNocodeGroup(parentId);
        if (!group) {
          throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标分组不存在。", { details: { parentId } });
        }
      }
      const copyData = input.copyData === true;
      lifecycle.appName = meta.name || appId;
      lifecycle.parentId = parentId;
      lifecycle.copyData = copyData;
      diffSummary = `复制应用：${lifecycle.appName}${copyData ? "（含数据）" : ""}`;
    }

    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId,
      grantId,
      kind: AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE,
      action: action as AgentWriteAction,
      riskLevel,
      appId,
      lifecycle,
      diffSummary,
      operationMeta: lifecycle,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode,
    });
    this.assertProposalIntegrity(created.proposal);
    return created;
  }

  
  private async proposeAppImport(
    context: AgentGatewayRequestContext,
    input: AgentAppChangeProposalInput,
    sessionId: string,
    grantId: string,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const fileName = normalizeText(input.fileName);
    if (!fileName) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用导入必须提供包文件名。");
    }
    const parentId = normalizeText(input.parentId);
    if (parentId) await this.requireGroup(parentId);
    const groupId = normalizeText(input.groupId);
    if (groupId) await this.requireGroup(groupId);
    const buffer = decodeAgentUploadBase64(
      input.contentBase64,
      AGENT_GATEWAY_MAX_APP_PACKAGE_BYTES,
      "应用包",
    );
    const staged = await stageAgentUpload(fileName, buffer);
    const lifecycle = {
      fileName: staged.fileName,
      size: staged.size,
      fileMd5: staged.fileMd5,
      parentId,
      groupId,
    };
    try {
      await this.assertAppPackageValid(staged.stagedPath);
      const created = await this.proposalService.create({
        tokenId: context.tokenId,
        traceId: context.traceId,
        principalAccountId: context.principalAccountId,
        agentClientId: context.clientId,
        sessionId,
        grantId,
        kind: AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE,
        action: AGENT_WRITE_ACTION.IMPORT_APP,
        riskLevel: "L2",
        appId: "",
        lifecycle,
        diffSummary: `导入应用包：${staged.fileName}`,
        operationMeta: { ...lifecycle, stagedPath: staged.stagedPath },
        idempotencyKey: normalizeText(input.idempotencyKey),
        approvalMode: context.approvalMode,
      });
      if (created.reused) {
        await removeStagedAgentUpload(staged.stagedPath);
      }
      this.assertProposalIntegrity(created.proposal);
      return created;
    } catch (error) {
      await removeStagedAgentUpload(staged.stagedPath);
      throw error;
    }
  }

  private async assertAppPackageValid(stagedPath: string): Promise<void> {
    const extension = path.extname(stagedPath).toLowerCase();
    if (extension !== ".bb" && extension !== ".zip") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用包文件名必须使用 .bb 或 .zip 扩展名。");
    }
    const invalidPackage = () => new AgentGatewayError(
      "WRITE_PAYLOAD_INVALID",
      "应用包不是有效的 .bb/.zip 压缩包，请重新导出后再试。",
    );
    await new Promise<void>((resolve, reject) => {
      yauzl.open(stagedPath, { lazyEntries: true }, (error, zipFile) => {
        if (error || !zipFile) {
          reject(invalidPackage());
          return;
        }
        let settled = false;
        let hasMainJson = false;
        const finish = (failure?: AgentGatewayError) => {
          if (settled) return;
          settled = true;
          zipFile.close();
          if (failure) {
            reject(failure);
          } else {
            resolve();
          }
        };
        zipFile.on("error", () => finish(invalidPackage()));
        zipFile.on("end", () => finish(
          hasMainJson
            ? undefined
            : new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用包缺少 main.json，无法导入。"),
        ));
        zipFile.on("entry", entry => {
          if (String(entry.fileName || "").replace(/\\/g, "/") === "main.json") {
            hasMainJson = true;
            finish();
            return;
          }
          zipFile.readEntry();
        });
        zipFile.readEntry();
      });
    });
  }

  private async proposeShare(
    context: AgentGatewayRequestContext,
    account: Account,
    action: string,
    input: AgentAppChangeProposalInput,
    body: NocodeBody,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const appId = normalizeText(input.appId);
    if (action === AGENT_WRITE_ACTION.PUBLISH_PUBLIC || action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC) {
      return await this.proposePublicShare(context, appId, action, input, body);
    }
    if (action === AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY
      || action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY) {
      return await this.proposePublicQuery(context, appId, action, input, body);
    }
    return await this.proposeRowShare(context, account, appId, action, input, body);
  }

  private async proposePublicShare(
    context: AgentGatewayRequestContext,
    appId: string,
    action: string,
    input: AgentAppChangeProposalInput,
    body: NocodeBody,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const { sessionId, grantId } = this.requireProposalContext(context);
    const pageIds = normalizeStringList(input.pageIds, "页面列表");
    const tableIds = normalizeStringList(input.tableIds, "表单列表");
    if (!pageIds.length && !tableIds.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "公共分享必须指定页面或表单。");
    }
    const pageMap = new Map(getAllPages(body.structure || []).map(page => [page.id, page]));
    const tableMap = new Map<string, Table>(
      (body.formData?.tables || []).map(table => [table.uid, table] as [string, Table]),
    );
    const pageStates = await Promise.all(pageIds.map(async pageId => {
      const page = pageMap.get(pageId);
      if (!page) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不属于该应用。", {
          details: { pageId },
        });
      }
      const pageBody = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
      if (!pageBody) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不存在。", { details: { pageId } });
      }
      return {
        id: pageId,
        name: page.name || pageId,
        sharing: pageBody.sharing === true,
        isPublicShare: pageBody.isPublicShare === true,
        shareExpireTime: pageBody.shareExpireTime || null,
        isNeedPassword: pageBody.isNeedPassword === true,
        hasPassword: Boolean(pageBody.password),
      };
    }));
    const tableStates = tableIds.map(tableId => {
      const table = tableMap.get(tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", {
          details: { tableId },
        });
      }
      return {
        id: tableId,
        name: table.alias || tableId,
        sharing: table.publish?.sharing === true,
        isPublicShare: table.publish?.isPublicShare === true,
        shareExpireTime: table.publish?.shareExpireTime || null,
        isNeedPassword: table.publish?.isNeedPassword === true,
        hasPassword: Boolean(table.publish?.password),
        rowShareEnabled: table.publish?.rowShareEnabled === true,
      };
    });
    const before = {
      pages: pageStates.map(item => [item.id, item.sharing, item.isPublicShare, item.shareExpireTime, item.isNeedPassword]),
      tables: tableStates.map(item => [
        item.id,
        item.sharing,
        item.isPublicShare,
        item.shareExpireTime,
        item.isNeedPassword,
        item.rowShareEnabled,
      ]),
    };
    if (action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC) {
      if (input.expireAt !== undefined || input.password !== undefined
        || input.isNeedPassword !== undefined || input.rowShareEnabled !== undefined) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "取消公共分享不能包含有效期、密码或行分享设置。");
      }
      if (pageStates.every(item => !item.sharing && !item.isPublicShare)
        && tableStates.every(item => !item.sharing && !item.isPublicShare)) {
        throw new AgentGatewayError("UPDATE_NO_CHANGES", "所选页面与表单未开启公共分享，无需创建申请。");
      }
      const share = { shareType: "public", pageIds, tableIds, published: false };
      return await this.createShareProposal(context, appId, action, {
        sessionId,
        grantId,
        idempotencyKey: requireIdempotencyKey(input),
        baseSign: fingerprint(before),
        share,
        diffSummary: this.buildPublicShareSummary("取消公共分享", pageStates, tableStates),
        operationMeta: this.buildPublicShareMeta("public", pageStates, tableStates, null, false, before),
      });
    }

    const expireAt = this.readExpireAt(input.expireAt);
    const password = this.readPassword(input.password);
    const explicitNeedPassword = typeof input.isNeedPassword === "boolean" ? input.isNeedPassword : undefined;
    const isNeedPassword = password ? true : (explicitNeedPassword === true);
    if (isNeedPassword && !password) {
      const missing = [...pageStates, ...tableStates].find(item => !item.hasPassword);
      if (missing) {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "开启密码访问时必须提供密码；目标当前没有可复用的密码。",
          { details: { targetId: missing.id } },
        );
      }
    }
    const rowShareEnabled = typeof input.rowShareEnabled === "boolean" ? input.rowShareEnabled : undefined;
    const unchanged = pageStates.every(item => (
      item.sharing && item.isPublicShare
      && item.shareExpireTime === expireAt
      && item.isNeedPassword === isNeedPassword
    )) && tableStates.every(item => (
      item.sharing && item.isPublicShare
      && item.shareExpireTime === expireAt
      && item.isNeedPassword === isNeedPassword
      && (rowShareEnabled === undefined || item.rowShareEnabled === rowShareEnabled)
    )) && !password;
    if (unchanged) {
      throw new AgentGatewayError("UPDATE_NO_CHANGES", "所选目标的公开分享设置没有变化，无需创建申请。");
    }
    const share = {
      shareType: "public",
      pageIds,
      tableIds,
      published: true,
      expireAt,
      isNeedPassword,
      ...(password ? { passwordHash: encodePassword(password) } : {}),
      ...(rowShareEnabled !== undefined ? { rowShareEnabled } : {}),
    };
    return await this.createShareProposal(context, appId, action, {
      sessionId,
      grantId,
      idempotencyKey: requireIdempotencyKey(input),
      baseSign: fingerprint(before),
      share,
      diffSummary: this.buildPublicShareSummary("开启公共分享", pageStates, tableStates, expireAt),
      operationMeta: this.buildPublicShareMeta("public", pageStates, tableStates, expireAt, isNeedPassword, before),
    });
  }

  private async proposePublicQuery(
    context: AgentGatewayRequestContext,
    appId: string,
    action: string,
    input: AgentAppChangeProposalInput,
    body: NocodeBody,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const { sessionId, grantId } = this.requireProposalContext(context);
    const tableId = normalizeText(input.tableId);
    if (!tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "公开查询必须指定表单。");
    }
    const table = (body.formData?.tables || []).find(item => item.uid === tableId);
    if (!table) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", { details: { tableId } });
    }
    const current = table.publish?.publicQuery || {};
    const fieldUIDs = new Set((table.fields || []).map(field => field.uid));
    const before = {
      tableId,
      enabled: current.enabled === true,
      shareExpireTime: current.shareExpireTime || null,
      isNeedPassword: current.isNeedPassword === true,
      conditionFieldUIDs: Array.isArray(current.conditionFieldUIDs) ? current.conditionFieldUIDs : null,
      displayFieldUIDs: Array.isArray(current.displayFieldUIDs) ? current.displayFieldUIDs : null,
    };
    if (action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY) {
      if (input.expireAt !== undefined || input.password !== undefined
        || input.isNeedPassword !== undefined
        || input.conditionFieldUIDs !== undefined || input.displayFieldUIDs !== undefined) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "关闭公开查询不能包含查询配置。");
      }
      if (!before.enabled) {
        throw new AgentGatewayError("UPDATE_NO_CHANGES", "该表单未开启公开查询，无需创建申请。");
      }
      const share = { shareType: "public_query", tableId, enabled: false };
      return await this.createShareProposal(context, appId, action, {
        sessionId,
        grantId,
        idempotencyKey: requireIdempotencyKey(input),
        baseSign: fingerprint(before),
        share,
        diffSummary: `关闭公开查询：${table.alias || tableId}`,
        operationMeta: {
          shareType: "public_query",
          tableId,
          tableIds: [tableId],
          tableNames: [table.alias || tableId],
          before,
        },
      });
    }

    const conditionFieldUIDs = input.conditionFieldUIDs === undefined
      ? undefined
      : this.normalizeQueryFieldUIDs(input.conditionFieldUIDs, fieldUIDs, "查询条件字段");
    const displayFieldUIDs = input.displayFieldUIDs === undefined
      ? undefined
      : this.normalizeQueryFieldUIDs(input.displayFieldUIDs, fieldUIDs, "查询显示字段");
    const expireAt = this.readExpireAt(input.expireAt);
    const password = this.readPassword(input.password);
    const explicitNeedPassword = typeof input.isNeedPassword === "boolean" ? input.isNeedPassword : undefined;
    const isNeedPassword = password ? true : (explicitNeedPassword === true);
    if (isNeedPassword && !password && !current.password) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "开启密码访问时必须提供密码。");
    }
    const unchanged = before.enabled
      && before.shareExpireTime === expireAt
      && before.isNeedPassword === isNeedPassword
      && (conditionFieldUIDs === undefined || fingerprint(before.conditionFieldUIDs) === fingerprint(conditionFieldUIDs))
      && (displayFieldUIDs === undefined || fingerprint(before.displayFieldUIDs) === fingerprint(displayFieldUIDs))
      && !password;
    if (unchanged) {
      throw new AgentGatewayError("UPDATE_NO_CHANGES", "公开查询设置没有变化，无需创建申请。");
    }
    const share = {
      shareType: "public_query",
      tableId,
      enabled: true,
      expireAt,
      isNeedPassword,
      ...(conditionFieldUIDs !== undefined ? { conditionFieldUIDs } : {}),
      ...(displayFieldUIDs !== undefined ? { displayFieldUIDs } : {}),
      ...(password ? { passwordHash: encodePassword(password) } : {}),
    };
    return await this.createShareProposal(context, appId, action, {
      sessionId,
      grantId,
      idempotencyKey: requireIdempotencyKey(input),
      baseSign: fingerprint(before),
      share,
      diffSummary: `开启公开查询：${table.alias || tableId}`,
      operationMeta: {
        shareType: "public_query",
        tableId,
        tableIds: [tableId],
        tableNames: [table.alias || tableId],
        expireAt,
        isNeedPassword,
        before,
      },
    });
  }

  private async proposeRowShare(
    context: AgentGatewayRequestContext,
    account: Account,
    appId: string,
    action: string,
    input: AgentAppChangeProposalInput,
    body: NocodeBody,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const { sessionId, grantId } = this.requireProposalContext(context);
    if (action === AGENT_WRITE_ACTION.CREATE_ROW_SHARE) {
      const tableId = normalizeText(input.tableId);
      const recordUuid = normalizeText(input.recordUuid);
      if (!tableId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "创建行分享必须指定表单。");
      }
      if (!recordUuid) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "创建行分享必须指定记录。");
      }
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", { details: { tableId } });
      }
      if (table.publish?.rowShareEnabled !== true) {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "该表单未开启行分享；请先用 publish_public 传入 rowShareEnabled=true 开启。",
          { details: { tableId } },
        );
      }
      if (!await this.recordExists(appId, table, recordUuid)) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标记录不存在或当前账号不可见。", {
          details: { tableId, recordUuid },
        });
      }
      const before = { tableId, recordUuid, rowShareEnabled: true };
      const share = { shareType: "row_share", tableId, recordUuid };
      return await this.createShareProposal(context, appId, action, {
        sessionId,
        grantId,
        idempotencyKey: requireIdempotencyKey(input),
        baseSign: fingerprint(before),
        share,
        diffSummary: `创建行分享：${table.alias || tableId}`,
        operationMeta: {
          shareType: "row_share",
          tableId,
          recordUuid,
          tableIds: [tableId],
          tableNames: [table.alias || tableId],
          before,
        },
      });
    }

    const token = normalizeText(input.token);
    const scope = normalizeText(input.scope);
    if (!token) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "调整行分享必须提供行分享标识（token）。");
    }
    if (scope !== "internal" && scope !== "public") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "行分享范围只支持 internal 或 public。");
    }
    const current = await this.projectService.getRowShareAccess(token, scope, true)
      .catch(() => null) as Record<string, unknown> | null;
    if (!current) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "行分享不存在或已失效。");
    }
    if (String(current.nocodeId || "") !== appId) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "行分享不属于该应用。");
    }
    const currentPublish = isRecord(current.publish) ? current.publish : {};
    const currentAccess = isRecord(current.access) ? current.access : {};
    const before = {
      token,
      scope,
      isNeedPassword: current.isNeedPassword === true,
      shareExpireTime: currentAccess.shareExpireTime ?? null,
      passwordEnabled: currentPublish.passwordEnabled === true,
      expireEnabled: currentPublish.expireEnabled === true,
    };
    const password = this.readPassword(input.password);
    const explicitNeedPassword = typeof input.isNeedPassword === "boolean" ? input.isNeedPassword : undefined;
    if (input.expireAt === undefined && explicitNeedPassword === undefined && !password) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "调整行分享至少需要提供 isNeedPassword、expireAt 或 password 之一。");
    }
    const isNeedPassword = password ? true : (explicitNeedPassword ?? before.isNeedPassword);
    if (isNeedPassword && !password && !before.isNeedPassword) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "开启密码访问时必须提供密码。");
    }
    const expireAt = input.expireAt === undefined
      ? before.shareExpireTime
      : this.readExpireAt(input.expireAt);
    const share = {
      shareType: "row_share",
      tableId: String(current.tableUID || ""),
      recordUuid: String(current.rowUUID || ""),
      token,
      scope,
      isNeedPassword,
      expireAt,
      ...(password ? { passwordEncrypted: aes256Encode(SHARE_PASSWORD_KEY, SHARE_PASSWORD_IV, password) } : {}),
    };
    return await this.createShareProposal(context, appId, action, {
      sessionId,
      grantId,
      idempotencyKey: requireIdempotencyKey(input),
      baseSign: fingerprint(before),
      share,
      diffSummary: `调整行分享访问：${scope === "internal" ? "内部访问" : "公开访问"}`,
      operationMeta: {
        shareType: "row_share",
        tableId: String(current.tableUID || ""),
        recordUuid: String(current.rowUUID || ""),
        token,
        scope,
        isNeedPassword,
        expireAt,
        before,
      },
    });
  }

  private async createShareProposal(
    context: AgentGatewayRequestContext,
    appId: string,
    action: string,
    input: {
      sessionId: string;
      grantId: string;
      idempotencyKey: string;
      baseSign: string;
      share: Record<string, unknown>;
      diffSummary: string;
      operationMeta: Record<string, unknown>;
    },
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId: input.sessionId,
      grantId: input.grantId,
      kind: AGENT_WRITE_PROPOSAL_KIND.APP_SHARE,
      action: action as AgentWriteAction,
      riskLevel: "L2",
      appId,
      baseSign: input.baseSign,
      share: input.share,
      diffSummary: input.diffSummary,
      operationMeta: input.operationMeta,
      idempotencyKey: input.idempotencyKey,
      approvalMode: context.approvalMode,
    });
    this.assertProposalIntegrity(created.proposal);
    return created;
  }

  private async proposeStructure(
    context: AgentGatewayRequestContext,
    account: Account,
    action: string,
    input: AgentAppChangeProposalInput,
    body: NocodeBody,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    const appId = normalizeText(input.appId);
    const { sessionId, grantId } = this.requireProposalContext(context);
    if (action === AGENT_WRITE_ACTION.DELETE_PAGE) {
      const pageId = normalizeText(input.pageId) || normalizeText(input.tableIds);
      if (!pageId) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除页面必须指定页面标识。");
      }
      const page = getAllPages(body.structure || []).find(item => item.id === pageId);
      if (!page) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不属于该应用。", { details: { pageId } });
      }
      const structure = { targetType: "page", pageId };
      const created = await this.proposalService.create({
        tokenId: context.tokenId,
        traceId: context.traceId,
        principalAccountId: context.principalAccountId,
        agentClientId: context.clientId,
        sessionId,
        grantId,
        kind: AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE,
        action: action as AgentWriteAction,
        riskLevel: "L2",
        appId,
        structure,
        diffSummary: `删除页面：${page.name || pageId}`,
        operationMeta: {
          targetType: "page",
          targetId: pageId,
          targetName: page.name || pageId,
        },
        idempotencyKey: requireIdempotencyKey(input),
        approvalMode: context.approvalMode,
      });
      this.assertProposalIntegrity(created.proposal);
      return created;
    }

    const tableId = normalizeText(input.tableId);
    if (!tableId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "删除表单必须指定表单标识。");
    }
    const table = (body.formData?.tables || []).find(item => item.uid === tableId);
    if (!table) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", { details: { tableId } });
    }
    if (table.meta?.extra?.primaryTable?.length === 2) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "子表单不能单独删除，请删除其主表单。");
    }
    const tableIds = this.collectFormTableUIDs(body.formData, tableId);
    const recordCount = await this.countFormRecords(appId, body, tableIds);
    const allowDataLoss = input.allowDataLoss === true;
    if (recordCount > 0 && !allowDataLoss) {
      throw new AgentGatewayError(
        "WRITE_CONFIRM_REQUIRED",
        `表单中仍有 ${recordCount} 条记录；确认删除请传入 allowDataLoss=true。`,
        { details: { recordCount, tableId } },
      );
    }
    const structure = { targetType: "form", tableId, tableIds, recordCount, allowDataLoss };
    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId,
      grantId,
      kind: AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE,
      action: action as AgentWriteAction,
      riskLevel: "L2",
      appId,
      structure,
      diffSummary: `删除表单：${table.alias || tableId}${recordCount > 0 ? `（含 ${recordCount} 条记录）` : ""}`,
      operationMeta: {
        targetType: "form",
        targetId: tableId,
        targetName: table.alias || tableId,
        tableIds,
        recordCount,
        allowDataLoss,
      } satisfies AppStructureMeta,
      idempotencyKey: requireIdempotencyKey(input),
      approvalMode: context.approvalMode,
    });
    this.assertProposalIntegrity(created.proposal);
    return created;
  }

  private readExpireAt(value: unknown): number | null {
    if (value === undefined || value === null || value === "") return null;
    const expireAt = Number(value);
    if (!Number.isFinite(expireAt) || expireAt <= 0) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "有效期必须是毫秒时间戳。");
    }
    if (expireAt <= Date.now()) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "有效期必须晚于当前时间。");
    }
    return expireAt;
  }

  private readPassword(value: unknown): string {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string" || !value.trim()) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "密码必须是非空字符串。");
    }
    return value;
  }

  private normalizeQueryFieldUIDs(value: unknown, allowedFieldUIDs: Set<string>, label: string): string[] {
    const fieldUIDs = normalizeStringList(value, label);
    const invalid = fieldUIDs.find(uid => !allowedFieldUIDs.has(uid));
    if (invalid) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}包含不属于该表单的字段。`, {
        details: { fieldUID: invalid },
      });
    }
    return fieldUIDs;
  }

  private async recordExists(appId: string, table: Table, recordUuid: string): Promise<boolean> {
    const uuidField = getUUIDSystemField(table.fields);
    if (!uuidField?.uid) return false;
    const buckets = await this.formDataService.getData(appId, [table.uid], {
      filters: {
        [table.uid]: [{ [uuidField.uid]: recordUuid }],
      },
      limit: 1,
    }, { skipReadPermission: true });
    return (buckets || []).some(bucket => (bucket?.rows || []).length > 0);
  }

  
  private collectFormTableUIDs(formData: NocodeFormData | undefined, tableId: string): string[] {
    const tables = formData?.tables || [];
    const result = new Set<string>();
    const queue = [tableId];
    while (queue.length) {
      const uid = queue.shift();
      if (!uid || result.has(uid)) continue;
      const table = tables.find(item => item.uid === uid);
      if (!table) continue;
      result.add(uid);
      const referenced = (table.fields || [])
        .map(field => field.meta?.extra?.subTableUID?.[1])
        .filter(Boolean) as string[];
      const owned = tables
        .filter(item => item.meta?.extra?.primaryTable?.[1] === uid)
        .map(item => item.uid);
      queue.push(...referenced, ...owned);
    }
    return Array.from(result);
  }

  private async countFormRecords(appId: string, body: NocodeBody, tableIds: string[]): Promise<number> {
    const tables = new Set((body.formData?.tables || []).map(table => table.uid));
    let total = 0;
    for (const tableId of tableIds) {
      if (!tables.has(tableId as Table["uid"])) continue;
      const buckets = await this.formDataService.getData(appId, [tableId], { limit: 1 }, { skipReadPermission: true });
      const bucket = (buckets || []).find(item => item?.tableId === tableId);
      total += Number(bucket?.count ?? bucket?.rows?.length ?? 0);
    }
    return total;
  }

  private buildPublicShareSummary(
    prefix: string,
    pageStates: AppSharePageState[],
    tableStates: AppShareTableState[],
    expireAt?: number | null,
  ): string {
    const parts: string[] = [];
    if (pageStates.length) parts.push(`${pageStates.length} 个页面`);
    if (tableStates.length) parts.push(`${tableStates.length} 个表单`);
    const expire = expireAt
      ? `，有效期至 ${dayjs(expireAt).format("YYYY-MM-DD HH:mm")}`
      : "，长期有效";
    return `${prefix}：${parts.join("、")}${expire}`;
  }

  private buildPublicShareMeta(
    shareType: AppShareMeta["shareType"],
    pageStates: AppSharePageState[],
    tableStates: AppShareTableState[],
    expireAt: number | null,
    isNeedPassword: boolean,
    before: unknown,
  ): AppShareMeta {
    return {
      shareType,
      pageIds: pageStates.map(item => item.id),
      tableIds: tableStates.map(item => item.id),
      pageNames: pageStates.map(item => item.name),
      tableNames: tableStates.map(item => item.name),
      expireAt,
      isNeedPassword,
      before,
    };
  }
  async proposeGroupChange(
    context: AgentGatewayRequestContext,
    account: Account,
    input: AgentAppChangeProposalInput,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    this.assertAdminAccount(account);
    const action = normalizeText(input.action);
    if (!GROUP_ACTIONS.has(action)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分组管理动作不合法。");
    }
    const { sessionId, grantId } = this.requireProposalContext(context);
    const lifecycle: Record<string, unknown> = {};
    let diffSummary = "";

    if (action === AGENT_WRITE_ACTION.CREATE_GROUP) {
      const name = this.normalizeGroupName(input.name);
      lifecycle.name = name;
      diffSummary = `创建分组：${name}`;
    } else if (action === AGENT_WRITE_ACTION.RENAME_GROUP) {
      const groupId = normalizeText(input.groupId);
      const group = await this.requireGroup(groupId);
      const name = this.normalizeGroupName(input.name);
      lifecycle.groupId = groupId;
      lifecycle.targetId = groupId;
      lifecycle.name = name;
      diffSummary = `重命名分组：${group.name} → ${name}`;
    } else if (action === AGENT_WRITE_ACTION.DELETE_GROUP) {
      const groupId = normalizeText(input.groupId);
      const group = await this.requireGroup(groupId);
      lifecycle.groupId = groupId;
      lifecycle.targetId = groupId;
      lifecycle.groupName = group.name;
      diffSummary = `删除分组：${group.name}`;
    } else if (action === AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP) {
      const groupId = normalizeText(input.groupId);
      const group = await this.requireGroup(groupId);
      const appIds = this.normalizeAppIds(input.appIds);
      lifecycle.groupId = groupId;
      lifecycle.appIds = appIds;
      lifecycle.targetId = groupId;
      diffSummary = `移动 ${appIds.length} 个应用到分组：${group.name}`;
    } else if (action === AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP) {
      const appIds = this.normalizeAppIds(input.appIds);
      lifecycle.appIds = appIds;
      lifecycle.targetId = appIds[0];
      diffSummary = `移出分组：${appIds.length} 个应用`;
    } else {
      const items = this.normalizeSortItems(input.items);
      lifecycle.items = items;
      lifecycle.targetId = items[0].id;
      diffSummary = action === AGENT_WRITE_ACTION.SORT_GROUPS
        ? `调整 ${items.length} 个分组的排序`
        : `调整 ${items.length} 个应用的排序`;
    }

    const created = await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: context.principalAccountId,
      agentClientId: context.clientId,
      sessionId,
      grantId,
      kind: AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE,
      action: action as AgentWriteAction,
      riskLevel: "L1",
      appId: "",
      lifecycle,
      diffSummary,
      operationMeta: lifecycle,
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode,
    });
    this.assertProposalIntegrity(created.proposal);
    return created;
  }

  
  async assertConfirmable(proposal: AgentWriteProposal, account: Account): Promise<void> {
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE) {
      await this.assertLifecycleConfirmable(proposal, account);
      return;
    }
    await this.appPermission.assertCanManageApp(account.id!, proposal.appId);
    const body = await this.loadBody(proposal.appId);
    const meta = proposal.operationMeta || {};
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS) {
      const permissionType = meta.permissionType;
      if (permissionType !== "application" && permissionType !== "page") {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      const before = body.permissions?.[permissionType] ?? (permissionType === "page" ? {} : null);
      if (fingerprint(before) !== fingerprint(meta.before)) {
        throw new AgentGatewayError("PERMISSION_CHANGED", "应用权限已发生变化，请重新提议。");
      }
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH) {
      const pageIds = Array.isArray(meta.pageIds) ? meta.pageIds.map(item => String(item)) : [];
      const tableIds = Array.isArray(meta.tableIds) ? meta.tableIds.map(item => String(item)) : [];
      const targets = await this.resolvePublishTargets(proposal.appId, body, pageIds, tableIds, { rejectPublicOnly: true });
      const current = {
        pages: targets.pages.map(page => [page.id, page.sharing]),
        tables: targets.tables.map(table => [table.id, table.sharing]),
      };
      const before = {
        pages: (Array.isArray(meta.beforePages) ? meta.beforePages : [])
          .map((item: { id?: unknown; sharing?: unknown }) => [String(item.id || ""), item.sharing === true]),
        tables: (Array.isArray(meta.beforeTables) ? meta.beforeTables : [])
          .map((item: { id?: unknown; sharing?: unknown }) => [String(item.id || ""), item.sharing === true]),
      };
      if (fingerprint(current) !== fingerprint(before)) {
        throw new AgentGatewayError("PERMISSION_CHANGED", "发布状态已发生变化，请重新提议。");
      }
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE) {
      await this.assertShareConfirmable(proposal);
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) {
      await this.assertStructureConfirmable(proposal);
      return;
    }
    throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请类型与执行器不匹配。");
  }

  async execute(proposal: AgentWriteProposal, account: Account): Promise<AgentWriteProposalResult> {
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE) {
      return await this.executeLifecycle(proposal, account);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE) {
      return await this.executeShare(proposal, account);
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) {
      return await this.executeStructure(proposal);
    }
    await this.assertConfirmable(proposal, account);
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS) {
      const meta = proposal.operationMeta as unknown as AppAccessMeta;
      const permissionType = meta.permissionType;
      await this.projectService.saveNocodePermissions(proposal.appId, permissionType, meta.after);
      const body = await this.loadBody(proposal.appId);
      if (fingerprint(body.permissions?.[permissionType] ?? null) !== fingerprint(meta.after)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "权限保存后回读不一致。");
      }
      return {
        recordCreated: false,
        recordUpdated: false,
        flowTriggeredByProposal: false,
        verified: true,
        partial: false,
        fieldCount: 0,
        permissionsUpdated: true,
        appId: proposal.appId,
      };
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_PUBLISH) {
      const meta = proposal.operationMeta as unknown as AppPublishMeta;
      const body = await this.loadBody(proposal.appId);
      const pageBodies = await Promise.all(meta.pageIds.map(async pageId => {
        const pageBody = await this.projectService.getProjectBody(proposal.appId, pageId);
        return { ...pageBody, sharing: true } as ProjectBody;
      }));
      const tables = this.buildPublishTables(body, meta.tableIds);
      await this.projectService.updateNocodeProjects(proposal.appId, {}, pageBodies, tables, []);
      await this.verifyPublished(proposal.appId, meta);
      return {
        recordCreated: false,
        recordUpdated: false,
        flowTriggeredByProposal: false,
        verified: true,
        partial: false,
        fieldCount: 0,
        published: true,
        appId: proposal.appId,
      };
    }
    throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请类型与执行器不匹配。");
  }

  
  private async assertLifecycleConfirmable(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<void> {
    this.assertAdminAccount(account);
    this.assertProposalIntegrity(proposal);
    const lifecycle = this.readLifecycle(proposal);
    if (proposal.action === AGENT_WRITE_ACTION.IMPORT_APP) {
      await verifyAgentStagedUpload(
        this.readImportStagedPath(proposal),
        { size: Number(lifecycle.size), fileMd5: normalizeText(lifecycle.fileMd5) },
        "应用包",
      );
      const parentId = normalizeText(lifecycle.parentId);
      if (parentId) await this.requireGroup(parentId);
      const groupId = normalizeText(lifecycle.groupId);
      if (groupId) await this.requireGroup(groupId);
      return;
    }
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_APP) {
      const meta = await this.projectService.getNocodeMeta(proposal.appId, false).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或已删除。");
      }
      return;
    }
    if (proposal.action === AGENT_WRITE_ACTION.RESTORE_APP) {
      const meta = await this.projectService.getNocodeMeta(proposal.appId, true).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "回收站中不存在该应用。");
      }
      return;
    }
    if (proposal.action === AGENT_WRITE_ACTION.COPY_APP) {
      const meta = await this.projectService.getNocodeMeta(proposal.appId, false).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或已删除。");
      }
      const parentId = normalizeText(lifecycle.parentId);
      if (parentId) await this.requireGroup(parentId);
      return;
    }
    if (proposal.action === AGENT_WRITE_ACTION.RENAME_GROUP
      || proposal.action === AGENT_WRITE_ACTION.DELETE_GROUP
      || proposal.action === AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP) {
      await this.requireGroup(normalizeText(lifecycle.groupId));
    }
  }

  private async executeLifecycle(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalResult> {
    await this.assertLifecycleConfirmable(proposal, account);
    const lifecycle = this.readLifecycle(proposal);
    const base: AgentWriteProposalResult = {
      recordCreated: false,
      recordUpdated: false,
      flowTriggeredByProposal: false,
      verified: true,
      partial: false,
      fieldCount: 0,
      appId: proposal.appId,
    };
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_APP) {
      await this.projectService.deleteNocode(proposal.appId);
      const meta = await this.projectService.getNocodeMeta(proposal.appId, true).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "应用删除后回读不一致。");
      }
      return { ...base, appDeleted: true };
    }
    if (proposal.action === AGENT_WRITE_ACTION.RESTORE_APP) {
      await this.projectService.restoreNocodeList([proposal.appId]);
      const meta = await this.projectService.getNocodeMeta(proposal.appId, false).catch(() => null);
      if (!meta) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "应用恢复后回读不一致。");
      }
      return { ...base, appRestored: true };
    }
    if (proposal.action === AGENT_WRITE_ACTION.COPY_APP) {
      const { meta: copied, idMaps } = await this.projectService.copyNocodeWithIdMaps(
        proposal.appId,
        normalizeText(lifecycle.parentId),
        lifecycle.copyData === true,
      );
      if (!copied?.id) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "应用复制未返回新应用。");
      }
      await this.copyAppBindings(proposal.appId, copied.id, idMaps);
      return { ...base, appId: copied.id, copiedAppId: copied.id };
    }
    if (proposal.action === AGENT_WRITE_ACTION.IMPORT_APP) {
      const stagedPath = this.readImportStagedPath(proposal);
      try {
        const imported = await this.projectService.importNocodeWithInit(stagedPath, {
          filename: normalizeText(lifecycle.fileName),
          ...(normalizeText(lifecycle.parentId) ? { parentId: normalizeText(lifecycle.parentId) } : {}),
          ...(normalizeText(lifecycle.groupId) ? { groupId: normalizeText(lifecycle.groupId) } : {}),
        }, account);
        if (!imported?.meta?.id) {
          throw new AgentGatewayError("WRITE_VERIFY_FAILED", imported?.reason || "应用包导入未返回新应用。");
        }
        return {
          ...base,
          appId: imported.meta.id,
          appImported: true,
          importedAppId: imported.meta.id,
          importedAppName: imported.meta.name || imported.meta.id,
        };
      } finally {
        await removeStagedAgentUpload(stagedPath);
      }
    }
    if (proposal.action === AGENT_WRITE_ACTION.CREATE_GROUP) {
      const name = this.normalizeGroupName(lifecycle.name);
      const group = await this.projectService.createNocodeGroup(name);
      if (!group?.id) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "创建分组未返回分组标识。");
      }
      proposal.targetUuid = group.id;
      await this.proposalService.setTargetUuid(proposal.id, group.id);
      return { ...base, groupUpdated: true, groupId: group.id };
    }
    if (proposal.action === AGENT_WRITE_ACTION.RENAME_GROUP) {
      const groupId = normalizeText(lifecycle.groupId);
      const name = this.normalizeGroupName(lifecycle.name);
      await this.projectService.renameNocodeGroup(groupId, name);
      const group = await this.projectService.getNocodeGroup(groupId);
      if (group?.name !== name) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组重命名后回读不一致。");
      }
      return { ...base, groupUpdated: true };
    }
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_GROUP) {
      const groupId = normalizeText(lifecycle.groupId);
      await this.projectService.deleteNocodeGroup(groupId);
      const group = await this.projectService.getNocodeGroup(groupId);
      if (group) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组删除后仍可读取。");
      }
      return { ...base, groupUpdated: true };
    }
    if (proposal.action === AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP
      || proposal.action === AGENT_WRITE_ACTION.REMOVE_APPS_FROM_GROUP) {
      const appIds = this.readLifecycleAppIds(lifecycle);
      const groupId = normalizeText(lifecycle.groupId);
      const moved = proposal.action === AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP
        ? await this.projectService.moveNocodesToGroup(appIds, groupId)
        : await this.projectService.removeNocodesFromGroup(appIds);
      if (!Array.isArray(moved) || !moved.length) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组移动未生效。");
      }
      const expectedGroupId = proposal.action === AGENT_WRITE_ACTION.MOVE_APPS_TO_GROUP ? groupId : "";
      for (const appId of appIds) {
        const meta = await this.projectService.getNocodeMeta(appId).catch(() => null);
        if (!meta) {
          throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组移动后应用不存在。", {
            details: { appId },
          });
        }
        if ((meta.groupId || "") !== expectedGroupId) {
          throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组状态回读不一致。", {
            details: { appId },
          });
        }
      }
      return { ...base, groupUpdated: true };
    }
    if (proposal.action === AGENT_WRITE_ACTION.SORT_GROUPS
      || proposal.action === AGENT_WRITE_ACTION.SORT_APPS) {
      const items = this.readLifecycleSortItems(lifecycle);
      if (proposal.action === AGENT_WRITE_ACTION.SORT_GROUPS) {
        await this.projectService.updateGroupSort(items);
        for (const item of items) {
          const group = await this.projectService.getNocodeGroup(item.id);
          if (!group || group.sort !== item.sort) {
            throw new AgentGatewayError("WRITE_VERIFY_FAILED", "分组排序回读不一致。", {
              details: { groupId: item.id },
            });
          }
        }
      } else {
        await this.projectService.updateNocodeSort(items);
        for (const item of items) {
          const meta = await this.projectService.getNocodeMeta(item.id).catch(() => null);
          if (!meta || meta.sort !== item.sort) {
            throw new AgentGatewayError("WRITE_VERIFY_FAILED", "应用排序回读不一致。", {
              details: { appId: item.id },
            });
          }
        }
      }
      return { ...base, groupUpdated: true };
    }
    throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请类型与执行器不匹配。");
  }

  private async copyAppBindings(
    sourceAppId: string,
    targetAppId: string,
    idMaps?: CopiedNocodeInternalIdMaps,
  ): Promise<void> {
    const repository = this.entityManager.getRepository(AgentAppBinding);
    const sourceRows = await repository.find({ appId: sourceAppId });
    if (!sourceRows.length) return;
    for (const source of sourceRows) {
      const binding = new AgentAppBinding();
      binding.runId = "";
      binding.appId = targetAppId;
      binding.objectType = source.objectType;
      binding.objectKey = source.objectKey;
      binding.objectId = this.resolveCopiedBindingObjectId(source, idMaps);
      binding.parentKey = source.parentKey;
      repository.persist(binding);
    }
    await repository.flush();
  }

  private resolveCopiedBindingObjectId(
    binding: AgentAppBinding,
    idMaps?: CopiedNocodeInternalIdMaps,
  ): string {
    const objectId = normalizeText(binding.objectId);
    if (!objectId || !idMaps) return objectId;
    if (binding.objectType === "page") {
      return idMaps.pageIdMap[objectId] || objectId;
    }
    // flow 绑定存的是触发节点 nocodeId（fl_ 开头），复制时保持不变，映射不到时原样保留。
    return idMaps.uidMap[objectId] || objectId;
  }

  private async assertShareConfirmable(proposal: AgentWriteProposal): Promise<void> {
    this.assertProposalIntegrity(proposal);
    const share = this.readShare(proposal);
    const shareType = normalizeText(share.shareType);
    const body = await this.loadBody(proposal.appId);
    if (shareType === "public") {
      const pageIds = normalizeStringList(share.pageIds, "页面列表");
      const tableIds = normalizeStringList(share.tableIds, "表单列表");
      const pageMap = new Set(getAllPages(body.structure || []).map(page => page.id));
      const tableMap = new Map<string, Table>(
        (body.formData?.tables || []).map(table => [table.uid, table] as [string, Table]),
      );
      const pages = await Promise.all(pageIds.map(async pageId => {
        if (!pageMap.has(pageId)) {
          throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不属于该应用。", { details: { pageId } });
        }
        const pageBody = await this.projectService.getProjectBody(proposal.appId, pageId).catch(() => null);
        if (!pageBody) {
          throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不存在。", { details: { pageId } });
        }
        return [
          pageId,
          pageBody.sharing === true,
          pageBody.isPublicShare === true,
          pageBody.shareExpireTime || null,
          pageBody.isNeedPassword === true,
        ];
      }));
      const tables = tableIds.map(tableId => {
        const table = tableMap.get(tableId);
        if (!table) {
          throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", { details: { tableId } });
        }
        return [
          tableId,
          table.publish?.sharing === true,
          table.publish?.isPublicShare === true,
          table.publish?.shareExpireTime || null,
          table.publish?.isNeedPassword === true,
          table.publish?.rowShareEnabled === true,
        ];
      });
      if (fingerprint({ pages, tables }) !== proposal.baseSign) {
        throw new AgentGatewayError("PERMISSION_CHANGED", "分享状态已发生变化，请重新提议。");
      }
      return;
    }
    if (shareType === "public_query") {
      const tableId = normalizeText(share.tableId);
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", { details: { tableId } });
      }
      const current = table.publish?.publicQuery || {};
      const before = {
        tableId,
        enabled: current.enabled === true,
        shareExpireTime: current.shareExpireTime || null,
        isNeedPassword: current.isNeedPassword === true,
        conditionFieldUIDs: Array.isArray(current.conditionFieldUIDs) ? current.conditionFieldUIDs : null,
        displayFieldUIDs: Array.isArray(current.displayFieldUIDs) ? current.displayFieldUIDs : null,
      };
      if (fingerprint(before) !== proposal.baseSign) {
        throw new AgentGatewayError("PERMISSION_CHANGED", "公开查询设置已发生变化，请重新提议。");
      }
      return;
    }
    const token = normalizeText(share.token);
    if (!token) {
      const tableId = normalizeText(share.tableId);
      const recordUuid = normalizeText(share.recordUuid);
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table || table.publish?.rowShareEnabled !== true) {
        throw new AgentGatewayError("PERMISSION_CHANGED", "表单行分享已关闭，请重新提议。");
      }
      if (!await this.recordExists(proposal.appId, table, recordUuid)) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标记录不存在。", { details: { tableId, recordUuid } });
      }
      return;
    }
    const scope = share.scope === "public" ? "public" : "internal";
    const current = await this.projectService.getRowShareAccess(token, scope, true).catch(() => null);
    if (!current) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "行分享不存在或已失效。");
    }
    const currentPublish = isRecord(current.publish) ? current.publish : {};
    const currentAccess = isRecord(current.access) ? current.access : {};
    const before = {
      token,
      scope,
      isNeedPassword: current.isNeedPassword === true,
      shareExpireTime: currentAccess.shareExpireTime ?? null,
      passwordEnabled: currentPublish.passwordEnabled === true,
      expireEnabled: currentPublish.expireEnabled === true,
    };
    if (fingerprint(before) !== proposal.baseSign) {
      throw new AgentGatewayError("PERMISSION_CHANGED", "行分享访问设置已发生变化，请重新提议。");
    }
  }

  private async assertStructureConfirmable(proposal: AgentWriteProposal): Promise<void> {
    this.assertProposalIntegrity(proposal);
    const structure = this.readStructure(proposal);
    const body = await this.loadBody(proposal.appId);
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_PAGE) {
      const pageId = normalizeText(structure.pageId);
      if (!getAllPages(body.structure || []).some(page => page.id === pageId)) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不存在。", { details: { pageId } });
      }
      return;
    }
    const tableId = normalizeText(structure.tableId);
    const table = (body.formData?.tables || []).find(item => item.uid === tableId);
    if (!table) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不存在。", { details: { tableId } });
    }
    if (table.meta?.extra?.primaryTable?.length === 2) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "目标已成为子表单，请重新提议。");
    }
    const tableIds = this.collectFormTableUIDs(body.formData, tableId);
    if (fingerprint(tableIds) !== fingerprint(Array.isArray(structure.tableIds) ? structure.tableIds : [])) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "表单结构已发生变化，请重新提议。");
    }
    const recordCount = await this.countFormRecords(proposal.appId, body, tableIds);
    if (recordCount !== Number(structure.recordCount || 0)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "表单数据已发生变化，请重新提议。");
    }
  }

  private async executeShare(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalResult> {
    await this.assertShareConfirmable(proposal);
    const share = this.readShare(proposal);
    const base: AgentWriteProposalResult = {
      recordCreated: false,
      recordUpdated: false,
      flowTriggeredByProposal: false,
      verified: true,
      partial: false,
      fieldCount: 0,
      appId: proposal.appId,
    };
    if (proposal.action === AGENT_WRITE_ACTION.PUBLISH_PUBLIC
      || proposal.action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC) {
      return await this.designLock.withLock(proposal.appId, async () => {
        const published = share.published === true;
        const pageIds = normalizeStringList(share.pageIds, "页面列表");
        const tableIds = normalizeStringList(share.tableIds, "表单列表");
        const expireAt = share.expireAt === undefined || share.expireAt === null
          ? null
          : Number(share.expireAt);
        const isNeedPassword = published && share.isNeedPassword === true;
        const passwordHash = typeof share.passwordHash === "string" ? share.passwordHash : "";
        const rowShareEnabled = typeof share.rowShareEnabled === "boolean" ? share.rowShareEnabled : undefined;
        const pageBodies: ProjectBody[] = [];
        for (const pageId of pageIds) {
          const pageBody = await this.projectService.getProjectBody(proposal.appId, pageId);
          const next: ProjectBody = {
            ...pageBody,
            sharing: published,
            isPublicShare: published,
            shareExpireTime: published && expireAt ? expireAt : undefined,
            isNeedPassword,
          };
          if (published && passwordHash) {
            next.password = passwordHash;
            next.encrypted = true;
          } else if (published && !isNeedPassword) {
            next.password = undefined;
            next.encrypted = true;
          }
          if (passwordHash || !isNeedPassword) {
            await this.projectService.saveProjectBody(proposal.appId, pageId, next);
          }
          pageBodies.push({ ...next, password: undefined, encrypted: true });
        }
        const tables = (await this.loadBody(proposal.appId)).formData?.tables
          ?.filter(table => tableIds.includes(table.uid))
          .map(table => {
            const publish = {
              ...(table.publish || {}),
              sharing: published,
              isPublicShare: published,
              shareExpireTime: published && expireAt ? expireAt : undefined,
              isNeedPassword,
              rowShareEnabled: published
                ? (rowShareEnabled !== undefined ? rowShareEnabled : table.publish?.rowShareEnabled === true)
                : false,
            } as Table["publish"];
            if (published && passwordHash) {
              publish.password = passwordHash;
              publish.encrypted = true;
            } else if (!published || !isNeedPassword) {
              publish.password = undefined;
              publish.encrypted = true;
            }
            return { ...table, publish };
          }) || [];
        await this.projectService.updateNocodeProjects(proposal.appId, {}, pageBodies, tables, []);
        await this.verifyPublicShare(proposal.appId, {
          pageIds,
          tableIds,
          published,
          expireAt,
          isNeedPassword,
        });
        return { ...base, shared: published, unshared: !published };
      });
    }
    if (proposal.action === AGENT_WRITE_ACTION.PUBLISH_PUBLIC_QUERY
      || proposal.action === AGENT_WRITE_ACTION.UNPUBLISH_PUBLIC_QUERY) {
      return await this.designLock.withLock(proposal.appId, async () => {
        const tableId = normalizeText(share.tableId);
        const body = await this.loadBody(proposal.appId);
        const table = (body.formData?.tables || []).find(item => item.uid === tableId);
        if (!table) {
          throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不存在。", { details: { tableId } });
        }
        const published = share.enabled === true;
        const expireAt = share.expireAt === undefined || share.expireAt === null
          ? null
          : Number(share.expireAt);
        const isNeedPassword = published && share.isNeedPassword === true;
        const passwordHash = typeof share.passwordHash === "string" ? share.passwordHash : "";
        const publicQuery = {
          ...(table.publish?.publicQuery || {}),
          enabled: published,
          shareExpireTime: published && expireAt ? expireAt : null,
          isNeedPassword,
        };
        if (published) {
          if (passwordHash) {
            publicQuery.password = passwordHash;
            publicQuery.encrypted = true;
          } else if (!isNeedPassword) {
            publicQuery.password = undefined;
            publicQuery.encrypted = true;
          }
          if (Array.isArray(share.conditionFieldUIDs)) {
            publicQuery.conditionFieldUIDs = share.conditionFieldUIDs.map(item => String(item));
          }
          if (Array.isArray(share.displayFieldUIDs)) {
            publicQuery.displayFieldUIDs = share.displayFieldUIDs.map(item => String(item));
          }
        } else {
          publicQuery.password = undefined;
          publicQuery.encrypted = true;
        }
        await this.projectService.updateNocodeProjects(proposal.appId, {}, [], [{
          ...table,
          publish: { ...(table.publish || {}), publicQuery },
        }], []);
        const verifyBody = await this.loadBody(proposal.appId);
        const verifyTable = (verifyBody.formData?.tables || []).find(item => item.uid === tableId);
        if ((verifyTable?.publish?.publicQuery?.enabled === true) !== published) {
          throw new AgentGatewayError("WRITE_VERIFY_FAILED", "公开查询状态回读不一致。", { details: { tableId } });
        }
        return { ...base, publicQueryUpdated: true };
      });
    }
    if (proposal.action === AGENT_WRITE_ACTION.CREATE_ROW_SHARE) {
      const tableId = normalizeText(share.tableId);
      const recordUuid = normalizeText(share.recordUuid);
      const rowShare = await this.projectService.createOrGetRowShare(
        proposal.appId,
        tableId as Table["uid"],
        recordUuid,
        String(account.id || ""),
      );
      if (!rowShare?.internalToken || !rowShare?.publicToken) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "行分享创建未返回访问令牌。");
      }
      return {
        ...base,
        rowShareCreated: true,
        rowShareInternalToken: rowShare.internalToken,
        rowSharePublicToken: rowShare.publicToken,
      };
    }
    return await this.designLock.withLock(proposal.appId, async () => {
      const token = normalizeText(share.token);
      const scope = share.scope === "public" ? "public" : "internal";
      const tableId = normalizeText(share.tableId);
      const body = await this.loadBody(proposal.appId);
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不存在。", { details: { tableId } });
      }
      const isNeedPassword = share.isNeedPassword === true;
      const expireAt = share.expireAt === undefined || share.expireAt === null
        ? null
        : Number(share.expireAt);
      const accessKey = scope === "public" ? "rowSharePublicAccess" : "rowShareInternalAccess";
      const publish = {
        ...(table.publish || {}),
        [accessKey]: {
          ...(table.publish?.[accessKey] || {}),
          ...(isNeedPassword ? { passwordEnabled: true } : {}),
          ...(expireAt ? { expireEnabled: true } : {}),
        },
      } as Table["publish"];
      await this.projectService.updateNocodeProjects(proposal.appId, {}, [], [{ ...table, publish }], []);
      const password = typeof share.passwordEncrypted === "string" && share.passwordEncrypted
        ? aes256Decode(SHARE_PASSWORD_KEY, SHARE_PASSWORD_IV, share.passwordEncrypted)
        : undefined;
      await this.projectService.updateRowShareAccessConfig(token, scope, {
        isNeedPassword,
        shareExpireTime: expireAt,
        ...(password ? { password } : {}),
      }, account);
      const verify = await this.projectService.getRowShareAccess(token, scope, true);
      const verifyAccess = isRecord(verify?.access) ? verify.access : {};
      if ((verify?.isNeedPassword === true) !== isNeedPassword
        || (verifyAccess.shareExpireTime ?? null) !== expireAt) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "行分享访问设置回读不一致。");
      }
      return { ...base, rowShareUpdated: true };
    });
  }

  private async executeStructure(
    proposal: AgentWriteProposal,
  ): Promise<AgentWriteProposalResult> {
    await this.assertStructureConfirmable(proposal);
    const structure = this.readStructure(proposal);
    const base: AgentWriteProposalResult = {
      recordCreated: false,
      recordUpdated: false,
      flowTriggeredByProposal: false,
      verified: true,
      partial: false,
      fieldCount: 0,
      appId: proposal.appId,
    };
    if (proposal.action === AGENT_WRITE_ACTION.DELETE_PAGE) {
      const pageId = normalizeText(structure.pageId);
      return await this.designLock.withLock(proposal.appId, async () => {
        await this.projectService.deleteNocodeStructure(proposal.appId, pageId);
        await this.projectService.deleteProjectBody(proposal.appId, pageId);
        const body = await this.loadBody(proposal.appId);
        if (getAllPages(body.structure || []).some(page => page.id === pageId)) {
          throw new AgentGatewayError("WRITE_VERIFY_FAILED", "页面删除后结构回读不一致。", { details: { pageId } });
        }
        return { ...base, structureDeleted: true, deletedStructureIds: [pageId] };
      });
    }
    const tableId = normalizeText(structure.tableId);
    const tableIds = Array.isArray(structure.tableIds)
      ? structure.tableIds.map(item => String(item))
      : [tableId];
    return await this.designLock.withLock(proposal.appId, async () => {
      const body = await this.loadBody(proposal.appId);
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不存在。", { details: { tableId } });
      }
      if (!body.formData) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "应用表单数据缺失。");
      }
      await this.formDataService.deleteTable(body.formData, proposal.appId, table);
      await this.projectService.saveNocodeBodyById(proposal.appId, body);
      await this.projectService.deleteNocodeStructure(proposal.appId, tableId);
      const verifyBody = await this.loadBody(proposal.appId);
      if ((verifyBody.formData?.tables || []).some(item => tableIds.includes(item.uid))) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "表单删除后回读不一致。", { details: { tableId } });
      }
      if (getAllForms(verifyBody.structure || []).some(item => item.id === tableId)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "表单删除后结构回读不一致。", { details: { tableId } });
      }
      return {
        ...base,
        structureDeleted: true,
        deletedStructureIds: tableIds,
        recordCount: Number(structure.recordCount || 0),
      };
    });
  }

  private readShare(proposal: AgentWriteProposal): Record<string, unknown> {
    const share = (proposal.payload as { share?: unknown } | null)?.share;
    if (!isRecord(share)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return share;
  }

  private readStructure(proposal: AgentWriteProposal): Record<string, unknown> {
    const structure = (proposal.payload as { structure?: unknown } | null)?.structure;
    if (!isRecord(structure)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return structure;
  }

  private async verifyPublicShare(
    appId: string,
    expected: {
      pageIds: string[];
      tableIds: string[];
      published: boolean;
      expireAt: number | null;
      isNeedPassword: boolean;
    },
  ): Promise<void> {
    const body = await this.loadBody(appId);
    for (const pageId of expected.pageIds) {
      const pageBody = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
      if (!pageBody
        || (pageBody.sharing === true) !== expected.published
        || (pageBody.isPublicShare === true) !== expected.published
        || (pageBody.isNeedPassword === true) !== expected.isNeedPassword
        || (expected.published && (pageBody.shareExpireTime || null) !== expected.expireAt)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "页面公开分享状态回读不一致。", { details: { pageId } });
      }
    }
    for (const tableId of expected.tableIds) {
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (!table
        || (table.publish?.sharing === true) !== expected.published
        || (table.publish?.isPublicShare === true) !== expected.published
        || (table.publish?.isNeedPassword === true) !== expected.isNeedPassword
        || (expected.published && (table.publish?.shareExpireTime || null) !== expected.expireAt)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "表单公开分享状态回读不一致。", { details: { tableId } });
      }
    }
  }

  private assertAdminAccount(account: Account): void {
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "仅系统管理员可以执行该操作。");
    }
  }

  private requireProposalContext(context: AgentGatewayRequestContext): { sessionId: string; grantId: string } {
    const sessionId = normalizeText(context.sessionId);
    const grantId = normalizeText(context.grantId);
    if (!sessionId) {
      throw new AgentGatewayError("SESSION_REQUIRED", "当前调用缺少工作台会话。");
    }
    if (!grantId) {
      throw new AgentGatewayError("GRANT_REQUIRED", "当前调用缺少有效授权。");
    }
    return { sessionId, grantId };
  }

  private normalizeGroupName(value: unknown): string {
    const name = normalizeText(value);
    if (!name) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "分组名称不能为空。");
    }
    if (name.length > MAX_GROUP_NAME_LENGTH) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `分组名称不能超过 ${MAX_GROUP_NAME_LENGTH} 个字符。`);
    }
    return name;
  }

  private normalizeAppIds(value: unknown): string[] {
    const appIds = normalizeStringList(value, "应用列表");
    if (!appIds.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须指定应用。");
    }
    if (appIds.length > MAX_GROUP_BATCH_APPS) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `单次最多处理 ${MAX_GROUP_BATCH_APPS} 个应用。`);
    }
    return appIds;
  }

  private normalizeSortItems(value: unknown): Array<{ id: string; sort: number }> {
    if (!Array.isArray(value) || !value.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "排序列表不能为空。");
    }
    if (value.length > MAX_SORT_ITEMS) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `单次最多调整 ${MAX_SORT_ITEMS} 项排序。`);
    }
    const seen = new Set<string>();
    return value.map(item => {
      if (!isRecord(item)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "排序项必须是对象。");
      }
      const id = normalizeText(item.id);
      const sort = Number(item.sort);
      if (!id || !Number.isInteger(sort) || sort < 0) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "排序项必须包含 id 与非负整数 sort。");
      }
      if (seen.has(id)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "排序项不能重复。", { details: { id } });
      }
      seen.add(id);
      return { id, sort };
    });
  }

  private async requireGroup(groupId: string) {
    if (!groupId) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "必须提供分组标识。");
    }
    const group = await this.projectService.getNocodeGroup(groupId);
    if (!group) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "分组不存在。", { details: { groupId } });
    }
    return group;
  }

  private readLifecycle(proposal: AgentWriteProposal): Record<string, unknown> {
    const lifecycle = (proposal.payload as { lifecycle?: unknown } | null)?.lifecycle;
    if (!lifecycle || typeof lifecycle !== "object" || Array.isArray(lifecycle)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return lifecycle as Record<string, unknown>;
  }

  private readImportStagedPath(proposal: AgentWriteProposal): string {
    const meta = proposal.operationMeta as { stagedPath?: unknown } | null;
    const stagedPath = normalizeText(meta?.stagedPath);
    if (!stagedPath) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请缺少暂存文件。");
    }
    return stagedPath;
  }

  private readLifecycleAppIds(lifecycle: Record<string, unknown>): string[] {
    const appIds = normalizeStringList(lifecycle.appIds, "应用列表");
    if (!appIds.length) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return appIds;
  }

  private readLifecycleSortItems(lifecycle: Record<string, unknown>): Array<{ id: string; sort: number }> {
    const items = this.normalizeSortItems(lifecycle.items);
    if (!items.length) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
    }
    return items;
  }

  private async loadBody(appId: string): Promise<NocodeBody> {
    const body = await this.projectService.getNocodeBody(appId).catch(() => null);
    if (!body) {
      throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "应用不存在或当前账号不可见。", {
        details: { appId },
      });
    }
    return body;
  }

  private validatePermissions(
    body: NocodeBody,
    permissionType: AgentAppPermissionProposalType,
    value: unknown,
  ): Record<string, unknown> {
    if (!isRecord(value)) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "permissions 必须是对象。");
    }
    if (permissionType === AGENT_APP_PERMISSION_PROPOSAL_TYPE.APPLICATION) {
      return this.validateApplicationPermissions(value);
    }
    return this.validatePagePermissions(body, value);
  }

  private validateApplicationPermissions(value: Record<string, unknown>): ApplicationPermission {
    const unknownKeys = Object.keys(value).filter(key => (
      !APPLICATION_PERMISSION_KEYS.includes(key as typeof APPLICATION_PERMISSION_KEYS[number])
    ));
    if (unknownKeys.length) {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用权限包含未知分类。", {
        details: {
          unknownKeys,
          expectedKeys: APPLICATION_PERMISSION_KEYS,
          example: APPLICATION_PERMISSION_EXAMPLE,
        },
      });
    }
    const result = {} as ApplicationPermission;
    for (const key of APPLICATION_PERMISSION_KEYS) {
      const entry = value[key];
      if (!isRecord(entry)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "应用权限必须包含 get/update/delete。", {
          details: { missingKey: key, example: APPLICATION_PERMISSION_EXAMPLE },
        });
      }
      const rangeType = normalizeText(entry.rangeType);
      if (rangeType !== "blacklist" && rangeType !== "whitelist") {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "权限范围类型不合法：rangeType 只能是 blacklist 或 whitelist。",
          {
            details: {
              category: key,
              received: entry.rangeType ?? null,
              example: APPLICATION_PERMISSION_EXAMPLE,
            },
          },
        );
      }
      const blacklist = isRecord(entry.blacklist) ? entry.blacklist : {};
      const whitelist = isRecord(entry.whitelist) ? entry.whitelist : {};
      result[key] = {
        rangeType: rangeType as PermissionFilterMode,
        blacklist,
        whitelist,
      } as ApplicationPermission[typeof key];
    }
    return result;
  }

  private validatePagePermissions(body: NocodeBody, value: Record<string, unknown>): PagePermission {
    const pages = new Set(getAllPages(body.structure || []).map(page => page.id));
    const result: PagePermission = {};
    for (const [pageId, entry] of Object.entries(value)) {
      if (!pages.has(pageId)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "页面权限包含不属于该应用的页面。", {
          details: { pageId, availablePageIds: Array.from(pages) },
        });
      }
      if (!isRecord(entry) || !isRecord(entry.get)) {
        throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "页面权限必须包含 get 配置。", {
          details: { pageId, example: PAGE_PERMISSION_EXAMPLE },
        });
      }
      const rangeType = normalizeText(entry.get.rangeType);
      if (rangeType !== "all" && rangeType !== "custom") {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "页面权限范围类型不合法：rangeType 只能是 all 或 custom。",
          {
            details: {
              pageId,
              received: entry.get.rangeType ?? null,
              example: PAGE_PERMISSION_EXAMPLE,
            },
          },
        );
      }
      result[pageId] = {
        get: {
          rangeType: rangeType as PermissionRangeType,
          ...(rangeType === "custom" ? { range: isRecord(entry.get.range) ? entry.get.range : {} } : {}),
        },
      } as PagePermission[string];
    }
    return result;
  }

  private buildPermissionImpact(
    permissionType: AgentAppPermissionProposalType,
    after: unknown,
  ): AppAccessMeta["impact"] {
    const counts = { users: 0, roles: 0, departments: 0, pages: 0 };
    if (!isRecord(after)) return counts;
    if (permissionType === AGENT_APP_PERMISSION_PROPOSAL_TYPE.APPLICATION) {
      for (const key of APPLICATION_PERMISSION_KEYS) {
        const entry = after[key];
        if (!isRecord(entry)) continue;
        countMemberRange(entry.blacklist, counts);
        countMemberRange(entry.whitelist, counts);
      }
      return counts;
    }
    counts.pages = Object.keys(after).length;
    for (const entry of Object.values(after)) {
      if (!isRecord(entry) || !isRecord(entry.get)) continue;
      countMemberRange(entry.get.range, counts);
    }
    return counts;
  }

  private buildPermissionSummary(
    permissionType: AgentAppPermissionProposalType,
    after: unknown,
  ): string {
    const impact = this.buildPermissionImpact(permissionType, after);
    if (permissionType === AGENT_APP_PERMISSION_PROPOSAL_TYPE.PAGE) {
      return `修改页面权限：影响 ${impact.pages} 个页面`;
    }
    return `修改应用权限：涉及 ${impact.users} 人、${impact.roles} 个角色、${impact.departments} 个部门`;
  }

  private buildPublishSummary(meta: AppPublishMeta): string {
    const parts: string[] = [];
    if (meta.pageIds.length) parts.push(`${meta.pageIds.length} 个页面`);
    if (meta.tableIds.length) parts.push(`${meta.tableIds.length} 个表单`);
    return `内部发布：${parts.join("、")}`;
  }

  private async resolvePublishTargets(
    appId: string,
    body: NocodeBody,
    pageIds: string[],
    tableIds: string[],
    options: { rejectPublicOnly: boolean },
  ) {
    const pageMap = new Map(getAllPages(body.structure || []).map(page => [page.id, page]));
    const tableMap = new Map<string, Table>(
      (body.formData?.tables || []).map(table => [table.uid, table] as [string, Table]),
    );
    const pages = await Promise.all(pageIds.map(async pageId => {
      const page = pageMap.get(pageId);
      if (!page) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不属于该应用。", {
          details: { pageId },
        });
      }
      const pageBody = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
      if (!pageBody) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标页面不存在。", {
          details: { pageId },
        });
      }
      if (options.rejectPublicOnly && pageBody.isPublicShare === true && pageBody.sharing !== true) {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "目标页面处于公共分享状态，内部发布需在工作台处理，避免隐式开启公共访问。",
          { details: { pageId } },
        );
      }
      return {
        id: pageId,
        name: page.name || pageId,
        sharing: pageBody.sharing === true,
      };
    }));
    const tables = tableIds.map(tableId => {
      const table = tableMap.get(tableId);
      if (!table) {
        throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", "目标表单不属于该应用。", {
          details: { tableId },
        });
      }
      if (options.rejectPublicOnly && table.publish?.isPublicShare === true && table.publish?.sharing !== true) {
        throw new AgentGatewayError(
          "WRITE_PAYLOAD_INVALID",
          "目标表单处于公共分享状态，内部发布需在工作台处理，避免隐式开启公共访问。",
          { details: { tableId } },
        );
      }
      return {
        id: tableId,
        name: table.alias || tableId,
        sharing: table.publish?.sharing === true,
      };
    });
    return { pages, tables };
  }

  private buildPublishTables(body: NocodeBody, tableIds: string[]): Table[] {
    const selected = new Set(tableIds);
    return (body.formData?.tables || [])
      .filter(table => selected.has(table.uid))
      .map(table => ({
        ...table,
        publish: {
          ...(table.publish || {}),
          sharing: true,
        },
      }));
  }

  private async verifyPublished(appId: string, meta: AppPublishMeta): Promise<void> {
    const body = await this.loadBody(appId);
    for (const pageId of meta.pageIds) {
      const pageBody = await this.projectService.getProjectBody(appId, pageId).catch(() => null);
      if (pageBody?.sharing !== true) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "页面内部发布状态回读不一致。", {
          details: { pageId },
        });
      }
    }
    for (const tableId of meta.tableIds) {
      const table = (body.formData?.tables || []).find(item => item.uid === tableId);
      if (table?.publish?.sharing !== true) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "表单内部发布状态回读不一致。", {
          details: { tableId },
        });
      }
    }
  }

  private assertProposalIntegrity(proposal: AgentWriteProposal): void {
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_LIFECYCLE) {
      const payload = proposal.payload as {
        action?: AgentWriteAction;
        lifecycle?: Record<string, unknown>;
      } | null;
      if (!payload?.action || !payload.lifecycle) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      const hash = computeAgentAppLifecycleProposalHash({
        action: payload.action,
        appId: proposal.appId,
        lifecycle: payload.lifecycle,
      });
      if (hash !== proposal.payloadHash) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
      }
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_ACCESS) {
      const baseSign = proposal.baseSign || "";
      const payload = proposal.payload as { permissions?: Record<string, unknown>; permissionType?: AgentAppPermissionProposalType } | null;
      if (!payload?.permissions || !payload.permissionType) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      const hash = computeAgentAppAccessProposalHash({
        appId: proposal.appId,
        baseSign,
        permissionType: payload.permissionType,
        permissions: payload.permissions,
      });
      if (hash !== proposal.payloadHash) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
      }
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_SHARE) {
      const payload = proposal.payload as {
        action?: AgentWriteAction;
        baseSign?: string;
        share?: Record<string, unknown>;
      } | null;
      if (!payload?.action || !payload.baseSign || !payload.share) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      const hash = computeAgentAppShareProposalHash({
        action: payload.action,
        appId: proposal.appId,
        baseSign: payload.baseSign,
        share: payload.share,
      });
      if (hash !== proposal.payloadHash) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
      }
      return;
    }
    if (proposal.kind === AGENT_WRITE_PROPOSAL_KIND.APP_STRUCTURE) {
      const payload = proposal.payload as {
        action?: AgentWriteAction;
        structure?: Record<string, unknown>;
      } | null;
      if (!payload?.action || !payload.structure) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容不完整。");
      }
      const hash = computeAgentAppStructureProposalHash({
        action: payload.action,
        appId: proposal.appId,
        structure: payload.structure,
      });
      if (hash !== proposal.payloadHash) {
        throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
      }
      return;
    }
    const payload = proposal.payload as { pages?: string[]; tables?: string[] } | null;
    const hash = computeAgentAppPublishProposalHash({
      appId: proposal.appId,
      baseSign: proposal.baseSign || "",
      pages: payload?.pages || [],
      tables: payload?.tables || [],
    });
    if (hash !== proposal.payloadHash) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已被修改，不能执行。");
    }
  }
}
