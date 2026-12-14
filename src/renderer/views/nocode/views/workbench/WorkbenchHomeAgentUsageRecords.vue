<template>
  <div class="pane-body" v-loading="loading">
    <div class="usage-intro">{{ $t('workbenchHomeAgentGateway.usageIntro') }}</div>
    <div class="section">
      <div class="section-title">{{ $t('workbenchHomeAgentGateway.runsTitle') }}</div>
      <div class="description">{{ runsDescription }}</div>
      <el-table :data="runs" size="small" empty-text="-">
        <el-table-column :label="$t('workbenchHomeAgentGateway.usageTime')" width="170">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.runKind')" width="120">
          <template #default="{ row }">{{ runKindLabel(row.kind) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.appId')" min-width="160">
          <template #default="{ row }">{{ appName(row.appId) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.runStatus')" width="110">
          <template #default="{ row }">
            <el-tag :type="runStatusTagType(row.status)" size="small">{{ runStatusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.runOperationCount')" width="110">
          <template #default="{ row }">
            <el-button v-if="row.operationCount" link type="primary" @click="focusRun(row)">
              {{ $t('workbenchHomeAgentGateway.runOperationCountValue', { count: row.operationCount }) }}
            </el-button>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.action')" width="90">
          <template #default="{ row }">
            <el-button v-if="mode === 'me' && !isTerminal(row.status)" link type="danger" @click="cancelRun(row)">
              {{ $t('workbenchHomeAgentGateway.cancel') }}
            </el-button>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-if="runTotal > runPageSize"
        class="list-pagination"
        v-model:current-page="runPage"
        :page-size="runPageSize"
        :total="runTotal"
        background
        layout="prev, pager, next"
        @current-change="loadRuns"
      />
    </div>

    <div ref="auditsSection" class="section">
      <div class="section-title">{{ $t('workbenchHomeAgentGateway.auditsTitle') }}</div>
      <div class="description">{{ $t('workbenchHomeAgentGateway.auditsDescription') }}</div>
      <div v-if="runFilter" class="run-filter">
        <span class="run-filter-label">
          {{ $t('workbenchHomeAgentGateway.auditsFilterLabel', { summary: runFilterSummary }) }}
        </span>
        <el-button link type="primary" @click="clearRunFilter">
          {{ $t('workbenchHomeAgentGateway.auditsFilterClear') }}
        </el-button>
      </div>
      <el-table :data="audits" size="small" empty-text="-" class="usage-table">
        <el-table-column :label="$t('workbenchHomeAgentGateway.usageTime')" width="170">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.auditRunColumn')" min-width="180">
          <template #default="{ row }">
            <el-button
              v-if="row.runId && row.runKind && row.runCreatedAt"
              link
              type="primary"
              class="run-link"
              @click="focusRunFromAudit(row)"
            >
              {{ auditRunLabel(row) }}
            </el-button>
            <span v-else-if="row.runId">-</span>
            <span v-else class="muted">{{ $t('workbenchHomeAgentGateway.auditRunNone') }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.toolName')" min-width="160">
          <template #default="{ row }">
            <el-tooltip :content="operationTooltip(row)" placement="top">
              <span>{{ operationLabel(row) }}</span>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.resultStatus')" width="100">
          <template #default="{ row }">
            <el-tooltip
              v-if="row.resultStatus !== 'success' && row.errorCode"
              :content="row.errorCode"
              placement="top"
            >
              <el-tag type="danger" size="small">{{ $t('workbenchHomeAgentGateway.resultFailed') }}</el-tag>
            </el-tooltip>
            <el-tag v-else :type="row.resultStatus === 'success' ? 'success' : 'danger'" size="small">
              {{ row.resultStatus === 'success'
                ? $t('workbenchHomeAgentGateway.resultSuccess')
                : $t('workbenchHomeAgentGateway.resultFailed') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.duration')" width="100">
          <template #default="{ row }">{{ formatDuration(row.durationMs) }}</template>
        </el-table-column>
        <el-table-column :label="$t('workbenchHomeAgentGateway.inputSummary')" min-width="220">
          <template #default="{ row }">
            <span class="summary-text" :title="rawSummaryText(row.inputSummary)">
              {{ formatSummary(row) }}
            </span>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-if="auditTotal > auditPageSize"
        class="list-pagination"
        v-model:current-page="auditPage"
        :page-size="auditPageSize"
        :total="auditTotal"
        background
        layout="prev, pager, next"
        @current-change="loadAudits"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import i18next from 'i18next';
import { useShareNocodeCacheStore } from '@renderer/stores';
import { resolveAgentOperationLabelKey } from './agentOperationLabels';

type RunRow = {
  runId: string;
  kind?: string;
  appId?: string;
  status: string;
  createdAt: number;
  operationCount?: number;
};
type AuditRow = {
  id: string;
  runId?: string | null;
  runKind?: string | null;
  runCreatedAt?: number | null;
  toolName: string;
  resultStatus: string;
  errorCode?: string;
  durationMs: number;
  inputSummary?: Record<string, unknown> | null;
  createdAt: number;
};
type RunFilter = {
  runId: string;
  kind?: string;
  createdAt?: number;
  operationCount?: number;
};

const props = withDefaults(defineProps<{
  mode?: 'me' | 'admin';
  accountId?: string;
  appKey?: string;
}>(), { mode: 'me' });

const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];
const RUN_KIND_LABELS: Record<string, string> = {
  app_build: 'workbenchHomeAgentGateway.runKindBuild',
  app_read: 'workbenchHomeAgentGateway.runKindRead',
  app_write: 'workbenchHomeAgentGateway.runKindWrite',
  app_seed: 'workbenchHomeAgentGateway.runKindSeed',
  app_verify: 'workbenchHomeAgentGateway.runKindVerify',
};
const RUN_STATUS_LABELS: Record<string, string> = {
  queued: 'workbenchHomeAgentGateway.runStatusQueued',
  pending: 'workbenchHomeAgentGateway.runStatusQueued',
  running: 'workbenchHomeAgentGateway.runStatusRunning',
  validating: 'workbenchHomeAgentGateway.runStatusRunning',
  normalizing: 'workbenchHomeAgentGateway.runStatusRunning',
  creating_app: 'workbenchHomeAgentGateway.runStatusRunning',
  applying_forms: 'workbenchHomeAgentGateway.runStatusRunning',
  applying_pages: 'workbenchHomeAgentGateway.runStatusRunning',
  applying_flows: 'workbenchHomeAgentGateway.runStatusRunning',
  verifying: 'workbenchHomeAgentGateway.runStatusRunning',
  completed: 'workbenchHomeAgentGateway.runStatusCompleted',
  failed: 'workbenchHomeAgentGateway.runStatusFailed',
  cancelled: 'workbenchHomeAgentGateway.runStatusCancelled',
};

const shareNocodeCacheStore = useShareNocodeCacheStore();
const loading = ref(false);
const runs = ref<RunRow[]>([]);
const audits = ref<AuditRow[]>([]);
const runPage = ref(1);
const runPageSize = 20;
const runTotal = ref(0);
const auditPage = ref(1);
const auditPageSize = 20;
const auditTotal = ref(0);
const appOptions = ref<Array<{ id: string; name: string }>>([]);
const appNameMap = computed(() => new Map(appOptions.value.map(app => [app.id, app.name])));
const runFilter = ref<RunFilter | null>(null);
const auditsSection = ref<HTMLElement | null>(null);
const runsDescription = computed(() => i18next.t(
  props.mode === 'admin'
    ? 'workbenchHomeAgentGateway.runsDescriptionAdmin'
    : 'workbenchHomeAgentGateway.runsDescription',
));
const runFilterSummary = computed(() => {
  if (!runFilter.value) return '';
  const parts = [
    runFilter.value.kind ? runKindLabel(runFilter.value.kind) : '',
    formatShortTime(runFilter.value.createdAt),
  ];
  if (runFilter.value.operationCount !== undefined) {
    parts.push(i18next.t('workbenchHomeAgentGateway.runOperationCountValue', {
      count: runFilter.value.operationCount,
    }));
  }
  return parts.filter(Boolean).join(' · ');
});

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}

function formatShortTime(value?: number | null) {
  if (!value) return '';
  const date = new Date(value);
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function appName(appId?: string) {
  if (!appId) return '-';
  return appNameMap.value.get(appId) || '-';
}

function runKindLabel(kind?: string) {
  if (!kind) return '-';
  return RUN_KIND_LABELS[kind] ? i18next.t(RUN_KIND_LABELS[kind]) : kind;
}

function runStatusLabel(status: string) {
  return RUN_STATUS_LABELS[status] ? i18next.t(RUN_STATUS_LABELS[status]) : status;
}

function runStatusTagType(status: string): 'success' | 'danger' | 'primary' | 'info' {
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'running') return 'primary';
  return 'info';
}

function isTerminal(status: string) {
  return TERMINAL_STATUSES.includes(status);
}

function auditRunLabel(row: AuditRow) {
  return [row.runKind ? runKindLabel(row.runKind) : '', formatShortTime(row.runCreatedAt)]
    .filter(Boolean)
    .join(' · ');
}

async function reloadAudits() {
  try {
    await loadAudits();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadFailed')));
  }
}

function focusRun(row: RunRow) {
  runFilter.value = {
    runId: row.runId,
    kind: row.kind,
    createdAt: row.createdAt,
    operationCount: row.operationCount,
  };
  auditPage.value = 1;
  void reloadAudits();
  auditsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function focusRunFromAudit(row: AuditRow) {
  if (!row.runId) return;
  runFilter.value = {
    runId: row.runId,
    kind: row.runKind || undefined,
    createdAt: row.runCreatedAt || undefined,
  };
  auditPage.value = 1;
  void reloadAudits();
}

function clearRunFilter() {
  runFilter.value = null;
  auditPage.value = 1;
  void reloadAudits();
}

function operationLabel(row: AuditRow) {
  if (!row.toolName) return '-';
  const key = resolveAgentOperationLabelKey(row.toolName, row.inputSummary?.action);
  return i18next.t(key || 'workbenchHomeAgentOperation.unknownTool');
}

function operationTooltip(row: AuditRow) {
  const action = typeof row.inputSummary?.action === 'string' ? row.inputSummary.action : '';
  return action ? `${row.toolName} · ${action}` : (row.toolName || '-');
}

function formatDuration(durationMs?: number) {
  const value = Number(durationMs) || 0;
  return value < 1000
    ? i18next.t('workbenchHomeAgentGateway.durationMs', { value })
    : i18next.t('workbenchHomeAgentGateway.durationSeconds', { value: (value / 1000).toFixed(1) });
}

function summaryText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function summaryCount(value: unknown) {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function firstSummaryCount(...values: unknown[]) {
  for (const value of values) {
    const count = summaryCount(value);
    if (count) return count;
  }
  return 0;
}

function formatSummary(row: AuditRow) {
  const summary = row.inputSummary || {};
  const parts: string[] = [];
  const appName = (row.appId ? appNameMap.value.get(row.appId) : '') || summaryText(summary.appName);
  if (appName) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryApp', { name: appName }));
  }
  const tableName = summaryText(summary.tableName);
  if (tableName) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryTable', { name: tableName }));
  }
  const keyword = summaryText(summary.keyword) || summaryText(summary.query);
  if (keyword) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryKeyword', { value: keyword }));
  }
  const recordCount = firstSummaryCount(
    summary.recordCount,
    summary.itemCount,
    summary.rowCount,
    summary.seedRowCount,
    summary.returnedCount,
  );
  if (recordCount) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryRecords', { count: recordCount }));
  }
  const fieldCount = firstSummaryCount(
    summary.fieldChangeCount,
    summary.fieldCount,
    summary.patchedFieldCount,
  );
  if (fieldCount) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryFields', { count: fieldCount }));
  }
  const formCount = summaryCount(summary.formCount);
  if (formCount) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryForms', { count: formCount }));
  }
  const pageCount = summaryCount(summary.pageCount);
  if (pageCount) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryPages', { count: pageCount }));
  }
  const flowCount = summaryCount(summary.flowCount);
  if (flowCount) {
    parts.push(i18next.t('workbenchHomeAgentOperation.summaryFlows', { count: flowCount }));
  }
  return parts.join(i18next.t('workbenchHomeAgentOperation.summarySeparator')) || '-';
}

