<template>
  <div class="hierarchy-view">
    <el-empty
      v-if="!isConfigured"
      :description="$t('HierarchyView.configureHint')"
    />
    <hierarchy-virtual-table
      v-if="table"
      ref="tableRef"
      class="hierarchy-data-table"
      :class="{ 'hierarchy-data-table--hidden': !isConfigured }"
      :nocodeId="nocodeId"
      :tableUID="table.uid"
      :viewId="currentTOC?.uid"
      :uid="uid"
      :actions="currentTOC?.actions || []"
      :tableViewMeta="hierarchyTableViewMeta"
      externalTableViewMeta
      :onExternalTableViewMetaChange="handleHierarchyTableViewMetaChange"
      :preViewFilterRules="filterRules"
      :preHiddenColumns="hierarchyPreHiddenColumns"
      :preColumnOrders="hierarchyPreColumnOrders"
      :preSortFields="hierarchyPreSortFields"
      :externalRows="flattenedRows"
      skipDataLoad
      :loading="initialLoading || bulkExpanding"
      :displayColumns="mainTableColumns"
      :cellPrefixColumnUID="visibleFirstColumnUID"
      :rowHeightLevel="hierarchyRowHeight"
      :changeRowHeightAble="true"
      :isTableCellEditable="false"
      :isShowHeader="true"
      :isShowPagination="false"
      :isShowCheck="true"
      :isMultiple="true"
      :showSelectionSequence="false"
      rowDetailTrigger="dblclick"
      :rowKeyResolver="getHierarchyRowKey"
      :isAddDataAble="getAddPermission"
      :isImportDataAble="getAddPermission"
      :isExportDataAble="false"
      :isEditDataAble="getOtherPermission.update"
      :isDeleteDataAble="getOtherPermission.delete"
      :isShowMoreMenu="true"
      @dataRefreshed="scheduleSyncRows"
      @changeDisplayColumns="syncVisibleFirstColumn"
      @changeRowHeight="handleHierarchyRowHeightChange"
      @submitted="handleSubmitted"
      @dataMutated="handleDataMutated"
    >
      <template #cell-prefix="{ row, rowIndex }">
        <span
          v-for="level in getNodeDepth(row)"
          :key="level"
          class="hierarchy-guide"
          :style="{ left: `${(level - 1) * HIERARCHY_INDENT_SIZE + HIERARCHY_GUIDE_OFFSET}px` }"
        />
        <span
          v-if="getNode(row)?.hasChildren && expandedIds.has(getNode(row)?.id || '')"
          class="hierarchy-guide hierarchy-guide--expanded"
          :style="{ left: `${getNodeDepth(row) * HIERARCHY_INDENT_SIZE + HIERARCHY_GUIDE_OFFSET}px` }"
        />
        <span
          class="hierarchy-cell-divider"
          :class="{
            'hierarchy-cell-divider--last': rowIndex === flattenedRows.length - 1,
          }"
          :style="{
            left: `${getNodeDepth(row) * HIERARCHY_INDENT_SIZE + HIERARCHY_TOGGLE_SIZE}px`,
          }"
        />
        <div
          class="hierarchy-cell-prefix"
          :class="{ 'hierarchy-cell-prefix--small': hierarchyRowHeight === 'small' }"
          :style="{ paddingLeft: `${getNodeDepth(row) * HIERARCHY_INDENT_SIZE}px` }"
        >
          <el-button
            v-if="getNode(row)?.hasChildren"
            link
            class="hierarchy-toggle"
            :icon="expandedIds.has(getNode(row)?.id || '') ? ArrowDown : ArrowRight"
            :loading="loadingNodeIds.has(getNode(row)?.rowId || '')"
            @click.stop="toggle(getNode(row)?.id || '')"
          />
          <span v-else class="hierarchy-toggle-placeholder" />
        </div>
      </template>
      <template #footer-actions>
        <div v-if="isConfigured" class="hierarchy-pagination-controls">
          <div class="hierarchy-pagination-actions">
            <el-button text :disabled="bulkExpanding" @click="collapseAll">
              <span class="hierarchy-action-content">
                <el-icon :size="16"><i-ven-icon-double-top /></el-icon>
                <span>{{ $t('HierarchyView.collapseAll') }}</span>
              </span>
            </el-button>
            <el-button text :disabled="!canExpandAll || bulkExpanding" @click="expandAll">
              <span class="hierarchy-action-content">
                <el-icon :size="16"><i-ven-icon-double-bottom /></el-icon>
                <span>{{ $t('HierarchyView.expandAll') }}</span>
              </span>
            </el-button>
          </div>
          <el-select
            v-model="expandDepth"
            class="hierarchy-depth"
            :disabled="bulkExpanding"
            @change="expandToDepth"
          >
            <el-option
              v-for="level in [1, 2, 3, 4, 5]"
              :key="level"
              :label="$t('HierarchyView.expandTo', { level })"
              :value="level"
            />
          </el-select>
          <span class="hierarchy-pagination-divider" />
          <span class="hierarchy-total">
            {{ $t('HierarchyView.total', { count: totalCount }) }}
          </span>
        </div>
      </template>
    </hierarchy-virtual-table>
    <teleport :to="drawerSlot" :disabled="!drawerSlot">
      <hierarchy-setting-panel
        v-if="active && table && drawerSlot"
        :table="table"
        :currentView="currentTOC"
        :relatedFieldUIDs="relatedFieldUIDs"
        :displayColumns="mainTableColumns"
        :displayColumnsReady="mainTableColumnsReady"
        :filterColumns="mainTableColumns"
        :filterWidget="filterWidget"
      />
    </teleport>
  </div>
