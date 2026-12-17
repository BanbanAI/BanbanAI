<template>
  <view-drawer-panel
    @close="close"
    @cancel="close"
    @confirm="save"
  >
    <div class="hierarchy-setting-panel">
      <div class="hierarchy-setting-name">
        <div class="hierarchy-setting-label">{{ $t('HierarchySettingPanel.viewName') }}</div>
        <el-input v-model="name" />
      </div>
      <div class="hierarchy-setting-main">
        <vn-stack v-model="activeMenu">
          <div class="tabs">
            <vn-stack-tab
              v-for="item in settingMenus"
              :key="item.name"
              class="tab-item"
              :class="{ active: activeMenu === item.name }"
              :name="item.name"
              @click="activeMenu = item.name"
            >
              {{ item.label }}
            </vn-stack-tab>
          </div>
          <vn-stack-layer
            v-for="item in settingMenus"
            :key="item.name"
            :name="item.name"
            :class="['layer-item', `layer-item-${item.name}`]"
          >
            <el-form v-if="item.name === 'basic'" class="hierarchy-basic-form" label-position="top">
            <el-form-item :label="$t('HierarchySettingPanel.parentField')" required>
              <el-select v-model="draft.parentFieldUID">
                <el-option
                  v-for="field in relationFields"
                  :key="field.uid"
                  :label="field.alias || field.uid"
                  :value="field.uid"
                />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('HierarchySettingPanel.rowHeight')">
              <el-segmented
                v-model="draft.rowHeight"
                class="hierarchy-segmented"
                :options="[
                  { label: $t('HierarchySettingPanel.small'), value: FormTableRowHeight.SMALL },
                  { label: $t('HierarchySettingPanel.medium'), value: FormTableRowHeight.MEDIUM },
                  { label: $t('HierarchySettingPanel.large'), value: FormTableRowHeight.LARGE },
                ]"
              />
            </el-form-item>
            <el-form-item :label="$t('HierarchySettingPanel.sort')">
              <div class="hierarchy-sort-list">
                <field-selector :options="sortOptions" :teleported="false" @select="addSortField">
                  {{ $t('HierarchySettingPanel.addSort') }}
                </field-selector>
                <vue-draggable
                  v-model="sortFields"
                  item-key="field"
                  handle=".drag"
                  animation="500"
                  class="hierarchy-sort-rule-list"
                >
                  <template #item="{ element: sortField, index }">
                    <div class="hierarchy-sort-item">
                      <el-icon class="drag" :size="16"><i-table-sort-drag /></el-icon>
                      <div class="hierarchy-sort-item-content">
                        <div class="hierarchy-sort-field-row">
                          <el-select v-model="sortField.field" class="hierarchy-sort-field-select">
                            <el-option
                              v-for="option in getSortFieldOptions(sortField.field)"
                              :key="option.value"
                              :label="option.label"
                              :value="option.value"
                              :disabled="option.disabled"
                            />
                          </el-select>
                          <el-button link @click.stop="sortFields.splice(index, 1)">
                            <el-icon :size="16"><i-ep-delete /></el-icon>
                          </el-button>
                        </div>
                        <el-segmented
                          v-model="sortField.value"
                          class="hierarchy-segmented hierarchy-sort-type"
                          :options="[
                            { label: $t('HierarchySettingPanel.asc'), value: SortType.ASC },
                            { label: $t('HierarchySettingPanel.desc'), value: SortType.DESC },
                          ]"
                        />
                      </div>
                    </div>
                  </template>
                </vue-draggable>
                <div v-if="sortFields.length" class="hierarchy-sort-footer">
                  <el-button @click="sortFields = []">{{ $t('HierarchySettingPanel.clearSort') }}</el-button>
                </div>
              </div>
            </el-form-item>
            </el-form>
            <fields-drag-display-setting
              v-else-if="item.name === 'field'"
              :ref="setFieldSettingRef"
              :tableUid="table.uid"
              :columns="fieldColumns"
              :allowReorder="false"
            />
            <data-management-filter-setting
              v-else-if="item.name === 'filter' && filterWidget"
              :ref="setFilterSettingRef"
              :tableUid="table.uid"
              :columns="filterColumns"
              :widget="filterWidget"
            />
          </vn-stack-layer>
        </vn-stack>
      </div>
    </div>
  </view-drawer-panel>
