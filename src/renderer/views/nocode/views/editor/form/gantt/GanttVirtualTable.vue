<template>
  <div class="gantt-virtual-table">
    <table-header
      v-if="isShowHeader"
      :row-height-level="currentRowHeightLevel"
      @add-data="showFormRowDialog(FormMode.Add)"
      @execute-view-action="void handleExecuteViewAction($event)"
      @import-completed="void refreshData()"
      @change-row-height="handleChangeRowHeight"
      @open-batch-edit-dialog="batchEditDialogVisible = true"
      @open-assign-owner-dialog="handleHeaderAssignOwnerDialog"
    >
      <template #header-actions>
        <slot name="header-actions" />
      </template>
    </table-header>
    <div class="gantt-table-content">
      <div class="gantt-table-main">
        <virtual-table
          ref="virtualTableRef"
          class="nocode-virtual-table"
          :style="virtualTableStyle"
          :columns="virtualColumns"
          :rows="rows"
          :row-key="getVirtualRowKey"
          :external-hovered-row-index="externalHoveredRowIndex"
          :loading="loading"
          :estimated-row-height="estimatedRowHeight"
          :min-row-height="minRowHeight"
          :cell-vertical-align="cellVerticalAlign"
          :body-height-mode="bodyHeightMode"
          :row-class-name="getRowClassName"
          :show-footer="showAggregateFooter"
          :enable-column-resize="true"
          :get-cell-span="getCellSpan"
          :get-row-span-boundary="getRowSpanBoundary"
          :editable="true"
          edit-trigger="manual"
          :editor-registry="nocodeEditing.editorRegistry"
          :resolve-cell-editor="nocodeEditing.resolveCellEditor"
          :commit-cell-edit="nocodeEditing.commitCellEdit"
          :should-ignore-edit-outside-click="nocodeEditing.shouldIgnoreEditOutsideClick"
          @cell-click="handleCellClick"
          @cell-dblclick="handleCellDblClick"
          @cell-edit-start="handleCellEditStart"
          @cell-edit-commit="handleCellEditCommit"
          @cell-edit-cancel="handleCellEditCancel"
          @column-width-change="handleColumnWidthChange"
          @row-hover-change="handleRowHoverChange"
        >
          <template #header-cell="{ column, isLeaf }">
            <button
              v-if="column.meta?.kind === 'selection' && isMultiple"
              class="selection-button selection-button--header"
              type="button"
              @click.stop="toggleAllSelection"
            >
              <span
                class="selection-button__box"
                :class="{
                  checked: checkAllState.checked,
                  indeterminate: checkAllState.indeterminate,
                }"
              >
                <span v-if="checkAllState.indeterminate" class="selection-button__indeterminate"></span>
                <template v-else-if="checkAllState.checked">✓</template>
              </span>
            </button>
            <nocode-virtual-header-cell
              v-else-if="resolveHeaderDescriptor(column, isLeaf)"
              :descriptor="resolveHeaderDescriptor(column, isLeaf)"
              :show-menu="showHeaderMenu(column, isLeaf)"
              :single-line="shouldUseSingleLineHeaderTitle(column, isLeaf)"
              @action="handleHeaderAction($event, column)"
              @menu-open="handleHeaderMenuOpen(column, isLeaf)"
              @menu-close="handleHeaderMenuClose(column, isLeaf)"
            >
              <template #menu-extra>
                <div class="filter" v-if="shouldShowHeaderFilterPanel(column, isLeaf)">
                  <div class="filter-content">
                    <div class="filter-func">
                      <div class="filter-left">
                        <el-icon :size="16"><i-table-filter></i-table-filter></el-icon>
                        <span>{{ $t('NocodeTable.filter') }}</span>
                      </div>
                      <el-dropdown class="filter-right" trigger="click" popper-class="table-filter-dropdown-popper" :teleported="false">
                        <span class="el-dropdown-link">
                          {{ RuleFuncTextMapping[columnFilterInfo.func] }}
                          <el-icon class="el-icon--right">
                            <i-table-drop-down />
                          </el-icon>
                        </span>
                        <template #dropdown>
                          <el-dropdown-menu>
                            <el-dropdown-item
                              v-for="menu in resolveHeaderFilterMenus(column, isLeaf)"
                              :key="menu.title"
                              @click="menu.click"
                            >
                              {{ menu.title }}
                            </el-dropdown-item>
                          </el-dropdown-menu>
                        </template>
                      </el-dropdown>
                    </div>
                    <el-button link type="danger" @click="clearHeaderFilterValue" v-if="isHeaderFilterValueNotEmpty">
                      {{ $t('NocodeTable.clear') }}
                    </el-button>
                  </div>
                  <div class="filter-wrap">
                    <el-config-provider :locale="locale">
                      <filter-value-format
                        v-if="shouldShowHeaderFilterValue(columnFilterInfo)"
                        v-model="columnFilterInfo.value"
                        class="filter-input"
                        :teleported="false"
                        :element="resolveHeaderFilterInstance(column, isLeaf)"
                        :fieldId="resolveHeaderFilterFieldId(column, isLeaf)"
                        :type="resolveHeaderFilterValueType(column, isLeaf)"
                        style="flex: 1"
                        :placeholder="$t('NocodeTable.input')"
                      />
                    </el-config-provider>
                  </div>
                </div>
              </template>
            </nocode-virtual-header-cell>
            <span v-else>{{ column.title }}</span>
          </template>

          <template #footer-cell="{ column }">
            <table-footer-cell
              v-if="showAggregateFooter && column.meta?.kind === 'data'"
              :widget="widget"
              :params="column.meta?.sourceColumn"
              :subTableUID="resolveFooterSubTableUID(column)"
            />
          </template>

          <template #cell="{ row, column, rowIndex, editable, isEditing, startEdit }">
            <template v-if="getGanttGroupMeta(row)">
              <button
                v-if="isFirstVirtualColumn(column)"
                class="gantt-group-toggle"
                type="button"
                @click.stop="handleToggleGanttGroup(getGanttGroupMeta(row)?.key || '')"
              >
                <el-icon class="gantt-group-row__arrow" :class="{ 'is-expanded': getGanttGroupMeta(row)?.expanded }"><ArrowRight /></el-icon>
              </button>
              <button
                v-else-if="isFirstGanttDataColumn(column)"
                class="gantt-group-row"
                :style="{ paddingLeft: `${8 + (getGanttGroupMeta(row)?.depth || 0) * 16}px` }"
                type="button"
                @click.stop="handleToggleGanttGroup(getGanttGroupMeta(row)?.key || '')"
              >
                <span class="gantt-group-row__label">
                  <span v-if="getGanttGroupMeta(row)?.empty">{{ getGanttGroupMeta(row)?.label }}</span>
                  <table-cell-format
                    v-else-if="getGanttGroupSourceColumn(row)"
                    :value="getGanttGroupMeta(row)?.value"
                    :params="getGanttGroupSourceColumn(row)"
                    :widget="widget"
                    :row="row"
                    :rowHeightLevel="currentRowHeightLevel"
                    :cellVerticalAlign="cellVerticalAlign"
                    :isMergedAnchorCell="false"
                    :isEditAble="false"
                    :isPreparingEdit="false"
                    :isTableCellEditable="false"
                  />
                  <span v-else>{{ getGanttGroupMeta(row)?.label }}</span>
                </span>
                <span class="gantt-group-row__count">{{ getGanttGroupMeta(row)?.count }}</span>
              </button>
            </template>
            <template v-else-if="column.meta?.kind === 'selection'">
              <button
                :class="[
                  'selection-button',
                  'selection-button--body',
                  {
                    'selection-button--indexed': !props.showIndexColumn,
                    'selection-button--sequence': shouldShowSelectionSequence(row),
                  },
                ]"
                type="button"
                @click.stop="commitSelection(row, column)"
              >
                <span
                  :class="[
                    'selection-button__content',
                    { 'selection-button__content--indexed': !props.showIndexColumn },
                  ]"
                >
                  <template v-if="isMultiple && shouldShowSelectionSequence(row)">
                    <span class="selection-button__sequence-toggle">
                      <span class="selection-button__box selection-button__box--hover" aria-hidden="true"></span>
                      <span class="selection-button__box selection-button__box--sequence is-sequence">
                        {{ getRowSequence(row, rowIndex) }}
                      </span>
                    </span>
                  </template>
                  <span
                    v-else
                    class="selection-button__box"
                    :class="{
                      checked: isRowChecked(row),
                      'is-radio': !isMultiple,
                      'is-sequence': shouldShowSelectionSequence(row),
                    }"
                  >
                    <template v-if="isMultiple">
                      {{ isRowChecked(row) ? "✓" : (shouldShowSelectionSequence(row) ? getRowSequence(row, rowIndex) : "") }}
                    </template>
                    <template v-else>
                      <span class="selection-button__radio-dot"></span>
                    </template>
                  </span>
                </span>
              </button>
            </template>

            <template v-else-if="column.meta?.kind === 'index'">
              <span class="row-order-index-wrap">
                <span class="row-order-index">{{ getRowSequence(row, rowIndex) }}</span>
              </span>
            </template>

            <template v-else-if="column.meta?.kind === 'action'">
              <div class="row-action-wrap">
                <view-action-button-group
                  :items="getActionItems(row)"
                  :maxVisible="3"
                  :buttonWidth="76"
                  :overflowTakesSlot="true"
                  size="small"
                  @execute="emit('execute-view-action', { payload: $event, row })"
                />
              </div>
            </template>

            <template v-else-if="column.meta?.kind === 'share-link'">
              <div class="share-link-wrap">
                <el-dropdown
                  placement="bottom"
                  trigger="click"
                  teleported
                  popper-class="share-link-menu-popper"
                >
                  <el-button
                    class="icon-btn"
                    link
                    :title="$t('NocodeTable.shareUrl')"
                    @click.stop
                  >
                    <el-icon><i-ven-copy-link /></el-icon>
                  </el-button>
                  <template #dropdown>
                    <el-dropdown-menu class="share-link-menu" @click.stop>
                      <el-dropdown-item
                        v-if="props.canCopyInternalRowShare"
                        class="share-link-menu__item-wrap"
                        @click.stop="void props.copyInternalRowShareLink?.(row)"
                      >
                        {{ $t('NocodeTable.internalShareLink') }}
                      </el-dropdown-item>
                      <el-dropdown-item
                        v-if="props.canCopyPublicRowShare"
                        class="share-link-menu__item-wrap"
                        @click.stop="void props.copyPublicRowShareLink?.(row)"
                      >
                        {{ $t('NocodeTable.publicShareLink') }}
                      </el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </template>

            <table-cell-format
              v-else
              :value="row[column.dataIndex || column.key]"
              :params="column.meta?.sourceColumn"
              :widget="widget"
              :row="row"
              :rowHeightLevel="currentRowHeightLevel"
              :cellVerticalAlign="cellVerticalAlign"
              :isMergedAnchorCell="isMergedAnchorCell(row, rowIndex, column)"
              :isEditAble="shouldShowCellEditTrigger(row, column, editable, isEditing)"
              :isPreparingEdit="nocodeEditing.isDisplayCellPreparing(row, column)"
              :isTableCellEditable="Boolean(tableProps?.isTableCellEditable)"
              @edit-click="void nocodeEditing.handleDisplayEditClick({ row, column, startEdit })"
              @show-related-form="handleShowRelatedFormEvent"
              @show-link-form="handleShowLinkFormEvent"
              @show-related-sub-form="handleShowRelatedSubFormEvent"
            />
          </template>
        </virtual-table>
      </div>
      <slot v-if="layout === 'gantt'" name="gantt-timeline" />
    </div>
    <div v-if="isShowPagination || paginationTotalOnly" class="gantt-pagination">
      <el-pagination
        background
        :total="paginationTotal ?? widget.total"
        :page-size="widget.pageSize"
        :current-page="widget.currentPage"
        :layout="paginationTotalOnly ? 'total' : 'sizes, prev, pager, next'"
        :page-sizes="[10, 20, 30, 40, 50, 100, 200]"
        @update:page-size="handlePageSizeChange"
        @update:current-page="handleCurrentPageChange"
      />
    </div>
    <teleport to="body">
      <data-form-dialog
        v-if="dialogVisible"
        v-model="dialogVisible"
        :title="dialogTitle"
        :nocode-form-props="{ nocodeId: dialogNocodeId, nocodeSign: nocode?.body?.sign || '', tableUID: dialogTableUID, uuid: dialogUuid, row: dialogRow }"
        :form-mode="dialogMode"
        :content-refresh-key="dialogRefreshKey"
        :workbench-scoped="workbenchScopedFormDialog"
        @submitted="handleDialogSubmitted"
        @deleted="handleDialogDeleted"
      />
      <base-data-form-dialog
        v-if="relatedDetailDialogVisible"
        v-model="relatedDetailDialogVisible"
        :title="relatedDetailDialogTitle"
        :nocode-form-props="relatedDetailFormProps"
        :form-mode="FormMode.Edit"
        :content-refresh-key="dialogRefreshKey"
        :show-display-fields="false"
        :is-edit-data-able="relatedDetailCanEdit"
        :is-delete-data-able="relatedDetailCanDelete"
        :is-related-detail-dialog="true"
        @submitted="handleRelatedDetailSubmitted"
        @deleted="handleRelatedDetailDeleted"
      />
      <data-view-dialog
        v-if="dataViewDialogVisible"
        v-model="dataViewDialogVisible"
        :nocodeId="linkTableInfo.nocodeId || props.nocodeId"
        :tableId="linkTableInfo.tableId"
        :filterPath="linkTableInfo.filterPath"
      />
      <nocode-table-dialog
        v-if="relatedSubTableDialogVisible"
        v-model="relatedSubTableDialogVisible"
        :title="String(relatedSubTableDialogInfo.title || '')"
        v-bind="relatedSubTableDialogInfo"
        ref="relatedSubTableDialogRef"
      />
      <table-assign-owner-dialog
        v-if="assignOwnerDialogVisible"
        v-model="assignOwnerDialogVisible"
        :rows="assignOwnerDialogRows"
        :initial-owner-id="assignOwnerDialogInitialOwnerId"
        :on-submit="assignOwnerDialogOnSubmit"
      />
      <table-batch-edit-dialog
        v-if="batchEditDialogVisible"
        v-model="batchEditDialogVisible"
        :refresh-data="refreshData"
      />
    </teleport>
  </div>
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, PropType, reactive, ref, toRaw, watch, type Ref } from "vue";
import { ExecuteViewActionResult, FieldAuthValue, FilterRule, FormTableRowHeight, LogicalOperator, Nocode, NocodeBody, NocodeFormData, ViewAction, ViewActionBehaviorType, ViewActionPlacement, ViewActionTriggerMode, FormTableViewMeta } from "@common/types/nocode";
import { Field, FieldUID, OptionTableUID, Row, TableUID } from "@common/types/project";
import { FormCondition, RuleFunc, RuleFuncTextMapping, RuleFuncValue } from "@common/types/nocode";
import { SystemField } from "@common/utils/connection";
import { getAllRelatedDepartments } from "@common/utils";
import { usePassportStore } from "@renderer/stores";
import { NOCODE, ORGANIZE_UTIL } from "@renderer/types";
import { useRuntime } from "@renderer/utils";
import { projectApi } from "@renderer/utils/api/project";
import { canReadNocodeTableDataByBody, isPublicDataPermissionBypassedRoute } from "@renderer/views/nocode/utils/data-permission";
import { useRoute } from "vue-router";
import { provideFormTable } from "../hooks";
import { provideTable, provideTableProps, useTableProps } from "../../../../components/global/table/hooks";
import type { TableProps } from "../../../../components/global/table/types";
import { Table } from "../../../../components/global/table/table";
import { isAutoComputeColumn } from "../../../../components/global/table/column-capability";
import { Column } from "../../../../components/global/table/table";
import {
  buildNocodeHeaderDescriptors,
  buildNocodeVirtualColumns,
  buildNocodeRowSpanBoundaries,
  createNocodeDelayedSelectionController,
  getNocodeRowSequence,
  getNocodeVirtualRowKey,
  isNocodeRowChecked,
  normalizeNocodeSelectionRows,
  reconcileNocodeSelectionRows,
  resolveNocodeCheckAllState,
  resolveNocodeDetailTrigger,
  resolveNocodeCellSpan,
  resolveNocodeRowClassName,
  shouldShowNocodeSelectionSequence,
  shouldDelayNocodeSelectionOnDblclick,
  shouldSyncNocodeSelectedRowOnRowActivate,
  toggleNocodeSelectionState,
  VirtualTable,
  VirtualTableBodyHeightMode,
  VirtualTableColumn,
  VirtualTableVerticalAlign,
} from "@renderer/components/virtual-table";
import {
  NocodeHeaderActionKey,
  NocodeHeaderDescriptor,
  NocodeHeaderMenuMode,
} from "@renderer/components/virtual-table/nocode-header-contract";
import TableCellFormat from "../../../../components/global/table/components/cell/TableCellFormat.vue";
import TableFooterCell from "../../../../components/global/table/components/cell/TableFooterCell.vue";
import TableHeader from "../../../../components/global/table/components/TableHeader.vue";
import FilterValueFormat from "../../../../components/global/table/components/FilterValueFormat.vue";
import NocodeVirtualHeaderCell from "../../../../components/global/table/components/NocodeVirtualHeaderCell.vue";
import ViewActionButtonGroup from "../../../../components/global/table/components/ViewActionButtonGroup.vue";
import { useNocodeTableEditing } from "../../../../components/global/table/nocode-editing/useNocodeTableEditing";
import { commitNocodeTableCellEdits } from "../../../../components/global/table/nocode-editing/commitNocodeTableCellEdit";
import { resolveNocodeTableCellEditingState } from "../../../../components/global/table/nocode-editing/capabilities";
import type { NocodeTableColumnLike } from "../../../../components/global/table/nocode-editing/types";
import i18next from "i18next";
import { ArrowRight } from "@element-plus/icons-vue";
import DataFormDialog from "../../../../components/global/table/components/DataFormDialog.vue";
import BaseDataFormDialog from "../../../../components/global/table/components/BaseDataFormDialog.vue";
import DataViewDialog from "../../../viewer/dialog/DataViewDialog.vue";
import NocodeTableDialog from "../../../../components/global/table/components/NocodeTableDialog.vue";
import { FormMode, TableAssignOwnerDialogOptions } from "../../../../components/global/table/types";
import {
  createColumnFilterTarget,
  getFilterDefaultValue,
  getFilterFuncInfo,
  getFilterFuncValue,
  isFilterValueVisible,
  useFilterElementResolver,
} from "../../../../components/global/table/filter";
import { cloneDeep } from "lodash";
import { equals, isEmpty } from "@common/utils/object";
import { formDataApi } from "@renderer/utils/api/form-data";
import { getViewActionTriggerMode, isViewActionSelectedTarget, isViewActionViewTarget } from "@common/utils/viewAction";
import { getNocodeDataSourceTableByOptionTableUID } from "@common/utils/connection";
import { ElLoading, ElMessage, ElMessageBox } from "element-plus";
import type { OrganizeUtil } from "@renderer/views/nocode/utils";
import { enqueueNocodeMutation, getNocodeTocSaveQueueKey } from "../../../viewer/main/nocodeTocSave";
import { WORKBENCH_AI_FORM_FILL_CONTEXT } from "@renderer/views/nocode/views/workbench/AI/workbenchAiFormFillContext";

