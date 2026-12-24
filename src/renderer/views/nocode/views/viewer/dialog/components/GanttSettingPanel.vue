<template>
  <view-drawer-panel
    @close="handleClose"
    @cancel="handleClose"
    @confirm="handleConfirm"
  >
    <div class="gantt-setting-panel">
      <div class="view-name-setting">
        <div class="setting-label">{{ $t('GanttSettingPanel.viewName') }}</div>
        <el-input v-model="viewName" />
      </div>

      <el-scrollbar class="gantt-setting-main">
        <div class="gantt-setting-content">
          <el-form :model="draft" label-position="top">
            <div class="setting-section display-field-section">
              <div class="setting-section-label">{{ $t('GanttSettingPanel.displayFields') }}</div>
              <field-selector
                class="setting-field-selector"
                :options="displayFieldSelectorOptions"
                :teleported="false"
                @select="addDisplayField($event.value)"
              >
                {{ $t('GanttSettingPanel.addDisplayField') }}
              </field-selector>

              <el-scrollbar
                v-if="displayFieldTree.length"
                class="selected-field-scrollbar"
                :max-height="320"
              >
                <template v-for="group in displayFieldTree" :key="group.uid">
                  <div class="selected-field-group">
                    <div class="selected-field-row">
                      <el-icon :size="16">
                        <component :is="getFieldIcon(group.root)" v-if="getFieldIcon(group.root)" />
                        <i-ven-field v-else />
                      </el-icon>
                      <span class="selected-field-label">{{ group.root.label }}</span>
                      <el-button
                        link
                        class="selected-field-remove"
                        :title="$t('GanttSettingPanel.removeDisplayField')"
                        @click="removeDisplayFieldGroup(group.uid)"
                      >
                        <el-icon><Delete /></el-icon>
                      </el-button>
                    </div>
                    <div v-if="group.children.length" class="selected-field-children">
                      <template v-for="field in group.children" :key="field.uid">
                        <div class="selected-field-row is-sub-field">
                          <el-icon :size="16">
                            <component :is="getFieldIcon(field)" v-if="getFieldIcon(field)" />
                            <i-ven-field v-else />
                          </el-icon>
                          <span class="selected-field-label">{{ field.label }}</span>
                          <el-button
                            link
                            class="selected-field-remove"
                            :title="$t('GanttSettingPanel.removeDisplayField')"
                            @click="removeDisplayField(field.uid)"
                          >
                            <el-icon><Delete /></el-icon>
                          </el-button>
                        </div>
                      </template>
                    </div>
                  </div>
                </template>
              </el-scrollbar>
            </div>

            <el-form-item :label="$t('GanttSettingPanel.startDate')" required>
              <el-select v-model="draft.startDateFieldUID" clearable :placeholder="$t('GanttSettingPanel.selectField')">
                <el-option v-for="field in dateFieldOptions" :key="field.uid" :label="field.pathLabel || field.label" :value="field.uid" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('GanttSettingPanel.endDate')" required>
              <el-select v-model="draft.endDateFieldUID" clearable :placeholder="$t('GanttSettingPanel.selectField')">
                <el-option v-for="field in dateFieldOptions" :key="field.uid" :label="field.pathLabel || field.label" :value="field.uid" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('GanttSettingPanel.progress')">
              <el-select v-model="draft.progressFieldUID" clearable :placeholder="$t('GanttSettingPanel.selectField')">
                <el-option v-for="field in numberFieldOptions" :key="field.uid" :label="field.pathLabel || field.label" :value="field.uid" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('GanttSettingPanel.taskBarLabel')">
              <el-select v-model="draft.labelFieldUID" clearable :placeholder="$t('GanttSettingPanel.selectField')">
                <el-option v-for="field in sourceFieldOptions" :key="field.uid" :label="field.pathLabel || field.label" :value="field.uid" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('GanttSettingPanel.defaultZoom')">
              <el-segmented v-model="draft.zoomLevel" :options="zoomOptions" />
            </el-form-item>
            <el-form-item :label="$t('GanttSettingPanel.colorStyle')">
              <el-select v-model="draft.colorMode">
                <el-option :label="$t('GanttSettingPanel.uniformColor')" value="uniform" />
                <el-option :label="$t('GanttSettingPanel.fieldColor')" value="field" />
              </el-select>
            </el-form-item>
            <el-form-item v-if="draft.colorMode === 'uniform'" class="color-picker-item">
              <el-color-picker v-model="draft.uniformColor" color-format="hex" />
            </el-form-item>
            <el-form-item v-else>
              <el-select v-model="draft.colorFieldUID" clearable :placeholder="$t('GanttSettingPanel.selectField')">
                <el-option v-for="field in colorFieldOptions" :key="field.uid" :label="field.pathLabel || field.label" :value="field.uid" />
              </el-select>
            </el-form-item>

            <el-form-item :label="$t('GanttSettingPanel.groupFields')">
              <div class="group-field-setting">
                <VueDraggable v-model="groupFieldUIDsModel" :item-key="getGroupFieldItemKey" handle=".group-field-drag">
                  <template #item="{ element, index }">
                    <div class="group-field-row">
                      <el-icon class="group-field-drag"><i-icon-park-outline-drag /></el-icon>
                      <div class="group-field-name">
                        <el-icon :size="16">
                          <component :is="getFieldIcon(getGroupFieldOption(element))" v-if="getFieldIcon(getGroupFieldOption(element))" />
                          <i-ven-field v-else />
                        </el-icon>
                        <span>{{ getGroupFieldOption(element)?.label || element }}</span>
                      </div>
                      <el-button link class="group-field-remove" :title="$t('GanttSettingPanel.removeGroupField')" @click="removeGroupField(index)">
                        <el-icon><Delete /></el-icon>
                      </el-button>
                    </div>
                  </template>
                </VueDraggable>
                <div @click.capture="handleGroupFieldSelectorClick">
                  <field-selector
                    class="setting-field-selector"
                    :options="availableGroupFieldSelectorOptions"
                    :teleported="false"
                    @select="addGroupField($event.value)"
                  >
                    {{ $t('GanttSettingPanel.addGroupField') }}
                  </field-selector>
                </div>
              </div>
            </el-form-item>
          </el-form>
        </div>
      </el-scrollbar>
    </div>
  </view-drawer-panel>
