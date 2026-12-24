export const AGENT_GATEWAY_SCOPE = {
  APP_READ: "app:read",
  APP_BUILD: "app:build",
  DATA_READ: "app:data:read",
  DATA_WRITE: "app:data:write",
  ADMIN: "app:admin",
  AUDIT: "app:audit",
} as const;

export type AgentGatewayScope = typeof AGENT_GATEWAY_SCOPE[keyof typeof AGENT_GATEWAY_SCOPE];

export type AgentGatewayIgnoredScopeReason = "deployment" | "role";

export type AgentGatewayIgnoredScope = {
  scope: AgentGatewayScope;
  reason: AgentGatewayIgnoredScopeReason;
};

export const AGENT_GATEWAY_BUILDER_TOOL = {
  GET_CAPABILITIES: "get_capabilities",
  VALIDATE_APP_PLAN: "validate_app_plan",
  CREATE_APP: "create_app",
  UPDATE_APP: "update_app",
  VALIDATE_APP_RUNTIME: "validate_app_runtime",
  ACTIVATE_FLOW: "activate_flow",
  GET_RUN_STATUS: "get_run_status",
  GET_APP_SUMMARY: "get_app_summary",
  GET_APP_PREVIEW: "get_app_preview",
  GET_APP_VERSIONS: "get_app_versions",
  ROLLBACK_APP: "rollback_app",
} as const;

export const AGENT_RUNTIME_CHECK_CATEGORIES = [
  "structure",
  "form_submit",
  "required_validation",
  "field_semantics",
  "formula",
  "view_query",
  "flow_trigger",
  "approval_route",
  "permission",
  "page_render",
  "dashboard",
] as const;

export type AgentRuntimeCheckCategory = typeof AGENT_RUNTIME_CHECK_CATEGORIES[number];

export const AGENT_GATEWAY_DATA_TOOL = {
  SEARCH_APPS: "search_apps",
  GET_APP_MEMORY: "get_app_memory",
  READ_APP_DATA: "read_app_data",
  GET_RECORD_HISTORY: "get_record_history",
  GET_FLOW_RECORDS: "get_flow_records",
  READ_VIEW_DATA: "read_view_data",
  GET_ATTACHMENT: "get_attachment",
  UPLOAD_ATTACHMENT: "upload_attachment",
  EXPORT_RECORDS_EXCEL: "export_records_excel",
  IMPORT_RECORDS_EXCEL: "import_records_excel",
} as const;

export const AGENT_GATEWAY_WRITE_TOOL = {
  PROPOSE_WRITE: "propose_write",
  GET_WRITE_PROPOSAL: "get_write_proposal",
} as const;

export const AGENT_GATEWAY_APP_TOOL = {
  GET_APP_SETTINGS: "get_app_settings",
  PROPOSE_APP_CHANGE: "propose_app_change",
  MANAGE_APP_GROUP: "manage_app_group",
  LIST_DELETED_APPS: "list_deleted_apps",
  LIST_APP_GROUPS: "list_app_groups",
  LIST_PRINT_TEMPLATES: "list_print_templates",
  RENDER_PRINT_PDF: "render_print_pdf",
  EXPORT_APP_PACKAGE: "export_app_package",
  IMPORT_APP_PACKAGE: "import_app_package",
} as const;

export const AGENT_GATEWAY_TASK_TOOL = {
  LIST_TASKS: "list_tasks",
  GET_TASK: "get_task",
  LIST_FLOW_ENTRYPOINTS: "list_flow_entrypoints",
  PROPOSE_TASK_DECISION: "propose_task_decision",
} as const;

export const AGENT_GATEWAY_ORG_TOOL = {
  SEARCH_ORG_MEMBERS: "search_org_members",
  GET_ORG_STRUCTURE: "get_org_structure",
  MANAGE_ORG: "manage_org",
} as const;

export const AGENT_GATEWAY_ADMIN_TOOL = {
  GET_AUDIT_LOGS: "get_audit_logs",
  EXPORT_AUDIT_LOGS: "export_audit_logs",
} as const;

export const AGENT_GATEWAY_TOOL = {
  ...AGENT_GATEWAY_BUILDER_TOOL,
  ...AGENT_GATEWAY_DATA_TOOL,
  ...AGENT_GATEWAY_WRITE_TOOL,
  ...AGENT_GATEWAY_APP_TOOL,
  ...AGENT_GATEWAY_TASK_TOOL,
  ...AGENT_GATEWAY_ORG_TOOL,
  ...AGENT_GATEWAY_ADMIN_TOOL,
} as const;