const TableAssignOwnerDialog = defineAsyncComponent(() => import("../../../../components/global/table/components/TableAssignOwnerDialog.vue"));
const TableBatchEditDialog = defineAsyncComponent(() => import("../../../../components/global/table/components/TableBatchEditDialog.vue"));

type ActionItem = {
  action: ViewAction;
  disabled?: boolean;
  tip?: string;
};

type RelatedDetailPayload = {
  relatedTableUID: OptionTableUID;
  uuid: string;
  row?: Row | null;
  fieldUID?: string;
  sourceContext?: {
    nocodeId: string;
    tableUID?: OptionTableUID;
    formData?: NocodeBody["formData"];
    otherDataSources?: NocodeBody["otherDataSources"];
  };
};

type RelatedDetailDataSource = NonNullable<NocodeBody["otherDataSources"]>[number] & {
  permissions?: NocodeBody["permissions"];
};

const props = defineProps({
  widget: {
    type: Object as PropType<Table>,
    required: false,
  },
  nocodeId: { type: String, default: "" },
  tableUID: { type: String, default: "" },
  viewId: { type: String, default: undefined },
  tableViewMeta: { type: Object as PropType<FormTableViewMeta>, default: () => ({}) },
  topLimit: { type: Number, default: undefined },
  preHiddenColumns: { type: Array as PropType<FieldUID[]>, default: () => [] },
  preViewFilterRules: { type: Array as PropType<FilterRule[] | undefined>, default: undefined },
  externalTableViewMeta: { type: Boolean, default: false },
  onExternalTableViewMetaChange: { type: Function as PropType<(meta: FormTableViewMeta) => void>, default: undefined },
  externalRows: { type: Array as PropType<Row[] | undefined>, default: undefined },
  externalSelectionRows: { type: Array as PropType<Row[] | null | undefined>, default: undefined },
  externalHoveredRowIndex: { type: Number as PropType<number | null | undefined>, default: undefined },
  ganttGroupableFieldUIDs: { type: Array as PropType<FieldUID[]>, default: () => [] },
  ganttGroupedFieldUIDs: { type: Array as PropType<FieldUID[]>, default: () => [] },
  requiredSubTableFieldUIDs: { type: Array as PropType<FieldUID[]>, default: () => [] },
  active: { type: Boolean, default: true },
  layout: { type: String, default: "gantt" },
  uid: { type: String, default: undefined },
  actions: { type: Array as PropType<ViewAction[]>, default: () => [] },
  isShowPagination: { type: Boolean, default: false },
  paginationTotalOnly: { type: Boolean, default: false },
  paginationTotal: { type: Number, default: undefined },
  isShowHeader: { type: Boolean, default: true },
  isAddDataAble: { type: Boolean, default: false },
  isImportDataAble: { type: Boolean, default: false },
  isExportDataAble: { type: Boolean, default: true },
  isPrintDataAble: { type: Boolean, default: true },
  isEditDataAble: { type: Boolean, default: false },
  isDeleteDataAble: { type: Boolean, default: false },
  isShowMoreMenu: { type: Boolean, default: false },
  searchable: { type: Boolean, default: true },
  filterable: { type: Boolean, default: true },
  isChangeFilterDisplayMode: { type: Boolean, default: false },
  changeRowHeightAble: { type: Boolean, default: true },
  isTableCellEditable: { type: Boolean, default: true },
  onRowsChange: { type: Function as PropType<(rows: Row[]) => void>, default: undefined },
  displayColumns: {
    type: Array as PropType<Column[]>,
    default: () => [],
  },
  rowHeightLevel: {
    type: String as PropType<FormTableRowHeight>,
    default: FormTableRowHeight.SMALL,
  },
  cellVerticalAlign: {
    type: String as PropType<VirtualTableVerticalAlign>,
    default: "top",
  },
  bodyHeightMode: {
    type: String as PropType<VirtualTableBodyHeightMode>,
    default: "fill",
  },
  loading: {
    type: Boolean,
    default: false,
  },
  isCellEdit: {
    type: Boolean,
    default: false,
  },
  isMobileDevice: {
    type: Boolean,
    default: false,
  },
  isShowCheck: {
    type: Boolean,
    default: true,
  },
  showIndexColumn: {
    type: Boolean,
    default: false,
  },
  showSelectionSequence: {
    type: Boolean,
    default: true,
  },
  isMultiple: {
    type: Boolean,
    default: true,
  },
  showTableActionPanel: {
    type: Boolean,
    default: false,
  },
  tableActionColumnWidth: {
    type: Number,
    default: 180,
  },
  tableWidthData: {
    type: Object as PropType<Record<string, number>>,
    default: () => ({}),
  },
  getRecordActionItems: {
    type: Function as PropType<(placement: ViewActionPlacement, row?: Row) => ActionItem[]>,
    default: () => [],
  },
  clickRowShowDetail: {
    type: Boolean,
    default: true,
  },
  rowDetailTrigger: {
    type: String as PropType<"click" | "dblclick">,
    default: "click",
  },
  clickRowChecked: {
    type: Boolean,
    default: false,
  },
  showAggregateFooter: {
    type: Boolean,
    default: false,
  },
  openedRowKey: {
    type: [String, Number] as PropType<string | number | null>,
    default: null,
  },
  sortable: {
    type: Boolean,
    default: true,
  },
  hideColumnsAble: {
    type: Boolean,
    default: true,
  },
  updateColumnDataAble: {
    type: Boolean,
    default: false,
  },
  isShowTableHeaderMenu: {
    type: Boolean,
    default: true,
  },
  headerMenuMode: {
    type: String as PropType<NocodeHeaderMenuMode>,
    default: "full",
  },
  enableHeaderFilterPanel: {
    type: Boolean,
    default: true,
  },
  sortFieldsMap: {
    type: Object as PropType<Record<string, number | undefined>>,
    default: () => ({}),
  },
  filterConditions: {
    type: Array as PropType<Array<{ uid?: string | null; value?: unknown }>>,
    default: () => [],
  },
  canUpdateColumnData: {
    type: Function as PropType<(column: Column) => boolean>,
    default: () => false,
  },
  locale: {
    type: Object as PropType<Record<string, unknown>>,
    default: undefined,
  },
  headerFilterInfo: {
    type: Object as PropType<FormCondition>,
    default: () => ({
      uid: null,
      func: RuleFunc.EQUAL,
      value: "",
    }),
  },
  isHeaderFilterValueNotEmpty: {
    type: Boolean,
    default: false,
  },
  getHeaderFilterMenus: {
    type: Function as PropType<(column: Column, parentColumn?: Column) => Array<{ title: string; click: () => void }>>,
    default: () => [],
  },
  getHeaderFilterInstance: {
    type: Function as PropType<(column: Column, parentColumn?: Column) => unknown>,
    default: () => undefined,
  },
  getHeaderFilterValueType: {
    type: Function as PropType<(func: RuleFunc, column: Column, parentColumn?: Column) => RuleFuncValue>,
    default: () => undefined,
  },
  shouldShowHeaderFilterValue: {
    type: Function as PropType<(condition: FormCondition) => boolean>,
    default: () => false,
  },
  fixedColumnCount: {
    type: Number as PropType<0 | 1 | 2 | 3 | 4>,
    default: 0,
  },
  enableShareLinkColumn: {
    type: Boolean,
    default: false,
  },
  showShareLinkColumn: {
    type: Boolean,
    default: false,
  },
  canCopyInternalRowShare: {
    type: Boolean,
    default: false,
  },
  canCopyPublicRowShare: {
    type: Boolean,
    default: false,
  },
  copyInternalRowShareLink: {
    type: Function as PropType<(row: Row) => void | Promise<void>>,
    default: undefined,
  },
  copyPublicRowShareLink: {
    type: Function as PropType<(row: Row) => void | Promise<void>>,
    default: undefined,
  },
});

