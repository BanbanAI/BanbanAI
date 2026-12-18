<template>
  <div class="workbench-home-agent-authorizations">
    <div class="content">
      <div class="section-header">
        <div>
          <div class="title">{{ $t('workbenchHomeAgentAuthorization.pageTitle') }}</div>
          <div class="description">{{ $t('workbenchHomeAgentAuthorization.pageDescription') }}</div>
        </div>
        <el-button :loading="loading" @click="refreshActiveSection">{{ $t('workbenchHomeAgentAuthorization.refresh') }}</el-button>
      </div>

      <el-tabs v-model="activeSection" class="section-tabs" @tab-change="onSectionChange">
        <el-tab-pane name="authorizations" :label="$t('workbenchHomeAgentAuthorization.tabAuthorizations')">
          <div v-loading="loading" class="pane-body">
            <div class="section">
              <div class="section-title">{{ $t('workbenchHomeAgentAuthorization.authorizationsTitle') }}</div>
              <div v-if="quotaSummary" class="description quota-summary">{{ quotaSummary }}</div>
              <el-table :data="pagedAuthorizations" size="small" empty-text="-" class="authorizations-table">
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.agent')" min-width="140">
                  <template #default="{ row }">{{ row.clientName || '-' }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.appScopeColumn')" min-width="180">
                  <template #default="{ row }">{{ formatAppScope(row.grant?.appScope) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.toolsColumn')" min-width="150">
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
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.writeColumn')" min-width="200">
                  <template #default="{ row }">{{ formatDataPermission(row.grant) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.approvalModeColumn')" width="150">
                  <template #default="{ row }">
                    <el-select
                      v-if="row.grant?.approvalMode"
                      :model-value="row.grant.approvalMode"
                      size="small"
                      :disabled="!isActive(row) || row.grant.approvalMode === 'ask' || !props.accessEnabled"
                      @change="(value: ApprovalMode) => changeApprovalMode(row, value)"
                    >
                      <el-option
                        v-for="mode in downgradeOptions(row.grant.approvalMode)"
                        :key="mode"
                        :label="approvalModeLabel(mode)"
                        :value="mode"
                      />
                    </el-select>
                    <span v-else>-</span>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.lastSeenAt')" width="170">
                  <template #default="{ row }">
                    <el-tag v-if="!row.lastSeenAt" size="small" type="info">
                      {{ $t('workbenchHomeAgentAuthorization.neverUsed') }}
                    </el-tag>
                    <span v-else>{{ formatTime(row.lastSeenAt) }}</span>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.expiresAtLabel')" width="170">
                  <template #default="{ row }">{{ formatTime(row.expiresAt) }}</template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.statusLabel')" width="100">
                  <template #default="{ row }">
                    <el-tag :type="statusTagType(row)" size="small">{{ statusText(row) }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column :label="$t('workbenchHomeAgentAuthorization.action')" width="170" fixed="right">
                  <template #default="{ row }">
                    <el-button link type="primary" :disabled="!isActive(row) || !props.accessEnabled" @click="openEditAuthorization(row)">
                      {{ $t('workbenchHomeAgentAuthorization.editAuthorization') }}
                    </el-button>
                    <el-button link type="danger" :disabled="!isActive(row)" @click="revokeAuthorization(row)">
                      {{ $t('workbenchHomeAgentAuthorization.revoke') }}
                    </el-button>
                  </template>
                </el-table-column>
              </el-table>
              <el-pagination
                v-if="currentAuthorizations.length > authorizationPageSize"
                class="list-pagination"
                v-model:current-page="authorizationPage"
                :page-size="authorizationPageSize"
                :total="currentAuthorizations.length"
                background
                layout="prev, pager, next"
              />
              <div v-if="historyAuthorizations.length" class="history-section">
                <el-button link type="primary" @click="showHistory = !showHistory">
                  {{ showHistory ? $t('workbenchHomeAgentAuthorization.hideHistory') : $t('workbenchHomeAgentAuthorization.showHistory', { count: historyAuthorizations.length }) }}
                </el-button>
                <el-table v-if="showHistory" :data="pagedHistoryAuthorizations" size="small" class="history-table">
                  <el-table-column :label="$t('workbenchHomeAgentAuthorization.agent')" min-width="140">
                    <template #default="{ row }">{{ row.clientName || '-' }}</template>
                  </el-table-column>
                  <el-table-column :label="$t('workbenchHomeAgentAuthorization.lastSeenAt')" width="170">
                    <template #default="{ row }">{{ formatTime(row.lastSeenAt) }}</template>
                  </el-table-column>
                  <el-table-column :label="$t('workbenchHomeAgentAuthorization.createdAtLabel')" width="170">
                    <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
                  </el-table-column>
                  <el-table-column :label="$t('workbenchHomeAgentAuthorization.statusLabel')" width="160">
                    <template #default="{ row }">
                      <el-tag :type="statusTagType(row)" size="small">{{ statusText(row) }}</el-tag>
                    </template>
                  </el-table-column>
                </el-table>
                <el-pagination
                  v-if="showHistory && historyAuthorizations.length > historyPageSize"
                  class="list-pagination"
                  v-model:current-page="historyPage"
                  :page-size="historyPageSize"
                  :total="historyAuthorizations.length"
                  background
                  layout="prev, pager, next"
                />
              </div>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane name="connect" :label="$t('workbenchHomeAgentAuthorization.tabConnect')">
          <div v-loading="loading" class="pane-body">
            <div v-if="showCreateEntryHint" class="create-entry-hint">
              <span class="create-entry-hint__icon">!</span>
              <div class="create-entry-hint__body">
                <div class="create-entry-hint__title">{{ $t('workbenchHomeAgentGateway.createEntryHintTitle') }}</div>
                <div v-for="step in createEntryHintSteps" :key="step.no" class="create-entry-hint__step">
                  <span class="create-entry-hint__no">{{ step.no }}</span>
                  <span>{{ $t(step.textKey) }}</span>
                  <el-button
                    v-if="step.action"
                    link
                    type="primary"
                    class="create-entry-hint__action"
                    @click="goEnableEmployeeAccess"
                  >
                    {{ $t('workbenchHomeAgentGateway.createEntryHintGoEnable') }}
                  </el-button>
                </div>
                <div class="create-entry-hint__note">
                  <b>{{ $t('workbenchHomeAgentGateway.createEntryHintNoteLabel') }}</b>{{ $t('workbenchHomeAgentGateway.createEntryHintMissingBuild') }}
                </div>
              </div>
            </div>
            <div class="section">
              <div class="description">{{ $t('workbenchHomeAgentAuthorization.connectDescription') }}</div>

              <div class="method-section">
                <div class="method-title">{{ $t('workbenchHomeAgentAuthorization.autoAuthTitle') }}</div>
                <div class="description auto-auth-description">{{ $t('workbenchHomeAgentAuthorization.autoAuthDescription') }}</div>
                <div :class="{ 'access-disabled': !props.accessEnabled }">
                  <AgentGatewayOnboarding
                    :mcp-url="connectOptions.mcpUrl"
                    :is-local-address="connectOptions.isLocalAddress"
                  />
                </div>
              </div>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>

      <el-dialog
        v-model="editVisible"
        :title="$t('workbenchHomeAgentAuthorization.editAuthorizationTitle')"
        width="760px"
      >
        <div class="edit-authorization">
          <div class="description">{{ $t('workbenchHomeAgentAuthorization.editAuthorizationDescription') }}</div>
          <el-form label-width="110px" label-position="left" class="edit-form">
            <el-form-item :label="$t('workbenchHomeAgentAuthorization.appScope')">
              <el-radio-group v-model="editForm.appScopeMode">
                <el-radio value="all_visible">{{ $t('workbenchHomeAgentAuthorization.allVisibleApps') }}</el-radio>
                <el-radio value="selected">{{ $t('workbenchHomeAgentAuthorization.editAppScopeSelected') }}</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item v-if="editForm.appScopeMode === 'selected'" :label="$t('workbenchHomeAgentAuthorization.editPickApps')">
              <el-select
                v-model="editForm.appIds"
                multiple
                filterable
                class="wide-input"
                :placeholder="$t('workbenchHomeAgentAuthorization.pickAppsPlaceholder')"
              >
                <el-option v-for="app in appOptions" :key="app.id" :label="app.name" :value="app.id" />
              </el-select>
              <div v-if="!appOptions.length" class="description">
                {{ $t('workbenchHomeAgentAuthorization.editNoApps') }}
              </div>
            </el-form-item>
            <el-form-item v-if="editCanEditTools" :label="$t('workbenchHomeAgentAuthorization.editTools')">
              <el-checkbox-group v-model="editForm.tools" class="edit-tools-grid">
                <el-checkbox v-for="tool in editToolOptions" :key="tool.name" :value="tool.name">
                  {{ $t(tool.label) }}
                </el-checkbox>
              </el-checkbox-group>
              <div class="description block-hint">{{ $t('workbenchHomeAgentAuthorization.toolsHint') }}</div>
            </el-form-item>
            <el-form-item v-if="editCanEditTask" :label="$t('workbenchHomeAgentAuthorization.taskAuthorization')">
              <el-switch v-model="editTaskEnabled" />
              <span class="description inline-hint">{{ $t('workbenchHomeAgentAuthorization.taskAuthorizationHint') }}</span>
            </el-form-item>
            <el-form-item v-if="editCanEditRisk" :label="$t('workbenchHomeAgentAuthorization.editRiskCeiling')">
              <el-radio-group v-model="editForm.riskCeiling">
                <el-radio value="L1">{{ $t('workbenchHomeAgentAuthorization.editRiskL1') }}</el-radio>
                <el-radio value="L2">{{ $t('workbenchHomeAgentAuthorization.editRiskL2') }}</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item v-if="editCanEditApproval" :label="$t('workbenchHomeAgentAuthorization.editApprovalMode')">
              <el-radio-group v-model="editForm.approvalMode">
                <el-radio v-for="mode in editApprovalOptions" :key="mode" :value="mode">
                  {{ approvalModeLabel(mode) }}
                </el-radio>
              </el-radio-group>
              <div class="description block-hint">{{ $t(editApprovalHintKey) }}</div>
              <div v-if="editTaskEnabled && editApprovalOptions.length > 1" class="description block-hint">
                {{ $t('workbenchHomeAgentAuthorization.taskDecisionApprovalHint') }}
              </div>
            </el-form-item>
            <el-form-item :label="$t('workbenchHomeAgentAuthorization.editExpiresInDays')">
              <el-input-number
                v-model="editForm.expiresInDays"
                :min="1"
                :max="editExpiresMaxDays"
                controls-position="right"
                class="short-input"
              />
              <span class="description inline-hint">
                {{ $t('workbenchHomeAgentAuthorization.editExpiresHint', { days: editExpiresMaxDays }) }}
              </span>
            </el-form-item>
          </el-form>
          <div class="description">{{ $t('workbenchHomeAgentAuthorization.editImmutableNote') }}</div>
          <div v-if="editDiffLines.length" class="edit-diff">
            <div class="section-title">{{ $t('workbenchHomeAgentAuthorization.editChangesTitle') }}</div>
            <div v-for="line in editDiffLines" :key="line" class="description">· {{ line }}</div>
          </div>
        </div>
        <template #footer>
          <el-button @click="editVisible = false">{{ $t('workbenchHomeAgentAuthorization.cancel') }}</el-button>
          <el-button type="primary" :loading="editSaving" :disabled="!editDiffLines.length" @click="saveEditAuthorization">
            {{ $t('workbenchHomeAgentAuthorization.save') }}
          </el-button>
        </template>
      </el-dialog>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import i18next from 'i18next';
import { usePassportStore, useShareNocodeCacheStore } from '@renderer/stores';
import AgentGatewayOnboarding from './components/AgentGatewayOnboarding.vue';
import {
  AGENT_TOOL_GROUPS,
  AGENT_TOOL_OPTIONS,
} from './agentToolOptions';

const props = withDefaults(defineProps<{
  accessEnabled?: boolean;
  initialSection?: AuthorizationSection;
  createEntry?: boolean;
}>(), {
  accessEnabled: true,
  createEntry: false,
});

type AppScope = { mode: 'all_visible' } | { mode: 'selected'; appIds: string[] };
type ApprovalMode = 'ask' | 'auto' | 'full';
type AuthorizationRow = {
  sessionId: string;
  agentClientId: string;
  clientName: string;
  clientType?: string;
  authMethod: string;
  status: string;
  expired: boolean;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  revokeReason?: string | null;
  grant: {
    grantId: string;
    status: string;
    expired: boolean;
    appScope: AppScope;
    toolScope: { tools: string[]; writeTools?: string[] };
    riskCeiling?: string;
    approvalMode?: ApprovalMode;
    expiresAt: number;
    revokedAt: number | null;
  } | null;
};
type ConnectOptions = {
  taskActionsEnabled: boolean;
  approvalModesEnabled: boolean;
  maxApprovalMode: ApprovalMode;
  maxGrantTtlDays: number;
  mcpUrl: string;
  isLocalAddress: boolean;
  
  employeeAccessEnabled?: boolean;
};

type AgentQuotaSnapshot = {
  daily?: {
    limit: number;
    used: number;
    remaining: number;
    dayKey: string;
  };
  monthly?: {
    limit: number;
    used: number;
    remaining: number;
    monthKey: string;
  };
};

type EditFormState = {
  appScopeMode: 'all_visible' | 'selected';
  appIds: string[];
  tools: string[];
  riskCeiling: 'L1' | 'L2';
  approvalMode: ApprovalMode;
  expiresInDays: number;
};
type AuthorizationSection = 'authorizations' | 'connect';

const TOOL_OPTIONS = AGENT_TOOL_OPTIONS;
const TASK_DECISION_TOOL = 'propose_task_decision';
const READ_MAX_DAYS = 90;
const READ_DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const shareNocodeCacheStore = useShareNocodeCacheStore();
const passportState = usePassportStore();
const router = useRouter();
const isAdmin = computed(() => passportState.account?.isAdmin === true);
const loading = ref(false);
const activeSection = ref<AuthorizationSection>(props.initialSection || 'authorizations');

watch(() => props.initialSection, section => {
  if (section && section !== activeSection.value) {
    activeSection.value = section;
    void ensureSection(section);
  }
});
const loadedSections = reactive<Record<AuthorizationSection, boolean>>({
  authorizations: false,
  connect: false,
});
const connectOptions = ref<ConnectOptions>({
  taskActionsEnabled: false,
  approvalModesEnabled: true,
  maxApprovalMode: 'full',
  maxGrantTtlDays: READ_MAX_DAYS,
  mcpUrl: '',
  isLocalAddress: false,
  employeeAccessEnabled: undefined,
});
const needsAccessSetup = computed(() => (isAdmin.value
  ? connectOptions.value.employeeAccessEnabled === false
  : !props.accessEnabled));
const showCreateEntryHint = computed(() => (
  props.createEntry || (isAdmin.value && connectOptions.value.employeeAccessEnabled === false)
));
const createEntryHintSteps = computed(() => {
  const steps: Array<{ no: number; textKey: string; action?: boolean }> = [];
  if (needsAccessSetup.value) {
    steps.push({
      no: 1,
      textKey: isAdmin.value
        ? 'workbenchHomeAgentGateway.createEntryHintStep1Admin'
        : 'workbenchHomeAgentGateway.createEntryHintStep1',
      action: isAdmin.value,
    });
  }
  steps.push({ no: steps.length + 1, textKey: 'workbenchHomeAgentGateway.createEntryHintStep2' });
  steps.push({ no: steps.length + 1, textKey: 'workbenchHomeAgentGateway.createEntryHintStep3' });
  return steps;
});

function goEnableEmployeeAccess() {
  void router.push({ path: '/organize', query: { tab: 'agentGateway' } });
}
const appOptions = ref<Array<{ id: string; name: string }>>([]);
const authorizations = ref<AuthorizationRow[]>([]);
const quotaSnapshot = ref<AgentQuotaSnapshot | null>(null);
const quotaSummary = computed(() => {
  const snapshot = quotaSnapshot.value;
  if (!snapshot) return '';
  const daily = snapshot.daily;
  const monthly = snapshot.monthly;
  if (!daily || !monthly) return '';
  return i18next.t('workbenchHomeAgentAuthorization.quotaSummary', {
    dailyRemaining: daily.remaining,
    dailyLimit: daily.limit,
    monthlyRemaining: monthly.remaining,
    monthlyLimit: monthly.limit,
  });
});
const showHistory = ref(false);
const currentAuthorizations = computed(() => authorizations.value
  .filter(row => isActive(row))
  .sort((left, right) => (
    (right.lastSeenAt || 0) - (left.lastSeenAt || 0) || right.createdAt - left.createdAt
  )));
const historyAuthorizations = computed(() => authorizations.value
  .filter(row => !isActive(row))
  .sort((left, right) => (
    (right.revokedAt || right.expiresAt) - (left.revokedAt || left.expiresAt)
    || right.createdAt - left.createdAt
  )));
const authorizationPage = ref(1);
const authorizationPageSize = 10;
const pagedAuthorizations = computed(() => {
  const start = (authorizationPage.value - 1) * authorizationPageSize;
  return currentAuthorizations.value.slice(start, start + authorizationPageSize);
});
watch(
  () => currentAuthorizations.value.length,
  (length) => {
    const maxPage = Math.max(1, Math.ceil(length / authorizationPageSize));
    if (authorizationPage.value > maxPage) authorizationPage.value = maxPage;
  },
);
const historyPage = ref(1);
const historyPageSize = 10;
const pagedHistoryAuthorizations = computed(() => {
  const start = (historyPage.value - 1) * historyPageSize;
  return historyAuthorizations.value.slice(start, start + historyPageSize);
});
watch(
  () => historyAuthorizations.value.length,
  (length) => {
    const maxPage = Math.max(1, Math.ceil(length / historyPageSize));
    if (historyPage.value > maxPage) historyPage.value = maxPage;
  },
);
const editVisible = ref(false);
const editSaving = ref(false);
const editRow = ref<AuthorizationRow | null>(null);
const editForm = reactive<EditFormState>({
  appScopeMode: 'all_visible',
  appIds: [],
  tools: [],
  riskCeiling: 'L1',
  approvalMode: 'ask',
  expiresInDays: READ_DEFAULT_DAYS,
});

const appNameMap = computed(() => new Map(appOptions.value.map(app => [app.id, app.name])));

const editScopes = computed(() => editRow.value?.scopes || []);
const editWantsWrite = computed(() => editScopes.value.includes('app:data:write'));
const editWantsBuild = computed(() => editScopes.value.includes('app:build'));
const editWantsData = computed(() => editScopes.value.some(scope => scope.startsWith('app:data:')));
const editCanEditTools = computed(() => editWantsData.value);
const editCanEditRisk = computed(() => editWantsWrite.value);
const editCanEditTask = computed(() => editWantsData.value && connectOptions.value.taskActionsEnabled);
const editTaskEnabled = computed({
  get: () => editForm.tools.includes(TASK_DECISION_TOOL),
  set: (enabled: boolean) => {
    editForm.tools = enabled
      ? [...editForm.tools.filter(tool => tool !== TASK_DECISION_TOOL), TASK_DECISION_TOOL]
      : editForm.tools.filter(tool => tool !== TASK_DECISION_TOOL);
  },
});
const editCanEditApproval = computed(() => (
  editWantsWrite.value || editWantsBuild.value || editTaskEnabled.value
));
const editFullApprovalAvailable = computed(() => editWantsWrite.value && editForm.riskCeiling === 'L2');
const editApprovalHintKey = computed(() => {
  if (editWantsWrite.value) {
    return editFullApprovalAvailable.value
      ? 'workbenchHomeAgentAuthorization.approvalModeHintWrite'
      : 'workbenchHomeAgentAuthorization.approvalModeHintWriteNoFull';
  }
  return editWantsBuild.value
    ? 'workbenchHomeAgentAuthorization.approvalModeHintBuild'
    : 'workbenchHomeAgentAuthorization.approvalModeHintTask';
});
const editToolOptions = computed(() => TOOL_OPTIONS.filter(tool => tool.name !== TASK_DECISION_TOOL));
const editApprovalOptions = computed<ApprovalMode[]>(() => {
  if (!connectOptions.value.approvalModesEnabled) return ['ask'];
  const maxIndex = APPROVAL_MODE_ORDER.indexOf(connectOptions.value.maxApprovalMode || 'full');
  const options = APPROVAL_MODE_ORDER.slice(0, Math.max(maxIndex, 0) + 1);
  
  const keepFull = editRow.value?.grant?.approvalMode === 'full';
  return options.filter(mode => mode !== 'full' || editFullApprovalAvailable.value || keepFull);
});
const editExpiresMaxDays = computed(() => connectOptions.value.maxGrantTtlDays || READ_MAX_DAYS);

const editDiff = computed(() => {
  const grant = editRow.value?.grant;
  const lines: string[] = [];
  const widenParts: string[] = [];
  if (!grant) return { lines, widenParts, changed: false };

  const previousScope = grant.appScope;
  const previousIds = previousScope?.mode === 'selected' ? previousScope.appIds : [];
  if (previousScope?.mode === 'all_visible' && editForm.appScopeMode === 'selected') {
    lines.push(i18next.t('workbenchHomeAgentAuthorization.editAppScopeToSelected'));
  } else if (previousScope?.mode === 'selected' && editForm.appScopeMode === 'all_visible') {
    lines.push(i18next.t('workbenchHomeAgentAuthorization.editAppScopeToAllVisible'));
    widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenAllVisible'));
  } else if (editForm.appScopeMode === 'selected') {
    const added = editForm.appIds.filter(id => !previousIds.includes(id));
    const removed = previousIds.filter(id => !editForm.appIds.includes(id));
    if (added.length) {
      lines.push(i18next.t('workbenchHomeAgentAuthorization.editAddedCount', { count: added.length }));
      widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenAppScope', { count: added.length }));
    }
    if (removed.length) {
      lines.push(i18next.t('workbenchHomeAgentAuthorization.editRemovedCount', { count: removed.length }));
    }
  }

  if (editCanEditTools.value) {
    const previousTools = grant.toolScope?.tools || [];
    const added = editForm.tools.filter(tool => !previousTools.includes(tool));
    const removed = previousTools.filter(tool => !editForm.tools.includes(tool));
    if (added.length) {
      lines.push(i18next.t('workbenchHomeAgentAuthorization.editToolsAdded', { count: added.length }));
      widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenTools', { count: added.length }));
    }
    if (removed.length) {
      lines.push(i18next.t('workbenchHomeAgentAuthorization.editToolsRemoved', { count: removed.length }));
    }
  }

  const previousRisk = grant.riskCeiling === 'L2' ? 'L2' : grant.riskCeiling === 'L1' ? 'L1' : 'L0';
  if (editCanEditRisk.value && previousRisk !== editForm.riskCeiling) {
    lines.push(i18next.t('workbenchHomeAgentAuthorization.editRiskChanged', {
      from: previousRisk,
      to: editForm.riskCeiling,
    }));
    if (editForm.riskCeiling === 'L2' && previousRisk === 'L1') {
      widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenRisk'));
    }
  }

  const previousApproval = grant.approvalMode || 'ask';
  if (editCanEditApproval.value && previousApproval !== editForm.approvalMode) {
    lines.push(i18next.t('workbenchHomeAgentAuthorization.editApprovalChanged', {
      from: approvalModeLabel(previousApproval),
      to: approvalModeLabel(editForm.approvalMode),
    }));
    if (APPROVAL_MODE_ORDER.indexOf(editForm.approvalMode) > APPROVAL_MODE_ORDER.indexOf(previousApproval)) {
      widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenApproval', {
        mode: approvalModeLabel(editForm.approvalMode),
      }));
    }
  }

  const currentDays = Math.max(1, Math.ceil((grant.expiresAt - Date.now()) / DAY_MS));
  if (editForm.expiresInDays !== currentDays) {
    lines.push(i18next.t('workbenchHomeAgentAuthorization.editExpiresChanged', {
      from: currentDays,
      to: editForm.expiresInDays,
    }));
    if (editForm.expiresInDays > currentDays) {
      widenParts.push(i18next.t('workbenchHomeAgentAuthorization.editWidenExpires', {
        days: editForm.expiresInDays,
      }));
    }
  }

  return { lines, widenParts, changed: lines.length > 0 };
});
const editDiffLines = computed(() => editDiff.value.lines);

