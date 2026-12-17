<template>
  <div v-loading="filteredRowsLoading" class="gantt-view">
    <el-empty v-if="!isConfigured" :description="$t('GanttView.configureHint')" />
    <template v-else>
      <gantt-virtual-table
        v-if="dataManagementBinding"
        ref="nocodeTableRef"
        class="gantt-data-management-table"
        layout="gantt"
        :key="dataManagementTableKey"
        :nocodeId="dataManagementBinding.nocodeId"
        :tableUID="dataManagementBinding.tableUID"
        :viewId="currentTOC?.uid"
        :actions="currentTOC?.actions || []"
        :tableViewMeta="ganttTableViewMeta"
        externalTableViewMeta
        :onExternalTableViewMetaChange="handleGanttTableViewMetaChange"
        :isChangeFilterDisplayMode="false"
        :isAddDataAble="getAddPermission"
        :isImportDataAble="getAddPermission"
        :isEditDataAble="getOtherPermission.update"
        :isDeleteDataAble="getOtherPermission.delete"
        :isShowMoreMenu="true"
         :isTableCellEditable="nocode?.body?.isEditTableCell ?? true"
         :topLimit="ganttTableViewMeta.topLimit"
         :isMultiple="true"
        :isShowPagination="!hasRuntimeGroups || !allFilteredRowsReady"
        :paginationTotalOnly="hasRuntimeGroups && allFilteredRowsReady"
        :paginationTotal="hasRuntimeGroups && allFilteredRowsReady ? allSourceRows.length : undefined"
        :showSelectionSequence="false"
        :clickRowChecked="true"
        rowDetailTrigger="dblclick"
        :uid="uid"
        :preHiddenColumns="viewerPreHiddenColumns"
        :requiredSubTableFieldUIDs="requiredSubTableFieldUIDs"
        :preViewFilterRules="viewerPreViewFilterRules"
        :enableShareLinkColumn="true"
        :externalRows="externalDisplayRows"
        :externalSelectionRows="externalSelectionRows"
        :externalHoveredRowIndex="hoveredRowIndex"
        :ganttGroupableFieldUIDs="groupableFieldUIDs"
        :ganttGroupedFieldUIDs="runtimeGroupFieldUIDsModel"
        @changeShowRows="syncRows"
        @toggleGanttGroup="toggleGanttGroup"
        @groupGanttColumn="groupByHeaderField"
        @rowHoverChange="hoveredRowIndex = $event"
        @selectionChange="syncSelectedRowKeys"
        @ganttDataChange="handleGanttDataChange"
        @submitted="handleSubmitted"
      >
        <template #header-actions>
          <el-popover placement="bottom-end" trigger="click" :width="320">
            <template #reference>
              <div
                class="gantt-header-action"
                :class="{ 'is-active': runtimeGroupFieldUIDsModel.length > 0 }"
              >
                <el-tooltip :content="$t('GanttView.groupSetting')" placement="bottom">
                  <el-icon><CollectionTag /></el-icon>
                </el-tooltip>
              </div>
            </template>
            <div class="runtime-group-setting">
              <VueDraggable v-model="runtimeGroupFieldUIDsModel" :item-key="getGroupFieldItemKey" handle=".runtime-group-drag">
                <template #item="{ element, index }">
                  <div class="runtime-group-row">
                    <el-icon class="runtime-group-drag"><i-icon-park-outline-drag /></el-icon>
                    <el-select :model-value="element" @update:model-value="updateRuntimeGroupField(index, $event)">
                      <el-option
                        v-for="field in getAvailableRuntimeGroupOptions(element)"
                        :key="field.uid"
                        :label="field.label"
                        :value="field.uid"
                      />
                    </el-select>
                    <el-button link :title="$t('GanttView.removeGroupField')" @click="removeRuntimeGroupField(index)">
                      <el-icon><Delete /></el-icon>
                    </el-button>
                  </div>
                </template>
              </VueDraggable>
              <div @click.capture="handleRuntimeGroupFieldSelectorClick">
                <field-selector
                  class="runtime-group-field-selector"
                  :options="availableRuntimeGroupFieldSelectorOptions"
                  :teleported="false"
                  @select="addRuntimeGroupField($event.value)"
                >
                  {{ $t('GanttView.addGroupField') }}
                </field-selector>
              </div>
            </div>
          </el-popover>
          <el-tooltip :content="$t('GanttView.expandAll')" placement="bottom">
            <div
              class="gantt-header-action"
              :class="{ 'is-disabled': !runtimeGroupFieldUIDsModel.length || !canExpandAllGroups }"
              @click="runtimeGroupFieldUIDsModel.length && canExpandAllGroups && expandAllGroups()"
            >
              <el-icon><Expand /></el-icon>
            </div>
          </el-tooltip>
          <el-tooltip :content="$t('GanttView.collapseAll')" placement="bottom">
            <div
              class="gantt-header-action"
              :class="{ 'is-disabled': !runtimeGroupFieldUIDsModel.length }"
              @click="runtimeGroupFieldUIDsModel.length && collapseAllGroups()"
            >
              <el-icon><Fold /></el-icon>
            </div>
          </el-tooltip>
        </template>
        <template #gantt-timeline>
          <div class="gantt-timeline-column">
            <div class="gantt-time-scale-action">
              <el-dropdown trigger="click" placement="bottom-end" @command="handleZoomLevelChange">
                <div class="gantt-header-action">
                  <el-tooltip :content="$t('GanttView.timeScale')" placement="bottom">
                    <el-icon><Calendar /></el-icon>
                  </el-tooltip>
                </div>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item
                      v-for="level in ganttZoomLevels"
                      :key="level"
                      :command="level"
                      :class="{ 'is-active': zoomLevel === level }"
                    >
                      <span>{{ $t(`GanttView.${level}`) }}</span>
                      <el-icon v-if="zoomLevel === level"><Check /></el-icon>
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
            <div class="gantt-timeline-pane" ref="timelinePaneRef" @scroll="handleTimelineScroll" @wheel="handleTimelineWheel">
              <div
                v-if="stickyMonthLabel"
                class="gantt-sticky-month-label"
                :style="{ width: `${timelineViewportWidth}px` }"
                aria-hidden="true"
              >
                <span
                  class="gantt-month-label gantt-sticky-month-label__item"
                  :style="{ width: `${stickyMonthLabel.width}px`, height: `${monthAxisHeight}px` }"
                >{{ stickyMonthLabel.value }}</span>
              </div>
              <div v-if="zoomLevel !== 'year'" class="gantt-axis gantt-axis--month" :style="monthAxisStyle">
                <span v-for="label in monthLabels" :key="label.key" class="gantt-month-label" :style="{ width: `${label.days * dayWidth}px` }">{{ label.value }}</span>
              </div>
              <div class="gantt-axis" :class="{ 'gantt-axis--year': zoomLevel === 'year' }" :style="axisStyle">
                <span
                  v-for="unit in axisUnits"
                  :key="unit.start"
                  class="gantt-axis-label"
                  :class="{ 'is-today': isTodayAxisUnit(unit) }"
                  :style="{ width: `${getAxisUnitWidth(unit)}px` }"
                >{{ unit.label }}</span>
              </div>
              <div v-if="todayMarkerStyle" class="gantt-today-marker" :style="todayMarkerStyle">
                <span class="gantt-today-marker__dot"></span>
              </div>
              <div class="gantt-timeline-body" :style="timelineBodyStyle">
                <div class="gantt-timeline-grid-lines" aria-hidden="true">
                  <span
                    v-for="position in timelineGridLinePositions"
                    :key="position"
                    class="gantt-timeline-grid-line"
                    :style="{ left: `${position}px` }"
                  ></span>
                </div>
                <div
                  v-for="track in tracks"
                  :key="track.renderKey"
                  class="gantt-row"
                  :class="{
                    'is-group': track.group,
                    'is-row-hovered': isGanttRowHovered(track.tableRowIndex),
                    'is-row-selected': isGanttRowSelected(track),
                  }"
                  :style="getTrackStyle(track.tableRowIndex)"
                  @mouseenter="hoveredRowIndex = track.tableRowIndex"
                  @mouseleave="clearHoveredRow(track.tableRowIndex)"
                >
                  <div
                    v-if="track.group"
                    class="gantt-group-summary"
                    :class="{ 'is-label-only': !track.groupSummary }"
                    :style="track.groupSummary ? getTaskStyle(track.groupSummary) : undefined"
                  >
                    <span class="gantt-group-summary__label">
                      <span v-if="track.groupEmpty">{{ track.groupSummary?.title || $t('GanttView.emptyGroup') }}</span>
                      <table-cell-format
                        v-else-if="getGanttDisplayColumn(track.groupFieldUID) && ganttTableWidget"
                        :value="track.groupValue"
                        :params="getGanttDisplayColumn(track.groupFieldUID)?.params"
                        :widget="ganttTableWidget"
                        :row="track.groupRow || {}"
                        :rowHeightLevel="FormTableRowHeight.SMALL"
                        :isEditAble="false"
                        :isPreparingEdit="false"
                        :isTableCellEditable="false"
                      />
                      <span v-else>{{ track.groupSummary?.title || track.groupValue }}</span>
                    </span>
                  </div>
                  <div
                    v-else-if="track.task"
                    class="gantt-bar"
                    role="button"
                    tabindex="0"
                    :class="{
                      'is-dragging': dragPreview?.key === track.task.renderKey,
                      'is-editable': canEditGanttTask(track.task),
                      'has-progress': track.task.progress !== undefined,
                    }"
                    :style="getTaskStyle(previewTask(track.task))"
                    @pointerdown.prevent="startDrag($event, track.task)"
                    @pointerenter="showTaskTooltip($event, track.task)"
                    @pointermove="showTaskTooltip($event, track.task)"
                    @pointerleave="hideTaskTooltip"
                    @click="openTask(track.task.parentIndex)"
                    @keydown.enter="openTask(track.task.parentIndex)"
                  >
                    <span v-if="track.task.progress !== undefined" class="gantt-bar-progress" :style="{ width: `${track.task.progress * 100}%` }"></span>
                    <span class="gantt-bar-label">
                      <table-cell-format
                        v-if="getGanttDisplayColumn(track.task.labelFieldUID) && ganttTableWidget"
                        :value="track.task.labelValue"
                        :params="getGanttDisplayColumn(track.task.labelFieldUID)?.params"
                        :widget="ganttTableWidget"
                        :row="displayedSourceRows[track.task.parentIndex] || {}"
                        :rowHeightLevel="FormTableRowHeight.SMALL"
                        :isEditAble="false"
                        :isPreparingEdit="false"
                        :isTableCellEditable="false"
                      />
                      <span v-else>{{ track.task.title }}</span>
                    </span>
                  </div>
                </div>
                <el-empty v-if="!tracks.length" class="gantt-empty" :description="$t('GanttView.noTasks')" />
              </div>
            </div>
            <div
              v-if="hasHorizontalTimelineScrollbar"
              ref="timelineOverlayScrollbarRef"
              class="gantt-timeline-overlay-scrollbar gantt-timeline-overlay-scrollbar--horizontal"
              :class="{ 'has-vertical-peer': hasVerticalTimelineScrollbar }"
              @mousedown="handleTimelineScrollbarTrackMouseDown"
            >
              <div
                class="gantt-timeline-overlay-scrollbar__thumb"
                :style="horizontalTimelineScrollbarThumbStyle"
                @mousedown.stop.prevent="startTimelineScrollbarDrag"
              ></div>
            </div>
            <div
              v-if="hasVerticalTimelineScrollbar"
              ref="timelineVerticalOverlayScrollbarRef"
              class="gantt-timeline-overlay-scrollbar gantt-timeline-overlay-scrollbar--vertical"
              :class="{ 'has-horizontal-peer': hasHorizontalTimelineScrollbar }"
              :style="{ top: `${timelineHeaderHeight + 2}px` }"
              @mousedown="handleTimelineVerticalScrollbarTrackMouseDown"
            >
              <div
                class="gantt-timeline-overlay-scrollbar__thumb"
                :style="verticalTimelineScrollbarThumbStyle"
                @mousedown.stop.prevent="startTimelineVerticalScrollbarDrag"
              ></div>
            </div>
            <el-tooltip
              ref="taskTooltipRef"
              :visible="taskTooltipVisible"
              virtual-triggering
              :virtual-ref="taskTooltipVirtualRef"
              placement="top"
              :offset="10"
              :show-arrow="false"
              :enterable="false"
              popper-class="gantt-task-tooltip"
            >
              <template #content>
                <div>{{ $t('GanttView.startTime') }}: {{ taskTooltipPreview?.start }}</div>
                <div>{{ $t('GanttView.endTime') }}: {{ taskTooltipPreview?.end }}</div>
                <div>{{ $t('GanttView.progress') }}: {{ taskTooltipTask?.progressText || '--' }}</div>
              </template>
            </el-tooltip>
          </div>
        </template>
      </gantt-virtual-table>
    </template>
    <teleport :to="viewSettingDrawerSlotRef" :disabled="!viewSettingDrawerSlotRef">
      <gantt-setting-panel
        v-if="isGanttSettingVisible"
        :table="table"
        :currentView="currentTOC"
        :editorHiddenColumns="editorTableMeta.hiddenColumns || []"
      />
    </teleport>
  </div>