export type AgentGatewayBuilderToolName = typeof AGENT_GATEWAY_BUILDER_TOOL[keyof typeof AGENT_GATEWAY_BUILDER_TOOL];
export type AgentGatewayDataToolName = typeof AGENT_GATEWAY_DATA_TOOL[keyof typeof AGENT_GATEWAY_DATA_TOOL];
export type AgentGatewayWriteToolName = typeof AGENT_GATEWAY_WRITE_TOOL[keyof typeof AGENT_GATEWAY_WRITE_TOOL];
export type AgentGatewayAppToolName = typeof AGENT_GATEWAY_APP_TOOL[keyof typeof AGENT_GATEWAY_APP_TOOL];
export type AgentGatewayTaskToolName = typeof AGENT_GATEWAY_TASK_TOOL[keyof typeof AGENT_GATEWAY_TASK_TOOL];
export type AgentGatewayOrgToolName = typeof AGENT_GATEWAY_ORG_TOOL[keyof typeof AGENT_GATEWAY_ORG_TOOL];
export type AgentGatewayAdminToolName = typeof AGENT_GATEWAY_ADMIN_TOOL[keyof typeof AGENT_GATEWAY_ADMIN_TOOL];
export type AgentGatewayToolName = AgentGatewayBuilderToolName;
export type AgentGatewayAnyToolName =
  | AgentGatewayBuilderToolName
  | AgentGatewayDataToolName
  | AgentGatewayWriteToolName
  | AgentGatewayAppToolName
  | AgentGatewayTaskToolName
  | AgentGatewayOrgToolName
  | AgentGatewayAdminToolName;


export type AgentGatewayGrantableToolName =
  | AgentGatewayDataToolName
  | AgentGatewayTaskToolName;

export type AgentGatewayTokenType = "access" | "refresh";

export type AgentGatewayClientType = "oauth" | "token";

export type AgentGatewayClientId = "workbuddy" | "qwen-office";

export type AgentGatewayExecutionMode = "interactive";

export type AgentGatewayRunAsAccountType = "human";

export type AgentGatewayRiskLevel = "L0" | "L1" | "L2";

export type AgentGatewayWriteRiskLevel = "L1" | "L2";

export const AGENT_APPROVAL_MODE = {
  ASK: "ask",
  AUTO: "auto",
  FULL: "full",
} as const;

export type AgentApprovalMode = typeof AGENT_APPROVAL_MODE[keyof typeof AGENT_APPROVAL_MODE];

export const AGENT_GATEWAY_ROLE = {
  ADMIN: "admin",
  EDITOR: "editor",
  EMPLOYEE: "employee",
} as const;

export type AgentGatewayRole = typeof AGENT_GATEWAY_ROLE[keyof typeof AGENT_GATEWAY_ROLE];

export type AgentGatewayConfirmedBy = "human" | "policy";

export const AGENT_OPERATION_CONFIRM_POLICY = {
  MODE: "mode",
  ALWAYS: "always",
} as const;

export type AgentOperationConfirmPolicy = typeof AGENT_OPERATION_CONFIRM_POLICY[keyof typeof AGENT_OPERATION_CONFIRM_POLICY];

export type AgentOperationExecutionMode = "direct" | "preview" | "proposal";

export type AgentOperationDomain = "app" | "data" | "task" | "org" | "admin";

export type AgentOperationDefinition = {
  id: string;
  tool: AgentGatewayAnyToolName;
  action?: string;
  domain: AgentOperationDomain;
  requiredScopes: AgentGatewayScope[];
  allowedRoles: AgentGatewayRole[];
  riskLevel: AgentGatewayRiskLevel;
  executionMode: AgentOperationExecutionMode;
  
  confirmPolicy: AgentOperationConfirmPolicy;
  
  enabledBy?: "taskActions";
  inputSchema?: Record<string, unknown>;
};