</template>

<script lang="ts" setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch, type PropType, type Ref } from "vue";
import { ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import { NOCODE, NOCODE_SIGN_IS_LATEST, ORGANIZE_UTIL, VIEW_SETTING_DRAWER_SLOT } from "@renderer/types";
import { checkNocodeSyncBeforeRequest, handleNocodeSyncConflictError } from "@renderer/utils/nocodeSyncMessage";
import { LogicalOperator, type FilterRule, type FormSortField, type FormTableRowHeight, type FormTableViewMeta, type Nocode, type ViewSetting } from "@common/types/nocode";
import type { Column } from "../../../../components/global/table/table";
import { isAutoComputeColumn, isColumnSortDisabled } from "../../../../components/global/table/column-capability";
import HierarchyVirtualTable from "./HierarchyVirtualTable.vue";
import { useFormTable } from "../hooks";
import HierarchySettingPanel from "../../../viewer/dialog/components/HierarchySettingPanel.vue";
import { cloneDeep, isEqual } from "lodash";
import axios from "axios";
import { ElMessage } from "element-plus";
import i18next from "i18next";
import { getAllRelatedDepartments } from "@common/utils";
import { usePassportStore } from "@renderer/stores";
import {
  collectHierarchyExpandedIds,
  createHierarchyIndex,
  createHierarchyOccurrenceRegistry,
  flattenHierarchyTreeWithLimit,
  HIERARCHY_NODE_ID,
  materializeHierarchyTree,
  mergeHierarchySortFields,
  pruneHierarchyOccurrenceRegistry,
} from "./hierarchyView";
import { AbstractForm } from "@renderer/b2/controllers/form";
import { FieldUID, SortType, type QueryOptions, type WhereCondition } from "@common/types/project";
import {
  enqueueNocodeTocSave,
  getNocodeTocSaveQueueKey,
} from "../../../viewer/main/nocodeTocSave";

const props = defineProps({
  active: Boolean,
  uid: { type: String, required: true },
  currentTOC: Object as PropType<ViewSetting>,
});
const emit = defineEmits(['submitted', 'dataMutated']);
const nocode = inject<Ref<Nocode>>(NOCODE);
const nocodeSignIsLatest = inject(NOCODE_SIGN_IS_LATEST, null);
const organizeUtil = inject(ORGANIZE_UTIL, null);
const passportState = usePassportStore();
const drawerSlot = inject<Ref<HTMLElement | null>>(
  VIEW_SETTING_DRAWER_SLOT,
  ref(null),
);
const table = useFormTable();
const tableRef = ref<{
  showFormRowDialog: (mode: "edit", id: string) => void;
  getRelatedCurrentTableFieldUIDs: () => string[];
  getShowRows: () => Record<string, unknown>[];
  getAllShowRows: (options?: {
    transformFormData?: boolean;
    includeRelatedData?: boolean;
  }) => Promise<Record<string, unknown>[]>;
  getTableFilter: () => Promise<Record<string, WhereCondition | WhereCondition[]>>;
  getSortFieldsMap: () => Record<string, SortType>;
  queryMainRows: (options?: QueryOptions) => Promise<{ rows: Record<string, unknown>[]; count: number }>;
  getScroller: () => HTMLElement | null;
  getVirtualState: () => { visibleRowIndexes?: number[] } | null;
  getDisplayColumns: () => Array<{ uid: string }>;
  getAllColumns: () => Column[];
  getCurrentForm: () => AbstractForm | Promise<AbstractForm>;
  getRowKey: () => string;
  refreshData: () => Promise<void> | void;
}>();
type HierarchyPageState = {
  rows: Record<string, unknown>[];
  pageNumber: number;
  total: number;
  loaded: boolean;
  loading: boolean;
};
const PAGE_SIZE = 100;
const rootPage = ref<HierarchyPageState>({ rows: [], pageNumber: 0, total: 0, loaded: false, loading: false });
const childPages = ref(new Map<string, HierarchyPageState>());
const knownHasChildrenByParentId = ref(new Map<string, boolean>());
const initialLoading = ref(false);
const loadingNodeIds = ref(new Set<string>());
const totalCount = ref(0);
const relatedFieldUIDs = ref<string[]>([]);
const rowKey = ref('');
const expandedIds = ref(new Set<string>());
const expandDepth = ref(1);
const bulkExpanding = ref(false);
const HIERARCHY_DEFAULT_EXPAND_LIMIT = 1000;
const HIERARCHY_INDENT_SIZE = 30;
const HIERARCHY_GUIDE_OFFSET = 12;
const HIERARCHY_TOGGLE_SIZE = 24;
const HIERARCHY_FIRST_COLUMN_TEXT_WIDTH = 104;
const HIERARCHY_FIRST_COLUMN_MAX_WIDTH = 360;

const nocodeId = computed(() => nocode.value?.meta.id || "");
const isConfigured = computed(
  () => {
    const parentFieldUID = props.currentTOC?.hierarchyConfig?.parentFieldUID;
    const currentTableUID = table.value?.uid || '';
    return !!parentFieldUID
      && !!currentTableUID
      && relatedFieldUIDs.value.includes(parentFieldUID);
  },
);
const getAddPermission = computed(() => {
  const currentTableUID = table.value?.uid;
  const account = passportState.account;
  if (!currentTableUID || !account) return false;
  const addPermission = nocode.value?.body?.permissions?.data?.[currentTableUID]?.add;
  if (!addPermission || account.isAdmin || addPermission.rangeType !== "custom") return true;
  const departments = getAllRelatedDepartments(
    organizeUtil?.departments || [],
    account.departments || [],
  );
  return addPermission.range.users.includes(account.id)
    || addPermission.range.roles.some(role => account.roles?.includes(role))
    || addPermission.range.departments.some(department => departments.includes(department));
});
const getOtherPermission = computed(() => {
  const currentTableUID = table.value?.uid;
  const account = passportState.account;
  if (!currentTableUID || !account) return { delete: false, update: false };
  if (account.isAdmin) return { delete: true, update: true };
  const permissions = nocode.value?.body?.permissions?.data?.[currentTableUID]?.other || [];
  if (!permissions.length) return { delete: true, update: true };
  const departments = getAllRelatedDepartments(
    organizeUtil?.departments || [],
    account.departments || [],
  );
  const result = { delete: false, update: false };
  permissions.forEach(permission => {
    const matchesMember = permission.memberRange?.rangeType === "all"
      || permission.memberRange?.range?.users?.includes(account.id)
      || permission.memberRange?.range?.roles?.some(role => account.roles?.includes(role))
      || permission.memberRange?.range?.departments?.some(department => departments.includes(department));
    if (!matchesMember) return;
    result.delete ||= Boolean(permission.handleRange?.delete);
    result.update ||= Boolean(permission.handleRange?.update);
  });
  return result;
});
const displayFields = computed(
  () => props.currentTOC?.hierarchyConfig?.displayFieldUIDs || [],
);
const temporaryRowHeight = ref<FormTableRowHeight>();
const hierarchyRowHeight = computed(
  () => temporaryRowHeight.value
    || props.currentTOC?.hierarchyConfig?.rowHeight
    || props.currentTOC?.tableViewMeta?.rowHeight
    || editorTableMeta.value.rowHeight
    || 'medium' as FormTableRowHeight,
);
const canExpandAll = computed(() => totalCount.value < HIERARCHY_DEFAULT_EXPAND_LIMIT);
const handleHierarchyRowHeightChange = (rowHeight: FormTableRowHeight) => {
  temporaryRowHeight.value = rowHeight;
};
const mainTableFields = computed(() => (table.value?.fields || [])
  .filter(field => field.meta?.subType !== "subForm" && !field.meta?.extra?.subTableUID));
const mainTableFieldUIDs = computed(() => mainTableFields.value.map(field => field.uid));
const mainTableFieldUIDSet = computed<Set<string>>(() => new Set(mainTableFieldUIDs.value));
const sortableMainTableFieldUIDSet = computed<Set<string>>(() => new Set(
  mainTableFields.value
    .filter(field => !isColumnSortDisabled({
      uid: field.uid,
      name: field.meta?.name,
      extra: field.meta?.extra,
    }) && !isAutoComputeColumn({ extra: field.meta?.extra }))
    .map(field => field.uid),
));
const visibleFirstColumnUID = ref<FieldUID>();
const mainTableColumns = ref<Column[]>([]);
const mainTableColumnsReady = ref(false);
const filterWidget = ref<AbstractForm>();
const hierarchyHiddenColumns = computed(() => {
  const hiddenColumns = props.currentTOC?.hiddenColumns;
  if (hiddenColumns) {
    const hiddenColumnSet = new Set(hiddenColumns);
    return mainTableFieldUIDs.value.filter(uid => hiddenColumnSet.has(uid));
  }
  return mainTableFieldUIDs.value.filter(uid => !displayFields.value.includes(uid));
});
const editorTableMeta = computed<FormTableViewMeta>(() =>
  nocode.value?.body?.formData?.metas?.[table.value?.uid || ''] || {},
);
const sanitizeHierarchyFilterRule = (filterRule?: FilterRule): FilterRule => ({
  logic: filterRule?.logic || LogicalOperator.AND,
  conditions: cloneDeep(filterRule?.conditions || [])
    .filter(condition => mainTableFieldUIDSet.value.has(condition.uid)),
});
const sanitizeHierarchySortFields = (sortFields: FormSortField[] = []) => sortFields
  .filter(item => sortableMainTableFieldUIDSet.value.has(item.field));
const sanitizeHierarchyColumnOrders = (columnOrders: FormTableViewMeta['columnOrders'] = {}) => {
  const rootOrders = Object.entries(columnOrders?.__root__ || {})
    .reduce<Record<string, number>>((result, [uid, order]) => {
      if (mainTableFieldUIDSet.value.has(uid)) result[uid] = order;
      return result;
    }, {});
  return Object.keys(rootOrders).length ? { __root__: rootOrders } : {};
};
const sanitizeHierarchyHeaderMeta = (tableViewMeta?: FormTableViewMeta): FormTableViewMeta => {
  const meta = cloneDeep(tableViewMeta || {});
  meta.hiddenColumns = (meta.hiddenColumns || [])
    .filter(uid => mainTableFieldUIDSet.value.has(uid));
  meta.columnOrders = sanitizeHierarchyColumnOrders(meta.columnOrders);
  meta.sort = sanitizeHierarchySortFields(meta.sort);
  meta.filterRules = sanitizeHierarchyFilterRule(meta.filterRules);
  return meta;
};
const hierarchyViewSortFields = computed(() =>
  sanitizeHierarchySortFields(props.currentTOC?.hierarchyConfig?.sort),
);
const hierarchyPreHiddenColumns = computed(() => Array.from(new Set([
  ...(editorTableMeta.value.hiddenColumns || []),
  ...hierarchyHiddenColumns.value,
])));
const hierarchyPreColumnOrders = computed(() =>
  sanitizeHierarchyColumnOrders(editorTableMeta.value.columnOrders),
);
const hierarchyPreSortFields = computed(() => {
  return mergeHierarchySortFields(
    editorTableMeta.value.sort,
    hierarchyViewSortFields.value,
  );
});
const filterRules = computed<FilterRule[] | undefined>(() =>
  [editorTableMeta.value.filterRules, sanitizeHierarchyFilterRule(props.currentTOC?.viewFilterRules)]
    .filter((rule): rule is FilterRule => !!rule?.conditions?.length),
);
const occurrenceRegistry = createHierarchyOccurrenceRegistry();
const loadedRows = computed(() => {
  const result: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  [rootPage.value.rows, ...Array.from(childPages.value.values()).map(page => page.rows)]
    .flat()
    .forEach(row => {
      const id = String(rowKey.value ? row[rowKey.value] : row._uuid ?? row._id ?? row.id ?? '');
      if (!id || ids.has(id)) return;
      ids.add(id);
      result.push(row);
    });
  return result;
});
const hierarchyIndex = computed(() =>
  createHierarchyIndex(
    loadedRows.value,
    props.currentTOC?.hierarchyConfig?.parentFieldUID || "",
    rowKey.value,
    knownHasChildrenByParentId.value,
  ),
);
const tree = computed(() =>
  materializeHierarchyTree(
    hierarchyIndex.value,
    {
      maxNodeCount: Number.POSITIVE_INFINITY,
      expandedIds: expandedIds.value,
      occurrenceRegistry,
    },
  ),
);
const flattenedResult = computed(() => flattenHierarchyTreeWithLimit(
  tree.value,
  expandedIds.value,
  Number.POSITIVE_INFINITY,
));
const flattenedNodes = computed(() => flattenedResult.value.nodes);
const maxVisibleDepth = computed(() => flattenedNodes.value.reduce(
  (maxDepth, node) => Math.max(maxDepth, node.depth),
  0,
));
const hierarchyTableViewMeta = computed<FormTableViewMeta>(() => {
  const meta = sanitizeHierarchyHeaderMeta(props.currentTOC?.tableViewMeta);
  const inheritedHiddenColumnSet = new Set(hierarchyPreHiddenColumns.value);
  const inheritedSortFieldSet = new Set(mergeHierarchySortFields(
    editorTableMeta.value.sort,
    hierarchyViewSortFields.value,
  ).map(item => item.field));
  meta.hiddenColumns = (meta.hiddenColumns || [])
    .filter(uid => !inheritedHiddenColumnSet.has(uid));
  meta.sort = (meta.sort || [])
    .filter(item => !inheritedSortFieldSet.has(item.field));

  const firstColumnUID = visibleFirstColumnUID.value;
  if (
    firstColumnUID
    && !Object.prototype.hasOwnProperty.call(meta.columnWidths || {}, firstColumnUID)
  ) {
    meta.columnWidths = {
      ...(meta.columnWidths || {}),
      [firstColumnUID]: Math.min(
        HIERARCHY_FIRST_COLUMN_MAX_WIDTH,
        Math.max(
          150,
          maxVisibleDepth.value * HIERARCHY_INDENT_SIZE
            + HIERARCHY_TOGGLE_SIZE
            + HIERARCHY_FIRST_COLUMN_TEXT_WIDTH,
        ),
      ),
    };
  }
  return meta;
});
const flattenedNodeMap = computed(() => new Map(
  flattenedNodes.value.map(node => [node.id, node]),
));
const flattenedNodeByRowId = computed(() => new Map(
  flattenedNodes.value.map(node => [node.rowId, node]),
));
const flattenedRows = computed(() => flattenedNodes.value.map(item => ({
  ...item.row,
  [HIERARCHY_NODE_ID]: item.id,
})));

const reconcileOccurrenceRegistry = (index: typeof hierarchyIndex.value, visibleTokens: ReadonlySet<string>) => {
  const cleanupTokens = pruneHierarchyOccurrenceRegistry(index, occurrenceRegistry, {
    expandedIds: expandedIds.value,
    retainedTokens: visibleTokens,
  });
  if (!cleanupTokens.size) return;
  const nextExpandedIds = new Set(expandedIds.value);
  cleanupTokens.forEach(token => nextExpandedIds.delete(token));
  if (nextExpandedIds.size !== expandedIds.value.size) {
    expandedIds.value = nextExpandedIds;
  }
};
watch(flattenedNodes, (nodes) => {
  reconcileOccurrenceRegistry(
    hierarchyIndex.value,
    new Set(nodes.map(node => node.id)),
  );
}, { flush: 'sync' });
watch(() => props.currentTOC?.uid, () => {
  temporaryRowHeight.value = undefined;
});
watch(() => props.currentTOC?.hierarchyConfig?.rowHeight, () => {
  temporaryRowHeight.value = undefined;
});

const syncVisibleFirstColumn = () => {
  visibleFirstColumnUID.value = tableRef.value?.getDisplayColumns?.()[0]?.uid
    || displayFields.value[0]
    || '';
};

let syncRequestId = 0;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let hasPendingRefresh = true;
let scroller: HTMLElement | null = null;
let scrollListener: (() => void) | undefined;
let bulkExpansionRequestId = 0;
type PageLoadResult = { rows: Record<string, unknown>[]; count: number } | undefined;
const pageLoadPromises = new Map<string, Promise<PageLoadResult>>();
const getPageLoadKey = (parentId?: string) => parentId ? `parent:${parentId}` : 'root';
const clearSyncTimer = () => {
  if (!syncTimer) return;
  clearTimeout(syncTimer);
  syncTimer = undefined;
};
const cancelBulkExpansion = () => {
  bulkExpansionRequestId += 1;
  bulkExpanding.value = false;
};
const mergeWhere = (base: WhereCondition | undefined, extra: WhereCondition) => {
  if (!base || !Object.keys(base).length) return extra;
  return { $and: [base, extra] } as WhereCondition;
};
const getFilters = async (extra?: WhereCondition, keepAllFilteredRows = false) => {
  const tableUID = table.value?.uid;
  if (!tableUID) return {};
  const baseFilters = await tableRef.value?.getTableFilter?.() || {};
  const base = baseFilters[tableUID];
  const baseWhere = Array.isArray(base) ? base[0] : base;
  const hasBaseWhere = !!baseWhere && Object.keys(baseWhere).length > 0;
  const where = extra && !(keepAllFilteredRows && hasBaseWhere)
    ? mergeWhere(baseWhere, extra)
    : (baseWhere || extra || {});
  return {
    ...baseFilters,
    [tableUID]: [where],
  };
};
const getParentFieldUID = () => props.currentTOC?.hierarchyConfig?.parentFieldUID || '';
const getRowId = (row: Record<string, unknown>) => String(
  rowKey.value ? row[rowKey.value] : row._uuid ?? row._id ?? row.id ?? '',
);
const queryPage = async (
  pageNumber: number,
  extra?: WhereCondition,
  keepAllFilteredRows = false,
) => {
  const result = await tableRef.value?.queryMainRows?.({
    pageNumber,
    pageSize: PAGE_SIZE,
    filters: await getFilters(extra, keepAllFilteredRows),
    orderBy: tableRef.value?.getSortFieldsMap?.() || {},
  });
  return result || { rows: [], count: 0 };
};
const setPage = (parentId: string | undefined, page: HierarchyPageState) => {
  if (!parentId) {
    rootPage.value = page;
    return;
  }
  const next = new Map(childPages.value);
  next.set(parentId, page);
  childPages.value = next;
};
const getPage = (parentId?: string): HierarchyPageState => parentId
  ? childPages.value.get(parentId) || { rows: [], pageNumber: 0, total: 0, loaded: false, loading: false }
  : rootPage.value;
const hasMore = (page: HierarchyPageState) => page.pageNumber * PAGE_SIZE < page.total;
const loadPage = async (parentId?: string, append = true) => {
  const pageKey = getPageLoadKey(parentId);
  const pending = pageLoadPromises.get(pageKey);
  if (pending) return pending;
  const requestId = syncRequestId;
  const current = getPage(parentId);
  if (current.loading || (append && current.loaded && !hasMore(current))) return undefined;
  const task = (async (): Promise<PageLoadResult> => {
    const page: HierarchyPageState = {
      ...current,
      loading: true,
      pageNumber: append ? current.pageNumber + 1 : 1,
      rows: append ? current.rows : [],
    };
    setPage(parentId, page);
    if (parentId) {
      const nextLoading = new Set(loadingNodeIds.value);
      nextLoading.add(parentId);
      loadingNodeIds.value = nextLoading;
    }
    try {
      const parentFieldUID = getParentFieldUID();
      const extra = parentId
        ? { [parentFieldUID]: { $in: [parentId] } }
        : {
          $or: [
            { [parentFieldUID]: { $in: ['', null] } } as unknown as WhereCondition,
            { [parentFieldUID]: { $size: 0 } },
          ],
        };
      const result = await queryPage(page.pageNumber, extra, !parentId);
      if (requestId !== syncRequestId) return undefined;
      const nextRows = append ? [...current.rows, ...result.rows] : result.rows;
      setPage(parentId, {
        rows: nextRows,
        pageNumber: page.pageNumber,
        total: result.count,
        loaded: true,
        loading: false,
      });
      if (parentId) {
        const nextKnown = new Map(knownHasChildrenByParentId.value);
        nextKnown.set(parentId, result.count > 0);
        knownHasChildrenByParentId.value = nextKnown;
      }
      return result;
    } catch (error) {
      if (requestId !== syncRequestId) return undefined;
      setPage(parentId, { ...current, loading: false });
      handleSyncError(error);
      return undefined;
    } finally {
      if (parentId && requestId === syncRequestId) {
        const nextLoading = new Set(loadingNodeIds.value);
        nextLoading.delete(parentId);
        loadingNodeIds.value = nextLoading;
      }
    }
  })();
  pageLoadPromises.set(pageKey, task);
  void task.then(
    () => { if (pageLoadPromises.get(pageKey) === task) pageLoadPromises.delete(pageKey); },
    () => { if (pageLoadPromises.get(pageKey) === task) pageLoadPromises.delete(pageKey); },
  );
  return task;
};
const resetPages = () => {
  rootPage.value = { rows: [], pageNumber: 0, total: 0, loaded: false, loading: false };
  childPages.value = new Map();
  knownHasChildrenByParentId.value = new Map();
  loadingNodeIds.value = new Set();
  pageLoadPromises.clear();
  expandedIds.value = new Set();
  totalCount.value = 0;
};
const handleSyncError = (error: unknown) => {
  console.error(error);
  if (props.active) {
    ElMessage.error(i18next.t("HierarchyView.loadFailed"));
  }
};
const syncTableStructure = async () => {
  mainTableColumnsReady.value = false;
  const allColumns = (tableRef.value?.getAllColumns?.() || [])
    .filter(column => column.subType !== "subForm" && !column.isSubColumn);
  if (!allColumns.length) return;
  const currentForm = await tableRef.value?.getCurrentForm?.();
  if (!currentForm) return;
  const editorHiddenColumnSet = new Set(editorTableMeta.value.hiddenColumns || []);
  const mainTableFieldUIDSet = new Set(mainTableFieldUIDs.value);
  relatedFieldUIDs.value = tableRef.value?.getRelatedCurrentTableFieldUIDs?.() || [];
  mainTableColumns.value = allColumns
    .filter(column => mainTableFieldUIDSet.has(column.uid) && !editorHiddenColumnSet.has(column.uid));
  filterWidget.value = currentForm;
  mainTableColumnsReady.value = true;
};
const syncRows = async () => {
  if (!props.active || !isConfigured.value) {
    hasPendingRefresh = true;
    return;
  }
  const requestId = ++syncRequestId;
  initialLoading.value = true;
  try {
    rowKey.value = tableRef.value?.getRowKey?.() || '';
    resetPages();
    const rootResult = await loadPage(undefined, false);
    if (requestId !== syncRequestId) return;
    if (!rootResult) {
      hasPendingRefresh = true;
      return;
    }
    const totalResult = await queryPage(1);
    totalCount.value = totalResult.count;
    syncVisibleFirstColumn();
    await syncTableStructure();
  } catch (error) {
    if (requestId === syncRequestId) {
      hasPendingRefresh = true;
      handleSyncError(error);
    }
  } finally {
    if (requestId === syncRequestId) initialLoading.value = false;
  }
};
const scheduleSyncRows = () => {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = undefined;
    void syncRows();
  }, 0);
};
const handleScroll = () => {
  if (bulkExpanding.value) return;
  const state = tableRef.value?.getVirtualState?.();
  const visibleIndexes = state?.visibleRowIndexes || [];
  const firstIndex = visibleIndexes[0];
  const lastIndex = visibleIndexes[visibleIndexes.length - 1];
  if (firstIndex === undefined || lastIndex === undefined) return;
  if (!flattenedNodes.value[lastIndex]) return;
  const candidates: Array<{ parentId?: string; depth: number; branchEnd: number }> = [];
  if (lastIndex >= flattenedNodes.value.length - 5 && hasMore(rootPage.value)) {
    candidates.push({ depth: -1, branchEnd: flattenedNodes.value.length - 1 });
  }
  flattenedNodes.value.forEach((node, index) => {
    if (!node.hasChildren || !expandedIds.value.has(node.id)) return;
    const childPage = getPage(node.rowId);
    if (!childPage?.loaded || !hasMore(childPage)) return;
    let branchEnd = index;
    while (
      branchEnd + 1 < flattenedNodes.value.length
      && flattenedNodes.value[branchEnd + 1].depth > node.depth
    ) branchEnd += 1;
    if (firstIndex <= branchEnd && lastIndex >= branchEnd - 5) {
      candidates.push({ parentId: node.rowId, depth: node.depth, branchEnd });
    }
  });
  candidates.sort((a, b) => (
    b.depth - a.depth
    || Math.abs(lastIndex - a.branchEnd) - Math.abs(lastIndex - b.branchEnd)
  ));
  if (candidates[0]) void loadPage(candidates[0].parentId);
};
const bindScroller = () => {
  if (scroller && scrollListener) scroller.removeEventListener('scroll', scrollListener);
  scroller = tableRef.value?.getScroller?.() || null;
  scrollListener = () => handleScroll();
  scroller?.addEventListener('scroll', scrollListener, { passive: true });
};
const syncInitialRows = async () => {
  await nextTick();
  await refreshData();
};
const toggle = async (id: string) => {
  if (!id) return;
  const node = flattenedNodeMap.value.get(id);
  if (!node) return;
  const next = new Set(expandedIds.value);
  if (next.has(id)) {
    next.delete(id);
  } else {
    const page = getPage(node.rowId);
    if (page.loaded || await loadPage(node.rowId)) next.add(id);
  }
  expandedIds.value = next;
};
const collapseAll = () => {
  cancelBulkExpansion();
  expandedIds.value = new Set();
};
const expandAll = async () => {
  if (!canExpandAll.value || bulkExpanding.value) return;
  const requestId = ++bulkExpansionRequestId;
  bulkExpanding.value = true;
  try {
    while (requestId === bulkExpansionRequestId && hasMore(rootPage.value)) {
      if (!await loadPage(undefined) || requestId !== bulkExpansionRequestId) return;
    }
    const queue = [...rootPage.value.rows.map(getRowId)];
    const visitedRowIds = new Set<string>();
    for (let index = 0; index < queue.length && requestId === bulkExpansionRequestId; index += 1) {
      const parentId = queue[index];
      if (!parentId || visitedRowIds.has(parentId)) continue;
      visitedRowIds.add(parentId);
      let shouldLoad = true;
      while (shouldLoad && requestId === bulkExpansionRequestId) {
        const before = getPage(parentId)?.pageNumber || 0;
        if (!await loadPage(parentId) || requestId !== bulkExpansionRequestId) break;
        const page = getPage(parentId);
        shouldLoad = page.pageNumber !== before && hasMore(page);
      }
      (getPage(parentId)?.rows || []).forEach(row => queue.push(getRowId(row)));
    }
    if (requestId !== bulkExpansionRequestId) return;
    const expansionTree = materializeHierarchyTree(hierarchyIndex.value, {
      maxNodeCount: Number.POSITIVE_INFINITY,
      occurrenceRegistry,
    });
    expandedIds.value = new Set(collectHierarchyExpandedIds(expansionTree).expandedIds);
  } finally {
    if (requestId === bulkExpansionRequestId) bulkExpanding.value = false;
  }
};
const expandToDepth = async () => {
  if (bulkExpanding.value) return;
  const requestId = ++bulkExpansionRequestId;
  bulkExpanding.value = true;
  try {
    while (requestId === bulkExpansionRequestId && hasMore(rootPage.value)) {
      if (!await loadPage(undefined) || requestId !== bulkExpansionRequestId) return;
    }
    let current = [...rootPage.value.rows.map(getRowId)];
    const visitedRowIds = new Set<string>();
    for (let depth = 0; depth < expandDepth.value && current.length && requestId === bulkExpansionRequestId; depth += 1) {
      const next: string[] = [];
      for (const parentId of current) {
        if (requestId !== bulkExpansionRequestId) return;
        if (!parentId || visitedRowIds.has(parentId)) continue;
        visitedRowIds.add(parentId);
        const parentPage = getPage(parentId);
        if (!parentPage.loaded && (!await loadPage(parentId, false) || requestId !== bulkExpansionRequestId)) continue;
        let page = getPage(parentId);
        while (hasMore(page) && requestId === bulkExpansionRequestId) {
          if (!await loadPage(parentId) || requestId !== bulkExpansionRequestId) break;
          page = getPage(parentId);
        }
        (page?.rows || []).forEach(row => next.push(getRowId(row)));
      }
      current = next;
    }
    if (requestId !== bulkExpansionRequestId) return;
    const expansionTree = materializeHierarchyTree(hierarchyIndex.value, {
      maxDepth: expandDepth.value,
      maxNodeCount: Number.POSITIVE_INFINITY,
      occurrenceRegistry,
    });
    expandedIds.value = new Set(collectHierarchyExpandedIds(expansionTree, {
      maxDepth: expandDepth.value,
    }).expandedIds);
  } finally {
    if (requestId === bulkExpansionRequestId) bulkExpanding.value = false;
  }
};
const getNode = (row: Record<string, unknown>) => {
  const nodeId = (row as Record<PropertyKey, unknown>)[HIERARCHY_NODE_ID];
  if (typeof nodeId === 'string') {
    return flattenedNodeMap.value.get(nodeId);
  }
  const id = rowKey.value ? row[rowKey.value] : row._uuid ?? row._id ?? row.id;
  return flattenedNodeByRowId.value.get(String(id || ''));
};
const getNodeDepth = (row: Record<string, unknown>) => getNode(row)?.depth || 0;
const getHierarchyRowKey = (row: Record<string, unknown>) => {
  const nodeId = row[HIERARCHY_NODE_ID];
  return typeof nodeId === 'string' ? nodeId : String(row[rowKey.value] || '');
};
const refreshData = async () => {
  cancelBulkExpansion();
  clearSyncTimer();
  hasPendingRefresh = true;
  if (!props.active) return;
  hasPendingRefresh = false;
  await syncTableStructure();
  if (!isConfigured.value) {
    hasPendingRefresh = true;
    return;
  }
  await syncRows();
};
const handleSubmitted = async () => {
  await refreshData();
  emit('submitted');
  emit('dataMutated');
};
const handleDataMutated = async () => {
  await refreshData();
  emit('dataMutated');
};
const handleHierarchyTableViewMetaChange = async (meta: FormTableViewMeta) => {
  if (!nocode.value || !props.currentTOC || !table.value) return;
  if (!checkNocodeSyncBeforeRequest(nocodeSignIsLatest)) return;
  const tableId = table.value.uid;
  const liveViews = nocode.value.body.views?.[tableId] || [];
  const views = cloneDeep(liveViews);
  const index = views.findIndex(view => view.uid === props.currentTOC?.uid);
  const liveIndex = liveViews.findIndex(view => view.uid === props.currentTOC?.uid);
  if (index < 0 || liveIndex < 0) return;
  const previousView = cloneDeep(views[index]);
  const inheritedHiddenColumns = new Set(hierarchyPreHiddenColumns.value);
  const inheritedSortFields = new Set(mergeHierarchySortFields(
    editorTableMeta.value.sort,
    hierarchyViewSortFields.value,
  ).map(item => item.field));
  const nextMeta = sanitizeHierarchyHeaderMeta(meta);
  nextMeta.hiddenColumns = (nextMeta.hiddenColumns || [])
    .filter(uid => !inheritedHiddenColumns.has(uid));
  nextMeta.sort = (nextMeta.sort || [])
    .filter(item => !inheritedSortFields.has(item.field));
  views[index].tableViewMeta = nextMeta;
  liveViews[liveIndex].tableViewMeta = cloneDeep(nextMeta);
  await enqueueNocodeTocSave(
    getNocodeTocSaveQueueKey(nocode.value.meta.id),
    nocode.value.body.sign,
    async (sign) => {
      try {
        const { headers } = await axios.post(
          "/project/save-nocode-toc",
          { nocodeId: nocode.value.meta.id, tableId, data: cloneDeep(views) },
          { headers: { "x-sign": sign } },
        );
        const nextSign = Array.isArray(headers?.["x-sign"])
          ? headers["x-sign"][0]
          : headers?.["x-sign"];
        if (nextSign) nocode.value.body.sign = nextSign;
        return { value: undefined, sign: nextSign };
      } catch (error) {
        const latestViews = nocode.value.body.views?.[tableId] || [];
        const latestIndex = latestViews.findIndex(view => view.uid === props.currentTOC?.uid);
        let didRollback = false;
        if (latestIndex >= 0 && isEqual(latestViews[latestIndex], views[index])) {
          latestViews[latestIndex].tableViewMeta = cloneDeep(previousView.tableViewMeta);
          didRollback = true;
        }
        if (didRollback) {
          await nextTick();
          await refreshData();
        }
        if (handleNocodeSyncConflictError(error, nocodeSignIsLatest)) {
          return { value: undefined, abort: true };
        }
        ElMessage.error(error instanceof Error ? error.message : i18next.t("HierarchyView.updateFailed"));
        return { value: undefined };
      }
    },
  );
};