</template>

<script lang="ts" setup>
import { type FieldUID } from '@common/types/project';
import { FilterRule, FormTableRowHeight, FormTableRuntime, FormTableViewMeta, GanttZoomLevel, type Nocode, type ViewSetting } from '@common/types/nocode';
import { NOCODE, ORGANIZE_UTIL, VIEW_SETTING_DRAWER_SLOT } from '@renderer/types';
import { isMobile, storeFactory, useRuntime } from '@renderer/utils';
import { FormMode } from '../../../../components/global/table/types';
import type { Table } from '../../../../components/global/table/table';
import type { NocodeTableColumnLike } from '../../../../components/global/table/nocode-editing/types';
import GanttVirtualTable from './GanttVirtualTable.vue';
import TableCellFormat from '../../../../components/global/table/components/cell/TableCellFormat.vue';
import { useFormTable } from '../hooks';
import GanttSettingPanel from '../../../viewer/dialog/components/GanttSettingPanel.vue';
import { buildGanttAxisUnits, buildGanttDateUpdate, buildGanttDragPreview, buildGanttGroupedRows, buildGanttGroupSummary, buildGanttTracks, buildGanttTasks, flattenGanttSourceRows, GANTT_EXPAND_ALL_LIMIT, GANTT_PARENT_RECORD_ID_KEY, getGanttDayWidth, getGanttFlattenedRowIndexes, getGanttGroupFieldUIDs, getGanttHeaderHiddenFieldUIDs, getGanttHiddenFieldUIDs, getGanttHorizontalScrollbarThumbSize, getGanttInitialScrollLeft, getGanttTaskPixels, getGanttTimelineCanvasWidth, getGanttTimelineCenterDate, getGanttTimelineWindowDays, GanttField, GanttGroupedRow, type GanttGroupRow, GanttTask, GanttTrack, isGanttGroupField, normalizeGanttFields, resolveGanttConfigFieldSource, resolveGanttFieldsWithSubTables, resolveGanttInitialTimelineWindow, resolveGanttTableViewMeta, shiftGanttTimelineWindow, shouldExtendGanttTimeline, validateGanttConfig } from './ganttView';
import dayjs from 'dayjs';
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch, type PropType, type Ref } from 'vue';
import { ElMessage, type TooltipInstance } from 'element-plus';
import i18next from 'i18next';
import { useResizeObserver } from '@vueuse/core';
import { isEmpty } from '@common/utils/object';
import { Calendar, Check, CollectionTag, Delete, Expand, Fold } from '@element-plus/icons-vue';
import { buildNocodeRowSpanBoundaries } from '@renderer/components/virtual-table/nocode-virtual-utils';
import VueDraggable from 'vuedraggable';
import { getAllRelatedDepartments } from '@common/utils';
import { usePassportStore } from '@renderer/stores';
import type { OrganizeUtil } from '@renderer/views/nocode/utils';

const props = defineProps({
  active: { type: Boolean, required: true },
  uid: { type: String, required: true },
  currentTOC: { type: Object as PropType<ViewSetting>, default: undefined },
});
const table = useFormTable();
const runtime = useRuntime();
const nocode = inject<Ref<Nocode | undefined>>(NOCODE, ref<Nocode>());
const organizeUtil = inject<OrganizeUtil | null>(ORGANIZE_UTIL, null);
const passportState = usePassportStore();
const viewSettingDrawerSlotRef = inject<Ref<HTMLElement | null>>(VIEW_SETTING_DRAWER_SLOT, ref(null));
const nocodeTableRef = ref<{
  getShowRows: () => Record<string, unknown>[];
  getGanttRows: () => Array<{ row: Record<string, unknown>; subformRowIndex: number; subformRowId?: string }>;
  getGanttFilteredRows: (requiredSubTableFieldUIDs?: FieldUID[]) => Promise<Record<string, unknown>[]>;
  getGanttDisplayColumn: (fieldUID?: FieldUID) => NocodeTableColumnLike | undefined;
  getTableWidget: () => Table | undefined;
  getDisplayColumns: () => { uid: string; name?: string; alias?: string }[];
  getDisplaySettings: () => { hiddenColumns: string[]; columnOrders: Record<string, unknown> };
  getFullRow: (uuid: string, fieldUID?: string) => Promise<Record<string, unknown>>;
  getRowKey: () => string;
  getScroller: () => HTMLElement | null;
  getVirtualState: () => { getRowOffset: (index: number) => number; getRowHeight: (index: number) => number; getTotalRowHeight: () => number } | null;
  getHeaderHeight: () => number;
  updateRows: (rows: Record<string, unknown>[]) => Promise<void>;
  canUpdate: () => boolean;
  canEditGanttFields: (row: Record<string, unknown>, fieldUIDs: FieldUID[]) => boolean;
  updateGanttFields: (row: Record<string, unknown>, updates: Array<{ fieldUID: FieldUID; nextValue: unknown }>) => Promise<boolean>;
  showFormRowDialog: (mode: FormMode, uuid?: string) => void;
  refreshData: () => Promise<void> | void;
}>();
const sourceRows = ref<Record<string, unknown>[]>([]);
const flattenedRowIndexes = ref<number[]>([]);
const tasks = ref<GanttTask[]>([]);
const baseTracks = ref<GanttTrack[]>([]);
const allSourceRows = ref<Record<string, unknown>[]>([]);
const allFlattenedRowIndexes = ref<number[]>([]);
const allTasks = ref<GanttTask[]>([]);
const allBaseTracks = ref<GanttTrack[]>([]);
type GanttRuntimeViewMeta = FormTableViewMeta & {
  ganttGroupFieldUIDs?: FieldUID[];
};
const runtimeViewMetaStorage = storeFactory<GanttRuntimeViewMeta>(`TABLE_VIEW_META_V2_${props.uid}`);
const runtimeViewMeta = ref<GanttRuntimeViewMeta>(runtimeViewMetaStorage.get() || {});
const runtimeGroupFieldUIDs = ref<FieldUID[]>([]);
const ganttTableWidget = computed(() => nocodeTableRef.value?.getTableWidget?.());
const getGanttDisplayColumn = (fieldUID?: FieldUID) => fieldUID
  ? nocodeTableRef.value?.getGanttDisplayColumn?.(fieldUID)
  : undefined;
