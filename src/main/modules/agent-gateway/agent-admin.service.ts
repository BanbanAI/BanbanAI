import { Injectable } from "@nestjs/common";
import {
  ADMIN_USERNAME,
  isSystemAdminAccount,
  type Account,
} from "@common/types/account";
import {
  AGENT_GATEWAY_SCOPE,
  AGENT_WRITE_ACTION,
  AGENT_WRITE_PROPOSAL_KIND,
  type AgentGatewayRequestContext,
  type AgentGatewayWriteRiskLevel,
  type AgentWriteAction,
  type AgentWriteProposalResult,
} from "@common/types/agentGateway";
import {
  WorkbenchDepartment,
  WorkbenchUser,
} from "@main/modules/workbench/entities";
import { WorkbenchService } from "@main/modules/workbench/workbench.service";
import type { AgentWriteProposal } from "./entities";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentSessionService } from "./agent-session.service";
import { AgentWriteProposalService } from "./agent-write-proposal.service";

const DEFAULT_AUDIT_PAGE_SIZE = 20;
const MAX_AUDIT_PAGE_SIZE = 200;
const MAX_TEXT_LENGTH = 200;
const MAX_MEMBER_BATCH = 200;
const MAX_IMPORT_MEMBERS = 200;

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizePositiveInt = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
};

const invalidPayload = (message: string): AgentGatewayError => (
  new AgentGatewayError("WRITE_PAYLOAD_INVALID", message)
);

const requireText = (value: unknown, label: string, maxLength = MAX_TEXT_LENGTH): string => {
  if (typeof value !== "string" || !value.trim()) {
    throw invalidPayload(`${label}不能为空。`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw invalidPayload(`${label}不能超过 ${maxLength} 个字符。`);
  }
  return trimmed;
};

const optionalText = (value: unknown, label: string, maxLength = MAX_TEXT_LENGTH): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw invalidPayload(`${label}必须是文本。`);
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > maxLength) {
    throw invalidPayload(`${label}不能超过 ${maxLength} 个字符。`);
  }
  return trimmed;
};

const requireBoolean = (value: unknown, label: string): boolean => {
  if (typeof value !== "boolean") {
    throw invalidPayload(`${label}必须是布尔值。`);
  }
  return value;
};

const normalizeIdList = (
  value: unknown,
  label: string,
  options: { minItems?: number; maxItems?: number } = {},
): string[] => {
  if (!Array.isArray(value)) {
    throw invalidPayload(`${label}必须是数组。`);
  }
  const seen = new Set<string>();
  for (const item of value) {
    const id = normalizeText(item);
    if (!id) {
      throw invalidPayload(`${label}不能包含空值。`);
    }
    seen.add(id);
  }
  const ids = Array.from(seen);
  const minItems = options.minItems ?? 0;
  const maxItems = options.maxItems ?? MAX_MEMBER_BATCH;
  if (ids.length < minItems) {
    throw invalidPayload(`${label}至少需要 ${minItems} 项。`);
  }
  if (ids.length > maxItems) {
    throw invalidPayload(`${label}不能超过 ${maxItems} 项。`);
  }
  return ids;
};

const optionalIdList = (value: unknown, label: string): string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  return normalizeIdList(value, label);
};

const normalizeNameList = (value: unknown, label: string): string[] => {
  if (!Array.isArray(value)) {
    throw invalidPayload(`${label}必须是数组。`);
  }
  const names = value.map(item => normalizeText(item)).filter(Boolean);
  if (names.length !== value.length) {
    throw invalidPayload(`${label}不能包含空值。`);
  }
  return Array.from(new Set(names));
};

const requireMembers = (value: unknown): Array<Record<string, unknown>> => {
  if (!Array.isArray(value) || !value.length) {
    throw invalidPayload("导入成员列表不能为空。");
  }
  if (value.length > MAX_IMPORT_MEMBERS) {
    throw invalidPayload(`单次最多导入 ${MAX_IMPORT_MEMBERS} 名成员。`);
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw invalidPayload(`第 ${index + 1} 名成员格式不正确。`);
    }
    return item as Record<string, unknown>;
  });
};

const hasOwn = (source: Record<string, unknown>, key: string): boolean => (
  Object.prototype.hasOwnProperty.call(source, key)
);


export const AGENT_ORG_WRITE_ACTION_RISK: Record<string, AgentGatewayWriteRiskLevel> = {
  [AGENT_WRITE_ACTION.ADD_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.SET_MEMBER_DISABLED]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_MEMBER]: "L2",
  [AGENT_WRITE_ACTION.IMPORT_MEMBERS]: "L2",
  [AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE]: "L2",
  [AGENT_WRITE_ACTION.ADD_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_DEPARTMENT]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT]: "L2",
  [AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS]: "L2",
  [AGENT_WRITE_ACTION.ADD_ROLE]: "L2",
  [AGENT_WRITE_ACTION.UPDATE_ROLE]: "L2",
  [AGENT_WRITE_ACTION.REMOVE_ROLE]: "L2",
  [AGENT_WRITE_ACTION.GRANT_ADMIN]: "L2",
  [AGENT_WRITE_ACTION.REVOKE_ADMIN]: "L2",
};

const ORG_ACTIONS = new Set<string>(Object.keys(AGENT_ORG_WRITE_ACTION_RISK));

type NormalizedOrgProposal = {
  org: Record<string, unknown>;
  operationMeta: Record<string, unknown>;
  diffSummary: string;
  targetId: string;
};

type OrgExecutionResult = AgentWriteProposalResult;

const emptyResult = (patch: Partial<AgentWriteProposalResult> = {}): OrgExecutionResult => ({
  recordCreated: false,
  recordUpdated: false,
  flowTriggeredByProposal: false,
  verified: true,
  partial: false,
  fieldCount: 0,
  orgUpdated: true,
  ...patch,
});