const emit = defineEmits([
  "update-cell-edit",
  "execute-view-action",
  "cell-click",
  "row-activate",
  "header-action",
  "column-width-change",
  "header-filter-menu-open",
  "header-filter-menu-close",
  "header-filter-clear",
  "toggle-checkbox-row",
  "toggle-check-all",
  "cell-edit-commit",
  "changeShowRows",
  "ganttDataChange",
  "submitted",
  "groupGanttColumn",
  "toggleGanttGroup",
  "rowHoverChange",
  "selectionChange",
]);

const virtualTableRef = ref<InstanceType<typeof VirtualTable> | null>(null);
const localIsCellEdit = ref(props.isCellEdit);
watch(() => props.isCellEdit, value => { localIsCellEdit.value = value; });
const handleCellEditStart = () => {
  localIsCellEdit.value = true;
  emit("update-cell-edit", true);
};
const handleCellEditCancel = () => {
  localIsCellEdit.value = false;
  emit("update-cell-edit", false);
};
const handleCellEditCommit = async () => {
  localIsCellEdit.value = false;
  emit("update-cell-edit", false);
  emit("cell-edit-commit");
  emit("ganttDataChange");
};
const handleToggleGanttGroup = (groupKey: string) => {
  emit("toggleGanttGroup", groupKey);
};
const handleRowHoverChange = (rowIndex: number | null) => {
  emit("rowHoverChange", rowIndex);
};

const runtime = useRuntime();
const route = useRoute();
const nocode = inject<Ref<Nocode | undefined>>(NOCODE, ref<Nocode>());
const organizeUtil = inject<OrganizeUtil | null>(ORGANIZE_UTIL, null);
const workbenchAiFormFillContext = inject(WORKBENCH_AI_FORM_FILL_CONTEXT, null);
const workbenchScopedFormDialog = computed(() => Boolean(workbenchAiFormFillContext?.overlayHost.value));
const assignOwnerDialogVisible = ref(false);
const assignOwnerDialogRows = ref<Row[]>([]);
const assignOwnerDialogInitialOwnerId = ref<string | undefined>();
const assignOwnerDialogOnSubmit = ref<TableAssignOwnerDialogOptions["onSubmit"]>();
const batchEditDialogVisible = ref(false);
const openAssignOwnerDialog = (options: TableAssignOwnerDialogOptions = {}) => {
  assignOwnerDialogRows.value = options.rows || [];
  assignOwnerDialogInitialOwnerId.value = options.initialOwnerId;
  assignOwnerDialogOnSubmit.value = options.onSubmit;
  assignOwnerDialogVisible.value = true;
};
const localTableProps = reactive({
  ...props,
  showRecycleBinEntry: false,
  nocodeId: props.nocodeId,
  tableUID: props.tableUID,
  viewId: props.viewId,
  uid: props.uid,
  tableViewMeta: props.tableViewMeta,
  actions: props.actions,
  isTableCellEditable: props.isTableCellEditable,
  topLimit: props.topLimit,
}) as unknown as TableProps;
watch(
  () => ({
    actions: props.actions,
    isAddDataAble: props.isAddDataAble,
    isImportDataAble: props.isImportDataAble,
    isExportDataAble: props.isExportDataAble,
    isPrintDataAble: props.isPrintDataAble,
    isEditDataAble: props.isEditDataAble,
    isDeleteDataAble: props.isDeleteDataAble,
    isShowMoreMenu: props.isShowMoreMenu,
    searchable: props.searchable,
    filterable: props.filterable,
    isChangeFilterDisplayMode: props.isChangeFilterDisplayMode,
    isTableCellEditable: props.isTableCellEditable,
    topLimit: props.topLimit,
    sortable: props.sortable,
    hideColumnsAble: props.hideColumnsAble,
    changeRowHeightAble: props.changeRowHeightAble,
    preHiddenColumns: props.preHiddenColumns,
    preViewFilterRules: props.preViewFilterRules,
    requiredSubTableFieldUIDs: props.requiredSubTableFieldUIDs,
  }),
  value => Object.assign(localTableProps, value),
  { deep: true },
);
const widget = props.widget || new Table(localTableProps);
widget.getMainSign = () => nocode.value?.body?.sign;
widget.setMainSign = (sign: string) => {
  if (nocode.value?.body) nocode.value.body.sign = sign;
};
const currentRowHeightLevel = ref(props.rowHeightLevel);
const currentTable = ref<Table | undefined>();
provideTable(widget);
provideTableProps(localTableProps);
provideFormTable(currentTable);
const handleViewMetaUpdate = (meta: FormTableViewMeta) => {
  if (props.externalTableViewMeta) {
    props.onExternalTableViewMetaChange?.(meta);
  }
};
widget.emitter.on("update-view-meta", handleViewMetaUpdate);
const injectedTableProps = useTableProps();
const tableProps = injectedTableProps || localTableProps;
const dialogVisible = ref(false);
const dialogUuid = ref("");
const dialogRow = ref<Row | null>(null);
const dialogNocodeId = ref(props.nocodeId);
const resolveDialogTableUID = (): OptionTableUID => [
  nocode.value?.body?.formData?.uid || "",
  props.tableUID,
];
const dialogTableUID = ref<OptionTableUID>(resolveDialogTableUID());
const dialogMode = ref<FormMode>(FormMode.Edit);
const dialogTitle = ref("");
const dialogRefreshKey = ref(0);
const relatedDetailDialogVisible = ref(false);
const relatedDetailDialogTitle = ref("");
const relatedDetailFormProps = ref<Record<string, unknown>>({});
const relatedDetailCanEdit = ref(false);
const relatedDetailCanDelete = ref(false);
const relatedDetailBodyCache = new Map<string, NocodeBody | null>();
const dataViewDialogVisible = ref(false);
const linkTableInfo = reactive({ tableId: "", filterPath: "", nocodeId: "" });
const relatedSubTableDialogVisible = ref(false);
const relatedSubTableDialogInfo = ref<Record<string, unknown>>({});
const relatedSubTableDialogRef = ref<{ setPreRow: (row: Row) => void } | null>(null);
const pendingRelatedSubTablePreRow = ref<Row | null>(null);
let tableInitialized = false;

const getDialogTitle = (tableUID: OptionTableUID) => {
  const plainTableUID = Array.isArray(tableUID) ? tableUID[1] : tableUID;
  const targetTable = widget.getTable(plainTableUID);
  return targetTable?.alias || targetTable?.meta?.name || "";
};

const getMergedHiddenColumns = () => Array.from(new Set([
  ...(props.preHiddenColumns || []),
  ...(props.tableViewMeta?.hiddenColumns || []),
]));
const applyTableDisplayProps = () => {
  widget.setTempShowTableRule("hiddenColumns", getMergedHiddenColumns());
  widget.setTempShowTableRule("columnOrders", props.tableViewMeta?.columnOrders || {});
  currentRowHeightLevel.value = widget.rowHeightLevel || props.rowHeightLevel;
};
const notifyWidgetRowsChanged = () => {
  const nextRows = (widget.showRows || []) as Row[];
  props.onRowsChange?.(nextRows);
  emit("changeShowRows", nextRows);
};
const refreshData = async () => {
  await widget.refreshData();
};
const handleHeaderAssignOwnerDialog = () => {
  openAssignOwnerDialog({
    rows: [...(widget.checkboxRow || [])] as Row[],
    onSubmit: async (rows) => {
      await widget.updateRows(rows);
      await refreshData();
    },
  });
};

const initTable = async () => {
  const body = nocode.value?.body;
  if (!body?.formData || !props.tableUID) return;
  widget.init({
    runtime,
    nocodeBody: body,
    organizeUtil,
    meta: cloneDeep(props.tableViewMeta || body.formData.metas?.[props.tableUID] || {}),
  });
  currentTable.value = widget.getTable(props.tableUID) || body.formData.tables?.find((table) => table.uid === props.tableUID);
  applyTableDisplayProps();
  tableInitialized = true;
  await refreshData();
};