</template>

<script lang="ts" setup>
import { GanttViewConfig, GanttZoomLevel, Nocode, ViewSetting } from '@common/types/nocode';
import type { Field, FieldUID, TableUID } from '@common/types/project';
import { isBuiltinField } from '@common/utils';
import { NOCODE, NOCODE_SIGN_IS_LATEST, VIEW_ACTIVE_UID, VIEW_SETTING_DRAWER_CLOSE_GUARD, VIEW_SETTING_DRAWER_REF } from '@renderer/types';
import { checkNocodeSyncBeforeRequest, handleNocodeSyncConflictError } from '@renderer/utils/nocodeSyncMessage';
import { allFormFieldTypes } from '@renderer/b2/formFieldTypes';
import { equals } from '@common/utils/object';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Delete } from '@element-plus/icons-vue';
import i18next from 'i18next';
import { cloneDeep } from 'lodash';
import VueDraggable from 'vuedraggable';
import { computed, inject, onUnmounted, ref, type PropType, type Ref, watch } from 'vue';
import {
  GanttField,
  getGanttGroupFieldUIDs,
  getGanttHeaderHiddenFieldUIDs,
  isGanttColorField,
  isGanttDateTimeField,
  isGanttGroupField,
  normalizeGanttFields,
  resolveGanttConfigFieldSource,
  resolveGanttDisplayFieldChange,
  resolveGanttFieldSource,
  resolveGanttFieldsWithSubTables,
  resolveGanttTableViewMeta,
  validateGanttConfig,
} from '../../../editor/form/gantt/ganttView';
import { enqueueNocodeTocSave, getNocodeTocSaveQueueKey } from '../../main/nocodeTocSave';

type GanttSettingField = {
  uid: FieldUID;
  alias?: string;
  type?: string;
  options?: Record<string, unknown> & { type?: string };
  meta?: { name?: string; subType?: string; extra?: { widgetType?: string; subTableUID?: unknown } };
  subTableFields?: GanttSettingField[];
};

type GanttFieldOption = {
  uid: FieldUID;
  label: string;
  pathLabel?: string;
  type: string;
  options?: Record<string, unknown> & { type?: string };
  parentUID?: FieldUID;
};

type GanttFieldPickerGroup = {
  root: GanttFieldOption;
  children: GanttFieldOption[];
  options: GanttFieldOption[];
};