export const AGENT_WRITE_ACTION = {
  CREATE_DRAFT: "create_draft",
  CREATE_RECORD: "create_record",
  UPDATE_RECORD: "update_record",
  DELETE_RECORDS: "delete_records",
  RESTORE_RECORDS: "restore_records",
  BATCH_UPDATE_RECORDS: "batch_update_records",
  IMPORT_RECORDS: "import_records",
  UPDATE_APP: "update_app",
  UPDATE_PERMISSIONS: "update_permissions",
  PUBLISH_INTERNAL: "publish_internal",
  PUBLISH_PUBLIC: "publish_public",
  UNPUBLISH_PUBLIC: "unpublish_public",
  CREATE_ROW_SHARE: "create_row_share",
  UPDATE_ROW_SHARE: "update_row_share",
  PUBLISH_PUBLIC_QUERY: "publish_public_query",
  UNPUBLISH_PUBLIC_QUERY: "unpublish_public_query",
  DELETE_FORM: "delete_form",
  DELETE_PAGE: "delete_page",
  DELETE_APP: "delete_app",
  RESTORE_APP: "restore_app",
  COPY_APP: "copy_app",
  IMPORT_APP: "import_app",
  CREATE_GROUP: "create_group",
  RENAME_GROUP: "rename_group",
  DELETE_GROUP: "delete_group",
  MOVE_APPS_TO_GROUP: "move_apps_to_group",
  REMOVE_APPS_FROM_GROUP: "remove_apps_from_group",
  SORT_GROUPS: "sort_groups",
  SORT_APPS: "sort_apps",
  TASK_DECIDE: "task_decide",
  ADD_MEMBER: "add_member",
  UPDATE_MEMBER: "update_member",
  SET_MEMBER_DISABLED: "set_member_disabled",
  REMOVE_MEMBER: "remove_member",
  IMPORT_MEMBERS: "import_members",
  ADD_MEMBER_TO_DEPARTMENT: "add_member_to_department",
  ADD_MEMBER_TO_ROLE: "add_member_to_role",
  ADD_DEPARTMENT: "add_department",
  UPDATE_DEPARTMENT: "update_department",
  REMOVE_DEPARTMENT: "remove_department",
  UPDATE_DEPARTMENT_PARENT: "update_department_parent",
  SET_DEPARTMENT_MANAGERS: "set_department_managers",
  ADD_ROLE: "add_role",
  UPDATE_ROLE: "update_role",
  REMOVE_ROLE: "remove_role",
  GRANT_ADMIN: "grant_admin",
  REVOKE_ADMIN: "revoke_admin",
  RENDER_PRINT: "render_print",
  ACTIVATE_FLOW: "activate_flow",
  ROLLBACK_APP: "rollback_app",
} as const;

export type AgentWriteAction = typeof AGENT_WRITE_ACTION[keyof typeof AGENT_WRITE_ACTION];

export const AGENT_APP_PERMISSION_PROPOSAL_TYPE = {
  APPLICATION: "application",
  PAGE: "page",
} as const;

export type AgentAppPermissionProposalType =
  typeof AGENT_APP_PERMISSION_PROPOSAL_TYPE[keyof typeof AGENT_APP_PERMISSION_PROPOSAL_TYPE];

export const AGENT_TASK_DECISION = {
  APPROVE: "approve",
  REJECT: "reject",
  TRANSFER: "transfer",
  URGE: "urge",
  CANCEL: "cancel",
  ROLLBACK: "rollback",
  CONTINUE: "continue",
  STASH: "stash",
} as const;

export type AgentTaskDecision = typeof AGENT_TASK_DECISION[keyof typeof AGENT_TASK_DECISION];

export const AGENT_TASK_CATEGORY = {
  MY_TODO: "my_todo",
  MY_INITIATED: "my_initiated",
  MY_PROCESSED: "my_processed",
  CC_ME: "cc_me",
} as const;

export type AgentTaskCategory = typeof AGENT_TASK_CATEGORY[keyof typeof AGENT_TASK_CATEGORY];

export const AGENT_WRITE_PROPOSAL_KIND = {
  RECORD_WRITE: "record_write",
  APP_UPDATE: "app_update",
  APP_ACCESS: "app_access",
  APP_PUBLISH: "app_publish",
  APP_LIFECYCLE: "app_lifecycle",
  APP_SHARE: "app_share",
  APP_STRUCTURE: "app_structure",
  TASK_DECISION: "task_decision",
  ORG_MANAGE: "org_manage",
  PRINT_RENDER: "print_render",
  RECORD_IMPORT: "record_import",
  FLOW_ACTIVATE: "flow_activate",
  APP_ROLLBACK: "app_rollback",
} as const;

