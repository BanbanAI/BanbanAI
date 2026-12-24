
export const AGENT_OPERATION_TOOL_LABELS: Record<string, string> = {
  get_capabilities: 'workbenchHomeAgentAuthorization.toolGetCapabilities',
  validate_app_plan: 'workbenchHomeAgentAuthorization.toolValidateAppPlan',
  create_app: 'workbenchHomeAgentAuthorization.toolCreateApp',
  update_app: 'workbenchHomeAgentAuthorization.toolUpdateApp',
  validate_app_runtime: 'workbenchHomeAgentAuthorization.toolValidateAppRuntime',
  activate_flow: 'workbenchHomeAgentAuthorization.toolActivateFlow',
  get_run_status: 'workbenchHomeAgentAuthorization.toolGetRunStatus',
  get_app_summary: 'workbenchHomeAgentAuthorization.toolGetAppSummary',
  get_app_preview: 'workbenchHomeAgentAuthorization.toolGetAppPreview',
  get_app_versions: 'workbenchHomeAgentAuthorization.toolGetAppVersions',
  rollback_app: 'workbenchHomeAgentAuthorization.toolRollbackApp',
  get_app_settings: 'workbenchHomeAgentAuthorization.toolGetAppSettings',
  list_deleted_apps: 'workbenchHomeAgentAuthorization.toolListDeletedApps',
  list_app_groups: 'workbenchHomeAgentAuthorization.toolListAppGroups',
  list_print_templates: 'workbenchHomeAgentAuthorization.toolListPrintTemplates',
  render_print_pdf: 'workbenchHomeAgentAuthorization.toolRenderPrintPdf',
  export_app_package: 'workbenchHomeAgentAuthorization.toolExportAppPackage',
  import_app_package: 'workbenchHomeAgentAuthorization.toolImportAppPackage',
  search_apps: 'workbenchHomeAgentAuthorization.toolSearchApps',
  get_app_memory: 'workbenchHomeAgentAuthorization.toolGetAppMemory',
  read_app_data: 'workbenchHomeAgentAuthorization.toolReadAppData',
  get_record_history: 'workbenchHomeAgentAuthorization.toolGetRecordHistory',
  get_flow_records: 'workbenchHomeAgentAuthorization.toolGetFlowRecords',
  read_view_data: 'workbenchHomeAgentAuthorization.toolReadViewData',
  get_attachment: 'workbenchHomeAgentAuthorization.toolGetAttachment',
  upload_attachment: 'workbenchHomeAgentAuthorization.toolUploadAttachment',
  export_records_excel: 'workbenchHomeAgentAuthorization.toolExportRecordsExcel',
  import_records_excel: 'workbenchHomeAgentAuthorization.toolImportRecordsExcel',
  get_write_proposal: 'workbenchHomeAgentAuthorization.toolGetWriteProposal',
  list_tasks: 'workbenchHomeAgentAuthorization.toolListTasks',
  get_task: 'workbenchHomeAgentAuthorization.toolGetTask',
  list_flow_entrypoints: 'workbenchHomeAgentAuthorization.toolListFlowEntrypoints',
  propose_task_decision: 'workbenchHomeAgentAuthorization.toolProposeTaskDecision',
  search_org_members: 'workbenchHomeAgentAuthorization.toolSearchOrgMembers',
  get_org_structure: 'workbenchHomeAgentAuthorization.toolGetOrgStructure',
  get_audit_logs: 'workbenchHomeAgentAuthorization.toolGetAuditLogs',
  export_audit_logs: 'workbenchHomeAgentAuthorization.toolExportAuditLogs',
};