const collapsedGroupKeys = ref<Set<string> | undefined>();
const timelinePaneRef = ref<HTMLElement>();
const timelineOverlayScrollbarRef = ref<HTMLElement>();
const timelineVerticalOverlayScrollbarRef = ref<HTMLElement>();
const timelineScrollbarState = ref({ clientWidth: 0, scrollWidth: 0, scrollLeft: 0 });
const timelineVerticalScrollbarState = ref({ clientHeight: 0, scrollHeight: 0, scrollTop: 0 });
const zoomLevel = ref<GanttZoomLevel>('week');
const ganttZoomLevels: GanttZoomLevel[] = ['day', 'week', 'month', 'quarter', 'year'];
const dayWidth = computed(() => getGanttDayWidth(zoomLevel.value));
const timelineWindow = ref({ start: dayjs().subtract(90, 'day').format('YYYY-MM-DD'), end: dayjs().add(90, 'day').format('YYYY-MM-DD') });
const timelineViewportWidth = ref(0);
const timelineHeaderHeight = ref(68);
const tableScrollTop = ref(0);
const hoveredRowIndex = ref<number | null>(null);
const selectedRowKeys = ref<Set<string>>(new Set());
const taskTooltipRef = ref<TooltipInstance>();
const taskTooltipTask = ref<GanttTask>();
const taskTooltipVisible = ref(false);
const taskTooltipPoint = { x: 0, y: 0 };
const taskTooltipVirtualRef = {
  getBoundingClientRect: () => new DOMRect(taskTooltipPoint.x, taskTooltipPoint.y),
};
const dragPreview = ref<{
  key: string;
  task: GanttTask;
  resizeEnd: boolean;
  resizeStart: boolean;
  startX: number;
  startScrollLeft: number;
  timelineStart: string;
  width: number;
  offsetDays: number;
  start: string;
  end: string;
}>();
let didDrag = false;
let dragPointerX: number | null = null;
let dragAutoScrollFrame: number | null = null;
let dragTimelineExtendedEdge: 'left' | 'right' | null = null;
let dragTimelineReanchoring = false;
let tableScroller: HTMLElement | null = null;
let timelineInitialized = false;
let timelineInitialScrollApplied = false;
let ganttTableReady = false;
let pendingTimelineScrollDate: string | undefined;
let stopTimelineScrollbarDrag: (() => void) | null = null;
let stopTimelineVerticalScrollbarDrag: (() => void) | null = null;
let timelineScrollRequestId = 0;
let filteredRowsRequestId = 0;
let filteredRowsLoadingRequestId = 0;
const allFilteredRowsReady = ref(false);
const filteredRowsLoading = ref(false);
let filteredRowsReloadPending = false;