export type AgentWriteProposalKind = typeof AGENT_WRITE_PROPOSAL_KIND[keyof typeof AGENT_WRITE_PROPOSAL_KIND];

export const AGENT_WRITE_PROPOSAL_STATUS = {
  PENDING_APPROVAL: "pending_approval",
  APPROVED: "approved",
  EXECUTING: "executing",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  REJECTED: "rejected",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
} as const;

export type AgentWriteProposalStatus = typeof AGENT_WRITE_PROPOSAL_STATUS[keyof typeof AGENT_WRITE_PROPOSAL_STATUS];

export const AGENT_WRITE_TERMINAL_STATUSES: AgentWriteProposalStatus[] = [
  AGENT_WRITE_PROPOSAL_STATUS.SUCCEEDED,
  AGENT_WRITE_PROPOSAL_STATUS.FAILED,
  AGENT_WRITE_PROPOSAL_STATUS.REJECTED,
  AGENT_WRITE_PROPOSAL_STATUS.EXPIRED,
  AGENT_WRITE_PROPOSAL_STATUS.CANCELLED,
];

export type AgentWriteItemStatus = "succeeded" | "failed" | "skipped";

export type AgentWriteItemReceipt = {
  recordUuid: string;
  status: AgentWriteItemStatus;
  errorCode?: string;
  
  computedFields?: Record<string, unknown>;
};

export type AgentWriteReceipt = {
  items: AgentWriteItemReceipt[];
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
  };
};

export type AgentWriteUndoSnapshot =
  | {
    kind: "update_record";
    records: Array<{ recordUuid: string; previousFields: Record<string, unknown>; summary?: string }>;
  }
  | {
    kind: "delete_records";
    records: Array<{ recordUuid: string; summary?: string }>;
  };

export type AgentWriteVerificationIssue = {
  fieldId: string;
  fieldName: string;
  kind: "member" | "department" | "related";
  values: string[];
};

export type AgentWriteVerification = {
  
  valueMatched: boolean;
  
  referencesResolved: boolean;
  unresolved: AgentWriteVerificationIssue[];
};

export type AgentWriteProposalResult = {
  recordCreated: boolean;
  recordUpdated: boolean;
  
  flowTriggeredByProposal: boolean;
  
  verified: boolean;
  verification?: AgentWriteVerification;
  partial: boolean;
  fieldCount: number;
  recordDeleted?: boolean;
  recordsRestored?: boolean;
  receipt?: AgentWriteReceipt;
  
  computedFields?: Record<string, unknown>;
  
  appUpdated?: boolean;
  
  permissionsUpdated?: boolean;
  published?: boolean;
  taskDecisionApplied?: boolean;
  
  appDeleted?: boolean;
  appRestored?: boolean;
  copiedAppId?: string;
  appImported?: boolean;
  importedAppId?: string;
  importedAppName?: string;
  groupUpdated?: boolean;
  groupId?: string;
  
  shared?: boolean;
  unshared?: boolean;
  rowShareCreated?: boolean;
  rowShareUpdated?: boolean;
  rowShareInternalToken?: string;
  rowSharePublicToken?: string;
  publicQueryUpdated?: boolean;
  
  structureDeleted?: boolean;
  deletedStructureIds?: string[];
  recordCount?: number;
  
  orgUpdated?: boolean;
  orgTargetId?: string;
  
  orgMemberCount?: number;
  
  recordsImported?: boolean;
  importedCount?: number;
  importFailedCount?: number;
  importErrorCount?: number;
  
  flowActivated?: boolean;
  activatedFlowVersion?: number;
  
  appRolledBack?: boolean;
  restoredAppVersion?: number;
  
  printRendered?: boolean;
  printRecordUid?: string;
  printFileName?: string;
  printFileSize?: number;
  
  printDownloadPath?: string;
  printDownloadExpiresAt?: number;
  runId?: string;
  appId?: string;
  baseSign?: string;
};

export type AgentAppUpdateProposalSummary = {
  appId: string;
  appName?: string;
  baseSign: string;
  diffSummary: string;
  operationMeta?: Record<string, unknown>;
};

export type AgentWriteProposalError = {
  code: string;
  message: string;
};

export type AgentExecutionReceiptStatus =
  | "succeeded"
  | "pending_confirmation"
  | "running"
  | "failed";

export type AgentExecutionVerificationStatus =
  | "verified"
  | "unverified"
  | "skipped"
  | "pending"
  | "not_run";