type GanttDisplayFieldGroup = {
  uid: FieldUID;
  root: GanttFieldOption;
  children: GanttFieldOption[];
  rootSelected: boolean;
};

type ViewDrawer = { hide?: () => void };
const props = defineProps({
  table: { type: Object as PropType<{ uid: TableUID; fields?: GanttSettingField[] }>, required: true },
  currentView: { type: Object as PropType<ViewSetting>, default: undefined },
  editorHiddenColumns: { type: Array as PropType<FieldUID[]>, default: undefined },
});
const nocode = inject<Ref<Nocode>>(NOCODE);
const activeTab = inject<Ref<string>>(VIEW_ACTIVE_UID, ref(''));
const drawerRef = inject<Ref<ViewDrawer | undefined>>(VIEW_SETTING_DRAWER_REF);
const viewSettingDrawerCloseGuard = inject(VIEW_SETTING_DRAWER_CLOSE_GUARD);
const nocodeSignIsLatest = inject(NOCODE_SIGN_IS_LATEST, null);
const defaultConfig = (): GanttViewConfig => ({ displayFieldUIDs: [], zoomLevel: 'week', colorMode: 'uniform', uniformColor: '#409EFF' });
const draft = ref<GanttViewConfig>(defaultConfig());
const originDraft = ref<GanttViewConfig>(defaultConfig());
const saving = ref(false);
const viewName = ref('');
const originViewName = ref('');
const previousDisplayFieldUIDs = ref<FieldUID[]>([]);
const displayFieldTree = ref<GanttDisplayFieldGroup[]>([]);

const zoomOptions = computed(() => (['day', 'week', 'month', 'quarter', 'year'] as GanttZoomLevel[]).map(value => ({
  value,
  label: i18next.t(`GanttSettingPanel.${value}`),
})));
const ganttSourceTables = computed(() => [
  ...(nocode.value?.body.formData?.tables || []),
  ...(nocode.value?.body.otherDataSources || []).flatMap(source => source.tables || []),
]);
const ganttSourceFields = computed<GanttSettingField[]>(() => resolveGanttFieldsWithSubTables(
  props.table.fields || [],
  ganttSourceTables.value,
) as GanttSettingField[]);
const ganttFields = computed<GanttField[]>(() => normalizeGanttFields(ganttSourceFields.value));

const allFieldOptions = computed<GanttFieldOption[]>(() => ganttSourceFields.value.flatMap((field) => {
  const label = field.alias || field.meta?.name || field.uid;
  if (field.subTableFields !== undefined) {
    return field.subTableFields.map(subField => ({
      uid: subField.uid,
      label: subField.alias || subField.meta?.name || subField.uid,
      pathLabel: `${label}.${subField.alias || subField.meta?.name || subField.uid}`,
      type: subField.meta?.extra?.widgetType || subField.type || '',
      options: subField.options,
      parentUID: field.uid,
    }));
  }
  return [{
    uid: field.uid,
    label,
    type: field.meta?.extra?.widgetType || field.type || '',
    options: field.options,
  }];
}));

const disabledFieldUIDs = computed<FieldUID[]>(() => {
  const disabled = new Set<FieldUID>(props.editorHiddenColumns || []);
  ganttSourceFields.value.forEach((field) => {
    if (isBuiltinField(field as Field)) disabled.add(field.uid);
    if (field.subTableFields?.length) {
      field.subTableFields.forEach((subField) => {
        if (disabled.has(field.uid) || isBuiltinField(subField as Field)) disabled.add(subField.uid);
      });
      if (field.subTableFields.every(subField => disabled.has(subField.uid))) disabled.add(field.uid);
    }
  });
  return Array.from(disabled);
});
const selectableFieldOptions = computed(() => {
  const disabled = new Set(disabledFieldUIDs.value);
  return allFieldOptions.value.filter(field => !disabled.has(field.uid));
});

