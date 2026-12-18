<template>
  <div class="organize-maintenance">
    <div class="maintenance-card">
      <div class="page-header">
        <div>
          <div class="page-title">{{ $t('organizeMaintenance.title') }}</div>
          <div class="description">{{ $t('organizeMaintenance.description') }}</div>
        </div>
        <el-button :loading="loadingPreview" @click="loadPreview(true)">
          {{ $t('organizeMaintenance.refresh') }}
        </el-button>
      </div>

      <div class="section-title">{{ $t('organizeMaintenance.scopeTitle') }}</div>
      <el-table :data="rows" size="small" empty-text="-" class="scope-table">
        <el-table-column :label="$t('organizeMaintenance.category')" min-width="260">
          <template #default="{ row }">{{ row.label }}</template>
        </el-table-column>
        <el-table-column :label="$t('organizeMaintenance.count')" width="120">
          <template #default="{ row }">{{ row.count }}</template>
        </el-table-column>
      </el-table>
      <div class="description total">
        {{ $t('organizeMaintenance.total', { count: preview?.total ?? 0 }) }}
      </div>

      <div class="actions">
        <el-button
          :disabled="!preview?.total"
          :loading="backingUp"
          @click="downloadBackup"
        >
          {{ $t('organizeMaintenance.downloadBackup') }}
        </el-button>
        <el-button
          type="danger"
          plain
          :disabled="!preview?.total"
          :loading="clearing"
          @click="clearData"
        >
          {{ $t('organizeMaintenance.clear') }}
        </el-button>
      </div>
      <div class="description">{{ $t('organizeMaintenance.clearHint') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import i18next from 'i18next';
import { computed, onMounted, ref } from 'vue';
import { doDownload } from '@renderer/utils';

type TestDataPreview = {
  agent: { total: number };
  auditLogs: { login: number; org: number; app: number; total: number };
  total: number;
};

const preview = ref<TestDataPreview | null>(null);
const loadingPreview = ref(false);
const backingUp = ref(false);
const clearing = ref(false);

const rows = computed(() => {
  const value = preview.value;
  if (!value) return [];
  return [
    { key: 'agent', label: i18next.t('organizeMaintenance.agent'), count: value.agent.total },
    { key: 'login', label: i18next.t('organizeMaintenance.loginAudit'), count: value.auditLogs.login },
    { key: 'org', label: i18next.t('organizeMaintenance.orgAudit'), count: value.auditLogs.org },
    { key: 'app', label: i18next.t('organizeMaintenance.appAudit'), count: value.auditLogs.app },
  ];
});

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

async function loadPreview(showError = false) {
  loadingPreview.value = true;
  try {
    const { data } = await axios.get<TestDataPreview>('/agent/v1/maintenance/test-data');
    preview.value = data;
  } catch (error: unknown) {
    preview.value = null;
    if (showError) {
      ElMessage.error(getErrorMessage(error, i18next.t('organizeMaintenance.previewFailed')));
    }
  } finally {
    loadingPreview.value = false;
  }
}

async function downloadBackup() {
  if (!preview.value?.total) return;
  backingUp.value = true;
  try {
    const { data } = await axios.post('/agent/v1/maintenance/test-data/backup');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    doDownload({ url, name: `agent-test-data-backup-${stamp}.json` });
    URL.revokeObjectURL(url);
    ElMessage.success(i18next.t('organizeMaintenance.downloadBackupSuccess'));
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('organizeMaintenance.downloadBackupFailed')));
  } finally {
    backingUp.value = false;
  }
}

async function clearData() {
  const current = preview.value;
  if (!current?.total) return;
  const confirmText = i18next.t('organizeMaintenance.clearConfirmText');
  const confirmed = await ElMessageBox.prompt(
    i18next.t('organizeMaintenance.clearWarning', { count: current.total }),
    i18next.t('organizeMaintenance.clearTitle'),
    {
      type: 'warning',
      confirmButtonText: i18next.t('organizeMaintenance.clear'),
      cancelButtonText: i18next.t('organizeMaintenance.cancel'),
      inputPlaceholder: i18next.t('organizeMaintenance.clearConfirmPlaceholder', { text: confirmText }),
      inputValidator: (value: string) => value === confirmText
        || i18next.t('organizeMaintenance.clearConfirmMismatch', { text: confirmText }),
    },
  ).catch(() => null);
  if (!confirmed) return;
  clearing.value = true;
  try {
    const { data } = await axios.post<TestDataPreview & { clearedAt: number }>('/agent/v1/maintenance/test-data/reset');
    ElMessage.success(i18next.t('organizeMaintenance.clearSuccess', { count: data?.total ?? 0 }));
    await loadPreview();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('organizeMaintenance.clearFailed')));
  } finally {
    clearing.value = false;
  }
}

onMounted(() => loadPreview());
</script>

<style scoped lang="scss">
.organize-maintenance {
  width: 100%;
  height: 100%;

  .maintenance-card {
    width: 100%;
    height: 100%;
    overflow: auto;
    padding: 16px 20px;
    background: #ffffff;
    border-radius: 8px;
  }

  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 20px;
  }

  .page-title {
    color: var(--text-color-primary);
    font-size: 18px;
    font-weight: 600;
  }

  .description {
    margin-top: 6px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .section-title {
    margin-bottom: 12px;
    color: var(--text-color-primary);
    font-size: 14px;
    font-weight: 600;
  }

  .scope-table {
    max-width: 760px;
  }

  .total {
    margin-top: 8px;
  }

  .actions {
    display: flex;
    gap: 12px;
    margin-top: 16px;
  }
}
</style>