void initTable();

watch(
  () => ({
    hiddenColumns: props.tableViewMeta?.hiddenColumns || [],
    columnOrders: props.tableViewMeta?.columnOrders || {},
    preHiddenColumns: props.preHiddenColumns || [],
  }),
  (value, oldValue) => {
    if (!tableInitialized || equals(value, oldValue)) return;
    applyTableDisplayProps();
  },
  { deep: true },
);
watch(
  () => props.preViewFilterRules,
  (value, oldValue) => {
    if (!tableInitialized || equals(value, oldValue)) return;
    void refreshData();
  },
  { deep: true },
);

const CELL_DBLCLICK_SELECTION_DELAY = 220;
const delayedSelectionController = createNocodeDelayedSelectionController<Row>({
  delayMs: CELL_DBLCLICK_SELECTION_DELAY,
  getRowKey: (row) => row?.[widget.rowKey],
  schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
  cancel: (timer) => window.clearTimeout(timer),
});

const passportState = usePassportStore();

type GanttGroupMeta = {
  key: string;
  fieldUID: FieldUID;
  value: unknown;
  empty: boolean;
  label: string;
  depth: number;
  count: number;
  expanded: boolean;
};

const getGanttGroupMeta = (row: Row) => (row as Row & { __ganttGroup?: GanttGroupMeta }).__ganttGroup;

const rows = computed(() => props.externalRows ?? widget.showRows ?? []);
const selectionRows = computed(() => props.externalSelectionRows === null ? null : props.externalSelectionRows ?? rows.value);
const displayColumns = computed(() => {
  const hidden = new Set(widget.hiddenColumnIds || []);
  return (props.displayColumns.length ? props.displayColumns : (widget.allColumns || [])).filter((column) => !hidden.has(column.uid));
});
const rowSpanBoundaries = computed(() => buildNocodeRowSpanBoundaries(rows.value as Row[]));
watch(() => widget.showRows, notifyWidgetRowsChanged, { immediate: true, flush: "sync" });
watch(() => widget.checkboxRow, (checkedRows = []) => {
  const rowKey = widget.rowKey;
  const checkedRowKeys = checkedRows.flatMap((row) => {
    const value = row?.[rowKey];
    return value === undefined || value === null ? [] : [String(value)];
  });
  emit("selectionChange", checkedRowKeys);
}, { immediate: true });

const fixedRowContentHeight = computed(() => {
  if (currentRowHeightLevel.value === FormTableRowHeight.SMALL) {
    return 32;
  }
  if (currentRowHeightLevel.value === FormTableRowHeight.MEDIUM) {
    return 66;
  }
  if (currentRowHeightLevel.value === FormTableRowHeight.LARGE) {
    return 110;
  }
  return 66;
});

const estimatedRowHeight = computed(() => {
  if (currentRowHeightLevel.value === FormTableRowHeight.AUTO) {
    return 32;
  }
  return fixedRowContentHeight.value + 1;
});

const minRowHeight = computed(() => {
  if (currentRowHeightLevel.value === FormTableRowHeight.AUTO) {
    return 0;
  }
  return fixedRowContentHeight.value;
});

const selectionSequenceLineHeight = computed(() => {
  if (currentRowHeightLevel.value === FormTableRowHeight.MEDIUM || currentRowHeightLevel.value === FormTableRowHeight.LARGE) {
    return 22;
  }
  return 32;
});

const virtualTableStyle = computed(() => {
  return {
    "--nocode-selection-sequence-line-height": `${selectionSequenceLineHeight.value}px`,
  };
});

const normalizedFixedColumnCount = computed(() => {
  return Math.max(0, Math.min(4, Math.floor(Number(props.fixedColumnCount) || 0)));
});

const hasPresetFixedColumn = computed(() => normalizedFixedColumnCount.value > 0);

const presetFixedColumnId = computed(() => {
  if (normalizedFixedColumnCount.value <= 0) {
    return null;
  }
  return displayColumns.value[normalizedFixedColumnCount.value - 1]?.uid || null;
});

const manualFixedColumnId = computed(() => {
  return widget.hasFixedColumnIdSetting ? widget.fixedColumnId : null;
});

const effectiveFixedColumnId = computed(() => {
  return manualFixedColumnId.value ?? presetFixedColumnId.value;
});

const effectiveFixedColumnUidSet = computed(() => {
  const fixedColumnId = effectiveFixedColumnId.value;
  if (!fixedColumnId) {
    return new Set<Field["uid"]>();
  }
  const columns = displayColumns.value;
  const fixedIndex = columns.findIndex((column) => column.uid === fixedColumnId);
  return new Set(
    fixedIndex >= 0
      ? columns.slice(0, fixedIndex + 1).map((column) => column.uid)
      : [],
  );
});

const resolveFixedColumn = (uid: Field["uid"]) => {
  return effectiveFixedColumnUidSet.value.has(uid) ? "left" : "";
};

const effectiveTableWidthData = computed(() => (
  widget.getTableViewMeta("columnWidths") || props.tableWidthData
));
const effectiveSortFieldsMap = computed(() => widget.sortFieldsMap || props.sortFieldsMap);
const effectiveFilterConditions = computed(() => widget.filterRule?.conditions || props.filterConditions);

const virtualColumns = computed(() => {
  return buildNocodeVirtualColumns({
    displayColumns: displayColumns.value,
    tableWidthData: effectiveTableWidthData.value,
    isShowCheck: props.isShowCheck,
    showIndexColumn: props.showIndexColumn,
    showTableActionPanel: props.showTableActionPanel,
    tableActionColumnWidth: props.tableActionColumnWidth,
    isFixedColumn: resolveFixedColumn,
    appendColumns: props.enableShareLinkColumn && props.showShareLinkColumn ? [{
      key: "__share_link__",
      title: i18next.t("NocodeTable.shareUrl"),
      width: 110,
      resizable: false,
      align: "center",
      headerAlign: "center",
      meta: {
        kind: "share-link",
        allowUtilitySpan: true,
      },
    }] : [],
  });
});

const isFirstVirtualColumn = (column: VirtualTableColumn) => virtualColumns.value[0]?.key === column.key;
const isFirstGanttDataColumn = (column: VirtualTableColumn) => virtualColumns.value.find((item) => item.meta?.kind === "data")?.key === column.key;
const getGanttGroupSourceColumn = (row: Row) => {
  const group = getGanttGroupMeta(row);
  return group ? widget.allColumns.find((column) => column.uid === group.fieldUID) : undefined;
};

const nocodeEditing = useNocodeTableEditing({
  widget,
  rowHeightLevel: currentRowHeightLevel.value,
  isCellEdit: localIsCellEdit,
  tableProps: tableProps || {},
  isAdmin: computed(() => Boolean(passportState.account?.isAdmin)),
});

const shouldShowCellEditTrigger = (
  row: Row,
  column: VirtualTableColumn,
  editable: boolean,
  isEditing: boolean,
) => {
  if (isEditing) {
    return false;
  }
  return editable || nocodeEditing.isDisplayCellEditable(row, column);
};

const headerDescriptorMap = computed(() => {
  return new Map<string, NocodeHeaderDescriptor>(
    buildNocodeHeaderDescriptors({
      displayColumns: displayColumns.value,
      tableWidthData: effectiveTableWidthData.value,
      sortFieldsMap: effectiveSortFieldsMap.value,
      filterConditions: effectiveFilterConditions.value,
      sortable: props.sortable,
      hideColumnsAble: props.hideColumnsAble,
      updateColumnDataAble: props.updateColumnDataAble,
      headerMenuMode: props.headerMenuMode,
      enableHeaderFilterPanel: props.enableHeaderFilterPanel,
      isFixedColumn: resolveFixedColumn,
      isPresetFreezeActive: hasPresetFixedColumn.value && !manualFixedColumnId.value,
      isPresetFixedColumn: (uid) => {
        if (!hasPresetFixedColumn.value) {
          return false;
        }
        const presetFixedId = presetFixedColumnId.value;
        if (!presetFixedId) {
          return false;
        }
        const columns = displayColumns.value;
        const fixedIndex = columns.findIndex((column) => column.uid === presetFixedId);
        return fixedIndex >= 0 && columns.slice(0, fixedIndex + 1).some((column) => column.uid === uid);
      },
      fixedColumnId: effectiveFixedColumnId.value,
      isAutoComputeColumn: (column) => isAutoComputeColumn(column as Column),
      isSystemColumnWithoutSortAndFilter: (column) => isSystemColumnWithoutSortAndFilter(column as Column),
      canUpdateColumnData: (column) => props.canUpdateColumnData(column as Column),
      canGroupColumn: (column) => props.ganttGroupableFieldUIDs.includes(column.uid) && !props.ganttGroupedFieldUIDs.includes(column.uid),
    }).map((descriptor) => [descriptor.key, descriptor] as const),
  );
});

const getActionItems = (row: Row) => {
  return props.getRecordActionItems(ViewActionPlacement.TABLE_ACTION_COLUMN, row) || [];
};

const getViewActionRequest = async (action: ViewAction) => {
  const selectedRows = (widget.checkboxRow || []) as Row[];
  const selectedUUIDs = [...new Set(selectedRows
    .map(row => row?.[widget.rowKey])
    .filter(value => value !== undefined && value !== null)
    .map(value => String(value)))];
  const selectedTarget = isViewActionSelectedTarget(action.target);
  if (selectedTarget && !selectedUUIDs.length) {
    ElMessage.warning(i18next.t("NocodeTable.viewActionSelectDataFirst"));
    return undefined;
  }
  const isViewContext = isViewActionViewTarget(action.target);
  const hasSelectedRows = selectedTarget && selectedUUIDs.length > 0;
  return {
    nocodeId: props.nocodeId,
    tableUID: props.tableUID,
    viewId: props.viewId || "",
    actionId: action.id,
    targetUUIDs: hasSelectedRows ? selectedUUIDs : undefined,
    filterRule: isViewContext && !hasSelectedRows ? cloneDeep(widget.filterRule) : undefined,
    searchValue: isViewContext && !hasSelectedRows ? cloneDeep(widget.searchValue || []) : undefined,
    filters: isViewContext && !hasSelectedRows ? await widget.getDisplayFilters() : undefined,
  };
};

