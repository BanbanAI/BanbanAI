import {
  isNocodeEditorCompleteNewFormIntent,
} from './nocodeEditorSingleFormPlan'
import {
  getNocodeEditorDefaultContinueReplyAliases,
} from './nocodeEditorConfirmationCopy'
import {
  isDefaultContinueReplyMessage,
  normalizeReplyQuestionToken,
} from './nocodeEditorPlanningConfirmationReply'

const normalizeText = (value: unknown) => String(value ?? '').trim()

const CONFIG_INSPECTION_ACTION_PATTERN = /(检查|排查|巡检|看看|看一下|查一下|分析|诊断|核对|校验|有没有|是否(正确|有问题|有误|错误)|为什么|怎么回事)/
const CONFIG_INSPECTION_TARGET_PATTERN = /(配置|公式|引用|字段|表单|流程|设置)/
const CONFIG_INSPECTION_MUTATION_PATTERN = /(修改|改成|改为|调整|设置成|配置成|生成|新增|添加|(?<!已)删除(字段|表单|流程|配置|规则|节点|公式)|删掉|移除|替换|写入|修复|补上|补一个|更新)/
const CONFIG_INSPECTION_READ_ONLY_NEGATION_PATTERN = /(不要|别|无需|不需要|先别|暂不|不用)(修改|修复|改|动|更新|删除|新增|生成|应用|调整|替换|移除)/

const STRUCTURED_CONFIRMATION_REPLY_PREFIXES = [
  '当前卡片的问题，我已逐项确认如下：',
  '目前卡片中的問題，我已逐項確認如下：',
  "I have confirmed the current card's questions as follows:",
  '我补充确认这几项',
  '我補充確認這幾項',
  'I am confirming these items:',
]

export const isNocodeEditorStructuredConfirmationReplyMessage = (value: unknown) => {
  const content = normalizeText(value)
  return Boolean(content) && STRUCTURED_CONFIRMATION_REPLY_PREFIXES.some(prefix => (
    content.startsWith(prefix)
  ))
}

const isStructuredConfirmationReplyMessage = isNocodeEditorStructuredConfirmationReplyMessage

const isDefaultConfirmationContinueReplyMessage = (content: string) => {
  if (isDefaultContinueReplyMessage(content, null)) {
    return true
  }

  const normalizedContent = normalizeReplyQuestionToken(content)
  if (!normalizedContent) {
    return false
  }

  return getNocodeEditorDefaultContinueReplyAliases()
    .map(candidate => normalizeReplyQuestionToken(candidate))
    .filter(Boolean)
    .some(candidate => normalizedContent.startsWith(candidate))
}

export const isNocodeEditorConfirmationContinueReplyMessage = (
  value: unknown,
) => {
  const content = normalizeText(value)
  if (!content) {
    return false
  }

  return (
    isStructuredConfirmationReplyMessage(content)
    || isDefaultConfirmationContinueReplyMessage(content)
  )
}

export const NOCODE_EDITOR_TASK_CONTEXT_MAX_CHARS = 100000

export const limitNocodeEditorTaskContextForModel = <T extends Record<string, unknown>>(
  context: T | null | undefined,
  maxChars = NOCODE_EDITOR_TASK_CONTEXT_MAX_CHARS,
): T | null => {
  if (!context) return null

  let serialized = ''
  try {
    serialized = JSON.stringify(context)
  } catch {
    return context
  }
  if (serialized.length <= maxChars) {
    return context
  }

  const fieldList = Array.isArray(context.fieldList) ? context.fieldList : null
  if (!fieldList?.length) {
    return context
  }

  const result = {
    ...context,
    fieldList: [] as unknown[],
    fieldListTruncated: true,
  }
  let totalChars = JSON.stringify(result).length

  for (const field of fieldList) {
    const fieldChars = JSON.stringify(field).length + 1
    if (totalChars + fieldChars > maxChars) break
    result.fieldList.push(field)
    totalChars += fieldChars
  }

  return result as T
}

export const isNocodeEditorConfigInspectionIntentMessage = (value: unknown) => {
  const content = normalizeText(value)
  if (!content) return false
  const contentWithoutNegatedMutations = content.replace(
    new RegExp(CONFIG_INSPECTION_READ_ONLY_NEGATION_PATTERN.source, 'g'),
    '',
  )
  if (CONFIG_INSPECTION_MUTATION_PATTERN.test(contentWithoutNegatedMutations)) {
    return false
  }
  return CONFIG_INSPECTION_ACTION_PATTERN.test(content)
    && CONFIG_INSPECTION_TARGET_PATTERN.test(content)
}

export const shouldResolveNocodeEditorTaskContextForMessage = (input: {
  userMessage?: unknown
  editorMode?: unknown
  activeFormId?: unknown
  hasSettingContext?: unknown
  hasSettingTargetContext?: unknown
}) => {
  if (isNocodeEditorConfigInspectionIntentMessage(input.userMessage)) {
    return false
  }

  if (input.hasSettingContext || input.hasSettingTargetContext) {
    return true
  }

  if (isNocodeEditorConfirmationContinueReplyMessage(input.userMessage)) {
    return false
  }

  if (normalizeText(input.editorMode) === 'process-setting') {
    return false
  }

  return !isNocodeEditorCompleteNewFormIntent({
    userMessage: input.userMessage,
    editorMode: input.editorMode,
    activeFormId: input.activeFormId,
  })
}
