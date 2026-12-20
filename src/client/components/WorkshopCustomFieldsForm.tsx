import { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, RefreshCw, Trash2 } from 'lucide-react';
import { api, ApiError } from '../api';
import {
  evaluateCustomFieldsState,
  type FieldRuleInputValue,
} from '../../shared/conditionalRules';
import type {
  IntakeAttachment,
  WorkshopChecklistItemDef,
  WorkshopCustomChecklistStatus,
  WorkshopCustomChecklistValue,
  WorkshopCustomChecklistValueInput,
  WorkshopCustomFieldDef,
  WorkshopCustomFieldValue,
  WorkshopCustomFieldValueInput,
  WorkshopCustomValuePrimitive,
  WorkshopFieldOption,
  WorkshopPinnedDropdownMaster,
  WorkshopSetupSection,
} from '../../shared/types';

export interface CustomFieldDraftState {
  value: WorkshopCustomValuePrimitive;
  attachmentId?: string;
  notApplicable: boolean;
  naReason: string;
}

export interface CustomChecklistDraftState {
  status: WorkshopCustomChecklistStatus;
  note: string;
  naReason: string;
}

function toRuleInputMap(
  drafts: Record<string, CustomFieldDraftState>,
): Record<string, FieldRuleInputValue> {
  const out: Record<string, FieldRuleInputValue> = {};
  for (const [k, d] of Object.entries(drafts)) {
    out[k] = {
      value: d.value,
      attachmentId: d.attachmentId,
      notApplicable: d.notApplicable,
    };
  }
  return out;
}

export function buildFieldInputsFromDraft(
  fields: WorkshopCustomFieldDef[],
  drafts: Record<string, CustomFieldDraftState>,
): WorkshopCustomFieldValueInput[] {
  const activeFields = fields.filter((f) => f.active);
  const evaluatedStates = evaluateCustomFieldsState(activeFields, toRuleInputMap(drafts));
  const inputs: WorkshopCustomFieldValueInput[] = [];
  for (const field of activeFields) {
    if (evaluatedStates[field.id]?.visible === false) continue;
    const d = drafts[field.id];
    if (!d) continue;
    if (d.notApplicable) {
      inputs.push({
        fieldId: field.id,
        notApplicable: true,
        naReason: d.naReason.trim() || undefined,
      });
      continue;
    }
    if (field.type === 'NUMBER') {
      if (d.value === '' || d.value === null || d.value === undefined) continue;
      inputs.push({
        fieldId: field.id,
        value: typeof d.value === 'number' ? d.value : String(d.value).trim(),
      });
      continue;
    }
    if (field.type === 'YES_NO_NOT_CHECKED') {
      inputs.push({
        fieldId: field.id,
        value: d.value === true || d.value === false ? d.value : 'NOT_CHECKED',
      });
      continue;
    }
    if (field.type === 'PHOTO_ATTACHMENT') {
      const attId =
        typeof d.attachmentId === 'string' && d.attachmentId.trim()
          ? d.attachmentId.trim()
          : typeof d.value === 'string' && d.value.trim()
            ? d.value.trim()
            : '';
      if (attId) {
        inputs.push({ fieldId: field.id, value: attId, attachmentId: attId });
      }
      continue;
    }
    if (typeof d.value === 'string' && d.value.trim() !== '') {
      inputs.push({ fieldId: field.id, value: d.value.trim() });
    }
  }
  return inputs;
}

export function buildChecklistInputsFromDraft(
  items: WorkshopChecklistItemDef[],
  drafts: Record<string, CustomChecklistDraftState>,
): WorkshopCustomChecklistValueInput[] {
  return items
    .filter((item) => item.active)
    .map((item) => {
      const d = drafts[item.id];
      return {
        itemId: item.id,
        status: d?.status ?? 'NOT_CHECKED',
        ...(d?.note?.trim() ? { note: d.note.trim() } : {}),
        ...(d?.status === 'NA' && d.naReason.trim() ? { naReason: d.naReason.trim() } : {}),
      };
    });
}

export function draftsFromSavedFieldValues(
  saved: WorkshopCustomFieldValue[] | undefined,
): Record<string, CustomFieldDraftState> {
  const out: Record<string, CustomFieldDraftState> = {};
  for (const val of saved ?? []) {
    out[val.fieldId] = {
      value: val.value ?? null,
      ...(val.attachmentId ? { attachmentId: val.attachmentId } : {}),
      notApplicable: Boolean(val.notApplicable),
      naReason: val.naReason ?? '',
    };
  }
  return out;
}