const handleExecuteViewAction = async (action: ViewAction) => {
  if (!props.viewId) {
    ElMessage.error(i18next.t("NocodeTable.viewNotFound"));
    return;
  }
  const request = await getViewActionRequest(action);
  if (!request) return;
  let loadingInstance = ElLoading.service({
    target: ".gantt-virtual-table",
    text: i18next.t("NocodeTable.actionExecuting"),
    background: "rgba(0, 0, 0, 0.15)",
  });
  let loadingClosed = false;
  const closeLoading = () => {
    if (loadingClosed) return;
    loadingClosed = true;
    loadingInstance.close();
  };
  try {
    let result: ExecuteViewActionResult;
    if (action.behavior.type === ViewActionBehaviorType.TRIGGER_PROCESS) {
      const viewContextOnce = getViewActionTriggerMode(action) === ViewActionTriggerMode.VIEW_CONTEXT_ONCE;
      const previewResult = (await formDataApi.executeViewAction({
        ...request,
        previewOnly: true,
        sign: nocode.value?.body?.sign || "",
        onMainSign: sign => { if (nocode.value) nocode.value.body.sign = sign; },
      })).data;
      if (previewResult.blockedByLimit) {
        ElMessage.error(previewResult.message || i18next.t("NocodeTable.viewActionScopeTooLarge"));
        return;
      }
      if (!viewContextOnce && (previewResult.affectedCount || 0) <= 0) {
        ElMessage.warning(previewResult.message || i18next.t("NocodeTable.viewActionNoExecutableData"));
        return;
      }
      if (!viewContextOnce && previewResult.requiresConfirm) {
        closeLoading();
        try {
          await ElMessageBox.confirm(
            previewResult.message || `${i18next.t("NocodeTable.viewActionConfirmPrefix")}${previewResult.affectedCount || 0}${i18next.t("NocodeTable.viewActionConfirmSuffix")}`,
            i18next.t("NocodeTable.viewActionConfirmTitle"),
            {
              confirmButtonText: i18next.t("NocodeTable.viewActionConfirmExecute"),
              cancelButtonText: i18next.t("NocodeTable.viewActionConfirmCancel"),
              type: "warning",
              closeOnClickModal: false,
              distinguishCancelAndClose: true,
            },
          );
        } catch {
          return;
        }
        loadingInstance = ElLoading.service({
          target: ".gantt-virtual-table",
          text: i18next.t("NocodeTable.actionExecuting"),
          background: "rgba(0, 0, 0, 0.15)",
        });
        loadingClosed = false;
      }
      result = (await formDataApi.executeViewAction({
        ...request,
        confirmed: !viewContextOnce && !!previewResult.requiresConfirm,
        expectedAffectedCount: !viewContextOnce ? previewResult.affectedCount : undefined,
        expectedAffectedRowsDigest: !viewContextOnce ? previewResult.affectedRowsDigest : undefined,
        sign: nocode.value?.body?.sign || "",
        onMainSign: sign => { if (nocode.value) nocode.value.body.sign = sign; },
      })).data;
    } else {
      result = (await formDataApi.executeViewAction({
        ...request,
        sign: nocode.value?.body?.sign || "",
        onMainSign: sign => { if (nocode.value) nocode.value.body.sign = sign; },
      })).data;
    }
    if (result.blockedByLimit) {
      ElMessage.error(result.message || i18next.t("NocodeTable.viewActionScopeTooLarge"));
      return;
    }
    if (result.requiresConfirm) {
      ElMessage.warning(result.message || i18next.t("NocodeTable.viewActionChangedNeedReconfirm"));
      return;
    }
    const failedCount = result.failedCount ?? result.failedItems?.length ?? 0;
    if (failedCount > 0) {
      ElMessage.warning(result.message || `${i18next.t("NocodeTable.viewActionBatchFailedPrefix")}${failedCount}`);
    } else if (result.type === ViewActionBehaviorType.TRIGGER_PROCESS) {
      ElMessage.success(result.message || i18next.t("NocodeTable.viewActionProcessTriggered"));
    } else if (result.type === ViewActionBehaviorType.CREATE_RECORD) {
      ElMessage.success(result.message || i18next.t("NocodeTable.viewActionCreateSuccess"));
    }
    if ((result.affectedCount || result.triggeredCount || result.successCount || 0) > 0) emit("ganttDataChange");
  } catch (error: unknown) {
    ElMessage.error(error instanceof Error ? error.message : i18next.t("NocodeTable.viewActionExecuteFailed"));
  } finally {
    closeLoading();
  }
};

const resolveFooterSubTableUID = (column: VirtualTableColumn) => {
  const sourceColumn = column.meta?.sourceColumn as Column | undefined;
  if (sourceColumn?.isSubColumn) {
    return sourceColumn.tableUID;
  }
  return sourceColumn?.extra?.subTableUID?.[1];
};

const getVirtualRowKey = (row: Row, rowIndex: number) => {
  const group = getGanttGroupMeta(row);
  if (group) return `gantt-group:${group.key}`;
  return getNocodeVirtualRowKey({
    row,
    rowKey: widget.rowKey,
    rowIndex,
  });
};

const getRowKey = (row: Row) => {
  return row?.[widget.rowKey];
};

const resolveSelectedRowColumn = (column?: VirtualTableColumn | Column | null) => {
  const rawColumn = column ? toRaw(column) : null;
  return rawColumn
    ? ((rawColumn as VirtualTableColumn).meta?.sourceColumn as Column | undefined || rawColumn as Column)
    : widget.allColumns?.[0] || null;
};

const getRowSequence = (row: Row, rowIndex: number) => {
  return getNocodeRowSequence({
    rows: rows.value as Row[],
    row,
    rowKey: widget.rowKey,
    rowIndex,
    currentPage: widget.currentPage,
    pageSize: widget.pageSize,
  });
};

const createSelectionRow = (row?: Row | null) => {
  if (!row) {
    return null;
  }

  const nextRow = {
    ...toRaw(row),
  } as Row;

  for (const { fieldUID, relationKey } of widget.subTableFieldUIDs || []) {
    const subRows = widget.subTableData?.[fieldUID]?.rows?.filter((subRow) => {
      return subRow?.[relationKey] === nextRow?.[widget.rowKey];
    }) || [];
    if (subRows.length > 0) {
      nextRow[fieldUID] = subRows;
    }
  }

  return nextRow;
};

const setSelectedRow = (row?: Row | null, column?: VirtualTableColumn | Column | null) => {
  widget.setSelectedRow(
    createSelectionRow(row) || null,
    row ? resolveSelectedRowColumn(column) : null,
  );
};

const allSelectableRows = computed(() => {
  return normalizeNocodeSelectionRows({
    rows: (selectionRows.value || []).filter((row) => !getGanttGroupMeta(row as Row)) as Row[],
    rowKey: widget.rowKey,
    mapRow: (row) => createSelectionRow(row as Row),
  });
});

watch(selectionRows, (nextRows) => {
  if (!props.isShowCheck) {
    return;
  }

  widget.setCheckboxRow(reconcileNocodeSelectionRows({
    availableRows: (nextRows || []).filter((row) => !getGanttGroupMeta(row as Row)) as Row[],
    checkedRows: widget.checkboxRow || [],
    rowKey: widget.rowKey,
    mapRow: (row) => createSelectionRow(row as Row),
  }));
}, { immediate: true });

const checkAllState = computed(() => {
  return resolveNocodeCheckAllState({
    rows: allSelectableRows.value as Row[],
    checkedRows: widget.checkboxRow || [],
    rowKey: widget.rowKey,
  });
});

const toggleAllSelection = () => {
  if (!props.isShowCheck || !props.isMultiple) {
    return;
  }

  const nextChecked = !checkAllState.value.checked;
  widget.setCheckboxRow(nextChecked ? allSelectableRows.value : []);

  if (!nextChecked) {
    setSelectedRow(null, null);
  }

  emit("toggle-check-all", {
    rows: allSelectableRows.value,
    isChecked: nextChecked,
  });
};

const getHeaderDescriptorKey = (column: VirtualTableColumn, isLeaf: boolean) => {
  const sourceColumn = column.meta?.sourceColumn as Column | undefined;
  const parentColumn = column.meta?.parentColumn as Column | undefined;
  if (!sourceColumn) {
    return null;
  }
  if (isLeaf && parentColumn?.uid) {
    return `${parentColumn.uid}.${sourceColumn.uid}`;
  }
  return sourceColumn.uid;
};

const resolveHeaderDescriptor = (column: VirtualTableColumn, isLeaf: boolean) => {
  const key = getHeaderDescriptorKey(column, isLeaf);
  if (!key) {
    return null;
  }
  return headerDescriptorMap.value.get(key) || null;
};

const resolveHeaderSourceColumn = (column: VirtualTableColumn) => {
  return column.meta?.sourceColumn as Column | undefined;
};

const resolveHeaderParentColumn = (column: VirtualTableColumn) => {
  return column.meta?.parentColumn as Column | undefined;
};

const isSystemColumnWithoutSortAndFilter = (column: Column) => {
  return [
    SystemField.DATA_TITLE,
    SystemField.UUID,
    SystemField.CURRENT_OWNER,
  ].includes(column.name as SystemField);
};

const shouldShowHeaderFilterPanel = (column: VirtualTableColumn, isLeaf: boolean) => {
  if (!props.enableHeaderFilterPanel || !isLeaf) {
    return false;
  }
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return false;
  }
  return !isSystemColumnWithoutSortAndFilter(sourceColumn) && !isAutoComputeColumn(sourceColumn);
};

const showHeaderMenu = (column: VirtualTableColumn, isLeaf: boolean) => {
  if (!props.isShowTableHeaderMenu) {
    return false;
  }
  const descriptor = resolveHeaderDescriptor(column, isLeaf);
  if (!descriptor) {
    return false;
  }
  return descriptor.actionKeys.length > 0 || shouldShowHeaderFilterPanel(column, isLeaf);
};

const shouldUseSingleLineHeaderTitle = (column: VirtualTableColumn, isLeaf: boolean) => {
  if (!isLeaf) {
    return true;
  }
  return Boolean(resolveHeaderParentColumn(column));
};

const resolveHeaderFilterFieldId = (column: VirtualTableColumn, isLeaf: boolean) => {
  const descriptor = resolveHeaderDescriptor(column, isLeaf);
  return descriptor?.filterKey || "";
};

const columnFilterInfo = ref<FormCondition>({
  uid: null,
  func: RuleFunc.EQUAL,
  value: "",
});
const activeFilterContext = ref<{ column: Column; parentColumn?: Column } | null>(null);
const { resolveInstance: resolveFilterInstance, getInstance: getResolvedFilterInstance } = useFilterElementResolver((elementId) => {
  return elementId ? widget.getInstanceById(elementId) : undefined;
});
const getHeaderFilterInstance = (column: Column, parentColumn?: Column) => {
  return getResolvedFilterInstance(createColumnFilterTarget(column, parentColumn));
};
const getHeaderFilterMenus = (column: Column, parentColumn?: Column) => {
  const target = createColumnFilterTarget(column, parentColumn);
  const funcInfo = getFilterFuncInfo(target, getHeaderFilterInstance(column, parentColumn));
  return Object.keys(funcInfo).map(key => ({
    title: RuleFuncTextMapping[key as RuleFunc],
    click: () => { columnFilterInfo.value.func = key as RuleFunc; },
  }));
};
const getHeaderFilterValueType = (func: RuleFunc, column: Column, parentColumn?: Column) => {
  const target = createColumnFilterTarget(column, parentColumn);
  return getFilterFuncValue(target, func, getHeaderFilterInstance(column, parentColumn));
};
const shouldShowHeaderFilterValue = (condition: FormCondition) => isFilterValueVisible(condition.func);
const hasHeaderFilterValue = (value: unknown): boolean => {
  if (typeof value === "number" || typeof value === "boolean") return true;
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0 && value.some(item => hasHeaderFilterValue(item));
  return !isEmpty(value);
};
const isHeaderFilterValueNotEmpty = computed(() => hasHeaderFilterValue(columnFilterInfo.value.value));
const clearHeaderFilterValue = () => {
  const context = activeFilterContext.value;
  if (!context) {
    columnFilterInfo.value.value = "";
  } else {
    columnFilterInfo.value.value = getFilterDefaultValue(
      getHeaderFilterValueType(columnFilterInfo.value.func, context.column, context.parentColumn),
    );
  }
  emit("header-filter-clear");
};

const resolveHeaderFilterMenus = (column: VirtualTableColumn) => {
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return [];
  }
  return getHeaderFilterMenus(sourceColumn, resolveHeaderParentColumn(column));
};

const resolveHeaderFilterInstance = (column: VirtualTableColumn) => {
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return undefined;
  }
  return getHeaderFilterInstance(sourceColumn, resolveHeaderParentColumn(column));
};