const APPROVAL_MODE_ORDER: ApprovalMode[] = ['ask', 'auto', 'full'];
const APPROVAL_MODE_LABELS: Record<ApprovalMode, string> = {
  ask: 'workbenchHomeAgentAuthorization.approvalModeAsk',
  auto: 'workbenchHomeAgentAuthorization.approvalModeAuto',
  full: 'workbenchHomeAgentAuthorization.approvalModeFull',
};

function approvalModeLabel(mode: ApprovalMode) {
  return i18next.t(APPROVAL_MODE_LABELS[mode] || mode);
}

function downgradeOptions(current: ApprovalMode): ApprovalMode[] {
  const index = APPROVAL_MODE_ORDER.indexOf(current);
  return APPROVAL_MODE_ORDER.slice(0, Math.max(index, 0) + 1);
}

watch(editApprovalOptions, (options) => {
  if (!options.includes(editForm.approvalMode)) {
    editForm.approvalMode = options[options.length - 1];
  }
});

async function changeApprovalMode(row: AuthorizationRow, mode: ApprovalMode) {
  if (!row.grant || row.grant.approvalMode === mode) return;
  const confirmed = await ElMessageBox.confirm(
    i18next.t('workbenchHomeAgentAuthorization.approvalModeDowngradeConfirm', {
      mode: approvalModeLabel(mode),
    }),
    i18next.t('workbenchHomeAgentAuthorization.approvalMode'),
    { type: 'warning' },
  ).catch(() => null);
  if (!confirmed) {
    await loadAuthorizations();
    return;
  }
  try {
    await axios.patch(`/agent/v1/me/grants/${row.grant.grantId}`, {
      approvalMode: mode,
    });
    ElMessage.success(i18next.t('workbenchHomeAgentAuthorization.approvalModeChangeSuccess'));
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(
      error,
      i18next.t('workbenchHomeAgentAuthorization.approvalModeChangeFailed'),
    ));
  }
  await loadAuthorizations();
}