export type AgentExecutionReceipt = {
  tool: AgentGatewayAnyToolName;
  status: AgentExecutionReceiptStatus;
  runId?: string;
  proposalId?: string;
  
  retryable: boolean;
  nextAction: string;
  verificationStatus?: AgentExecutionVerificationStatus;
};

export type AgentGatewayRequestContext = {
  tokenId: string;
  clientId: string;
  principalAccountId: string;
  runAsAccountId: string;
  sessionId?: string;
  grantId?: string;
  scopes: AgentGatewayScope[];
  tokenType: AgentGatewayTokenType;
  executionMode?: AgentGatewayExecutionMode;
  runAsAccountType?: AgentGatewayRunAsAccountType;
  traceId?: string;
  riskLevel?: AgentGatewayRiskLevel;
  approvalMode?: AgentApprovalMode;
  
  publicBaseUrl?: string;
};

export type AgentSessionAuthMethod = "oauth";

export type AgentSessionStatus = "active" | "revoked" | "expired";

export const AGENT_SESSION_STATUS = {
  ACTIVE: "active",
  REVOKED: "revoked",
  EXPIRED: "expired",
} as const;

export type AgentDelegationGrantStatus = "active" | "revoked" | "expired";

export const AGENT_DELEGATION_GRANT_STATUS = {
  ACTIVE: "active",
  REVOKED: "revoked",
  EXPIRED: "expired",
} as const;

export type AgentDelegationAppScope =
  | { mode: "all_visible" }
  | { mode: "selected"; appIds: string[] };

export type AgentDelegationToolScope = {
  tools: AgentGatewayGrantableToolName[];
  
  writeTools?: AgentGatewayWriteToolName[];
};

export type AgentDelegationFieldScope = {
  mode: "all_readable";
};

export type AgentDelegationDataScope = {
  mode: "inherit";
};

export type AgentDelegationConsentSnapshot = {
  appScope: AgentDelegationAppScope;
  tools: AgentGatewayGrantableToolName[];
  writeTools?: AgentGatewayWriteToolName[];
  riskCeiling?: AgentGatewayRiskLevel;
  approvalMode?: AgentApprovalMode;
  fieldScope: AgentDelegationFieldScope;
  dataScope: AgentDelegationDataScope;
  expiresAt: number;
  
  ttlMs?: number;
};

export type AgentExecutionSummary = {
  appCount: number;
  sourceCount: number;
  fieldCount: number;
  dataScope: "row_permission";
  hasHiddenSources: boolean;
  hasHiddenFields: boolean;
  countsSuppressed: boolean;
  partiallyFailed: boolean;
};

/** APP_SEED 仅用于历史运行记录只读展示，不再产生新记录。 */
export const AGENT_RUN_KIND = {
  APP_BUILD: "app_build",
  APP_READ: "app_read",
  APP_WRITE: "app_write",
  APP_SEED: "app_seed",
  APP_VERIFY: "app_verify",
} as const;

export type AgentRunKind = typeof AGENT_RUN_KIND[keyof typeof AGENT_RUN_KIND];