onBeforeUnmount(() => {
  cancelBulkExpansion();
  syncRequestId += 1;
  clearSyncTimer();
  if (scroller && scrollListener) scroller.removeEventListener('scroll', scrollListener);
});
onMounted(() => {
  void syncInitialRows().then(bindScroller).catch(handleSyncError);
});
watch(
  () => [
    props.currentTOC?.uid,
    props.currentTOC?.hierarchyConfig?.parentFieldUID,
    JSON.stringify(props.currentTOC?.hierarchyConfig?.sort || []),
    JSON.stringify(props.currentTOC?.viewFilterRules || {}),
  ] as const,
  () => {
    cancelBulkExpansion();
    clearSyncTimer();
    syncRequestId += 1;
    hasPendingRefresh = true;
    resetPages();
    scheduleSyncRows();
  },
);
watch(
  () => [props.active, isConfigured.value] as const,
  ([active, configured]) => {
    if (!active) cancelBulkExpansion();
    if (active && configured && hasPendingRefresh) {
      void refreshData().then(bindScroller);
    }
  },
  { flush: 'post' },
);
defineExpose({ refreshData });
</script>

<style scoped lang="scss">
.hierarchy-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 16px;
}
.hierarchy-data-table {
  flex: 1;
  min-height: 0;

  :deep(.nocode-virtual-table__cell-prefix-wrap) {
    position: relative;
    align-items: flex-start;
    width: 100%;
    flex: 1;
  }

  :deep(.virtual-table__cell:has(.nocode-virtual-table__cell-prefix-wrap)) {
    border-bottom-color: transparent;
  }

  :deep(.virtual-table__cell:has(.hierarchy-cell-divider--last)) {
    border-bottom-color: #ebeef5;
  }
}
.hierarchy-data-table--hidden {
  display: none;
}
.hierarchy-pagination-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}
.hierarchy-pagination-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;

  .el-button {
    height: 32px;
    padding: 0 8px;
    border-radius: 4px;
    margin: 0;
    color: var(--el-text-color-regular);
  }
}
.hierarchy-action-content {
  display: inline-flex;
  align-items: center;
  gap: 4px;

  span {
    margin: 0;
  }
}
.hierarchy-pagination-divider {
  width: 1px;
  height: 16px;
  flex: 0 0 1px;
  background: var(--el-border-color-lighter);
}
.hierarchy-depth {
  width: 160px;

  :deep(.el-select__wrapper) {
    border-radius: 4px;
  }
}
.hierarchy-total {
  flex: 0 0 auto;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  white-space: nowrap;
}
.hierarchy-cell-prefix {
  position: relative;
  display: flex;
  align-items: center;
  align-self: stretch;
  flex: 0 0 auto;
  min-height: 100%;
}
.hierarchy-cell-prefix--small {
  align-self: center;
  min-height: 24px;
}
.hierarchy-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 0;
  border-left: 1px dotted #C9CDD4;
  pointer-events: none;
}
.hierarchy-guide--expanded {
  top: calc(50% + 8px);
  bottom: 0;
}
.hierarchy-cell-divider {
  position: absolute;
  right: -12px;
  bottom: 0;
  z-index: 0;
  height: 1px;
  background: #ebeef5;
  pointer-events: none;
}
.hierarchy-cell-divider--last {
  display: none;
}
.hierarchy-toggle,
.hierarchy-toggle-placeholder {
  position: relative;
  z-index: 1;
  width: 24px;
  flex: 0 0 24px;
}
.hierarchy-toggle {
  color: #4E5969;
}
</style>