async function openEditAuthorization(row: AuthorizationRow) {
  if (!row.grant || !isActive(row)) return;
  if (!connectOptions.value.mcpUrl) {
    await loadConnectOptions().catch(() => undefined);
  }
  if (!appOptions.value.length) {
    await loadAppOptions().catch(() => undefined);
  }
  editRow.value = row;
  const grant = row.grant;
  editForm.appScopeMode = grant.appScope?.mode === 'selected' ? 'selected' : 'all_visible';
  editForm.appIds = grant.appScope?.mode === 'selected' ? [...grant.appScope.appIds] : [];
  editForm.tools = [...(grant.toolScope?.tools || [])];
  editForm.riskCeiling = grant.riskCeiling === 'L2' ? 'L2' : 'L1';
  editForm.approvalMode = grant.approvalMode || 'ask';
  editForm.expiresInDays = Math.min(
    editExpiresMaxDays.value,
    Math.max(1, Math.ceil((grant.expiresAt - Date.now()) / DAY_MS)),
  );
  editVisible.value = true;
}

async function saveEditAuthorization() {
  const row = editRow.value;
  const grant = row?.grant;
  if (!row || !grant || !editDiff.value.changed) return;
  if (editCanEditTools.value && !editForm.tools.length) {
    ElMessage.error(i18next.t('workbenchHomeAgentAuthorization.pickToolsRequired'));
    return;
  }
  if (editForm.appScopeMode === 'selected' && !editForm.appIds.length) {
    ElMessage.error(i18next.t('workbenchHomeAgentAuthorization.pickAppsRequired'));
    return;
  }
  if (editDiff.value.widenParts.length) {
    const confirmed = await ElMessageBox.confirm(
      i18next.t('workbenchHomeAgentAuthorization.editWidenConfirm', {
        client: row.clientName || row.agentClientId,
        changes: editDiff.value.widenParts.join(i18next.t('workbenchHomeAgentAuthorization.appSeparator')),
      }),
      i18next.t('workbenchHomeAgentAuthorization.editAuthorizationTitle'),
      { type: 'warning' },
    ).catch(() => null);
    if (!confirmed) return;
  }
  const body: Record<string, unknown> = {
    appScope: editForm.appScopeMode === 'selected'
      ? { mode: 'selected', appIds: editForm.appIds }
      : { mode: 'all_visible' },
    expiresInDays: editForm.expiresInDays,
  };
  if (editCanEditTools.value) body.tools = editForm.tools;
  if (editCanEditRisk.value) body.riskCeiling = editForm.riskCeiling;
  if (editCanEditApproval.value) body.approvalMode = editForm.approvalMode;
  editSaving.value = true;
  try {
    await axios.patch(`/agent/v1/me/grants/${grant.grantId}`, body);
    ElMessage.success(i18next.t('workbenchHomeAgentAuthorization.editSaved'));
    editVisible.value = false;
    await loadAuthorizations();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentAuthorization.editSaveFailed')));
  } finally {
    editSaving.value = false;
  }
}

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}