function rawSummaryText(summary?: Record<string, unknown> | null) {
  if (!summary) return '';
  return Object.entries(summary)
    .map(([key, value]) => `${key}=${value === null || value === undefined ? '' : String(value)}`)
    .join(' · ');
}

function scopedParams() {
  return props.mode === 'admin' && props.appKey
    ? { appKey: props.appKey }
    : {};
}

function runsUrl() {
  if (props.mode === 'admin') {
    return `/agent/v1/admin/usage/members/${encodeURIComponent(props.accountId || '')}/runs`;
  }
  return '/agent/v1/me/runs';
}

function auditsUrl() {
  if (props.mode === 'admin') {
    return `/agent/v1/admin/usage/members/${encodeURIComponent(props.accountId || '')}/audits`;
  }
  return '/agent/v1/me/audits';
}

async function loadRuns() {
  const response = await axios.get<RunRow[]>(runsUrl(), {
    params: { ...scopedParams(), limit: runPageSize, offset: (runPage.value - 1) * runPageSize },
  });
  runs.value = response.data || [];
  runTotal.value = Number(response.headers['x-total-count'] || 0);
}

async function loadAudits() {
  const response = await axios.get<AuditRow[]>(auditsUrl(), {
    params: {
      ...scopedParams(),
      ...(runFilter.value ? { runId: runFilter.value.runId } : {}),
      limit: auditPageSize,
      offset: (auditPage.value - 1) * auditPageSize,
    },
  });
  audits.value = response.data || [];
  auditTotal.value = Number(response.headers['x-total-count'] || 0);
  if (runFilter.value && runFilter.value.operationCount === undefined) {
    runFilter.value = { ...runFilter.value, operationCount: auditTotal.value };
  }
}

