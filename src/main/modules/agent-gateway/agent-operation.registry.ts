import {
  AGENT_APPROVAL_MODE,
  AGENT_GATEWAY_TOOL,
  type AgentApprovalMode,
  type AgentGatewayAnyToolName,
  type AgentGatewayRiskLevel,
  type AgentGatewayScope,
  type AgentGatewayRole,
  type AgentOperationDefinition,
} from "@common/types/agentGateway";
import { hasAgentGatewayScopes, normalizeAgentApprovalMode } from "@common/utils/agentGateway";

export type AgentOperationConfirmation = "none" | "preview" | "workbench" | "policy";

const ADMIN_ONLY: AgentGatewayRole[] = ["admin"];
const ADMIN_AND_EDITOR: AgentGatewayRole[] = ["admin", "editor"];
const ALL_ROLES: AgentGatewayRole[] = ["admin", "editor", "employee"];

const builderOperation = (
  id: string,
  tool: AgentGatewayAnyToolName,
  allowedRoles: AgentGatewayRole[],
  riskLevel: AgentOperationDefinition["riskLevel"],
  executionMode: AgentOperationDefinition["executionMode"] = "direct",
): AgentOperationDefinition => ({
  id,
  tool,
  domain: "app",
  requiredScopes: ["app:read", "app:build"],
  allowedRoles,
  riskLevel,
  executionMode,
  confirmPolicy: "mode",
});

const dataReadOperation = (id: string, tool: AgentGatewayAnyToolName): AgentOperationDefinition => ({
  id,
  tool,
  domain: "data",
  requiredScopes: ["app:data:read"],
  allowedRoles: ALL_ROLES,
  riskLevel: "L0",
  executionMode: "direct",
  confirmPolicy: "mode",
});

const dataWriteOperation = (
  id: string,
  action: string,
  riskLevel: AgentOperationDefinition["riskLevel"],
): AgentOperationDefinition => ({
  id,
  tool: AGENT_GATEWAY_TOOL.PROPOSE_WRITE,
  action,
  domain: "data",
  requiredScopes: ["app:data:read", "app:data:write"],
  allowedRoles: ALL_ROLES,
  riskLevel,
  executionMode: "proposal",
  confirmPolicy: "mode",
});

const appProposalOperation = (
  id: string,
  action: string,
): AgentOperationDefinition => ({
  id,
  tool: AGENT_GATEWAY_TOOL.PROPOSE_APP_CHANGE,
  action,
  domain: "app",
  requiredScopes: ["app:read", "app:build"],
  allowedRoles: ADMIN_AND_EDITOR,
  riskLevel: "L2",
  executionMode: "proposal",
  confirmPolicy: "always",
});

const appLifecycleOperation = (
  id: string,
  action: string,
  options: {
    riskLevel?: AgentOperationDefinition["riskLevel"];
    confirmPolicy?: AgentOperationDefinition["confirmPolicy"];
  } = {},
): AgentOperationDefinition => ({
  id,
  tool: AGENT_GATEWAY_TOOL.PROPOSE_APP_CHANGE,
  action,
  domain: "app",
  requiredScopes: ["app:read", "app:build"],
  allowedRoles: ADMIN_ONLY,
  riskLevel: options.riskLevel || "L1",
  executionMode: "proposal",
  confirmPolicy: options.confirmPolicy || "mode",
});

const appGroupOperation = (
  id: string,
  action: string,
): AgentOperationDefinition => ({
  id,
  tool: AGENT_GATEWAY_TOOL.MANAGE_APP_GROUP,
  action,
  domain: "app",
  requiredScopes: ["app:read", "app:build"],
  allowedRoles: ADMIN_ONLY,
  riskLevel: "L1",
  executionMode: "proposal",
  confirmPolicy: "mode",
});

const taskReadOperation = (id: string, tool: AgentGatewayAnyToolName): AgentOperationDefinition => ({
  id,
  tool,
  domain: "task",
  requiredScopes: ["app:data:read"],
  allowedRoles: ALL_ROLES,
  riskLevel: "L0",
  executionMode: "direct",
  confirmPolicy: "mode",
});