function isActive(row: AuthorizationRow) {
  if (row.revokedAt || row.grant?.revokedAt) return false;
  const now = Date.now();
  if (row.expired || row.expiresAt <= now) return false;
  return !(row.grant && (row.grant.expired || row.grant.expiresAt <= now));
}

function statusText(row: AuthorizationRow) {
  if (row.revokeReason === 'reauthorized') {
    return i18next.t('workbenchHomeAgentAuthorization.supersededByReauth');
  }
  if (row.revokedAt || row.grant?.revokedAt) return i18next.t('workbenchHomeAgentAuthorization.revoked');
  if (!isActive(row)) return i18next.t('workbenchHomeAgentAuthorization.expired');
  return i18next.t('workbenchHomeAgentAuthorization.currentConnection');
}

function statusTagType(row: AuthorizationRow) {
  if (row.revokeReason === 'reauthorized') return 'info';
  if (row.revokedAt || row.grant?.revokedAt) return 'info';
  if (!isActive(row)) return 'warning';
  return 'success';
}

function formatAppScope(scope?: AppScope | null) {
  if (!scope || scope.mode === 'all_visible') return i18next.t('workbenchHomeAgentAuthorization.allVisibleApps');
  if (!scope.appIds.length) return '-';
  return scope.appIds.map(id => appNameMap.value.get(id) || id).join(i18next.t('workbenchHomeAgentAuthorization.appSeparator'));
}

