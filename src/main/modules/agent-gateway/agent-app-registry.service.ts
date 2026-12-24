import { Injectable } from "@nestjs/common";
import { isSystemAdminAccount } from "@common/types/account";
import type { AgentGatewayRequestContext } from "@common/types/agentGateway";
import { ProjectService } from "@main/modules/project/project.services";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentGatewayError } from "./agent-gateway.error";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const normalizeText = (value: unknown): string => (
  typeof value === "string" ? value.trim() : ""
);

const normalizeLimit = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), MAX_LIMIT);
};

const normalizeOffset = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.floor(parsed);
};

@Injectable()
export class AgentAppRegistryService {
  constructor(
    private readonly projectService: ProjectService,
    private readonly employeeAccess: AgentEmployeeAccessService,
  ) {}

  async listDeletedApps(
    context: AgentGatewayRequestContext,
    input: Record<string, unknown>,
  ) {
    const account = await this.employeeAccess.loadEligibleAccount(
      normalizeText(context.principalAccountId),
    );
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("AUTH_SCOPE_DENIED", "只有系统管理员可以查看应用回收站。");
    }
    const limit = normalizeLimit(input.limit);
    const offset = normalizeOffset(input.offset);
    const apps = await this.projectService.getNocodesMetas("", true);
    const sorted = [...apps].sort((left, right) => (
      Number(right.deleteTime || 0) - Number(left.deleteTime || 0)
    ));
    return {
      total: sorted.length,
      offset,
      limit,
      apps: sorted.slice(offset, offset + limit).map(app => ({
        appId: app.id,
        name: app.name,
        description: app.description || "",
        groupId: app.groupId || null,
        deleteTime: app.deleteTime || null,
      })),
    };
  }

  async listAppGroups() {
    const groups = await this.projectService.getAllNocodeGroups();
    return {
      groups: groups.map(group => ({
        groupId: group.id,
        name: group.name,
        sort: group.sort,
      })),
    };
  }
}