const isConfigured = computed(() => {
  const config = props.currentTOC?.ganttConfig;
  return !!config && validateGanttConfig(runtimeGanttFields.value, config).valid;
});
const isGanttSettingVisible = computed(() => !isMobile() && props.active && !!table.value && !!viewSettingDrawerSlotRef.value);
const editorTableMeta = computed(() => nocode.value?.body?.formData?.metas?.[table.value?.uid] || {});
const configuredDisplayFieldUIDs = computed(() => props.currentTOC?.ganttConfig?.displayFieldUIDs || []);
const getAddPermission = computed(() => {
  const currentTableUID = table.value?.uid;
  const account = passportState.account;
  if (!currentTableUID || !account) return false;
  const addPermission = nocode.value?.body?.permissions?.data?.[currentTableUID]?.add;
  if (!addPermission || account.isAdmin) return true;
  if (addPermission.rangeType !== 'custom') return true;
  const departments = getAllRelatedDepartments(organizeUtil?.departments || [], account.departments || []);
  return addPermission.range.users.includes(account.id)
    || addPermission.range.roles.some(role => account.roles?.includes(role))
    || addPermission.range.departments.some(dep => departments.includes(dep));
});
const getOtherPermission = computed(() => {
  const currentTableUID = table.value?.uid;
  const account = passportState.account;
  if (!currentTableUID || !account) return { delete: false, update: false };
  if (account.isAdmin) return { delete: true, update: true };
  const permissions = nocode.value?.body?.permissions?.data?.[currentTableUID]?.other || [];
  if (isEmpty(permissions)) return { delete: true, update: true };
  const departments = getAllRelatedDepartments(organizeUtil?.departments || [], account.departments || []);
  const result = { delete: false, update: false };
  for (const permission of permissions) {
    const matchesMember = permission.memberRange?.rangeType === 'all'
      || permission.memberRange?.range?.users?.includes(account.id)
      || permission.memberRange?.range?.roles?.some(role => account.roles?.includes(role))
      || permission.memberRange?.range?.departments?.some(dep => departments.includes(dep));
    if (!matchesMember) continue;
    result.delete ||= Boolean(permission.handleRange?.delete);
    result.update ||= Boolean(permission.handleRange?.update);
    if (result.delete && result.update) break;
  }
  return result;
});
const viewerPreHiddenColumns = computed(() => Array.from(new Set([
  ...(editorTableMeta.value.hiddenColumns || []),
  ...getGanttHiddenFieldUIDs(ganttFields.value, configuredDisplayFieldUIDs.value),
])));
const ganttTableViewMeta = computed<FormTableViewMeta>(() => {
  const editorMeta = editorTableMeta.value as FormTableViewMeta;
  const sharedMeta = resolveGanttTableViewMeta(props.currentTOC);
  const cachedMeta = runtimeViewMeta.value;
  const columnOrders = Object.keys({
    ...(editorMeta.columnOrders || {}),
    ...(sharedMeta.columnOrders || {}),
    ...(cachedMeta.columnOrders || {}),
  }).reduce<FormTableViewMeta['columnOrders']>((result, fieldUID) => {
    result[fieldUID] = {
      ...(editorMeta.columnOrders?.[fieldUID] || {}),
      ...(sharedMeta.columnOrders?.[fieldUID] || {}),
      ...(cachedMeta.columnOrders?.[fieldUID] || {}),
    };
    return result;
  }, {});
  return {
    ...editorMeta,
    ...sharedMeta,
    ...cachedMeta,
    filterDisplayMode: 'popover',
    hiddenColumns: getGanttHeaderHiddenFieldUIDs(
      ganttFields.value,
      configuredDisplayFieldUIDs.value,
      Array.from(new Set([
        ...(sharedMeta.hiddenColumns || []),
        ...(cachedMeta.hiddenColumns || []),
      ])),
    ),
    columnOrders,
  };
});
const viewerPreViewFilterRules = computed<FilterRule[] | undefined>(() => {
  if (runtime === FormTableRuntime.FORM_EDITOR) return undefined;
  const rules: FilterRule[] = [];
  if (editorTableMeta.value.filterRules?.conditions?.length) rules.push(editorTableMeta.value.filterRules);
  const viewFilterRules = props.currentTOC?.viewFilterRules;
  if (viewFilterRules?.conditions?.length) rules.push(viewFilterRules);
  return rules.length ? rules : undefined;
});
const ganttSourceTables = computed(() => [
  ...(nocode.value?.body.formData?.tables || []),
  ...(nocode.value?.body.otherDataSources || []).flatMap(source => source.tables || []),
]);
const ganttFields = computed<GanttField[]>(() => normalizeGanttFields(resolveGanttFieldsWithSubTables(
  table.value?.fields || [],
  ganttSourceTables.value,
)));
const runtimeGanttFields = computed<GanttField[]>(() => {
  const hidden = new Set(editorTableMeta.value.hiddenColumns || []);
  return ganttFields.value.flatMap((field) => {
    if (hidden.has(field.uid as FieldUID)) return [];
    if (!field.subTableFields) return [field];
    return [{
      ...field,
      subTableFields: field.subTableFields.filter(subField => !hidden.has(subField.uid as FieldUID)),
    }];
  });
});
const groupableFieldOptions = computed(() => {
  return runtimeGanttFields.value
    .filter(field => !field.subTableFields)
    .filter(field => isGanttGroupField(field))
    .map(field => ({ uid: field.uid as FieldUID, label: field.label || field.uid }));
});
const groupableFieldUIDs = computed(() => groupableFieldOptions.value.map(field => field.uid));
const runtimeGroupFieldUIDsModel = computed<FieldUID[]>({
  get: () => runtimeGroupFieldUIDs.value,
  set: (value) => {
    const nextGroupFieldUIDs = Array.from(new Set(value)).slice(0, 3);
    runtimeGroupFieldUIDs.value = nextGroupFieldUIDs;
    runtimeViewMeta.value = {
      ...runtimeViewMeta.value,
      ganttGroupFieldUIDs: nextGroupFieldUIDs,
    };
    runtimeViewMetaStorage.set(runtimeViewMeta.value);
    collapsedGroupKeys.value = undefined;
    allFilteredRowsReady.value = false;
    if (ganttTableReady) void syncAllFilteredRows();
  },
});
const effectiveGanttConfig = computed(() => ({
  ...(props.currentTOC?.ganttConfig || { displayFieldUIDs: [] }),
  groupFieldUIDs: runtimeGroupFieldUIDs.value,
}));
const hasRuntimeGroups = computed(() => runtimeGroupFieldUIDs.value.length > 0);
const displayedSourceRows = computed(() => (
  hasRuntimeGroups.value && allFilteredRowsReady.value
    ? allSourceRows.value
    : sourceRows.value
));
const displayedBaseTracks = computed(() => (
  hasRuntimeGroups.value && allFilteredRowsReady.value
    ? allBaseTracks.value
    : baseTracks.value
));
const allGroupedRows = computed<GanttGroupedRow[]>(() => buildGanttGroupedRows(
  allSourceRows.value,
  effectiveGanttConfig.value,
  runtimeGanttFields.value,
  new Set(),
  allSourceRows.value.length,
));
const allGroupRowMap = computed(() => new Map(
  allGroupedRows.value
    .filter((item): item is GanttGroupRow => item.kind === 'group')
    .map(item => [item.key, item]),
));
const groupedRows = computed<GanttGroupedRow[]>(() => buildGanttGroupedRows(
  displayedSourceRows.value,
  effectiveGanttConfig.value,
  runtimeGanttFields.value,
  collapsedGroupKeys.value,
  hasRuntimeGroups.value && allFilteredRowsReady.value
    ? displayedSourceRows.value.length
    : allSourceRows.value.length,
).map((item) => {
  if (item.kind !== 'group') return item;
  const allGroup = allGroupRowMap.value.get(item.key);
  return allGroup
    ? { ...item, sourceIndexes: allGroup.sourceIndexes, count: allGroup.count }
    : item;
}));
const externalDisplayRows = computed<Record<string, unknown>[]>(() => groupedRows.value.map((item) => (
  item.kind === 'data'
    ? item.row
    : {
      __ganttGroup: {
        key: item.key,
        fieldUID: item.fieldUID,
        value: item.value,
        empty: item.empty,
        label: item.label,
        depth: item.depth,
        count: item.count,
        expanded: item.expanded,
      },
    }
)));
const externalSelectionRows = computed<Record<string, unknown>[] | null>(() => (
  hasRuntimeGroups.value && !allFilteredRowsReady.value
    ? null
    : displayedSourceRows.value
));
const ganttRowSpanBoundaries = computed(() => buildNocodeRowSpanBoundaries(
  externalDisplayRows.value as Array<Record<string, unknown> & { _merge?: boolean; _mergeRow?: number }>,
));
const isGanttRowHovered = (rowIndex: number) => {
  if (hoveredRowIndex.value === null) return false;
  const boundary = ganttRowSpanBoundaries.value.get(hoveredRowIndex.value);
  return boundary
    ? rowIndex >= boundary.start && rowIndex <= boundary.end
    : rowIndex === hoveredRowIndex.value;
};
const syncSelectedRowKeys = (rowKeys: string[] = []) => {
  selectedRowKeys.value = new Set(rowKeys);
};
const isGanttRowSelected = (track: GanttTrack) => (
  !track.group && !!track.recordId && selectedRowKeys.value.has(track.recordId)
);
const tracks = computed<GanttTrack[]>(() => groupedRows.value.map((item, tableRowIndex) => {
  if (item.kind === 'group') {
    const summaryGroup = allGroupRowMap.value.get(item.key) || item;
    return {
      renderKey: item.renderKey,
      tableRowIndex,
      recordId: '',
      group: true,
      groupSummary: buildGanttGroupSummary(summaryGroup, allBaseTracks.value),
      groupFieldUID: item.fieldUID,
      groupValue: item.value,
      groupEmpty: item.empty,
      groupRow: allSourceRows.value[summaryGroup.sourceIndexes[0]],
    };
  }
  const track = displayedBaseTracks.value[item.sourceIndex];
  return track
    ? { ...track, tableRowIndex }
    : { renderKey: item.renderKey, tableRowIndex, recordId: '' };
}));
const canExpandAllGroups = computed(() => allSourceRows.value.length < GANTT_EXPAND_ALL_LIMIT);
const allGroupKeys = computed(() => Array.from(allGroupRowMap.value.keys()));
const getGroupFieldItemKey = (fieldUID: FieldUID) => fieldUID;
const getAvailableRuntimeGroupOptions = (currentUID: FieldUID) => {
  const selected = new Set(runtimeGroupFieldUIDs.value.filter(uid => uid !== currentUID));
  return groupableFieldOptions.value.filter(field => !selected.has(field.uid));
};
const updateRuntimeGroupField = (index: number, fieldUID: FieldUID) => {
  const next = [...runtimeGroupFieldUIDs.value];
  next[index] = fieldUID;
  runtimeGroupFieldUIDsModel.value = next;
};
const availableRuntimeGroupFieldSelectorOptions = computed(() => {
  const selected = new Set(runtimeGroupFieldUIDs.value);
  return groupableFieldOptions.value
    .filter(field => !selected.has(field.uid))
    .map(field => ({ label: field.label, value: field.uid }));
});
const handleRuntimeGroupFieldSelectorClick = (event: MouseEvent) => {
  if (runtimeGroupFieldUIDs.value.length < 3) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  ElMessage.warning(i18next.t('GanttView.maxGroupFields'));
};
const addRuntimeGroupField = (fieldUID: FieldUID) => {
  if (runtimeGroupFieldUIDs.value.length >= 3) {
    ElMessage.warning(i18next.t('GanttView.maxGroupFields'));
    return;
  }
  if (!availableRuntimeGroupFieldSelectorOptions.value.some(field => field.value === fieldUID)) return;
  runtimeGroupFieldUIDsModel.value = [...runtimeGroupFieldUIDs.value, fieldUID];
};
const removeRuntimeGroupField = (index: number) => {
  runtimeGroupFieldUIDsModel.value = runtimeGroupFieldUIDs.value.filter((_, itemIndex) => itemIndex !== index);
};
const groupByHeaderField = (fieldUID: FieldUID) => {
  if (runtimeGroupFieldUIDs.value.includes(fieldUID)) return;
  if (runtimeGroupFieldUIDs.value.length >= 3) {
    ElMessage.warning(i18next.t('GanttView.maxGroupFields'));
    return;
  }
  runtimeGroupFieldUIDsModel.value = [...runtimeGroupFieldUIDs.value, fieldUID];
};
const toggleGanttGroup = (groupKey: string) => {
  const next = new Set(collapsedGroupKeys.value ?? (
    allSourceRows.value.length >= GANTT_EXPAND_ALL_LIMIT ? allGroupKeys.value : []
  ));
  if (next.has(groupKey)) next.delete(groupKey);
  else next.add(groupKey);
  collapsedGroupKeys.value = next;
};
const expandAllGroups = () => {
  if (!canExpandAllGroups.value) return;
  collapsedGroupKeys.value = new Set();
};
const collapseAllGroups = () => {
  collapsedGroupKeys.value = new Set(allGroupKeys.value);
};
const requiredSubTableFieldUIDs = computed<FieldUID[]>(() => {
  const source = resolveGanttConfigFieldSource(
    runtimeGanttFields.value,
    props.currentTOC?.ganttConfig || { displayFieldUIDs: [] },
  );
  return source?.mode === 'subform' && source.subformFieldUID
    ? [source.subformFieldUID as FieldUID]
    : [];
});
const handleGanttTableViewMetaChange = (meta: FormTableViewMeta) => {
  if (!ganttTableReady) return;
  runtimeViewMeta.value = {
    ...runtimeViewMeta.value,
    ...meta,
    ganttGroupFieldUIDs: [...runtimeGroupFieldUIDs.value],
  };
  runtimeViewMetaStorage.set(runtimeViewMeta.value);
};
const dataManagementBinding = computed(() => {
  const nocodeId = nocode.value?.meta?.id;
  const tableUID = table.value?.uid;
  return nocodeId && tableUID ? { nocodeId, tableUID } : null;
});
const dataManagementTableKey = computed(() => [dataManagementBinding.value?.nocodeId || 'empty', dataManagementBinding.value?.tableUID || props.uid, props.currentTOC?.uid || '', runtime].join(':'));
const timelineWindowDays = computed(() => getGanttTimelineWindowDays(timelineViewportWidth.value, dayWidth.value, 0));
const timelineStyle = computed(() => ({
  width: `${getGanttTimelineCanvasWidth(
    Math.max(timelineWindowDays.value, dayjs(timelineWindow.value.end).diff(dayjs(timelineWindow.value.start), 'day') + 1),
    dayWidth.value,
  )}px`,
}));
const TIMELINE_SCROLLBAR_MIN_THUMB_SIZE = 32;
const TIMELINE_HORIZONTAL_SCROLLBAR_THUMB_SIZE = 300;
const TIMELINE_HORIZONTAL_SCROLLBAR_MIN_TRAVEL_SIZE = 64;
const hasHorizontalTimelineScrollbar = computed(() => (
  timelineScrollbarState.value.scrollWidth - timelineScrollbarState.value.clientWidth > 1
));
const hasVerticalTimelineScrollbar = computed(() => (
  timelineVerticalScrollbarState.value.scrollHeight - timelineVerticalScrollbarState.value.clientHeight > 1
));
const resolveTimelineScrollbarMetrics = () => {
  const state = timelineScrollbarState.value;
  const track = timelineOverlayScrollbarRef.value;
  const trackSize = Math.max(0, Math.floor(track?.getBoundingClientRect().width || state.clientWidth));
  const scrollRange = Math.max(0, state.scrollWidth - state.clientWidth);
  if (!trackSize || !state.clientWidth || !scrollRange) {
    return { size: 0, offset: 0, trackSize, scrollRange };
  }
  const size = getGanttHorizontalScrollbarThumbSize(
    trackSize,
    TIMELINE_HORIZONTAL_SCROLLBAR_THUMB_SIZE,
    TIMELINE_SCROLLBAR_MIN_THUMB_SIZE,
    TIMELINE_HORIZONTAL_SCROLLBAR_MIN_TRAVEL_SIZE,
  );
  const thumbRange = Math.max(0, trackSize - size);
  return {
    size,
    offset: thumbRange > 0 ? Math.round((state.scrollLeft / scrollRange) * thumbRange) : 0,
    trackSize,
    scrollRange,
  };
};
const horizontalTimelineScrollbarThumbStyle = computed(() => {
  const metrics = resolveTimelineScrollbarMetrics();
  return {
    width: `${metrics.size}px`,
    transform: `translate3d(${metrics.offset}px, 0, 0)`,
  };
});
const resolveTimelineVerticalScrollbarMetrics = () => {
  const state = timelineVerticalScrollbarState.value;
  const track = timelineVerticalOverlayScrollbarRef.value;
  const trackSize = Math.max(0, Math.floor(track?.getBoundingClientRect().height || state.clientHeight));
  const scrollRange = Math.max(0, state.scrollHeight - state.clientHeight);
  if (!trackSize || !state.clientHeight || !scrollRange) {
    return { size: 0, offset: 0, trackSize, scrollRange };
  }
  const size = Math.min(
    trackSize,
    Math.max(
      TIMELINE_SCROLLBAR_MIN_THUMB_SIZE,
      Math.floor((state.clientHeight / state.scrollHeight) * trackSize),
    ),
  );
  const thumbRange = Math.max(0, trackSize - size);
  return {
    size,
    offset: thumbRange > 0 ? Math.round((state.scrollTop / scrollRange) * thumbRange) : 0,
    trackSize,
    scrollRange,
  };
};
const verticalTimelineScrollbarThumbStyle = computed(() => {
  const metrics = resolveTimelineVerticalScrollbarMetrics();
  return {
    height: `${metrics.size}px`,
    transform: `translate3d(0, ${metrics.offset}px, 0)`,
  };
});
const timelineBodyStyle = computed(() => ({
  ...timelineStyle.value,
  height: `${nocodeTableRef.value?.getVirtualState?.()?.getTotalRowHeight?.() || tracks.value.length * 40}px`,
  transform: `translateY(-${tableScrollTop.value}px)`,
}));
const monthAxisHeight = computed(() => Math.max(20, Math.round(timelineHeaderHeight.value * 0.4)));
const monthAxisStyle = computed(() => ({ ...timelineStyle.value, height: `${monthAxisHeight.value}px` }));
const axisStyle = computed(() => ({
  ...timelineStyle.value,
  height: `${zoomLevel.value === 'year'
    ? timelineHeaderHeight.value
    : Math.max(20, timelineHeaderHeight.value - monthAxisHeight.value)}px`,
}));
const axisUnits = computed(() => buildGanttAxisUnits(zoomLevel.value, timelineWindow.value.start, timelineWindow.value.end));
const todayMarkerStyle = computed(() => {
  const today = dayjs().startOf('day');
  const windowStart = dayjs(timelineWindow.value.start).startOf('day');
  const windowEnd = dayjs(timelineWindow.value.end).startOf('day');
  if (today.isBefore(windowStart, 'day') || today.isAfter(windowEnd, 'day')) return undefined;
  return {
    left: `${today.diff(windowStart, 'day') * dayWidth.value + dayWidth.value / 2}px`,
    top: `${timelineHeaderHeight.value}px`,
  };
});
const isTodayAxisUnit = (unit: { start: string; end: string }) => (
  zoomLevel.value === 'day' && dayjs(unit.start).isSame(dayjs(), 'day')
);
const getAxisUnitWidth = (unit: { start: string; end: string }) => (
  Math.max(1, dayjs(unit.end).diff(dayjs(unit.start), 'day') + 1) * dayWidth.value
);
const timelineGridLinePositions = computed(() => {
  const positions = [0];
  let offset = 0;
  axisUnits.value.forEach((unit) => {
    offset += getAxisUnitWidth(unit);
    positions.push(offset);
  });
  return positions;
});
const monthLabels = computed(() => {
  const labels: { key: string; value: string; days: number }[] = [];
  if (zoomLevel.value === 'year') return labels;
  const groupByYear = ['month', 'quarter'].includes(zoomLevel.value);
  let cursor = dayjs(timelineWindow.value.start).startOf('day');
  const end = dayjs(timelineWindow.value.end).endOf('day');
  while (cursor.isBefore(end)) {
    const boundary = groupByYear ? cursor.endOf('year') : cursor.endOf('month');
    const visibleEnd = boundary.isBefore(end) ? boundary : end;
    labels.push({
      key: groupByYear ? cursor.format('YYYY') : cursor.format('YYYY-MM'),
      value: groupByYear
        ? i18next.t('GanttView.axisYear', { year: cursor.format('YYYY') })
        : i18next.t('GanttView.monthLabel', { year: cursor.format('YYYY'), month: cursor.format('M') }),
      days: visibleEnd.diff(cursor, 'day') + 1,
    });
    cursor = visibleEnd.add(1, 'day').startOf('day');
  }
  return labels;
});
const stickyMonthLabel = computed(() => {
  if (zoomLevel.value === 'year') return undefined;
  let offset = 0;
  const scrollLeft = timelineScrollbarState.value.scrollLeft;
  for (const label of monthLabels.value) {
    const width = label.days * dayWidth.value;
    const end = offset + width;
    if (scrollLeft < end) {
      return scrollLeft > offset
        ? { value: label.value, width: end - scrollLeft }
        : undefined;
    }
    offset = end;
  }
  return undefined;
});

