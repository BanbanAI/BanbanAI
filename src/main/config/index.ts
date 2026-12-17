

import { readFileSync, writeFileSync } from "fs";
import JSON5 from "json5";

export type AgentGatewayConfig = {
  enabled?: boolean;
  mcpPort?: number;
  employeeAccessEnabled?: boolean;
  employeeWriteEnabled?: boolean;
  agentApprovalModesEnabled?: boolean;
  agentMaxApprovalMode?: "ask" | "auto" | "full";
  agentEmployeeBuildEnabled?: boolean;
  agentTaskActionsEnabled?: boolean;
  accessTokenTtlMinutes?: number;
  refreshTokenTtlDays?: number;
  maxConcurrentRuns?: number;
  failedAppRetentionDays?: number;
  grantTtlDays?: number;
  maxGrantTtlDays?: number;
  writeProposalTtlMinutes?: number;
  maxWriteProposalsPerHour?: number;
  maxRowsPerRead?: number;
  maxTargetsPerBatch?: number;
  maxBatchWriteRecords?: number;
  maxRequestsPerMinute?: number;
  maxConcurrentReads?: number;
  readTimeoutMs?: number;
  eventHeartbeatSeconds?: number;
};

type Config = {
  /** 服务监听端口 */
  listen?: number,
  hostname?: string,
  baseURL?: string,
  agentGateway?: AgentGatewayConfig,
  protocol?: "http" | "https",
  /** 服务证书配置，若无，则使用http协议 */
  cert?: {
    key: string,
    cert: string, 
    ca?: string,
  },
  /** 数据库配置，若无，则使用内嵌数据库 */
  db?: {
    type: "mysql",
    host: string,
    port: number,
    name: string,
    password: string,
    dbName: string
  } |  {
    type: "mongo",
    clientUrl: string,  //mongodb://mongoadmin:123456@localhost:27017/publish?authSource=admin
  }
  adminPass: string,
}

let _config: Partial<Config> = {};
const mergeConfigText = (text: string) => {
  const parsed = JSON5.parse(text);
  for (const key of Object.keys(_config)) {
    delete (_config as Record<string, unknown>)[key];
  }
  Object.assign(_config, parsed);
};
export const readConfig = () => {
  try {
    mergeConfigText(readFileSync("config.jsonc", "utf8"));
  } catch (err){
    try {
      mergeConfigText(readFileSync("config.json", "utf8"));
    } catch (err) {
      //ignored
    }
  }
  return _config;
};
readConfig();

export const serverConfig = _config;

export const updateConfig = async (key: string, value: any) => {
  if (!_config) return false;
  _config[key] = value;
  await writeFileSync("config.json", JSON.stringify(_config, null, 2), "utf8");
  return true;
};
