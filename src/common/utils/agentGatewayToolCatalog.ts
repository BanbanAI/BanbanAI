import {
  AGENT_GATEWAY_DATA_TOOL,
  AGENT_GATEWAY_TASK_TOOL,
  type AgentGatewayGrantableToolName,
} from "@common/types/agentGateway";

export type AgentGatewayGrantableToolOption = {
  name: AgentGatewayGrantableToolName;
  label: string;
};


export const AGENT_GATEWAY_GRANTABLE_TOOL_OPTIONS: AgentGatewayGrantableToolOption[] = [
  { name: AGENT_GATEWAY_DATA_TOOL.SEARCH_APPS, label: "查找应用" },
  { name: AGENT_GATEWAY_DATA_TOOL.GET_APP_MEMORY, label: "分析应用结构" },
  { name: AGENT_GATEWAY_DATA_TOOL.READ_APP_DATA, label: "查看应用数据" },
  { name: AGENT_GATEWAY_DATA_TOOL.GET_RECORD_HISTORY, label: "查看数据修改记录" },
  { name: AGENT_GATEWAY_DATA_TOOL.GET_FLOW_RECORDS, label: "查看审批记录" },
  { name: AGENT_GATEWAY_DATA_TOOL.READ_VIEW_DATA, label: "查看页面数据" },
  { name: AGENT_GATEWAY_DATA_TOOL.GET_ATTACHMENT, label: "获取附件" },
  { name: AGENT_GATEWAY_DATA_TOOL.EXPORT_RECORDS_EXCEL, label: "导出为 Excel" },
  { name: AGENT_GATEWAY_TASK_TOOL.LIST_TASKS, label: "查看待办" },
  { name: AGENT_GATEWAY_TASK_TOOL.GET_TASK, label: "查看待办详情" },
  { name: AGENT_GATEWAY_TASK_TOOL.LIST_FLOW_ENTRYPOINTS, label: "查看可发起的流程" },
  { name: AGENT_GATEWAY_TASK_TOOL.PROPOSE_TASK_DECISION, label: "处理待办" },
];
