import { Injectable } from "@nestjs/common";
import { AnyEntity, EntityManager, EntityName } from "@mikro-orm/core";
import {
  AgentAppBinding,
  AgentAudit,
  AgentAuthorizationCode,
  AgentClient,
  AgentDelegationGrant,
  AgentRun,
  AgentSession,
  AgentToken,
  AgentWriteProposal,
} from "./entities";

export type AgentGatewayAgentDataCounts = {
  clients: number;
  sessions: number;
  grants: number;
  tokens: number;
  authorizationCodes: number;
  runs: number;
  audits: number;
  appBindings: number;
  writeProposals: number;
  total: number;
};

export type AgentGatewayAuditLogCounts = {
  login: number;
  org: number;
  app: number;
  total: number;
};

export type AgentGatewayTestDataPreview = {
  agent: AgentGatewayAgentDataCounts;
  auditLogs: AgentGatewayAuditLogCounts;
  total: number;
};

export type AgentGatewayTestDataBackup = {
  format: "agent-gateway-test-data-backup";
  version: 1;
  exportedAt: number;
  agent: Record<string, Array<Record<string, unknown>>>;
  auditLogs: Array<Record<string, unknown>>;
};

export type AgentGatewayTestDataResetResult = AgentGatewayTestDataPreview & {
  clearedAt: number;
};


const AGENT_TABLE_CLEAR_ORDER: EntityName<AnyEntity>[] = [
  AgentAudit,
  AgentRun,
  AgentWriteProposal,
  AgentToken,
  AgentAuthorizationCode,
  AgentSession,
  AgentDelegationGrant,
  AgentAppBinding,
  AgentClient,
];

@Injectable()
export class AgentGatewayTestDataService {
  constructor(private readonly entityManager: EntityManager) {}

  private repository(entity: EntityName<AnyEntity>) {
    return this.entityManager.getRepository(entity);
  }

  async preview(): Promise<AgentGatewayTestDataPreview> {
    const [
      clients,
      sessions,
      grants,
      tokens,
      authorizationCodes,
      runs,
      audits,
      appBindings,
      writeProposals,
      login,
      org,
      app,
    ] = await Promise.all([
      this.repository(AgentClient).count({}),
      this.repository(AgentSession).count({}),
      this.repository(AgentDelegationGrant).count({}),
      this.repository(AgentToken).count({}),
      this.repository(AgentAuthorizationCode).count({}),
      this.repository(AgentRun).count({}),
      this.repository(AgentAudit).count({}),
      this.repository(AgentAppBinding).count({}),
      this.repository(AgentWriteProposal).count({}),
      0,
      0,
      0,
    ]);

    const agentTotal = clients + sessions + grants + tokens + authorizationCodes
      + runs + audits + appBindings + writeProposals;
    const auditLogTotal = login + org + app;

    return {
      agent: {
        clients,
        sessions,
        grants,
        tokens,
        authorizationCodes,
        runs,
        audits,
        appBindings,
        writeProposals,
        total: agentTotal,
      },
      auditLogs: { login, org, app, total: auditLogTotal },
      total: agentTotal + auditLogTotal,
    };
  }

  
  async backup(): Promise<AgentGatewayTestDataBackup> {
    const [clients, sessions, grants, tokens, authorizationCodes, runs, audits, appBindings, writeProposals]
      = await Promise.all([
        this.exportTable(AgentClient),
        this.exportTable(AgentSession),
        this.exportTable(AgentDelegationGrant),
        this.exportTable(AgentToken),
        this.exportTable(AgentAuthorizationCode),
        this.exportTable(AgentRun),
        this.exportTable(AgentAudit),
        this.exportTable(AgentAppBinding),
        this.exportTable(AgentWriteProposal),
      ]);

    return {
      format: "agent-gateway-test-data-backup",
      version: 1,
      exportedAt: Date.now(),
      agent: {
        agent_client: clients,
        agent_session: sessions,
        agent_delegation_grant: grants,
        agent_token: tokens,
        agent_authorization_code: authorizationCodes,
        agent_run: runs,
        agent_audit: audits,
        agent_app_binding: appBindings,
        agent_write_proposal: writeProposals,
      },
      auditLogs: [],
    };
  }

  async reset(): Promise<AgentGatewayTestDataResetResult> {
    const preview = await this.preview();
    await this.entityManager.transactional(async em => {
      for (const entity of AGENT_TABLE_CLEAR_ORDER) {
        await em.getRepository(entity).nativeDelete({});
      }
    });
    return { ...preview, clearedAt: Date.now() };
  }

  private async exportTable(entity: EntityName<AnyEntity>): Promise<Array<Record<string, unknown>>> {
    const rows = await this.repository(entity).find({});
    return rows.map(row => ({ ...row }));
  }
}