const fieldTypeIconMap = new Map(
  allFormFieldTypes.flatMap(group => group.children).map(field => [field.type, field.icon]),
);
const getFieldIcon = (field?: GanttFieldOption) => (
  field?.type ? fieldTypeIconMap.get(field.type) : undefined
);
const selectedDisplayFieldUIDs = computed(() => new Set(draft.value.displayFieldUIDs || []));
const displayFieldOptions = computed(() => selectableFieldOptions.value.filter(
  field => !selectedDisplayFieldUIDs.value.has(field.uid),
));
const displayFieldPickerGroups = computed<GanttFieldPickerGroup[]>(() => {
  const availableUIDs = new Set(displayFieldOptions.value.map(field => field.uid));
  return ganttSourceFields.value.flatMap<GanttFieldPickerGroup>((field): GanttFieldPickerGroup[] => {
    const rootLabel = field.alias || field.meta?.name || field.uid;
    if (field.subTableFields?.length) {
      const options = field.subTableFields.flatMap((subField) => {
        if (!availableUIDs.has(subField.uid)) return [];
        return [{
          uid: subField.uid,
          label: subField.alias || subField.meta?.name || subField.uid,
          pathLabel: `${rootLabel}.${subField.alias || subField.meta?.name || subField.uid}`,
          type: subField.meta?.extra?.widgetType || subField.type || '',
          options: subField.options,
          parentUID: field.uid,
        }];
      });
      return options.length ? [{
        root: {
          uid: field.uid,
          label: rootLabel,
          type: field.meta?.extra?.widgetType || field.type || '',
          options: field.options,
        },
        children: options,
        options,
      }] : [];
    }
    if (!availableUIDs.has(field.uid)) return [];
    const option = allFieldOptions.value.find(item => item.uid === field.uid);
    return option ? [{ root: option, children: [], options: [option] }] : [];
  });
});
const displayFieldSelectorOptions = computed(() => displayFieldPickerGroups.value.flatMap((group) => {
  if (!group.children.length) {
    return group.options.map(field => ({ label: field.label, value: field.uid }));
  }
  return [{
    label: group.root.label,
    value: group.root.uid,
    disabled: true,
  }, ...group.options.map(field => ({
    label: field.label,
    value: field.uid,
    style: { paddingLeft: '28px' },
  }))];
}));

