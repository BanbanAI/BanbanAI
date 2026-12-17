<template>
  <div class="workbench-home-agent-gateway">
    <div class="content">
      <div class="section-header">
        <div>
          <div class="title">{{ $t('workbenchHomeAgentGateway.pageTitle') }}</div>
          <div class="description">{{ $t('workbenchHomeAgentGateway.pageDescription') }}</div>
        </div>
        <el-button :loading="loading" @click="refreshActiveSection">{{ $t('workbenchHomeAgentGateway.refresh') }}</el-button>
      </div>

      <el-tabs v-model="activeSection" class="section-tabs" :before-leave="onSectionBeforeLeave" @tab-change="onSectionChange">
        <el-tab-pane name="connection" :label="$t('workbenchHomeAgentGateway.tabConnection')">
          <div v-loading="loading" class="pane-body">
            <div class="section">
              <div class="section-title">{{ $t('workbenchHomeAgentGateway.serviceTitle') }}</div>
              <el-form label-width="120px" label-position="left" class="config-form">
                <el-form-item :label="$t('workbenchHomeAgentGateway.agentService')">
                  <el-switch v-model="configForm.enabled" :loading="saving" @change="value => saveSwitch('enabled', Boolean(value))" />
                  <span v-if="config?.agentError" class="status-text">{{ config.agentError }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.employeeAccess')">
                  <el-switch
                    v-model="configForm.employeeAccessEnabled"
                    :loading="saving"
                    @change="value => saveSwitch('employeeAccessEnabled', Boolean(value))"
                  />
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.employeeAccessHint') }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.employeeBuild')">
                  <el-switch
                    v-model="configForm.agentEmployeeBuildEnabled"
                    :disabled="!configForm.employeeAccessEnabled"
                    @change="value => saveSwitch('agentEmployeeBuildEnabled', Boolean(value))"
                  />
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.employeeBuildHint') }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.taskActions')">
                  <el-switch
                    v-model="configForm.agentTaskActionsEnabled"
                    :disabled="!configForm.employeeAccessEnabled"
                    @change="value => saveSwitch('agentTaskActionsEnabled', Boolean(value))"
                  />
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.taskActionsHint') }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.employeeWrite')">
                  <el-switch
                    v-model="configForm.employeeWriteEnabled"
                    :disabled="!configForm.employeeAccessEnabled"
                    @change="value => saveSwitch('employeeWriteEnabled', Boolean(value))"
                  />
                  <span class="status-text">{{ employeeWriteHint }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.maxWriteProposalsPerHour')">
                  <el-input-number
                    v-model="configForm.maxWriteProposalsPerHour"
                    :min="1"
                    :disabled="!configForm.employeeWriteEnabled"
                    controls-position="right"
                    class="short-input"
                  />
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.maxWriteProposalsPerHourHint') }}</span>
                </el-form-item>
                <el-form-item :label="$t('workbenchHomeAgentGateway.writeProposalTtlMinutes')">
                  <el-input
                    v-model="writeProposalTtlHoursText"
                    class="short-input"
                    :disabled="!configForm.employeeWriteEnabled"
                    @change="applyWriteProposalTtlHours"
                  >
                    <template #suffix>{{ $t('workbenchHomeAgentGateway.writeProposalTtlHoursUnit') }}</template>
                  </el-input>
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.writeProposalTtlMinutesHint') }}</span>
                </el-form-item>
                <el-form-item v-if="!configForm.employeeAccessEnabled" :label="$t('workbenchHomeAgentGateway.employeeChildScopes')">
                  <span class="status-text">{{ $t('workbenchHomeAgentGateway.employeeChildScopesDisabled') }}</span>
                </el-form-item>
                <el-form-item v-if="hasUnsavedConfigChanges">
                  <el-button type="primary" :loading="saving" @click="saveConfig">
                    {{ $t('workbenchHomeAgentGateway.save') }}
                  </el-button>
                </el-form-item>
              </el-form>

            </div>

            <div v-if="config?.isLocalAddress" class="section">
              <el-alert
                :title="$t('workbenchHomeAgentGateway.localAddressHintTitle')"
                type="warning"
                :closable="false"
                show-icon
              >
                {{ $t('workbenchHomeAgentGateway.localAddressHintDescription') }}
              </el-alert>
            </div>

            <div class="section">
              <div class="description">{{ connectionSummary }}</div>
              <div v-if="quotaLimitNote" class="description">{{ quotaLimitNote }}</div>
              <div v-if="teamQuotaView" class="team-quota">
                <div class="team-quota-header">
                  <span class="team-quota-title">{{ $t('workbenchHomeAgentGateway.teamQuotaTitle') }}</span>
                  <span class="team-quota-value">{{ teamQuotaView.text }}</span>
                </div>
                <el-progress
                  :percentage="teamQuotaView.percent"
                  :status="teamQuotaView.status"
                  :stroke-width="8"
                  :show-text="false"
                />
                <div v-if="teamQuotaView.hint" class="team-quota-hint">{{ teamQuotaView.hint }}</div>
              </div>
            </div>

          </div>
        </el-tab-pane>

        <el-tab-pane name="employees" :label="$t('workbenchHomeAgentGateway.tabEmployees')">
          <div v-loading="loadingEmployee" class="pane-body">
            <div class="section">
              <div class="section-title">{{ $t('workbenchHomeAgentGateway.employeesTitle') }}</div>
              <div class="description">{{ $t('workbenchHomeAgentGateway.employeesDescription') }}</div>
              <div class="inline-actions">
                <el-input
                  v-model="employeeAccountId"
                  class="short-input"
                  :placeholder="$t('workbenchHomeAgentGateway.employeeAccountPlaceholder')"
                />
                <el-button :loading="loadingEmployee" @click="loadEmployeeAuthorizations">
                  {{ $t('workbenchHomeAgentGateway.queryEmployee') }}
                </el-button>
                <el-button
                  type="danger"
                  plain
                  :disabled="!employeeAuthorizations.length"
                  @click="revokeEmployeeAuthorizations"
                >
                  {{ $t('workbenchHomeAgentGateway.revokeAllEmployee') }}
                </el-button>
              </div>
              <el-table :data="employeeAuthorizations" size="small" empty-text="-">
                <el-table-column :label="$t('workbenchHomeAgentGateway.agent')" min-width="150">
                  <template #default="{ row }">{{ row.clientName || row.agentClientId }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.appScopeColumn')" min-width="170">
                  <template #default="{ row }">{{ formatAppScope(row.grant?.appScope) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.toolsColumn')" min-width="200">
                  <template #default="{ row }">
                    <el-tooltip
                      :content="formatTools(row.grant?.toolScope?.tools)"
                      :disabled="!row.grant?.toolScope?.tools?.length"
                      placement="top"
                    >
                      <span>{{ formatToolSummary(row.grant?.toolScope?.tools) }}</span>
                    </el-tooltip>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.writeColumn')" min-width="200">
                  <template #default="{ row }">{{ formatDataPermission(row.grant) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.createdAt')" width="170">
                  <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.expiresAtLabel')" width="170">
                  <template #default="{ row }">{{ formatTime(row.expiresAt) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.statusLabel')" width="100">
                  <template #default="{ row }">
                    <el-tag :type="authorizationTagType(row)" size="small">{{ authorizationStatusText(row) }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentGateway.action')" width="90" fixed="right">
                  <template #default="{ row }">
                    <el-button
                      link
                      type="danger"
                      :disabled="!isAuthorizationActive(row)"
                      @click="revokeEmployeeAuthorization(row)"
                    >
                      {{ $t('workbenchHomeAgentGateway.revoke') }}
                    </el-button>
                  </template>
                </el-table-column>
              </el-table>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane lazy name="overview" :label="$t('workbenchHomeAgentGateway.tabAgentStatus')">
          <WorkbenchHomeAgentUsageOverview ref="overviewRef" />
        </el-tab-pane>

      </el-tabs>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import i18next from 'i18next';
import { onBeforeRouteLeave } from 'vue-router';
import { useOrganizeBeforeLeave } from './organize/hooks';
import WorkbenchHomeAgentUsageOverview from './WorkbenchHomeAgentUsageOverview.vue';
import { AGENT_TOOL_GROUPS, AGENT_TOOL_LABEL_MAP } from './agentToolOptions';
import type { AgentGatewayConnectionClient } from './agentGatewayClientProfiles';

type GatewayConfig = {
  enabled: boolean;
  agentError?: string;
  employeeAccessEnabled: boolean;
  employeeWriteEnabled: boolean;
  agentEmployeeBuildEnabled: boolean;
  agentTaskActionsEnabled: boolean;
  mcpUrl: string;
  publicBaseUrl: string;
  isLocalAddress: boolean;
  grantTtlDays: number;
  maxGrantTtlDays: number;
  maxWriteProposalsPerHour: number;
  writeProposalTtlMinutes: number;
};

type AgentAppScope = { mode: 'all_visible' } | { mode: 'selected'; appIds: string[] };
type AgentAuthorizationRow = {
  sessionId: string;
  agentClientId: string;
  clientName: string;
  createdAt: number;
  expiresAt: number;
  expired: boolean;
  revokedAt?: number | null;
  grant: {
    grantId: string;
    appScope: AgentAppScope;
    toolScope: { tools: string[]; writeTools?: string[] };
    riskCeiling?: string;
    expiresAt: number;
    expired: boolean;
    revokedAt?: number | null;
  } | null;
};

type AgentQuotaSnapshot = {
  daily?: { limit: number; used: number; remaining: number; dayKey: string };
  monthly?: { limit: number; used: number; remaining: number; monthKey: string };
};

type GatewaySection = 'connection' | 'employees' | 'overview';

const loading = ref(false);
const saving = ref(false);
const loadingEmployee = ref(false);
const activeSection = ref<GatewaySection>('connection');
const loadedSections = reactive<Record<GatewaySection, boolean>>({
  connection: false,
  employees: true,
  overview: true,
});
const overviewRef = ref<{ refresh: () => Promise<void> } | null>(null);
const WRITE_PROPOSAL_TTL_HOURS_MIN = 0.5;
const WRITE_PROPOSAL_TTL_HOURS_MAX = 168;
const WRITE_PROPOSAL_TTL_HOURS_STEP = 0.5;

const config = ref<GatewayConfig | null>(null);
const configForm = reactive({
  enabled: true,
  employeeAccessEnabled: false,
  employeeWriteEnabled: true,
  maxWriteProposalsPerHour: 100,
  writeProposalTtlMinutes: 1440,
  agentEmployeeBuildEnabled: true,
  agentTaskActionsEnabled: true,
});
const writeProposalTtlHoursText = ref(formatWriteProposalTtlHours(configForm.writeProposalTtlMinutes));
const clientUsage = ref<AgentGatewayConnectionClient[]>([]);
const teamQuota = ref<AgentQuotaSnapshot | null>(null);
const employeeAccountId = ref('');
const employeeAuthorizations = ref<AgentAuthorizationRow[]>([]);

const employeeWriteHint = computed(() => i18next.t('workbenchHomeAgentGateway.employeeWriteHint', {
  max: config.value?.maxWriteProposalsPerHour ?? 100,
}));

const hasUnsavedConfigChanges = computed(() => {
  const saved = config.value;
  if (!saved) return false;
  return configForm.maxWriteProposalsPerHour !== saved.maxWriteProposalsPerHour
    || configForm.writeProposalTtlMinutes !== saved.writeProposalTtlMinutes;
});

const connectionSummary = computed(() => {
  const connected = clientUsage.value.filter(client => !client.revokedAt && (client.accountIds?.length || 0) > 0);
  const agents = new Set(connected.map(client => client.appKey || client.id));
  const members = new Set<string>();
  for (const client of connected) {
    for (const accountId of client.accountIds || []) members.add(accountId);
  }
  return i18next.t('workbenchHomeAgentGateway.connectionSummary', {
    agents: agents.size,
    members: members.size,
  });
});

const quotaLimitNote = computed(() => {
  const snapshot = teamQuota.value;
  const daily = snapshot?.daily;
  const monthly = snapshot?.monthly;
  if (!daily || !monthly) return '';
  return i18next.t('workbenchHomeAgentGateway.quotaLimitCommunity', {
    daily: daily.limit,
    monthly: monthly.limit,
  });
});

function formatQuotaNumber(value: number) {
  return Math.max(0, Math.round(value)).toLocaleString();
}

const teamQuotaView = computed(() => {
  const snapshot = teamQuota.value;
  if (!snapshot) return null;
  const monthly = snapshot.monthly;
  if (!monthly) return null;
  const percent = Math.min(100, Math.round((monthly.used / Math.max(1, monthly.limit)) * 100));
  const status = percent >= 100 ? 'exception' as const : percent >= 80 ? 'warning' as const : undefined;
  return {
    text: i18next.t('workbenchHomeAgentGateway.teamQuotaUsage', {
      used: formatQuotaNumber(monthly.used),
      limit: formatQuotaNumber(monthly.limit),
    }),
    percent,
    status,
    hint: i18next.t('workbenchHomeAgentGateway.teamQuotaHint', {
      remaining: formatQuotaNumber(monthly.limit - monthly.used),
    }),
  };
});

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}

function formatAppScope(scope?: AgentAppScope | null) {
  if (!scope || scope.mode === 'all_visible') return i18next.t('workbenchHomeAgentGateway.allVisibleApps');
  if (!scope.appIds.length) return '-';
  return scope.appIds.join(', ');
}

function formatTools(tools?: string[]) {
  if (!tools?.length) return '-';
  return tools
    .map(tool => (AGENT_TOOL_LABEL_MAP[tool] ? i18next.t(AGENT_TOOL_LABEL_MAP[tool]) : tool))
    .join(i18next.t('workbenchHomeAgentAuthorization.toolSeparator'));
}

function formatToolSummary(tools?: string[]) {
  if (!tools?.length) return '-';
  const selected = new Set(tools);
  const parts = AGENT_TOOL_GROUPS
    .map(group => ({ count: group.tools.filter(name => selected.has(name)).length, label: group.label }))
    .filter(item => item.count > 0)
    .map(item => `${i18next.t(item.label)} ${item.count}`);
  return parts.length ? parts.join(i18next.t('workbenchHomeAgentAuthorization.toolGroupSeparator')) : '-';
}

function formatDataPermission(grant?: AgentAuthorizationRow['grant']) {
  if (!grant?.riskCeiling || grant.riskCeiling === 'L0') {
    return i18next.t('workbenchHomeAgentAuthorization.dataPermissionReadOnly');
  }
  return grant.riskCeiling === 'L2'
    ? i18next.t('workbenchHomeAgentAuthorization.dataPermissionL2')
    : i18next.t('workbenchHomeAgentAuthorization.dataPermissionL1');
}

function authorizationStatusText(row: AgentAuthorizationRow) {
  if (row.revokedAt || row.grant?.revokedAt) return i18next.t('workbenchHomeAgentGateway.revoked');
  if (row.expired || row.expiresAt <= Date.now()) return i18next.t('workbenchHomeAgentGateway.expired');
  if (row.grant && (row.grant.expired || row.grant.expiresAt <= Date.now())) return i18next.t('workbenchHomeAgentGateway.expired');
  return i18next.t('workbenchHomeAgentGateway.active');
}

function authorizationTagType(row: AgentAuthorizationRow) {
  if (row.revokedAt || row.grant?.revokedAt) return 'info';
  if (row.expired || row.expiresAt <= Date.now()) return 'warning';
  if (row.grant && (row.grant.expired || row.grant.expiresAt <= Date.now())) return 'warning';
  return 'success';
}

function isAuthorizationActive(row: AgentAuthorizationRow) {
  if (row.revokedAt || row.grant?.revokedAt) return false;
  const now = Date.now();
  if (row.expired || row.expiresAt <= now) return false;
  return !(row.grant && (row.grant.expired || row.grant.expiresAt <= now));
}

function formatWriteProposalTtlHours(minutes: number) {
  const hours = Math.round(minutes / 30) / 2;
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
}


function applyWriteProposalTtlHours() {
  const hours = Number(writeProposalTtlHoursText.value);
  if (!Number.isFinite(hours) || hours <= 0) {
    writeProposalTtlHoursText.value = formatWriteProposalTtlHours(configForm.writeProposalTtlMinutes);
    return;
  }
  const normalizedHours = Math.min(
    WRITE_PROPOSAL_TTL_HOURS_MAX,
    Math.max(
      WRITE_PROPOSAL_TTL_HOURS_MIN,
      Math.round(hours / WRITE_PROPOSAL_TTL_HOURS_STEP) * WRITE_PROPOSAL_TTL_HOURS_STEP,
    ),
  );
  configForm.writeProposalTtlMinutes = Math.round(normalizedHours * 60);
  writeProposalTtlHoursText.value = formatWriteProposalTtlHours(configForm.writeProposalTtlMinutes);
}


function applyConfigToForm(data: GatewayConfig) {
  config.value = data;
  configForm.enabled = data.enabled !== false;
  configForm.employeeAccessEnabled = data.employeeAccessEnabled;
  configForm.employeeWriteEnabled = data.employeeWriteEnabled;
  configForm.maxWriteProposalsPerHour = data.maxWriteProposalsPerHour;
  configForm.writeProposalTtlMinutes = data.writeProposalTtlMinutes;
  writeProposalTtlHoursText.value = formatWriteProposalTtlHours(data.writeProposalTtlMinutes);
  configForm.agentEmployeeBuildEnabled = data.agentEmployeeBuildEnabled;
  configForm.agentTaskActionsEnabled = data.agentTaskActionsEnabled;
}

async function loadConfig() {
  const [{ data }, usageResponse, quotaResponse] = await Promise.all([
    axios.get<GatewayConfig>('/agent/v1/config'),
    axios.get<AgentGatewayConnectionClient[]>('/agent/v1/clients/usage').catch(() => null),
    axios.get<AgentQuotaSnapshot>('/agent/v1/me/quota').catch(() => null),
  ]);
  applyConfigToForm(data);
  if (usageResponse) {
    clientUsage.value = usageResponse.data || [];
  }
  teamQuota.value = quotaResponse?.data || null;
}

async function loadSection(section: GatewaySection) {
  if (section === 'connection') {
    await loadConfig();
  }
  loadedSections[section] = true;
}

async function ensureSection(section: GatewaySection) {
  if (loadedSections[section]) return;
  loading.value = true;
  try {
    await loadSection(section);
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadFailed')));
  } finally {
    loading.value = false;
  }
}

function onSectionChange(name: string | number) {
  void ensureSection(name as GatewaySection);
}

async function refreshActiveSection() {
  if (activeSection.value === 'overview') {
    await overviewRef.value?.refresh();
    return;
  }
  loadedSections[activeSection.value] = false;
  await ensureSection(activeSection.value);
}

type SwitchKey =
  | 'enabled'
  | 'employeeAccessEnabled'
  | 'employeeWriteEnabled'
  | 'agentEmployeeBuildEnabled'
  | 'agentTaskActionsEnabled';

async function saveSwitch(key: SwitchKey, value: boolean) {
  saving.value = true;
  try {
    const { data } = await axios.put<GatewayConfig>('/agent/v1/config', { [key]: value });
    applyConfigToForm(data);
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.saved'));
  } catch (error: unknown) {
    configForm[key] = !value;
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.saveFailed')));
  } finally {
    saving.value = false;
  }
}

async function saveConfig(): Promise<boolean> {
  applyWriteProposalTtlHours();
  saving.value = true;
  try {
    const { data } = await axios.put<GatewayConfig>('/agent/v1/config', {
      maxWriteProposalsPerHour: configForm.maxWriteProposalsPerHour,
      writeProposalTtlMinutes: configForm.writeProposalTtlMinutes,
    });
    applyConfigToForm(data);
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.saved'));
    return true;
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.saveFailed')));
    return false;
  } finally {
    saving.value = false;
  }
}

function resetConfigNumbers() {
  const saved = config.value;
  if (!saved) return;
  configForm.maxWriteProposalsPerHour = saved.maxWriteProposalsPerHour;
  configForm.writeProposalTtlMinutes = saved.writeProposalTtlMinutes;
  writeProposalTtlHoursText.value = formatWriteProposalTtlHours(saved.writeProposalTtlMinutes);
}


async function confirmLeaveWithUnsavedChanges(): Promise<boolean> {
  if (!hasUnsavedConfigChanges.value) return true;
  let action: 'save' | 'discard' | 'stay' = 'stay';
  try {
    await ElMessageBox.confirm(
      i18next.t('workbenchHomeAgentGateway.unsavedChangesConfirm'),
      i18next.t('workbenchHomeAgentGateway.unsavedChangesTitle'),
      {
        type: 'warning',
        distinguishCancelAndClose: true,
        confirmButtonText: i18next.t('workbenchHomeAgentGateway.save'),
        cancelButtonText: i18next.t('workbenchHomeAgentGateway.unsavedChangesDiscard'),
      },
    );
    action = 'save';
  } catch (error: unknown) {
    action = error === 'cancel' ? 'discard' : 'stay';
  }
  if (action === 'stay') return false;
  if (action === 'save') return await saveConfig();
  resetConfigNumbers();
  return true;
}

async function onSectionBeforeLeave() {
  return await confirmLeaveWithUnsavedChanges();
}

async function loadEmployeeAuthorizations() {
  const accountId = employeeAccountId.value.trim();
  if (!accountId) {
    ElMessage.error(i18next.t('workbenchHomeAgentGateway.employeeAccountRequired'));
    return;
  }
  loadingEmployee.value = true;
  try {
    const { data } = await axios.get<AgentAuthorizationRow[]>(`/agent/v1/employees/${encodeURIComponent(accountId)}/authorizations`);
    employeeAuthorizations.value = (data || []).filter(row => Boolean(row.grant));
  } catch (error: unknown) {
    employeeAuthorizations.value = [];
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadEmployeeFailed')));
  } finally {
    loadingEmployee.value = false;
  }
}

async function revokeEmployeeAuthorization(row: AgentAuthorizationRow) {
  const accountId = employeeAccountId.value.trim();
  if (!accountId || !row.sessionId) return;
  const confirmed = await ElMessageBox.confirm(
    i18next.t('workbenchHomeAgentGateway.revokeOneConfirm'),
    i18next.t('workbenchHomeAgentGateway.revoke'),
    { type: 'warning' },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    await axios.delete(
      `/agent/v1/employees/${encodeURIComponent(accountId)}/sessions/${encodeURIComponent(row.sessionId)}`,
    );
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.revokedSuccess'));
    await loadEmployeeAuthorizations();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.revokeFailed')));
  }
}

async function revokeEmployeeAuthorizations() {
  const accountId = employeeAccountId.value.trim();
  if (!accountId) return;
  const confirmed = await ElMessageBox.confirm(
    i18next.t('workbenchHomeAgentGateway.revokeEmployeeConfirm'),
    i18next.t('workbenchHomeAgentGateway.revokeAllEmployee'),
    { type: 'warning' },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    const { data } = await axios.delete<{ revokedSessions: number }>(
      `/agent/v1/employees/${encodeURIComponent(accountId)}/authorizations`,
    );
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.revokeEmployeeSuccess', { count: data?.revokedSessions ?? 0 }));
    await loadEmployeeAuthorizations();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.revokeFailed')));
  }
}

const organizeBeforeLeave = useOrganizeBeforeLeave();
if (organizeBeforeLeave) {
  organizeBeforeLeave.value = confirmLeaveWithUnsavedChanges;
  onBeforeUnmount(() => {
    organizeBeforeLeave.value = null;
  });
}

onBeforeRouteLeave(async () => await confirmLeaveWithUnsavedChanges());

ensureSection(activeSection.value);
</script>

<style scoped lang="scss">
.workbench-home-agent-gateway {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  .content {
    flex: 1;
    min-height: 0;
    box-sizing: border-box;
    overflow: hidden;
    padding: 20px 24px;
    background: #ffffff;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
    display: flex;
    flex-direction: column;
  }

  .section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: 20px;
    flex: none;
  }

  .section-tabs {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;

    :deep(.el-tabs__header) {
      margin-bottom: 16px;
      flex: none;
    }

    :deep(.el-tabs__content) {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: auto;
    }

    :deep(.el-tab-pane) {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
  }

  .pane-body {
    min-height: 320px;

    > .section:first-child {
      padding-top: 0;
      border-top: none;
    }
  }

  .title {
    color: var(--text-color-primary);
    font-size: 18px;
    font-weight: 600;
  }

  .description {
    margin-top: 6px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .section {
    margin-bottom: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--border-color-light);
  }

  .section-title {
    margin-bottom: 12px;
    color: var(--text-color-primary);
    font-size: 14px;
    font-weight: 600;
  }

  .list-pagination {
    justify-content: flex-end;
    margin-top: 12px;
  }

  .config-form {
    max-width: 100%;
  }

  .short-input {
    width: 220px;
  }

  .status-text {
    margin-left: 12px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .team-quota {
    max-width: 640px;
    margin-top: 16px;
  }

  .team-quota-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 8px;
  }

  .team-quota-title {
    color: var(--text-color-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .team-quota-value {
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .team-quota-hint {
    margin-top: 6px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .inline-action {
    margin-left: 12px;
  }

  .error-text {
    margin-left: 12px;
    color: #d83931;
    font-size: 12px;
  }

  .inline-actions {
    display: flex;
    align-items: center;
    margin-top: 12px;
    margin-bottom: 12px;
    gap: 12px;
  }

}
</style>