</template>
<script lang="ts" setup>
import { computed, inject, nextTick, onUnmounted, ref, watch, type PropType, type Ref } from "vue";
import { cloneDeep, isEqual } from "lodash";
import axios from "axios";
import i18next from "i18next";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  FormTableRowHeight,
  FormSortField,
  FilterRule,
  LogicalOperator,
  type HierarchyViewConfig,
  type Nocode,
  type ViewSetting,
} from "@common/types/nocode";
import type { Column } from "../../../../components/global/table/table";
import { SortType } from "../../../../components/global/table/types";
import DataManagementFilterSetting from "../../../../components/global/table/components/DataManagementFilterSetting.vue";
import FieldsDragDisplaySetting from "../../../../components/global/table/components/FieldsDragDisplaySetting.vue";
import { isAutoComputeColumn, isColumnSortDisabled } from "../../../../components/global/table/column-capability";
import VueDraggable from "vuedraggable";
import {
  NOCODE,
  NOCODE_SIGN_IS_LATEST,
  VIEW_ACTIVE_UID,
  VIEW_SETTING_DRAWER_CLOSE_GUARD,
  VIEW_SETTING_DRAWER_PANEL_STATE,
  VIEW_SETTING_DRAWER_REF,
} from "@renderer/types";
import {
  enqueueNocodeTocSave,
  getNocodeTocSaveQueueKey,
} from "../../main/nocodeTocSave";
import { FieldUID, TableUID } from "@common/types/project";
import { checkNocodeSyncBeforeRequest, handleNocodeSyncConflictError } from "@renderer/utils/nocodeSyncMessage";
import { normalizeHierarchyFieldSetting } from "../../../editor/form/hierarchy/hierarchyView";
import { AbstractForm } from "@renderer/b2/controllers/form";