export const AGENT_RUN_STATUS = {
  QUEUED: "queued",
  RUNNING: "running",
  VALIDATING: "validating",
  NORMALIZING: "normalizing",
  CREATING_APP: "creating_app",
  APPLYING_FORMS: "applying_forms",
  APPLYING_PAGES: "applying_pages",
  APPLYING_FLOWS: "applying_flows",
  VERIFYING: "verifying",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;

export type AgentRunStatus = typeof AGENT_RUN_STATUS[keyof typeof AGENT_RUN_STATUS];

export const AGENT_RUN_STEP = {
  VALIDATING: "validating",
  NORMALIZING: "normalizing",
  CREATING_APP: "creating_app",
  APPLYING_FORMS: "applying_forms",
  APPLYING_PAGES: "applying_pages",
  APPLYING_FLOWS: "applying_flows",
  VERIFYING: "verifying",
} as const;

export type AgentRunStepId = typeof AGENT_RUN_STEP[keyof typeof AGENT_RUN_STEP];

export type AgentRunStepStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export type AgentRunStepRecord = {
  step: AgentRunStepId;
  status: AgentRunStepStatus;
  attempt: number;
  startedAt?: number;
  finishedAt?: number;
  inputSummary?: string;
  outputSummary?: string;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
};

export type AgentRunAttemptRecord = {
  attempt: number;
  startedAt: number;
  finishedAt?: number;
  status: AgentRunStatus;
  errorCode?: string;
  errorMessage?: string;
};

export type AgentRunError = {
  code: string;
  message: string;
  step?: AgentRunStepId;
  path?: string;
  hint?: string;
  retryable?: boolean;
  details?: Record<string, unknown>;
};

export type AgentRunEventType =
  | "run.started"
  | "tool.started"
  | "tool.completed"
  | "tool.failed"
  | "run.completed"
  | "heartbeat"
  | "error";

export type AgentRunEvent = {
  seq: number;
  type: AgentRunEventType;
  at: number;
  data: Record<string, unknown>;
};

export type AgentRunIdempotencyAction = "create" | "reuse" | "retry" | "conflict";

export type AgentRunIdempotencyDecision = {
  action: AgentRunIdempotencyAction;
  code?: "RUN_IDEMPOTENCY_CONFLICT" | "RUN_RETRY_STATE_CONFLICT";
  message?: string;
};

export type AgentGatewayErrorCode =
  | "AUTH_TOKEN_INVALID"
  | "AUTH_TOKEN_EXPIRED"
  | "AUTH_TOKEN_REVOKED"
  | "AUTH_CLIENT_REVOKED"
  | "AUTH_SCOPE_DENIED"
  | "AUTH_PRINCIPAL_DENIED"
  | "RUN_IDEMPOTENCY_KEY_INVALID"
  | "RUN_IDEMPOTENCY_CONFLICT"
  | "RUN_RETRY_STATE_CONFLICT"
  | "RUN_NOT_FOUND"
  | "APP_NOT_FOUND"
  | "RUN_CANCELLED"
  | "RUN_ACTIVE_CONFLICT"
  | "RUN_STATE_INVALID"
  | "PLAN_SCHEMA_INVALID"
  | "PLAN_UNKNOWN_FIELD"
  | "PLAN_KEY_INVALID"
  | "PLAN_KEY_DUPLICATE"
  | "PLAN_NAME_DUPLICATE"
  | "PLAN_WIDGET_UNKNOWN"
  | "PLAN_WIDGET_UNSUPPORTED"
  | "PLAN_WIDGET_REQUIREMENT_MISSING"
  | "PLAN_WIDGET_OPTION_UNSUPPORTED"
  | "PLAN_WIDGET_CHILDREN_UNSUPPORTED"
  | "PLAN_REF_MISSING"
  | "PLAN_REF_AMBIGUOUS"
  | "PLAN_FORMULA_INVALID"
  | "PLAN_FORMULA_CROSS_FORM_UNSUPPORTED"
  | "PLAN_FORMULA_TITLE_MISMATCH"
  | "PLAN_VIEW_SEMANTIC_INVALID"
  | "PLAN_PAGE_TYPOGRAPHY_MISMATCH"
  | "PLAN_PAGE_BLOCKS_EMPTY"
  | "PLAN_FLOW_UNSUPPORTED"
  | "PLAN_FLOW_NODE_UNSUPPORTED"
  | "PLAN_FLOW_NODE_REQUIREMENT_MISSING"
  | "PLAN_FLOW_TRIGGER_CONFLICT"
  | "PLAN_FLOW_BRANCH_INVALID"
  | "PLAN_FLOW_CONDITION_INVALID"
  | "PLAN_DASHBOARD_BLOCK_MANUALLY_MODIFIED"
  | "ORG_ROLE_NOT_FOUND"
  | "ORG_DEPARTMENT_NOT_FOUND"
  | "ORG_USER_NOT_FOUND"
  | "ORG_SEARCH_QUERY_REQUIRED"
  | "APPLY_SIGN_CONFLICT"
  | "UPDATE_BASELINE_MISSING"
  | "UPDATE_TARGET_INVALID"
  | "UPDATE_SCOPE_UNSUPPORTED"
  | "UPDATE_NO_CHANGES"
  | "UPDATE_FIELD_UNSAFE"
  | "UPDATE_FIELD_STRUCTURE_MISSING"
  | "UPDATE_PREVIEW_REQUIRED"
  | "UPDATE_PREVIEW_EXPIRED"
  | "APP_PREVIEW_INVALID"
  | "APP_PREVIEW_EXPIRED"
  | "APP_PREVIEW_PAGE_NOT_FOUND"
  | "PREVIEW_STALE"
  | "UPDATE_META_CONFLICT"
  | "APPLY_WRITE_FAILED"
  | "APPLY_BUILD_STATE_CONFLICT"
  | "LIMIT_TOO_MANY_FORMS"
  | "LIMIT_TOO_MANY_FIELDS"
  | "LIMIT_TOO_MANY_FLOWS"
  | "LIMIT_PLAN_TOO_LARGE"
  | "EMP_ACCESS_DISABLED"
  | "EMP_WRITE_DISABLED"
  | "BUILD_SCOPE_REQUIRED"
  | "APP_EDIT_DENIED"
  | "APP_MANAGE_DENIED"
  | "TASK_DECISION_DENIED"
  | "TASK_NOT_FOUND"
  | "OPERATION_NOT_SUPPORTED"
  | "AGENT_DAEMON_UNAVAILABLE"
  | "AGENT_QUOTA_EXCEEDED"
  | "OPERATION_CONFIRM_REQUIRED"
  | "CONFIG_INVALID"
  | "APPROVAL_MODE_INVALID"
  | "APPROVAL_MODE_DENIED"
  | "WRITE_SCOPE_REQUIRED"
  | "WRITE_APP_SCOPE_INVALID"
  | "WRITE_RISK_DENIED"
  | "WRITE_PAYLOAD_INVALID"
  | "WRITE_IDEMPOTENCY_KEY_INVALID"
  | "WRITE_IDEMPOTENCY_CONFLICT"
  | "WRITE_PROPOSAL_NOT_FOUND"
  | "WRITE_PROPOSAL_EXPIRED"
  | "WRITE_PROPOSAL_STATE_INVALID"
  | "WRITE_EXECUTION_CONFLICT"
  | "WRITE_RATE_LIMITED"
  | "WRITE_FIELD_NOT_ALLOWED"
  | "WRITE_TARGET_NOT_FOUND"
  | "WRITE_FLOW_INVALID"
  | "WRITE_CONFIRM_REQUIRED"
  | "WRITE_VERIFY_FAILED"
  | "WRITE_PERMISSION_DENIED"
  | "BATCH_LIMIT_EXCEEDED"
  | "UNDO_UNAVAILABLE"
  | "SESSION_REQUIRED"
  | "SESSION_EXPIRED"
  | "SESSION_REVOKED"
  | "GRANT_REQUIRED"
  | "GRANT_EXPIRED"
  | "GRANT_REVOKED"
  | "GRANT_APP_DENIED"
  | "GRANT_TOOL_DENIED"
  | "GRANT_TTL_INVALID"
  | "RESOURCE_NOT_ACCESSIBLE"
  | "SOURCE_NOT_ALLOWED"
  | "FIELD_NOT_READABLE"
  | "DATA_SCOPE_EMPTY"
  | "ACCOUNT_CONTEXT_MISSING"
  | "PERMISSION_CHANGED"
  | "READ_TIMEOUT"
  | "READ_RESULT_TRUNCATED"
  | "VIEW_ACCESS_DENIED"
  | "PRINT_TEMPLATE_NOT_FOUND"
  | "PRINT_TEMPLATE_UNSUPPORTED"
  | "PRINT_RENDER_FAILED"
  | "TEMP_FILE_NOT_FOUND"
  | "RUN_EVENTS_UNAVAILABLE"
  | "AMBIGUOUS_REFERENCE"
  | "RUNTIME_VERIFY_FAILED"
  | "RUNTIME_VERIFY_BLOCKED"
  | "FLOW_TARGET_INVALID"
  | "FLOW_NOT_DESIGNING"
  | "FLOW_DEFERRED_CONFIG"
  | "FLOW_TRIGGER_UNBOUND"
  | "FLOW_OWNER_EMPTY"
  | "FLOW_RUNTIME_NOT_READY"
  | "FLOW_ACTIVE_RUN"
  | "APP_VERSION_NOT_FOUND"
  | "APP_VERSION_INVALID"
  | "AGENT_PERMIT_INVALID"
  | "AGENT_PERMIT_EXPIRED"
  | "AGENT_PERMIT_MISMATCH"
  | "AGENT_PERMIT_REPLAYED"
  | "AGENT_PERMIT_VERIFIER_UNAVAILABLE";

export type AgentAuditResultStatus = "success" | "failed" | "denied";
