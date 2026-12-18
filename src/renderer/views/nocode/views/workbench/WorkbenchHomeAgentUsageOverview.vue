<template>
  <div class="usage-overview" v-loading="loading">
    <div class="overview-toolbar">
      <div class="description">{{ $t('workbenchHomeAgentGateway.usageOverviewDescription') }}</div>
      <el-select v-model="days" class="window-select" @change="loadOverview">
        <el-option :value="7" :label="$t('workbenchHomeAgentGateway.usageWindow7d')" />
        <el-option :value="30" :label="$t('workbenchHomeAgentGateway.usageWindow30d')" />
      </el-select>
    </div>

    <div class="stat-row">
      <div class="stat-card">
        <div class="stat-label">{{ $t('workbenchHomeAgentGateway.usageTotalCalls') }}</div>
        <div class="stat-value">{{ totals.callCount }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">{{ $t('workbenchHomeAgentGateway.usageFailureRate') }}</div>
        <div class="stat-value">{{ failureRate }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">{{ $t('workbenchHomeAgentGateway.usageActiveRuns') }}</div>
        <div class="stat-value">{{ totals.activeRuns }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">{{ $t('workbenchHomeAgentGateway.connectedMembers') }}</div>
        <div class="stat-value">{{ totals.connectedMembers }}</div>
      </div>
    </div>

    <div class="overview-table">
      <el-table :data="pagedAgents" size="small" empty-text="-">
        <el-table-column :label="$t('workbenchHomeAgentGateway.clientName')" min-width="160">
          <template #default="{ row }">{{ row.name || '-' }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.statusLabel')" width="120">
          <template #default="{ row }">
            <el-tag :type="isConnected(row) ? 'success' : 'info'" size="small">
              {{ isConnected(row)
                ? $t('workbenchHomeAgentGateway.clientConnectedCount', { count: row.connectedMembers })
                : $t('workbenchHomeAgentGateway.clientDisconnected') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.clientType')" width="110">
          <template #default="{ row }">{{ clientTypeLabel(row.clientType) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.connectedMembers')" width="110">
          <template #default="{ row }">{{ $t('workbenchHomeAgentGateway.memberCount', { count: row.connectedMembers }) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.lastUsedAtLabel')" min-width="170">
          <template #default="{ row }">
            {{ row.lastUsedAt ? formatTime(row.lastUsedAt) : $t('workbenchHomeAgentGateway.noCallYet') }}
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.usageTotalCalls')" width="100">
          <template #default="{ row }">{{ row.callCount }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.usageFailureRate')" width="100">
          <template #default="{ row }">{{ formatFailureRate(row.callCount, row.failureCount) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.usageActiveRuns')" width="110">
          <template #default="{ row }">{{ row.activeRuns }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.action')" width="110" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openMembers(row)">
              {{ $t('workbenchHomeAgentGateway.usageViewMembers') }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <el-pagination
      v-if="agents.length > agentPageSize"
      class="list-pagination"
      v-model:current-page="agentPage"
      :page-size="agentPageSize"
      :total="agents.length"
      background
      layout="prev, pager, next"
    />

    <el-drawer v-model="drawerVisible" :title="drawerTitle" size="900px" destroy-on-close>
      <div class="drawer-body">
        <template v-if="selectedMember">
          <el-button link type="primary" class="back-link" @click="selectedMember = null">
            {{ $t('workbenchHomeAgentGateway.usageBackToMembers') }}
          </el-button>
          <WorkbenchHomeAgentUsageRecords
            mode="admin"
            :account-id="selectedMember.accountId"
            :app-key="selectedAgent?.appKey"
          />
        </template>
        <template v-else>
          <el-table v-loading="membersLoading" :data="members" size="small" empty-text="-">
            <el-table-column :label="$t('workbenchHomeAgentGateway.usageMemberName')" min-width="140">
              <template #default="{ row }">{{ row.name || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentGateway.usageMemberAccount')" min-width="140">
              <template #default="{ row }">{{ row.user || row.accountId }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentGateway.lastUsedAtLabel')" width="170">
              <template #default="{ row }">
                {{ row.lastUsedAt ? formatTime(row.lastUsedAt) : $t('workbenchHomeAgentGateway.noCallYet') }}
              </template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentGateway.usageTotalCalls')" width="100">
              <template #default="{ row }">{{ row.callCount }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentGateway.usageFailures')" width="100">
              <template #default="{ row }">{{ row.failureCount }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentGateway.action')" width="100" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="selectedMember = row">
                  {{ $t('workbenchHomeAgentGateway.usageViewRecords') }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="!membersLoading && !members.length" class="empty-hint">
            {{ $t('workbenchHomeAgentGateway.usageNoMembers') }}
          </div>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import axios from 'axios';
import { ElMessage } from 'element-plus';
import i18next from 'i18next';
import WorkbenchHomeAgentUsageRecords from './WorkbenchHomeAgentUsageRecords.vue';

type OverviewTotals = {
  callCount: number;
  failureCount: number;
  activeRuns: number;
  connectedMembers: number;
};
type AgentRow = {
  appKey: string;
  name: string;
  clientType: string;
  clientCount: number;
  connectedMembers: number;
  callCount: number;
  failureCount: number;
  activeRuns: number;
  lastUsedAt: number | null;
};
type MemberRow = {
  accountId: string;
  name: string;
  user: string;
  callCount: number;
  failureCount: number;
  lastUsedAt: number | null;
};

const loading = ref(false);
const days = ref(7);
const totals = ref<OverviewTotals>({ callCount: 0, failureCount: 0, activeRuns: 0, connectedMembers: 0 });
const agents = ref<AgentRow[]>([]);
const agentPage = ref(1);
const agentPageSize = 20;
const drawerVisible = ref(false);
const selectedAgent = ref<AgentRow | null>(null);
const selectedMember = ref<MemberRow | null>(null);
const members = ref<MemberRow[]>([]);
const membersLoading = ref(false);

const pagedAgents = computed(() => {
  const start = (agentPage.value - 1) * agentPageSize;
  return agents.value.slice(start, start + agentPageSize);
});
const failureRate = computed(() => formatFailureRate(totals.value.callCount, totals.value.failureCount));
const drawerTitle = computed(() => {
  if (selectedMember.value) {
    return i18next.t('workbenchHomeAgentGateway.usageMemberDetailTitle', { name: selectedMember.value.name });
  }
  return i18next.t('workbenchHomeAgentGateway.usageMemberDrawerTitle', {
    name: selectedAgent.value?.name || '-',
  });
});

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}

function formatFailureRate(callCount: number, failureCount: number) {
  if (!callCount) return '-';
  return `${((failureCount / callCount) * 100).toFixed(1)}%`;
}

function isConnected(row: AgentRow) {
  return row.connectedMembers > 0;
}

function clientTypeLabel(clientType?: string) {
  return clientType === 'token'
    ? i18next.t('workbenchHomeAgentGateway.clientTypeToken')
    : i18next.t('workbenchHomeAgentGateway.clientTypeOauth');
}

async function loadOverview() {
  loading.value = true;
  agentPage.value = 1;
  try {
    const { data } = await axios.get<{
      totals: OverviewTotals;
      agents: AgentRow[];
    }>('/agent/v1/admin/usage/overview', { params: { days: days.value } });
    totals.value = data?.totals || { callCount: 0, failureCount: 0, activeRuns: 0, connectedMembers: 0 };
    agents.value = data?.agents || [];
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadFailed')));
  } finally {
    loading.value = false;
  }
}

async function loadMembers() {
  if (!selectedAgent.value) return;
  membersLoading.value = true;
  try {
    const { data } = await axios.get<{ members: MemberRow[] }>('/agent/v1/admin/usage/members', {
      params: { appKey: selectedAgent.value.appKey, days: days.value },
    });
    members.value = data?.members || [];
  } catch (error: unknown) {
    members.value = [];
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadFailed')));
  } finally {
    membersLoading.value = false;
  }
}

function openMembers(agent: AgentRow) {
  selectedAgent.value = agent;
  selectedMember.value = null;
  drawerVisible.value = true;
  void loadMembers();
}

onMounted(() => {
  void loadOverview();
});

defineExpose({ refresh: loadOverview });
</script>

<style scoped lang="scss">
.usage-overview {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.overview-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.window-select {
  width: 140px;
  flex: none;
}

.stat-row {
  display: flex;
  gap: 16px;
  margin-bottom: 16px;
}

.stat-card {
  flex: 1;
  padding: 14px 16px;
  background: var(--bg-color-overlay);
  border: 1px solid var(--border-color-lighter);
  border-radius: 6px;
}

.stat-label {
  color: var(--text-color-secondary);
  font-size: 12px;
  line-height: 20px;
}

.stat-value {
  margin-top: 4px;
  color: var(--text-color-primary);
  font-size: 20px;
  font-weight: 600;
  line-height: 28px;
}

.overview-table {
  flex: 1;
  min-height: 0;

  :deep(.el-table) {
    height: 100%;
  }
}

.list-pagination {
  flex: none;
  justify-content: flex-end;
  margin-top: 12px;
}

.drawer-body {
  padding: 0 4px;
}

.back-link {
  margin-bottom: 12px;
}

.empty-hint {
  padding: 24px;
  color: var(--text-color-secondary);
  font-size: 12px;
  text-align: center;
}
</style>