const resolveHeaderFilterValueType = (column: VirtualTableColumn) => {
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return undefined;
  }
  return getHeaderFilterValueType(
    columnFilterInfo.value.func as RuleFunc,
    sourceColumn,
    resolveHeaderParentColumn(column),
  );
};

const handleHeaderMenuOpen = async (column: VirtualTableColumn, isLeaf: boolean) => {
  if (!shouldShowHeaderFilterPanel(column, isLeaf)) {
    return;
  }
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return;
  }
  const parentColumn = resolveHeaderParentColumn(column);
  const target = createColumnFilterTarget(sourceColumn, parentColumn);
  activeFilterContext.value = { column: sourceColumn, parentColumn };
  await widget.ensureFormReady();
  await resolveFilterInstance(target);
  const condition = (widget.filterRule?.conditions || []).find(item => item.uid === target.key);
  const funcs = getFilterFuncInfo(target, getHeaderFilterInstance(sourceColumn, parentColumn));
  if (condition) {
    Object.assign(columnFilterInfo.value, cloneDeep(condition));
  } else {
    columnFilterInfo.value = {
      uid: target.key,
      func: (Object.keys(funcs)[0] as RuleFunc) || RuleFunc.EQUAL,
      value: "",
    };
  }
  emit("header-filter-menu-open", {
    column: sourceColumn,
    parentColumn,
  });
};

const handleHeaderMenuClose = async (column: VirtualTableColumn, isLeaf: boolean) => {
  if (!shouldShowHeaderFilterPanel(column, isLeaf)) {
    return;
  }
  const sourceColumn = resolveHeaderSourceColumn(column);
  if (!sourceColumn) {
    return;
  }
  const parentColumn = resolveHeaderParentColumn(column);
  const target = createColumnFilterTarget(sourceColumn, parentColumn);
  const currentCondition = (widget.filterRule?.conditions || []).find(item => item.uid === target.key);
  const funcs = getFilterFuncInfo(target, getHeaderFilterInstance(sourceColumn, parentColumn));
  const defaultFunc = (Object.keys(funcs)[0] as RuleFunc) || RuleFunc.EQUAL;
  if (!equals(currentCondition, columnFilterInfo.value)) {
    const nextRule = cloneDeep(widget.filterRule || {
      logic: LogicalOperator.AND,
      conditions: [],
    }) as FilterRule;
    const conditionIndex = nextRule.conditions.findIndex(item => item.uid === target.key);
    if (shouldShowHeaderFilterValue(columnFilterInfo.value) && !hasHeaderFilterValue(columnFilterInfo.value.value)) {
      if (conditionIndex > -1) nextRule.conditions.splice(conditionIndex, 1);
    } else if (conditionIndex > -1) {
      Object.assign(nextRule.conditions[conditionIndex], cloneDeep(columnFilterInfo.value));
    } else if (
      columnFilterInfo.value.value !== ""
      || (columnFilterInfo.value.func !== defaultFunc && columnFilterInfo.value.func !== RuleFunc.EQUAL)
    ) {
      nextRule.conditions.push(cloneDeep(columnFilterInfo.value));
    }
    widget.filterRule = nextRule;
    await refreshData();
  }
  emit("header-filter-menu-close", {
    column: sourceColumn,
    parentColumn,
  });
};

const getCellSpan = (row: Row, rowIndex: number, column: VirtualTableColumn) => {
  if (getGanttGroupMeta(row)) {
    return { rowSpan: 1, colSpan: 1 };
  }
  return resolveNocodeCellSpan({
    row,
    rowIndex,
    column,
    rowSpanBoundaries: rowSpanBoundaries.value,
  });
};

const isMergedAnchorCell = (row: Row, rowIndex: number, column: VirtualTableColumn) => {
  const span = getCellSpan(row, rowIndex, column);
  return span.rowSpan > 1 || span.colSpan > 1;
};

const getRowSpanBoundary = (_row: Row, rowIndex: number) => {
  return rowSpanBoundaries.value.get(rowIndex);
};

const isRowChecked = (row: Row) => {
  return isNocodeRowChecked({
    currentRows: widget.checkboxRow || [],
    row,
    rowKey: widget.rowKey,
  });
};

const shouldShowSelectionSequence = (row: Row) => {
  if (!props.showSelectionSequence) {
    return false;
  }
  return shouldShowNocodeSelectionSequence({
    isMultiple: props.isMultiple,
    checked: isRowChecked(row),
    showIndexColumn: props.showIndexColumn,
  });
};

const commitSelection = (
  row: Row,
  column?: VirtualTableColumn,
  options: { preserveDelayedSequence?: boolean } = {},
) => {
  if (getGanttGroupMeta(row)) {
    return null;
  }
  if (localIsCellEdit.value) {
    return null;
  }

  const rowKey = getRowKey(row);
  delayedSelectionController.clearPending(rowKey);
  if (!options.preserveDelayedSequence) {
    delayedSelectionController.clearSequence(rowKey);
    delayedSelectionController.clearCommitted(rowKey);
  }

  if (!props.isShowCheck) {
    setSelectedRow(row, column || null);
    return {
      checked: true,
      nextRows: widget.checkboxRow || [],
      nextSelectedRow: row,
      selectedRowChanged: true,
    };
  }

  const result = toggleNocodeSelectionState({
    currentRows: widget.checkboxRow || [],
    currentSelectedRow: widget.selectedRow || null,
    row,
    rowKey: widget.rowKey,
    isMultiple: props.isMultiple,
  });

  widget.setCheckboxRow(normalizeNocodeSelectionRows({
    rows: result.nextRows,
    rowKey: widget.rowKey,
    mapRow: (nextRow) => createSelectionRow(nextRow as Row),
  }));

  if (result.selectedRowChanged) {
    setSelectedRow(result.nextSelectedRow as Row | null, result.nextSelectedRow ? column || null : null);
  }

  emit("toggle-checkbox-row", createSelectionRow(row) as Row);

  return result;
};

const getRowClassName = (row: Row) => {
  if (getGanttGroupMeta(row)) return "is-gantt-group-row";
  return resolveNocodeRowClassName({
    checkedRows: widget.checkboxRow || [],
    selectedRow: widget.selectedRow || null,
    row,
    rowKey: widget.rowKey,
    isShowCheck: props.isShowCheck,
    openedRowKey: props.openedRowKey,
  });
};

const detailTrigger = computed(() => resolveNocodeDetailTrigger({
  rowDetailTrigger: props.rowDetailTrigger,
  isMobile: props.isMobileDevice,
}));

const shouldDelaySelectionOnDblclick = computed(() => shouldDelayNocodeSelectionOnDblclick({
  clickRowChecked: props.clickRowChecked,
  clickRowShowDetail: props.clickRowShowDetail,
  detailTrigger: detailTrigger.value,
  isShowCheck: props.isShowCheck,
  isMobile: props.isMobileDevice,
}));

const queueDelayedSelection = (row: Row, column: VirtualTableColumn, event?: MouseEvent) => {
  if (!shouldDelaySelectionOnDblclick.value) {
    return false;
  }
  if ((event?.detail ?? 1) !== 1) {
    return false;
  }

  const rowKey = getRowKey(row);
  if (rowKey === undefined || rowKey === null) {
    return false;
  }

  return delayedSelectionController.queue(row, () => {
    commitSelection(row, column, { preserveDelayedSequence: true });
  });
};

const handleCellClick = (payload: { row: Row; column: VirtualTableColumn; event: MouseEvent }) => {
  if (getGanttGroupMeta(payload.row)) return;
  if (localIsCellEdit.value) {
    return;
  }

  if (payload.column.meta?.kind === "selection") {
    commitSelection(payload.row, payload.column);
    return;
  }

  if (payload.column.meta?.kind === "action") {
    return;
  }

  if (shouldDelaySelectionOnDblclick.value && (payload.event?.detail ?? 1) > 1) {
    return;
  }

  if (props.clickRowChecked && !props.isMobileDevice) {
    const handledByDelay = queueDelayedSelection(payload.row, payload.column, payload.event);
    if (!handledByDelay) {
      commitSelection(payload.row, payload.column);
    }
  } else if (props.clickRowShowDetail && detailTrigger.value === "click") {
    delayedSelectionController.clearCommitted(getRowKey(payload.row));
    setSelectedRow(payload.row, payload.column);
  }

  emit("cell-click", payload);

  if (props.clickRowShowDetail && detailTrigger.value === "click") {
    const activation = {
      ...payload,
      syncSelectedRow: shouldSyncNocodeSelectedRowOnRowActivate({
        activationTrigger: "click",
        clickRowChecked: props.clickRowChecked,
        isShowCheck: props.isShowCheck,
        isMobile: props.isMobileDevice,
      }),
    };
    emit("row-activate", activation);
    showFormRowDialog(FormMode.Edit, String(payload.row[widget.rowKey] || ""));
  }
};

const handleCellDblClick = (payload: { row: Row; column: VirtualTableColumn; event: MouseEvent }) => {
  if (getGanttGroupMeta(payload.row)) return;
  if (localIsCellEdit.value) {
    return;
  }
  if (payload.column.meta?.kind === "selection" || payload.column.meta?.kind === "action") {
    return;
  }

  const rowKey = getRowKey(payload.row);
  const shouldRevertCommittedSelection = shouldDelaySelectionOnDblclick.value
    && delayedSelectionController.getCommitted(rowKey)?.sequenceId === delayedSelectionController.getSequence(rowKey);

  delayedSelectionController.clearAll(rowKey);

  if (shouldRevertCommittedSelection) {
    commitSelection(payload.row, payload.column);
  }

  if (!props.clickRowShowDetail || detailTrigger.value !== "dblclick") {
    return;
  }
  const activation = {
    ...payload,
    syncSelectedRow: shouldSyncNocodeSelectedRowOnRowActivate({
      activationTrigger: "dblclick",
      clickRowChecked: props.clickRowChecked,
      isShowCheck: props.isShowCheck,
      isMobile: props.isMobileDevice,
    }),
  };
  emit("row-activate", activation);
  showFormRowDialog(FormMode.Edit, String(payload.row[widget.rowKey] || ""));
};

const handleHeaderAction = async (actionKey: NocodeHeaderActionKey, column: VirtualTableColumn) => {
  const sourceColumn = column.meta?.sourceColumn as Column | undefined;
  if (!sourceColumn) {
    return;
  }
  if (actionKey === "group-by") {
    emit("groupGanttColumn", sourceColumn.uid);
    return;
  }
  if (actionKey === "sort-asc" || actionKey === "sort-desc") {
    const orderValue = actionKey === "sort-asc" ? 1 : -1;
    const nextSortFields = [...widget.sortFields];
    const current = nextSortFields.find(item => item.field === sourceColumn.uid);
    if (current?.value === orderValue) {
      widget.sortFields = nextSortFields.filter(item => item.field !== sourceColumn.uid);
    } else if (current) {
      current.value = orderValue;
      widget.sortFields = nextSortFields;
    } else {
      widget.sortFields = [...nextSortFields, { field: sourceColumn.uid, value: orderValue }];
    }
    await refreshData();
  } else if (actionKey === "freeze" || actionKey === "unfreeze") {
    widget.fixedColumnId = widget.fixedColumnId === sourceColumn.uid ? null : sourceColumn.uid;
  } else if (actionKey === "hide") {
    const hiddenIds = new Set(widget.hiddenColumnIds || []);
    hiddenIds.add(sourceColumn.uid);
    sourceColumn.subColumns?.forEach(item => hiddenIds.add(item.uid));
    const parentColumn = widget.allColumns.find(item => item.subColumns?.some(subColumn => subColumn.uid === sourceColumn.uid));
    if (parentColumn?.subColumns?.every(subColumn => hiddenIds.has(subColumn.uid))) {
      hiddenIds.add(parentColumn.uid);
    }
    widget.hiddenColumnIds = Array.from(hiddenIds);
  }
  emit("header-action", {
    actionKey,
    column: sourceColumn,
    parentColumn: column.meta?.parentColumn as Column | undefined,
  });
};

