import { Inject, Injectable } from "@nestjs/common";
import { isSystemAdminAccount, type Account } from "@common/types/account";
import { ProjectService } from "../project/project.services";
import {
  AGENT_GATEWAY_ACCOUNT_LOADER,
  type AgentGatewayAccountLoader,
} from "./agent-account-loader";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayError } from "./agent-gateway.error";


@Injectable()
export class AgentAppPermissionService {
  constructor(
    @Inject(AGENT_GATEWAY_ACCOUNT_LOADER)
    private readonly accountLoader: AgentGatewayAccountLoader,
    private readonly projectService: ProjectService,
    private readonly configService: AgentGatewayConfigService,
  ) {}

  async assertCanCreateApp(accountId: string): Promise<Account> {
    const account = await this.loadEligibleAccount(accountId);
    if (!isSystemAdminAccount(account)) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "只有系统管理员可以创建应用。");
    }
    return account;
  }

  async assertCanEditApp(accountId: string, appId: string): Promise<void> {
    const account = await this.loadEligibleAccount(accountId);
    if (isSystemAdminAccount(account)) return;
    const config = this.configService.get();
    if (!config.employeeAccessEnabled || !config.agentEmployeeBuildEnabled) {
      throw new AgentGatewayError("BUILD_SCOPE_REQUIRED", "当前部署未开启成员应用构建。");
    }
    const editable = await this.projectService
      .canWriteNocodeByAccount(appId, account)
      .catch(() => false);
    if (!editable) {
      throw new AgentGatewayError("APP_EDIT_DENIED", "当前账号没有该应用的编辑权限。", {
        details: { appId },
      });
    }
  }

  
  async assertCanManageApp(accountId: string, appId: string): Promise<void> {
    try {
      await this.assertCanEditApp(accountId, appId);
    } catch (error) {
      if (error instanceof AgentGatewayError
        && (error.code === "APP_EDIT_DENIED" || error.code === "BUILD_SCOPE_REQUIRED")) {
        throw new AgentGatewayError("APP_MANAGE_DENIED", "当前账号没有该应用的权限管理能力。", {
          details: { appId },
        });
      }
      throw error;
    }
  }

  private async loadEligibleAccount(accountId: string): Promise<Account> {
    let account: Account;
    try {
      account = await this.accountLoader.loadAccount(String(accountId || "").trim());
    } catch {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号不可用。");
    }
    if (account.resigned || account.disabled) {
      throw new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "授权账号已离职或已禁用。");
    }
    return account;
  }

  
  async listSelectableApps(accountId: string): Promise<Array<{ id: string; name: string }>> {
    const account = await this.loadEligibleAccount(accountId);
    const summaries = await this.projectService
      .getShareNocodeSummariesByAccount(account)
      .catch(() => []);
    return summaries
      .map(item => ({
        id: String(item?.meta?.id || "").trim(),
        name: String(item?.meta?.name || item?.meta?.id || "").trim(),
      }))
      .filter(item => item.id)
      .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  }
}
