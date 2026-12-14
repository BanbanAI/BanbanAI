import { AGENT_GATEWAY_GRANTABLE_TOOL_OPTIONS } from '@common/utils/agentGatewayToolCatalog';

export type AgentToolOption = { name: string; label: string };

const TOOL_LABEL_KEYS: Record<string, string> = {
  search_apps: 'workbenchHomeAgentAuthorization.toolSearchApps',
  get_app_memory: 'workbenchHomeAgentAuthorization.toolGetAppMemory',
  read_app_data: 'workbenchHomeAgentAuthorization.toolReadAppData',
  get_record_history: 'workbenchHomeAgentAuthorization.toolGetRecordHistory',
  get_flow_records: 'workbenchHomeAgentAuthorization.toolGetFlowRecords',
  read_view_data: 'workbenchHomeAgentAuthorization.toolReadViewData',
  get_attachment: 'workbenchHomeAgentAuthorization.toolGetAttachment',
  export_records_excel: 'workbenchHomeAgentAuthorization.toolExportRecordsExcel',
  list_tasks: 'workbenchHomeAgentAuthorization.toolListTasks',
  get_task: 'workbenchHomeAgentAuthorization.toolGetTask',
  list_flow_entrypoints: 'workbenchHomeAgentAuthorization.toolListFlowEntrypoints',
  propose_task_decision: 'workbenchHomeAgentAuthorization.toolProposeTaskDecision',
};

export const AGENT_TOOL_OPTIONS: AgentToolOption[] = AGENT_GATEWAY_GRANTABLE_TOOL_OPTIONS.map(tool => ({
  name: tool.name,
  label: TOOL_LABEL_KEYS[tool.name] || tool.name,
}));

export const AGENT_WRITE_TOOL_OPTIONS: AgentToolOption[] = [
  { name: 'propose_write', label: 'workbenchHomeAgentAuthorization.toolProposeWrite' },
  { name: 'get_write_proposal', label: 'workbenchHomeAgentAuthorization.toolGetWriteProposal' },
];

export const AGENT_TOOL_GROUPS = [
  {
    label: 'workbenchHomeAgentAuthorization.toolGroupFindApps',
    tools: ['search_apps', 'get_app_memory'],
  },
  {
    label: 'workbenchHomeAgentAuthorization.toolGroupReadData',
    tools: [
      'read_app_data',
      'get_record_history',
      'get_flow_records',
      'read_view_data',
      'get_attachment',
      'export_records_excel',
    ],
  },
  {
    label: 'workbenchHomeAgentAuthorization.toolGroupTasks',
    tools: ['list_tasks', 'get_task', 'list_flow_entrypoints', 'propose_task_decision'],
  },
];

export const AGENT_TOOL_LABEL_MAP: Record<string, string> = [
  ...AGENT_TOOL_OPTIONS,
  ...AGENT_WRITE_TOOL_OPTIONS,
].reduce<Record<string, string>>((map, tool) => {
  map[tool.name] = tool.label;
  return map;
}, {});