const handleColumnWidthChange = (payload: { column: VirtualTableColumn; width: number }) => {
  const sourceColumn = payload.column.meta?.sourceColumn as Column | undefined;
  if (!sourceColumn?.uid) {
    return;
  }
  widget.setTableViewMeta("columnWidths", {
    ...(widget.getTableViewMeta("columnWidths") || {}),
    [sourceColumn.uid]: payload.width,
  });
  emit("column-width-change", {
    column: sourceColumn,
    width: payload.width,
  });
};

const getRelatedDetailBodyData = (payload?: RelatedDetailPayload) => {
  if (payload?.sourceContext?.formData || payload?.sourceContext?.otherDataSources?.length) {
    return {
      formData: payload.sourceContext.formData,
      otherDataSources: payload.sourceContext.otherDataSources || [],
    };
  }
  return {
    formData: nocode.value?.body?.formData,
    otherDataSources: nocode.value?.body?.otherDataSources || [],
  };
};

const loadRelatedDetailFormContext = async (nocodeId: string, tableUID: TableUID, uuid: string) => {
  return axios.get("nocode/read-form-data", {
    params: { nocodeId, tableId: tableUID, uuid },
  }).then(({ data }) => data as {
    formData?: NocodeFormData;
    otherDataSources?: NocodeBody["otherDataSources"];
    row?: Row | null;
    fieldsAuth?: Record<string, FieldAuthValue> | "all";
  }).catch(() => null);
};

const loadRelatedDetailNocodeSign = async (nocodeId: string) => {
  return axios.post("project/get-nocode-sign", { nocodeId })
    .then(({ data }) => data?.sign || "")
    .catch(() => "");
};

const loadRelatedDetailPermissionBody = async (nocodeId: string) => {
  if (nocodeId === props.nocodeId) return nocode.value?.body || null;
  if (relatedDetailBodyCache.has(nocodeId)) return relatedDetailBodyCache.get(nocodeId) || null;
  const body = await projectApi.getNocodeBody(nocodeId).catch(() => null);
  relatedDetailBodyCache.set(nocodeId, body);
  return body;
};

const getRelatedDetailPermissionSource = (
  tableUID: TableUID,
  permissionBody?: NocodeBody | null,
  otherDataSources: NocodeBody["otherDataSources"] = [],
) => {
  const bodyData = permissionBody || nocode.value?.body;
  const targetDataSource = (bodyData?.otherDataSources || []).find(source => (
    (source.tables || []).some(table => table.uid === tableUID)
  )) as RelatedDetailDataSource | undefined;
  if (targetDataSource?.permissions) {
    return { permissions: targetDataSource.permissions } as Pick<NocodeBody, "permissions">;
  }
  if (permissionBody?.permissions) return permissionBody;
  const fallbackSource = (otherDataSources || []).find(source => (
    (source.tables || []).some(table => table.uid === tableUID)
  )) as RelatedDetailDataSource | undefined;
  return fallbackSource
    ? ({ permissions: fallbackSource.permissions } as Pick<NocodeBody, "permissions">)
    : bodyData;
};

const getRelatedDetailPermissions = (
  tableUID: TableUID,
  permissionBody?: NocodeBody | null,
  otherDataSources: NocodeBody["otherDataSources"] = [],
) => {
  if (isPublicDataPermissionBypassedRoute(route)) return { delete: false, update: false };
  if (passportState.account?.isAdmin) return { delete: true, update: true };
  const source = getRelatedDetailPermissionSource(tableUID, permissionBody, otherDataSources);
  const permissions = source?.permissions?.data?.[tableUID]?.other ?? [];
  if (isEmpty(permissions)) return { delete: true, update: true };
  const result = { delete: false, update: false };
  const departments = getAllRelatedDepartments(
    organizeUtil?.departments || [],
    passportState.account?.departments || [],
  );
  for (const permission of permissions) {
    const isMember = permission.memberRange?.rangeType === "all"
      || permission.memberRange?.range?.users?.includes(passportState.account?.id)
      || permission.memberRange?.range?.roles?.some(role => passportState.account?.roles?.includes(role))
      || permission.memberRange?.range?.departments?.some(departmentId => departments.includes(departmentId));
    if (!isMember) continue;
    result.delete = result.delete || Boolean(permission.handleRange?.delete);
    result.update = result.update || Boolean(permission.handleRange?.update);
    if (result.delete && result.update) break;
  }
  return result;
};

const handleShowRelatedFormEvent = async (payload: RelatedDetailPayload) => {
  if (!props.clickRowShowDetail) return;
  const relatedTableUID = payload.relatedTableUID?.[1];
  if (!relatedTableUID || !payload.uuid) return;
  const sourceBody = getRelatedDetailBodyData(payload);
  const sourceNocodeId = payload.sourceContext?.nocodeId || props.nocodeId;
  const relatedTableContext = getNocodeDataSourceTableByOptionTableUID(
    sourceBody,
    payload.relatedTableUID,
    { nocodeId: sourceNocodeId },
    true,
  );
  const targetNocodeId = relatedTableContext?.connection?.nocodeId || sourceNocodeId;
  const loadingInstance = ElLoading.service({
    target: ".gantt-virtual-table",
    text: i18next.t("GanttVirtualTable.loadingRelatedDetail"),
    background: "rgba(0, 0, 0, 0.15)",
  });
  try {
    const [detailContext, targetNocodeSign, permissionBody] = await Promise.all([
      loadRelatedDetailFormContext(targetNocodeId, relatedTableUID, String(payload.uuid)),
      loadRelatedDetailNocodeSign(targetNocodeId),
      loadRelatedDetailPermissionBody(targetNocodeId),
    ]);
    if (!detailContext?.formData) {
      ElMessage.error(i18next.t("GanttVirtualTable.relatedDetailLoadFailed"));
      return;
    }
    const detailRow = detailContext.row || payload.row || null;
    if (!detailRow) {
      ElMessage.error(i18next.t("GanttVirtualTable.recordNotFound"));
      return;
    }
    const targetTable = detailContext.formData.tables?.find(table => table.uid === relatedTableUID)
      || relatedTableContext?.table;
    const permissionSource = getRelatedDetailPermissionSource(
      relatedTableUID,
      permissionBody,
      detailContext.otherDataSources || [],
    );
    if (!targetTable || !canReadNocodeTableDataByBody(
      permissionSource as NocodeBody,
      relatedTableUID,
      organizeUtil?.departments || [],
      undefined,
      isPublicDataPermissionBypassedRoute(route),
    )) {
      ElMessage.error(i18next.t("GanttVirtualTable.relatedDetailNoPermission"));
      return;
    }
    const permissions = getRelatedDetailPermissions(
      relatedTableUID,
      permissionBody,
      detailContext.otherDataSources || [],
    );
    relatedDetailDialogTitle.value = targetTable.alias || targetTable.meta?.name || i18next.t("formFieldTypes.relatedData");
    relatedDetailCanEdit.value = permissions.update;
    relatedDetailCanDelete.value = permissions.delete;
    relatedDetailFormProps.value = {
      nocodeId: targetNocodeId,
      nocodeSign: targetNocodeSign,
      tableUID: payload.relatedTableUID,
      uuid: String(payload.uuid),
      row: detailRow,
      bootstrapData: {
        formData: detailContext.formData,
        otherDataSources: detailContext.otherDataSources || [],
      },
      permissionContextOverride: {
        nocodeBody: permissionBody || undefined,
        getPermissionBody: (tableId?: TableUID) => getRelatedDetailPermissionSource(
          tableId || relatedTableUID,
          permissionBody,
          detailContext.otherDataSources || [],
        ),
      },
      fieldsAuth: detailContext.fieldsAuth,
      relatedDetailHandler: (nextPayload: RelatedDetailPayload) => {
        void handleShowRelatedFormEvent(nextPayload);
      },
    };
    relatedDetailDialogVisible.value = true;
  } finally {
    loadingInstance.close();
  }
};

const handleShowLinkFormEvent = (tableId: string, filterPath: string, nocodeId?: string) => {
  linkTableInfo.tableId = tableId;
  linkTableInfo.filterPath = filterPath || "";
  linkTableInfo.nocodeId = nocodeId || props.nocodeId;
  dataViewDialogVisible.value = true;
};

const handleShowRelatedSubFormEvent = (row: Row, value: { uid: TableUID; name: string; fields: Field[] }) => {
  relatedSubTableDialogInfo.value = {
    title: value.name,
    nocodeId: props.nocodeId,
    tableUID: value.uid,
    permissionMode: "data",
    preFilterRule: {
      logic: LogicalOperator.OR,
      conditions: value.fields.map(field => ({
        uid: field.uid,
        func: RuleFunc.CONTAIN_ANY,
        value: [row[widget.rowKey]],
      })),
    },
  };
  relatedSubTableDialogVisible.value = true;
  pendingRelatedSubTablePreRow.value = value.fields.reduce((result, field) => {
    result[field.uid] = [row[widget.rowKey]];
    return result;
  }, {} as Row);
  void nextTick(() => {
    if (relatedSubTableDialogRef.value && pendingRelatedSubTablePreRow.value) {
      relatedSubTableDialogRef.value.setPreRow(pendingRelatedSubTablePreRow.value);
      pendingRelatedSubTablePreRow.value = null;
    }
  });
};

const handleRelatedDetailSubmitted = () => {
  relatedDetailDialogVisible.value = false;
  dialogRefreshKey.value += 1;
  emit("ganttDataChange");
};
const handleRelatedDetailDeleted = () => {
  relatedDetailDialogVisible.value = false;
  dialogRefreshKey.value += 1;
  emit("ganttDataChange");
};

