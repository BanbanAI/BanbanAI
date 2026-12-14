<template>
  <section class="config-inspection-card">
    <div class="config-inspection-card__header-block">
      <header class="config-inspection-card__header">
        <div class="config-inspection-card__heading">
          <span class="config-inspection-card__icon" aria-hidden="true">
            <el-icon :size="16"><i-ep-document-checked /></el-icon>
          </span>
          <div class="config-inspection-card__title">
            {{ i18next.t('nocodeEditorAiConfigInspectionCard.title') }}
          </div>
        </div>
        <div class="config-inspection-card__counts">
          <span class="config-inspection-card__count is-error">
            {{ i18next.t('nocodeEditorAiConfigInspectionCard.errorCount', { count: errorCount }) }}
          </span>
          <span class="config-inspection-card__count is-warning">
            {{ i18next.t('nocodeEditorAiConfigInspectionCard.warningCount', { count: warningCount }) }}
          </span>
        </div>
      </header>
      <div class="config-inspection-card__summary" :title="headerSummary">{{ headerSummary }}</div>
    </div>

    <div
      v-for="group in visibleGroups"
      :key="group.key"
      class="config-inspection-card__group"
    >
      <div class="config-inspection-card__group-title" :class="`is-${group.key}`">
        <span class="config-inspection-card__dot" aria-hidden="true"></span>
        {{ group.label }}
        <span class="config-inspection-card__group-count">{{ group.issues.length }}</span>
      </div>
      <ul class="config-inspection-card__issues">
        <li
          v-for="issue in group.issues"
          :key="issue.key"
          class="config-inspection-card__issue"
          :class="[`is-${issue.severity}`, { 'is-static': !canLocateIssue(issue) }]"
        >
          <component
            :is="canLocateIssue(issue) ? 'button' : 'div'"
            :type="canLocateIssue(issue) ? 'button' : undefined"
            class="config-inspection-card__issue-button"
            :class="{ 'is-static': !canLocateIssue(issue) }"
            :aria-label="canLocateIssue(issue) ? resolveLocateAriaLabel(issue) : undefined"
            @click="handleIssueClick(issue)"
          >
            <div class="config-inspection-card__issue-head">
              <div class="config-inspection-card__issue-title-line">
                <span class="config-inspection-card__severity-tag" :class="`is-${issue.severity}`">
                  {{ resolveSeverityLabel(issue.severity) }}
                </span>
                <span class="config-inspection-card__code-tag">{{ resolveIssueCodeLabel(issue.code) }}</span>
                <span class="config-inspection-card__field" :title="resolveIssueTargetLabel(issue)">
                  {{ resolveIssueTargetLabel(issue) }}
                </span>
                <span
                  v-if="issue.origin === 'release'"
                  class="config-inspection-card__origin-tag"
                >{{ i18next.t('nocodeEditorAiConfigInspectionCard.originRelease') }}</span>
              </div>
              <span v-if="canLocateIssue(issue)" class="config-inspection-card__locate">
                {{ resolveLocateLabel(issue) }}
              </span>
            </div>
            <div class="config-inspection-card__message">{{ issue.message }}</div>
            <code v-if="issue.evidence" class="config-inspection-card__evidence">{{ issue.evidence }}</code>
            <div v-if="issue.fixHint" class="config-inspection-card__fix">
              {{ i18next.t('nocodeEditorAiConfigInspectionCard.fixHintLabel') }}{{ issue.fixHint }}
            </div>
          </component>
        </li>
      </ul>
    </div>

    <div v-if="showRemaining" class="config-inspection-card__footer">
      {{ i18next.t('nocodeEditorAiConfigInspectionCard.remaining', {
        shown: issues.length,
        total,
        remaining: remainingCount,
      }) }}
    </div>
    <div
      v-for="notice in notices"
      :key="notice"
      class="config-inspection-card__notice"
    >{{ notice }}</div>

    <el-button
      v-if="issues.length > maxCollapsedItems"
      class="config-inspection-card__toggle"
      text
      type="primary"
      @click="expanded = !expanded"
    >
      {{ expanded
        ? i18next.t('nocodeEditorAiConfigInspectionCard.collapse')
        : i18next.t('nocodeEditorAiConfigInspectionCard.viewAllIssues', { count: issues.length }) }}
    </el-button>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import i18next from 'i18next'
import type { AiAssistantConfigInspectionIssue } from '@common/types/ai'
import type { NocodeEditorAiArtifactBlock } from '../types'

type SeverityGroup = {
  key: 'error' | 'warning'
  label: string
  issues: AiAssistantConfigInspectionIssue[]
}

// eslint-disable-next-line vue/valid-define-props
const props = withDefaults(defineProps<{
  block: NocodeEditorAiArtifactBlock
  maxCollapsedItems?: number
}>(), {
  maxCollapsedItems: 8,
})