export const AGENT_OPERATION_ACTION_LABELS: Record<string, string> = {
  create_draft: 'workbenchHomeAgentWriteConfirmations.actionCreateDraft',
  create_record: 'workbenchHomeAgentWriteConfirmations.actionCreateRecord',
  update_record: 'workbenchHomeAgentWriteConfirmations.actionUpdateRecord',
  restore_records: 'workbenchHomeAgentWriteConfirmations.actionRestoreRecords',
  batch_update_records: 'workbenchHomeAgentWriteConfirmations.actionBatchUpdateRecords',
  import_records: 'workbenchHomeAgentWriteConfirmations.actionImportRecords',
  update_app: 'workbenchHomeAgentWriteConfirmations.actionUpdateApp',
  activate_flow: 'workbenchHomeAgentWriteConfirmations.actionActivateFlow',
  rollback_app: 'workbenchHomeAgentWriteConfirmations.actionRollbackApp',
  update_permissions: 'workbenchHomeAgentWriteConfirmations.actionUpdatePermissions',
  publish_internal: 'workbenchHomeAgentWriteConfirmations.actionPublishInternal',
  publish_public: 'workbenchHomeAgentWriteConfirmations.actionPublishPublic',
  unpublish_public: 'workbenchHomeAgentWriteConfirmations.actionUnpublishPublic',
  create_row_share: 'workbenchHomeAgentWriteConfirmations.actionCreateRowShare',
  update_row_share: 'workbenchHomeAgentWriteConfirmations.actionUpdateRowShare',
  publish_public_query: 'workbenchHomeAgentWriteConfirmations.actionPublishPublicQuery',
  unpublish_public_query: 'workbenchHomeAgentWriteConfirmations.actionUnpublishPublicQuery',
  delete_form: 'workbenchHomeAgentWriteConfirmations.actionDeleteForm',
  delete_page: 'workbenchHomeAgentWriteConfirmations.actionDeletePage',
  task_decide: 'workbenchHomeAgentWriteConfirmations.actionTaskDecide',
  render_print: 'workbenchHomeAgentWriteConfirmations.actionRenderPrint',
  delete_app: 'workbenchHomeAgentWriteConfirmations.actionDeleteApp',
  restore_app: 'workbenchHomeAgentWriteConfirmations.actionRestoreApp',
  copy_app: 'workbenchHomeAgentWriteConfirmations.actionCopyApp',
  import_app: 'workbenchHomeAgentWriteConfirmations.actionImportApp',
  create_group: 'workbenchHomeAgentWriteConfirmations.actionCreateGroup',
  rename_group: 'workbenchHomeAgentWriteConfirmations.actionRenameGroup',
  delete_group: 'workbenchHomeAgentWriteConfirmations.actionDeleteGroup',
  move_apps_to_group: 'workbenchHomeAgentWriteConfirmations.actionMoveAppsToGroup',
  remove_apps_from_group: 'workbenchHomeAgentWriteConfirmations.actionRemoveAppsFromGroup',
  sort_groups: 'workbenchHomeAgentWriteConfirmations.actionSortGroups',
  sort_apps: 'workbenchHomeAgentWriteConfirmations.actionSortApps',
  add_member: 'workbenchHomeAgentWriteConfirmations.actionAddMember',
  update_member: 'workbenchHomeAgentWriteConfirmations.actionUpdateMember',
  set_member_disabled: 'workbenchHomeAgentWriteConfirmations.actionSetMemberDisabled',
  remove_member: 'workbenchHomeAgentWriteConfirmations.actionRemoveMember',
  import_members: 'workbenchHomeAgentWriteConfirmations.actionImportMembers',
  add_member_to_department: 'workbenchHomeAgentWriteConfirmations.actionAddMemberToDepartment',
  add_member_to_role: 'workbenchHomeAgentWriteConfirmations.actionAddMemberToRole',
  add_department: 'workbenchHomeAgentWriteConfirmations.actionAddDepartment',
  update_department: 'workbenchHomeAgentWriteConfirmations.actionUpdateDepartment',
  remove_department: 'workbenchHomeAgentWriteConfirmations.actionRemoveDepartment',
  update_department_parent: 'workbenchHomeAgentWriteConfirmations.actionUpdateDepartmentParent',
  set_department_managers: 'workbenchHomeAgentWriteConfirmations.actionSetDepartmentManagers',
  add_role: 'workbenchHomeAgentWriteConfirmations.actionAddRole',
  update_role: 'workbenchHomeAgentWriteConfirmations.actionUpdateRole',
  remove_role: 'workbenchHomeAgentWriteConfirmations.actionRemoveRole',
  grant_admin: 'workbenchHomeAgentWriteConfirmations.actionGrantAdmin',
  revoke_admin: 'workbenchHomeAgentWriteConfirmations.actionRevokeAdmin',
};


const AGENT_OPERATION_ACTION_OVERRIDES: Record<string, string> = {
  delete_records: 'workbenchHomeAgentOperation.deleteRecords',
};

export const resolveAgentOperationLabelKey = (
  toolName?: string,
  action?: unknown,
): string | null => {
  const normalizedAction = typeof action === 'string' ? action.trim() : '';
  if (normalizedAction) {
    const override = AGENT_OPERATION_ACTION_OVERRIDES[normalizedAction];
    if (override) return override;
    const key = AGENT_OPERATION_ACTION_LABELS[normalizedAction];
    if (key) return key;
  }
  return toolName ? (AGENT_OPERATION_TOOL_LABELS[toolName] || null) : null;
};