const getOrderIndex = (groupUID: string, fieldUID: string, fallback: number) => {
  const columnOrders = props.currentView?.columnOrders || props.currentView?.tableViewMeta?.columnOrders;
  const value = columnOrders?.[groupUID]?.[fieldUID];
  return Number.isFinite(value) ? Number(value) : fallback;
};
const buildDisplayFieldTree = (fieldUIDs: FieldUID[]): GanttDisplayFieldGroup[] => {
  const selected = new Set(fieldUIDs);
  const sourceIndex = new Map(ganttSourceFields.value.map((field, index) => [field.uid, index]));
  const fieldOrder = new Map(fieldUIDs.map((uid, index) => [uid, index]));
  return ganttSourceFields.value.flatMap((field) => {
    const rootLabel = field.alias || field.meta?.name || field.uid;
    const root: GanttFieldOption = {
      uid: field.uid,
      label: rootLabel,
      type: field.meta?.extra?.widgetType || field.type || '',
      options: field.options,
    };
    if (field.subTableFields?.length) {
      const children = field.subTableFields.flatMap((subField, index) => {
        if (!selected.has(subField.uid)) return [];
        return [{
          uid: subField.uid,
          label: subField.alias || subField.meta?.name || subField.uid,
          pathLabel: `${rootLabel}.${subField.alias || subField.meta?.name || subField.uid}`,
          type: subField.meta?.extra?.widgetType || subField.type || '',
          options: subField.options,
          parentUID: field.uid,
          __index: getOrderIndex(field.uid, subField.uid, fieldOrder.get(subField.uid) ?? index),
        }];
      }).sort((left, right) => left.__index - right.__index)
        .map(item => ({
          uid: item.uid,
          label: item.label,
          pathLabel: item.pathLabel,
          type: item.type,
          options: item.options,
          parentUID: item.parentUID,
        }));
      if (!children.length) return [];
      return [{
        uid: field.uid,
        root,
        children,
        rootSelected: false,
        __index: getOrderIndex(
          '__root__',
          field.uid,
          Math.min(...children.map(child => fieldOrder.get(child.uid) ?? Number.MAX_SAFE_INTEGER)),
        ),
      }];
    }
    if (!selected.has(field.uid)) return [];
    return [{
      uid: field.uid,
      root,
      children: [],
      rootSelected: true,
      __index: getOrderIndex(
        '__root__',
        field.uid,
        fieldOrder.get(field.uid) ?? sourceIndex.get(field.uid) ?? 0,
      ),
    }];
  }).sort((left, right) => left.__index - right.__index)
    .map(group => ({
      uid: group.uid,
      root: group.root,
      children: group.children,
      rootSelected: group.rootSelected,
    }));
};
const updateDisplayFieldUIDs = (fieldUIDs: FieldUID[]) => {
  const previousSource = resolveGanttFieldSource(ganttFields.value, previousDisplayFieldUIDs.value);
  const nextDisplayFieldUIDs = resolveGanttDisplayFieldChange(
    ganttFields.value,
    previousDisplayFieldUIDs.value,
    fieldUIDs,
    selectableFieldOptions.value.map(field => field.uid),
  ) as FieldUID[];
  draft.value.displayFieldUIDs = nextDisplayFieldUIDs;
  previousDisplayFieldUIDs.value = [...nextDisplayFieldUIDs];
  displayFieldTree.value = buildDisplayFieldTree(nextDisplayFieldUIDs);
  const nextSource = resolveGanttFieldSource(ganttFields.value, nextDisplayFieldUIDs);
  if (previousSource && nextSource && (
    previousSource.mode !== nextSource.mode || previousSource.subformFieldUID !== nextSource.subformFieldUID
  )) {
    draft.value.startDateFieldUID = undefined;
    draft.value.endDateFieldUID = undefined;
    draft.value.progressFieldUID = undefined;
    draft.value.labelFieldUID = undefined;
    draft.value.colorFieldUID = undefined;
  }
};
const addDisplayField = (fieldUID: FieldUID) => {
  if (!displayFieldOptions.value.some(field => field.uid === fieldUID)) return;
  updateDisplayFieldUIDs([...(draft.value.displayFieldUIDs || []), fieldUID]);
};
const removeDisplayField = (fieldUID: FieldUID) => {
  updateDisplayFieldUIDs((draft.value.displayFieldUIDs || []).filter(uid => uid !== fieldUID));
};
const removeDisplayFieldGroup = (groupUID: FieldUID) => {
  const group = displayFieldTree.value.find(item => item.uid === groupUID);
  if (!group) return;
  const removeUIDs = new Set(group.rootSelected ? [group.root.uid] : group.children.map(field => field.uid));
  updateDisplayFieldUIDs((draft.value.displayFieldUIDs || []).filter(uid => !removeUIDs.has(uid)));
};

const sourceFieldOptions = computed(() => {
  const source = resolveGanttConfigFieldSource(ganttFields.value, draft.value);
  if (!source) return [];
  return selectableFieldOptions.value.filter(field => source.mode === 'main'
    ? !field.parentUID
    : field.parentUID === source.subformFieldUID);
});
const dateFieldOptions = computed(() => sourceFieldOptions.value.filter(isGanttDateTimeField));
const numberFieldOptions = computed(() => sourceFieldOptions.value.filter(field => field.type === 'widget.form.numberInput'));
const colorFieldOptions = computed(() => sourceFieldOptions.value.filter((field) => {
  const reference = ganttFields.value.find(item => item.uid === field.uid)
    || ganttFields.value.flatMap(item => item.subTableFields || []).find(item => item.uid === field.uid);
  return !!reference && isGanttColorField(reference);
}));
const groupFieldOptions = computed(() => selectableFieldOptions.value.filter((field) => {
  if (field.parentUID) return false;
  const reference = ganttFields.value.find(item => item.uid === field.uid);
  return !!reference && isGanttGroupField(reference);
}));
const groupFieldUIDsModel = computed<FieldUID[]>({
  get: () => draft.value.groupFieldUIDs || [],
  set: value => { draft.value.groupFieldUIDs = value.slice(0, 3); },
});
const availableGroupFieldOptions = computed(() => {
  const selected = new Set(groupFieldUIDsModel.value);
  return groupFieldOptions.value.filter(field => !selected.has(field.uid));
});
const availableGroupFieldSelectorOptions = computed(() => availableGroupFieldOptions.value.map(field => ({
  label: field.label,
  value: field.uid,
})));
const getGroupFieldItemKey = (fieldUID: FieldUID) => fieldUID;
const getGroupFieldOption = (fieldUID: FieldUID) => groupFieldOptions.value.find(field => field.uid === fieldUID);
const notifyMaxGroupFields = () => {
  ElMessage.warning(i18next.t('GanttSettingPanel.maxGroupFields'));
};
const handleGroupFieldSelectorClick = (event: MouseEvent) => {
  if (groupFieldUIDsModel.value.length < 3) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  notifyMaxGroupFields();
};
const addGroupField = (fieldUID: FieldUID) => {
  if (groupFieldUIDsModel.value.length >= 3) {
    notifyMaxGroupFields();
    return;
  }
  if (!availableGroupFieldOptions.value.some(field => field.uid === fieldUID)) return;
  groupFieldUIDsModel.value = [...groupFieldUIDsModel.value, fieldUID];
};
const removeGroupField = (index: number) => {
  groupFieldUIDsModel.value = groupFieldUIDsModel.value.filter((_, itemIndex) => itemIndex !== index);
};
const isCurrent = computed(() => props.currentView?.type === 'gantt' && activeTab.value === props.currentView?.uid);