const refreshData = async () => {
  await nocodeTableRef.value?.refreshData?.();
};
const emit = defineEmits(["dataMutated"]);
const handleGanttDataChange = () => {
  invalidateAllFilteredRows();
  emit("dataMutated");
};
const handleSubmitted = async () => {
  await refreshData();
  emit("dataMutated");
};
const syncTimelineScrollbarState = (target?: HTMLElement | null) => {
  const pane = target || timelinePaneRef.value;
  if (!pane) return;
  const nextState = {
    clientWidth: pane.clientWidth,
    scrollWidth: pane.scrollWidth,
    scrollLeft: pane.scrollLeft,
  };
  const currentState = timelineScrollbarState.value;
  if (
    currentState.clientWidth === nextState.clientWidth
    && currentState.scrollWidth === nextState.scrollWidth
    && currentState.scrollLeft === nextState.scrollLeft
  ) return;
  timelineScrollbarState.value = nextState;
};
const syncTimelineVerticalScrollbarState = () => {
  if (!tableScroller) {
    timelineVerticalScrollbarState.value = { clientHeight: 0, scrollHeight: 0, scrollTop: 0 };
    return;
  }
  const nextState = {
    clientHeight: tableScroller.clientHeight,
    scrollHeight: tableScroller.scrollHeight,
    scrollTop: tableScroller.scrollTop,
  };
  const currentState = timelineVerticalScrollbarState.value;
  if (
    currentState.clientHeight === nextState.clientHeight
    && currentState.scrollHeight === nextState.scrollHeight
    && currentState.scrollTop === nextState.scrollTop
  ) return;
  timelineVerticalScrollbarState.value = nextState;
};
const syncTimelineScrollbarAfterLayout = () => {
  void nextTick().then(() => {
    syncTimelineScrollbarState();
    syncTimelineVerticalScrollbarState();
  });
};
const getCurrentTimelineCenterDate = (
  currentDayWidth = dayWidth.value,
  viewportWidth = timelinePaneRef.value?.clientWidth || 0,
) => {
  const pane = timelinePaneRef.value;
  if (!pane || !viewportWidth) return undefined;
  return getGanttTimelineCenterDate(
    timelineWindow.value.start,
    pane.scrollLeft,
    currentDayWidth,
    viewportWidth,
  );
};
const syncRows = (rows: Record<string, unknown>[] = [], shouldSyncFilteredRows = true) => {
  void nextTick().then(bindTableScroller);
  const ganttRows: Array<{
    row: Record<string, unknown>;
    subformRowIndex: number;
    subformRowId?: string;
  }> = nocodeTableRef.value?.getGanttRows?.()
    || rows.map((row, subformRowIndex) => ({ row, subformRowIndex }));
  const rowKey = nocodeTableRef.value?.getRowKey?.();
  sourceRows.value = ganttRows.map((item) => {
    const parentRecordId = rowKey ? item.row[rowKey] : undefined;
    if (!item.subformRowId && !parentRecordId) return item.row;
    return {
      ...item.row,
      ...(parentRecordId ? { [GANTT_PARENT_RECORD_ID_KEY]: parentRecordId } : {}),
      ...(item.subformRowId ? { __ganttSubformRowId: item.subformRowId } : {}),
    };
  });
  flattenedRowIndexes.value = ganttRows.map(item => item.subformRowIndex);
  ganttTableReady = true;
  timelineHeaderHeight.value = nocodeTableRef.value?.getHeaderHeight?.() || 40;
  const config = props.currentTOC?.ganttConfig;
  if (!config) return;
  const effectiveConfig = effectiveGanttConfig.value;
  const source = resolveGanttConfigFieldSource(runtimeGanttFields.value, effectiveConfig);
  const rowIndexes = flattenedRowIndexes.value.length === sourceRows.value.length
    ? flattenedRowIndexes.value
    : getGanttFlattenedRowIndexes(sourceRows.value);
  const result = buildGanttTasks(sourceRows.value, effectiveConfig, source, runtimeGanttFields.value, true, rowIndexes);
  tasks.value = result.tasks;
  baseTracks.value = buildGanttTracks(sourceRows.value, effectiveConfig, source, runtimeGanttFields.value, true, rowIndexes);
  if (shouldSyncFilteredRows) {
    if (hasRuntimeGroups.value) {
      allFilteredRowsReady.value = false;
      void syncAllFilteredRows();
    } else {
      syncCurrentPageTimelineData();
    }
  }
  syncTimelineScrollbarAfterLayout();
};

