<template>
  <div class="workbench-home-agent-center">
    <el-alert
      v-if="!accessEnabled"
      class="access-alert"
      type="warning"
      show-icon
      :closable="false"
      :title="$t('workbenchHomeAgentCenter.accessDisabledTitle')"
      :description="$t('workbenchHomeAgentCenter.accessDisabledDescription')"
    />
    <el-tabs v-model="activeTab" class="agent-tabs" @tab-change="onTabChange">
      <el-tab-pane name="authorizations" :label="$t('workbenchHomeAgentCenter.tabAuthorizations')">
        <WorkbenchHomeAgentAuthorizations
          v-if="visited.authorizations"
          :access-enabled="accessEnabled"
          :initial-section="requestedSection"
          :create-entry="createEntry"
        />
      </el-tab-pane>
      <el-tab-pane name="confirmations">
        <template #label>
          <span class="tab-label">
            {{ $t('workbenchHomeAgentCenter.tabConfirmations') }}
            <el-badge v-if="pendingCount > 0" :value="pendingCount" :max="99" />
          </span>
        </template>
        <WorkbenchHomeAgentWriteConfirmations
          v-if="visited.confirmations"
          :access-enabled="accessEnabled"
          @pending-changed="refreshPendingCount"
        />
      </el-tab-pane>
      <el-tab-pane name="usage" :label="$t('workbenchHomeAgentCenter.tabUsage')">
        <div v-if="visited.usage" class="usage-pane">
          <WorkbenchHomeAgentUsageRecords mode="me" />
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import axios from 'axios';
import { useAgentPendingStore } from '@renderer/stores';
import WorkbenchHomeAgentAuthorizations from './WorkbenchHomeAgentAuthorizations.vue';
import WorkbenchHomeAgentWriteConfirmations from './WorkbenchHomeAgentWriteConfirmations.vue';
import WorkbenchHomeAgentUsageRecords from './WorkbenchHomeAgentUsageRecords.vue';

type AgentTab = 'authorizations' | 'confirmations' | 'usage';
type AuthorizationSection = 'authorizations' | 'connect';
type ConnectOptions = { accessEnabled: boolean };

const props = withDefaults(defineProps<{ syncRouteTab?: boolean }>(), {
  syncRouteTab: false,
});

const route = useRoute();
const router = useRouter();
const agentPendingStore = useAgentPendingStore();
const AGENT_TABS = new Set<AgentTab>(['authorizations', 'confirmations', 'usage']);

function routeQueryTab(): string | undefined {
  return Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab;
}

function resolveRequestedTab(): AgentTab {
  if (!props.syncRouteTab) return 'authorizations';
  const requested = routeQueryTab();
  if (requested === 'connect') return 'authorizations';
  return requested && AGENT_TABS.has(requested as AgentTab) ? requested as AgentTab : 'authorizations';
}

const requestedSection = computed<AuthorizationSection | undefined>(() => (
  props.syncRouteTab && routeQueryTab() === 'connect' ? 'connect' : undefined
));
const createEntry = computed(() => (
  props.syncRouteTab && route.query.entry === 'create-app'
));

const activeTab = ref<AgentTab>(resolveRequestedTab());
const visited = reactive<Record<AgentTab, boolean>>({
  authorizations: true,
  confirmations: false,
  usage: false,
});
visited[activeTab.value] = true;
const pendingCount = computed(() => agentPendingStore.pendingCount);
const accessEnabled = ref(true);

function onTabChange(name: string | number) {
  visited[name as AgentTab] = true;
  void refreshAccessState();
}

async function refreshAccessState() {
  try {
    const { data } = await axios.get<ConnectOptions>('/agent/v1/me/connect-options');
    accessEnabled.value = data?.accessEnabled !== false;
  } catch {
    accessEnabled.value = true;
  }
}

watch(() => route.query.tab, () => {
  if (!props.syncRouteTab) return;
  const tab = resolveRequestedTab();
  activeTab.value = tab;
  visited[tab] = true;
});

watch(activeTab, tab => {
  visited[tab] = true;
  if (!props.syncRouteTab || route.query.tab === tab) return;
  void router.replace({ query: { ...route.query, tab } });
});

async function refreshPendingCount() {
  await agentPendingStore.refresh(true);
}

onMounted(() => {
  void refreshAccessState();
  void agentPendingStore.refresh();
});
</script>

<style scoped lang="scss">
.workbench-home-agent-center {
  height: 100%;
  overflow: auto;
  background: var(--bg-color-page);

  :deep(.agent-tabs > .el-tabs__header) {
    margin: 0;
    padding: 12px 24px 0;
  }

  .access-alert {
    margin: 12px 24px 0;
  }

  :deep(.el-tabs__content) {
    overflow: visible;
  }

  :deep(.workbench-home-agent-authorizations),
  :deep(.workbench-home-agent-write) {
    height: auto;
    overflow: visible;
  }

  .usage-pane {
    padding: 24px;
  }

  .tab-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  :deep(.tab-label .el-badge__content) {
    transform: translateY(-2px);
  }
}
</style>