function formatTools(tools?: string[]) {
  if (!tools?.length) return '-';
  return TOOL_OPTIONS
    .filter(tool => tools.includes(tool.name))
    .map(tool => i18next.t(tool.label))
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

function formatDataPermission(grant?: AuthorizationRow['grant']) {
  if (!grant?.riskCeiling || grant.riskCeiling === 'L0') {
    return i18next.t('workbenchHomeAgentAuthorization.dataPermissionReadOnly');
  }
  return grant.riskCeiling === 'L2'
    ? i18next.t('workbenchHomeAgentAuthorization.dataPermissionL2')
    : i18next.t('workbenchHomeAgentAuthorization.dataPermissionL1');
}

async function loadAppOptions() {
  const summaries = await shareNocodeCacheStore.getShareNocodeSummaries();
  appOptions.value = summaries
    .map(item => ({ id: item.meta.id, name: item.meta.name || item.meta.id }))
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
}

async function loadAuthorizations() {
  const { data } = await axios.get<AuthorizationRow[]>('/agent/v1/me/authorizations');
  authorizations.value = (data || []).filter(row => Boolean(row.grant));
}

async function loadQuota() {
  try {
    const { data } = await axios.get<AgentQuotaSnapshot>('/agent/v1/me/quota');
    quotaSnapshot.value = data || null;
  } catch {
    quotaSnapshot.value = null;
  }
}

async function loadConnectOptions() {
  const { data } = await axios.get<ConnectOptions>('/agent/v1/me/connect-options');
  connectOptions.value = {
    taskActionsEnabled: data?.taskActionsEnabled === true,
    approvalModesEnabled: data?.approvalModesEnabled !== false,
    maxApprovalMode: data?.maxApprovalMode || 'full',
    maxGrantTtlDays: Number(data?.maxGrantTtlDays) || READ_MAX_DAYS,
    mcpUrl: data?.mcpUrl || '',
    isLocalAddress: data?.isLocalAddress === true,
    employeeAccessEnabled: typeof data?.employeeAccessEnabled === 'boolean'
      ? data.employeeAccessEnabled
      : undefined,
  };
}

async function loadSection(section: AuthorizationSection) {
  if (section === 'authorizations') {
    await Promise.all([loadAuthorizations(), loadQuota()]);
  }
  if (section === 'connect') {
    await Promise.all([
      loadConnectOptions(),
      loadAppOptions(),
      loadAuthorizations().catch(() => undefined),
    ]);
  }
  loadedSections[section] = true;
}

async function ensureSection(section: AuthorizationSection) {
  if (loadedSections[section]) return;
  loading.value = true;
  try {
    await loadSection(section);
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentAuthorization.loadFailed')));
  } finally {
    loading.value = false;
  }
}

function onSectionChange(name: string | number) {
  void ensureSection(name as AuthorizationSection);
}

async function refreshActiveSection() {
  loadedSections[activeSection.value] = false;
  await ensureSection(activeSection.value);
}

async function revokeAuthorization(row: AuthorizationRow) {
  const confirmed = await ElMessageBox.confirm(
    i18next.t('workbenchHomeAgentAuthorization.revokeConfirm'),
    i18next.t('workbenchHomeAgentAuthorization.revoke'),
    { type: 'warning' },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    await axios.delete(`/agent/v1/me/sessions/${row.sessionId}`);
    ElMessage.success(i18next.t('workbenchHomeAgentAuthorization.revokedSuccess'));
    await loadAuthorizations();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, i18next.t('workbenchHomeAgentAuthorization.revokeFailed')));
  }
}

