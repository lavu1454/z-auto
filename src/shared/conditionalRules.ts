import type {
  WorkshopConditionOperator,
  WorkshopCustomFieldDef,
  WorkshopCustomFieldType,
  WorkshopCustomValuePrimitive,
  WorkshopFieldOption,
  WorkshopFieldRuleGroup,
} from './types.ts';

export interface FieldRuleInputValue {
  value: WorkshopCustomValuePrimitive;
  attachmentId?: string;
  notApplicable?: boolean;
}

export interface EvaluatedFieldState {
  visible: boolean;
  required: boolean;
  requiredByRule: boolean;
}

export interface ConditionValidationError {
  code:
    | 'CONDITION_CYCLE_DETECTED'
    | 'INVALID_CONDITION_REFERENCE'
    | 'INCOMPATIBLE_CONDITION_OPERAND'
    | 'PROTECTED_FIELD_CONDITION_BLOCKED';
  fieldId: string;
  message: string;
  cyclePath?: string[];
}

export const OPERATOR_LABELS: Record<WorkshopConditionOperator, string> = {
  EQUALS: 'Equals',
  NOT_EQUALS: 'Does not equal',
  CONTAINS: 'Contains text',
  NOT_CONTAINS: 'Does not contain text',
  GT: 'Greater than (>)',
  LT: 'Less than (<)',
  GTE: 'Greater than or equal (>=)',
  LTE: 'Less than or equal (<=)',
  IS_EMPTY: 'Is empty / unanswered',
  IS_NOT_EMPTY: 'Is answered (not empty)',
};

export function getAllowedOperatorsForFieldType(
  type: WorkshopCustomFieldType,
): WorkshopConditionOperator[] {
  switch (type) {
    case 'NUMBER':
    case 'DATE':
      return ['EQUALS', 'NOT_EQUALS', 'GT', 'LT', 'GTE', 'LTE', 'IS_EMPTY', 'IS_NOT_EMPTY'];
    case 'YES_NO_NOT_CHECKED':
      return ['EQUALS', 'NOT_EQUALS', 'IS_EMPTY', 'IS_NOT_EMPTY'];
    case 'SINGLE_CHOICE':
      return ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'IS_EMPTY', 'IS_NOT_EMPTY'];
    case 'PHOTO_ATTACHMENT':
      return ['IS_EMPTY', 'IS_NOT_EMPTY'];
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    default:
      return ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'IS_EMPTY', 'IS_NOT_EMPTY'];
  }
}

export function isValueConsideredEmpty(
  fieldType: WorkshopCustomFieldType,
  raw: FieldRuleInputValue | undefined,
): boolean {
  if (!raw || raw.notApplicable) return true;
  if (fieldType === 'PHOTO_ATTACHMENT') {
    const att =
      typeof raw.attachmentId === 'string' && raw.attachmentId.trim()
        ? raw.attachmentId.trim()
        : typeof raw.value === 'string' && raw.value.trim()
          ? raw.value.trim()
          : '';
    return att.length === 0;
  }
  const v = raw.value;
  if (v === undefined || v === null) return true;
  if (typeof v === 'number') return !Number.isFinite(v);
  if (typeof v === 'boolean') return false; // explicit false is NEVER empty!
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (trimmed === '') return true;
    if (fieldType === 'YES_NO_NOT_CHECKED' && trimmed === 'NOT_CHECKED') return true;
    return false;
  }
  return true;
}

function normalizeCompareValue(
  fieldType: WorkshopCustomFieldType,
  rawValue: WorkshopCustomValuePrimitive,
): string | number | boolean | null {
  if (rawValue === undefined || rawValue === null) return null;
  if (fieldType === 'NUMBER') {
    const n = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
    return Number.isFinite(n) ? n : null;
  }
  if (fieldType === 'YES_NO_NOT_CHECKED') {
    if (rawValue === true || rawValue === 'YES' || rawValue === 'true') return true;
    if (rawValue === false || rawValue === 'NO' || rawValue === 'false') return false;
    if (rawValue === 'NOT_CHECKED') return 'NOT_CHECKED';
    return null;
  }
  if (typeof rawValue === 'string') {
    return rawValue.trim();
  }
  return rawValue;
}