const sanitizeDraftFields = () => {
  const selectableUIDs = new Set(selectableFieldOptions.value.map(field => field.uid));
  draft.value.displayFieldUIDs = (draft.value.displayFieldUIDs || []).filter(uid => selectableUIDs.has(uid));
  const dateUIDs = new Set(dateFieldOptions.value.map(field => field.uid));
  const numberUIDs = new Set(numberFieldOptions.value.map(field => field.uid));
  const sourceUIDs = new Set(sourceFieldOptions.value.map(field => field.uid));
  const colorUIDs = new Set(colorFieldOptions.value.map(field => field.uid));
  if (draft.value.startDateFieldUID && !dateUIDs.has(draft.value.startDateFieldUID)) draft.value.startDateFieldUID = undefined;
  if (draft.value.endDateFieldUID && !dateUIDs.has(draft.value.endDateFieldUID)) draft.value.endDateFieldUID = undefined;
  if (draft.value.progressFieldUID && !numberUIDs.has(draft.value.progressFieldUID)) draft.value.progressFieldUID = undefined;
  if (draft.value.labelFieldUID && !sourceUIDs.has(draft.value.labelFieldUID)) draft.value.labelFieldUID = undefined;
  if (draft.value.colorFieldUID && !colorUIDs.has(draft.value.colorFieldUID)) draft.value.colorFieldUID = undefined;
};

const init = () => {
  if (!isCurrent.value) return;
  draft.value = cloneDeep(props.currentView?.ganttConfig || defaultConfig());
  draft.value.displayFieldUIDs = [...(draft.value.displayFieldUIDs || [])];
  const groupableUIDs = new Set(groupFieldOptions.value.map(field => field.uid));
  draft.value.groupFieldUIDs = getGanttGroupFieldUIDs(draft.value).filter(uid => groupableUIDs.has(uid));
  delete draft.value.groupFieldUID;
  delete draft.value.sourceMode;
  delete draft.value.sourceSubTableFieldUID;
  draft.value.uniformColor ||= defaultConfig().uniformColor;
  sanitizeDraftFields();
  displayFieldTree.value = buildDisplayFieldTree(draft.value.displayFieldUIDs);
  previousDisplayFieldUIDs.value = [...(draft.value.displayFieldUIDs || [])];
  viewName.value = props.currentView?.name || i18next.t('FormDataViewer.ganttView');
  originDraft.value = cloneDeep(draft.value);
  originViewName.value = viewName.value;
};
watch([
  isCurrent,
  () => props.currentView?.ganttConfig,
  () => props.editorHiddenColumns,
], () => { void init(); }, { immediate: true, deep: true });