onMounted(() => {
  void ensureSection(activeSection.value);
});
</script>

<style scoped lang="scss">
.workbench-home-agent-authorizations {
  height: 100%;
  overflow: auto;

  .content {
    min-height: 480px;
    padding: 24px;
    background: var(--bg-color-page);
    border-radius: 4px;
  }

  .access-disabled {
    opacity: 0.55;
    pointer-events: none;
  }

  .create-entry-hint {
    display: flex;
    gap: 16px;
    margin-bottom: 16px;
    padding: 18px 20px 16px;
    border: 1px solid #c6e0ff;
    border-radius: 8px;
    background: #f1f8ff;

    &__icon {
      flex: none;
      width: 18px;
      height: 18px;
      margin-top: 3px;
      border: 1px solid #1f77ff;
      border-radius: 50%;
      background: #fff;
      color: #1f77ff;
      font-size: 11px;
      font-weight: 600;
      line-height: 16px;
      text-align: center;
    }

    &__body {
      min-width: 0;
    }

    &__title {
      margin-bottom: 18px;
      color: #1d2129;
      font-size: 14px;
      font-weight: 600;
      line-height: 22px;
    }

    &__step {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      color: #1d2129;
      font-size: 13px;
      line-height: 22px;

      & + & {
        margin-top: 12px;
      }
    }

    &__no {
      flex: none;
      width: 16px;
      height: 16px;
      margin-top: 3px;
      border-radius: 50%;
      background: #1f77ff;
      color: #fff;
      font-size: 10px;
      font-weight: 600;
      line-height: 16px;
      text-align: center;
    }

    &__action {
      flex: none;
      padding: 0;
      font-size: 13px;
      line-height: 22px;
    }

    &__note {
      margin-top: 14px;
      padding-top: 10px;
      border-top: 1px dashed #c6e0ff;
      color: #86909c;
      font-size: 12px;
      line-height: 20px;

      b {
        color: #4e5969;
        font-weight: 600;
      }
    }
  }

  .section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: 20px;
  }

  .section-tabs {
    :deep(.el-tabs__header) {
      margin-bottom: 16px;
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
    font-size: 16px;
    font-weight: 600;
  }

  .description {
    margin-top: 6px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .quota-summary {
    margin-bottom: 12px;
  }

  .block-hint {
    flex-basis: 100%;
  }

  .auto-auth-description {
    line-height: 20px;
    white-space: pre-line;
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

  .history-section {
    margin-top: 12px;

    .history-table {
      margin-top: 8px;
    }
  }

  .method-section {
    margin-top: 20px;
  }

  .method-title {
    margin: 20px 0 12px;
    color: var(--text-color-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .method-section .method-title {
    margin-top: 0;
  }

  .short-input {
    width: 220px;
  }

  .wide-input {
    width: 420px;
  }

  .inline-hint {
    margin-left: 12px;
    margin-top: 0;
  }

  .edit-form {
    margin-top: 12px;
  }

  .edit-tools-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: 12px;
    row-gap: 4px;
    width: 100%;

    :deep(.el-checkbox) {
      height: auto;
      min-height: 32px;
      margin-right: 0;
      white-space: normal;
    }

    :deep(.el-checkbox__label) {
      line-height: 20px;
      white-space: nowrap;
    }
  }

  .edit-diff {
    margin-top: 12px;
    padding: 12px;
    background: var(--bg-color-overlay);
    border-radius: 4px;

    .section-title {
      margin-bottom: 6px;
    }
  }

  .list-pagination {
    justify-content: flex-end;
    margin-top: 12px;
  }

  .authorizations-table {
    :deep(.el-scrollbar__bar.is-horizontal) {
      height: 8px;
      opacity: 1;
    }
  }
}
</style>