const isDateInTimelineWindow = (value: string | number | Date, window: { start: string; end: string }) => {
  const date = dayjs(value).startOf('day');
  return !date.isBefore(window.start, 'day') && !date.isAfter(window.end, 'day');
};
const resetTimelineWindow = (preferredScrollDate?: string) => {
  const resolvedWindow = resolveGanttInitialTimelineWindow(allTasks.value, timelineWindowDays.value);
  const scrollDate = preferredScrollDate && isDateInTimelineWindow(preferredScrollDate, resolvedWindow)
    ? preferredScrollDate
    : dayjs().format('YYYY-MM-DD');
  timelineWindow.value = resolvedWindow;
  timelineInitialized = true;
  pendingTimelineScrollDate = scrollDate;
  timelineInitialScrollApplied = false;
  void applyInitialTimelineScroll();
  syncTimelineScrollbarAfterLayout();
};
const syncCurrentPageTimelineData = () => {
  if (filteredRowsLoading.value) {
    filteredRowsRequestId += 1;
    filteredRowsReloadPending = false;
    filteredRowsLoadingRequestId = 0;
    filteredRowsLoading.value = false;
  }
  const currentCenterDate = timelineInitialScrollApplied
    ? getCurrentTimelineCenterDate()
    : pendingTimelineScrollDate;
  allSourceRows.value = sourceRows.value;
  allFlattenedRowIndexes.value = flattenedRowIndexes.value;
  allTasks.value = tasks.value;
  allBaseTracks.value = baseTracks.value;
  allFilteredRowsReady.value = false;
  resetTimelineWindow(currentCenterDate);
};
const syncAllFilteredRows = async () => {
  if (!hasRuntimeGroups.value) {
    syncCurrentPageTimelineData();
    return;
  }
  const tableRef = nocodeTableRef.value;
  if (!tableRef?.getGanttFilteredRows) return;
  if (filteredRowsLoading.value) {
    filteredRowsRequestId += 1;
    filteredRowsReloadPending = true;
    return;
  }
  const requestId = ++filteredRowsRequestId;
  filteredRowsLoadingRequestId = requestId;
  filteredRowsLoading.value = true;
  filteredRowsReloadPending = false;
  const currentCenterDate = timelineInitialScrollApplied ? getCurrentTimelineCenterDate() : pendingTimelineScrollDate;
  try {
    const rows = await tableRef.getGanttFilteredRows(requiredSubTableFieldUIDs.value);
    if (requestId !== filteredRowsRequestId) return;
    const source = resolveGanttConfigFieldSource(runtimeGanttFields.value, effectiveGanttConfig.value);
    const flattenedRows = flattenGanttSourceRows(rows, source, ganttFields.value);
    allSourceRows.value = flattenedRows.map(item => item.row);
    allFlattenedRowIndexes.value = flattenedRows.map(item => item.subformRowIndex);
    allTasks.value = buildGanttTasks(
      allSourceRows.value,
      effectiveGanttConfig.value,
      source,
      runtimeGanttFields.value,
      true,
      allFlattenedRowIndexes.value,
    ).tasks;
    allBaseTracks.value = buildGanttTracks(
      allSourceRows.value,
      effectiveGanttConfig.value,
      source,
      runtimeGanttFields.value,
      true,
      allFlattenedRowIndexes.value,
    );
    allFilteredRowsReady.value = true;
    resetTimelineWindow(currentCenterDate);
  } catch (error) {
    if (requestId !== filteredRowsRequestId) return;
    console.error(error);
    allFilteredRowsReady.value = false;
    allSourceRows.value = sourceRows.value;
    allFlattenedRowIndexes.value = flattenedRowIndexes.value;
    allTasks.value = tasks.value;
    allBaseTracks.value = baseTracks.value;
    resetTimelineWindow(currentCenterDate);
    ElMessage.error(i18next.t('GanttView.loadAllFailed'));
  } finally {
    if (filteredRowsLoadingRequestId === requestId) {
      filteredRowsLoadingRequestId = 0;
      filteredRowsLoading.value = false;
      if (filteredRowsReloadPending) void syncAllFilteredRows();
    }
  }
};
const invalidateAllFilteredRows = () => {
  allFilteredRowsReady.value = false;
  if (!props.active || !isConfigured.value) return;
  if (hasRuntimeGroups.value) void syncAllFilteredRows();
  else nocodeTableRef.value?.refreshData?.();
};
const handleZoomLevelChange = (value: GanttZoomLevel) => {
  if (value === zoomLevel.value) return;
  const currentCenterDate = timelineInitialScrollApplied
    ? getCurrentTimelineCenterDate(dayWidth.value)
    : pendingTimelineScrollDate;
  zoomLevel.value = value;
  if (timelineInitialized) resetTimelineWindow(currentCenterDate);
};
watch([
  () => props.currentTOC?.uid,
  () => props.currentTOC?.ganttConfig?.groupFieldUIDs,
  () => props.currentTOC?.ganttConfig?.groupFieldUID,
  () => groupableFieldUIDs.value,
], () => {
  const groupableUIDs = new Set(groupableFieldUIDs.value);
  const cachedGroupFieldUIDs = runtimeViewMeta.value.ganttGroupFieldUIDs;
  const configuredGroupFieldUIDs = Array.isArray(cachedGroupFieldUIDs)
    ? cachedGroupFieldUIDs
    : getGanttGroupFieldUIDs(props.currentTOC?.ganttConfig || { displayFieldUIDs: [] });
  runtimeGroupFieldUIDs.value = configuredGroupFieldUIDs.filter(uid => groupableUIDs.has(uid));
  collapsedGroupKeys.value = undefined;
  allFilteredRowsReady.value = false;
}, { immediate: true, deep: true });
watch(() => props.currentTOC?.ganttConfig?.zoomLevel, (value) => {
  handleZoomLevelChange(value || 'week');
}, { immediate: true });
watch([() => timelineStyle.value.width, () => tracks.value.length], syncTimelineScrollbarAfterLayout, { flush: 'post' });
watch([
  () => props.active,
  isConfigured,
  () => props.currentTOC?.ganttConfig,
  () => props.currentTOC?.hiddenColumns,
  viewerPreViewFilterRules,
], () => { if (props.active && isConfigured.value) void refreshData(); }, { immediate: true, deep: true });

const previewTask = (task: GanttTask) => dragPreview.value?.key === task.renderKey
  ? { ...task, start: dragPreview.value.start, end: dragPreview.value.end }
  : task;
const taskTooltipPreview = computed(() => taskTooltipTask.value
  ? previewTask(taskTooltipTask.value)
  : undefined);