const hasUnsavedChanges = () => (
  viewName.value !== originViewName.value || !equals(draft.value, originDraft.value)
);
const confirmCloseIfNeeded = async () => {
  if (!isCurrent.value || !hasUnsavedChanges()) return true;
  try {
    await ElMessageBox.confirm(
      i18next.t('GanttSettingPanel.isSave'),
      i18next.t('GanttSettingPanel.tips'),
      {
        distinguishCancelAndClose: true,
        confirmButtonText: i18next.t('GanttSettingPanel.save'),
        cancelButtonText: i18next.t('GanttSettingPanel.notSaveText'),
        type: 'warning',
      },
    );
    return await save();
  } catch (action) {
    if (action === 'cancel') {
      init();
      return true;
    }
    return false;
  }
};
const handleClose = async () => {
  if (saving.value) return;
  const allowClose = await confirmCloseIfNeeded();
  if (!allowClose) return;
  drawerRef?.value?.hide?.();
};
const save = async (): Promise<boolean> => {
  if (saving.value) return false;
  if (!isCurrent.value || !nocode.value || !props.currentView) return false;
  sanitizeDraftFields();
  const nextConfig = cloneDeep(draft.value);
  nextConfig.displayFieldUIDs = [...(nextConfig.displayFieldUIDs || [])];
  const groupableUIDs = new Set(groupFieldOptions.value.map(field => field.uid));
  nextConfig.groupFieldUIDs = getGanttGroupFieldUIDs(nextConfig).filter(uid => groupableUIDs.has(uid));
  delete nextConfig.groupFieldUID;
  const validation = validateGanttConfig(ganttFields.value, nextConfig);
  if (!validation.valid) {
    ElMessage.error(i18next.t(`GanttSettingPanel.${validation.reason || 'invalidConfig'}`));
    return false;
  }
  if (!checkNocodeSyncBeforeRequest(nocodeSignIsLatest)) return false;
  delete nextConfig.sourceMode;
  delete nextConfig.sourceSubTableFieldUID;
  const nocodeId = nocode.value.meta.id;
  const tableId = props.table.uid;
  const viewUID = props.currentView.uid;
  const views = cloneDeep(nocode.value.body.views?.[tableId] || []);
  const index = views.findIndex(view => view.uid === viewUID);
  if (index < 0) return false;
  const previousView = cloneDeep(views[index]);
  const previousHeaderHiddenColumns = getGanttHeaderHiddenFieldUIDs(
    ganttFields.value,
    previousView.ganttConfig?.displayFieldUIDs || [],
    previousView.tableViewMeta?.hiddenColumns || previousView.hiddenColumns || [],
  );
  const nextHeaderHiddenColumns = getGanttHeaderHiddenFieldUIDs(
    ganttFields.value,
    nextConfig.displayFieldUIDs || [],
    previousHeaderHiddenColumns,
  );
  const nextViewName = viewName.value.trim() || i18next.t('FormDataViewer.ganttView');
  views[index].name = nextViewName;
  views[index].ganttConfig = nextConfig;
  views[index].hiddenColumns = nextHeaderHiddenColumns;
  views[index].tableViewMeta = {
    ...resolveGanttTableViewMeta(views[index]),
    hiddenColumns: nextHeaderHiddenColumns,
  };
  Object.assign(props.currentView, views[index]);
  nocode.value.body.views[tableId] = views;
  const sign = nocode.value.body.sign;
  saving.value = true;
  try {
    const saved = await enqueueNocodeTocSave(getNocodeTocSaveQueueKey(nocodeId), sign, async (currentSign) => {
      try {
        const { headers } = await axios.post('/project/save-nocode-toc', {
          nocodeId,
          tableId,
          data: cloneDeep(views),
        }, { headers: { 'x-sign': currentSign } });
        const sign = Array.isArray(headers?.['x-sign']) ? headers['x-sign'][0] : headers?.['x-sign'];
        if (sign) nocode.value.body.sign = sign;
        ElMessage.success(i18next.t('GanttSettingPanel.saveSuccess'));
        return { value: true, sign };
      } catch (error: unknown) {
        const isConflict = handleNocodeSyncConflictError(error, nocodeSignIsLatest);
        const latestViews = nocode.value.body.views?.[tableId] || [];
        const latestIndex = latestViews.findIndex(view => view.uid === viewUID);
        if (latestIndex >= 0 && equals(latestViews[latestIndex], views[index])) {
          latestViews[latestIndex] = previousView;
          Object.assign(props.currentView, previousView);
        }
        if (isConflict) return { value: false, abort: true };
        ElMessage.error(error instanceof Error ? error.message : i18next.t('GanttSettingPanel.saveFailed'));
        return { value: false };
      }
    });
    if (saved) {
      viewName.value = nextViewName;
      originViewName.value = nextViewName;
      originDraft.value = cloneDeep(nextConfig);
    } else {
      const latestViews = nocode.value.body.views?.[tableId] || [];
      const latestIndex = latestViews.findIndex(view => view.uid === viewUID);
      if (latestIndex >= 0 && equals(latestViews[latestIndex], views[index])) {
        latestViews[latestIndex] = previousView;
        Object.assign(props.currentView, previousView);
      }
    }
    return saved === true;
  } finally {
    saving.value = false;
  }
};
const handleConfirm = async () => {
  if (await save()) drawerRef?.value?.hide?.();
};

