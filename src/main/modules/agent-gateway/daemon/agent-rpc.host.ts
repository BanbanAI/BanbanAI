import { Injectable, Logger, type Type } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import type { Account } from "@common/types/account";
import type { AgentGatewayRole, AgentGatewayScope } from "@common/types/agentGateway";
import { AgentAdminService } from "../agent-admin.service";
import { AgentAppBuilderService } from "../agent-app-builder.service";
import { AgentAppPermissionService } from "../agent-app-permission.service";
import { AgentAppRegistryService } from "../agent-app-registry.service";
import { AgentAppRuntimeVerifierService } from "../agent-app-runtime-verifier.service";
import { AgentAuditService } from "../agent-audit.service";
import { AgentEmployeeAccessService } from "../agent-employee-access.service";
import { AgentFileService } from "../agent-file.service";
import { AgentGatewayError } from "../agent-gateway.error";
import { AgentGrantService } from "../agent-grant.service";
import { AgentReadCapabilityService } from "../agent-read-capability.service";
import { AgentRecordInsightService } from "../agent-record-insight.service";
import { AgentRunService } from "../agent-run.service";
import { AgentSessionService } from "../agent-session.service";
import { AgentViewReadService } from "../agent-view-read.service";
import { AgentWriteCapabilityService } from "../agent-write-capability.service";
import { OrganizeCacheService } from "../../workbench/organize-cache.service";
import { AGENT_DAEMON_HOST_METHODS } from "./agent-daemon.host-methods";

const SERVICE_CLASSES: Record<string, Type<unknown>> = {
  builder: AgentAppBuilderService,
  runtimeVerifier: AgentAppRuntimeVerifierService,
  auditService: AgentAuditService,
  organizeCache: OrganizeCacheService,
  readCapability: AgentReadCapabilityService,
  runService: AgentRunService,
  writeCapability: AgentWriteCapabilityService,
  employeeAccess: AgentEmployeeAccessService,
  appPermission: AgentAppPermissionService,
  appRegistry: AgentAppRegistryService,
  recordInsight: AgentRecordInsightService,
  viewRead: AgentViewReadService,
  adminService: AgentAdminService,
  fileService: AgentFileService,
  sessionService: AgentSessionService,
  grantService: AgentGrantService,
};

@Injectable()
export class AgentRpcHost {
  private readonly logger = new Logger("AgentRpcHost");
  private readonly instances = new Map<string, unknown>();

  constructor(private readonly moduleRef: ModuleRef) {}

  async call(service: string, method: string, args: unknown[]): Promise<unknown> {
    const allowed = Object.prototype.hasOwnProperty.call(AGENT_DAEMON_HOST_METHODS, service)
      ? AGENT_DAEMON_HOST_METHODS[service]
      : undefined;
    if (!allowed || !allowed.includes(method)) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `Agent 进程请求了未授权的宿主方法：${service}.${method}`);
    }
    const argv = Array.isArray(args) ? args : [];
    if (service === "employeeAccess" && method === "loadEligibleAccountSnapshot") {
      const employeeAccess = this.getInstance("employeeAccess") as AgentEmployeeAccessService;
      const account = await employeeAccess.loadEligibleAccount(String(argv[0] || ""));
      return { account, flags: this.buildAccountFlags(employeeAccess, account) };
    }
    if (service === "employeeAccess" && method === "resolveRole") {
      const employeeAccess = this.getInstance("employeeAccess") as AgentEmployeeAccessService;
      const result = await employeeAccess.resolveRole(
        String(argv[0] || ""),
        (Array.isArray(argv[1]) ? argv[1] : []) as AgentGatewayScope[],
      );
      return { ...result, flags: this.buildAccountFlags(employeeAccess, result.account) };
    }
    if (service === "runService" && method === "completeReadRun") {
      const runService = this.getInstance("runService") as AgentRunService;
      const runRef = argv[0] as { id?: unknown } | undefined;
      const runId = runRef && typeof runRef.id === "string" ? runRef.id : "";
      const managedRun = runId ? await runService.getRun(runId) : null;
      if (!managedRun) {
        throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", "运行记录不可用。", {
          details: { runId },
        });
      }
      return await runService.completeReadRun(managedRun, argv[1] as never);
    }
    const instance = this.getInstance(service);
    const target = (instance as Record<string, unknown>)[method];
    if (typeof target !== "function") {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `宿主服务缺少方法：${service}.${method}`);
    }
    return await (target as (...callArgs: unknown[]) => unknown).apply(instance, argv);
  }

  private buildAccountFlags(employeeAccess: AgentEmployeeAccessService, account: Account) {
    return {
      isWriteEnabled: employeeAccess.isWriteEnabled(account),
      isBuildEnabled: employeeAccess.isBuildEnabled(account),
      isTaskActionsEnabled: employeeAccess.isTaskActionsEnabled(account),
    };
  }

  private getInstance(service: string): unknown {
    const cached = this.instances.get(service);
    if (cached) return cached;
    const ctor = SERVICE_CLASSES[service];
    if (!ctor) {
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `未知的宿主服务：${service}`);
    }
    let instance: unknown;
    try {
      instance = this.moduleRef.get(ctor, { strict: false });
    } catch (error) {
      this.logger.warn(`resolve host service failed: ${service}`, error);
      throw new AgentGatewayError("AGENT_DAEMON_UNAVAILABLE", `宿主服务不可用：${service}`);
    }
    this.instances.set(service, instance);
    return instance;
  }
}