const toActionError = (error: unknown, fallback: string): AgentGatewayError => {
  if (error instanceof AgentGatewayError) return error;
  const message = error instanceof Error && error.message ? error.message : fallback;
  const code = /sub-departments|子部门/i.test(message)
    ? "WRITE_PAYLOAD_INVALID"
    : "APPLY_WRITE_FAILED";
  return new AgentGatewayError(code, message);
};

@Injectable()
export class AgentAdminService {
  constructor(
    private readonly workbenchService: WorkbenchService,
    private readonly employeeAccess: AgentEmployeeAccessService,
    private readonly sessionService: AgentSessionService,
    private readonly proposalService: AgentWriteProposalService,
  ) {}

  async getOrgStructure(input: Record<string, unknown>) {
    const includeDepartments = input.includeDepartments !== false;
    const includeRoles = input.includeRoles !== false;
    const [departments, roles] = await Promise.all([
      includeDepartments ? this.workbenchService.getDepartmentList() : Promise.resolve([]),
      includeRoles ? this.workbenchService.getRoleList() : Promise.resolve([]),
    ]);
    return {
      departments: departments.map(department => ({
        departmentId: department.id,
        name: department.name,
        parentId: department.parent || null,
        managerIds: department.managers || [],
      })),
      roles: roles.map(role => ({
        roleId: role.id,
        name: role.name,
        parentId: role.parent || null,
        isGroup: Boolean(role.isGroup),
      })),
    };
  }

