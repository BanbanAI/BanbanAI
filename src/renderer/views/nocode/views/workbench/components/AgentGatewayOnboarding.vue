<template>
  <div class="agent-gateway-onboarding">
    <el-alert
      v-if="isLocalAddress"
      :title="$t('workbenchHomeAgentGateway.localAddressWarning')"
      type="warning"
      :closable="false"
      show-icon
      class="address-alert"
    />

    <div class="wizard-group">
      <div class="wizard-group-title">{{ $t('workbenchHomeAgentGateway.autoGroupTitle') }}</div>
      <div class="wizard-group-description">{{ $t('workbenchHomeAgentGateway.autoGroupDescription') }}</div>
      <div class="wizard-actions">
        <el-button type="primary" :disabled="!mcpUrl" @click="copy(connectCommand)">
          {{ $t('workbenchHomeAgentGateway.copyConnectCommand') }}
        </el-button>
      </div>
      <div class="connect-command">{{ connectCommand }}</div>
    </div>

    <div class="wizard-group">
      <div class="wizard-group-title">{{ $t('workbenchHomeAgentGateway.manualGroupTitle') }}</div>
      <div class="wizard-group-description">{{ $t('workbenchHomeAgentGateway.manualGroupDescription') }}</div>
      <ol class="wizard-steps">
        <li v-for="(item, index) in steps" :key="index" class="wizard-step">
          <span class="wizard-step-index">{{ index + 1 }}</span>
          <div>
            <div class="wizard-step-title">{{ item.title }}</div>
            <div class="wizard-step-description">{{ item.description }}</div>
          </div>
        </li>
      </ol>
      <div class="wizard-actions">
        <el-button :disabled="!mcpUrl" @click="copy(mcpUrl)">
          {{ $t('workbenchHomeAgentGateway.copyMcpUrl') }}
        </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ElMessage } from 'element-plus';
import i18next from 'i18next';
import { copyText as writeClipboardText } from '@renderer/utils';
import {
  AGENT_GATEWAY_ONBOARDING_STEPS,
  formatAgentGatewayStep,
} from '../agentGatewayClientProfiles';

const props = defineProps<{
  mcpUrl: string;
  isLocalAddress?: boolean;
}>();

const steps = computed(() => AGENT_GATEWAY_ONBOARDING_STEPS.map(item => ({
  title: i18next.t(item.titleKey),
  description: formatAgentGatewayStep(i18next.t(item.descriptionKey), { mcpUrl: props.mcpUrl }),
})));

const connectCommand = computed(() => formatAgentGatewayStep(
  i18next.t('workbenchHomeAgentGateway.connectCommand'),
  { mcpUrl: props.mcpUrl },
));

async function copy(value: string) {
  if (!value) return;
  try {
    await writeClipboardText(value);
    ElMessage.success(i18next.t('workbenchHomeAgentGateway.copied'));
  } catch {
    ElMessage.error(i18next.t('workbenchHomeAgentGateway.copyFailed'));
  }
}
</script>

<style scoped lang="scss">
.agent-gateway-onboarding {
  .address-alert {
    margin-top: 12px;
  }

  .wizard-group {
    margin-top: 16px;

    & + & {
      margin-top: 24px;
    }
  }

  .wizard-group-title {
    color: var(--text-color-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .wizard-group-description {
    margin-top: 4px;
    color: var(--text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }

  .wizard-steps {
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    max-width: 960px;
  }

  .wizard-step {
    display: flex;
    gap: 10px;
    margin-bottom: 12px;

    &:last-child {
      margin-bottom: 0;
    }
  }

  .wizard-step-index {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 22px;
    width: 22px;
    height: 22px;
    margin-top: 1px;
    border-radius: 50%;
    background: var(--color-primary-light-9, #ecf2ff);
    color: var(--color-primary);
    font-size: 12px;
    font-weight: 600;
  }

  .wizard-step-title {
    font-size: 13px;
    font-weight: 600;
  }

  .wizard-step-description {
    margin-top: 2px;
    color: var(--text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
    overflow-wrap: break-word;
  }

  .wizard-actions {
    display: flex;
    align-items: center;
    margin-top: 16px;
    gap: 12px;
  }

  .connect-command {
    margin-top: 8px;
    padding: 8px 10px;
    max-width: 960px;
    border: 1px dashed var(--border-color-light);
    border-radius: 6px;
    background: var(--bg-color-page);
    color: var(--text-color-secondary);
    font-family: Consolas, Monaco, monospace;
    font-size: 12px;
    line-height: 1.6;
    word-break: break-all;
  }
}
</style>