// eslint-disable-next-line vue/valid-define-emits
const emit = defineEmits<{
  (event: 'locate', issue: AiAssistantConfigInspectionIssue): void
}>()

const expanded = ref(false)

const issues = computed<AiAssistantConfigInspectionIssue[]>(() => (
  Array.isArray(props.block.issues) ? props.block.issues : []
))

const errorCount = computed(() => (
  Number(props.block.counts?.errorCount)
  || issues.value.filter(issue => issue.severity === 'error').length
))

const warningCount = computed(() => (
  Number(props.block.counts?.warningCount)
  || issues.value.filter(issue => issue.severity === 'warning').length
))

const total = computed(() => (
  Number(props.block.counts?.total) || issues.value.length
))

const remainingCount = computed(() => Math.max(0, total.value - issues.value.length))
const showRemaining = computed(() => remainingCount.value > 0)

const notices = computed(() => (
  Array.isArray(props.block.notices)
    ? props.block.notices.map(item => String(item || '').trim()).filter(Boolean)
    : []
))

const headerSummary = computed(() => {
  const scopeLabel = props.block.scope === 'current-form'
    ? i18next.t('nocodeEditorAiConfigInspectionCard.scopeCurrentForm', {
      formName: String(props.block.targetForm?.tableName || props.block.targetForm?.tableUID || '').trim()
        || i18next.t('nocodeEditorAiConfigInspectionCard.unknownForm'),
    })
    : i18next.t('nocodeEditorAiConfigInspectionCard.scopeApp')
  return i18next.t('nocodeEditorAiConfigInspectionCard.summary', {
    scope: scopeLabel,
    total: total.value,
  })
})

const severityGroups = computed<SeverityGroup[]>(() => {
  const groups: SeverityGroup[] = [
    {
      key: 'error',
      label: i18next.t('nocodeEditorAiConfigInspectionCard.errorGroup'),
      issues: issues.value.filter(issue => issue.severity === 'error'),
    },
    {
      key: 'warning',
      label: i18next.t('nocodeEditorAiConfigInspectionCard.warningGroup'),
      issues: issues.value.filter(issue => issue.severity === 'warning'),
    },
  ]
  return groups.filter(group => group.issues.length > 0)
})

const visibleGroups = computed<SeverityGroup[]>(() => {
  if (expanded.value) {
    return severityGroups.value
  }

  let remaining = props.maxCollapsedItems
  return severityGroups.value
    .map((group) => {
      const visibleIssues = group.issues.slice(0, Math.max(0, remaining))
      remaining -= visibleIssues.length
      return { ...group, issues: visibleIssues }
    })
    .filter(group => group.issues.length > 0)
})

const resolveSeverityLabel = (severity: AiAssistantConfigInspectionIssue['severity']) => (
  severity === 'warning'
    ? i18next.t('nocodeEditorAiConfigInspectionCard.warningGroup')
    : i18next.t('nocodeEditorAiConfigInspectionCard.errorGroup')
)

const resolveIssueCodeLabel = (code: string) => {
  const normalizedCode = String(code || '').trim()
  if (!normalizedCode) {
    return i18next.t('configInspection.codeLabels.UNKNOWN')
  }
  const key = `configInspection.codeLabels.${normalizedCode}`
  const label = i18next.t(key)
  return label === key ? i18next.t('configInspection.codeLabels.UNKNOWN') : label
}

const isFlowIssue = (issue: AiAssistantConfigInspectionIssue) => (
  issue.layer === 'flow' || Boolean(String(issue.nodeUID || '').trim())
)

const resolveIssueTargetLabel = (issue: AiAssistantConfigInspectionIssue) => {
  const tableName = String(issue.tableName || '').trim()
  if (isFlowIssue(issue)) {
    const nodeName = String(issue.nodeName || '').trim()
    if (!nodeName) return tableName || i18next.t('nocodeEditorAiConfigInspectionCard.unnamedNode')
    return tableName ? `${tableName} · ${nodeName}` : nodeName
  }
  const fieldName = String(issue.fieldName || '').trim()
  if (!fieldName || (!issue.fieldUID && !issue.widgetUID)) {
    return tableName || i18next.t('nocodeEditorAiConfigInspectionCard.unnamedField')
  }
  return tableName ? `${tableName} · ${fieldName}` : fieldName
}

const canLocateIssue = (issue: AiAssistantConfigInspectionIssue) => {
  if (isFlowIssue(issue)) return Boolean(String(issue.nodeUID || '').trim())
  if (issue.layer === 'form' || issue.layer === 'field') {
    return Boolean(String(issue.widgetUID || '').trim())
  }
  return !String(issue.code || '').trim().startsWith('FORM_')
    && Boolean(String(issue.widgetUID || '').trim())
}

