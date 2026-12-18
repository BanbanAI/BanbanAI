<template>
  <div class="workbench-home-agent-write">
    <div class="content">
      <div class="section-header">
        <div>
          <div class="title">{{ $t('workbenchHomeAgentWriteConfirmations.pageTitle') }}</div>
          <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.pageDescription') }}</div>
        </div>
        <el-button :loading="loading" @click="loadProposals">
          {{ $t('workbenchHomeAgentWriteConfirmations.refresh') }}
        </el-button>
      </div>

      <div class="tabs-bar">
        <el-tabs v-model="activeSection" class="section-tabs" @tab-change="onSectionChange">
          <el-tab-pane name="pending" :label="$t('workbenchHomeAgentWriteConfirmations.tabPending')" />
          <el-tab-pane name="all" :label="$t('workbenchHomeAgentWriteConfirmations.tabAll')" />
          <el-tab-pane name="undoable" :label="$t('workbenchHomeAgentWriteConfirmations.tabUndo')" />
        </el-tabs>
        <el-select
          v-if="activeSection === 'all'"
          v-model="statusFilter"
          class="status-filter"
          @change="onStatusFilterChange"
        >
          <el-option value="" :label="$t('workbenchHomeAgentWriteConfirmations.allStatuses')" />
          <el-option value="pending_approval" :label="statusText('pending_approval')" />
          <el-option value="succeeded" :label="statusText('succeeded')" />
          <el-option value="failed" :label="statusText('failed')" />
          <el-option value="rejected" :label="statusText('rejected')" />
          <el-option value="expired" :label="statusText('expired')" />
        </el-select>
      </div>

      <div v-loading="loading" class="pane-body">
        <template v-if="activeSection === 'undoable'">
          <div class="section">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.undoSectionTitle') }}</div>
            <div class="description undo-description">{{ $t('workbenchHomeAgentWriteConfirmations.undoHint') }}</div>
            <el-table :data="undoable" size="small" empty-text="-">
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.actionLabel')" width="110">
                <template #default="{ row }">{{ actionText(row.action) }}</template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.app')" min-width="140">
                <template #default="{ row }">{{ row.appName || '-' }}</template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.table')" min-width="120">
                <template #default="{ row }">{{ row.tableName || row.tableId || '-' }}</template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.record')" min-width="180">
                <template #default="{ row }">
                  {{ row.recordSummary || $t('workbenchHomeAgentWriteConfirmations.recordSummaryMissing') }}
                </template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.executedAt')" width="170">
                <template #default="{ row }">{{ formatTime(row.executedAt) }}</template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.undoExpiresAt')" width="170">
                <template #default="{ row }">{{ formatTime(row.undoExpiresAt) }}</template>
              </el-table-column>
              <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.operations')" width="90">
                <template #default="{ row }">
                  <el-button link type="primary" @click="createUndo(row)">
                    {{ $t('workbenchHomeAgentWriteConfirmations.undo') }}
                  </el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </template>

        <template v-else>
          <div v-if="hasSingleOnlyRows" class="batch-scope-hint">
            {{ $t('workbenchHomeAgentWriteConfirmations.batchScopeHint') }}
          </div>
          <div v-if="selectedRows.length" class="batch-bar">
            <span class="batch-count">
              {{ $t('workbenchHomeAgentWriteConfirmations.batchSelected', { count: selectedRows.length }) }}
            </span>
            <el-button
              type="primary"
              size="small"
              :loading="batchAction === 'confirm'"
              :disabled="batchAction !== null || !props.accessEnabled"
              @click="batchConfirm"
            >
              {{ $t('workbenchHomeAgentWriteConfirmations.batchConfirmButton', { count: selectedRows.length }) }}
            </el-button>
            <el-button
              type="danger"
              size="small"
              plain
              :loading="batchAction === 'reject'"
              :disabled="batchAction !== null"
              @click="batchReject"
            >
              {{ $t('workbenchHomeAgentWriteConfirmations.batchRejectButton', { count: selectedRows.length }) }}
            </el-button>
            <el-button size="small" link @click="clearSelection">
              {{ $t('workbenchHomeAgentWriteConfirmations.batchClearSelection') }}
            </el-button>
          </div>
          <el-table
            ref="proposalTableRef"
            :data="proposals"
            row-key="proposalId"
            size="small"
            empty-text="-"
            @selection-change="onSelectionChange"
          >
            <el-table-column type="selection" width="44" :selectable="isBatchSelectable" />
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.actionLabel')" width="130">
              <template #default="{ row }">{{ actionText(row.action) }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.agent')" min-width="120">
              <template #default="{ row }">{{ row.agentName || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.app')" min-width="140">
              <template #default="{ row }">{{ row.appName || row.appId }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.table')" min-width="110">
              <template #default="{ row }">
                {{ subjectText(row) }}
              </template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.risk')" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="row.riskLevel === 'L2' ? 'warning' : 'info'">{{ row.riskLevel }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.targetRecord')" min-width="170">
              <template #default="{ row }">{{ targetText(row) }}</template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.statusLabel')" width="110">
              <template #default="{ row }">
                <el-tag size="small" :type="statusTagType(row.status)">{{ statusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.expiresAt')" width="170">
              <template #default="{ row }">
                <span :title="formatTime(row.expiresAt)">{{ expiresAtText(row) }}</span>
              </template>
            </el-table-column>
            <el-table-column :label="$t('workbenchHomeAgentWriteConfirmations.operations')" width="180">
              <template #default="{ row }">
                <el-button link type="primary" @click="openDetail(row)">
                  {{ $t('workbenchHomeAgentWriteConfirmations.view') }}
                </el-button>
                <template v-if="row.confirmable">
                  <el-button link type="primary" :disabled="!props.accessEnabled" @click="confirmProposal(row)">
                    {{ $t('workbenchHomeAgentWriteConfirmations.confirm') }}
                  </el-button>
                  <el-button link type="danger" @click="rejectProposal(row)">
                    {{ $t('workbenchHomeAgentWriteConfirmations.reject') }}
                  </el-button>
                </template>
                <el-button v-if="row.undoable" link type="warning" @click="createUndo(row)">
                  {{ $t('workbenchHomeAgentWriteConfirmations.undo') }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-pagination
            v-if="total > pageSize"
            class="list-pagination"
            v-model:current-page="page"
            :page-size="pageSize"
            :total="total"
            background
            layout="prev, pager, next"
            @current-change="loadProposals"
          />
        </template>
      </div>
      <el-dialog v-model="detailVisible" :title="$t('workbenchHomeAgentWriteConfirmations.detailTitle')" width="640px">
        <template v-if="detail">
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.actionLabel')">
              {{ actionText(detail.action) }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.agent')">
              {{ detail.agentName || '-' }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.app')">
              {{ detail.appName || detail.appId || '-' }}
            </el-descriptions-item>
            <el-descriptions-item
              v-if="detail.kind === 'record_write' || detail.kind === 'record_import'"
              :label="$t('workbenchHomeAgentWriteConfirmations.table')"
            >
              {{ detail.tableName || detail.tableId }}
            </el-descriptions-item>
            <el-descriptions-item
              v-if="detail.kind === 'app_access'"
              :label="$t('workbenchHomeAgentWriteConfirmations.permissionType')"
            >
              {{ permissionTypeText(detail) }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.risk')">
              {{ detail.riskLevel }}
            </el-descriptions-item>
            <el-descriptions-item
              :label="$t(detail.kind === 'org_manage'
                ? 'workbenchHomeAgentWriteConfirmations.orgTarget'
                : 'workbenchHomeAgentWriteConfirmations.targetRecord')"
            >
              {{ targetText(detail) }}
            </el-descriptions-item>
            <el-descriptions-item
              v-if="detail.kind === 'record_write'"
              :label="$t('workbenchHomeAgentWriteConfirmations.flow')"
            >
              {{ flowText(detail) }}
            </el-descriptions-item>
            <el-descriptions-item
              v-if="detail.kind === 'app_update'
                || detail.kind === 'flow_activate'
                || detail.kind === 'app_rollback'
                || detail.kind === 'app_access'
                || detail.kind === 'app_publish'
                || detail.kind === 'app_share'
                || detail.kind === 'app_structure'
                || detail.kind === 'task_decision'
                || detail.kind === 'org_manage'
                || detail.kind === 'print_render'
                || detail.kind === 'app_lifecycle'
                || detail.kind === 'record_import'"
              :label="$t('workbenchHomeAgentWriteConfirmations.diffSummary')"
            >
              {{ detail.diffSummary || '-' }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.createdAt')">
              {{ formatTime(detail.createdAt) }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.expiresAt')">
              {{ formatTime(detail.expiresAt) }}
            </el-descriptions-item>
            <el-descriptions-item :label="$t('workbenchHomeAgentWriteConfirmations.statusLabel')">
              {{ statusText(detail.status) }}
            </el-descriptions-item>
          </el-descriptions>

          <el-alert
            v-if="detail.status === 'expired'"
            class="managed-alert"
            type="info"
            :title="$t('workbenchHomeAgentWriteConfirmations.expiredHint')"
            :closable="false"
          />
          <el-alert
            v-if="isManagedKind(detail)"
            class="managed-alert"
            type="warning"
            :title="$t(detail.kind === 'task_decision'
              ? 'workbenchHomeAgentWriteConfirmations.taskDecisionBoundary'
              : detail.kind === 'org_manage'
                ? 'workbenchHomeAgentWriteConfirmations.orgManageBoundary'
                : 'workbenchHomeAgentWriteConfirmations.managedBoundary')"
            :closable="false"
          />

          <div v-if="detail.kind === 'app_access'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.permissionBeforeAfter') }}</div>
            <div class="description">{{ permissionImpactText(detail) }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.permissionBefore') }}</span>
              <span class="field-value">{{ permissionSummary(detail.operationMeta?.before) }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.permissionAfter') }}</span>
              <span class="field-value">{{ permissionSummary(detail.operationMeta?.after) }}</span>
            </div>
          </div>

          <div v-if="detail.kind === 'app_publish'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.publishTargets') }}</div>
            <div class="description">{{ publishBeforeText(detail) }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.publishPages') }}</span>
              <span class="field-value">{{ nameListText(detail.operationMeta?.pageNames, detail.operationMeta?.pageIds) }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.publishForms') }}</span>
              <span class="field-value">{{ nameListText(detail.operationMeta?.tableNames, detail.operationMeta?.tableIds) }}</span>
            </div>
          </div>

          <div v-if="detail.kind === 'app_share'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.shareTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.shareType') }}</span>
              <span class="field-value">{{ shareTypeText(detail.operationMeta?.shareType) }}</span>
            </div>
            <div
              v-if="detail.operationMeta?.pageNames?.length || detail.operationMeta?.pageIds?.length"
              class="field-row"
            >
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.publishPages') }}</span>
              <span class="field-value">
                {{ nameListText(detail.operationMeta?.pageNames, detail.operationMeta?.pageIds) }}
              </span>
            </div>
            <div
              v-if="detail.operationMeta?.tableNames?.length || detail.operationMeta?.tableIds?.length"
              class="field-row"
            >
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.publishForms') }}</span>
              <span class="field-value">
                {{ nameListText(detail.operationMeta?.tableNames, detail.operationMeta?.tableIds) }}
              </span>
            </div>
            <div v-if="detail.operationMeta?.scope" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.shareScopeLabel') }}</span>
              <span class="field-value">{{ shareScopeText(detail.operationMeta?.scope) }}</span>
            </div>
            <div v-if="detail.operationMeta?.recordUuid" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.shareRecord') }}</span>
              <span class="field-value">{{ detail.operationMeta.recordUuid }}</span>
            </div>
            <div
              v-if="detail.operationMeta?.shareType !== 'row_share' || detail.operationMeta?.token"
              class="field-row"
            >
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.shareExpire') }}</span>
              <span class="field-value">
                {{ detail.operationMeta?.expireAt
                  ? formatTime(detail.operationMeta.expireAt)
                  : $t('workbenchHomeAgentWriteConfirmations.shareNoExpire') }}
              </span>
            </div>
            <div v-if="detail.operationMeta?.isNeedPassword !== undefined" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.sharePassword') }}</span>
              <span class="field-value">
                {{ detail.operationMeta?.isNeedPassword
                  ? $t('workbenchHomeAgentWriteConfirmations.sharePasswordRequired')
                  : $t('workbenchHomeAgentWriteConfirmations.sharePasswordNotRequired') }}
              </span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.shareHint') }}</div>
          </div>

          <div v-if="detail.kind === 'app_structure'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.structureTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.structureTarget') }}</span>
              <span class="field-value">
                {{ structureTypeText(detail.operationMeta?.targetType) }}
                · {{ detail.operationMeta?.targetName || detail.operationMeta?.targetId }}
              </span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.structureRecordCount') }}</span>
              <span class="field-value">{{ detail.operationMeta?.recordCount || 0 }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.structureHint') }}</div>
          </div>

          <div v-if="detail.kind === 'flow_activate'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.flowActivateTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskForm') }}</span>
              <span class="field-value">{{ detail.operationMeta?.formName || detail.tableName || detail.tableId || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.flow') }}</span>
              <span class="field-value">{{ detail.flowName || detail.operationMeta?.flowName || detail.flowId || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.flowActivateVersion') }}</span>
              <span class="field-value">{{ flowVersionText(detail) }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.flowActivateHint') }}</div>
          </div>

          <div v-if="detail.kind === 'app_rollback'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.appRollbackTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.appRollbackTarget') }}</span>
              <span class="field-value">{{ rollbackTargetText(detail.operationMeta) }}</span>
            </div>
            <div v-if="detail.operationMeta?.currentVersion" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.appRollbackCurrent') }}</span>
              <span class="field-value">v{{ detail.operationMeta.currentVersion }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.appRollbackScope') }}</span>
              <span class="field-value">
                {{ t('appRollbackScopeValue', {
                  forms: detail.operationMeta?.formCount || 0,
                  pages: detail.operationMeta?.pageCount || 0,
                }) }}
              </span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.appRollbackHint') }}</div>
          </div>

          <div v-if="detail.kind === 'task_decision'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.taskDecisionTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskForm') }}</span>
              <span class="field-value">{{ detail.operationMeta?.formName || detail.tableName || detail.tableId || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskNode') }}</span>
              <span class="field-value">{{ detail.operationMeta?.flowName || detail.operationMeta?.nodeType || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskDecision') }}</span>
              <span class="field-value">{{ decisionText(detail.operationMeta?.decision) }}</span>
            </div>
            <div v-if="detail.operationMeta?.targetNodeName" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskRollbackTarget') }}</span>
              <span class="field-value">{{ detail.operationMeta?.targetNodeName }}</span>
            </div>
            <div v-if="detail.operationMeta?.comment" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskComment') }}</span>
              <span class="field-value">{{ detail.operationMeta?.comment }}</span>
            </div>
            <div v-if="detail.operationMeta?.transferOwner" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.taskTransferOwner') }}</span>
              <span class="field-value">{{ detail.operationMeta?.transferOwner }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.taskDecisionHint') }}</div>
          </div>

          <div v-if="detail.kind === 'org_manage'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.orgManageTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgAction') }}</span>
              <span class="field-value">{{ actionText(detail.action) }}</span>
            </div>
            <div v-if="orgTargetText(detail.operationMeta)" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgTarget') }}</span>
              <span class="field-value">{{ orgTargetText(detail.operationMeta) }}</span>
            </div>
            <div v-if="detail.operationMeta?.memberNames?.length" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgMembers') }}</span>
              <span class="field-value">{{ detail.operationMeta.memberNames.join('、') }}</span>
            </div>
            <div v-if="detail.operationMeta?.changedFields?.length" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgChangedFields') }}</span>
              <span class="field-value">{{ detail.operationMeta.changedFields.join('、') }}</span>
            </div>
            <div v-if="detail.operationMeta?.before" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgBefore') }}</span>
              <span class="field-value">{{ orgBeforeText(detail.operationMeta.before) }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.orgManageHint') }}</div>
          </div>

          <div v-if="detail.kind === 'print_render'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.printRenderTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.printTemplate') }}</span>
              <span class="field-value">
                {{ detail.operationMeta?.printTemplateName || detail.operationMeta?.printTemplateUID || '-' }}
              </span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.printRecordCount') }}</span>
              <span class="field-value">
                {{ detail.operationMeta?.recordCount || detail.operationSummary?.itemCount || 0 }}
              </span>
            </div>
            <div v-if="detail.result?.printFileName" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.printFile') }}</span>
              <span class="field-value">{{ detail.result.printFileName }}</span>
            </div>
            <div v-if="detail.result?.printDownloadPath" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.printDownload') }}</span>
              <span class="field-value">
                <a :href="detail.result.printDownloadPath" target="_blank" rel="noopener">
                  {{ $t('workbenchHomeAgentWriteConfirmations.printDownloadLink') }}
                </a>
                · {{ t('workbenchHomeAgentWriteConfirmations.printDownloadExpires', {
                  time: formatTime(detail.result.printDownloadExpiresAt),
                }) }}
              </span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.printRenderHint') }}</div>
          </div>

          <div v-if="detail.kind === 'record_import'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportFile') }}</span>
              <span class="field-value">{{ detail.operationMeta?.fileName || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportSheet') }}</span>
              <span class="field-value">{{ detail.operationMeta?.worksheet || '-' }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportMode') }}</span>
              <span class="field-value">{{ importModeText(detail.operationMeta?.importMode) }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportRows') }}</span>
              <span class="field-value">{{ detail.operationMeta?.rowCount || 0 }}</span>
            </div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportFields') }}</span>
              <span class="field-value">{{ detail.operationMeta?.mappingFieldCount || 0 }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.recordImportHint') }}</div>
          </div>

          <div v-if="detail.kind === 'app_lifecycle'" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.appLifecycleTitle') }}</div>
            <div class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.orgAction') }}</span>
              <span class="field-value">{{ actionText(detail.action) }}</span>
            </div>
            <div v-if="detail.operationMeta?.fileName" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.appLifecycleFile') }}</span>
              <span class="field-value">{{ detail.operationMeta.fileName }}</span>
            </div>
            <div v-if="detail.result?.importedAppName || detail.result?.importedAppId" class="field-row">
              <span class="field-name">{{ $t('workbenchHomeAgentWriteConfirmations.appLifecycleImportedApp') }}</span>
              <span class="field-value">{{ detail.result.importedAppName || detail.result.importedAppId }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.appLifecycleHint') }}</div>
          </div>

          <div v-if="detail.items.length" class="field-preview">
            <div class="section-title">
              {{ $t('workbenchHomeAgentWriteConfirmations.itemsTitle') }}
              ({{ detail.operationSummary.itemCount }})
            </div>
            <div class="description">
              {{ $t('workbenchHomeAgentWriteConfirmations.itemsSummary', {
                count: detail.operationSummary.itemCount,
                fieldCount: detail.operationSummary.fieldChangeCount,
              }) }}
            </div>
            <div v-for="item in visibleItems(detail)" :key="item.recordUuid" class="item-row">
              <span class="field-name">
                {{ item.recordSummary || $t('workbenchHomeAgentWriteConfirmations.recordSummaryMissing') }}
              </span>
              <span v-if="item.fields.length" class="field-value">
                {{ item.fields.map(field => `${field.fieldName}=${formatValue(field.value)}`).join('，') }}
              </span>
              <el-tag v-if="item.receiptStatus" size="small" :type="statusTagType(item.receiptStatus)">
                {{ statusText(item.receiptStatus) }}
              </el-tag>
            </div>
            <div v-if="detail.items.length > ITEM_PREVIEW_LIMIT" class="description">
              {{ $t('workbenchHomeAgentWriteConfirmations.itemsFoldHint', {
                total: detail.items.length,
                shown: ITEM_PREVIEW_LIMIT,
              }) }}
            </div>
          </div>

          <div v-if="detail.fields.length" class="field-preview">
            <div class="section-title">{{ $t('workbenchHomeAgentWriteConfirmations.fieldPreview') }}</div>
            <div v-for="field in detail.fields" :key="field.fieldId" class="field-row">
              <span class="field-name">{{ field.fieldName }}</span>
              <span class="field-value">{{ formatValue(field.value) }}</span>
            </div>
            <div class="description">{{ $t('workbenchHomeAgentWriteConfirmations.fieldPreviewHint') }}</div>
          </div>

          <div v-if="detail.result" class="result-summary">
            {{ resultText(detail) }}
          </div>
          <el-alert
            v-if="detail.error"
            class="result-alert"
            :title="detail.error.message"
            :description="detail.error.code"
            type="error"
            :closable="false"
          />
        </template>

        <template #footer>
          <el-button @click="detailVisible = false">
            {{ $t('workbenchHomeAgentWriteConfirmations.close') }}
          </el-button>
          <template v-if="detail?.confirmable">
            <el-button type="danger" plain @click="rejectProposal(detail)">
              {{ $t('workbenchHomeAgentWriteConfirmations.reject') }}
            </el-button>
            <el-button type="primary" :disabled="!props.accessEnabled" @click="confirmProposal(detail)">
              {{ $t('workbenchHomeAgentWriteConfirmations.confirm') }}
            </el-button>
          </template>
          <el-button v-if="detail?.undoable" type="warning" plain @click="createUndo(detail)">
            {{ $t('workbenchHomeAgentWriteConfirmations.undo') }}
          </el-button>
        </template>
      </el-dialog>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref } from 'vue';
import axios from 'axios';
import { ElMessage, ElMessageBox, TableInstance } from 'element-plus';
import i18next from 'i18next';

const props = withDefaults(defineProps<{ accessEnabled?: boolean }>(), { accessEnabled: true });

type ProposalReceiptSummary = { total: number; succeeded: number; failed: number; skipped: number };

type ProposalResult = {
  recordCreated: boolean;
  recordUpdated: boolean;
  flowTriggeredByProposal: boolean;
  verified: boolean;
  partial: boolean;
  fieldCount: number;
  recordDeleted?: boolean;
  recordsRestored?: boolean;
  receipt?: { summary: ProposalReceiptSummary };
  appUpdated?: boolean;
  permissionsUpdated?: boolean;
  published?: boolean;
  shared?: boolean;
  unshared?: boolean;
  rowShareCreated?: boolean;
  rowShareUpdated?: boolean;
  rowShareInternalToken?: string;
  rowSharePublicToken?: string;
  publicQueryUpdated?: boolean;
  structureDeleted?: boolean;
  deletedStructureIds?: string[];
  recordCount?: number;
  taskDecisionApplied?: boolean;
  orgUpdated?: boolean;
  orgMemberCount?: number;
  printRendered?: boolean;
  printRecordUid?: string;
  printFileName?: string;
  printFileSize?: number;
  printDownloadPath?: string;
  printDownloadExpiresAt?: number;
  recordsImported?: boolean;
  importedCount?: number;
  importFailedCount?: number;
  importErrorCount?: number;
  appDeleted?: boolean;
  appRestored?: boolean;
  copiedAppId?: string;
  appImported?: boolean;
  importedAppId?: string;
  importedAppName?: string;
  groupUpdated?: boolean;
  flowActivated?: boolean;
  activatedFlowVersion?: number;
  runId?: string;
  appId?: string;
  baseSign?: string;
};

type ProposalField = { fieldId: string; fieldName: string; value: unknown };

type ProposalItem = {
  recordUuid: string;
  recordSummary: string | null;
  fields: ProposalField[];
  receiptStatus?: string;
  receiptErrorCode?: string;
};

type ProposalOperationMeta = {
  permissionType?: string;
  before?: unknown;
  after?: unknown;
  impact?: { users: number; roles: number; departments: number; pages: number };
  pageIds?: string[];
  tableIds?: string[];
  pageNames?: string[];
  tableNames?: string[];
  beforePages?: Array<{ id: string; sharing: boolean }>;
  beforeTables?: Array<{ id: string; sharing: boolean }>;
  shareType?: string;
  expireAt?: number | null;
  isNeedPassword?: boolean;
  recordUuid?: string;
  token?: string;
  scope?: string;
  targetType?: string;
  targetId?: string;
  targetName?: string;
  recordCount?: number;
  allowDataLoss?: boolean;
  todoId?: string;
  decision?: string;
  flowName?: string;
  formName?: string;
  nodeType?: string;
  requireComments?: boolean;
  comment?: string | null;
  transferOwner?: string | null;
  targetNodeId?: string | null;
  targetNodeName?: string | null;
  memberId?: string;
  memberIds?: string[];
  memberName?: string;
  memberAccount?: string;
  memberNames?: string[];
  memberCount?: number;
  departmentId?: string;
  departmentName?: string;
  roleId?: string;
  roleName?: string;
  changedFields?: string[];
  disabled?: boolean;
  printTemplateUID?: string;
  printTemplateName?: string;
  printTemplateType?: string;
  printMode?: string;
  fileName?: string;
  worksheet?: string;
  importMode?: string;
  rowCount?: number;
  mappingFieldCount?: number;
  summary?: unknown;
  formKey?: string;
  flowKey?: string;
  targetVersion?: number;
  previousVersion?: number | null;
  triggerType?: string;
  precheck?: Array<{ code: string; status: string; message: string; hint?: string }>;
  targetSign?: string;
  targetCreatedAt?: number;
  targetSource?: string;
  targetSummary?: string | null;
  currentVersion?: number | null;
  currentSign?: string;
  pageCount?: number;
  formCount?: number;
};

type ProposalRow = {
  proposalId: string;
  kind: string;
  status: string;
  action: string;
  riskLevel: string;
  appId: string;
  tableId: string;
  recordUuid: string | null;
  targetUuid: string;
  fieldIds: string[];
  flowId: string | null;
  baseSign: string | null;
  diffSummary: string | null;
  operationMeta: ProposalOperationMeta | null;
  createdAt: number;
  expiresAt: number;
  approvedAt: number | null;
  executedAt: number | null;
  result: ProposalResult | null;
  error: { code: string; message: string } | null;
  runId: string | null;
  agentName: string;
  appName: string;
  tableName: string;
  flowName: string | null;
  recordSummary: string | null;
  fields: ProposalField[];
  items: ProposalItem[];
  operationSummary: { itemCount: number; fieldChangeCount: number };
  undoable: boolean;
  undoExpiresAt: number | null;
  undoneAt: number | null;
  confirmable: boolean;
};

type UndoRow = {
  proposalId: string;
  action: string;
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordUuid: string;
  recordSummary: string | null;
  executedAt: number | null;
  undoExpiresAt: number;
};
type WriteSection = 'pending' | 'all' | 'undoable';

const ITEM_PREVIEW_LIMIT = 50;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const STATUS_LABELS: Record<string, string> = {
  pending_approval: 'statusPending',
  approved: 'statusApproved',
  executing: 'statusExecuting',
  succeeded: 'statusSucceeded',
  failed: 'statusFailed',
  rejected: 'statusRejected',
  expired: 'statusExpired',
  cancelled: 'statusCancelled',
  skipped: 'statusSkipped',
};

const STATUS_TAGS: Record<string, string> = {
  pending_approval: 'warning',
  approved: 'primary',
  executing: 'primary',
  succeeded: 'success',
  failed: 'danger',
  rejected: 'info',
  expired: 'info',
  cancelled: 'info',
  skipped: 'info',
};

const ACTION_LABELS: Record<string, string> = {
  create_draft: 'actionCreateDraft',
  create_record: 'actionCreateRecord',
  update_record: 'actionUpdateRecord',
  delete_records: 'actionDeleteRecords',
  restore_records: 'actionRestoreRecords',
  batch_update_records: 'actionBatchUpdateRecords',
  import_records: 'actionImportRecords',
  update_app: 'actionUpdateApp',
  activate_flow: 'actionActivateFlow',
  rollback_app: 'actionRollbackApp',
  update_permissions: 'actionUpdatePermissions',
  publish_internal: 'actionPublishInternal',
  publish_public: 'actionPublishPublic',
  unpublish_public: 'actionUnpublishPublic',
  create_row_share: 'actionCreateRowShare',
  update_row_share: 'actionUpdateRowShare',
  publish_public_query: 'actionPublishPublicQuery',
  unpublish_public_query: 'actionUnpublishPublicQuery',
  delete_form: 'actionDeleteForm',
  delete_page: 'actionDeletePage',
  task_decide: 'actionTaskDecide',
  add_member: 'actionAddMember',
  update_member: 'actionUpdateMember',
  set_member_disabled: 'actionSetMemberDisabled',
  remove_member: 'actionRemoveMember',
  import_members: 'actionImportMembers',
  add_member_to_department: 'actionAddMemberToDepartment',
  add_member_to_role: 'actionAddMemberToRole',
  add_department: 'actionAddDepartment',
  update_department: 'actionUpdateDepartment',
  remove_department: 'actionRemoveDepartment',
  update_department_parent: 'actionUpdateDepartmentParent',
  set_department_managers: 'actionSetDepartmentManagers',
  add_role: 'actionAddRole',
  update_role: 'actionUpdateRole',
  remove_role: 'actionRemoveRole',
  grant_admin: 'actionGrantAdmin',
  revoke_admin: 'actionRevokeAdmin',
  render_print: 'actionRenderPrint',
  delete_app: 'actionDeleteApp',
  restore_app: 'actionRestoreApp',
  copy_app: 'actionCopyApp',
  import_app: 'actionImportApp',
  create_group: 'actionCreateGroup',
  rename_group: 'actionRenameGroup',
  delete_group: 'actionDeleteGroup',
  move_apps_to_group: 'actionMoveAppsToGroup',
  remove_apps_from_group: 'actionRemoveAppsFromGroup',
  sort_groups: 'actionSortGroups',
  sort_apps: 'actionSortApps',
};

const ORG_BEFORE_LABELS: Record<string, string> = {
  user: 'orgFieldAccount',
  realname: 'orgFieldName',
  staffNo: 'orgFieldStaffNo',
  phone: 'orgFieldPhone',
  email: 'orgFieldEmail',
  departmentIds: 'orgFieldDepartments',
  roleIds: 'orgFieldRoles',
  disabled: 'orgFieldDisabled',
  resigned: 'orgFieldResigned',
  name: 'orgFieldName',
  parent: 'orgFieldParent',
  managerIds: 'orgFieldManagers',
  isAdmin: 'orgFieldAdmin',
  isGroup: 'orgFieldGroup',
};

const DECISION_LABELS: Record<string, string> = {
  approve: 'decisionApprove',
  reject: 'decisionReject',
  transfer: 'decisionTransfer',
  urge: 'decisionUrge',
  cancel: 'decisionCancel',
  rollback: 'decisionRollback',
  continue: 'decisionContinue',
  stash: 'decisionStash',
};

const CONFIRM_WARNING_KEYS: Record<string, string> = {
  app_update: 'confirmAppUpdateWarning',
  app_access: 'confirmAppAccessWarning',
  flow_activate: 'confirmFlowActivateWarning',
  app_publish: 'confirmAppPublishWarning',
  app_share: 'confirmAppShareWarning',
  app_structure: 'confirmAppStructureWarning',
  task_decision: 'confirmTaskDecisionWarning',
  org_manage: 'confirmOrgManageWarning',
  print_render: 'confirmPrintRenderWarning',
  record_import: 'confirmRecordImportWarning',
  app_lifecycle: 'confirmAppLifecycleWarning',
  app_rollback: 'confirmAppRollbackWarning',
};

const MANAGED_KINDS = new Set([
  'app_update',
  'flow_activate',
  'app_rollback',
  'app_access',
  'app_publish',
  'app_share',
  'app_structure',
  'task_decision',
  'org_manage',
  'print_render',
  'app_lifecycle',
  'record_import',
]);

const loading = ref(false);
const activeSection = ref<WriteSection>('pending');
const statusFilter = ref('');
const proposals = ref<ProposalRow[]>([]);
const page = ref(1);
const pageSize = 20;
const total = ref(0);
const undoable = ref<UndoRow[]>([]);
const detail = ref<ProposalRow | null>(null);
const detailVisible = ref(false);
const emit = defineEmits(['pending-changed']);

const BATCH_CONFIRM_KINDS = new Set(['record_write', 'record_import', 'flow_activate']);
const proposalTableRef = ref<TableInstance>();
const selectedRows = ref<ProposalRow[]>([]);
const batchAction = ref<'confirm' | 'reject' | null>(null);

const hasSingleOnlyRows = computed(() => (
  activeSection.value !== 'undoable'
  && proposals.value.some(row => row.confirmable && !BATCH_CONFIRM_KINDS.has(row.kind))
));

function isBatchSelectable(row: ProposalRow) {
  return row.confirmable && BATCH_CONFIRM_KINDS.has(row.kind);
}

function onSelectionChange(rows: ProposalRow[]) {
  selectedRows.value = rows;
}

function clearSelection() {
  proposalTableRef.value?.clearSelection();
  selectedRows.value = [];
}

function onSectionChange() {
  page.value = 1;
  void loadProposals();
}

function onStatusFilterChange() {
  page.value = 1;
  void loadProposals();
}

function t(key: string, options?: Record<string, string | number>) {
  return i18next.t(`workbenchHomeAgentWriteConfirmations.${key}`, options);
}

function getErrorMessage(error: unknown, fallback: string) {
  const requestError = error as { response?: { data?: { message?: string } }; message?: string };
  return requestError?.response?.data?.message || requestError?.message || fallback;
}

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}


function expiresAtText(row: ProposalRow) {
  if (row.status !== 'pending_approval') return formatTime(row.expiresAt);
  const remaining = row.expiresAt - Date.now();
  if (remaining <= 0) return formatTime(row.expiresAt);
  if (remaining < HOUR_MS) {
    return t('remainingMinutes', { minutes: Math.ceil(remaining / MINUTE_MS) });
  }
  const hours = Math.ceil(remaining / HOUR_MS * 2) / 2;
  return t('remainingHours', { hours: Number.isInteger(hours) ? String(hours) : hours.toFixed(1) });
}

function formatValue(value: unknown) {
  if (value === null || value === undefined) return '-';
  if (Array.isArray(value)) {
    if (!value.length) return '-';
    if (value.every(item => item && typeof item === 'object')) {
      return t('subTableRows', { count: value.length });
    }
    return value.map(item => formatValue(item)).join('、');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function actionText(action: string) {
  const key = ACTION_LABELS[action];
  return key ? t(key) : action;
}

function statusText(status: string) {
  const key = STATUS_LABELS[status];
  return key ? t(key) : status;
}

function statusTagType(status: string) {
  return STATUS_TAGS[status] || 'info';
}

function isManagedKind(row: ProposalRow) {
  return MANAGED_KINDS.has(row.kind);
}

function subjectText(row: ProposalRow) {
  if (row.kind === 'task_decision' || row.kind === 'print_render') {
    return row.operationMeta?.formName || row.tableName || row.tableId || '-';
  }
  if (row.kind === 'record_import') {
    return row.tableName || row.tableId || '-';
  }
  if (row.kind === 'app_update'
    || row.kind === 'flow_activate'
    || row.kind === 'app_rollback'
    || row.kind === 'app_access'
    || row.kind === 'app_publish'
    || row.kind === 'app_share'
    || row.kind === 'app_structure'
    || row.kind === 'app_lifecycle'
    || row.kind === 'org_manage') {
    return '-';
  }
  return row.tableName || row.tableId;
}

function importModeText(mode?: string) {
  return mode === 'overwrite'
    ? t('recordImportModeOverwrite')
    : t('recordImportModeAppend');
}

function orgMemberText(name?: string, account?: string) {
  if (name && account) return `${name}（${account}）`;
  return name || account || '-';
}

function orgTargetText(meta?: ProposalOperationMeta | null) {
  if (!meta) return '';
  if (meta.memberName) return orgMemberText(meta.memberName, meta.memberAccount);
  if (meta.memberNames?.length) return meta.memberNames.join('、');
  if (meta.departmentName) return meta.departmentName;
  if (meta.departmentId) return meta.departmentId;
  if (meta.roleName) return meta.roleName;
  if (meta.roleId) return meta.roleId;
  return '';
}

function orgBeforeText(value: unknown) {
  const record = asRecord(value);
  if (!record) return '-';
  const parts = Object.entries(record)
    .filter(([, entry]) => entry !== undefined && entry !== null && entry !== '')
    .map(([key, entry]) => {
      const label = ORG_BEFORE_LABELS[key] ? t(ORG_BEFORE_LABELS[key]) : key;
      const text = Array.isArray(entry)
        ? (entry.join('、') || '-')
        : typeof entry === 'boolean'
          ? t(entry ? 'orgYes' : 'orgNo')
          : formatValue(entry);
      return `${label}：${text}`;
    });
  return parts.join('；') || '-';
}

function permissionTypeText(row: ProposalRow) {
  return row.operationMeta?.permissionType === 'page'
    ? t('permissionTypePage')
    : t('permissionTypeApplication');
}

function decisionText(decision?: string) {
  const key = decision ? DECISION_LABELS[decision] : '';
  return key ? t(key) : (decision || '-');
}

function shareTypeText(shareType?: string) {
  if (shareType === 'public_query') return t('shareTypePublicQuery');
  if (shareType === 'row_share') return t('shareTypeRowShare');
  return t('shareTypePublic');
}

function shareScopeText(scope?: string) {
  return scope === 'public' ? t('shareScopePublic') : t('shareScopeInternal');
}

function structureTypeText(targetType?: string) {
  return targetType === 'page' ? t('structureTypePage') : t('structureTypeForm');
}

function rollbackTargetText(meta?: ProposalOperationMeta | null) {
  if (!meta?.targetVersion) return '-';
  const parts = [`v${meta.targetVersion}`];
  if (meta.targetSummary) parts.push(meta.targetSummary);
  if (meta.targetCreatedAt) parts.push(formatTime(meta.targetCreatedAt));
  return parts.join(' · ');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function countMemberRange(range: unknown) {
  const record = asRecord(range);
  const count = (key: string) => (Array.isArray(record?.[key]) ? (record![key] as unknown[]).length : 0);
  return t('memberRangeSummary', {
    users: count('users'),
    roles: count('roles'),
    departments: count('departments'),
  });
}

function rangeEntrySummary(entry: unknown) {
  const record = asRecord(entry);
  if (!record) return '-';
  const rangeType = record.rangeType === 'whitelist'
    ? t('rangeWhitelist')
    : record.rangeType === 'custom'
      ? t('rangeCustom')
      : t('rangeAll');
  const range = record.blacklist || record.whitelist || record.range;
  return range ? `${rangeType} · ${countMemberRange(range)}` : rangeType;
}

function permissionSummary(value: unknown) {
  const record = asRecord(value);
  if (!record) return '-';
  const categories = ['get', 'update', 'delete'].filter(key => asRecord(record[key]));
  if (categories.length) {
    return categories.map(key => `${key}: ${rangeEntrySummary(record[key])}`).join(' / ');
  }
  return Object.entries(record)
    .map(([pageId, entry]) => `${pageId}: ${rangeEntrySummary(asRecord(entry)?.get)}`)
    .join('；') || '-';
}

function permissionImpactText(row: ProposalRow) {
  const impact = row.operationMeta?.impact;
  if (!impact) return '';
  if (row.operationMeta?.permissionType === 'page') {
    return t('permissionPageImpact', { pages: impact.pages });
  }
  return t('permissionAppImpact', {
    users: impact.users,
    roles: impact.roles,
    departments: impact.departments,
  });
}

function nameListText(names?: string[], ids?: string[]) {
  if (names?.length) return names.join('、');
  if (ids?.length) return ids.join('、');
  return '-';
}

function publishBeforeText(row: ProposalRow) {
  const publishedPages = (row.operationMeta?.beforePages || []).filter(item => item.sharing).length;
  const publishedTables = (row.operationMeta?.beforeTables || []).filter(item => item.sharing).length;
  return t('publishBeforeState', { pages: publishedPages, tables: publishedTables });
}

function flowVersionText(row: ProposalRow) {
  const target = row.operationMeta?.targetVersion;
  if (typeof target !== 'number') return '-';
  const previous = row.operationMeta?.previousVersion;
  const from = typeof previous === 'number' ? `v${previous}` : t('flowVersionNone');
  return `${from} → v${target}`;
}

function targetText(row: ProposalRow) {
  if (row.kind === 'app_update') {
    return row.diffSummary || t('appStructureUpdate');
  }
  if (row.kind === 'flow_activate') {
    return row.diffSummary || t('flowActivateChangeSummary');
  }
  if (row.kind === 'app_rollback') {
    return row.diffSummary || t('appRollbackTitle');
  }
  if (row.kind === 'app_access') {
    return row.diffSummary || t('permissionChangeSummary');
  }
  if (row.kind === 'app_publish') {
    return row.diffSummary || t('publishInternalSummary');
  }
  if (row.kind === 'app_share') {
    return row.diffSummary || t('shareChangeSummary');
  }
  if (row.kind === 'app_structure') {
    return row.diffSummary || t('structureChangeSummary');
  }
  if (row.kind === 'task_decision') {
    const decision = decisionText(row.operationMeta?.decision);
    const node = row.operationMeta?.flowName || row.operationMeta?.nodeType || '';
    return node ? t('taskDecisionSummary', { decision, node }) : decision;
  }
  if (row.kind === 'org_manage') {
    return row.diffSummary || t('orgManageChangeSummary');
  }
  if (row.kind === 'print_render') {
    const template = row.operationMeta?.printTemplateName || row.operationMeta?.printTemplateUID || '';
    const count = row.operationMeta?.recordCount || row.operationSummary?.itemCount || 0;
    return template
      ? t('printRenderSummary', { template, count })
      : row.diffSummary || t('printRenderChangeSummary');
  }
  if (row.kind === 'record_import') {
    return row.diffSummary || t('recordImportChangeSummary');
  }
  if (row.kind === 'app_lifecycle') {
    return row.diffSummary || t('appLifecycleChangeSummary');
  }
  const itemCount = row.operationSummary?.itemCount || 1;
  if (row.action === 'delete_records') {
    return itemCount > 1
      ? batchRecordsText(row, itemCount, 'deleteRecordsCount')
      : (row.recordSummary || t('recordSummaryMissing'));
  }
  if (row.action === 'restore_records') {
    return itemCount > 1
      ? batchRecordsText(row, itemCount, 'restoreRecordsCount')
      : (row.recordSummary || t('recordSummaryMissing'));
  }
  if (row.action === 'batch_update_records') {
    return t('batchUpdateSummary', {
      count: itemCount,
      fieldCount: row.operationSummary?.fieldChangeCount || 0,
    });
  }
  if (row.action === 'update_record') {
    return row.recordSummary || t('recordSummaryMissing');
  }
  return t('newRecord');
}

function batchRecordsText(row: ProposalRow, count: number, countKey: string) {
  const summary = (row.items || []).find(item => item.recordSummary)?.recordSummary;
  return summary
    ? t('recordsMoreSummary', { summary, count })
    : t(countKey, { count });
}

function visibleItems(row: ProposalRow) {
  return (row.items || []).slice(0, ITEM_PREVIEW_LIMIT);
}

function flowText(row: ProposalRow) {
  if (!row.flowId) return t('noFlow');
  return row.flowName || row.flowId;
}

function resultText(row: ProposalRow) {
  if (!row.result) return '-';
  if (row.kind === 'app_update') {
    return row.result.appUpdated ? t('resultAppUpdated') : t('confirmFailed');
  }
  if (row.kind === 'flow_activate') {
    return row.result.flowActivated
      ? t('resultFlowActivated', { version: row.result.activatedFlowVersion || '-' })
      : t('confirmFailed');
  }
  if (row.kind === 'app_access') {
    return row.result.permissionsUpdated ? t('resultPermissionsUpdated') : t('confirmFailed');
  }
  if (row.kind === 'app_publish') {
    return row.result.published ? t('resultPublished') : t('confirmFailed');
  }
  if (row.kind === 'app_share') {
    if (row.result.shared) return t('resultShared');
    if (row.result.unshared) return t('resultUnshared');
    if (row.result.rowShareCreated) return t('resultRowShareCreated');
    if (row.result.rowShareUpdated) return t('resultRowShareUpdated');
    if (row.result.publicQueryUpdated) return t('resultPublicQueryUpdated');
    return t('confirmFailed');
  }
  if (row.kind === 'app_structure') {
    if (!row.result.structureDeleted) return t('confirmFailed');
    const recordCount = row.result.recordCount || 0;
    return recordCount > 0
      ? t('resultStructureDeletedWithRecords', { count: recordCount })
      : t('resultStructureDeleted');
  }
  if (row.kind === 'task_decision') {
    return row.result.taskDecisionApplied ? t('resultTaskDecisionApplied') : t('confirmFailed');
  }
  if (row.kind === 'org_manage') {
    if (!row.result.orgUpdated) return t('confirmFailed');
    return typeof row.result.orgMemberCount === 'number'
      ? t('resultOrgMembersImported', { count: row.result.orgMemberCount })
      : t('resultOrgUpdated');
  }
  if (row.kind === 'print_render') {
    return row.result.printRendered
      ? t('resultPrintRendered', { file: row.result.printFileName || '-' })
      : t('confirmFailed');
  }
  if (row.kind === 'record_import') {
    return row.result.recordsImported
      ? t('resultRecordsImported', {
        imported: row.result.importedCount || 0,
        failed: row.result.importFailedCount || 0,
      })
      : t('confirmFailed');
  }
  if (row.kind === 'app_lifecycle') {
    if (row.result.appDeleted) return t('resultAppDeleted');
    if (row.result.appRestored) return t('resultAppRestored');
    if (row.result.copiedAppId) return t('resultAppCopied');
    if (row.result.appImported) {
      return t('resultAppImported', {
        name: row.result.importedAppName || row.result.importedAppId || '-',
      });
    }
    if (row.result.groupUpdated) return t('resultGroupUpdated');
    return t('confirmFailed');
  }
  if (row.result.receipt) {
    const summary = row.result.receipt.summary;
    return t('receiptSummary', {
      total: summary.total,
      succeeded: summary.succeeded,
      failed: summary.failed,
    });
  }
  const parts: string[] = [];
  if (row.result.recordCreated) parts.push(t('resultCreated'));
  if (row.result.recordUpdated) parts.push(t('resultUpdated'));
  if (row.result.flowTriggeredByProposal) parts.push(t('resultFlowStarted'));
  if (row.result.partial) parts.push(t('resultPartial'));
  if (row.result.verified) parts.push(t('resultVerified'));
  return parts.join(t('resultSeparator'));
}

function recordWriteTargetText(row: ProposalRow) {
  if (row.action === 'create_record' || row.action === 'create_draft') return '';
  return targetText(row);
}

function confirmTargetSegments(row: ProposalRow) {
  const meta = row.operationMeta;
  const appName = row.appName || '';
  let parts: string[];
  if (row.kind === 'flow_activate') {
    parts = [
      appName,
      meta?.formName || row.tableName || row.tableId || '',
      row.flowName || meta?.flowName || row.flowId || '',
      typeof meta?.targetVersion === 'number' ? `v${meta.targetVersion}` : '',
    ];
  } else if (row.kind === 'org_manage') {
    parts = [orgTargetText(meta)];
  } else if (row.kind === 'app_structure') {
    parts = [appName, meta?.targetName || meta?.targetId || ''];
  } else if (row.kind === 'task_decision' || row.kind === 'print_render') {
    parts = [appName, subjectText(row), targetText(row)];
  } else if (row.kind === 'record_import') {
    parts = [appName, subjectText(row)];
  } else if (row.kind === 'record_write') {
    parts = [appName, subjectText(row), recordWriteTargetText(row)];
  } else {
    parts = [appName];
  }
  const segments = parts.filter((part): part is string => Boolean(part) && part !== '-');
  return segments.length ? segments : ['-'];
}

function confirmTargetNodes(row: ProposalRow) {
  return confirmTargetSegments(row).flatMap((segment, index) => (
    index === 0
      ? [h('span', { class: 'agent-write-confirm__seg' }, segment)]
      : [
        h('span', { class: 'agent-write-confirm__sep' }, '·'),
        h('span', { class: 'agent-write-confirm__seg' }, segment),
      ]
  ));
}

function confirmWarningTexts(rows: ProposalRow[]) {
  if (rows.length > 1) {
    const warnings = [t('confirmIdentityWarning'), t('confirmIrreversibleWarning')];
    if (rows.some(row => row.kind === 'flow_activate')) {
      warnings.push(t('confirmFlowActivateWarning'));
    }
    return warnings;
  }
  const row = rows[0];
  const warnings = [
    t('confirmIdentityWarning'),
    t(CONFIRM_WARNING_KEYS[row.kind] || 'confirmIrreversibleWarning'),
  ];
  if (row.flowId && row.kind !== 'flow_activate') {
    warnings.push(t('confirmFlowWarning', { flow: row.flowName || row.flowId }));
  }
  return warnings;
}

function buildConfirmContent(rows: ProposalRow[]) {
  const isBatch = rows.length > 1;
  const items = rows.map((row, index) => h('div', { class: 'agent-write-confirm__item' }, [
    h('div', { class: 'agent-write-confirm__item-head' }, [
      isBatch ? h('span', { class: 'agent-write-confirm__index' }, String(index + 1)) : null,
      h('span', { class: 'agent-write-confirm__action' }, actionText(row.action)),
    ]),
    h('div', { class: 'agent-write-confirm__target' }, confirmTargetNodes(row)),
  ]));
  return h('div', { class: 'agent-write-confirm' }, [
    h('div', { class: 'agent-write-confirm__section-title' }, isBatch
      ? t('batchConfirmIntro', { count: rows.length })
      : t('confirmSectionActions')),
    h('div', { class: 'agent-write-confirm__items' }, items),
    h('div', { class: 'agent-write-confirm__notes' }, [
      h('div', { class: 'agent-write-confirm__notes-title' }, t('confirmSectionNotes')),
      h('ul', { class: 'agent-write-confirm__notes-list' }, (
        confirmWarningTexts(rows).map(text => h('li', text))
      )),
    ]),
  ]);
}

async function fetchProposalPage(status: string) {
  const response = await axios.get<ProposalRow[]>('/agent/v1/me/proposals', {
    params: {
      ...(status ? { status } : {}),
      limit: pageSize,
      offset: (page.value - 1) * pageSize,
    },
  });
  return {
    rows: response.data || [],
    total: Number(response.headers['x-total-count'] || 0),
  };
}

async function loadProposals() {
  loading.value = true;
  try {
    if (activeSection.value === 'undoable') {
      const { data } = await axios.get<UndoRow[]>('/agent/v1/me/proposals/undoable');
      undoable.value = data || [];
      total.value = 0;
    } else {
      const status = activeSection.value === 'pending' ? 'pending_approval' : statusFilter.value;
      let result = await fetchProposalPage(status);
      if (!result.rows.length && page.value > 1) {
        page.value -= 1;
        result = await fetchProposalPage(status);
      }
      proposals.value = result.rows;
      total.value = result.total;
    }
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, t('loadFailed')));
  } finally {
    loading.value = false;
  }
  clearSelection();
  emit('pending-changed');
}

async function createUndo(row: { proposalId: string }) {
  const confirmed = await ElMessageBox.confirm(
    t('undoConfirm'),
    t('undo'),
    { type: 'warning', confirmButtonText: t('undo'), cancelButtonText: t('cancel') },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    await axios.post(`/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}/undo`);
    ElMessage.success(t('undoProposed'));
    detailVisible.value = false;
    await loadProposals();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, t('undoFailed')));
  }
}

async function openDetail(row: ProposalRow) {
  try {
    const { data } = await axios.get<ProposalRow>(
      `/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}`,
    );
    detail.value = data;
    detailVisible.value = true;
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, t('loadFailed')));
  }
}

async function confirmProposal(row: ProposalRow) {
  const confirmed = await ElMessageBox.confirm(
    buildConfirmContent([row]),
    t('confirmTitle'),
    {
      customClass: 'agent-write-confirm',
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel'),
    },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    const { data } = await axios.post<ProposalRow>(
      `/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}/confirm`,
    );
    if (data.status === 'succeeded') {
      ElMessage.success(t('confirmSucceeded'));
    } else {
      ElMessage.warning(data.error?.message || t('confirmFailed'));
    }
    if (detail.value?.proposalId === data.proposalId) {
      detail.value = data;
    }
    await loadProposals();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, t('confirmFailed')));
  }
}

async function rejectProposal(row: ProposalRow) {
  const confirmed = await ElMessageBox.confirm(
    t('rejectConfirm'),
    t('reject'),
    { type: 'warning', confirmButtonText: t('reject'), cancelButtonText: t('cancel') },
  ).catch(() => null);
  if (!confirmed) return;
  try {
    const { data } = await axios.post<ProposalRow>(
      `/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}/reject`,
    );
    ElMessage.success(t('rejectSucceeded'));
    if (detail.value?.proposalId === data.proposalId) {
      detail.value = data;
    }
    await loadProposals();
  } catch (error: unknown) {
    ElMessage.error(getErrorMessage(error, t('rejectFailed')));
  }
}

async function runBatch(action: 'confirm' | 'reject', rows: ProposalRow[]) {
  batchAction.value = action;
  clearSelection();
  const failures: string[] = [];
  let succeeded = 0;
  try {
    for (const row of rows) {
      try {
        if (action === 'confirm') {
          const { data } = await axios.post<ProposalRow>(
            `/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}/confirm`,
          );
          if (data.status === 'succeeded') {
            succeeded += 1;
          } else {
            failures.push(data.error?.message || t('confirmFailed'));
          }
        } else {
          await axios.post(`/agent/v1/me/proposals/${encodeURIComponent(row.proposalId)}/reject`);
          succeeded += 1;
        }
      } catch (error: unknown) {
        failures.push(getErrorMessage(error, action === 'confirm' ? t('confirmFailed') : t('rejectFailed')));
      }
    }
  } finally {
    batchAction.value = null;
  }
  if (!failures.length) {
    ElMessage.success(action === 'confirm'
      ? t('batchConfirmSucceeded', { count: succeeded })
      : t('batchRejectSucceeded', { count: succeeded }));
  } else {
    const summary = succeeded
      ? t('batchPartialResult', { succeeded, failed: failures.length })
      : t('batchAllFailed', { count: failures.length });
    ElMessage.warning(`${summary}${t('batchFailureDetail', { message: failures[0] })}`);
  }
  await loadProposals();
}

async function batchConfirm() {
  if (batchAction.value || !selectedRows.value.length) return;
  const rows = [...selectedRows.value];
  const confirmed = await ElMessageBox.confirm(
    buildConfirmContent(rows),
    t('batchConfirmTitle'),
    {
      customClass: 'agent-write-confirm',
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel'),
    },
  ).catch(() => null);
  if (!confirmed) return;
  await runBatch('confirm', rows);
}

async function batchReject() {
  if (batchAction.value || !selectedRows.value.length) return;
  const rows = [...selectedRows.value];
  const confirmed = await ElMessageBox.confirm(
    t('batchRejectConfirm', { count: rows.length }),
    t('batchRejectTitle'),
    { type: 'warning', confirmButtonText: t('reject'), cancelButtonText: t('cancel') },
  ).catch(() => null);
  if (!confirmed) return;
  await runBatch('reject', rows);
}

onMounted(loadProposals);
</script>

<style scoped lang="scss">
.workbench-home-agent-write {
  height: 100%;
  overflow: auto;

  .content {
    min-height: 480px;
    padding: 24px;
    background: var(--bg-color-page);
    border-radius: 4px;
  }

  .section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: 20px;
  }

  .tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }

  .section-tabs {
    flex: 1;
    min-width: 0;

    :deep(.el-tabs__header) {
      margin-bottom: 0;
    }

    :deep(.el-tabs__nav-wrap)::after {
      display: none;
    }
  }

  .pane-body {
    min-height: 320px;

    > .section:first-child {
      padding-top: 0;
      border-top: none;
    }
  }

  .status-filter {
    flex: none;
    width: 150px;
  }

  .batch-scope-hint {
    margin-bottom: 8px;
    color: var(--text-color-secondary);
    font-size: 12px;
  }

  .batch-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
    padding: 8px 12px;
    background: var(--bg-color-overlay);
    border-radius: 4px;

    :deep(.el-button + .el-button) {
      margin-left: 0;
    }
  }

  .batch-count {
    margin-right: 4px;
    color: var(--text-color-secondary);
    font-size: 13px;
  }

  .list-pagination {
    justify-content: flex-end;
    margin-top: 12px;
  }

  .undo-description {
    margin-bottom: 12px;
  }

  .section {
    padding-top: 16px;
    border-top: 1px solid var(--border-color-light);
  }

  .item-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 0;
    font-size: 13px;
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

  .section-title {
    margin-bottom: 8px;
    color: var(--text-color-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .field-preview {
    margin-top: 16px;
    padding: 12px;
    background: var(--bg-color-overlay);
    border-radius: 4px;
  }

  .field-row {
    display: flex;
    gap: 12px;
    padding: 4px 0;
    font-size: 13px;
  }

  .field-name {
    min-width: 120px;
    color: var(--text-color-secondary);
  }

  .field-value {
    color: var(--text-color-primary);
    word-break: break-all;
  }

  .result-alert {
    margin-top: 16px;
  }

  .managed-alert {
    margin-top: 16px;
  }

  .result-summary {
    margin-top: 16px;
    color: var(--text-color-secondary);
    font-size: 13px;
  }
}

:global(.el-message-box.agent-write-confirm) {
  width: 560px;
  max-width: calc(100vw - 32px);
  padding-bottom: 0;
}

:global(.el-message-box.agent-write-confirm .el-message-box__header) {
  padding: 20px 24px 4px;
}

:global(.el-message-box.agent-write-confirm .el-message-box__title) {
  color: var(--text-color-primary);
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

:global(.el-message-box.agent-write-confirm .el-message-box__content) {
  padding: 12px 24px 0;
  font-size: 13px;
}

:global(.el-message-box.agent-write-confirm .el-message-box__message) {
  flex: 1;
  min-width: 0;
}

:global(.el-message-box.agent-write-confirm .el-message-box__btns) {
  padding: 20px 24px;
}

:global(.agent-write-confirm__section-title) {
  margin-bottom: 10px;
  color: var(--text-color-primary);
  font-size: 13px;
  font-weight: 600;
}

:global(.agent-write-confirm__items) {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 40vh;
  overflow-y: auto;
}

:global(.agent-write-confirm__item-head) {
  display: flex;
  align-items: center;
  gap: 6px;
}

:global(.agent-write-confirm__index) {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--el-fill-color-light);
  color: var(--text-color-regular);
  font-size: 11px;
  line-height: 16px;
}

:global(.agent-write-confirm__action) {
  color: var(--text-color-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}

:global(.agent-write-confirm__target) {
  display: flex;
  flex-wrap: wrap;
  margin-top: 2px;
  color: var(--text-color-secondary);
  font-size: 12px;
  line-height: 20px;
}

:global(.agent-write-confirm__seg) {
  white-space: nowrap;
}

:global(.agent-write-confirm__sep) {
  margin: 0 6px;
}

:global(.agent-write-confirm__notes) {
  margin: 16px -24px 0;
  padding: 10px 24px;
  background: var(--el-fill-color);
  border-radius: 4px;
}

:global(.agent-write-confirm__notes-title) {
  margin-bottom: 4px;
  color: var(--text-color-primary);
  font-size: 12px;
  font-weight: 600;
}

:global(.agent-write-confirm__notes-list) {
  margin: 0;
  padding-left: 16px;
  list-style: disc;
  color: var(--text-color-regular);
  font-size: 12px;
  line-height: 20px;
}

:global(.agent-write-confirm__notes-list li + li) {
  margin-top: 4px;
}
</style>
