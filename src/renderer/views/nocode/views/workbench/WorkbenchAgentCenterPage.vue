<template>
  <el-container class="workbench-agent-page">
    <el-header>
      <div class="workbench-header">
        <div class="header-left">
          <router-link to="/">
            <el-icon :size="24" color="var(--text-color-primary)"><i-workbench-back /></el-icon>
          </router-link>
          <div class="header-left-text">{{ $t("WorkbenchAiNav.aiAgent") }}</div>
        </div>
        <div class="header-right">
          <WorkBenchUserCard></WorkBenchUserCard>
        </div>
      </div>
    </el-header>
    <el-main class="workbench-agent-main">
      <WorkbenchHomeAgentCenter sync-route-tab />
    </el-main>
  </el-container>
</template>

<script setup lang='ts'>
import { usePassportStore } from '@renderer/stores';
import WorkbenchHomeAgentCenter from './WorkbenchHomeAgentCenter.vue';

const passportState = usePassportStore();

passportState.init();
</script>

<style scoped lang='scss'>
.workbench-agent-page {
  width: 100%;
  height: 100%;
  background-color: var(--bg-color-overlay);

  :deep(.el-header) {
    padding: 0 !important;

    --el-header-height: 64px;
  }

  .workbench-header {
    width: 100%;
    height: 100%;
    padding: 0 16px;
    background-color: #fff;
    border-bottom: 1px solid rgba(0, 0, 0, 0.1);
    display: flex;
    align-items: center;
    justify-content: space-between;

    .header-left,
    .header-right {
      display: flex;
      align-items: center;
      column-gap: 8px;
    }

    .header-left-text {
      color: var(--text-color-primary);
      font-size: 16px;
      line-height: 24px;
    }

    .el-icon {
      border-radius: 4px;
      cursor: var(--cursor-pointer);

      &:hover {
        background-color: var(--bg-color-overlay);
      }
    }
  }

  .workbench-agent-main {
    height: calc(100% - 64px);
    padding: 0;
  }
}
</style>