watch(isCurrent, (value) => {
  if (!viewSettingDrawerCloseGuard) return;
  if (value) {
    viewSettingDrawerCloseGuard.value = confirmCloseIfNeeded;
  } else if (viewSettingDrawerCloseGuard.value === confirmCloseIfNeeded) {
    viewSettingDrawerCloseGuard.value = null;
  }
}, { immediate: true });

onUnmounted(() => {
  if (viewSettingDrawerCloseGuard?.value === confirmCloseIfNeeded) {
    viewSettingDrawerCloseGuard.value = null;
  }
});
</script>

<style lang="scss" scoped>
.gantt-setting-panel {
  display: flex;
  flex-direction: column;
  gap: 24px;
  height: 100%;
  min-height: 0;
  overflow: hidden;

  .view-name-setting {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }

  .setting-label {
    color: var(--text-color-primary);
    font-size: 14px;
    font-weight: 500;
    line-height: 22px;
  }

  .gantt-setting-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    :deep(.el-scrollbar__view) {
      padding-right: 4px;
    }

    :deep(.el-scrollbar__wrap) {
      overflow-x: hidden;
    }

    :deep(.el-form-item) {
      margin-bottom: 20px;
    }

    :deep(.el-form-item__label) {
      margin-bottom: 8px;
      color: var(--text-color-primary);
      font-weight: 500;
      line-height: 22px;
    }

    :deep(.el-select),
    :deep(.el-segmented) {
      width: 100%;
    }

    :deep(.el-segmented__item) {
      min-width: 0;
    }

    :deep(.el-segmented) {
      --el-segmented-bg-color: #f2f3f5;
      --el-segmented-item-selected-bg-color: #ffffff;
      --el-segmented-item-selected-color: var(--text-color-primary);
    }
  }

  .gantt-setting-content {
    min-height: 100%;
  }

  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .setting-section-label {
    color: var(--text-color-primary);
    font-size: 14px;
    font-weight: 500;
    line-height: 22px;
  }

  .setting-field-selector {
    align-self: flex-start;

    :deep(.el-button) {
      height: 24px;
      padding: 0;
    }
  }

  .display-field-section {
    margin-bottom: 20px;
  }

  .selected-field-row,
  .group-field-row {
    min-height: 32px;
    box-sizing: border-box;
  }

  .selected-field-scrollbar {
    :deep(.el-scrollbar__wrap) {
      overflow-x: hidden;
    }
  }

  .selected-field-group {
    min-width: 0;
  }

  .selected-field-children {
    min-width: 0;
  }

  .selected-field-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 4px;

    &:hover {
      background-color: var(--el-fill-color-light, #f2f3f5);

      .selected-field-remove,
      .group-field-remove {
        visibility: visible;
      }
    }

    &.is-sub-field {
      padding-left: 28px;
    }
  }

  .selected-field-label,
  .group-field-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .selected-field-label {
    flex: 1;
  }

  .selected-field-remove,
  .group-field-remove {
    flex: 0 0 24px;
    width: 24px;
    height: 24px;
    padding: 0;
    visibility: hidden;
  }

  .color-picker-item {
    margin-top: -12px;

    :deep(.el-color-picker),
    :deep(.el-color-picker__trigger) {
      width: 100%;
    }

    :deep(.el-color-picker__trigger) {
      padding: 4px;
      border-radius: 4px;
    }

    :deep(.el-color-picker__color) {
      width: 100%;
    }
  }

  .group-field-setting {
    width: 100%;
  }

  .group-field-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 4px;

    &:hover {
      background-color: var(--el-fill-color-light, #f2f3f5);

      .group-field-remove {
        visibility: visible;
      }
    }
  }

  .group-field-drag {
    flex: 0 0 16px;
    color: var(--el-text-color-secondary);
    cursor: grab;
  }

  .group-field-name {
    display: flex;
    align-items: center;
    flex: 1;
    gap: 8px;
  }
}
</style>