type FieldSettingExpose = {
  initValue: (hiddenColumnIds?: FieldUID[]) => void;
  getValue: () => {
    hiddenColumnIds: FieldUID[];
  };
};
const props = defineProps({
  table: {
    type: Object as PropType<{
      uid: TableUID;
      fields?: Array<{
        uid: string;
        alias?: string;
        type?: string;
        meta?: { extra?: { widgetType?: string; relatedDataMode?: string; relatedTableUID?: unknown } };
      }>;
    }>,
    required: true,
  },
  currentView: Object as PropType<ViewSetting>,
  relatedFieldUIDs: { type: Array as PropType<string[]>, default: () => [] },
  displayColumns: { type: Array as PropType<Column[]>, default: () => [] },
  displayColumnsReady: Boolean,
  filterColumns: { type: Array as PropType<Column[]>, default: () => [] },
  filterWidget: Object as PropType<AbstractForm>,
});
const nocode = inject<Ref<Nocode>>(NOCODE);
const nocodeSignIsLatest = inject(NOCODE_SIGN_IS_LATEST, null);
const active = inject<Ref<string>>(VIEW_ACTIVE_UID, ref(""));
const drawer = inject<Ref<{ hide?: () => void }>>(VIEW_SETTING_DRAWER_REF);
const drawerCloseGuard = inject<Ref<(() => Promise<boolean>) | null>>(VIEW_SETTING_DRAWER_CLOSE_GUARD, ref(null));
const drawerPanelState = inject(VIEW_SETTING_DRAWER_PANEL_STATE, ref({
  visible: false,
  activeMenu: null,
  actionDetailVisible: false,
}));
const draft = ref<HierarchyViewConfig>({
  displayFieldUIDs: [],
  rowHeight: FormTableRowHeight.MEDIUM,
});
const name = ref("");
const sortFields = ref<FormSortField[]>([]);
const originName = ref("");
const originDraft = ref<HierarchyViewConfig>({ displayFieldUIDs: [] });
const originHiddenColumns = ref<FieldUID[]>([]);
const originManagedHiddenColumns = ref<FieldUID[]>([]);
const originFilterRules = ref<FilterRule>({ logic: LogicalOperator.AND, conditions: [] });
const saving = ref(false);
const fieldSettingRef = ref<FieldSettingExpose>();
const fieldColumns = ref<Column[]>([]);
const filterSettingRef = ref<{
  initValue: (filterRules?: FilterRule) => void;
  getValue: () => FilterRule;
}>();
const initializedViewUID = ref<string>();
const displayFields = computed(() => props.displayColumnsReady ? props.displayColumns : []);
const fieldUIDSet = computed(() => new Set(displayFields.value.map(field => field.uid)));
const sortableFields = computed(() => displayFields.value.filter(field =>
  !isColumnSortDisabled(field) && !isAutoComputeColumn(field),
));
const sortableFieldUIDSet = computed(() => new Set(sortableFields.value.map(field => field.uid)));
const relationFields = computed(() =>
  (props.table.fields || []).filter(field => props.relatedFieldUIDs.includes(field.uid)),
);
const relationFieldUIDSet = computed(() => new Set(relationFields.value.map(field => field.uid)));
const sortOptions = computed(() => sortableFields.value.map((field) => ({
  label: field.alias || field.uid,
  value: field.uid,
  disabled: sortFields.value.some(sort => sort.field === field.uid),
})));
const getSortFieldOptions = (currentField: FieldUID) => sortOptions.value.map(option => ({
  ...option,
  disabled: option.value === currentField ? false : option.disabled,
}));
const settingMenus = [
  {
    name: "basic",
    get label() { return i18next.t("HierarchySettingPanel.basicConfig"); },
  },
  {
    name: "field",
    get label() { return i18next.t("HierarchySettingPanel.fieldManagement"); },
  },
  {
    name: "filter",
    get label() { return i18next.t("HierarchySettingPanel.filter"); },
  },
];
const getStoredActiveMenu = () => {
  const storedMenu = drawerPanelState.value.activeMenu;
  return settingMenus.some(item => item.name === storedMenu) ? storedMenu : "basic";
};
const activeMenu = ref(getStoredActiveMenu());
const syncDrawerPanelState = () => {
  if (!isCurrent.value) {
    drawerPanelState.value.activeMenu = null;
    drawerPanelState.value.actionDetailVisible = false;
    return;
  }
  drawerPanelState.value.activeMenu = activeMenu.value;
  drawerPanelState.value.actionDetailVisible = false;
};
const setFieldSettingRef = (value: FieldSettingExpose | null) => {
  if (value) fieldSettingRef.value = value;
};
const setFilterSettingRef = (value: typeof filterSettingRef.value | null) => {
  if (value) filterSettingRef.value = value;
};
const initFieldSetting = async (hiddenColumnIds: FieldUID[] = []) => {
  const normalizedSetting = normalizeHierarchyFieldSetting(
    displayFields.value,
    hiddenColumnIds,
  );
  fieldColumns.value = [...displayFields.value];
  await nextTick();
  fieldSettingRef.value?.initValue(normalizedSetting.hiddenColumns);
  return normalizedSetting;
};
const getFieldSettingValue = () => {
  const fieldSetting = fieldSettingRef.value?.getValue();
  return normalizeHierarchyFieldSetting(
    displayFields.value,
    fieldSetting?.hiddenColumnIds || originHiddenColumns.value,
  );
};
const syncOriginManagedFieldSetting = () => {
  const fieldSetting = getFieldSettingValue();
  originManagedHiddenColumns.value = [...fieldSetting.hiddenColumns];
};
const sanitizeFilterRules = (filterRules?: FilterRule): FilterRule => ({
  logic: filterRules?.logic || LogicalOperator.AND,
  conditions: cloneDeep(filterRules?.conditions || [])
    .filter(condition => fieldUIDSet.value.has(condition.uid)),
});
const initFilterRules = () => {
  filterSettingRef.value?.initValue(originFilterRules.value);
};
const initDraft = () => {
  if (
    active.value !== props.currentView?.uid ||
    props.currentView?.type !== "hierarchy" ||
    !props.displayColumnsReady
  ) return;
  const nextDraft = cloneDeep(
    props.currentView.hierarchyConfig || {
      displayFieldUIDs: [],
      rowHeight: FormTableRowHeight.MEDIUM,
    },
  );
  nextDraft.sort = (nextDraft.sort || [])
    .filter(item => !props.displayColumnsReady || sortableFieldUIDSet.value.has(item.field));
  const nextHiddenColumns = Array.isArray(props.currentView.hiddenColumns)
    ? props.currentView.hiddenColumns.filter(uid => fieldUIDSet.value.has(uid))
    : displayFields.value
      .filter(field => !nextDraft.displayFieldUIDs.includes(field.uid))
      .map(field => field.uid);
  draft.value = nextDraft;
  name.value = props.currentView.name || i18next.t("HierarchySettingPanel.defaultViewName");
  sortFields.value = cloneDeep(nextDraft.sort || []);
  originName.value = name.value;
  originDraft.value = cloneDeep(nextDraft);
  originHiddenColumns.value = nextHiddenColumns;
  originFilterRules.value = props.displayColumnsReady
    ? sanitizeFilterRules(props.currentView.viewFilterRules)
    : cloneDeep(props.currentView.viewFilterRules || { logic: LogicalOperator.AND, conditions: [] });
  void initFieldSetting(originHiddenColumns.value)
    .then(syncOriginManagedFieldSetting);
  void nextTick(initFilterRules);
  initializedViewUID.value = props.currentView.uid;
};
const isCurrent = computed(() =>
  active.value === props.currentView?.uid && props.currentView?.type === "hierarchy",
);
const syncDraftStructure = () => {
  if (!isCurrent.value || !props.displayColumnsReady) return;
  const currentFieldSetting = getFieldSettingValue();
  const originFieldSetting = normalizeHierarchyFieldSetting(
    displayFields.value,
    originHiddenColumns.value,
  );
  const currentFilterRules = sanitizeFilterRules(
    filterSettingRef.value?.getValue() || originFilterRules.value,
  );
  const nextSortFields = sortFields.value
    .filter(item => sortableFieldUIDSet.value.has(item.field));
  const nextOriginSortFields = (originDraft.value.sort || [])
    .filter(item => sortableFieldUIDSet.value.has(item.field));

  draft.value = {
    ...draft.value,
    displayFieldUIDs: currentFieldSetting.displayFieldUIDs,
    sort: cloneDeep(nextSortFields),
  };
  sortFields.value = nextSortFields;
  originDraft.value = {
    ...originDraft.value,
    displayFieldUIDs: originFieldSetting.displayFieldUIDs,
    sort: nextOriginSortFields,
  };
  originHiddenColumns.value = originFieldSetting.hiddenColumns;
  originManagedHiddenColumns.value = [...originFieldSetting.hiddenColumns];
  originFilterRules.value = sanitizeFilterRules(originFilterRules.value);
  void initFieldSetting(currentFieldSetting.hiddenColumns);
  void nextTick(() => filterSettingRef.value?.initValue(currentFilterRules));
};
watch(
  () => [
    active.value,
    props.currentView?.uid,
    props.currentView?.type,
    drawerPanelState.value.visible,
    props.filterWidget,
    props.displayColumns,
    props.displayColumnsReady,
  ] as const,
  (value, oldValue) => {
    const [
      activeViewUID,
      currentViewUID,
      currentViewType,
      visible,
      filterWidget,
      displayColumns,
      displayColumnsReady,
    ] = value;
    const [
      oldActiveViewUID,
      oldCurrentViewUID,
      oldCurrentViewType,
      oldVisible,
      oldFilterWidget,
      oldDisplayColumns,
      oldDisplayColumnsReady,
    ] = oldValue || [];
    const wasCurrent = oldActiveViewUID === oldCurrentViewUID && oldCurrentViewType === "hierarchy";
    const current = activeViewUID === currentViewUID && currentViewType === "hierarchy";
    if (!current) {
      initializedViewUID.value = undefined;
      return;
    }
    if (!wasCurrent || oldCurrentViewUID !== currentViewUID || (visible && oldVisible === false)) {
      initializedViewUID.value = undefined;
    }
    if (!displayColumnsReady) return;
    if (initializedViewUID.value !== currentViewUID) {
      initDraft();
      return;
    }
    if (
      !oldDisplayColumnsReady ||
      oldFilterWidget !== filterWidget ||
      oldDisplayColumns !== displayColumns
    ) syncDraftStructure();
  },
  { immediate: true },
);
watch(() => drawerPanelState.value.visible, (visible) => {
  if (visible) activeMenu.value = getStoredActiveMenu();
});
const getDraftConfig = (): HierarchyViewConfig => ({
  ...cloneDeep(draft.value),
  sort: cloneDeep(sortFields.value),
});
const hasUnsavedChanges = () => {
  const filterRules = props.displayColumnsReady
    ? filterSettingRef.value?.getValue() || originFilterRules.value
    : originFilterRules.value;
  const fieldSetting = props.displayColumnsReady
    ? getFieldSettingValue()
    : { hiddenColumns: originManagedHiddenColumns.value };
  return name.value !== originName.value
    || !isEqual(getDraftConfig(), originDraft.value)
    || !isEqual(fieldSetting.hiddenColumns, originManagedHiddenColumns.value)
    || !isEqual(filterRules, originFilterRules.value);
};
const confirmCloseIfNeeded = async () => {
  if (!isCurrent.value || !hasUnsavedChanges()) return true;
  try {
    await ElMessageBox.confirm(
      i18next.t("HierarchySettingPanel.unsavedMessage"),
      i18next.t("HierarchySettingPanel.unsavedTitle"),
      {
        distinguishCancelAndClose: true,
        confirmButtonText: i18next.t("HierarchySettingPanel.save"),
        cancelButtonText: i18next.t("HierarchySettingPanel.discard"),
        type: "warning",
      },
    );
    return await save();
  } catch (action) {
    if (action === "cancel") {
      initDraft();
      return true;
    }
    return false;
  }
};
const close = async () => {
  if (!await confirmCloseIfNeeded()) return;
  drawer?.value?.hide?.();
};
const addSortField = (option: { value: FieldUID }) => {
  if (sortFields.value.length >= 5) {
    ElMessage.warning(i18next.t("HierarchySettingPanel.mostFive"));
    return;
  }
  if (sortFields.value.some(item => item.field === option.value)) return;
  sortFields.value.push({ field: option.value, value: SortType.ASC });
};
async function save(): Promise<boolean> {
  if (!nocode.value || !props.currentView) return false;
  if (!props.displayColumnsReady) {
    ElMessage.error(i18next.t("HierarchySettingPanel.fieldsNotReady"));
    return false;
  }
  if (!draft.value.parentFieldUID || !relationFieldUIDSet.value.has(draft.value.parentFieldUID)) {
    ElMessage.error(i18next.t("HierarchySettingPanel.parentRequired"));
    return false;
  }
  if (!checkNocodeSyncBeforeRequest(nocodeSignIsLatest)) return false;
  saving.value = true;
  try {
    const tableId = props.table.uid;
    const views = cloneDeep(nocode.value.body.views?.[tableId] || []);
    const index = views.findIndex((view) => view.uid === props.currentView?.uid);
    if (index < 0) return false;
    const previousView = cloneDeep(views[index]);
    const attemptedName = name.value;
    const attemptedDraft = cloneDeep(draft.value);
    const attemptedSortFields = cloneDeep(sortFields.value);
    const attemptedFieldSetting = getFieldSettingValue();
    const attemptedFilterRules = sanitizeFilterRules(
      filterSettingRef.value?.getValue() || views[index].viewFilterRules,
    );
    views[index].name =
      name.value.trim() || i18next.t("HierarchySettingPanel.defaultViewName");
    const nextSortFields = sortFields.value.filter(item => sortableFieldUIDSet.value.has(item.field));
    views[index].hierarchyConfig = {
      ...cloneDeep(draft.value),
      displayFieldUIDs: attemptedFieldSetting.displayFieldUIDs,
      sort: nextSortFields,
    };
    views[index].hiddenColumns = attemptedFieldSetting.hiddenColumns;
    views[index].tableViewMeta = cloneDeep(views[index].tableViewMeta || {});
    views[index].viewFilterRules = attemptedFilterRules;
    Object.assign(props.currentView, views[index]);
    nocode.value.body.views[tableId] = views;
    const saved = await enqueueNocodeTocSave(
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
          return { value: true, sign: nextSign };
        } catch (error) {
          const latestViews = nocode.value.body.views?.[tableId] || [];
          const latestIndex = latestViews.findIndex(view => view.uid === props.currentView?.uid);
          if (latestIndex >= 0 && isEqual(latestViews[latestIndex], views[index])) {
            latestViews[latestIndex] = previousView;
            Object.assign(props.currentView, previousView);
          }
          if (handleNocodeSyncConflictError(error, nocodeSignIsLatest)) {
            return { value: false, abort: true };
          }
          ElMessage.error(error instanceof Error ? error.message : i18next.t("HierarchySettingPanel.saveFailed"));
          return { value: false };
        }
      },
    );
    if (!saved) {
      await nextTick();
      name.value = attemptedName;
      draft.value = attemptedDraft;
      sortFields.value = attemptedSortFields;
      void initFieldSetting(attemptedFieldSetting.hiddenColumns);
      void nextTick(() => filterSettingRef.value?.initValue(attemptedFilterRules));
      return false;
    }
    drawer?.value?.hide?.();
    return true;
  } finally {
    saving.value = false;
  }
}