const getShowRows = () => (widget.showRows || []) as Row[];
const getGanttRows = () => {
  const sourceRows = (widget.showRows || []) as Row[];
  const rowIndexes = new Map<string, number>();
  return sourceRows.map((row) => {
    const parentId = String(row[widget.rowKey] ?? "");
    const subformRowIndex = rowIndexes.get(parentId) || 0;
    rowIndexes.set(parentId, subformRowIndex + 1);
    const subformRowId = props.requiredSubTableFieldUIDs.flatMap((fieldUID) => {
      const parentColumn = widget.allColumns.find((column) => column.uid === fieldUID);
      const subTableUID = parentColumn?.extra?.subTableUID?.[1];
      const subTable = subTableUID ? widget.getTable(subTableUID) : undefined;
      const subUuidField = subTable?.fields?.find((field) => field.meta?.name === "_uuid");
      return subUuidField?.uid && row[subUuidField.uid] !== undefined
        ? [row[subUuidField.uid]]
        : [];
    }).find((value) => typeof value === "string" || typeof value === "number");
    return { row, subformRowIndex, subformRowId: subformRowId === undefined ? undefined : String(subformRowId) };
  });
};
const getGanttFilteredRows = (requiredFieldUIDs: FieldUID[] = props.requiredSubTableFieldUIDs) => {
  return widget.getAllFilteredRows(requiredFieldUIDs) as Promise<Row[]>;
};
const getGanttDisplayColumn = (fieldUID?: FieldUID): NocodeTableColumnLike | undefined => {
  if (!fieldUID) return undefined;
  const sourceColumn = widget.allColumns.flatMap((column) => [column, ...(column.subColumns || [])]).find((column) => column.uid === fieldUID);
  return sourceColumn ? { field: sourceColumn.uid, title: sourceColumn.alias, params: sourceColumn } : undefined;
};
const getDisplaySettings = () => ({
  hiddenColumns: widget.hiddenColumnIds || [],
  columnOrders: widget.columnOrders || {},
});
const canUpdate = () => Boolean(tableProps.isEditDataAble);
const canEditGanttFields = (row: Row, fieldUIDs: FieldUID[]) => canUpdate() && fieldUIDs.every((fieldUID) => {
  const column = getGanttDisplayColumn(fieldUID);
  if (!column) return false;
  return resolveNocodeTableCellEditingState({
    widget,
    row,
    column,
    tableProps,
    isCellEdit: localIsCellEdit.value,
    isAdmin: Boolean(passportState.account?.isAdmin),
  }).editable;
});
const updateGanttFields = async (row: Row, updates: Array<{ fieldUID: FieldUID; nextValue: unknown }>) => {
  if (!updates.length || !canEditGanttFields(row, updates.map((item) => item.fieldUID))) return false;
  const edits = updates.map((update) => {
    const column = getGanttDisplayColumn(update.fieldUID);
    return column ? { column, previousValue: row[update.fieldUID], nextValue: update.nextValue } : undefined;
  }).filter(Boolean) as Array<{ column: NocodeTableColumnLike; previousValue: unknown; nextValue: unknown }>;
  if (edits.length !== updates.length) return false;
  const result = await enqueueNocodeMutation(
    getNocodeTocSaveQueueKey(props.nocodeId),
    widget.getMainSign?.(),
    async () => {
      const commitResult = await commitNocodeTableCellEdits({ widget, row, edits, tableProps });
      return {
        value: commitResult,
        sign: widget.getMainSign?.(),
      };
    },
  );
  if (!result) return false;
  if (result.status === "rejected") return false;
  updates.forEach((update) => { row[update.fieldUID] = update.nextValue; });
  return true;
};
const showFormRowDialog = (mode: FormMode, uuid?: string) => {
  dialogNocodeId.value = props.nocodeId;
  dialogTableUID.value = resolveDialogTableUID();
  dialogMode.value = mode;
  dialogUuid.value = String(uuid || "");
  dialogRow.value = (uuid ? rows.value.find((row) => String(row[widget.rowKey]) === String(uuid)) : null) || null;
  dialogTitle.value = getDialogTitle(dialogTableUID.value);
  dialogVisible.value = true;
};
const handleDialogSubmitted = () => {
  dialogVisible.value = false;
  dialogRefreshKey.value += 1;
  emit("submitted", dialogMode.value);
};
const handleDialogDeleted = () => {
  dialogVisible.value = false;
  dialogRefreshKey.value += 1;
  emit("submitted", dialogMode.value);
};
const handleChangeRowHeight = (value: FormTableRowHeight) => {
  currentRowHeightLevel.value = value;
  widget.rowHeightLevel = value;
};
const handlePageSizeChange = (pageSize: number) => {
  widget.pageSize = pageSize;
  widget.currentPage = 1;
  widget.setTableViewMeta("pageSize", pageSize);
  void refreshData();
};
const handleCurrentPageChange = (page: number) => {
  widget.currentPage = page;
  void refreshData();
};

onBeforeUnmount(() => {
  delayedSelectionController.clearAll();
  widget.emitter.off("update-view-meta", handleViewMetaUpdate);
  widget.dispose();
});

defineExpose({
  getInnerTable: () => virtualTableRef.value,
  getShowRows,
  getGanttRows,
  getGanttFilteredRows,
  getGanttDisplayColumn,
  getTableWidget: () => widget,
  getDisplayColumns: () => displayColumns.value,
  getDisplaySettings,
  getFullRow: (uuid: string, fieldUID?: FieldUID) => widget.getFullRow(uuid, fieldUID, false),
  getRowKey: () => widget.rowKey,
  getScroller: () => virtualTableRef.value?.getScroller?.() || null,
  getVirtualState: () => virtualTableRef.value ? {
    getRowOffset: (index: number) => virtualTableRef.value?.getRowOffset?.(index) || 0,
    getRowHeight: (index: number) => virtualTableRef.value?.getRowHeight?.(index) || 0,
    getTotalRowHeight: () => virtualTableRef.value?.getTotalRowHeight?.() || 0,
  } : null,
  getHeaderHeight: () => virtualTableRef.value?.getHeaderHeight?.() || 40,
  updateRows: (nextRows: Row[]) => widget.updateRows(nextRows),
  canUpdate,
  canEditGanttFields,
  updateGanttFields,
  showFormRowDialog,
  refreshData,
});
</script>

<style scoped lang="scss">
.gantt-virtual-table {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  gap: 8px;
}

.gantt-table-content {
  display: flex;
  flex: 1;
  min-height: 0;
}

.gantt-table-main {
  display: flex;
  flex: 0 0 30%;
  width: 30%;
  min-width: 0;
  min-height: 0;
}

.gantt-timeline-column {
  flex: 1 1 0;
  width: 0;
}

.gantt-table-main > .virtual-table {
  flex: 1;
}

.gantt-pagination {
  display: flex;
  justify-content: flex-end;
  padding-top: 8px;
}

.gantt-group-toggle,
.gantt-group-row {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.gantt-group-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
}

.gantt-group-row__arrow {
  transition: transform 0.15s ease;

  &.is-expanded {
    transform: rotate(90deg);
  }
}

.gantt-group-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
}

.gantt-group-row__label {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gantt-group-row__count {
  flex: none;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

:deep(.is-gantt-group-row .virtual-table__cell) {
  background: var(--el-fill-color-lighter);
}

.nocode-virtual-table {
  --nocode-table-cell-font-size: 13px;

  :deep(.virtual-table__row:hover .virtual-table__cell),
  :deep(.virtual-table__row.is-row-hovered .virtual-table__cell) {
    --virtual-table-row-background: var(--vxe-table-row-hover-background-color, #f5f7fa);
    background: var(--vxe-table-row-hover-background-color, #f5f7fa);
  }

  :deep(.virtual-table__cell:hover .edit-button) {
    display: flex;
  }

  :deep(.virtual-table__row:hover .selection-button__sequence-toggle .selection-button__box--hover),
  :deep(.virtual-table__row.is-row-hovered .selection-button__sequence-toggle .selection-button__box--hover) {
    opacity: 1;
  }

  :deep(.virtual-table__row:hover .selection-button__sequence-toggle .selection-button__box--sequence),
  :deep(.virtual-table__row.is-row-hovered .selection-button__sequence-toggle .selection-button__box--sequence) {
    opacity: 0;
  }

  :deep(.virtual-table__footer-cell) {
    padding: 0;
  }

  :deep(.is-row-checked .virtual-table__cell),
  :deep(.is-row-selected .virtual-table__cell) {
    --virtual-table-row-background: #f5f9ff;
    background: #f5f9ff;
  }

  :deep(.is-row-checked:hover .virtual-table__cell),
  :deep(.is-row-selected:hover .virtual-table__cell),
  :deep(.is-row-checked.is-row-hovered .virtual-table__cell),
  :deep(.is-row-selected.is-row-hovered .virtual-table__cell) {
    --virtual-table-row-background: #f5f9ff;
    background: #f5f9ff;
  }

  :deep(.is-row-opened .virtual-table__cell) {
    --virtual-table-row-background: var(--vxe-table-row-current-background-color, #eef5ff);
    background: var(--vxe-table-row-current-background-color, #eef5ff);
  }

  :deep(.is-row-opened:hover .virtual-table__cell),
  :deep(.is-row-opened.is-row-hovered .virtual-table__cell) {
    --virtual-table-row-background: var(--vxe-table-row-hover-current-background-color, #e8f1ff);
    background: var(--vxe-table-row-hover-current-background-color, #e8f1ff);
  }
}

.selection-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.selection-button--header {
  width: 100%;
  height: 100%;
}

.selection-button--body {
  align-items: var(--virtual-table-cell-align-items, center);
  box-sizing: border-box;
}

.selection-button--body:not(.selection-button--indexed) {
  padding: 4px 0;
}

.selection-button--indexed {
  padding: 0;
}

.selection-button__content {
  display: inline-flex;
  align-items: var(--virtual-table-cell-align-items, center);
  justify-content: center;
  width: 100%;
  min-width: 0;
}

.selection-button__content--indexed {
  height: var(--nocode-selection-sequence-line-height, 32px);
  min-height: var(--nocode-selection-sequence-line-height, 32px);
  align-items: center;
}

.selection-button__sequence-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: var(--nocode-selection-sequence-line-height, 32px);
  min-height: var(--nocode-selection-sequence-line-height, 32px);
}

.row-order-index-wrap,
.row-action-wrap {
  display: flex;
  align-items: var(--virtual-table-cell-align-items, center);
  width: 100%;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
}

.row-action-wrap {
  padding: 4px 0;
}

.share-link-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  color: #7a8599;
}

:global(.share-link-menu-popper.el-popper) {
  padding: 4px;
  background-color: #fff !important;
  border: 1px solid #e6eaf2;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}

.share-link-menu {
  padding: 0;
  background-color: #fff;
}

:deep(.share-link-menu__item-wrap) {
  border-radius: 4px;
}

.selection-button__box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 1px solid #c0c4cc;
  border-radius: 4px;
  color: transparent;
  font-size: 12px;
  line-height: 1;

  &.is-sequence {
    width: auto;
    min-width: 16px;
    height: var(--nocode-selection-sequence-line-height, 32px);
    min-height: var(--nocode-selection-sequence-line-height, 32px);
    line-height: var(--nocode-selection-sequence-line-height, 32px);
    align-items: flex-start;
    border: none;
    background: transparent;
    color: #909399;
    font-size: 12px;
    font-weight: 500;
  }

  &.is-radio {
    border-radius: 999px;
  }

  &.checked {
    border-color: #409eff;
    background: #409eff;
    color: #fff;
  }

  &.indeterminate {
    border-color: #409eff;
    background: #409eff;
    color: #fff;
  }
}

.selection-button__box--sequence,
.selection-button__box--hover {
  transition: opacity 0.12s ease;
}

.selection-button__box--hover {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  opacity: 0;
  pointer-events: none;
}

.selection-button__radio-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
}

.selection-button__indeterminate {
  width: 8px;
  height: 2px;
  border-radius: 999px;
  background: currentColor;
}

.row-order-index {
  color: #909399;
  font-size: 12px;
  line-height: 1;
}
</style>

<style lang="scss">
.widget-table-menu-popper {
  .el-menu {
    .filter-content {
      display: flex;
      align-items: center;
      justify-content: space-between;
      column-gap: 8px;
      padding: 8px 10px;

      .filter-left {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 14px;
        column-gap: 5px;
        color: #111;
      }

      .el-dropdown-link {
        display: flex;
        align-items: center;
        justify-content: space-between;
        color: var(--el-menu-hover-text-color);
        cursor: pointer;

        &:focus-visible {
          outline: unset;
        }
      }

      .table-filter-dropdown-popper {
        width: 200px;
        max-height: 220px;
        border-radius: 4px;
        padding: 2px;

        .el-scrollbar,
        .el-scrollbar__wrap {
          max-height: 220px;

          .el-scrollbar__view {
            width: 100%;
            height: 100%;
          }
        }

        .el-dropdown-menu {
          width: 100%;
          height: 100%;
          background-color: var(--bg-color-page);
          padding: 0;

          .el-dropdown-menu__item {
            height: 36px;
          }
        }

        .el-popper__arrow {
          display: none;
        }
      }

      .filter-func {
        display: flex;
        align-items: center;

        .filter-left {
          margin-right: 15px;
        }
      }
    }

    .filter-wrap {
      padding: 8px 10px;

      .el-input {
        .el-input__wrapper {
          padding: 8px;
          border-radius: 4px;
          height: 32px;
        }
      }
    }
  }
}
</style>