const resolveLocateLabel = (issue: AiAssistantConfigInspectionIssue) => (
  isFlowIssue(issue)
    ? i18next.t('nocodeEditorAiConfigInspectionCard.locateNode')
    : issue.layer === 'form'
      ? i18next.t('nocodeEditorAiConfigInspectionCard.locateConfig')
      : i18next.t('nocodeEditorAiConfigInspectionCard.locate')
)

const resolveLocateAriaLabel = (issue: AiAssistantConfigInspectionIssue) => {
  if (isFlowIssue(issue)) {
    return i18next.t('nocodeEditorAiConfigInspectionCard.locateNodeAria', {
      node: resolveIssueTargetLabel(issue),
    })
  }
  if (issue.layer === 'form') {
    return i18next.t('nocodeEditorAiConfigInspectionCard.locateConfigAria', {
      target: resolveIssueTargetLabel(issue),
    })
  }
  return i18next.t('nocodeEditorAiConfigInspectionCard.locateAria', {
    field: resolveIssueTargetLabel(issue),
  })
}

const handleIssueClick = (issue: AiAssistantConfigInspectionIssue) => {
  if (!canLocateIssue(issue)) return
  emit('locate', issue)
}
</script>

<style scoped lang="scss">
.config-inspection-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  padding: 16px 18px 14px;
  border: 1px solid #e4e9f2;
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 6px 16px rgba(28, 51, 84, 0.06);
}

.config-inspection-card__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.config-inspection-card__heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.config-inspection-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: #eef4ff;
  color: #3568c8;
  flex-shrink: 0;
}

.config-inspection-card__title {
  color: #1d2129;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
}

.config-inspection-card__summary {
  overflow: hidden;
  margin-top: 2px;
  color: #6b7785;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.config-inspection-card__counts {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.config-inspection-card__count {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.6;
  white-space: nowrap;
}

.config-inspection-card__count.is-error {
  color: #b42318;
  background: #fef3f2;
}

.config-inspection-card__count.is-warning {
  color: #b54708;
  background: #fffaeb;
}

.config-inspection-card__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.config-inspection-card__group-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #344054;
  font-size: 12px;
  font-weight: 700;
}

.config-inspection-card__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.config-inspection-card__group-title.is-error {
  color: #b42318;
}

.config-inspection-card__group-title.is-warning {
  color: #b54708;
}

.config-inspection-card__group-count {
  color: inherit;
  font-weight: 500;
}

.config-inspection-card__issues {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.config-inspection-card__issue {
  border: 1px solid #eaecf0;
  border-left-width: 3px;
  border-radius: 12px;
  background: #fcfcfd;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.config-inspection-card__issue.is-error {
  border-left-color: #d92d20;
}

.config-inspection-card__issue.is-warning {
  border-left-color: #f79009;
}

.config-inspection-card__issue:hover {
  border-color: #c7d7f2;
  box-shadow: 0 4px 10px rgba(53, 104, 200, 0.08);
}

.config-inspection-card__issue.is-static:hover {
  border-color: #eaecf0;
  box-shadow: none;
}

.config-inspection-card__issue-button {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.config-inspection-card__issue-button.is-static {
  cursor: default;
}

.config-inspection-card__issue-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.config-inspection-card__issue-title-line {
  display: flex;
  flex: 1;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.config-inspection-card__severity-tag {
  padding: 0 6px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
}

.config-inspection-card__severity-tag.is-error {
  color: #b42318;
  background: #fef3f2;
}

.config-inspection-card__severity-tag.is-warning {
  color: #b54708;
  background: #fffaeb;
}

.config-inspection-card__code-tag {
  padding: 0 6px;
  border-radius: 6px;
  color: #475467;
  background: #f2f4f7;
  font-size: 11px;
  line-height: 18px;
}

.config-inspection-card__field {
  overflow: hidden;
  color: #1d2129;
  font-size: 13px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.config-inspection-card__origin-tag {
  padding: 0 6px;
  border-radius: 6px;
  color: #3568c8;
  background: #eef4ff;
  font-size: 11px;
  line-height: 18px;
}

.config-inspection-card__message {
  margin-top: 4px;
  color: #475467;
  font-size: 12px;
  line-height: 1.55;
}

.config-inspection-card__evidence {
  display: block;
  overflow: hidden;
  margin-top: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  color: #475467;
  background: #f8fafc;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.config-inspection-card__fix {
  margin-top: 4px;
  color: #667085;
  font-size: 12px;
  line-height: 1.55;
}

.config-inspection-card__locate {
  flex-shrink: 0;
  margin-top: 1px;
  color: #3568c8;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.config-inspection-card__footer {
  color: #667085;
  font-size: 12px;
  line-height: 1.5;
}

.config-inspection-card__notice {
  color: #b54708;
  font-size: 12px;
  line-height: 1.5;
}

.config-inspection-card__toggle {
  align-self: flex-start;
  padding-left: 0;
}
</style>