function evaluateClause(
  clause: { sourceFieldId: string; operator: WorkshopConditionOperator; value?: WorkshopCustomValuePrimitive },
  sourceField: WorkshopCustomFieldDef | undefined,
  sourceState: EvaluatedFieldState | undefined,
  rawValue: FieldRuleInputValue | undefined,
): boolean {
  if (!sourceField || !sourceField.active) return false;
  if (sourceState && !sourceState.visible) {
    // Hidden upstream fields behave as empty / inactive so stale hidden drafts never trigger downstream rules
    return clause.operator === 'IS_EMPTY';
  }

  const empty = isValueConsideredEmpty(sourceField.type, rawValue);
  if (clause.operator === 'IS_EMPTY') return empty;
  if (clause.operator === 'IS_NOT_EMPTY') return !empty;
  if (empty) return false;

  const actualVal = rawValue?.value ?? null;

  if (sourceField.type === 'NUMBER') {
    const a = normalizeCompareValue('NUMBER', actualVal);
    const b = normalizeCompareValue('NUMBER', clause.value ?? null);
    if (typeof a !== 'number' || typeof b !== 'number') return false;
    switch (clause.operator) {
      case 'EQUALS':
        return a === b;
      case 'NOT_EQUALS':
        return a !== b;
      case 'GT':
        return a > b;
      case 'LT':
        return a < b;
      case 'GTE':
        return a >= b;
      case 'LTE':
        return a <= b;
      default:
        return false;
    }
  }

  if (sourceField.type === 'DATE') {
    const a = typeof actualVal === 'string' ? actualVal.trim() : '';
    const b = typeof clause.value === 'string' ? clause.value.trim() : '';
    if (!a || !b) return false;
    switch (clause.operator) {
      case 'EQUALS':
        return a === b;
      case 'NOT_EQUALS':
        return a !== b;
      case 'GT':
        return a > b;
      case 'LT':
        return a < b;
      case 'GTE':
        return a >= b;
      case 'LTE':
        return a <= b;
      default:
        return false;
    }
  }

  if (sourceField.type === 'YES_NO_NOT_CHECKED') {
    const a = normalizeCompareValue('YES_NO_NOT_CHECKED', actualVal);
    const b = normalizeCompareValue('YES_NO_NOT_CHECKED', clause.value ?? null);
    if (a === null || b === null || a === 'NOT_CHECKED') return false;
    if (clause.operator === 'EQUALS') return a === b;
    if (clause.operator === 'NOT_EQUALS') return a !== b;
    return false;
  }

  // SHORT_TEXT, LONG_TEXT, SINGLE_CHOICE
  const aStr = typeof actualVal === 'string' ? actualVal.trim() : String(actualVal ?? '').trim();
  const bStr = typeof clause.value === 'string' ? clause.value.trim() : String(clause.value ?? '').trim();
  const aLower = aStr.toLowerCase();
  const bLower = bStr.toLowerCase();

  switch (clause.operator) {
    case 'EQUALS':
      return aLower === bLower;
    case 'NOT_EQUALS':
      return aLower !== bLower;
    case 'CONTAINS':
      return bLower.length > 0 && aLower.includes(bLower);
    case 'NOT_CONTAINS':
      return bLower.length > 0 && !aLower.includes(bLower);
    default:
      return false;
  }
}

function evaluateRuleGroup(
  group: WorkshopFieldRuleGroup | null | undefined,
  fieldsById: Map<string, WorkshopCustomFieldDef>,
  statesById: Map<string, EvaluatedFieldState>,
  valuesById: Record<string, FieldRuleInputValue | undefined>,
): boolean | null {
  if (!group || !Array.isArray(group.clauses) || group.clauses.length === 0) {
    return null;
  }
  const results = group.clauses.map((cl) =>
    evaluateClause(
      cl,
      fieldsById.get(cl.sourceFieldId),
      statesById.get(cl.sourceFieldId),
      valuesById[cl.sourceFieldId],
    ),
  );
  return group.combinator === 'OR' ? results.some(Boolean) : results.every(Boolean);
}