const orgManageOperation = (id: string, action: string): AgentOperationDefinition => ({
  id,
  tool: AGENT_GATEWAY_TOOL.MANAGE_ORG,
  action,
  domain: "admin",
  requiredScopes: ["app:admin"],
  allowedRoles: ADMIN_ONLY,
  riskLevel: "L2",
  executionMode: "proposal",
  confirmPolicy: "always",
});


export const AGENT_OPERATIONS: AgentOperationDefinition[] = [
  {
    id: "app.capabilities",
    tool: AGENT_GATEWAY_TOOL.GET_CAPABILITIES,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "org.members.search",
    tool: AGENT_GATEWAY_TOOL.SEARCH_ORG_MEMBERS,
    domain: "org",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "org.structure.read",
    tool: AGENT_GATEWAY_TOOL.GET_ORG_STRUCTURE,
    domain: "org",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.plan.validate",
    tool: AGENT_GATEWAY_TOOL.VALIDATE_APP_PLAN,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  builderOperation("app.create", AGENT_GATEWAY_TOOL.CREATE_APP, ADMIN_ONLY, "L1"),
  builderOperation("app.update", AGENT_GATEWAY_TOOL.UPDATE_APP, ADMIN_AND_EDITOR, "L1", "preview"),
  {
    id: "app.runtime.validate",
    tool: AGENT_GATEWAY_TOOL.VALIDATE_APP_RUNTIME,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L1",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.flow.activate",
    tool: AGENT_GATEWAY_TOOL.ACTIVATE_FLOW,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L1",
    executionMode: "proposal",
    confirmPolicy: "always",
  },
  {
    id: "app.run.status",
    tool: AGENT_GATEWAY_TOOL.GET_RUN_STATUS,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.summary",
    tool: AGENT_GATEWAY_TOOL.GET_APP_SUMMARY,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.preview",
    tool: AGENT_GATEWAY_TOOL.GET_APP_PREVIEW,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.versions.list",
    tool: AGENT_GATEWAY_TOOL.GET_APP_VERSIONS,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.rollback",
    tool: AGENT_GATEWAY_TOOL.ROLLBACK_APP,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L1",
    executionMode: "proposal",
    confirmPolicy: "always",
  },
  {
    id: "app.settings",
    tool: AGENT_GATEWAY_TOOL.GET_APP_SETTINGS,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.deleted.list",
    tool: AGENT_GATEWAY_TOOL.LIST_DELETED_APPS,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.group.list",
    tool: AGENT_GATEWAY_TOOL.LIST_APP_GROUPS,
    domain: "app",
    requiredScopes: ["app:read"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "admin.audit.read",
    tool: AGENT_GATEWAY_TOOL.GET_AUDIT_LOGS,
    domain: "admin",
    requiredScopes: ["app:audit"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "admin.audit.export",
    tool: AGENT_GATEWAY_TOOL.EXPORT_AUDIT_LOGS,
    domain: "admin",
    requiredScopes: ["app:audit"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.package.export",
    tool: AGENT_GATEWAY_TOOL.EXPORT_APP_PACKAGE,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.package.import",
    tool: AGENT_GATEWAY_TOOL.IMPORT_APP_PACKAGE,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L2",
    executionMode: "proposal",
    confirmPolicy: "always",
  },
  appProposalOperation("app.permissions.update", "update_permissions"),
  appProposalOperation("app.publish.internal", "publish_internal"),
  appProposalOperation("app.publish.public", "publish_public"),
  appProposalOperation("app.publish.public.unpublish", "unpublish_public"),
  appProposalOperation("app.public_query.publish", "publish_public_query"),
  appProposalOperation("app.public_query.unpublish", "unpublish_public_query"),
  appProposalOperation("app.row_share.create", "create_row_share"),
  appProposalOperation("app.structure.delete_form", "delete_form"),
  appProposalOperation("app.structure.delete_page", "delete_page"),
  {
    id: "app.row_share.update",
    tool: AGENT_GATEWAY_TOOL.PROPOSE_APP_CHANGE,
    action: "update_row_share",
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_ONLY,
    riskLevel: "L2",
    executionMode: "proposal",
    confirmPolicy: "always",
  },
  appLifecycleOperation("app.delete", "delete_app", { riskLevel: "L2", confirmPolicy: "always" }),
  appLifecycleOperation("app.restore", "restore_app"),
  appLifecycleOperation("app.copy", "copy_app"),
  appGroupOperation("app.group.create", "create_group"),
  appGroupOperation("app.group.rename", "rename_group"),
  appGroupOperation("app.group.delete", "delete_group"),
  appGroupOperation("app.group.move_in", "move_apps_to_group"),
  appGroupOperation("app.group.move_out", "remove_apps_from_group"),
  appGroupOperation("app.group.sort_groups", "sort_groups"),
  appGroupOperation("app.group.sort_apps", "sort_apps"),
  {
    id: "app.print.templates",
    tool: AGENT_GATEWAY_TOOL.LIST_PRINT_TEMPLATES,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "app.print.render",
    tool: AGENT_GATEWAY_TOOL.RENDER_PRINT_PDF,
    domain: "app",
    requiredScopes: ["app:read", "app:build"],
    allowedRoles: ADMIN_AND_EDITOR,
    riskLevel: "L1",
    executionMode: "proposal",
    confirmPolicy: "mode",
  },
  dataReadOperation("data.apps.search", AGENT_GATEWAY_TOOL.SEARCH_APPS),
  dataReadOperation("data.app.memory", AGENT_GATEWAY_TOOL.GET_APP_MEMORY),
  dataReadOperation("data.record.read", AGENT_GATEWAY_TOOL.READ_APP_DATA),
  dataReadOperation("data.record.history", AGENT_GATEWAY_TOOL.GET_RECORD_HISTORY),
  dataReadOperation("data.record.flow_records", AGENT_GATEWAY_TOOL.GET_FLOW_RECORDS),
  dataReadOperation("data.view.read", AGENT_GATEWAY_TOOL.READ_VIEW_DATA),
  dataReadOperation("data.attachment.read", AGENT_GATEWAY_TOOL.GET_ATTACHMENT),
  dataReadOperation("data.records.export", AGENT_GATEWAY_TOOL.EXPORT_RECORDS_EXCEL),
  {
    id: "data.attachment.upload",
    tool: AGENT_GATEWAY_TOOL.UPLOAD_ATTACHMENT,
    domain: "data",
    requiredScopes: ["app:data:read", "app:data:write"],
    allowedRoles: ALL_ROLES,
    riskLevel: "L1",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  {
    id: "data.records.import",
    tool: AGENT_GATEWAY_TOOL.IMPORT_RECORDS_EXCEL,
    domain: "data",
    requiredScopes: ["app:data:read", "app:data:write"],
    allowedRoles: ALL_ROLES,
    riskLevel: "L1",
    executionMode: "proposal",
    confirmPolicy: "mode",
  },
  dataWriteOperation("data.record.create_draft", "create_draft", "L1"),
  dataWriteOperation("data.record.create", "create_record", "L1"),
  dataWriteOperation("data.record.update", "update_record", "L2"),
  dataWriteOperation("data.record.delete", "delete_records", "L2"),
  dataWriteOperation("data.record.restore", "restore_records", "L2"),
  dataWriteOperation("data.record.batch_update", "batch_update_records", "L2"),
  {
    id: "data.proposal.get",
    tool: AGENT_GATEWAY_TOOL.GET_WRITE_PROPOSAL,
    domain: "data",
    requiredScopes: ["app:data:read", "app:data:write"],
    allowedRoles: ALL_ROLES,
    riskLevel: "L0",
    executionMode: "direct",
    confirmPolicy: "mode",
  },
  taskReadOperation("task.list", AGENT_GATEWAY_TOOL.LIST_TASKS),
  taskReadOperation("task.get", AGENT_GATEWAY_TOOL.GET_TASK),
  taskReadOperation("task.flow_entrypoints", AGENT_GATEWAY_TOOL.LIST_FLOW_ENTRYPOINTS),
  {
    id: "task.decide",
    tool: AGENT_GATEWAY_TOOL.PROPOSE_TASK_DECISION,
    action: "task_decide",
    domain: "task",
    requiredScopes: ["app:data:read"],
    allowedRoles: ALL_ROLES,
    riskLevel: "L2",
    executionMode: "proposal",
    confirmPolicy: "mode",
    enabledBy: "taskActions",
  },
  orgManageOperation("org.member.add", "add_member"),
  orgManageOperation("org.member.update", "update_member"),
  orgManageOperation("org.member.disable", "set_member_disabled"),
  orgManageOperation("org.member.remove", "remove_member"),
  orgManageOperation("org.member.import", "import_members"),
  orgManageOperation("org.member.add_department", "add_member_to_department"),
  orgManageOperation("org.member.add_role", "add_member_to_role"),
  orgManageOperation("org.department.add", "add_department"),
  orgManageOperation("org.department.update", "update_department"),
  orgManageOperation("org.department.remove", "remove_department"),
  orgManageOperation("org.department.update_parent", "update_department_parent"),
  orgManageOperation("org.department.managers", "set_department_managers"),
  orgManageOperation("org.role.add", "add_role"),
  orgManageOperation("org.role.update", "update_role"),
  orgManageOperation("org.role.remove", "remove_role"),
  orgManageOperation("org.admin.grant", "grant_admin"),
  orgManageOperation("org.admin.revoke", "revoke_admin"),
];


export const resolveAgentOperationRisk = (tool: AgentGatewayAnyToolName): AgentGatewayRiskLevel => {
  const order: Record<AgentGatewayRiskLevel, number> = { L0: 0, L1: 1, L2: 2 };
  return AGENT_OPERATIONS
    .filter(operation => operation.tool === tool)
    .reduce<AgentGatewayRiskLevel>((highest, operation) => (
      order[operation.riskLevel] > order[highest] ? operation.riskLevel : highest
    ), "L0");
};

export const findAgentOperation = (
  tool: AgentGatewayAnyToolName,
  action?: string,
): AgentOperationDefinition | null => {
  const normalizedAction = typeof action === "string" ? action.trim() : "";
  const candidates = AGENT_OPERATIONS.filter(operation => operation.tool === tool);
  const exact = candidates.find(operation => (operation.action || "") === normalizedAction);
  if (exact) return exact;
  
  return !normalizedAction && candidates.length === 1 ? candidates[0] : null;
};

export const listVisibleAgentOperations = (
  role: AgentGatewayRole,
  scopes: ReadonlyArray<AgentGatewayScope>,
): AgentOperationDefinition[] => AGENT_OPERATIONS.filter(operation => (
  operation.allowedRoles.includes(role) && hasAgentGatewayScopes(scopes, operation.requiredScopes)
));

export const isAgentOperationVisible = (
  operation: AgentOperationDefinition,
  role: AgentGatewayRole,
  scopes: ReadonlyArray<AgentGatewayScope>,
): boolean => (
  operation.allowedRoles.includes(role) && hasAgentGatewayScopes(scopes, operation.requiredScopes)
);


export const resolveAgentOperationConfirmation = (
  operation: AgentOperationDefinition,
  approvalMode?: AgentApprovalMode,
): AgentOperationConfirmation => {
  if (operation.executionMode === "direct") return "none";
  if (operation.executionMode === "preview") {
    return normalizeAgentApprovalMode(approvalMode) === AGENT_APPROVAL_MODE.ASK
      ? "workbench"
      : "preview";
  }
  if (operation.confirmPolicy === "always") return "workbench";
  return normalizeAgentApprovalMode(approvalMode) === AGENT_APPROVAL_MODE.ASK ? "workbench" : "policy";
};
