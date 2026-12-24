import { Global, Module } from "@nestjs/common";
import { AuthService } from "../auth/auth.service";
import { AiModule } from "../ai/ai.module";
import { AGENT_GATEWAY_ACCOUNT_LOADER } from "./agent-account-loader";
import { AgentAppBuilderService } from "./agent-app-builder.service";
import { AgentAppChangeService } from "./agent-app-change.service";
import { AgentAppPermissionService } from "./agent-app-permission.service";
import { AgentAppPreviewCaptureService } from "./agent-app-preview-capture.service";
import { AgentAppRegistryService } from "./agent-app-registry.service";
import { AgentAppReferenceValueService } from "./agent-app-reference-value.service";
import { AgentAppRuntimeVerifierService } from "./agent-app-runtime-verifier.service";
import { AgentAdminService } from "./agent-admin.service";
import { AgentAuditService } from "./agent-audit.service";
import { AgentClientCleanupService } from "./agent-client-cleanup.service";
import { AgentEmployeeAccessService } from "./agent-employee-access.service";
import { AgentFileService } from "./agent-file.service";
import { AgentReadCapabilityService } from "./agent-read-capability.service";
import { AgentRecordInsightService } from "./agent-record-insight.service";
import { AgentRetentionService } from "./agent-retention.service";
import { AgentRunEventService } from "./agent-run-event.service";
import { AgentRunService } from "./agent-run.service";
import { AgentTokenService } from "./agent-token.service";
import { AgentUsageService } from "./agent-usage.service";
import { AgentWriteCapabilityService } from "./agent-write-capability.service";
import { AgentWriteProposalService } from "./agent-write-proposal.service";
import { AgentGatewayAuthGuard } from "./agent-token.guard";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import { AgentGatewayAdminOrTokenGuard, AgentGatewayUserOrTokenGuard } from "./agent-gateway-admin-or-token.guard";
import { AgentGatewayController } from "./agent-gateway.controller";
import { AgentGatewayTestDataService } from "./agent-gateway-test-data.service";
import { AgentGrantService } from "./agent-grant.service";
import { AgentGrantRenewalService } from "./agent-grant-renewal.service";
import { AgentOAuthService } from "./agent-oauth.service";
import { AgentSessionService } from "./agent-session.service";
import { AgentTaskService } from "./agent-task.service";
import { AgentTempFileService } from "./agent-temp-file.service";
import { AgentViewReadService } from "./agent-view-read.service";
import { AgentPrintService } from "./agent-print.service";
import { AgentMcpController } from "./mcp/agent-mcp.controller";
import { AgentDaemonManager } from "./daemon/agent-daemon.manager";
import { AgentRpcHost } from "./daemon/agent-rpc.host";

@Global()
@Module({
  imports: [AiModule],
  controllers: [
    AgentGatewayController,
    AgentMcpController,
  ],
  providers: [
    {
      provide: AGENT_GATEWAY_ACCOUNT_LOADER,
      useFactory: (authService: AuthService) => ({
        loadAccount: (id: string) => authService.loadAccount(id),
        resolveAccountId: (input: string) => authService.resolveAccountId(input),
      }),
      inject: [AuthService],
    },
    AgentTokenService,
    AgentUsageService,
    AgentSessionService,
    AgentGrantService,
    AgentGrantRenewalService,
    AgentClientCleanupService,
    AgentRetentionService,
    AgentEmployeeAccessService,
    AgentOAuthService,
    AgentRunService,
    AgentRunEventService,
    AgentAuditService,
    AgentGatewayAuthGuard,
    AgentGatewayAdminOrTokenGuard,
    AgentGatewayUserOrTokenGuard,
    AgentAppBuilderService,
    AgentAppChangeService,
    AgentAppPermissionService,
    AgentAppPreviewCaptureService,
    AgentAppReferenceValueService,
    AgentAppRuntimeVerifierService,
    AgentReadCapabilityService,
    AgentRecordInsightService,
    AgentAppRegistryService,
    AgentAdminService,
    AgentGatewayConfigService,
    AgentWriteProposalService,
    AgentWriteCapabilityService,
    AgentTaskService,
    AgentTempFileService,
    AgentViewReadService,
    AgentPrintService,
    AgentFileService,
    AgentGatewayTestDataService,
    AgentDaemonManager,
    AgentRpcHost,
  ],
  exports: [
    AgentTokenService,
    AgentUsageService,
    AgentSessionService,
    AgentGrantService,
    AgentGrantRenewalService,
    AgentEmployeeAccessService,
    AgentOAuthService,
    AgentRunService,
    AgentRunEventService,
    AgentAuditService,
    AgentGatewayAuthGuard,
    AgentGatewayAdminOrTokenGuard,
    AgentGatewayUserOrTokenGuard,
    AgentAppBuilderService,
    AgentAppChangeService,
    AgentAppPermissionService,
    AgentAppPreviewCaptureService,
    AgentAppReferenceValueService,
    AgentAppRuntimeVerifierService,
    AgentReadCapabilityService,
    AgentRecordInsightService,
    AgentAppRegistryService,
    AgentAdminService,
    AgentGatewayConfigService,
    AgentWriteProposalService,
    AgentWriteCapabilityService,
    AgentTaskService,
    AgentTempFileService,
    AgentViewReadService,
    AgentPrintService,
    AgentFileService,
    AgentGatewayTestDataService,
  ],
})
export class AgentGatewayModule {
}