export function draftsFromSavedChecklistValues(
  saved: WorkshopCustomChecklistValue[] | undefined,
): Record<string, CustomChecklistDraftState> {
  const out: Record<string, CustomChecklistDraftState> = {};
  for (const val of saved ?? []) {
    out[val.itemId] = {
      status: val.status,
      note: val.note ?? '',
      naReason: val.naReason ?? '',
    };
  }
  return out;
}

function PhotoFieldPreview({
  bookingId,
  attachment,
}: {
  bookingId: string;
  attachment: IntakeAttachment;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setObjectUrl(null);
    setErrMsg(null);
    api
      .fetchBookingAttachmentBlob(bookingId, attachment.id)
      .then(({ blob }) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setObjectUrl(url);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrMsg(
          err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to verify image.',
        );
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [bookingId, attachment.id]);

  if (errMsg) {
    return (
      <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-2 break-words">
        {errMsg}
      </div>
    );
  }

  if (!objectUrl) {
    return (
      <div className="h-24 w-32 rounded-lg border border-[#DCE4EE] bg-slate-100 flex items-center justify-center text-[11px] text-slate-500">
        Verifying...
      </div>
    );
  }

  return (
    <img
      src={objectUrl}
      alt={attachment.caption || attachment.originalFilename}
      className="h-24 w-32 object-cover rounded-lg border border-[#DCE4EE] bg-white shrink-0"
    />
  );
}

interface WorkshopCustomFieldsFormProps {
  section: WorkshopSetupSection;
  fields: WorkshopCustomFieldDef[];
  values: Record<string, CustomFieldDraftState>;
  onChangeValue: (fieldId: string, next: CustomFieldDraftState) => void;
  fieldErrors?: Record<string, string>;
  checklistItems?: WorkshopChecklistItemDef[];
  checklistValues?: Record<string, CustomChecklistDraftState>;
  onChangeChecklist?: (itemId: string, next: CustomChecklistDraftState) => void;
  checklistErrors?: Record<string, string>;
  disabled?: boolean;
  setupLabel?: string | null;
  setupVersionNumber?: number | null;
  compact?: boolean;
  bookingId?: string;
  jobId?: string;
  taskId?: string;
  repairType?: string;
  branchId?: string;
  serviceType?: string;
  pinnedDropdownMasters?: WorkshopPinnedDropdownMaster[];
  previewDraftFields?: WorkshopCustomFieldDef[];
  intakeAttachments?: IntakeAttachment[];
  onUploadPhoto?: (fieldId: string, file: File, caption?: string) => Promise<IntakeAttachment>;
  uploadingFieldId?: string | null;
  previewMode?: boolean;
}

const INPUT_CLASS =
  'w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF] disabled:bg-slate-50 disabled:text-slate-500';

export function WorkshopCustomFieldsForm({
  section,
  fields,
  values,
  onChangeValue,
  fieldErrors = {},
  checklistItems = [],
  checklistValues = {},
  onChangeChecklist,
  checklistErrors = {},
  disabled = false,
  setupLabel,
  setupVersionNumber,
  compact = false,
  bookingId,
  jobId,
  taskId,
  repairType,
  branchId,
  serviceType,
  pinnedDropdownMasters = [],
  previewDraftFields,
  intakeAttachments = [],
  onUploadPhoto,
  uploadingFieldId = null,
  previewMode = false,
}: WorkshopCustomFieldsFormProps) {
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({});
  const [remoteChoicesByFieldId, setRemoteChoicesByFieldId] = useState<
    Record<string, WorkshopFieldOption[]>
  >({});
  const [loadingChoiceFieldIds, setLoadingChoiceFieldIds] = useState<Record<string, boolean>>({});
  const [choiceLoadErrors, setChoiceLoadErrors] = useState<Record<string, string>>({});

  const activeFields = useMemo(
    () =>
      fields
        .filter((f) => f.active && f.section === section)
        .slice()
        .sort((a, b) => a.order - b.order),
    [fields, section],
  );

  const fieldsById = useMemo(
    () => new Map(activeFields.map((f) => [f.id, f])),
    [activeFields],
  );

  const evaluatedStates = evaluateCustomFieldsState(activeFields, toRuleInputMap(values));
  const visibleFields = activeFields.filter((f) => evaluatedStates[f.id]?.visible !== false);
  const hiddenCount = activeFields.length - visibleFields.length;

  const getLocalOptionsForField = useCallback(
    (
      field: WorkshopCustomFieldDef,
      overrideValues?: Record<string, CustomFieldDraftState>,
    ): WorkshopFieldOption[] | null => {
      const valueMap = overrideValues ?? values;
      const source = field.choiceSource ?? 'STATIC';
      const parentId = field.parentFieldId?.trim() || null;
      const parentState = parentId ? valueMap[parentId] : undefined;
      const parentVal =
        parentId && parentState && !parentState.notApplicable && typeof parentState.value === 'string'
          ? parentState.value.trim()
          : '';

      if (source === 'BACKEND_ENTITY' || field.backendEntitySource) {
        return null;
      }

      if (parentId && !parentVal) {
        return [];
      }

      let rawItems: WorkshopFieldOption[] | null = null;
      if (field.masterId) {
        const pinned = pinnedDropdownMasters.find((m) => m.masterId === field.masterId);
        if (pinned) {
          rawItems = pinned.items;
        } else {
          return null;
        }
      } else {
        rawItems = field.options ?? [];
      }

      const parentLower = parentVal.toLowerCase();
      return rawItems
        .filter((opt) => opt.active !== false)
        .filter((opt) => {
          if (!parentId) return true;
          return (opt.parentOptionIds ?? []).some((pid) => pid.toLowerCase() === parentLower);
        })
        .slice()
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    },
    [pinnedDropdownMasters, values],
  );

  // Build stable dependency key for fields requiring backend choice resolution
  const choiceResolutionKey = useMemo(
    () =>
      activeFields
        .filter((f) => f.type === 'SINGLE_CHOICE')
        .map((f) => {
          const parentVal =
            f.parentFieldId && !values[f.parentFieldId]?.notApplicable && typeof values[f.parentFieldId]?.value === 'string'
              ? String(values[f.parentFieldId]?.value ?? '')
              : '';
          return `${f.id}:${f.choiceSource ?? 'STATIC'}:${f.masterId ?? ''}:${f.backendEntitySource ?? ''}:${f.parentFieldId ?? ''}=${parentVal}`;
        })
        .join('|'),
    [activeFields, values],
  );

  useEffect(() => {
    if (!branchId) return;
    let cancelled = false;

    const fieldsToResolve = activeFields.filter((f) => {
      if (f.type !== 'SINGLE_CHOICE') return false;
      const source = f.choiceSource ?? 'STATIC';
      if (source === 'BACKEND_ENTITY' || Boolean(f.backendEntitySource)) return true;
      if ((source === 'MASTER_DATA' || source === 'DEPENDENT') && f.masterId) {
        if (previewDraftFields) return true;
        return !pinnedDropdownMasters.some((m) => m.masterId === f.masterId);
      }
      return false;
    });

    if (fieldsToResolve.length === 0) return;

    for (const field of fieldsToResolve) {
      const parentId = field.parentFieldId?.trim() || null;
      const parentState = parentId ? values[parentId] : undefined;
      const parentValue =
        parentId && parentState && !parentState.notApplicable && typeof parentState.value === 'string'
          ? parentState.value.trim()
          : null;

      if ((field.choiceSource === 'DEPENDENT' || parentId) && !parentValue) {
        setRemoteChoicesByFieldId((prev) => ({ ...prev, [field.id]: [] }));
        setChoiceLoadErrors((prev) => {
          if (!prev[field.id]) return prev;
          const copy = { ...prev };
          delete copy[field.id];
          return copy;
        });
        continue;
      }

      setLoadingChoiceFieldIds((prev) => ({ ...prev, [field.id]: true }));
      api
        .resolveWorkshopFieldChoices({
          branchId,
          ...(serviceType ? { serviceType } : {}),
          ...(bookingId ? { bookingId } : {}),
          ...(jobId ? { jobId } : {}),
          ...(taskId ? { taskId } : {}),
          ...(repairType ? { repairType } : {}),
          fieldId: field.id,
          ...(parentValue ? { parentValue } : {}),
          ...(previewDraftFields ? { draftFields: previewDraftFields } : {}),
        })
        .then((res) => {
          if (cancelled) return;
          setRemoteChoicesByFieldId((prev) => ({ ...prev, [field.id]: res.options }));
          setChoiceLoadErrors((prev) => {
            if (!prev[field.id]) return prev;
            const copy = { ...prev };
            delete copy[field.id];
            return copy;
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setChoiceLoadErrors((prev) => ({
            ...prev,
            [field.id]: err instanceof ApiError ? err.message : 'Unable to load choices.',
          }));
        })
        .finally(() => {
          if (!cancelled) {
            setLoadingChoiceFieldIds((prev) => ({ ...prev, [field.id]: false }));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    activeFields,
    bookingId,
    branchId,
    choiceResolutionKey,
    jobId,
    pinnedDropdownMasters,
    previewDraftFields,
    repairType,
    serviceType,
    taskId,
    values,
  ]);

  const handleFieldValueChange = useCallback(
    (fieldId: string, next: CustomFieldDraftState) => {
      onChangeValue(fieldId, next);

      const changedField = fieldsById.get(fieldId);
      if (!changedField || changedField.type !== 'SINGLE_CHOICE') return;

      // Cascade-clear invalid descendant SINGLE_CHOICE selections when a parent value changes
      const simulatedValues: Record<string, CustomFieldDraftState> = {
        ...values,
        [fieldId]: next,
      };
      const queue: string[] = [fieldId];
      const visited = new Set<string>([fieldId]);

      while (queue.length > 0) {
        const currParentId = queue.shift()!;
        const parentState = simulatedValues[currParentId];
        const parentVal =
          parentState && !parentState.notApplicable && typeof parentState.value === 'string'
            ? parentState.value.trim()
            : '';

        for (const child of activeFields) {
          if (child.type !== 'SINGLE_CHOICE' || child.parentFieldId !== currParentId) continue;
          if (visited.has(child.id)) continue;
          visited.add(child.id);

          const childState = simulatedValues[child.id];
          const childVal =
            childState && !childState.notApplicable && typeof childState.value === 'string'
              ? childState.value.trim()
              : '';

          let shouldClear = false;
          if (childVal) {
            if (!parentVal) {
              shouldClear = true;
            } else {
              const localNext = getLocalOptionsForField(child, simulatedValues);
              if (localNext === null) {
                // Backend / non-pinned master list: clear stale selection pending fresh load
                shouldClear = true;
              } else {
                const stillValid = localNext.some(
                  (o) => o.id.toLowerCase() === childVal.toLowerCase(),
                );
                if (!stillValid) shouldClear = true;
              }
            }
          }

          if (shouldClear && childState) {
            const cleared: CustomFieldDraftState = { ...childState, value: '' };
            simulatedValues[child.id] = cleared;
            onChangeValue(child.id, cleared);
          }
          queue.push(child.id);
        }
      }
    },
    [activeFields, fieldsById, getLocalOptionsForField, onChangeValue, values],
  );

  const activeChecklist =
    section === 'INTAKE'
      ? checklistItems
          .filter((c) => c.active && (c.section ?? 'INTAKE') !== 'TASK')
          .slice()
          .sort((a, b) => a.order - b.order)
      : section === 'TASK'
        ? checklistItems
            .filter((c) => c.active && c.section === 'TASK')
            .slice()
            .sort((a, b) => a.order - b.order)
        : [];

  if (activeFields.length === 0 && activeChecklist.length === 0) {
    return null;
  }

  return (
    <div
      className={`border border-[#DCE4EE] bg-[#F8FAFC] rounded-xl ${
        compact ? 'p-3 space-y-3' : 'p-4 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[#0F172A]">
            {section === 'INTAKE'
              ? 'Service-Specific Intake Fields'
              : section === 'TASK'
                ? 'Per-Task Diagnostic Fields'
                : 'Service-Specific Diagnosis Fields'}
          </div>
          {setupLabel && (
            <div className="text-[12px] text-[#475569] truncate">
              {setupLabel}
              {typeof setupVersionNumber === 'number' && setupVersionNumber > 0
                ? ` · v${setupVersionNumber}`
                : ''}
            </div>
          )}
        </div>
        <span className="text-[11px] font-medium text-[#334155] bg-white border border-[#DCE4EE] px-2 py-0.5 rounded-md whitespace-nowrap">
          {section === 'INTAKE'
            ? 'Recorded at inspection'
            : section === 'TASK'
              ? 'Pinned per approved task'
              : 'Diagnostic record'}
        </span>
      </div>

      {hiddenCount > 0 && (
        <div className="text-[11px] text-[#475569] bg-white/80 border border-dashed border-[#CBD5E1] rounded-lg px-2.5 py-1.5">
          {hiddenCount} conditional field{hiddenCount === 1 ? ' is' : 's are'} hidden based on current entries.
        </div>
      )}

      {visibleFields.length > 0 && (
        <div className={`grid gap-3 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {visibleFields.map((field) => {
            const evalState = evaluatedStates[field.id] ?? {
              visible: true,
              required: section === 'INTAKE' ? Boolean(field.requiredAtIntake) : Boolean(field.required),
              requiredByRule: false,
            };
            const state: CustomFieldDraftState = values[field.id] ?? {
              value: field.type === 'YES_NO_NOT_CHECKED' ? 'NOT_CHECKED' : '',
              notApplicable: false,
              naReason: '',
            };
            const inputId = `ws-field-${section.toLowerCase()}-${field.id}`;
            const err = fieldErrors[field.id];
            const isFullWidth = field.type === 'LONG_TEXT' || field.type === 'PHOTO_ATTACHMENT';

            return (
              <div
                key={field.id}
                className={`space-y-1.5 min-w-0 ${isFullWidth && !compact ? 'sm:col-span-2' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <label
                    htmlFor={inputId}
                    className="text-[12px] font-semibold text-[#1E293B] leading-snug"
                  >
                    {field.label}
                    {field.tamilLabel ? (
                      <span className="font-normal text-[#475569]"> · {field.tamilLabel}</span>
                    ) : null}
                    {field.unit ? (
                      <span className="font-normal text-[#475569]"> ({field.unit})</span>
                    ) : null}
                    {evalState.required && (
                      <span className="text-red-600 ml-0.5" aria-hidden="true">
                        *
                      </span>
                    )}
                    {evalState.requiredByRule && (
                      <span className="ml-1.5 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                        Required by condition
                      </span>
                    )}
                    {section === 'DIAGNOSIS' &&
                      evalState.required &&
                      field.validationCheckpoint === 'BEFORE_ESTIMATE' && (
                        <span className="ml-1.5 text-[10px] font-medium text-[#1E3A8A] bg-[#EAF1FF] border border-[#BFDBFE] px-1.5 py-0.5 rounded">
                          Before estimate
                        </span>
                      )}
                    {section === 'TASK' &&
                      evalState.required &&
                      field.validationCheckpoint === 'BEFORE_TASK_COMPLETE' && (
                        <span className="ml-1.5 text-[10px] font-medium text-[#1E3A8A] bg-[#EAF1FF] border border-[#BFDBFE] px-1.5 py-0.5 rounded">
                          Before task complete
                        </span>
                      )}
                    {section === 'TASK' &&
                      evalState.required &&
                      field.validationCheckpoint === 'PRE_QC_SUBMIT_AND_RELEASE_GATE' && (
                        <span className="ml-1.5 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                          Before QC &amp; release
                        </span>
                      )}
                  </label>
                  {field.allowNotApplicable && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#475569] shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={state.notApplicable}
                        disabled={disabled}
                        onChange={(e) =>
                          handleFieldValueChange(field.id, {
                            ...state,
                            notApplicable: e.target.checked,
                            value: e.target.checked
                              ? null
                              : field.type === 'YES_NO_NOT_CHECKED'
                                ? 'NOT_CHECKED'
                                : '',
                          })
                        }
                        className="rounded border-slate-300 text-[#155EEF]"
                      />
                      <span>N/A</span>
                    </label>
                  )}
                </div>

                {state.notApplicable ? (
                  <input
                    id={inputId}
                    type="text"
                    disabled={disabled}
                    placeholder="Reason why not applicable..."
                    value={state.naReason}
                    onChange={(e) =>
                      handleFieldValueChange(field.id, { ...state, naReason: e.target.value })
                    }
                    className={INPUT_CLASS}
                  />
                ) : field.type === 'SHORT_TEXT' ? (
                  <input
                    id={inputId}
                    type="text"
                    disabled={disabled}
                    maxLength={200}
                    value={typeof state.value === 'string' ? state.value : ''}
                    onChange={(e) =>
                      handleFieldValueChange(field.id, { ...state, value: e.target.value })
                    }
                    className={INPUT_CLASS}
                    placeholder="Enter plain text observation"
                  />
                ) : field.type === 'LONG_TEXT' ? (
                  <textarea
                    id={inputId}
                    rows={2}
                    disabled={disabled}
                    maxLength={2000}
                    value={typeof state.value === 'string' ? state.value : ''}
                    onChange={(e) =>
                      handleFieldValueChange(field.id, { ...state, value: e.target.value })
                    }
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF] disabled:bg-slate-50"
                    placeholder="Enter detailed observations"
                  />
                ) : field.type === 'NUMBER' ? (
                  <div className="flex items-center gap-2">
                    <input
                      id={inputId}
                      type="number"
                      step="any"
                      disabled={disabled}
                      min={field.min}
                      max={field.max}
                      value={
                        state.value === null || state.value === undefined
                          ? ''
                          : String(state.value)
                      }
                      onChange={(e) =>
                        handleFieldValueChange(field.id, {
                          ...state,
                          value: e.target.value,
                        })
                      }
                      className={INPUT_CLASS}
                      placeholder={
                        field.min !== undefined || field.max !== undefined
                          ? `Enter number (${field.min ?? 'any'} to ${field.max ?? 'any'})`
                          : 'Enter measured value'
                      }
                    />
                    {field.unit && (
                      <span className="text-[12px] font-medium text-[#334155] whitespace-nowrap shrink-0">
                        {field.unit}
                      </span>
                    )}
                  </div>
                ) : field.type === 'SINGLE_CHOICE' ? (
                  (() => {
                    const parentId = field.parentFieldId?.trim() || null;
                    const parentField = parentId ? fieldsById.get(parentId) : undefined;
                    const parentState = parentId ? values[parentId] : undefined;
                    const parentVal =
                      parentId && parentState && !parentState.notApplicable && typeof parentState.value === 'string'
                        ? parentState.value.trim()
                        : '';
                    const waitingOnParent = Boolean(
                      (field.choiceSource === 'DEPENDENT' || parentId) && !parentVal,
                    );
                    const localOpts = getLocalOptionsForField(field);
                    const resolvedOptions =
                      remoteChoicesByFieldId[field.id] ??
                      localOpts ??
                      (field.options ?? []).filter((o) => o.active !== false);
                    const currentVal = typeof state.value === 'string' ? state.value : '';
                    const hasCurrentInOptions =
                      !currentVal ||
                      resolvedOptions.some((o) => o.id.toLowerCase() === currentVal.toLowerCase());
                    const isLoadingChoices = Boolean(loadingChoiceFieldIds[field.id]);
                    const choiceErr = choiceLoadErrors[field.id];

                    return (
                      <div className="space-y-1">
                        <select
                          id={inputId}
                          disabled={disabled || waitingOnParent}
                          value={currentVal}
                          onChange={(e) =>
                            handleFieldValueChange(field.id, { ...state, value: e.target.value })
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="">
                            {waitingOnParent
                              ? `Select ${parentField?.label ?? 'parent option'} first...`
                              : isLoadingChoices
                                ? 'Loading live options...'
                                : 'Select an option...'}
                          </option>
                          {resolvedOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.tamilLabel ? `${opt.label} (${opt.tamilLabel})` : opt.label}
                            </option>
                          ))}
                          {!hasCurrentInOptions && currentVal && (
                            <option value={currentVal}>{currentVal} (Saved selection)</option>
                          )}
                        </select>
                        {field.choiceSource === 'BACKEND_ENTITY' && (
                          <div className="text-[10px] text-[#64748B]">
                            Live authorized Z Auto choices ({field.backendEntitySource?.replace(/_/g, ' ').toLowerCase()})
                          </div>
                        )}
                        {choiceErr && (
                          <div className="text-[11px] text-amber-800">{choiceErr}</div>
                        )}
                      </div>
                    );
                  })()
                ) : field.type === 'YES_NO_NOT_CHECKED' ? (
                  <select
                    id={inputId}
                    disabled={disabled}
                    value={
                      state.value === true
                        ? 'YES'
                        : state.value === false
                          ? 'NO'
                          : 'NOT_CHECKED'
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      handleFieldValueChange(field.id, {
                        ...state,
                        value: v === 'YES' ? true : v === 'NO' ? false : 'NOT_CHECKED',
                      });
                    }}
                    className={INPUT_CLASS}
                  >
                    <option value="NOT_CHECKED">Not checked</option>
                    <option value="YES">Yes</option>
                    <option value="NO">No</option>
                  </select>
                ) : field.type === 'PHOTO_ATTACHMENT' ? (
                  (() => {
                    const selectedAttId =
                      typeof state.attachmentId === 'string' && state.attachmentId.trim()
                        ? state.attachmentId.trim()
                        : typeof state.value === 'string' && state.value.trim()
                          ? state.value.trim()
                          : '';
                    const matchedAtt = selectedAttId
                      ? intakeAttachments.find((a) => a.id === selectedAttId) ?? null
                      : null;
                    const isUploading = uploadingFieldId === field.id;
                    const localPhotoErr = photoErrors[field.id];

                    return (
                      <div className="rounded-lg border border-[#DCE4EE] bg-white p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A8A] bg-[#EAF1FF] border border-[#BFDBFE] px-2 py-0.5 rounded">
                            <Camera className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Intake photo only · Not repair proof</span>
                          </span>
                          <span className="text-[11px] text-[#64748B]">PNG/JPEG, max 5 MiB</span>
                        </div>

                        {previewMode ? (
                          <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-4 text-center text-[12px] text-[#475569]">
                            Preview: Advisor uploads an arrival photograph here during intake
                            inspection.
                          </div>
                        ) : (
                          <>
                            {matchedAtt && bookingId && (
                              <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] p-2.5">
                                <PhotoFieldPreview bookingId={bookingId} attachment={matchedAtt} />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="text-[12px] font-semibold text-[#0F172A] break-all">
                                    {matchedAtt.originalFilename}
                                  </div>
                                  <div className="text-[11px] text-[#475569]">
                                    {(matchedAtt.byteSize / 1024).toFixed(1)} KB ·{' '}
                                    {matchedAtt.detectedMime} · SHA-256 verified
                                  </div>
                                  {!disabled && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onChangeValue(field.id, {
                                          ...state,
                                          value: '',
                                          attachmentId: undefined,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 hover:underline pt-0.5"
                                    >
                                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                                      <span>Clear selection</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              <label
                                htmlFor={inputId}
                                className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-medium rounded-lg border transition-colors ${
                                  disabled || isUploading || !onUploadPhoto
                                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                    : 'bg-[#EAF1FF] hover:bg-blue-100 text-[#155EEF] border-blue-200 cursor-pointer'
                                }`}
                              >
                                {isUploading ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {isUploading
                                    ? 'Uploading & verifying...'
                                    : matchedAtt
                                      ? 'Replace Photograph'
                                      : 'Upload Photograph'}
                                </span>
                                <input
                                  id={inputId}
                                  type="file"
                                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                                  disabled={disabled || isUploading || !onUploadPhoto}
                                  className="sr-only"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file || !onUploadPhoto) return;
                                    setPhotoErrors((prev) => {
                                      const next = { ...prev };
                                      delete next[field.id];
                                      return next;
                                    });
                                    void onUploadPhoto(field.id, file, field.label).catch(
                                      (uploadErr: unknown) => {
                                        const message =
                                          uploadErr instanceof ApiError
                                            ? `${uploadErr.code}: ${uploadErr.message}`
                                            : 'Upload failed. Please try a valid PNG or JPEG image.';
                                        setPhotoErrors((prev) => ({ ...prev, [field.id]: message }));
                                      },
                                    );
                                  }}
                                />
                              </label>
                              {!matchedAtt && (
                                <span className="text-[11px] text-[#64748B]">
                                  No photograph attached yet
                                </span>
                              )}
                            </div>

                            {localPhotoErr && (
                              <div className="text-[11px] font-medium text-red-700 break-words" role="alert">
                                {localPhotoErr}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <input
                    id={inputId}
                    type="date"
                    disabled={disabled}
                    value={typeof state.value === 'string' ? state.value : ''}
                    onChange={(e) =>
                      handleFieldValueChange(field.id, { ...state, value: e.target.value })
                    }
                    className={INPUT_CLASS}
                  />
                )}

                {field.helperText && (
                  <div className="text-[11px] text-[#475569]">{field.helperText}</div>
                )}
                {field.type === 'NUMBER' &&
                  (field.min !== undefined || field.max !== undefined) && (
                    <div className="text-[11px] text-[#64748B]">
                      Input validation range: {field.min ?? '—'} to {field.max ?? '—'}
                      {field.unit ? ` ${field.unit}` : ''} (entry check only, not an OEM limit).
                    </div>
                  )}
                {err && (
                  <div className="text-[11px] font-medium text-red-700" role="alert">
                    {err}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {activeChecklist.length > 0 && onChangeChecklist && (
        <div className="space-y-2.5 pt-2 border-t border-[#DCE4EE]">
          <div className="text-[12px] font-semibold text-[#1E293B]">
            {section === 'TASK'
              ? 'Task Completion Checklist'
              : 'Service-Specific Inspection Checklist'}
          </div>
          <div className="space-y-2">
            {activeChecklist.map((item) => {
              const state: CustomChecklistDraftState = checklistValues[item.id] ?? {
                status: 'NOT_CHECKED',
                note: '',
                naReason: '',
              };
              const selectId = `ws-chk-${item.id}`;
              const err = checklistErrors[item.id];
              return (
                <div
                  key={item.id}
                  className="bg-white border border-[#DCE4EE] rounded-lg p-2.5 space-y-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <label htmlFor={selectId} className="text-[12px] font-semibold text-[#0F172A]">
                        {item.label}
                        {item.requiredAtIntake && (
                          <span className="text-red-600 ml-0.5" aria-hidden="true">
                            *
                          </span>
                        )}
                      </label>
                      {item.helperText && (
                        <div className="text-[11px] text-[#475569]">{item.helperText}</div>
                      )}
                    </div>
                    <select
                      id={selectId}
                      disabled={disabled}
                      value={state.status}
                      onChange={(e) =>
                        onChangeChecklist(item.id, {
                          ...state,
                          status: e.target.value as WorkshopCustomChecklistStatus,
                        })
                      }
                      className="px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md text-[#0F172A] shrink-0"
                    >
                      <option value="NOT_CHECKED">Not checked</option>
                      <option value="OK">OK</option>
                      <option value="ATTENTION">Needs attention</option>
                      {item.allowNotApplicable && <option value="NA">Not applicable</option>}
                    </select>
                  </div>
                  {state.status === 'NA' ? (
                    <input
                      type="text"
                      disabled={disabled}
                      placeholder="Brief reason why not applicable..."
                      value={state.naReason}
                      onChange={(e) =>
                        onChangeChecklist(item.id, { ...state, naReason: e.target.value })
                      }
                      className="w-full px-2.5 min-h-[32px] text-[12px] bg-slate-50 border border-[#DCE4EE] rounded-md"
                    />
                  ) : (
                    <input
                      type="text"
                      disabled={disabled}
                      placeholder="Optional inspection note..."
                      value={state.note}
                      onChange={(e) =>
                        onChangeChecklist(item.id, { ...state, note: e.target.value })
                      }
                      className="w-full px-2.5 min-h-[32px] text-[12px] bg-slate-50 border border-[#DCE4EE] rounded-md"
                    />
                  )}
                  {err && (
                    <div className="text-[11px] font-medium text-red-700" role="alert">
                      {err}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function formatCustomFieldDisplayValue(val: WorkshopCustomFieldValue): string {
  if (val.notApplicable) {
    return val.naReason ? `Not applicable (${val.naReason})` : 'Not applicable';
  }
  if (val.value === null || val.value === undefined || val.value === '') {
    return 'Not recorded';
  }
  if (val.type === 'SINGLE_CHOICE') {
    return val.optionLabelSnapshot || String(val.value);
  }
  if (val.type === 'YES_NO_NOT_CHECKED') {
    if (val.value === true) return 'Yes';
    if (val.value === false) return 'No';
    return 'Not checked';
  }
  if (val.type === 'NUMBER') {
    return `${val.value}${val.unitSnapshot ? ` ${val.unitSnapshot}` : ''}`;
  }
  if (val.type === 'PHOTO_ATTACHMENT') {
    return val.attachmentId || (typeof val.value === 'string' && val.value.trim())
      ? 'Photograph attached'
      : 'Not attached';
  }
  return String(val.value);
}