const showTaskTooltip = (event: PointerEvent, task: GanttTask) => {
  taskTooltipPoint.x = event.clientX;
  taskTooltipPoint.y = event.clientY;
  taskTooltipTask.value = task;
  if (!taskTooltipVisible.value) {
    taskTooltipVisible.value = true;
    void nextTick(() => taskTooltipRef.value?.updatePopper());
    return;
  }
  taskTooltipRef.value?.updatePopper();
};
const hideTaskTooltip = () => {
  taskTooltipVisible.value = false;
};
const getTaskStyle = (task: Pick<GanttTask, 'start' | 'end' | 'color'>) => {
  const pixels = getGanttTaskPixels({
    start: task.start,
    end: task.end,
    windowStart: timelineWindow.value.start,
    windowEnd: timelineWindow.value.end,
    dayWidth: dayWidth.value,
  });
  if (!pixels) return { display: 'none' };
  return {
    left: `${pixels.left}px`,
    width: `${pixels.width}px`,
    ...(task.color ? { '--gantt-bar-color': task.color } : {}),
  };
};
const openTask = (parentIndex: number) => {
  if (didDrag) {
    didDrag = false;
    return;
  }
  const row = displayedSourceRows.value[parentIndex];
  const rowKey = nocodeTableRef.value?.getRowKey?.();
  const rowId = row && rowKey ? row[rowKey] : '';
  nocodeTableRef.value?.showFormRowDialog(FormMode.Edit, String(rowId || ''));
};
const syncTimelineVerticalScroll = () => {
  tableScrollTop.value = tableScroller?.scrollTop || 0;
  syncTimelineVerticalScrollbarState();
};
const canEditGanttTask = (task: GanttTask) => {
  const config = props.currentTOC?.ganttConfig;
  const row = displayedSourceRows.value[task.parentIndex];
  if (!config?.startDateFieldUID || !config.endDateFieldUID || !row) return false;
  return nocodeTableRef.value?.canEditGanttFields?.(row, [
    config.startDateFieldUID,
    config.endDateFieldUID,
  ]) ?? false;
};
const bindTableScroller = () => {
  const nextScroller = nocodeTableRef.value?.getScroller?.() || null;
  if (tableScroller === nextScroller) {
    syncTimelineVerticalScroll();
    return;
  }
  tableScroller?.removeEventListener('scroll', syncTimelineVerticalScroll);
  tableScroller = nextScroller;
  tableScroller?.addEventListener('scroll', syncTimelineVerticalScroll, { passive: true });
  syncTimelineVerticalScroll();
};
const clearHoveredRow = (rowIndex: number) => {
  if (hoveredRowIndex.value === rowIndex) hoveredRowIndex.value = null;
};
const handleTimelineWheel = (event: WheelEvent) => {
  if (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  bindTableScroller();
  if (!tableScroller) return;
  event.preventDefault();
  const delta = event.deltaMode === 1
    ? event.deltaY * 40
    : event.deltaMode === 2
      ? event.deltaY * tableScroller.clientHeight
      : event.deltaY;
  tableScroller.scrollTop += delta;
};
const getTrackStyle = (index: number) => {
  const state = nocodeTableRef.value?.getVirtualState?.();
  return state
    ? { top: `${state.getRowOffset(index)}px`, height: `${state.getRowHeight(index)}px` }
    : { top: `${index * 40}px`, height: '40px' };
};
const applyInitialTimelineScroll = async () => {
  if (timelineInitialScrollApplied || !timelineInitialized || !timelineViewportWidth.value) return;
  const requestId = ++timelineScrollRequestId;
  await nextTick();
  if (requestId !== timelineScrollRequestId || timelineInitialScrollApplied || !timelineInitialized) return;
  const pane = timelinePaneRef.value;
  if (!pane?.clientWidth) return;
  const referenceDate = pendingTimelineScrollDate || new Date();
  pane.scrollLeft = getGanttInitialScrollLeft(
    timelineWindow.value.start,
    referenceDate,
    dayWidth.value,
    pane.clientWidth,
  );
  pendingTimelineScrollDate = undefined;
  timelineInitialScrollApplied = true;
  syncTimelineScrollbarState(pane);
};
const updateTimelineViewport = () => {
  const width = timelinePaneRef.value?.clientWidth || 0;
  if (!width || width === timelineViewportWidth.value) return;
  const previousViewportWidth = timelineScrollbarState.value.clientWidth || width;
  const currentCenterDate = timelineInitialScrollApplied
    ? getCurrentTimelineCenterDate(dayWidth.value, previousViewportWidth)
    : undefined;
  timelineViewportWidth.value = width;
  if (timelineInitialized) {
    resetTimelineWindow(currentCenterDate);
  }
  timelineHeaderHeight.value = nocodeTableRef.value?.getHeaderHeight?.() || 40;
  syncTimelineScrollbarAfterLayout();
  if (timelineInitialized) void applyInitialTimelineScroll();
};
useResizeObserver(timelinePaneRef, () => {
  updateTimelineViewport();
  syncTimelineVerticalScrollbarState();
});
onMounted(async () => {
  await nextTick();
  updateTimelineViewport();
  void applyInitialTimelineScroll();
  bindTableScroller();
});
onBeforeUnmount(() => {
  filteredRowsRequestId += 1;
  filteredRowsLoadingRequestId = 0;
  filteredRowsReloadPending = false;
  tableScroller?.removeEventListener('scroll', syncTimelineVerticalScroll);
  window.removeEventListener('pointermove', updateDragPreview);
  window.removeEventListener('pointerup', finishDrag);
  if (dragAutoScrollFrame !== null) cancelAnimationFrame(dragAutoScrollFrame);
  stopTimelineScrollbarDrag?.();
  stopTimelineVerticalScrollbarDrag?.();
});
const setTimelineScrollFromPointer = (track: HTMLElement, clientX: number) => {
  const pane = timelinePaneRef.value;
  const metrics = resolveTimelineScrollbarMetrics();
  if (!pane || !metrics.size || !metrics.scrollRange) return;
  const trackRect = track.getBoundingClientRect();
  const thumbRange = Math.max(0, metrics.trackSize - metrics.size);
  const nextOffset = Math.max(0, Math.min(thumbRange, clientX - trackRect.left - metrics.size / 2));
  pane.scrollLeft = (nextOffset / Math.max(thumbRange, 1)) * metrics.scrollRange;
  syncTimelineScrollbarState(pane);
};
const handleTimelineScrollbarTrackMouseDown = (event: MouseEvent) => {
  if (event.button !== 0) return;
  setTimelineScrollFromPointer(event.currentTarget as HTMLElement, event.clientX);
};
const startTimelineScrollbarDrag = (event: MouseEvent) => {
  const pane = timelinePaneRef.value;
  const thumb = event.currentTarget as HTMLElement | null;
  const track = thumb?.parentElement;
  if (!pane || !track) return;
  stopTimelineScrollbarDrag?.();
  const metrics = resolveTimelineScrollbarMetrics();
  const thumbRange = Math.max(0, metrics.trackSize - metrics.size);
  if (!thumbRange || !metrics.scrollRange) return;
  const startPointer = event.clientX;
  const startScrollLeft = pane.scrollLeft;
  const handleMouseMove = (moveEvent: MouseEvent) => {
    const nextScrollLeft = Math.max(0, Math.min(
      metrics.scrollRange,
      startScrollLeft + ((moveEvent.clientX - startPointer) / thumbRange) * metrics.scrollRange,
    ));
    pane.scrollLeft = nextScrollLeft;
    syncTimelineScrollbarState(pane);
  };
  const handleMouseUp = () => {
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
    document.body.style.userSelect = '';
    stopTimelineScrollbarDrag = null;
  };
  stopTimelineScrollbarDrag = handleMouseUp;
  document.body.style.userSelect = 'none';
  window.addEventListener('mousemove', handleMouseMove);
  window.addEventListener('mouseup', handleMouseUp);
};
const setTimelineVerticalScrollFromPointer = (track: HTMLElement, clientY: number) => {
  if (!tableScroller) return;
  const metrics = resolveTimelineVerticalScrollbarMetrics();
  if (!metrics.size || !metrics.scrollRange) return;
  const trackRect = track.getBoundingClientRect();
  const thumbRange = Math.max(0, metrics.trackSize - metrics.size);
  const nextOffset = Math.max(0, Math.min(thumbRange, clientY - trackRect.top - metrics.size / 2));
  tableScroller.scrollTop = (nextOffset / Math.max(thumbRange, 1)) * metrics.scrollRange;
  syncTimelineVerticalScroll();
};
const handleTimelineVerticalScrollbarTrackMouseDown = (event: MouseEvent) => {
  if (event.button !== 0) return;
  setTimelineVerticalScrollFromPointer(event.currentTarget as HTMLElement, event.clientY);
};
const startTimelineVerticalScrollbarDrag = (event: MouseEvent) => {
  const thumb = event.currentTarget as HTMLElement | null;
  const track = thumb?.parentElement;
  const scroller = tableScroller;
  if (!scroller || !track) return;
  stopTimelineVerticalScrollbarDrag?.();
  const metrics = resolveTimelineVerticalScrollbarMetrics();
  const thumbRange = Math.max(0, metrics.trackSize - metrics.size);
  if (!thumbRange || !metrics.scrollRange) return;
  const startPointer = event.clientY;
  const startScrollTop = scroller.scrollTop;
  const handleMouseMove = (moveEvent: MouseEvent) => {
    scroller.scrollTop = Math.max(0, Math.min(
      metrics.scrollRange,
      startScrollTop + ((moveEvent.clientY - startPointer) / thumbRange) * metrics.scrollRange,
    ));
    syncTimelineVerticalScroll();
  };
  const handleMouseUp = () => {
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
    document.body.style.userSelect = '';
    stopTimelineVerticalScrollbarDrag = null;
  };
  stopTimelineVerticalScrollbarDrag = handleMouseUp;
  document.body.style.userSelect = 'none';
  window.addEventListener('mousemove', handleMouseMove);
  window.addEventListener('mouseup', handleMouseUp);
};
const startDrag = (event: PointerEvent, task: GanttTask) => {
  if (!canEditGanttTask(task)) return;
  const bar = event.currentTarget as HTMLElement;
  const row = bar.parentElement;
  if (!row) return;
  const bounds = bar.getBoundingClientRect();
  const resizeStart = event.clientX - bounds.left <= 8;
  const resizeEnd = !resizeStart && bounds.right - event.clientX <= 8;
  dragPreview.value = {
    key: task.renderKey,
    task,
    resizeEnd,
    resizeStart,
    startX: event.clientX,
    startScrollLeft: timelinePaneRef.value?.scrollLeft || 0,
    timelineStart: timelineWindow.value.start,
    width: row.clientWidth,
    offsetDays: 0,
    start: task.start,
    end: task.end,
  };
  dragPointerX = event.clientX;
  dragTimelineExtendedEdge = null;
  didDrag = false;
  window.addEventListener('pointermove', updateDragPreview);
  window.addEventListener('pointerup', finishDrag, { once: true });
};
const updateDragPreviewByClientX = (clientX: number) => {
  const current = dragPreview.value;
  if (!current?.width) return;
  const pane = timelinePaneRef.value;
  const timelineShiftDays = dayjs(timelineWindow.value.start).diff(dayjs(current.timelineStart), 'day');
  const scrollOffset = (pane?.scrollLeft || 0) - current.startScrollLeft;
  const rawOffsetDays = Math.round(
    timelineShiftDays + (clientX - current.startX + scrollOffset) / dayWidth.value,
  );
  const durationDays = Math.max(
    dayjs(current.task.end).startOf('day').diff(dayjs(current.task.start).startOf('day'), 'day'),
    0,
  );
  const offsetDays = current.resizeStart
    ? Math.min(rawOffsetDays, durationDays)
    : current.resizeEnd
      ? Math.max(rawOffsetDays, -durationDays)
      : rawOffsetDays;
  if (offsetDays === current.offsetDays) return;
  didDrag = true;
  const dates = buildGanttDragPreview({ start: current.task.start, end: current.task.end, startFieldUID: '', endFieldUID: '', offsetDays, resizeEnd: current.resizeEnd, resizeStart: current.resizeStart });
  dragPreview.value = { ...current, offsetDays, ...dates };
};
const stopDragAutoScroll = () => {
  if (dragAutoScrollFrame !== null) cancelAnimationFrame(dragAutoScrollFrame);
  dragAutoScrollFrame = null;
  dragPointerX = null;
  dragTimelineExtendedEdge = null;
};
const runDragAutoScroll = () => {
  dragAutoScrollFrame = null;
  const pane = timelinePaneRef.value;
  const current = dragPreview.value;
  if (!pane || !current || dragPointerX === null) return;
  const bounds = pane.getBoundingClientRect();
  const edgeSize = Math.min(64, Math.max(32, bounds.width * 0.08));
  const direction = dragPointerX < bounds.left + edgeSize
    ? 'left'
    : dragPointerX > bounds.right - edgeSize
      ? 'right'
      : null;
  if (!direction) {
    dragTimelineExtendedEdge = null;
    return;
  }
  if (!dragTimelineReanchoring) {
    const edgeDistance = pane.scrollWidth - pane.clientWidth - pane.scrollLeft;
    const distanceInsideEdge = direction === 'left'
      ? dragPointerX - bounds.left
      : bounds.right - dragPointerX;
    const speed = Math.max(4, Math.min(20, ((edgeSize - distanceInsideEdge) / edgeSize) * 20));
    const previousScrollLeft = pane.scrollLeft;
    pane.scrollLeft += direction === 'left' ? -speed : speed;
    syncTimelineScrollbarState(pane);
    if (Math.abs(pane.scrollLeft - previousScrollLeft) > 0.5) {
      if (pane.scrollLeft > 20 && edgeDistance > 20) dragTimelineExtendedEdge = null;
      updateDragPreviewByClientX(dragPointerX);
    } else if (shouldExtendGanttTimeline(direction, dragTimelineExtendedEdge, false)) {
      dragTimelineExtendedEdge = direction;
      dragTimelineReanchoring = true;
      const offsetDays = Math.max(1, Math.floor(timelineWindowDays.value / 3));
      const nextWindow = shiftGanttTimelineWindow(timelineWindow.value, direction, offsetDays);
      const previousWindowScrollLeft = pane.scrollLeft;
      timelineWindow.value = { start: nextWindow.start, end: nextWindow.end };
      void nextTick().then(() => {
        pane.scrollLeft = Math.max(0, Math.min(
          pane.scrollWidth - pane.clientWidth,
          previousWindowScrollLeft + nextWindow.scrollOffsetDays * dayWidth.value,
        ));
        syncTimelineScrollbarState(pane);
        if (dragPointerX !== null) updateDragPreviewByClientX(dragPointerX);
        dragTimelineReanchoring = false;
      });
    }
  }
  dragAutoScrollFrame = requestAnimationFrame(runDragAutoScroll);
};
const updateDragPreview = (event: PointerEvent) => {
  dragPointerX = event.clientX;
  updateDragPreviewByClientX(event.clientX);
  if (dragAutoScrollFrame === null) dragAutoScrollFrame = requestAnimationFrame(runDragAutoScroll);
};
const finishDrag = async () => {
  window.removeEventListener('pointermove', updateDragPreview);
  stopDragAutoScroll();
  const current = dragPreview.value;
  const config = props.currentTOC?.ganttConfig;
  if (!current || !config?.startDateFieldUID || !config.endDateFieldUID || !current.offsetDays) {
    dragPreview.value = undefined;
    return;
  }
  const row = displayedSourceRows.value[current.task.parentIndex];
  if (!row) {
    dragPreview.value = undefined;
    return;
  }
  const dates = buildGanttDateUpdate({ start: current.task.start, end: current.task.end, startFieldUID: config.startDateFieldUID, endFieldUID: config.endDateFieldUID, offsetDays: current.offsetDays, resizeEnd: current.resizeEnd, resizeStart: current.resizeStart });
  try {
    const updates = [
      ...(dates.start ? [{ fieldUID: config.startDateFieldUID, nextValue: dates.start }] : []),
      { fieldUID: config.endDateFieldUID, nextValue: dates.end },
    ];
    const updated = await nocodeTableRef.value?.updateGanttFields?.(row, updates);
    if (!updated) throw new Error('gantt_fields_not_editable');
    await refreshData();
    dragPreview.value = undefined;
  } catch {
    await refreshData();
    dragPreview.value = undefined;
    ElMessage.error(i18next.t('GanttView.updateFailed'));
  }
};
const handleTimelineScroll = (event: Event) => {
  syncTimelineScrollbarState(event.target as HTMLElement | null);
};

defineExpose({ refreshData });
</script>

<style lang="scss" scoped>
.gantt-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 16px;
}

