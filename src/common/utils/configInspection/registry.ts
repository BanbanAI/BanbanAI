import type { ConfigInspectionRuleDefinition } from '@common/types/configInspection'

const FORMULA_MESSAGE_PREFIX = 'configInspection.rules'

export const configInspectionRuleDefinitions = {
  FORMULA_SYNTAX_ERROR: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_SYNTAX_ERROR.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_SYNTAX_ERROR.fixHint`,
  },
  FORMULA_REFERENCE_NOT_FOUND: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_REFERENCE_NOT_FOUND.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_REFERENCE_NOT_FOUND.fixHint`,
  },
  REFERENCE_IN_RECYCLE_BIN: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.REFERENCE_IN_RECYCLE_BIN.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.REFERENCE_IN_RECYCLE_BIN.fixHint`,
  },
  FORMULA_SELF_REFERENCE: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_SELF_REFERENCE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_SELF_REFERENCE.fixHint`,
  },
  FORMULA_CIRCULAR_REFERENCE: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_CIRCULAR_REFERENCE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_CIRCULAR_REFERENCE.fixHint`,
  },
  FORMULA_EMPTY: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_EMPTY.fixHint`,
  },
  FORMULA_UNKNOWN_FUNCTION: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_UNKNOWN_FUNCTION.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORMULA_UNKNOWN_FUNCTION.fixHint`,
  },
  FIELD_LABEL_EMPTY: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_LABEL_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_LABEL_EMPTY.fixHint`,
  },
  FIELD_SUBFORM_EMPTY: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_EMPTY.fixHint`,
  },
  FIELD_SUBFORM_COLUMN_MISSING: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_COLUMN_MISSING.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_COLUMN_MISSING.fixHint`,
  },
  FIELD_SUBFORM_RULE_REFERENCE_NOT_FOUND: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_RULE_REFERENCE_NOT_FOUND.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SUBFORM_RULE_REFERENCE_NOT_FOUND.fixHint`,
  },
  FIELD_RANGE_INVALID: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_RANGE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_RANGE_INVALID.fixHint`,
  },
  FIELD_CHOICE_OPTIONS_DUPLICATE: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_CHOICE_OPTIONS_DUPLICATE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_CHOICE_OPTIONS_DUPLICATE.fixHint`,
  },
  FIELD_SERIAL_RULE_INCOMPLETE: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SERIAL_RULE_INCOMPLETE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_SERIAL_RULE_INCOMPLETE.fixHint`,
  },
  FIELD_DISPLAY_CONTENT_EMPTY: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_DISPLAY_CONTENT_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_DISPLAY_CONTENT_EMPTY.fixHint`,
  },
  FIELD_FILE_LIMIT_INVALID: {
    severity: 'warning',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_FILE_LIMIT_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FIELD_FILE_LIMIT_INVALID.fixHint`,
  },
  amount_uppercase_missing_lower_amount: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.amount_uppercase_missing_lower_amount.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.amount_uppercase_missing_lower_amount.fixHint`,
  },
  amount_uppercase_invalid_lower_amount: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.amount_uppercase_invalid_lower_amount.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.amount_uppercase_invalid_lower_amount.fixHint`,
  },
  select_data_missing_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.select_data_missing_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.select_data_missing_source.fixHint`,
  },
  select_data_invalid_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.select_data_invalid_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.select_data_invalid_source.fixHint`,
  },
  related_data_missing_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.related_data_missing_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.related_data_missing_source.fixHint`,
  },
  related_data_invalid_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.related_data_invalid_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.related_data_invalid_source.fixHint`,
  },
  search_form_missing_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.search_form_missing_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.search_form_missing_source.fixHint`,
  },
  search_form_invalid_source: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.search_form_invalid_source.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.search_form_invalid_source.fixHint`,
  },
  enum_options_missing: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.enum_options_missing.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.enum_options_missing.fixHint`,
  },
  enum_source_field_missing: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.enum_source_field_missing.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.enum_source_field_missing.fixHint`,
  },
  enum_source_field_invalid: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.enum_source_field_invalid.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.enum_source_field_invalid.fixHint`,
  },
  auto_compute_missing_field: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_missing_field.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_missing_field.fixHint`,
  },
  auto_compute_invalid_field: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_invalid_field.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_invalid_field.fixHint`,
  },
  auto_compute_missing_formula: {
    severity: 'error',
    layer: 'field',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_missing_formula.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.auto_compute_missing_formula.fixHint`,
  },
  FORM_WIDGET_SCHEMA_MISMATCH: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_WIDGET_SCHEMA_MISMATCH.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_WIDGET_SCHEMA_MISMATCH.fixHint`,
  },
  FORM_FIELD_UID_DUPLICATE: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_FIELD_UID_DUPLICATE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_FIELD_UID_DUPLICATE.fixHint`,
  },
  FORM_FIELD_LABEL_DUPLICATE: {
    severity: 'warning',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_FIELD_LABEL_DUPLICATE.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_FIELD_LABEL_DUPLICATE.fixHint`,
  },
  FORM_SUBMIT_RULE_EMPTY: {
    severity: 'warning',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_SUBMIT_RULE_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_SUBMIT_RULE_EMPTY.fixHint`,
  },
  FORM_LINKAGE_SOURCE_INVALID: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_SOURCE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_SOURCE_INVALID.fixHint`,
  },
  FORM_LINKAGE_REFERENCE_NOT_FOUND: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_REFERENCE_NOT_FOUND.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_REFERENCE_NOT_FOUND.fixHint`,
  },
  FORM_LINKAGE_CIRCULAR: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_CIRCULAR.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_LINKAGE_CIRCULAR.fixHint`,
  },
  FORM_VISIBILITY_RULE_INVALID: {
    severity: 'error',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_VISIBILITY_RULE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_VISIBILITY_RULE_INVALID.fixHint`,
  },
  FORM_NO_INPUT_FIELDS: {
    severity: 'warning',
    layer: 'form',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FORM_NO_INPUT_FIELDS.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FORM_NO_INPUT_FIELDS.fixHint`,
  },
  FLOW_STRUCTURE_INVALID: {
    severity: 'warning',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_STRUCTURE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_STRUCTURE_INVALID.fixHint`,
  },
  FLOW_NODE_REFERENCE_INVALID: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_REFERENCE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_REFERENCE_INVALID.fixHint`,
  },
  FLOW_APPROVER_EMPTY: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_APPROVER_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_APPROVER_EMPTY.fixHint`,
  },
  FLOW_BRANCH_EMPTY: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_BRANCH_EMPTY.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_BRANCH_EMPTY.fixHint`,
  },
  FLOW_MESSAGE_FIELD_BINDING_INVALID: {
    severity: 'warning',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_MESSAGE_FIELD_BINDING_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_MESSAGE_FIELD_BINDING_INVALID.fixHint`,
  },
  FLOW_TIMEOUT_INVALID: {
    severity: 'warning',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_TIMEOUT_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_TIMEOUT_INVALID.fixHint`,
  },
  FLOW_NODE_CONFIG_MISSING: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_CONFIG_MISSING.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_CONFIG_MISSING.fixHint`,
  },
  FLOW_FIELD_REFERENCE_INVALID: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_FIELD_REFERENCE_INVALID.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_FIELD_REFERENCE_INVALID.fixHint`,
  },
  FLOW_NODE_FORMULA_SYNTAX_ERROR: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_FORMULA_SYNTAX_ERROR.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_FORMULA_SYNTAX_ERROR.fixHint`,
  },
  FLOW_NODE_FORMULA_UNKNOWN_FUNCTION: {
    severity: 'error',
    layer: 'flow',
    messageKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_FORMULA_UNKNOWN_FUNCTION.message`,
    fixHintKey: `${FORMULA_MESSAGE_PREFIX}.FLOW_NODE_FORMULA_UNKNOWN_FUNCTION.fixHint`,
  },
} as const satisfies Record<string, ConfigInspectionRuleDefinition>

export type ConfigInspectionIssueCode = keyof typeof configInspectionRuleDefinitions

export const getConfigInspectionRuleDefinition = (code: string): ConfigInspectionRuleDefinition => (
  configInspectionRuleDefinitions[code as ConfigInspectionIssueCode]
  || {
    severity: 'error',
    layer: 'field',
    messageKey: 'configInspection.rules.UNKNOWN.message',
    fixHintKey: 'configInspection.rules.UNKNOWN.fixHint',
  }
)