  async getAuditLogs(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    await this.assertAuditAdmin(context);
    const page = normalizePositiveInt(input.page) || 1;
    const pageSize = Math.min(
      normalizePositiveInt(input.pageSize) || DEFAULT_AUDIT_PAGE_SIZE,
      MAX_AUDIT_PAGE_SIZE,
    );
    return {
      list: [],
      total: 0,
      page,
      pageSize,
      note: "当前版本未启用审计日志采集，查询结果为空；无权限账号会被拒绝并返回 AUTH_SCOPE_DENIED。",
    };
  }

  
  async exportAuditLogs(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    await this.assertAuditAdmin(context);
    const exportFormat = normalizeText(input.exportFormat) || "excel";
    if (exportFormat !== "excel" && exportFormat !== "pdf") {
      throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", "exportFormat 只支持 excel 或 pdf。");
    }
    throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "当前版本未启用审计日志，无法导出。");
  }

  private async assertAuditAdmin(context: AgentGatewayRequestContext): Promise<void> {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "只有系统管理员可以查询审计日志。");
    }
  }

  
  async proposeOrgChange(
    context: AgentGatewayRequestContext,
    account: Account,
    input: Record<string, unknown>,
  ): Promise<{ proposal: AgentWriteProposal; reused: boolean }> {
    await this.assertAdminWriteSession(context, account);
    const action = normalizeText(input.action);
    if (!ORG_ACTIONS.has(action)) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "不支持的组织管理动作。", {
        details: { action: action || null },
      });
    }
    const normalized = await this.buildOrgProposal(
      account,
      action as AgentWriteAction,
      input,
    );
    const now = Date.now();
    return await this.proposalService.create({
      tokenId: context.tokenId,
      traceId: context.traceId,
      principalAccountId: account.id!,
      agentClientId: context.clientId,
      sessionId: normalizeText(context.sessionId),
      grantId: "",
      kind: AGENT_WRITE_PROPOSAL_KIND.ORG_MANAGE,
      action: action as AgentWriteAction,
      riskLevel: AGENT_ORG_WRITE_ACTION_RISK[action],
      appId: "",
      org: normalized.org,
      operationMeta: normalized.operationMeta,
      diffSummary: normalized.diffSummary,
      targetType: "org",
      idempotencyKey: normalizeText(input.idempotencyKey),
      approvalMode: context.approvalMode,
      now,
    });
  }

  async execute(
    proposal: AgentWriteProposal,
    account: Account,
  ): Promise<AgentWriteProposalResult> {
    this.assertAdminWriteAccount(account);
    if (proposal.sessionId) {
      const session = await this.sessionService.getValidSession(proposal.sessionId, Date.now());
      if (session.principalAccountId !== proposal.principalAccountId
        || session.agentClientId !== proposal.agentClientId) {
        throw new AgentGatewayError("SESSION_REVOKED", "申请所属会话已失效，请重新授权。");
      }
    }
    const payload = proposal.payload as { org?: Record<string, unknown> } | null;
    if (!payload?.org || typeof payload.org !== "object" || Array.isArray(payload.org)) {
      throw new AgentGatewayError("WRITE_PROPOSAL_STATE_INVALID", "申请内容已清理，不能再次执行。");
    }
    const action = proposal.action;
    switch (action) {
    case AGENT_WRITE_ACTION.ADD_MEMBER:
      return await this.executeAddMember(payload.org);
    case AGENT_WRITE_ACTION.UPDATE_MEMBER:
      return await this.executeUpdateMember(payload.org);
    case AGENT_WRITE_ACTION.SET_MEMBER_DISABLED:
      return await this.executeSetMemberDisabled(payload.org);
    case AGENT_WRITE_ACTION.REMOVE_MEMBER:
      return await this.executeRemoveMember(payload.org);
    case AGENT_WRITE_ACTION.IMPORT_MEMBERS:
      return await this.executeImportMembers(payload.org);
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT:
      return await this.executeAddMembersToDepartment(payload.org);
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE:
      return await this.executeAddMembersToRole(payload.org);
    case AGENT_WRITE_ACTION.ADD_DEPARTMENT:
      return await this.executeAddDepartment(payload.org);
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT:
      return await this.executeUpdateDepartment(payload.org);
    case AGENT_WRITE_ACTION.REMOVE_DEPARTMENT:
      return await this.executeRemoveDepartment(payload.org);
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT:
      return await this.executeUpdateDepartmentParent(payload.org);
    case AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS:
      return await this.executeSetDepartmentManagers(payload.org);
    case AGENT_WRITE_ACTION.ADD_ROLE:
      return await this.executeAddRole(payload.org);
    case AGENT_WRITE_ACTION.UPDATE_ROLE:
      return await this.executeUpdateRole(payload.org);
    case AGENT_WRITE_ACTION.REMOVE_ROLE:
      return await this.executeRemoveRole(payload.org);
    case AGENT_WRITE_ACTION.GRANT_ADMIN:
      return await this.executeGrantAdmin(account, payload.org);
    case AGENT_WRITE_ACTION.REVOKE_ADMIN:
      return await this.executeRevokeAdmin(account, payload.org);
    default:
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "不支持的组织管理动作。");
    }
  }

  private async assertAdminWriteSession(
    context: AgentGatewayRequestContext,
    account: Account,
  ): Promise<void> {
    const principalAccountId = normalizeText(context.principalAccountId);
    if (!principalAccountId || principalAccountId === "0") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少明确的账号上下文，已拒绝执行。");
    }
    if (normalizeText(context.runAsAccountId) !== principalAccountId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "执行主体必须与授权主体一致。");
    }
    if (context.runAsAccountType !== "human" || context.executionMode !== "interactive") {
      throw new AgentGatewayError("ACCOUNT_CONTEXT_MISSING", "当前操作缺少交互式人工执行上下文，已拒绝执行。");
    }
    if (!(context.scopes || []).includes(AGENT_GATEWAY_SCOPE.ADMIN)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "当前授权不包含管理员权限。");
    }
    const session = await this.sessionService.getValidSession(
      normalizeText(context.sessionId),
      Date.now(),
    );
    if (session.principalAccountId !== principalAccountId
      || session.agentClientId !== context.clientId) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权会话与当前调用主体不匹配。");
    }
    this.assertAdminWriteAccount(account);
  }

  private assertAdminWriteAccount(account: Account): void {
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "只有系统管理员可以管理组织。");
    }
    if (!this.employeeAccess.isWriteEnabled(account)) {
      throw new AgentGatewayError(
        "OPERATION_NOT_SUPPORTED",
        "当前部署未开启管理员 Agent 写入能力。",
      );
    }
  }

  private async buildOrgProposal(
    account: Account,
    action: AgentWriteAction,
    input: Record<string, unknown>,
  ): Promise<NormalizedOrgProposal> {
    switch (action) {
    case AGENT_WRITE_ACTION.ADD_MEMBER:
      return await this.buildAddMember(input);
    case AGENT_WRITE_ACTION.UPDATE_MEMBER:
      return await this.buildUpdateMember(input);
    case AGENT_WRITE_ACTION.SET_MEMBER_DISABLED:
      return await this.buildSetMemberDisabled(input);
    case AGENT_WRITE_ACTION.REMOVE_MEMBER:
      return await this.buildRemoveMember(input);
    case AGENT_WRITE_ACTION.IMPORT_MEMBERS:
      return this.buildImportMembers(input);
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT:
      return await this.buildAddMembersToDepartment(input);
    case AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE:
      return await this.buildAddMembersToRole(input);
    case AGENT_WRITE_ACTION.ADD_DEPARTMENT:
      return await this.buildAddDepartment(input);
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT:
      return await this.buildUpdateDepartment(input);
    case AGENT_WRITE_ACTION.REMOVE_DEPARTMENT:
      return await this.buildRemoveDepartment(input);
    case AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT:
      return await this.buildUpdateDepartmentParent(input);
    case AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS:
      return await this.buildSetDepartmentManagers(input);
    case AGENT_WRITE_ACTION.ADD_ROLE:
      return await this.buildAddRole(input);
    case AGENT_WRITE_ACTION.UPDATE_ROLE:
      return await this.buildUpdateRole(input);
    case AGENT_WRITE_ACTION.REMOVE_ROLE:
      return await this.buildRemoveRole(input);
    case AGENT_WRITE_ACTION.GRANT_ADMIN:
      return await this.buildMemberAdminAction(input, "grant");
    case AGENT_WRITE_ACTION.REVOKE_ADMIN:
      return await this.buildMemberAdminAction(input, "revoke");
    default:
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "不支持的组织管理动作。");
    }
  }

  private async buildAddMember(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const user = requireText(input.user, "账号", 64);
    const pass = requireText(input.pass, "密码", 128);
    const realname = requireText(input.realname, "姓名", 64);
    const staffNo = optionalText(input.staffNo, "工号", 64) || "";
    const phone = optionalText(input.phone, "手机号", 32) || "";
    const email = optionalText(input.email, "邮箱", 128) || "";
    const departmentIds = optionalIdList(input.departmentIds, "部门列表") || [];
    const roleIds = optionalIdList(input.roleIds, "角色列表") || [];
    await this.assertAccountAvailable(user, staffNo);
    await this.assertDepartmentsExist(departmentIds);
    await this.assertRolesExist(roleIds);
    const org = {
      user,
      pass,
      realname,
      staffNo,
      phone,
      email,
      departmentIds,
      roleIds,
    };
    return {
      org,
      operationMeta: {
        action: AGENT_WRITE_ACTION.ADD_MEMBER,
        memberName: realname,
        memberAccount: user,
        departmentIds,
        roleIds,
      },
      diffSummary: `新增成员：${realname}（${user}）`,
      targetId: "",
    };
  }

  private async buildUpdateMember(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const memberId = requireText(input.memberId, "成员标识", 64);
    const member = await this.getMember(memberId);
    const org: Record<string, unknown> = { memberId };
    const changed: string[] = [];
    if (hasOwn(input, "user")) {
      org.user = requireText(input.user, "账号", 64);
      changed.push("账号");
    }
    if (hasOwn(input, "pass")) {
      org.pass = requireText(input.pass, "密码", 128);
      changed.push("密码");
    }
    if (hasOwn(input, "realname")) {
      org.realname = requireText(input.realname, "姓名", 64);
      changed.push("姓名");
    }
    if (hasOwn(input, "staffNo")) {
      org.staffNo = optionalText(input.staffNo, "工号", 64) || "";
      changed.push("工号");
    }
    if (hasOwn(input, "phone")) {
      org.phone = optionalText(input.phone, "手机号", 32) || "";
      changed.push("手机号");
    }
    if (hasOwn(input, "email")) {
      org.email = optionalText(input.email, "邮箱", 128) || "";
      changed.push("邮箱");
    }
    if (hasOwn(input, "departmentIds")) {
      org.departmentIds = optionalIdList(input.departmentIds, "部门列表") || [];
      changed.push("部门");
    }
    if (hasOwn(input, "roleIds")) {
      org.roleIds = optionalIdList(input.roleIds, "角色列表") || [];
      changed.push("角色");
    }
    if (!changed.length) {
      throw invalidPayload("成员更新至少需要提供一个可修改字段。");
    }
    if (org.departmentIds) await this.assertDepartmentsExist(org.departmentIds as string[]);
    if (org.roleIds) await this.assertRolesExist(org.roleIds as string[]);
    return {
      org,
      operationMeta: {
        action: AGENT_WRITE_ACTION.UPDATE_MEMBER,
        memberId,
        memberName: member.realname || member.user,
        memberAccount: member.user,
        changedFields: changed,
        before: {
          user: member.user,
          realname: member.realname,
          staffNo: member.staffNo,
          phone: member.phone,
          email: member.email,
          departmentIds: member.departments,
          roleIds: member.roles,
        },
      },
      diffSummary: `更新成员：${member.realname || member.user}；变更字段：${changed.join("、")}`,
      targetId: memberId,
    };
  }

  private async buildSetMemberDisabled(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const memberId = requireText(input.memberId, "成员标识", 64);
    const disabled = requireBoolean(input.disabled, "禁用状态");
    const member = await this.getMember(memberId);
    return {
      org: { memberId, disabled },
      operationMeta: {
        action: AGENT_WRITE_ACTION.SET_MEMBER_DISABLED,
        memberId,
        memberName: member.realname || member.user,
        memberAccount: member.user,
        disabled,
        before: { disabled: member.disabled, resigned: member.resigned },
      },
      diffSummary: `${disabled ? "禁用" : "启用"}成员：${member.realname || member.user}`,
      targetId: memberId,
    };
  }

  private async buildRemoveMember(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const memberId = requireText(input.memberId, "成员标识", 64);
    const member = await this.getMember(memberId);
    if (member.user === ADMIN_USERNAME) {
      throw new AgentGatewayError("OPERATION_NOT_SUPPORTED", "不能移除内置 admin 账号。");
    }
    return {
      org: { memberId },
      operationMeta: {
        action: AGENT_WRITE_ACTION.REMOVE_MEMBER,
        memberId,
        memberName: member.realname || member.user,
        memberAccount: member.user,
      },
      diffSummary: `移除成员：${member.realname || member.user}（标记离职，可在成员列表中恢复）`,
      targetId: memberId,
    };
  }

  private buildImportMembers(input: Record<string, unknown>): NormalizedOrgProposal {
    const members = requireMembers(input.members).map((item, index) => {
      const user = requireText(item.user, `第 ${index + 1} 名成员的账号`, 64);
      const pass = requireText(item.pass, `第 ${index + 1} 名成员的密码`, 128);
      const realname = requireText(item.realname, `第 ${index + 1} 名成员的姓名`, 64);
      const staffNo = optionalText(item.staffNo, `第 ${index + 1} 名成员的工号`, 64) || "";
      const phone = optionalText(item.phone, `第 ${index + 1} 名成员的手机号`, 32) || "";
      const email = optionalText(item.email, `第 ${index + 1} 名成员的邮箱`, 128) || "";
      const departments = item.departments === undefined
        ? []
        : normalizeNameList(item.departments, `第 ${index + 1} 名成员的部门`);
      const roles = item.roles === undefined
        ? []
        : normalizeNameList(item.roles, `第 ${index + 1} 名成员的角色`);
      return { user, pass, realname, staffNo, phone, email, departments, roles };
    });
    return {
      org: { members },
      operationMeta: {
        action: AGENT_WRITE_ACTION.IMPORT_MEMBERS,
        memberCount: members.length,
        memberNames: members.map(item => item.realname).slice(0, 20),
      },
      diffSummary: `导入成员：共 ${members.length} 人`,
      targetId: "",
    };
  }

  private async buildAddMembersToDepartment(
    input: Record<string, unknown>,
  ): Promise<NormalizedOrgProposal> {
    const memberIds = normalizeIdList(input.memberIds, "成员列表", { minItems: 1 });
    const departmentId = requireText(input.departmentId, "部门标识", 64);
    const department = await this.getDepartment(departmentId);
    const members = await this.getMembers(memberIds);
    return {
      org: { memberIds, departmentId },
      operationMeta: {
        action: AGENT_WRITE_ACTION.ADD_MEMBER_TO_DEPARTMENT,
        memberIds,
        memberNames: members.map(item => item.realname || item.user),
        departmentId,
        departmentName: department.name,
        memberCount: memberIds.length,
      },
      diffSummary: `添加 ${memberIds.length} 名成员到部门：${department.name}`,
      targetId: departmentId,
    };
  }

  private async buildAddMembersToRole(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const memberIds = normalizeIdList(input.memberIds, "成员列表", { minItems: 1 });
    const roleId = requireText(input.roleId, "角色标识", 64);
    const role = await this.getRole(roleId);
    const members = await this.getMembers(memberIds);
    return {
      org: { memberIds, roleId },
      operationMeta: {
        action: AGENT_WRITE_ACTION.ADD_MEMBER_TO_ROLE,
        memberIds,
        memberNames: members.map(item => item.realname || item.user),
        roleId,
        roleName: role.name,
        memberCount: memberIds.length,
      },
      diffSummary: `添加 ${memberIds.length} 名成员到角色：${role.name}`,
      targetId: roleId,
    };
  }

  private async buildAddDepartment(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const name = requireText(input.name, "部门名称", 64);
    const parent = optionalText(input.parentDepartmentId, "上级部门", 64) || "";
    await this.assertParentDepartment(parent);
    return {
      org: { name, parent },
      operationMeta: {
        action: AGENT_WRITE_ACTION.ADD_DEPARTMENT,
        departmentName: name,
        parentDepartmentId: parent || null,
      },
      diffSummary: `新增部门：${name}${parent ? `（上级：${parent}）` : ""}`,
      targetId: "",
    };
  }

  private async buildUpdateDepartment(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const departmentId = requireText(input.departmentId, "部门标识", 64);
    const current = await this.getDepartment(departmentId);
    const org: Record<string, unknown> = { departmentId };
    const changed: string[] = [];
    if (hasOwn(input, "name")) {
      org.name = requireText(input.name, "部门名称", 64);
      changed.push("名称");
    }
    if (hasOwn(input, "parentDepartmentId")) {
      org.parent = optionalText(input.parentDepartmentId, "上级部门", 64) || "";
      await this.assertParentDepartment(org.parent as string, departmentId);
      changed.push("上级部门");
    }
    if (!changed.length) {
      throw invalidPayload("部门更新至少需要提供一个可修改字段。");
    }
    return {
      org,
      operationMeta: {
        action: AGENT_WRITE_ACTION.UPDATE_DEPARTMENT,
        departmentId,
        departmentName: current.name,
        changedFields: changed,
        before: { name: current.name, parent: current.parent || "" },
      },
      diffSummary: `更新部门：${current.name}；变更字段：${changed.join("、")}`,
      targetId: departmentId,
    };
  }

  private async buildRemoveDepartment(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const departmentId = requireText(input.departmentId, "部门标识", 64);
    const current = await this.getDepartment(departmentId);
    const departments = await this.workbenchService.getDepartmentList();
    if (departments.some(item => (item.parent || "") === departmentId)) {
      throw invalidPayload("该部门下仍有子部门，请先处理子部门后再删除。");
    }
    return {
      org: { departmentId },
      operationMeta: {
        action: AGENT_WRITE_ACTION.REMOVE_DEPARTMENT,
        departmentId,
        departmentName: current.name,
      },
      diffSummary: `删除部门：${current.name}`,
      targetId: departmentId,
    };
  }

  private async buildUpdateDepartmentParent(
    input: Record<string, unknown>,
  ): Promise<NormalizedOrgProposal> {
    const departmentId = requireText(input.departmentId, "部门标识", 64);
    const parent = optionalText(input.parentDepartmentId, "上级部门", 64) || "";
    const current = await this.getDepartment(departmentId);
    await this.assertParentDepartment(parent, departmentId);
    return {
      org: { departmentId, parent },
      operationMeta: {
        action: AGENT_WRITE_ACTION.UPDATE_DEPARTMENT_PARENT,
        departmentId,
        departmentName: current.name,
        parentDepartmentId: parent || null,
        before: { parent: current.parent || "" },
      },
      diffSummary: `调整部门层级：${current.name} → ${parent || "根部门"}`,
      targetId: departmentId,
    };
  }

  private async buildSetDepartmentManagers(
    input: Record<string, unknown>,
  ): Promise<NormalizedOrgProposal> {
    const departmentId = requireText(input.departmentId, "部门标识", 64);
    const managerIds = normalizeIdList(input.managerIds, "负责人列表");
    const current = await this.getDepartment(departmentId);
    const managers = await this.getMembers(managerIds);
    return {
      org: { departmentId, managerIds },
      operationMeta: {
        action: AGENT_WRITE_ACTION.SET_DEPARTMENT_MANAGERS,
        departmentId,
        departmentName: current.name,
        managerIds,
        managerNames: managers.map(item => item.realname || item.user),
        before: { managerIds: current.managers || [] },
      },
      diffSummary: `设置部门负责人：${current.name}；负责人数：${managerIds.length}`,
      targetId: departmentId,
    };
  }

  private async buildAddRole(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const name = requireText(input.name, "角色名称", 64);
    const parent = optionalText(input.parentRoleId, "上级角色", 64) || "";
    const isGroup = input.isGroup === undefined ? false : requireBoolean(input.isGroup, "角色分组标识");
    if (parent) await this.getRole(parent);
    return {
      org: { name, parent, isGroup },
      operationMeta: {
        action: AGENT_WRITE_ACTION.ADD_ROLE,
        roleName: name,
        parentRoleId: parent || null,
        isGroup,
      },
      diffSummary: `新增角色：${name}${isGroup ? "（分组）" : ""}`,
      targetId: "",
    };
  }

  private async buildUpdateRole(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const roleId = requireText(input.roleId, "角色标识", 64);
    const current = await this.getRole(roleId);
    const org: Record<string, unknown> = { roleId };
    const changed: string[] = [];
    if (hasOwn(input, "name")) {
      org.name = requireText(input.name, "角色名称", 64);
      changed.push("名称");
    }
    if (hasOwn(input, "parentRoleId")) {
      org.parent = optionalText(input.parentRoleId, "上级角色", 64) || "";
      if (org.parent) await this.getRole(org.parent as string);
      changed.push("上级角色");
    }
    if (hasOwn(input, "isGroup")) {
      org.isGroup = requireBoolean(input.isGroup, "角色分组标识");
      changed.push("分组标识");
    }
    if (!changed.length) {
      throw invalidPayload("角色更新至少需要提供一个可修改字段。");
    }
    return {
      org,
      operationMeta: {
        action: AGENT_WRITE_ACTION.UPDATE_ROLE,
        roleId,
        roleName: current.name,
        changedFields: changed,
        before: { name: current.name, parent: current.parent || "", isGroup: Boolean(current.isGroup) },
      },
      diffSummary: `更新角色：${current.name}；变更字段：${changed.join("、")}`,
      targetId: roleId,
    };
  }

  private async buildRemoveRole(input: Record<string, unknown>): Promise<NormalizedOrgProposal> {
    const roleId = requireText(input.roleId, "角色标识", 64);
    const current = await this.getRole(roleId);
    return {
      org: { roleId },
      operationMeta: {
        action: AGENT_WRITE_ACTION.REMOVE_ROLE,
        roleId,
        roleName: current.name,
      },
      diffSummary: `删除角色：${current.name}`,
      targetId: roleId,
    };
  }

  private async buildMemberAdminAction(
    input: Record<string, unknown>,
    mode: "grant" | "revoke",
  ): Promise<NormalizedOrgProposal> {
    const memberId = requireText(input.memberId, "成员标识", 64);
    const member = await this.getMember(memberId);
    if (member.user === ADMIN_USERNAME) {
      throw new AgentGatewayError(
        "OPERATION_NOT_SUPPORTED",
        mode === "grant" ? "内置 admin 已是管理员。" : "不能撤销内置 admin 管理员。",
      );
    }
    const action = mode === "grant" ? AGENT_WRITE_ACTION.GRANT_ADMIN : AGENT_WRITE_ACTION.REVOKE_ADMIN;
    return {
      org: { memberId },
      operationMeta: {
        action,
        memberId,
        memberName: member.realname || member.user,
        memberAccount: member.user,
        before: { isAdmin: Boolean(member.isAdmin) },
      },
      diffSummary: `${mode === "grant" ? "授予管理员" : "撤销管理员"}：${member.realname || member.user}`,
      targetId: memberId,
    };
  }

  private async getMember(memberId: string) {
    const member = await this.workbenchService.getUserById(memberId).catch(() => null);
    if (!member) {
      throw new AgentGatewayError("ORG_USER_NOT_FOUND", "成员不存在。", {
        details: { memberId },
      });
    }
    return member;
  }

  private async getMembers(memberIds: string[]) {
    const members = await Promise.all(memberIds.map(id => this.getMember(id)));
    return members;
  }

  private async getDepartment(departmentId: string) {
    const departments = await this.workbenchService.getDepartmentList();
    const department = departments.find(item => item.id === departmentId);
    if (!department) {
      throw new AgentGatewayError("ORG_DEPARTMENT_NOT_FOUND", "部门不存在。", {
        details: { departmentId },
      });
    }
    return department;
  }

  private async getRole(roleId: string) {
    const roles = await this.workbenchService.getRoleList();
    const role = roles.find(item => item.id === roleId);
    if (!role) {
      throw new AgentGatewayError("ORG_ROLE_NOT_FOUND", "角色不存在。", {
        details: { roleId },
      });
    }
    return role;
  }

  private async assertDepartmentsExist(departmentIds: string[]): Promise<void> {
    if (!departmentIds.length) return;
    const departments = await this.workbenchService.getDepartmentList();
    const existing = new Set(departments.map(item => item.id));
    const missing = departmentIds.filter(id => !existing.has(id));
    if (missing.length) {
      throw new AgentGatewayError("ORG_DEPARTMENT_NOT_FOUND", "部门不存在。", {
        details: { departmentIds: missing },
      });
    }
  }

  private async assertRolesExist(roleIds: string[]): Promise<void> {
    if (!roleIds.length) return;
    const roles = await this.workbenchService.getRoleList();
    const existing = new Set(roles.map(item => item.id));
    const missing = roleIds.filter(id => !existing.has(id));
    if (missing.length) {
      throw new AgentGatewayError("ORG_ROLE_NOT_FOUND", "角色不存在。", {
        details: { roleIds: missing },
      });
    }
  }

  private async assertParentDepartment(parent: string, excludeId?: string): Promise<void> {
    if (!parent) return;
    if (excludeId && parent === excludeId) {
      throw invalidPayload("部门不能以自身作为上级部门。");
    }
    await this.getDepartment(parent);
  }

  private async assertAccountAvailable(user: string, staffNo: string): Promise<void> {
    const users = await this.workbenchService.getUserList();
    const activeUsers = users.filter(item => item.resigned !== true);
    if (activeUsers.some(item => item.user === user)) {
      throw invalidPayload("成员账号已存在。");
    }
    if (staffNo && activeUsers.some(item => item.staffNo === staffNo)) {
      throw invalidPayload("工号已存在。");
    }
  }

  private async executeAddMember(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const user = new WorkbenchUser();
    user.user = String(org.user || "");
    user.pass = String(org.pass || "");
    user.realname = String(org.realname || "");
    user.staffNo = String(org.staffNo || "");
    user.phone = String(org.phone || "");
    user.email = String(org.email || "");
    user.departments = [];
    user.roles = [];
    const created = await this.workbenchService.addUser(user).catch(error => {
      throw toActionError(error, "新增成员失败。");
    });
    const departmentIds = Array.isArray(org.departmentIds) ? org.departmentIds as string[] : [];
    const roleIds = Array.isArray(org.roleIds) ? org.roleIds as string[] : [];
    for (const departmentId of departmentIds) {
      await this.workbenchService.addUserToDepartment([created.id], departmentId);
    }
    for (const roleId of roleIds) {
      await this.workbenchService.addUserToRole([created.id], roleId);
    }
    const readBack = await this.getMember(created.id);
    if (readBack.user !== user.user || readBack.realname !== user.realname) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员写入后回读不一致。");
    }
    return emptyResult({ orgTargetId: created.id });
  }

  private async executeUpdateMember(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const memberId = String(org.memberId || "");
    const current = await this.getMember(memberId);
    const patch: Partial<WorkbenchUser> = {
      id: memberId,
      user: typeof org.user === "string" ? org.user : current.user,
      realname: typeof org.realname === "string" ? org.realname : current.realname,
      staffNo: typeof org.staffNo === "string" ? org.staffNo : current.staffNo,
      phone: typeof org.phone === "string" ? org.phone : current.phone,
      email: typeof org.email === "string" ? org.email : current.email,
    };
    if (typeof org.pass === "string" && org.pass) patch.pass = org.pass;
    if (Array.isArray(org.departmentIds)) patch.departments = org.departmentIds as string[];
    if (Array.isArray(org.roleIds)) patch.roles = org.roleIds as string[];
    await this.workbenchService.updateUser(patch).catch(error => {
      throw toActionError(error, "更新成员失败。");
    });
    const readBack = await this.getMember(memberId);
    if (patch.user && readBack.user !== patch.user) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员账号写入后回读不一致。");
    }
    if (patch.realname !== undefined && readBack.realname !== patch.realname) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员姓名写入后回读不一致。");
    }
    if (patch.departments && !sameStringSet(readBack.departments, patch.departments)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员部门写入后回读不一致。");
    }
    if (patch.roles && !sameStringSet(readBack.roles, patch.roles)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员角色写入后回读不一致。");
    }
    return emptyResult({ orgTargetId: memberId });
  }

  private async executeSetMemberDisabled(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const memberId = String(org.memberId || "");
    const disabled = org.disabled === true;
    const outcome = await this.workbenchService.setUserDisabled([memberId], disabled);
    if (outcome.isOverLimit) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "启用后成员数将超过授权席位，未执行启用。");
    }
    const readBack = await this.getMember(memberId);
    if (Boolean(readBack.disabled) !== disabled) {
      throw new AgentGatewayError(
        "WRITE_VERIFY_FAILED",
        disabled ? "成员禁用后回读不一致。" : "成员启用未生效，请确认成员未离职。",
      );
    }
    return emptyResult({ orgTargetId: memberId });
  }

  private async executeRemoveMember(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const memberId = String(org.memberId || "");
    await this.workbenchService.removeUser(memberId).catch(error => {
      throw toActionError(error, "移除成员失败。");
    });
    const readBack = await this.getMember(memberId);
    if (!readBack.resigned || !readBack.disabled) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员移除后回读不一致。");
    }
    return emptyResult({ orgTargetId: memberId });
  }

  private async executeImportMembers(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const members = Array.isArray(org.members) ? org.members as Array<Record<string, unknown>> : [];
    const rows = members.map(member => ({
      账号: String(member.user || ""),
      密码: String(member.pass || ""),
      姓名: String(member.realname || ""),
      工号: String(member.staffNo || ""),
      手机号: String(member.phone || ""),
      邮箱: String(member.email || ""),
      部门: (Array.isArray(member.departments) ? member.departments as string[] : []).join(","),
      角色: (Array.isArray(member.roles) ? member.roles as string[] : []).join(","),
    }));
    const createdCount = await this.workbenchService.importUsers(rows).catch(error => {
      throw toActionError(error, "导入成员失败。");
    });
    return emptyResult({
      orgMemberCount: createdCount,
      partial: createdCount < members.length,
    });
  }

  private async executeAddMembersToDepartment(
    org: Record<string, unknown>,
  ): Promise<OrgExecutionResult> {
    const memberIds = Array.isArray(org.memberIds) ? org.memberIds as string[] : [];
    const departmentId = String(org.departmentId || "");
    await this.getDepartment(departmentId);
    await this.getMembers(memberIds);
    await this.workbenchService.addUserToDepartment(memberIds, departmentId);
    for (const memberId of memberIds) {
      const readBack = await this.getMember(memberId);
      if (!readBack.departments.includes(departmentId)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员部门写入后回读不一致。");
      }
    }
    return emptyResult({ orgTargetId: departmentId });
  }

  private async executeAddMembersToRole(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const memberIds = Array.isArray(org.memberIds) ? org.memberIds as string[] : [];
    const roleId = String(org.roleId || "");
    await this.getRole(roleId);
    await this.getMembers(memberIds);
    await this.workbenchService.addUserToRole(memberIds, roleId);
    for (const memberId of memberIds) {
      const readBack = await this.getMember(memberId);
      if (!readBack.roles.includes(roleId)) {
        throw new AgentGatewayError("WRITE_VERIFY_FAILED", "成员角色写入后回读不一致。");
      }
    }
    return emptyResult({ orgTargetId: roleId });
  }

  private async executeAddDepartment(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const department = new WorkbenchDepartment();
    department.name = String(org.name || "");
    department.parent = String(org.parent || "");
    const created = await this.workbenchService.addDepartment(department).catch(error => {
      throw toActionError(error, "新增部门失败。");
    });
    const readBack = await this.getDepartment(created.id);
    if (readBack.name !== department.name || (readBack.parent || "") !== department.parent) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门创建后回读不一致。");
    }
    return emptyResult({ orgTargetId: created.id });
  }

  private async executeUpdateDepartment(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const departmentId = String(org.departmentId || "");
    const current = await this.getDepartment(departmentId);
    const patch = {
      id: departmentId,
      name: typeof org.name === "string" ? org.name : current.name,
      ...(typeof org.parent === "string" ? { parent: org.parent } : {}),
    };
    await this.workbenchService.updateDepartment(patch).catch(error => {
      throw toActionError(error, "更新部门失败。");
    });
    const readBack = await this.getDepartment(departmentId);
    if (readBack.name !== patch.name) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门更新后回读不一致。");
    }
    if (typeof patch.parent === "string" && (readBack.parent || "") !== patch.parent) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门上级写入后回读不一致。");
    }
    return emptyResult({ orgTargetId: departmentId });
  }

  private async executeRemoveDepartment(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const departmentId = String(org.departmentId || "");
    await this.workbenchService.removeDepartment(departmentId).catch(error => {
      throw toActionError(error, "删除部门失败。");
    });
    const departments = await this.workbenchService.getDepartmentList();
    if (departments.some(item => item.id === departmentId)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门删除后仍能读取到该部门。");
    }
    return emptyResult({ orgTargetId: departmentId });
  }

  private async executeUpdateDepartmentParent(
    org: Record<string, unknown>,
  ): Promise<OrgExecutionResult> {
    const departmentId = String(org.departmentId || "");
    const parent = String(org.parent || "");
    await this.getDepartment(departmentId);
    await this.workbenchService.updateDepartmentParent(departmentId, parent).catch(error => {
      throw toActionError(error, "调整部门层级失败。");
    });
    const readBack = await this.getDepartment(departmentId);
    if ((readBack.parent || "") !== parent) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门层级写入后回读不一致。");
    }
    return emptyResult({ orgTargetId: departmentId });
  }

  private async executeSetDepartmentManagers(
    org: Record<string, unknown>,
  ): Promise<OrgExecutionResult> {
    const departmentId = String(org.departmentId || "");
    const managerIds = Array.isArray(org.managerIds) ? org.managerIds as string[] : [];
    await this.getDepartment(departmentId);
    await this.getMembers(managerIds);
    const department = await this.workbenchService
      .updateDepartmentManagers(departmentId, managerIds)
      .catch(error => {
        throw toActionError(error, "设置部门负责人失败。");
      });
    if (!sameStringSet(department.managers || [], managerIds)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "部门负责人写入后回读不一致。");
    }
    return emptyResult({ orgTargetId: departmentId });
  }

  private async executeAddRole(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const created = await this.workbenchService.addRole({
      name: String(org.name || ""),
      parent: String(org.parent || ""),
      isGroup: org.isGroup === true,
    }).catch(error => {
      throw toActionError(error, "新增角色失败。");
    });
    const readBack = await this.getRole(created.id);
    if (readBack.name !== org.name) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "角色创建后回读不一致。");
    }
    return emptyResult({ orgTargetId: created.id });
  }

  private async executeUpdateRole(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const roleId = String(org.roleId || "");
    const current = await this.getRole(roleId);
    const patch: Record<string, unknown> = {
      id: roleId,
      name: typeof org.name === "string" ? org.name : current.name,
    };
    if (typeof org.parent === "string") patch.parent = org.parent;
    if (typeof org.isGroup === "boolean") patch.isGroup = org.isGroup;
    await this.workbenchService.updateRole(patch).catch(error => {
      throw toActionError(error, "更新角色失败。");
    });
    const readBack = await this.getRole(roleId);
    if (readBack.name !== patch.name) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "角色更新后回读不一致。");
    }
    return emptyResult({ orgTargetId: roleId });
  }

  private async executeRemoveRole(org: Record<string, unknown>): Promise<OrgExecutionResult> {
    const roleId = String(org.roleId || "");
    await this.workbenchService.removeRole(roleId).catch(error => {
      throw toActionError(error, "删除角色失败。");
    });
    const roles = await this.workbenchService.getRoleList();
    if (roles.some(item => item.id === roleId)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "角色删除后仍能读取到该角色。");
    }
    return emptyResult({ orgTargetId: roleId });
  }

  private async executeGrantAdmin(
    account: Account,
    org: Record<string, unknown>,
  ): Promise<OrgExecutionResult> {
    this.assertBuiltInAdminActor(account);
    const memberId = String(org.memberId || "");
    await this.getMember(memberId);
    await this.workbenchService.setAdmins(account, [memberId]).catch(error => {
      throw toActionError(error, "授予管理员失败。");
    });
    const readBack = await this.getMember(memberId);
    if (!isSystemAdminAccount(readBack)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "管理员授予以回读不一致。");
    }
    return emptyResult({ orgTargetId: memberId });
  }

  private async executeRevokeAdmin(
    account: Account,
    org: Record<string, unknown>,
  ): Promise<OrgExecutionResult> {
    this.assertBuiltInAdminActor(account);
    const memberId = String(org.memberId || "");
    await this.getMember(memberId);
    await this.workbenchService.removeUserAsAdmin(account, memberId).catch(error => {
      throw toActionError(error, "撤销管理员失败。");
    });
    const readBack = await this.getMember(memberId);
    if (readBack.user === ADMIN_USERNAME || isSystemAdminAccount(readBack)) {
      throw new AgentGatewayError("WRITE_VERIFY_FAILED", "管理员撤销后回读不一致。");
    }
    return emptyResult({ orgTargetId: memberId });
  }

  private assertBuiltInAdminActor(account: Account): void {
    if (account.user !== ADMIN_USERNAME) {
      throw new AgentGatewayError(
        "OPERATION_NOT_SUPPORTED",
        "授予或撤销管理员需要由内置 admin 账号发起。",
      );
    }
  }
}

const sameStringSet = (left: readonly string[], right: readonly string[]): boolean => (
  left.length === right.length && left.every(item => right.includes(item))
);