.gantt-data-management-table {
  flex: 1;
  min-height: 0;

  :deep(.virtual-table__overlay-scrollbar--vertical) {
    display: none;
  }
}

.gantt-timeline-column {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
  border: 1px solid var(--el-border-color-lighter);
  border-left: 0;
}

.gantt-time-scale-action {
  position: absolute;
  z-index: 5;
  top: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 28px;
  box-sizing: border-box;
  border-left: 1px solid var(--el-border-color-lighter);
  border-bottom: 1px solid #ebeef5;
  background: #f8fafc;

  .gantt-header-action {
    height: 28px;
    border-radius: 0;
  }
}

.gantt-header-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 4px;
  color: var(--text-color-regular);
  font-size: 16px;
  cursor: pointer;
  transition: background-color 0.3s ease, color 0.3s ease;

  &:hover {
    color: var(--color-primary);
    background: var(--bg-color-overlay);
  }

  &.is-active {
    color: var(--color-primary);
    background: var(--color-primary-light-9);
  }

  &.is-disabled {
    color: var(--el-text-color-disabled);
    cursor: not-allowed;

    &:hover {
      background: transparent;
    }
  }
}

:global(.gantt-task-tooltip.el-popper.is-dark) {
  background: rgba(18, 18, 18, 0.82);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}

.runtime-group-setting {
  width: 100%;
}

.runtime-group-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.runtime-group-drag {
  color: var(--el-text-color-secondary);
  cursor: grab;
}

.gantt-timeline-pane {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  background: #fff;

  &::-webkit-scrollbar {
    width: 0;
    height: 0;
  }
}

.gantt-timeline-overlay-scrollbar {
  position: absolute;
  z-index: 3;
  border-radius: 999px;
  background: transparent;
  pointer-events: auto;
  user-select: none;
}

.gantt-timeline-overlay-scrollbar--horizontal {
  right: 2px;
  bottom: 0;
  left: 2px;
  height: 8px;

  &.has-vertical-peer {
    right: 10px;
  }
}

.gantt-timeline-overlay-scrollbar--vertical {
  right: 0;
  bottom: 2px;
  width: 8px;

  &.has-horizontal-peer {
    bottom: 10px;
  }
}

.gantt-timeline-overlay-scrollbar__thumb {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: rgba(78, 89, 105, 0.42);
  transition: background-color 0.16s ease;
}

.gantt-timeline-overlay-scrollbar:hover .gantt-timeline-overlay-scrollbar__thumb {
  background: rgba(78, 89, 105, 0.64);
}

.gantt-today-marker {
  position: absolute;
  z-index: 4;
  bottom: 8px;
  width: 1px;
  background: var(--color-primary);
  pointer-events: none;
}

.gantt-today-marker__dot {
  position: absolute;
  top: -3px;
  left: 50%;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-primary);
  transform: translateX(-50%);
}

.gantt-axis {
  display: flex;
  position: sticky;
  box-sizing: border-box;
  top: 0;
  z-index: 2;
  height: 40px;
  background: #f8fafc;
  border-bottom: 1px solid #ebeef5;
}

.gantt-axis--month {
  height: 28px;
}

.gantt-sticky-month-label {
  position: sticky;
  top: 0;
  left: 0;
  z-index: 4;
  height: 0;
  overflow: visible;
  pointer-events: none;
}

.gantt-sticky-month-label__item {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  height: 28px;
  background: #f8fafc;
  border-bottom: 1px solid #ebeef5;
  overflow: hidden;
  white-space: nowrap;
}

.gantt-month-label {
  flex: 0 0 auto;
  box-sizing: border-box;
  padding: 6px 8px;
  color: #303133;
  font-size: 12px;
  font-weight: 600;
  border-left: 1px solid #ebeef5;
  white-space: nowrap;
}

.gantt-axis-label {
  flex: 0 0 auto;
  box-sizing: border-box;
  padding: 10px 4px;
  text-align: center;
  color: #303133;
  font-size: 12px;
  font-weight: 600;
  border-left: 1px solid #ebeef5;
  white-space: nowrap;
  overflow: hidden;
}

.gantt-axis--year .gantt-axis-label {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 0;
  padding-bottom: 0;
}

.gantt-axis-label.is-today {
  color: var(--color-primary);
  font-weight: 600;
}

.gantt-timeline-body {
  position: relative;
  min-height: 100%;
  background-color: #fff;
}

.gantt-timeline-grid-lines {
  position: absolute;
  z-index: 1;
  inset: 0;
  pointer-events: none;
}

.gantt-timeline-grid-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: #ebeef5;
}

.gantt-month-label:first-child,
.gantt-axis-label:first-child {
  border-left: 0;
}

.gantt-row {
  position: absolute;
  left: 0;
  right: 0;
  background-color: transparent;
}

.gantt-row.is-group {
  z-index: 1;
  background-color: var(--el-fill-color-lighter);
}

.gantt-row.is-row-hovered {
  z-index: 1;
  background-color: var(--vxe-table-row-hover-background-color, #f5f7fa);
}

.gantt-row.is-row-selected {
  z-index: 1;
  background-color: #f5f9ff;
}

.gantt-group-summary {
  position: absolute;
  z-index: 2;
  top: auto;
  bottom: 4px;
  height: 4px;
  transform: none;
  border-radius: 2px;
  background: var(--gantt-bar-color, var(--el-border-color-dark));
  pointer-events: none;

  &.is-label-only {
    top: 0;
    bottom: 0;
    height: 100%;
    background: transparent;
  }
}

.gantt-group-summary__label {
  position: absolute;
  bottom: 4px;
  left: 0;
  height: 24px;
  color: var(--el-text-color-primary);
  font-size: 12px;
  line-height: 24px;
  white-space: nowrap;
}

.gantt-group-summary.is-label-only .gantt-group-summary__label {
  top: 0;
  bottom: auto;
}

.gantt-group-summary__label :deep(.cell-content-value.table-row-height-small) {
  height: 24px;
  min-height: 24px;
  line-height: 24px;
}

.gantt-bar {
  position: absolute;
  z-index: 2;
  top: 50%;
  height: 22px;
  transform: translateY(-50%);
  padding: 0 8px;
  border: 0;
  border-radius: 3px;
  background: var(--gantt-bar-color, var(--el-color-primary-light-3));
  color: #fff;
  cursor: move;
  touch-action: none;
}

.gantt-bar::before,
.gantt-bar::after {
  content: '';
  position: absolute;
  z-index: 2;
  top: 0;
  width: 8px;
  height: 100%;
  background: linear-gradient(#fff, #fff) center / 2px 12px no-repeat;
  cursor: inherit;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.gantt-bar.has-progress {
  background:
    linear-gradient(rgba(255, 255, 255, .35), rgba(255, 255, 255, .35)),
    var(--gantt-bar-color, var(--el-color-primary-light-3));
}

.gantt-bar::before {
  left: 0;
}

.gantt-bar::after {
  right: 0;
}

.gantt-bar.is-editable:hover::before,
.gantt-bar.is-editable:hover::after,
.gantt-bar.is-editable.is-dragging::before,
.gantt-bar.is-editable.is-dragging::after {
  cursor: ew-resize;
  opacity: 1;
}

.gantt-bar.is-dragging {
  opacity: .8;
}

.gantt-bar-progress {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--gantt-bar-color, var(--el-color-primary));
  border-radius: 3px;
  pointer-events: none;
}

.gantt-bar-label {
  position: relative;
  display: flex;
  align-items: center;
  height: 100%;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gantt-empty {
  min-height: 160px;
}

</style>