async function loadAppOptions() {
  try {
    const summaries = await shareNocodeCacheStore.getShareNocodeSummaries();
    appOptions.value = summaries.map(item => ({ id: item.meta.id, name: item.meta.name || item.meta.id }));
  } catch {
    appOptions.value = [];
  }
}

async function refresh() {
  loading.value = true;
  try {
    await Promise.all([loadRuns(), loadAudits()]);
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.loadFailed')));
  } finally {
    loading.value = false;
  }
}

async function cancelRun(row: RunRow) {
  const confirmed = await ElMessageBox.confirm(
    i18next.t('workbenchHomeAgentGateway.cancelRunConfirm'),
    i18next.t('workbenchHomeAgentGateway.cancel'),
    { type: 'warning' },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    await axios.post(`/agent/v1/me/runs/${encodeURIComponent(row.runId)}/cancel`);
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.cancelSuccess'));
    await Promise.all([loadRuns(), loadAudits()]);
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentGateway.cancelFailed')));
  }
}

watch(
  () => [props.mode, props.accountId, props.appKey],
  () => {
    runPage.value = 1;
    auditPage.value = 1;
    runFilter.value = null;
    void refresh();
  },
);

onMounted(() => {
  void loadAppOptions();
  void refresh();
});

defineExpose({ refresh });
</script>