watch(activeMenu, syncDrawerPanelState, { immediate: true });
watch(isCurrent, (value) => {
  syncDrawerPanelState();
  if (value) {
    drawerCloseGuard.value = confirmCloseIfNeeded;
    return;
  }
  if (drawerCloseGuard.value === confirmCloseIfNeeded) {
    drawerCloseGuard.value = null;
  }
}, { immediate: true });
onUnmounted(() => {
  if (drawerCloseGuard.value === confirmCloseIfNeeded) {
    drawerCloseGuard.value = null;
  }
  if (drawerPanelState.value.activeMenu === activeMenu.value) {
    drawerPanelState.value.activeMenu = null;
    drawerPanelState.value.actionDetailVisible = false;
  }
});
</script>
<style lang="scss" scoped>
.hierarchy-setting-panel {
  display: flex;
  flex-direction: column;
  gap: 24px;
  height: 100%;
  min-height: 0;
  overflow: hidden;

  .hierarchy-setting-name {
    flex-shrink: 0;

    .hierarchy-setting-label {
      margin-bottom: 8px;
      color: var(--text-color-primary);
      font-size: 14px;
      line-height: 22px;
    }
  }

  .hierarchy-setting-main {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  :deep(.vn-stack) {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  :deep(.vn-stack-layer) {
    min-height: 0;
  }

  .tabs {
    display: flex;
    height: 36px;
    border-bottom: 1px solid #e5e6eb;
    gap: 24px;
    flex-shrink: 0;

    .tab-item {
      line-height: 36px;

      &:hover {
        cursor: pointer;
      }
    }

    .active {
      color: #0873ff;
      box-shadow: inset 0 -1px 0 #0873ff;
    }
  }

  .layer-item {
    padding-top: 16px;
    box-sizing: border-box;
    overflow-y: auto;
  }

  .hierarchy-basic-form {
    :deep(.el-form-item) {
      margin-bottom: 24px;
    }

    :deep(.el-form-item__label) {
      margin-bottom: 8px;
      line-height: 22px;
    }

    :deep(.el-select) {
      width: 100%;
    }
  }

  .layer-item-field,
  .layer-item-filter {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  .layer-item-filter {
    :deep(.dataManagement-filter-setting) {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
    }
  }
}

.hierarchy-segmented {
  width: 100%;
  --el-segmented-bg-color: #f2f3f5;
  --el-segmented-item-selected-bg-color: #ffffff;
  --el-segmented-item-selected-color: var(--text-color-primary);
}

.hierarchy-sort-list {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 8px;
}
.hierarchy-sort-rule-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.hierarchy-sort-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.hierarchy-sort-item-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.hierarchy-sort-field-row {
  display: flex;
  gap: 8px;
  min-width: 0;

  .hierarchy-sort-field-select {
    flex: 1;
    min-width: 0;
  }

  .el-button {
    flex: 0 0 24px;
    width: 24px;
    margin: 0;
  }
}
.hierarchy-sort-type {
  width: calc(100% - 32px);
}
.drag {
  flex: 0 0 auto;
  margin-top: 8px;
  cursor: move;
}
.hierarchy-sort-footer {
  display: flex;
  justify-content: flex-end;
}
</style>