function getFieldBaseRequired(field: WorkshopCustomFieldDef): boolean {
  if (field.section === 'INTAKE') return Boolean(field.requiredAtIntake);
  return Boolean(field.required);
}

export function isFieldProtectedAgainstHiding(field: WorkshopCustomFieldDef): boolean {
  return Boolean(
    field.lockedRequired ||
      (field.policyLayer === 'COMPANY' && (field.requiredAtIntake || field.required)),
  );
}

export interface DropdownDependencyValidationError {
  code:
    | 'INVALID_PARENT_FIELD'
    | 'PARENT_FIELD_REQUIRED'
    | 'DEPENDENT_CYCLE_DETECTED';
  fieldId: string;
  message: string;
  cyclePath?: string[];
}

export function validateDropdownParentChildFields(
  fields: WorkshopCustomFieldDef[],
): DropdownDependencyValidationError[] {
  const errors: DropdownDependencyValidationError[] = [];
  const fieldsById = new Map(fields.map((f) => [f.id, f]));

  for (const field of fields) {
    if (field.type !== 'SINGLE_CHOICE') continue;
    const parentId = field.parentFieldId?.trim() || '';
    if (field.choiceSource === 'DEPENDENT' && !parentId) {
      errors.push({
        code: 'PARENT_FIELD_REQUIRED',
        fieldId: field.id,
        message: `Dependent dropdown "${field.label}" must select a parent Single Choice field.`,
      });
      continue;
    }
    if (!parentId) continue;

    if (parentId === field.id) {
      errors.push({
        code: 'INVALID_PARENT_FIELD',
        fieldId: field.id,
        message: `Dropdown "${field.label}" cannot reference itself as its parent.`,
      });
      continue;
    }

    const parent = fieldsById.get(parentId);
    if (!parent) {
      errors.push({
        code: 'INVALID_PARENT_FIELD',
        fieldId: field.id,
        message: `Dropdown "${field.label}" references missing parent field "${parentId}".`,
      });
      continue;
    }
    if (parent.type !== 'SINGLE_CHOICE') {
      errors.push({
        code: 'INVALID_PARENT_FIELD',
        fieldId: field.id,
        message: `Parent field "${parent.label}" for "${field.label}" must be a Single Choice dropdown.`,
      });
      continue;
    }
    if (parent.section !== field.section) {
      errors.push({
        code: 'INVALID_PARENT_FIELD',
        fieldId: field.id,
        message: `Parent field "${parent.label}" must be in the same ${field.section} section as "${field.label}".`,
      });
      continue;
    }
    if (field.active && !parent.active) {
      errors.push({
        code: 'INVALID_PARENT_FIELD',
        fieldId: field.id,
        message: `Active dependent dropdown "${field.label}" cannot depend on inactive field "${parent.label}".`,
      });
    }
  }

  return errors;
}

/**
 * Validates field conditional rules for missing references, cross-section links,
 * incompatible operand types, protected-field hiding attempts, and circular graphs.
 */