<style scoped lang="scss">
.pane-body {
  min-height: 320px;
}

.usage-intro {
  margin-bottom: 16px;
  color: var(--text-color-secondary);
  font-size: 12px;
  line-height: 20px;
}

.run-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 4px 12px;
  background: var(--bg-color-overlay);
  border: 1px solid var(--border-color-lighter);
  border-radius: 4px;
}

.run-filter-label {
  color: var(--text-color-secondary);
  font-size: 12px;
  line-height: 24px;
}

.run-link {
  justify-content: flex-start;
}

.muted {
  color: var(--text-color-secondary);
}

.section {
  margin-bottom: 24px;

  &:first-child {
    padding-top: 0;
    border-top: none;
  }
}

.section-title {
  margin-bottom: 12px;
  color: var(--text-color-primary);
  font-size: 14px;
  font-weight: 600;
}

.description {
  margin-top: 6px;
  margin-bottom: 12px;
  color: var(--text-color-secondary);
  font-size: 12px;
  line-height: 20px;
}

.list-pagination {
  justify-content: flex-end;
  margin-top: 12px;
}

.summary-text {
  display: block;
  overflow: hidden;
  color: var(--text-color-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.usage-table {
  :deep(.el-scrollbar__bar.is-horizontal) {
    height: 8px;
    opacity: 1;
  }
}
</style>