export function validateFieldConditionalRules(
  fields: WorkshopCustomFieldDef[],
  resolvedChoicesByFieldId?: Record<string, WorkshopFieldOption[]>,
): ConditionValidationError[] {
  const errors: ConditionValidationError[] = [];
  const fieldsById = new Map(fields.map((f) => [f.id, f]));

  const validateGroup = (
    target: WorkshopCustomFieldDef,
    kind: 'visibility' | 'required',
    group: WorkshopFieldRuleGroup | null | undefined,
  ) => {
    if (!group || !group.clauses || group.clauses.length === 0) return;

    if (kind === 'visibility' && isFieldProtectedAgainstHiding(target)) {
      errors.push({
        code: 'PROTECTED_FIELD_CONDITION_BLOCKED',
        fieldId: target.id,
        message: `Protected or company-mandatory field "${target.label}" cannot be conditionally hidden.`,
      });
      return;
    }

    for (const clause of group.clauses) {
      if (!clause.sourceFieldId || clause.sourceFieldId === target.id) {
        errors.push({
          code: 'INVALID_CONDITION_REFERENCE',
          fieldId: target.id,
          message: `Condition on "${target.label}" cannot reference itself or an empty field.`,
        });
        continue;
      }

      const source = fieldsById.get(clause.sourceFieldId);
      if (!source) {
        errors.push({
          code: 'INVALID_CONDITION_REFERENCE',
          fieldId: target.id,
          message: `Condition on "${target.label}" references unknown field "${clause.sourceFieldId}".`,
        });
        continue;
      }

      if (target.active && !source.active) {
        errors.push({
          code: 'INVALID_CONDITION_REFERENCE',
          fieldId: target.id,
          message: `Condition on active field "${target.label}" cannot depend on inactive field "${source.label}".`,
        });
        continue;
      }

      if (source.section !== target.section) {
        errors.push({
          code: 'INVALID_CONDITION_REFERENCE',
          fieldId: target.id,
          message: `Condition on "${target.label}" (${target.section}) must reference a field in the same ${target.section} section ("${source.label}" is in ${source.section}).`,
        });
        continue;
      }

      const allowedOps = getAllowedOperatorsForFieldType(source.type);
      if (!allowedOps.includes(clause.operator)) {
        errors.push({
          code: 'INCOMPATIBLE_CONDITION_OPERAND',
          fieldId: target.id,
          message: `Operator "${OPERATOR_LABELS[clause.operator]}" is not supported for source field "${source.label}" (${source.type}).`,
        });
        continue;
      }

      if (clause.operator !== 'IS_EMPTY' && clause.operator !== 'IS_NOT_EMPTY') {
        const val = clause.value;
        if (source.type === 'NUMBER') {
          const num = typeof val === 'number' ? val : Number(String(val ?? '').trim());
          if (val === undefined || val === null || String(val).trim() === '' || !Number.isFinite(num)) {
            errors.push({
              code: 'INCOMPATIBLE_CONDITION_OPERAND',
              fieldId: target.id,
              message: `Condition on "${target.label}" comparing number field "${source.label}" requires a valid finite number.`,
            });
          }
        } else if (source.type === 'DATE') {
          const str = typeof val === 'string' ? val.trim() : '';
          if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
            errors.push({
              code: 'INCOMPATIBLE_CONDITION_OPERAND',
              fieldId: target.id,
              message: `Condition on "${target.label}" comparing date field "${source.label}" requires YYYY-MM-DD format.`,
            });
          }
        } else if (source.type === 'YES_NO_NOT_CHECKED') {
          const norm = normalizeCompareValue('YES_NO_NOT_CHECKED', val ?? null);
          if (norm !== true && norm !== false) {
            errors.push({
              code: 'INCOMPATIBLE_CONDITION_OPERAND',
              fieldId: target.id,
              message: `Condition on "${target.label}" comparing "${source.label}" requires Yes or No.`,
            });
          }
        } else if (source.type === 'SINGLE_CHOICE') {
          const str = typeof val === 'string' ? val.trim().toLowerCase() : '';
          const candidates = resolvedChoicesByFieldId?.[source.id] ?? source.options ?? [];
          const hasRuntimeOnlySource =
            source.choiceSource === 'BACKEND_ENTITY' &&
            (!resolvedChoicesByFieldId || !resolvedChoicesByFieldId[source.id]);
          const validChoice =
            hasRuntimeOnlySource ||
            candidates.some(
              (o) => o.id.toLowerCase() === str || o.label.trim().toLowerCase() === str,
            );
          if (!str || (clause.operator !== 'CONTAINS' && clause.operator !== 'NOT_CONTAINS' && !validChoice)) {
            errors.push({
              code: 'INCOMPATIBLE_CONDITION_OPERAND',
              fieldId: target.id,
              message: `Condition on "${target.label}" must compare "${source.label}" against one of its defined options.`,
            });
          }
        } else {
          const str = typeof val === 'string' ? val.trim() : String(val ?? '').trim();
          if (!str) {
            errors.push({
              code: 'INCOMPATIBLE_CONDITION_OPERAND',
              fieldId: target.id,
              message: `Condition on "${target.label}" comparing "${source.label}" requires a comparison value.`,
            });
          }
        }
      }
    }
  };

  for (const field of fields) {
    validateGroup(field, 'visibility', field.visibilityRule);
    validateGroup(field, 'required', field.requiredRule);
  }

  // Cycle detection via 3-color DFS across dependency graph (field -> sourceFieldId | parentFieldId)
  const deps = new Map<string, string[]>();
  for (const field of fields) {
    const out = new Set<string>();
    if (field.parentFieldId && fieldsById.has(field.parentFieldId)) {
      out.add(field.parentFieldId);
    }
    for (const cl of field.visibilityRule?.clauses ?? []) {
      if (cl.sourceFieldId && fieldsById.has(cl.sourceFieldId)) out.add(cl.sourceFieldId);
    }
    for (const cl of field.requiredRule?.clauses ?? []) {
      if (cl.sourceFieldId && fieldsById.has(cl.sourceFieldId)) out.add(cl.sourceFieldId);
    }
    deps.set(field.id, Array.from(out));
  }

  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];

  const dfs = (nodeId: string): string[] | null => {
    color.set(nodeId, 1);
    stack.push(nodeId);
    for (const nextId of deps.get(nodeId) ?? []) {
      const c = color.get(nextId) ?? 0;
      if (c === 1) {
        const idx = stack.indexOf(nextId);
        return [...stack.slice(idx), nextId];
      }
      if (c === 0) {
        const cycle = dfs(nextId);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    color.set(nodeId, 2);
    return null;
  };

  for (const field of fields) {
    if ((color.get(field.id) ?? 0) === 0) {
      const cycle = dfs(field.id);
      if (cycle) {
        const labels = cycle.map((id) => fieldsById.get(id)?.label ?? id);
        errors.push({
          code: 'CONDITION_CYCLE_DETECTED',
          fieldId: cycle[0],
          message: `Circular conditional dependency detected: ${labels.join(' -> ')}. Remove one dependency to break the loop.`,
          cyclePath: cycle,
        });
        break;
      }
    }
  }

  return errors;
}

/**
 * Evaluates visibility and dynamic requirement states in topological dependency order.
 */
export function evaluateCustomFieldsState(
  fields: WorkshopCustomFieldDef[],
  valuesById: Record<string, FieldRuleInputValue | undefined>,
): Record<string, EvaluatedFieldState> {
  const fieldsById = new Map(fields.map((f) => [f.id, f]));
  const orderedIds: string[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (id: string) => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const f = fieldsById.get(id);
    if (f) {
      for (const cl of f.visibilityRule?.clauses ?? []) {
        if (fieldsById.has(cl.sourceFieldId)) visit(cl.sourceFieldId);
      }
      for (const cl of f.requiredRule?.clauses ?? []) {
        if (fieldsById.has(cl.sourceFieldId)) visit(cl.sourceFieldId);
      }
    }
    visiting.delete(id);
    visited.add(id);
    orderedIds.push(id);
  };

  for (const f of fields) {
    visit(f.id);
  }

  const states = new Map<string, EvaluatedFieldState>();
  for (const id of orderedIds) {
    const field = fieldsById.get(id);
    if (!field || !field.active) {
      states.set(id, { visible: false, required: false, requiredByRule: false });
      continue;
    }

    let visible = true;
    const visEval = evaluateRuleGroup(field.visibilityRule, fieldsById, states, valuesById);
    if (visEval !== null) {
      visible = field.visibilityRule?.behavior === 'HIDE_WHEN' ? !visEval : visEval;
    }

    if (!visible) {
      states.set(id, { visible: false, required: false, requiredByRule: false });
      continue;
    }

    const reqEval = evaluateRuleGroup(field.requiredRule, fieldsById, states, valuesById);
    const requiredByRule = reqEval === true;
    const required = getFieldBaseRequired(field) || requiredByRule;

    states.set(id, {
      visible: true,
      required,
      requiredByRule,
    });
  }

  const out: Record<string, EvaluatedFieldState> = {};
  for (const [k, v] of states.entries()) out[k] = v;
  return out;
}
