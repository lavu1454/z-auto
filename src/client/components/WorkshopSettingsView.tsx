import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileUp,
  GripVertical,
  History,
  Layers,
  Lock,
  Monitor,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError, formatPaise } from '../api';
import { formatBranchName } from '../ui/labels';
import {
  WorkshopCustomFieldsForm,
  type CustomChecklistDraftState,
  type CustomFieldDraftState,
} from './WorkshopCustomFieldsForm';
import { ReportDesignerPanel } from './ReportDesignerPanel';
import { CompanyTeamPanel } from './CompanyTeamPanel';
import {
  getAllowedOperatorsForFieldType,
  isFieldProtectedAgainstHiding,
  OPERATOR_LABELS,
  validateDropdownParentChildFields,
  validateFieldConditionalRules,
} from '../../shared/conditionalRules';
import type {
  BlankFormCandidate,
  BlankFormImportCapabilities,
  BlankFormImportResult,
  FormLibraryCustomizability,
  InventoryItem,
  PublicUser,
  VerifiedFormCatalogEntry,
  WorkshopAdditionalEvidenceRule,
  WorkshopAdditionalEvidenceType,
  WorkshopBackendChoiceEntity,
  WorkshopChecklistItemDef,
  WorkshopChoiceSourceType,
  WorkshopConditionCombinator,
  WorkshopConditionOperator,
  WorkshopCustomFieldDef,
  WorkshopCustomFieldType,
  WorkshopDropdownMasterItem,
  WorkshopDropdownMasterSeries,
  WorkshopDropdownMasterVersion,
  WorkshopExtensionPointId,
  WorkshopFieldConditionClause,
  WorkshopFieldOption,
  WorkshopFieldRuleGroup,
  WorkshopImportProvenance,
  WorkshopServicePackage,
  WorkshopServicePreset,
  WorkshopSetupEffectiveResponse,
  WorkshopSetupListResponse,
  WorkshopSetupMergeMode,
  WorkshopSetupScopeType,
  WorkshopSetupSection,
  WorkshopSetupSeries,
  WorkshopSetupVersion,
  WorkshopValidationCheckpoint,
} from '../../shared/types';

interface WorkshopSettingsViewProps {
  user: PublicUser;
  branches: Array<{ id: string; name: string }>;
  onOpenBookings: () => void;
  onBrandingUpdated?: () => void;
}

type ViewMode = 'library' | 'wizard' | 'import' | 'versions' | 'masters' | 'reports' | 'company';
type EditorTab = 'intake' | 'diagnosis' | 'task' | 'checklist' | 'presets' | 'packages';
type WizardStep = 1 | 2 | 3 | 4;

const FIELD_TYPE_LABELS: Record<WorkshopCustomFieldType, string> = {
  SHORT_TEXT: 'Short text',
  LONG_TEXT: 'Long text',
  NUMBER: 'Number with unit',
  SINGLE_CHOICE: 'Single choice',
  YES_NO_NOT_CHECKED: 'Yes / No / Not checked',
  DATE: 'Date',
  PHOTO_ATTACHMENT: 'Arrival photograph (intake only)',
};

const BACKEND_ENTITY_LABELS: Record<WorkshopBackendChoiceEntity, string> = {
  BRANCH_TECHNICIANS: 'Branch Technicians (Live Staff)',
  BRANCH_INVENTORY_SKUS: 'Branch Inventory SKUs (Live Stock)',
  REPAIR_TEMPLATES: 'Z Auto Repair Templates',
  SERVICE_TYPES: 'Supported Service Types',
  ACCESSIBLE_BRANCHES: 'Authorized Branches',
};

const EDITABLE_EXTENSION_POINTS: WorkshopExtensionPointId[] = [
  'booking.intake_form',
  'booking.intake_checklist',
  'booking.intake_media',
  'job.diagnosis_form',
  'job.estimate_presets',
  'task.diagnostic_fields',
  'task.repair_checklist',
];

function makeSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return cleaned && /^[a-z0-9]/.test(cleaned) ? cleaned : `${fallback}_${Date.now().toString(36)}`;
}

function uniqueId(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}_${i}`)) i += 1;
  return `${base}_${i}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function customizabilityBadge(c: FormLibraryCustomizability) {
  switch (c) {
    case 'CONFIGURABLE':
      return { label: 'Configurable', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
    case 'PARTIALLY_PROTECTED':
      return {
        label: 'Partially Protected',
        cls: 'bg-amber-100 text-amber-900 border-amber-200',
      };
    case 'PROTECTED':
      return { label: 'Protected Core', cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  }
}

function tabForExtensionPoint(extId: WorkshopExtensionPointId | null): EditorTab {
  switch (extId) {
    case 'booking.intake_checklist':
      return 'checklist';
    case 'job.diagnosis_form':
      return 'diagnosis';
    case 'task.diagnostic_fields':
    case 'task.repair_checklist':
      return 'task';
    case 'job.estimate_presets':
      return 'presets';
    case 'booking.intake_form':
    case 'booking.intake_media':
    default:
      return 'intake';
  }
}

function buildDefaultClause(
  sourceField: WorkshopCustomFieldDef,
): WorkshopFieldConditionClause {
  const allowedOps = getAllowedOperatorsForFieldType(sourceField.type);
  const operator = allowedOps[0] ?? 'IS_NOT_EMPTY';
  let value: string | number | boolean | undefined;
  if (operator !== 'IS_EMPTY' && operator !== 'IS_NOT_EMPTY') {
    if (sourceField.type === 'YES_NO_NOT_CHECKED') value = true;
    else if (sourceField.type === 'SINGLE_CHOICE') value = sourceField.options?.[0]?.id ?? '';
    else if (sourceField.type === 'NUMBER') value = 0;
    else if (sourceField.type === 'DATE') value = new Date().toISOString().slice(0, 10);
    else value = '';
  }
  return {
    id: `cond_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    sourceFieldId: sourceField.id,
    operator,
    ...(value !== undefined ? { value } : {}),
  };
}

export function WorkshopSettingsView({
  user,
  branches,
  onOpenBookings,
  onBrandingUpdated,
}: WorkshopSettingsViewProps) {
  const isAuthorized = user.role === 'ADMIN' || user.role === 'MANAGER';

  const [data, setData] = useState<WorkshopSetupListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('library');
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryModuleFilter, setLibraryModuleFilter] = useState<string>('ALL');
  const [libraryCustomFilter, setLibraryCustomFilter] = useState<'ALL' | FormLibraryCustomizability>('ALL');
  const [expandedBoundaries, setExpandedBoundaries] = useState<Record<string, boolean>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PUBLISHED' | 'DRAFT' | 'ARCHIVED'>('ALL');
  const [historySeriesId, setHistorySeriesId] = useState<string | null>(null);
  const [revertConfirmTarget, setRevertConfirmTarget] = useState<{
    series: WorkshopSetupSeries;
    version: WorkshopSetupVersion;
  } | null>(null);
  const [revertChecked, setRevertChecked] = useState(false);

  // Guided New Custom Form modal state
  const [newFormModalOpen, setNewFormModalOpen] = useState(false);
  const [newFormExtId, setNewFormExtId] = useState<WorkshopExtensionPointId>('booking.intake_form');
  const [newFormName, setNewFormName] = useState('');
  const [newFormScopeType, setNewFormScopeType] = useState<WorkshopSetupScopeType>('BRANCH');
  const [newFormBranchId, setNewFormBranchId] = useState<string>(user.allowedBranchIds[0] ?? 'chennai');
  const [newFormServiceType, setNewFormServiceType] = useState<string>('AC_SYSTEM_REPAIR');
  const [newFormMergeMode, setNewFormMergeMode] = useState<WorkshopSetupMergeMode>('EXTEND');
  const [newFormCloneEffective, setNewFormCloneEffective] = useState(true);
  const [creatingNewForm, setCreatingNewForm] = useState(false);

  // Unsaved navigation confirmation modal
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(null);

  // Active wizard / visual editor draft state
  const [activeSeries, setActiveSeries] = useState<WorkshopSetupSeries | null>(null);
  const [wizardStep, setWizardStep] = useState<WizardStep>(2);
  const [editorTab, setEditorTab] = useState<EditorTab>('intake');
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [draggedFieldId, setDraggedFieldId] = useState<string | null>(null);
  const [showLockedCoreFields, setShowLockedCoreFields] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftScopeType, setDraftScopeType] = useState<WorkshopSetupScopeType>('BRANCH');
  const [draftBranchId, setDraftBranchId] = useState<string | null>(
    user.allowedBranchIds[0] ?? null,
  );
  const [draftServiceType, setDraftServiceType] = useState<string>('AC_SYSTEM_REPAIR');
  const [draftMergeMode, setDraftMergeMode] = useState<WorkshopSetupMergeMode>('EXTEND');
  const [draftFields, setDraftFields] = useState<WorkshopCustomFieldDef[]>([]);
  const [draftChecklist, setDraftChecklist] = useState<WorkshopChecklistItemDef[]>([]);
  const [draftPresets, setDraftPresets] = useState<WorkshopServicePreset[]>([]);
  const [draftPackages, setDraftPackages] = useState<WorkshopServicePackage[]>([]);
  const [draftAdditionalRules, setDraftAdditionalRules] = useState<WorkshopAdditionalEvidenceRule[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [draftProvenance, setDraftProvenance] = useState<WorkshopImportProvenance | null>(null);
  const [draftRevision, setDraftRevision] = useState<number>(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [changeSummaryNote, setChangeSummaryNote] = useState('');
  const [confirmFutureOnly, setConfirmFutureOnly] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedResult, setPublishedResult] = useState<{
    series: WorkshopSetupSeries;
    version: WorkshopSetupVersion;
  } | null>(null);
  const [effectiveTrace, setEffectiveTrace] = useState<WorkshopSetupEffectiveResponse | null>(null);
  const dirtyRef = useRef(false);

  // Preview isolated non-persistent state
  const [previewRole, setPreviewRole] = useState<'ADVISOR' | 'DIAGNOSIS' | 'TASK'>('ADVISOR');
  const [previewMobile, setPreviewMobile] = useState(false);
  const [previewFieldValues, setPreviewFieldValues] = useState<Record<string, CustomFieldDraftState>>({});
  const [previewChecklistValues, setPreviewChecklistValues] = useState<Record<string, CustomChecklistDraftState>>({});

  // Phase 4: Dropdown & Master Data Manager state
  const [masterSearch, setMasterSearch] = useState('');
  const [masterStatusFilter, setMasterStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [masterHistoryId, setMasterHistoryId] = useState<string | null>(null);
  const [masterEditorOpen, setMasterEditorOpen] = useState(false);
  const [editingMasterSeries, setEditingMasterSeries] = useState<WorkshopDropdownMasterSeries | null>(null);
  const [masterFormName, setMasterFormName] = useState('');
  const [masterFormDescription, setMasterFormDescription] = useState('');
  const [masterFormScopeType, setMasterFormScopeType] = useState<WorkshopSetupScopeType>('BRANCH');
  const [masterFormBranchId, setMasterFormBranchId] = useState<string>(user.allowedBranchIds[0] ?? 'chennai');
  const [masterFormParentMasterId, setMasterFormParentMasterId] = useState<string>('');
  const [masterFormItems, setMasterFormItems] = useState<WorkshopDropdownMasterItem[]>([]);
  const [masterFormDraftRev, setMasterFormDraftRev] = useState(0);
  const [masterChangeSummary, setMasterChangeSummary] = useState('');
  const [masterFormBusy, setMasterFormBusy] = useState(false);
  const [masterFormError, setMasterFormError] = useState<string | null>(null);
  const [masterRevertTarget, setMasterRevertTarget] = useState<{
    series: WorkshopDropdownMasterSeries;
    version: WorkshopDropdownMasterVersion;
  } | null>(null);

  // S2 Blank-form import state
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreviewUrl, setImportPreviewUrl] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<BlankFormImportResult | null>(null);
  const [candidateDecisions, setCandidateDecisions] = useState<
    Record<
      string,
      {
        action: BlankFormCandidate['suggestedAction'];
        label: string;
        section: WorkshopSetupSection;
        extensionPointId: WorkshopExtensionPointId;
        type: WorkshopCustomFieldType;
        unit: string;
        optionsText: string;
        mappedCoreFieldId: string | null;
        isManual?: boolean;
      }
    >
  >({});
  const [candidateOrder, setCandidateOrder] = useState<string[]>([]);
  const [manualCandidates, setManualCandidates] = useState<BlankFormCandidate[]>([]);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [importReordered, setImportReordered] = useState(false);
  const [importCapabilities, setImportCapabilities] = useState<BlankFormImportCapabilities | null>(null);
  const [showAdvancedScores, setShowAdvancedScores] = useState(false);
  const [importTargetScopeType, setImportTargetScopeType] = useState<WorkshopSetupScopeType>('BRANCH');
  const [importTargetBranchId, setImportTargetBranchId] = useState<string>(user.allowedBranchIds[0] ?? 'chennai');
  const [importTargetService, setImportTargetService] = useState<string>('AC_SYSTEM_REPAIR');
  const [importSetupName, setImportSetupName] = useState<string>('Imported Service Setup');

  const loadSetups = useCallback(async () => {
    if (!isAuthorized) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [res, invRes] = await Promise.all([
        api.getWorkshopSetups(),
        api.getInventory().catch(() => ({ items: [], reservations: [] })),
      ]);
      setData(res);
      setInventoryItems(invRes.items);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load Workshop Settings.');
    } finally {
      setLoading(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    void loadSetups();
  }, [loadSetups]);

  useEffect(() => {
    return () => {
      if (importPreviewUrl) URL.revokeObjectURL(importPreviewUrl);
    };
  }, [importPreviewUrl]);

  // Browser tab unload guard when draft has unsaved local edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (viewMode === 'wizard' && dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [viewMode]);

  const serviceTypeLabel = useCallback(
    (code: string) =>
      data?.serviceTypes.find((s) => s.value === code)?.label ?? code,
    [data],
  );

  const canEditSeries = useCallback(
    (s: WorkshopSetupSeries) => {
      if (!data) return false;
      if (s.scopeType === 'TENANT') return data.canManageTenant;
      return Boolean(s.branchId && data.manageableBranchIds.includes(s.branchId));
    },
    [data],
  );

  const getActiveVersion = useCallback(
    (s: WorkshopSetupSeries) =>
      s.activePublishedVersionId
        ? data?.versions.find((v) => v.id === s.activePublishedVersionId) ?? null
        : null,
    [data],
  );

  function hydrateWizardFromSeries(
    series: WorkshopSetupSeries,
    initialStep: WizardStep = 2,
    initialTab?: EditorTab,
  ) {
    const activeVer = getActiveVersion(series);
    const src = series.draft ?? activeVer;
    const fields = structuredClone(src?.fields ?? []);
    const checklists = structuredClone(src?.checklistItems ?? []);
    const packages = structuredClone(src?.servicePackages ?? []);
    const additionalRules = structuredClone(src?.additionalEvidenceRules ?? []);
    const targetTab: EditorTab =
      initialTab ??
      (fields.some((f) => f.section === 'INTAKE')
        ? 'intake'
        : fields.some((f) => f.section === 'DIAGNOSIS')
          ? 'diagnosis'
          : fields.some((f) => f.section === 'TASK') || checklists.some((c) => c.section === 'TASK')
            ? 'task'
            : checklists.some((c) => (c.section ?? 'INTAKE') !== 'TASK')
              ? 'checklist'
              : (src?.servicePresets?.length ?? 0) > 0
                ? 'presets'
                : packages.length > 0 || additionalRules.length > 0
                  ? 'packages'
                  : 'intake');

    setActiveSeries(series);
    setDraftName(src?.name ?? series.name);
    setDraftScopeType(src?.scopeType ?? series.scopeType);
    setDraftBranchId(src?.branchId ?? series.branchId);
    setDraftServiceType(src?.serviceType ?? series.serviceType);
    setDraftMergeMode(
      src?.mergeMode ?? ((src?.scopeType ?? series.scopeType) === 'TENANT' ? 'REPLACE' : 'EXTEND'),
    );
    setDraftFields(fields);
    setDraftChecklist(checklists);
    setDraftPresets(structuredClone(src?.servicePresets ?? []));
    setDraftPackages(packages);
    setDraftAdditionalRules(additionalRules);
    setDraftProvenance(src?.importProvenance ?? null);
    setDraftRevision(series.draftRevision);
    setSaveState('idle');
    setSaveError(null);
    setChangeSummaryNote('');
    setConfirmFutureOnly(false);
    setPublishedResult(null);
    setEffectiveTrace(null);
    setPreviewFieldValues({});
    setPreviewChecklistValues({});
    dirtyRef.current = false;
    setEditorTab(targetTab);
    const previewSectionTarget: WorkshopSetupSection =
      targetTab === 'diagnosis' ? 'DIAGNOSIS' : targetTab === 'task' ? 'TASK' : 'INTAKE';
    const firstField = fields
      .filter((f) => f.section === previewSectionTarget)
      .sort((a, b) => a.order - b.order)[0];
    setSelectedFieldId(firstField?.id ?? null);
    setPreviewRole(
      targetTab === 'diagnosis' ? 'DIAGNOSIS' : targetTab === 'task' ? 'TASK' : 'ADVISOR',
    );
    setWizardStep(initialStep);
    setViewMode('wizard');
  }

  function requestLeaveEditor(action: () => void) {
    if (viewMode === 'wizard' && dirtyRef.current && !publishedResult) {
      setPendingLeaveAction(() => action);
      return;
    }
    action();
  }

  const persistDraftNow = useCallback(
    async (overrides?: {
      name?: string;
      scopeType?: WorkshopSetupScopeType;
      branchId?: string | null;
      serviceType?: string;
      fields?: WorkshopCustomFieldDef[];
      checklistItems?: WorkshopChecklistItemDef[];
      servicePresets?: WorkshopServicePreset[];
      servicePackages?: WorkshopServicePackage[];
      additionalEvidenceRules?: WorkshopAdditionalEvidenceRule[];
      changeSummary?: string;
    }): Promise<WorkshopSetupSeries | null> => {
      if (!activeSeries) return null;
      setSaveState('saving');
      setSaveError(null);
      try {
        const res = await api.saveWorkshopSetupDraft(activeSeries.id, {
          expectedDraftRevision: draftRevision,
          name: (overrides?.name ?? draftName).trim() || activeSeries.name,
          scopeType: overrides?.scopeType ?? draftScopeType,
          branchId:
            (overrides?.scopeType ?? draftScopeType) === 'TENANT'
              ? null
              : (overrides?.branchId ?? draftBranchId),
          serviceType: overrides?.serviceType ?? draftServiceType,
          mergeMode: draftMergeMode,
          fields: overrides?.fields ?? draftFields,
          checklistItems: overrides?.checklistItems ?? draftChecklist,
          servicePresets: overrides?.servicePresets ?? draftPresets,
          servicePackages: overrides?.servicePackages ?? draftPackages,
          additionalEvidenceRules: overrides?.additionalEvidenceRules ?? draftAdditionalRules,
          changeSummary: overrides?.changeSummary ?? changeSummaryNote,
          importProvenance: draftProvenance,
        });
        setActiveSeries(res.series);
        setDraftRevision(res.series.draftRevision);
        dirtyRef.current = false;
        setSaveState('saved');
        return res.series;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'DRAFT_REVISION_CONFLICT') {
          setSaveState('conflict');
          setSaveError(err.message);
        } else {
          setSaveState('error');
          setSaveError(err instanceof ApiError ? err.message : 'Draft save failed.');
        }
        return null;
      }
    },
    [
      activeSeries,
      changeSummaryNote,
      draftAdditionalRules,
      draftBranchId,
      draftChecklist,
      draftFields,
      draftMergeMode,
      draftName,
      draftPackages,
      draftPresets,
      draftProvenance,
      draftRevision,
      draftScopeType,
      draftServiceType,
    ],
  );

  const refreshEffectiveTrace = useCallback(async () => {
    const effBranch = draftBranchId ?? user.allowedBranchIds[0] ?? branches[0]?.id ?? '';
    if (!effBranch) return null;
    try {
      const trace = await api.getEffectiveWorkshopSetup(effBranch, draftServiceType);
      setEffectiveTrace(trace);
      return trace;
    } catch {
      return null;
    }
  }, [branches, draftBranchId, draftServiceType, user.allowedBranchIds]);

  useEffect(() => {
    if (viewMode === 'wizard' && (wizardStep === 3 || wizardStep === 4)) {
      void refreshEffectiveTrace();
    }
  }, [viewMode, wizardStep, refreshEffectiveTrace]);

  const visibleMasterSeries = useMemo(
    () => data?.dropdownMasterSeries ?? [],
    [data],
  );
  const visibleMasterVersions = useMemo(
    () => data?.dropdownMasterVersions ?? [],
    [data],
  );

  const resolvedChoicesByFieldId = useMemo(() => {
    const map: Record<string, WorkshopFieldOption[]> = {};
    for (const f of draftFields) {
      if (f.type !== 'SINGLE_CHOICE') continue;
      if ((f.choiceSource === 'MASTER_DATA' || f.choiceSource === 'DEPENDENT') && f.masterId) {
        const series = visibleMasterSeries.find((m) => m.id === f.masterId && m.status === 'ACTIVE');
        const activeVer = series?.activePublishedVersionId
          ? visibleMasterVersions.find((v) => v.id === series.activePublishedVersionId)
          : undefined;
        const pinnedVer = f.masterVersionId
          ? visibleMasterVersions.find((v) => v.id === f.masterVersionId)
          : undefined;
        const items = activeVer?.items ?? pinnedVer?.items ?? series?.draft?.items ?? [];
        map[f.id] = items.filter((item) => item.active !== false);
      } else {
        map[f.id] = (f.options ?? []).filter((o) => o.active !== false);
      }
    }
    return map;
  }, [draftFields, visibleMasterSeries, visibleMasterVersions]);

  const draftRuleErrors = useMemo(
    () => validateFieldConditionalRules(draftFields, resolvedChoicesByFieldId),
    [draftFields, resolvedChoicesByFieldId],
  );
  const draftParentChildErrors = useMemo(
    () => validateDropdownParentChildFields(draftFields),
    [draftFields],
  );
  const draftValidationErrors = useMemo(
    () => [...draftRuleErrors, ...draftParentChildErrors],
    [draftRuleErrors, draftParentChildErrors],
  );

  // Debounced autosave when editing inside wizard (skip if client rule/dependency errors exist so incomplete rules remain visibly unsaved)
  useEffect(() => {
    if (viewMode !== 'wizard' || !activeSeries || !dirtyRef.current) return;
    if (publishedResult || saveState === 'conflict') return;
    if (draftValidationErrors.length > 0) return;
    const timer = window.setTimeout(() => {
      void persistDraftNow();
    }, 950);
    return () => window.clearTimeout(timer);
  }, [
    viewMode,
    activeSeries,
    draftName,
    draftScopeType,
    draftBranchId,
    draftServiceType,
    draftMergeMode,
    draftFields,
    draftChecklist,
    draftPresets,
    draftPackages,
    draftAdditionalRules,
    draftValidationErrors.length,
    publishedResult,
    saveState,
    persistDraftNow,
  ]);

  function markDirty() {
    dirtyRef.current = true;
    if (saveState === 'saved') setSaveState('idle');
  }

  function openNewFormWizard(presetExtId: WorkshopExtensionPointId = 'booking.intake_form') {
    const defaultBranch = data?.manageableBranchIds[0] ?? user.allowedBranchIds[0] ?? branches[0]?.id ?? 'chennai';
    const ep = data?.extensionPoints.find((e) => e.extensionPointId === presetExtId);
    setNewFormExtId(presetExtId);
    setNewFormBranchId(defaultBranch);
    setNewFormScopeType('BRANCH');
    setNewFormServiceType('AC_SYSTEM_REPAIR');
    setNewFormMergeMode('EXTEND');
    setNewFormCloneEffective(true);
    setNewFormName(`${formatBranchName(defaultBranch)} ${ep?.displayName ?? 'Custom Form'}`.slice(0, 80));
    setNewFormModalOpen(true);
  }

  async function handleCreateGuidedForm() {
    setBanner(null);
    setCreatingNewForm(true);
    try {
      const res = await api.createWorkshopSetupSeries({
        name: newFormName.trim() || 'Workshop Custom Form Setup',
        scopeType: newFormScopeType,
        branchId: newFormScopeType === 'TENANT' ? null : newFormBranchId,
        serviceType: newFormServiceType,
        targetExtensionPointId: newFormExtId,
        mergeMode: newFormMergeMode,
        cloneFromEffective: newFormCloneEffective,
      });
      setNewFormModalOpen(false);
      await loadSetups();
      hydrateWizardFromSeries(res.series, 2, tabForExtensionPoint(newFormExtId));
      setBanner({
        kind: 'info',
        message: 'New custom form draft created. Changes stay private until you review Preview and click Publish.',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not create setup draft.',
      });
    } finally {
      setCreatingNewForm(false);
    }
  }

  function handleOpenLibraryForm(entry: VerifiedFormCatalogEntry, step: WizardStep) {
    if (entry.formId === 'report.passport_template') {
      // Direct user to any active series so they can toggle customerDisplayAllowed per field
      const targetSeries = entry.primarySeriesId
        ? data?.series.find((s) => s.id === entry.primarySeriesId) ?? null
        : null;
      if (targetSeries) {
        hydrateWizardFromSeries(targetSeries, step, 'intake');
        setBanner({
          kind: 'info',
          message:
            'Report visibility is controlled per-field using the Customer Print opt-in toggle. Core billing, QC, and proof blocks stay locked.',
        });
        return;
      }
      openNewFormWizard('booking.intake_form');
      return;
    }

    if (entry.primarySeriesId) {
      const targetSeries = data?.series.find((s) => s.id === entry.primarySeriesId);
      if (targetSeries) {
        hydrateWizardFromSeries(targetSeries, step, tabForExtensionPoint(entry.extensionPointId));
        return;
      }
    }
    if (entry.extensionPointId && EDITABLE_EXTENSION_POINTS.includes(entry.extensionPointId)) {
      openNewFormWizard(entry.extensionPointId);
    }
  }

  async function handleDuplicateSeries(s: WorkshopSetupSeries) {
    setBanner(null);
    const targetBranch =
      s.scopeType === 'BRANCH' && s.branchId && user.allowedBranchIds.includes(s.branchId)
        ? s.branchId
        : (user.allowedBranchIds[0] ?? 'chennai');
    try {
      const res = await api.duplicateWorkshopSetup(s.id, {
        name: `${s.name} (Copy)`.slice(0, 110),
        scopeType: s.scopeType === 'TENANT' && user.role === 'ADMIN' ? 'TENANT' : 'BRANCH',
        branchId: s.scopeType === 'TENANT' && user.role === 'ADMIN' ? null : targetBranch,
        serviceType: s.serviceType,
      });
      await loadSetups();
      hydrateWizardFromSeries(res.series, 1);
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not duplicate setup.',
      });
    }
  }

  async function handleArchiveSeries(s: WorkshopSetupSeries) {
    setBanner(null);
    try {
      await api.archiveWorkshopSetup(s.id);
      setBanner({
        kind: 'success',
        message: `Archived "${s.name}". Existing jobs keep their recorded historical version.`,
      });
      await loadSetups();
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not archive setup.',
      });
    }
  }

  async function handleDiscardDraft() {
    if (!activeSeries) return;
    try {
      await api.discardWorkshopSetupDraft(activeSeries.id);
      dirtyRef.current = false;
      setActiveSeries(null);
      setViewMode('library');
      await loadSetups();
      setBanner({ kind: 'info', message: 'Draft changes discarded.' });
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Could not discard draft.');
    }
  }

  async function handlePublish() {
    if (!activeSeries) return;
    if (draftValidationErrors.length > 0) {
      setSaveError(draftValidationErrors[0].message);
      setBanner({ kind: 'error', message: draftValidationErrors[0].message });
      return;
    }
    setPublishing(true);
    setSaveError(null);
    setBanner(null);
    try {
      let currentRevision = draftRevision;
      if (dirtyRef.current || saveState === 'idle') {
        const saved = await persistDraftNow();
        if (!saved) {
          setPublishing(false);
          return;
        }
        currentRevision = saved.draftRevision;
      }
      const res = await api.publishWorkshopSetup(activeSeries.id, {
        expectedDraftRevision: currentRevision,
        expectedDependencyDigest: effectiveTrace?.dependencyDigest,
        mergeMode: draftMergeMode,
        changeSummary: changeSummaryNote.trim() || undefined,
        confirmFutureBookingsOnly: confirmFutureOnly,
      });
      setPublishedResult({ series: res.series, version: res.version });
      setActiveSeries(res.series);
      setDraftRevision(res.series.draftRevision);
      dirtyRef.current = false;
      setSaveState('saved');
      await loadSetups();
      setBanner({
        kind: 'success',
        message: `Published "${res.version.name}" v${res.version.versionNumber}. Applies to new bookings only.`,
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Publish failed.';
      setSaveError(msg);
      setBanner({ kind: 'error', message: msg });
    } finally {
      setPublishing(false);
    }
  }

  // --- Phase 4: Dropdown & Master Data Manager Handlers ---
  function canManageMasterSeries(m: WorkshopDropdownMasterSeries): boolean {
    if (!data) return false;
    if (m.scopeType === 'TENANT') return data.canManageTenant;
    return Boolean(m.branchId && data.manageableBranchIds.includes(m.branchId));
  }

  function getMasterActiveVersion(m: WorkshopDropdownMasterSeries): WorkshopDropdownMasterVersion | null {
    if (!m.activePublishedVersionId) return null;
    return visibleMasterVersions.find((v) => v.id === m.activePublishedVersionId) ?? null;
  }

  function openNewMasterEditor() {
    const defaultBranch = data?.manageableBranchIds[0] ?? user.allowedBranchIds[0] ?? branches[0]?.id ?? 'chennai';
    setEditingMasterSeries(null);
    setMasterFormName('');
    setMasterFormDescription('');
    setMasterFormScopeType('BRANCH');
    setMasterFormBranchId(defaultBranch);
    setMasterFormParentMasterId('');
    setMasterFormItems([
      { id: 'option_1', label: 'Option 1', active: true, sortOrder: 0 },
      { id: 'option_2', label: 'Option 2', active: true, sortOrder: 1 },
    ]);
    setMasterFormDraftRev(0);
    setMasterChangeSummary('');
    setMasterFormError(null);
    setMasterEditorOpen(true);
  }

  function openEditMasterEditor(series: WorkshopDropdownMasterSeries) {
    const activeVer = getMasterActiveVersion(series);
    const src = series.draft ?? activeVer;
    setEditingMasterSeries(series);
    setMasterFormName(src?.name ?? series.name);
    setMasterFormDescription(src?.description ?? series.description ?? '');
    setMasterFormScopeType(series.scopeType);
    setMasterFormBranchId(series.branchId ?? data?.manageableBranchIds[0] ?? 'chennai');
    setMasterFormParentMasterId(src?.parentMasterId ?? series.parentMasterId ?? '');
    setMasterFormItems(structuredClone(src?.items ?? []));
    setMasterFormDraftRev(series.draftRevision);
    setMasterChangeSummary(series.draft?.changeSummary ?? '');
    setMasterFormError(null);
    setMasterEditorOpen(true);
  }

  async function saveMasterEditorAsDraft(): Promise<WorkshopDropdownMasterSeries | null> {
    setMasterFormError(null);
    setMasterFormBusy(true);
    try {
      const normalizedItems = masterFormItems.map((it, idx) => ({
        ...it,
        id: it.id.trim() || makeSlug(it.label, `item_${idx + 1}`),
        label: it.label.trim(),
        ...(it.tamilLabel?.trim() ? { tamilLabel: it.tamilLabel.trim() } : { tamilLabel: undefined }),
        active: it.active !== false,
        sortOrder: idx,
        ...(it.parentOptionIds && it.parentOptionIds.length > 0
          ? { parentOptionIds: it.parentOptionIds }
          : { parentOptionIds: undefined }),
      }));
      if (!editingMasterSeries) {
        const res = await api.createDropdownMaster({
          name: masterFormName.trim(),
          ...(masterFormDescription.trim() ? { description: masterFormDescription.trim() } : {}),
          scopeType: masterFormScopeType,
          branchId: masterFormScopeType === 'TENANT' ? null : masterFormBranchId,
          parentMasterId: masterFormParentMasterId || null,
          items: normalizedItems,
        });
        setEditingMasterSeries(res.series);
        setMasterFormDraftRev(res.series.draftRevision);
        await loadSetups();
        return res.series;
      }
      const res = await api.saveDropdownMasterDraft(editingMasterSeries.id, {
        expectedDraftRevision: masterFormDraftRev,
        name: masterFormName.trim(),
        ...(masterFormDescription.trim() ? { description: masterFormDescription.trim() } : {}),
        scopeType: masterFormScopeType,
        branchId: masterFormScopeType === 'TENANT' ? null : masterFormBranchId,
        parentMasterId: masterFormParentMasterId || null,
        items: normalizedItems,
        ...(masterChangeSummary.trim() ? { changeSummary: masterChangeSummary.trim() } : {}),
      });
      setEditingMasterSeries(res.series);
      setMasterFormDraftRev(res.series.draftRevision);
      await loadSetups();
      return res.series;
    } catch (err) {
      setMasterFormError(err instanceof ApiError ? err.message : 'Unable to save master list draft.');
      return null;
    } finally {
      setMasterFormBusy(false);
    }
  }

  async function handlePublishMasterFromEditor() {
    const saved = await saveMasterEditorAsDraft();
    if (!saved) return;
    setMasterFormBusy(true);
    setMasterFormError(null);
    try {
      const res = await api.publishDropdownMaster(saved.id, {
        expectedDraftRevision: saved.draftRevision,
        changeSummary: masterChangeSummary.trim() || undefined,
      });
      setMasterEditorOpen(false);
      await loadSetups();
      setBanner({
        kind: 'success',
        message: `Published dropdown master "${res.version.name}" v${res.version.versionNumber}. Existing jobs remain pinned to their captured snapshot.`,
      });
    } catch (err) {
      setMasterFormError(err instanceof ApiError ? err.message : 'Unable to publish master list.');
    } finally {
      setMasterFormBusy(false);
    }
  }

  async function handlePublishPendingMasterSeries(series: WorkshopDropdownMasterSeries) {
    setBanner(null);
    try {
      const res = await api.publishDropdownMaster(series.id, {
        expectedDraftRevision: series.draftRevision,
      });
      await loadSetups();
      setBanner({
        kind: 'success',
        message: `Published dropdown master "${res.version.name}" v${res.version.versionNumber}.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Unable to publish dropdown master.',
      });
    }
  }

  async function handleDiscardMasterDraft(series: WorkshopDropdownMasterSeries) {
    setBanner(null);
    try {
      await api.discardDropdownMasterDraft(series.id);
      await loadSetups();
      setBanner({ kind: 'info', message: `Discarded draft changes on "${series.name}".` });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not discard master draft.',
      });
    }
  }

  async function handleArchiveMasterSeries(series: WorkshopDropdownMasterSeries) {
    setBanner(null);
    try {
      await api.archiveDropdownMaster(series.id);
      await loadSetups();
      setBanner({
        kind: 'success',
        message: `Archived dropdown master "${series.name}". Historical jobs retain their pinned option snapshots.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not archive master list.',
      });
    }
  }

  async function handleConfirmRevertMaster() {
    if (!masterRevertTarget) return;
    setBanner(null);
    try {
      const res = await api.revertDropdownMaster(masterRevertTarget.series.id, {
        versionId: masterRevertTarget.version.id,
      });
      setMasterRevertTarget(null);
      await loadSetups();
      setBanner({
        kind: 'success',
        message: `Published master "${res.version.name}" v${res.version.versionNumber} restored from v${masterRevertTarget.version.versionNumber}.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not restore master version.',
      });
    }
  }

  async function handleConfirmRevert() {
    if (!revertConfirmTarget || !revertChecked) return;
    try {
      const res = await api.revertWorkshopSetup(revertConfirmTarget.series.id, {
        versionId: revertConfirmTarget.version.id,
        confirmFutureBookingsOnly: true,
      });
      setBanner({
        kind: 'success',
        message: `Published v${res.version.versionNumber} restored from v${revertConfirmTarget.version.versionNumber} for future bookings only.`,
      });
      setRevertConfirmTarget(null);
      setRevertChecked(false);
      await loadSetups();
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not restore version.',
      });
    }
  }

  // --- Visual Editor Field / Checklist / Preset Builders ---
  function addCustomFieldWithType(
    section: WorkshopSetupSection,
    fieldType: WorkshopCustomFieldType = 'SHORT_TEXT',
  ) {
    if (section !== 'INTAKE' && fieldType === 'PHOTO_ATTACHMENT') {
      return;
    }
    const existingIds = new Set(draftFields.map((f) => f.id));
    const prefix =
      section === 'INTAKE' ? 'intake_field' : section === 'TASK' ? 'task_field' : 'diag_field';
    const newId = uniqueId(prefix, existingIds);
    const nextField: WorkshopCustomFieldDef = {
      id: newId,
      fieldId: newId,
      machineKey: newId,
      extensionPointId:
        section === 'INTAKE'
          ? fieldType === 'PHOTO_ATTACHMENT'
            ? 'booking.intake_media'
            : 'booking.intake_form'
          : section === 'TASK'
            ? 'task.diagnostic_fields'
            : 'job.diagnosis_form',
      label:
        fieldType === 'PHOTO_ATTACHMENT'
          ? 'Arrival Vehicle Photo'
          : section === 'INTAKE'
            ? `New ${FIELD_TYPE_LABELS[fieldType]}`
            : section === 'TASK'
              ? `New Task ${FIELD_TYPE_LABELS[fieldType]}`
              : `New Diagnosis ${FIELD_TYPE_LABELS[fieldType]}`,
      section,
      type: fieldType,
      ...(fieldType === 'SINGLE_CHOICE'
        ? {
            options: [
              { id: 'option_1', label: 'Option 1' },
              { id: 'option_2', label: 'Option 2' },
            ],
          }
        : {}),
      requiredAtIntake: false,
      ...(section !== 'INTAKE' ? { required: false, validationCheckpoint: 'NONE' } : {}),
      allowNotApplicable: true,
      customerDisplayAllowed: false, // Privacy OFF by default
      order: draftFields.filter((f) => f.section === section).length,
      active: true,
      mappedCoreFieldId: null,
    };
    setDraftFields((prev) => [...prev, nextField]);
    setSelectedFieldId(newId);
    markDirty();
  }

  function updateField(id: string, patch: Partial<WorkshopCustomFieldDef>) {
    setDraftFields((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        const next = { ...f, ...patch };
        if (
          next.type === 'SINGLE_CHOICE' &&
          (next.choiceSource ?? 'STATIC') === 'STATIC' &&
          (!next.options || next.options.length === 0)
        ) {
          next.options = [
            { id: 'option_1', label: 'Option 1', active: true, sortOrder: 0 },
            { id: 'not_checked', label: 'Not checked', active: true, sortOrder: 1 },
          ];
        }
        if (next.type !== 'SINGLE_CHOICE') {
          delete next.choiceSource;
          delete next.masterId;
          delete next.masterVersionId;
          delete next.masterVersionNumber;
          delete next.parentFieldId;
          delete next.backendEntitySource;
        }
        if (next.type === 'PHOTO_ATTACHMENT') {
          delete next.unit;
          delete next.min;
          delete next.max;
          delete next.options;
          if (next.section === 'INTAKE') next.extensionPointId = 'booking.intake_media';
        } else if (next.section === 'INTAKE') {
          next.extensionPointId = 'booking.intake_form';
        } else if (next.section === 'TASK') {
          next.extensionPointId = 'task.diagnostic_fields';
        } else {
          next.extensionPointId = 'job.diagnosis_form';
        }
        return next;
      }),
    );
    markDirty();
  }

  function moveField(section: WorkshopSetupSection, id: string, dir: -1 | 1) {
    setDraftFields((prev) => {
      const sectionItems = prev
        .filter((f) => f.section === section)
        .sort((a, b) => a.order - b.order);
      const idx = sectionItems.findIndex((f) => f.id === id);
      const target = idx + dir;
      if (idx === -1 || target < 0 || target >= sectionItems.length) return prev;
      const reordered = [...sectionItems];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(target, 0, moved);
      const orderMap = new Map(reordered.map((item, i) => [item.id, i]));
      return prev.map((f) => (orderMap.has(f.id) ? { ...f, order: orderMap.get(f.id)! } : f));
    });
    markDirty();
  }

  function reorderFieldByDrop(section: WorkshopSetupSection, sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    setDraftFields((prev) => {
      const sectionItems = prev
        .filter((f) => f.section === section)
        .sort((a, b) => a.order - b.order);
      const fromIdx = sectionItems.findIndex((f) => f.id === sourceId);
      const toIdx = sectionItems.findIndex((f) => f.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const reordered = [...sectionItems];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved);
      const orderMap = new Map(reordered.map((item, i) => [item.id, i]));
      return prev.map((f) => (orderMap.has(f.id) ? { ...f, order: orderMap.get(f.id)! } : f));
    });
    markDirty();
  }

  function removeField(id: string) {
    setDraftFields((prev) =>
      prev
        .filter((f) => f.id !== id)
        .map((f) => ({
          ...f,
          ...(f.parentFieldId === id ? { parentFieldId: null } : {}),
          visibilityRule: f.visibilityRule
            ? {
                ...f.visibilityRule,
                clauses: f.visibilityRule.clauses.filter((cl) => cl.sourceFieldId !== id),
              }
            : null,
          requiredRule: f.requiredRule
            ? {
                ...f.requiredRule,
                clauses: f.requiredRule.clauses.filter((cl) => cl.sourceFieldId !== id),
              }
            : null,
        })),
    );
    if (selectedFieldId === id) setSelectedFieldId(null);
    markDirty();
  }

  function addChecklistItem(targetSection: 'INTAKE' | 'TASK' = 'INTAKE') {
    const existingIds = new Set(draftChecklist.map((c) => c.id));
    const item: WorkshopChecklistItemDef = {
      id: uniqueId(targetSection === 'TASK' ? 'task_check' : 'check_item', existingIds),
      section: targetSection,
      extensionPointId:
        targetSection === 'TASK' ? 'task.repair_checklist' : 'booking.intake_checklist',
      label: targetSection === 'TASK' ? 'New task verification check' : 'New inspection check',
      requiredAtIntake: false,
      allowNotApplicable: true,
      customerDisplayAllowed: false,
      order: draftChecklist.length,
      active: true,
    };
    setDraftChecklist((prev) => [...prev, item]);
    markDirty();
  }

  function moveChecklist(id: string, dir: -1 | 1) {
    setDraftChecklist((prev) => {
      const sorted = [...prev].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((c) => c.id === id);
      const target = idx + dir;
      if (idx === -1 || target < 0 || target >= sorted.length) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(target, 0, moved);
      return sorted.map((item, i) => ({ ...item, order: i }));
    });
    markDirty();
  }

  function addServicePreset() {
    const firstTpl = data?.repairTemplates[0]?.repairType ?? 'GENERAL_INSPECTION';
    const existingIds = new Set(draftPresets.map((p) => p.id));
    const preset: WorkshopServicePreset = {
      id: uniqueId('preset', existingIds),
      name: 'Standard Service Preset',
      serviceType: draftServiceType === 'ALL' ? 'GENERAL_INSPECTION' : draftServiceType,
      active: true,
      items: [
        {
          repairType: firstTpl,
          description: data?.repairTemplates[0]?.name ?? 'General Inspection',
          defaultLabourPaise: null,
          estimatedDurationMinutes: 45,
          noPartsRequired: false,
        },
      ],
    };
    setDraftPresets((prev) => [...prev, preset]);
    markDirty();
  }

  function addServicePackage() {
    const firstTpl = data?.repairTemplates[0];
    const existingIds = new Set(draftPackages.map((p) => p.id));
    const id = uniqueId('pkg', existingIds);
    const pkg: WorkshopServicePackage = {
      id,
      machineKey: id,
      name: 'New Service Package',
      description: '',
      active: true,
      branchId: draftScopeType === 'BRANCH' ? draftBranchId : null,
      serviceType: draftServiceType,
      vehicleFilter: {},
      repairTypes: firstTpl ? [firstTpl.repairType] : [],
      intakeFieldIds: [],
      diagnosisFieldIds: [],
      taskFieldIds: [],
      checklistItemIds: [],
      taskChecklistItemIds: [],
      estimatePresetItems: firstTpl
        ? [
            {
              repairType: firstTpl.repairType,
              description: firstTpl.name,
              defaultLabourPaise: null,
              estimatedDurationMinutes: 45,
              noPartsRequired: !firstTpl.defaultDemoSku,
            },
          ]
        : [],
      additionalEvidenceRules: [],
      customerReportEligible: false,
    };
    setDraftPackages((prev) => [...prev, pkg]);
    markDirty();
  }

  function addAdditionalEvidenceRule() {
    const firstTpl = data?.repairTemplates[0]?.repairType ?? 'AC_SYSTEM_REPAIR';
    const existingIds = new Set(draftAdditionalRules.map((r) => r.id));
    const id = uniqueId('add_ev', existingIds);
    const rule: WorkshopAdditionalEvidenceRule = {
      id,
      machineKey: id,
      repairType: firstTpl,
      requirementKey: `CUSTOM_${id.toUpperCase()}`,
      type: 'TECHNICIAN_CONFIRMATION',
      label: 'Additional Technician Sign-Off',
      required: true,
      customerDisplayAllowed: false,
      active: true,
    };
    setDraftAdditionalRules((prev) => [...prev, rule]);
    markDirty();
  }

  // --- S2 Blank-form import handlers ---
  function handlePickImportFile(file: File | null) {
    if (importPreviewUrl) URL.revokeObjectURL(importPreviewUrl);
    setImportPreviewUrl(null);
    setImportError(null);
    setImportResult(null);
    setImportFile(file);
    if (file && file.type.startsWith('image/')) {
      setImportPreviewUrl(URL.createObjectURL(file));
    }
  }

  async function handleDownloadFixture(
    kind: 'ac-blank' | 'general-blank' | 'table-checklist' | 'task-card' | 'low-contrast',
  ) {
    setImportError(null);
    try {
      const { blob, filename } = await api.fetchBlankFormFixtureBlob(kind);
      downloadBlob(blob, filename ?? `synthetic-blank-${kind}.png`);
      setBanner({
        kind: 'info',
        message: `Downloaded blank fixture "${filename ?? kind}". Upload it below to run real OCR and semantic field matching.`,
      });
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Unable to download blank fixture.');
    }
  }

  function defaultExtensionPointForSection(
    section: WorkshopSetupSection,
    action: BlankFormCandidate['suggestedAction'],
  ): WorkshopExtensionPointId {
    if (section === 'TASK') {
      return action === 'ADD_CHECKLIST_ITEM' ? 'task.repair_checklist' : 'task.diagnostic_fields';
    }
    if (section === 'DIAGNOSIS') {
      return 'job.diagnosis_form';
    }
    return action === 'ADD_CHECKLIST_ITEM' ? 'booking.intake_checklist' : 'booking.intake_form';
  }

  useEffect(() => {
    if (viewMode !== 'import' || importCapabilities || !isAuthorized) return;
    let active = true;
    api
      .getBlankFormImportCapabilities()
      .then((caps) => {
        if (active) setImportCapabilities(caps);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [importCapabilities, isAuthorized, viewMode]);

  async function handleRunBlankFormImport() {
    if (!importFile) {
      setImportError('Please select a blank PNG or JPEG image first.');
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    setManualCandidates([]);
    setCandidateOrder([]);
    setActiveCandidateId(null);
    setImportReordered(false);
    try {
      const result = await api.importBlankWorkshopForm(importFile, importFile.name);
      setImportResult(result);
      const nextDecisions: typeof candidateDecisions = {};
      const order: string[] = [];
      for (const c of result.candidates) {
        order.push(c.id);
        nextDecisions[c.id] = {
          action: c.suggestedAction,
          label: c.suggestedLabel,
          section: c.suggestedSection,
          extensionPointId:
            c.suggestedExtensionPointId ??
            defaultExtensionPointForSection(c.suggestedSection, c.suggestedAction),
          type: c.suggestedType,
          unit: c.suggestedUnit ?? '',
          optionsText: c.suggestedOptions ? c.suggestedOptions.map((o) => o.label).join(' / ') : '',
          mappedCoreFieldId: c.matchedCoreFieldId,
        };
      }
      setCandidateDecisions(nextDecisions);
      setCandidateOrder(order);
      if (order.length > 0) {
        setActiveCandidateId(order[0]);
      }
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Blank form processing failed.');
    } finally {
      setImporting(false);
    }
  }

  function handleMoveCandidate(candidateId: string, direction: -1 | 1) {
    setCandidateOrder((prev) => {
      const idx = prev.indexOf(candidateId);
      if (idx === -1) return prev;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
    setImportReordered(true);
  }

  function handleAddManualCandidate() {
    const newId = `manual_${Date.now()}_${manualCandidates.length + 1}`;
    const newCand: BlankFormCandidate = {
      id: newId,
      rawSnippet: '(Added manually during review)',
      suggestedLabel: '',
      suggestedSection: 'INTAKE',
      suggestedExtensionPointId: 'booking.intake_form',
      suggestedType: 'SHORT_TEXT',
      suggestedAction: 'ADD_NEW_FIELD',
      matchedCoreFieldId: null,
      matchedCoreFieldLabel: null,
      protectedMatch: false,
      matchMethod: 'NONE',
      matchReason: 'Manually added by reviewer during blank-form review.',
      topMatches: [],
      lineOcrConfidence: null,
      sourceRegion: null,
      layoutKind: 'LABELED_FIELD',
      reviewStatus: 'REVIEW_REQUIRED',
      ambiguityWarning: null,
      duplicateWarning: null,
      piiWarning: null,
      unsafeContentWarning: null,
      needsManualReview: true,
    };
    setManualCandidates((prev) => [...prev, newCand]);
    setCandidateOrder((prev) => [...prev, newId]);
    setCandidateDecisions((prev) => ({
      ...prev,
      [newId]: {
        action: 'ADD_NEW_FIELD',
        label: '',
        section: 'INTAKE',
        extensionPointId: 'booking.intake_form',
        type: 'SHORT_TEXT',
        unit: '',
        optionsText: '',
        mappedCoreFieldId: null,
        isManual: true,
      },
    }));
    setActiveCandidateId(newId);
  }

  async function handleApplyImportToDraft() {
    if (!importResult) return;
    const allById = new Map<string, BlankFormCandidate>();
    for (const c of importResult.candidates) allById.set(c.id, c);
    for (const c of manualCandidates) allById.set(c.id, c);
    const orderedIds =
      candidateOrder.length > 0
        ? candidateOrder
        : [...importResult.candidates, ...manualCandidates].map((c) => c.id);

    const fieldIds = new Set<string>();
    const chkIds = new Set<string>();
    const newFields: WorkshopCustomFieldDef[] = [];
    const newChecklist: WorkshopChecklistItemDef[] = [];
    let mappedCoreCount = 0;
    let ignoredCount = 0;
    let manuallyAddedCount = 0;

    for (const cid of orderedIds) {
      const cand = allById.get(cid);
      const dec = candidateDecisions[cid];
      if (!cand || !dec || dec.action === 'IGNORE' || dec.action === 'REVIEW_AMBIGUOUS') {
        ignoredCount += 1;
        continue;
      }
      if (dec.action === 'MAP_TO_EXISTING') {
        mappedCoreCount += 1;
        continue;
      }
      const label = dec.label.trim();
      if (!label) {
        ignoredCount += 1;
        continue;
      }
      if (dec.isManual) {
        manuallyAddedCount += 1;
      }
      if (dec.action === 'ADD_CHECKLIST_ITEM') {
        const id = uniqueId(makeSlug(label, 'chk'), chkIds);
        chkIds.add(id);
        newChecklist.push({
          id,
          label,
          extensionPointId:
            dec.section === 'TASK' ? 'task.repair_checklist' : 'booking.intake_checklist',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: newChecklist.length,
          active: true,
        });
        continue;
      }
      const id = uniqueId(makeSlug(label, 'field'), fieldIds);
      fieldIds.add(id);
      const parsedOptions =
        dec.type === 'SINGLE_CHOICE'
          ? dec.optionsText
              .split('/')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((optLabel, i) => ({
                id: makeSlug(optLabel, `opt_${i + 1}`),
                label: optLabel,
              }))
          : undefined;
      const safeType: WorkshopCustomFieldType =
        dec.type === 'PHOTO_ATTACHMENT' && dec.section !== 'INTAKE'
          ? 'SHORT_TEXT'
          : dec.type === 'SINGLE_CHOICE' && (!parsedOptions || parsedOptions.length === 0)
            ? 'SHORT_TEXT'
            : dec.type;
      const resolvedExt: WorkshopExtensionPointId =
        dec.section === 'TASK'
          ? 'task.diagnostic_fields'
          : dec.section === 'DIAGNOSIS'
            ? 'job.diagnosis_form'
            : safeType === 'PHOTO_ATTACHMENT'
              ? 'booking.intake_media'
              : 'booking.intake_form';

      newFields.push({
        id,
        label,
        section: dec.section,
        extensionPointId: resolvedExt,
        type: safeType,
        ...(safeType === 'NUMBER' && dec.unit.trim() ? { unit: dec.unit.trim() } : {}),
        ...(safeType === 'SINGLE_CHOICE' && parsedOptions && parsedOptions.length > 0
          ? { options: parsedOptions }
          : {}),
        requiredAtIntake: false,
        required: false,
        allowNotApplicable: true,
        customerDisplayAllowed: false,
        order: newFields.length,
        active: true,
        mappedCoreFieldId: null,
      });
    }

    const provenance: WorkshopImportProvenance = {
      method:
        importResult.semanticStatus === 'USED'
          ? 'OCR_TESSERACT_BGE'
          : 'OCR_TESSERACT_EXACT_ONLY',
      sourceKind: importResult.sourceKind,
      importedAt: importResult.processedAt,
      importedBy: user.id,
      semanticStatus: importResult.semanticStatus,
      candidateCount: importResult.candidates.length,
      acceptedNewCount: newFields.length + newChecklist.length,
      mappedCoreCount,
      ignoredCount,
      ocrConfidence: importResult.ocrConfidence,
      ...(typeof importResult.processingTimeMs === 'number'
        ? { processingTimeMs: importResult.processingTimeMs }
        : {}),
      manuallyAddedCount,
      reordered: importReordered,
      rejectedCount: ignoredCount,
      disclaimer: 'Imported blank-form labels reviewed by human manager before saving to draft.',
    };

    try {
      const res = await api.createWorkshopSetupSeries({
        name: importSetupName.trim() || 'Imported Workshop Setup',
        scopeType: importTargetScopeType,
        branchId: importTargetScopeType === 'TENANT' ? null : importTargetBranchId,
        serviceType: importTargetService,
        cloneFromEffective: false,
        fields: newFields,
        checklistItems: newChecklist,
        servicePresets: [],
        importProvenance: provenance,
      });
      await loadSetups();
      hydrateWizardFromSeries(
        res.series,
        2,
        newFields.some((f) => f.section === 'INTAKE')
          ? 'intake'
          : newFields.some((f) => f.section === 'DIAGNOSIS')
            ? 'diagnosis'
            : newFields.some((f) => f.section === 'TASK')
              ? 'task'
              : 'checklist',
      );
      setBanner({
        kind: 'success',
        message: `Saved ${newFields.length} field(s) and ${newChecklist.length} checklist item(s) to an unpublished draft. ${mappedCoreCount} existing canonical field(s) reused without duplication. Review, Preview, and Publish when ready.`,
      });
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Failed to create draft from imported fields.');
    }
  }

  const formLibrary = useMemo(() => data?.formLibrary ?? [], [data]);

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return formLibrary.filter((entry) => {
      if (libraryModuleFilter !== 'ALL' && entry.workflowModule !== libraryModuleFilter) return false;
      if (libraryCustomFilter !== 'ALL' && entry.customizability !== libraryCustomFilter) return false;
      if (!q) return true;
      return (
        entry.displayName.toLowerCase().includes(q) ||
        entry.purpose.toLowerCase().includes(q) ||
        entry.formId.toLowerCase().includes(q) ||
        entry.workflowStageLabel.toLowerCase().includes(q)
      );
    });
  }, [formLibrary, libraryCustomFilter, libraryModuleFilter, librarySearch]);

  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.series ?? []).filter((s) => {
      const hasPublished = Boolean(s.activePublishedVersionId);
      const hasDraft = Boolean(s.draft);
      if (statusFilter === 'ARCHIVED' && s.status !== 'ARCHIVED') return false;
      if (statusFilter === 'PUBLISHED' && (s.status !== 'ACTIVE' || !hasPublished)) return false;
      if (statusFilter === 'DRAFT' && (s.status !== 'ACTIVE' || !hasDraft)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.serviceType.toLowerCase().includes(q) ||
        (s.branchId ?? 'tenant').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, statusFilter]);

  const activePublishedList = useMemo(
    () => (data?.series ?? []).filter((s) => s.status === 'ACTIVE' && s.activePublishedVersionId),
    [data],
  );

  // Selected field & same-section candidate source fields for Conditional Rule Builder
  const activeSection: WorkshopSetupSection =
    editorTab === 'diagnosis' ? 'DIAGNOSIS' : editorTab === 'task' ? 'TASK' : 'INTAKE';
  const sectionFields = useMemo(
    () =>
      draftFields
        .filter((f) => f.section === activeSection)
        .slice()
        .sort((a, b) => a.order - b.order),
    [draftFields, activeSection],
  );
  const selectedField = useMemo(
    () => sectionFields.find((f) => f.id === selectedFieldId) ?? sectionFields[0] ?? null,
    [sectionFields, selectedFieldId],
  );
  const ruleSourceCandidates = useMemo(
    () =>
      selectedField
        ? sectionFields.filter((f) => f.active && f.id !== selectedField.id)
        : [],
    [sectionFields, selectedField],
  );

  // Live change summary for Step 3 Preview / Step 4 Publish
  const diffPreview = useMemo(() => {
    if (!activeSeries) return [];
    const baseVer = getActiveVersion(activeSeries);
    const prevFieldIds = new Set((baseVer?.fields ?? []).map((f) => f.id));
    const nextFieldIds = new Set(draftFields.map((f) => f.id));
    const lines: string[] = [];
    for (const f of draftFields) {
      if (!prevFieldIds.has(f.id)) lines.push(`Add ${f.section.toLowerCase()} field: ${f.label}`);
      else {
        const pf = baseVer?.fields.find((x) => x.id === f.id);
        if (pf && JSON.stringify({ ...pf, order: 0 }) !== JSON.stringify({ ...f, order: 0 })) {
          lines.push(`Update field: ${f.label}`);
        }
      }
    }
    for (const pf of baseVer?.fields ?? []) {
      if (!nextFieldIds.has(pf.id)) lines.push(`Remove field from future bookings: ${pf.label}`);
    }
    const prevChkIds = new Set((baseVer?.checklistItems ?? []).map((c) => c.id));
    for (const c of draftChecklist) {
      if (!prevChkIds.has(c.id)) {
        lines.push(
          `Add ${c.section === 'TASK' ? 'task' : 'intake'} checklist item: ${c.label}`,
        );
      }
    }
    const prevPresetIds = new Set((baseVer?.servicePresets ?? []).map((p) => p.id));
    for (const p of draftPresets) {
      if (!prevPresetIds.has(p.id)) lines.push(`Add estimate preset: ${p.name}`);
    }
    const prevPkgIds = new Set((baseVer?.servicePackages ?? []).map((p) => p.id));
    for (const pkg of draftPackages) {
      if (!prevPkgIds.has(pkg.id)) lines.push(`Add service package: ${pkg.name}`);
      else {
        const prevPkg = (baseVer?.servicePackages ?? []).find((x) => x.id === pkg.id);
        if (prevPkg && JSON.stringify(prevPkg) !== JSON.stringify(pkg)) {
          lines.push(`Update service package: ${pkg.name}`);
        }
      }
    }
    const prevRuleIds = new Set((baseVer?.additionalEvidenceRules ?? []).map((r) => r.id));
    for (const rule of draftAdditionalRules) {
      if (!prevRuleIds.has(rule.id)) {
        lines.push(`Add evidence policy (${rule.repairType}): ${rule.label}`);
      }
    }
    return lines;
  }, [
    activeSeries,
    draftAdditionalRules,
    draftChecklist,
    draftFields,
    draftPackages,
    draftPresets,
    getActiveVersion,
  ]);

  function renderRuleGroupEditor(
    targetField: WorkshopCustomFieldDef,
    kind: 'visibility' | 'required',
    group: WorkshopFieldRuleGroup | null | undefined,
  ) {
    const isVisibility = kind === 'visibility';
    const protectedFromHide = isVisibility && isFieldProtectedAgainstHiding(targetField);

    const setGroup = (next: WorkshopFieldRuleGroup | null) => {
      updateField(targetField.id, isVisibility ? { visibilityRule: next } : { requiredRule: next });
    };

    const clauses = group?.clauses ?? [];

    return (
      <div className="border border-[#DCE4EE] rounded-lg p-3 bg-[#F8FAFC] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-[#0F172A]">
            {isVisibility ? 'Conditional Visibility' : 'Conditional Requirement'}
          </div>
          {protectedFromHide ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <Lock className="w-3 h-3" />
              Protected field cannot be hidden
            </span>
          ) : isVisibility ? (
            <select
              aria-label="Visibility rule behavior"
              value={group && clauses.length > 0 ? (group.behavior ?? 'SHOW_WHEN') : 'ALWAYS'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'ALWAYS') {
                  setGroup(null);
                } else {
                  const firstSrc = ruleSourceCandidates[0];
                  setGroup({
                    behavior: v as 'SHOW_WHEN' | 'HIDE_WHEN',
                    combinator: group?.combinator ?? 'AND',
                    clauses:
                      clauses.length > 0
                        ? clauses
                        : firstSrc
                          ? [buildDefaultClause(firstSrc)]
                          : [],
                  });
                }
              }}
              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
            >
              <option value="ALWAYS">Always visible</option>
              <option value="SHOW_WHEN">Show only when...</option>
              <option value="HIDE_WHEN">Hide when...</option>
            </select>
          ) : (
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(group && clauses.length > 0)}
                onChange={(e) => {
                  if (!e.target.checked) {
                    setGroup(null);
                  } else {
                    const firstSrc = ruleSourceCandidates[0];
                    setGroup({
                      combinator: 'AND',
                      clauses: firstSrc ? [buildDefaultClause(firstSrc)] : [],
                    });
                  }
                }}
                className="rounded"
              />
              <span>Require dynamically when...</span>
            </label>
          )}
        </div>

        {!protectedFromHide && group && (
          <div className="space-y-2">
            {clauses.length > 1 && (
              <div className="flex items-center gap-2 text-[11px] text-[#475569]">
                <span>Match:</span>
                <select
                  aria-label={`${kind} rule combinator`}
                  value={group.combinator}
                  onChange={(e) =>
                    setGroup({ ...group, combinator: e.target.value as WorkshopConditionCombinator })
                  }
                  className="px-2 min-h-[28px] bg-white border border-[#DCE4EE] rounded"
                >
                  <option value="AND">ALL conditions (AND)</option>
                  <option value="OR">ANY condition (OR)</option>
                </select>
              </div>
            )}

            {ruleSourceCandidates.length === 0 ? (
              <div className="text-[11px] text-[#64748B]">
                Add at least one other active {targetField.section.toLowerCase()} field to reference in this rule.
              </div>
            ) : (
              <>
                {clauses.map((clause, clIdx) => {
                  const sourceField =
                    ruleSourceCandidates.find((f) => f.id === clause.sourceFieldId) ??
                    ruleSourceCandidates[0];
                  const allowedOps = sourceField
                    ? getAllowedOperatorsForFieldType(sourceField.type)
                    : (['IS_NOT_EMPTY'] as WorkshopConditionOperator[]);
                  const activeOp = allowedOps.includes(clause.operator)
                    ? clause.operator
                    : allowedOps[0];
                  const needsValue = activeOp !== 'IS_EMPTY' && activeOp !== 'IS_NOT_EMPTY';

                  const updateClause = (patch: Partial<WorkshopFieldConditionClause>) => {
                    const nextClauses = clauses.map((c, i) =>
                      i === clIdx ? { ...c, ...patch } : c,
                    );
                    setGroup({ ...group, clauses: nextClauses });
                  };

                  return (
                    <div
                      key={clause.id}
                      className="bg-white border border-[#DCE4EE] rounded-md p-2 space-y-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Condition source field"
                          value={clause.sourceFieldId}
                          onChange={(e) => {
                            const nextSrc = ruleSourceCandidates.find((f) => f.id === e.target.value);
                            if (!nextSrc) return;
                            const fresh = buildDefaultClause(nextSrc);
                            updateClause({
                              sourceFieldId: nextSrc.id,
                              operator: fresh.operator,
                              value: fresh.value,
                            });
                          }}
                          className="flex-1 min-w-0 px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                        >
                          {ruleSourceCandidates.map((sf) => (
                            <option key={sf.id} value={sf.id}>
                              {sf.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          aria-label="Remove condition"
                          onClick={() => {
                            const nextClauses = clauses.filter((_, i) => i !== clIdx);
                            setGroup(
                              nextClauses.length > 0 ? { ...group, clauses: nextClauses } : null,
                            );
                          }}
                          className="p-1 text-red-700 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <select
                          aria-label="Condition operator"
                          value={activeOp}
                          onChange={(e) =>
                            updateClause({
                              operator: e.target.value as WorkshopConditionOperator,
                            })
                          }
                          className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                        >
                          {allowedOps.map((op) => (
                            <option key={op} value={op}>
                              {OPERATOR_LABELS[op]}
                            </option>
                          ))}
                        </select>

                        {needsValue && sourceField && (
                          sourceField.type === 'YES_NO_NOT_CHECKED' ? (
                            <select
                              aria-label="Condition boolean value"
                              value={
                                clause.value === false || clause.value === 'NO' ? 'NO' : 'YES'
                              }
                              onChange={(e) =>
                                updateClause({ value: e.target.value === 'YES' })
                              }
                              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                            >
                              <option value="YES">Yes</option>
                              <option value="NO">No</option>
                            </select>
                          ) : sourceField.type === 'SINGLE_CHOICE' &&
                            activeOp !== 'CONTAINS' &&
                            activeOp !== 'NOT_CONTAINS' ? (
                            <select
                              aria-label="Condition choice value"
                              value={typeof clause.value === 'string' ? clause.value : ''}
                              onChange={(e) => updateClause({ value: e.target.value })}
                              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                            >
                              <option value="">Choose option...</option>
                              {(resolvedChoicesByFieldId[sourceField.id] ?? sourceField.options ?? []).map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : sourceField.type === 'NUMBER' ? (
                            <input
                              type="number"
                              step="any"
                              aria-label="Condition numeric value"
                              value={
                                clause.value === undefined || clause.value === null
                                  ? ''
                                  : String(clause.value)
                              }
                              onChange={(e) =>
                                updateClause({
                                  value: e.target.value === '' ? '' : Number(e.target.value),
                                })
                              }
                              placeholder="Enter number..."
                              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                            />
                          ) : sourceField.type === 'DATE' ? (
                            <input
                              type="date"
                              aria-label="Condition date value"
                              value={typeof clause.value === 'string' ? clause.value : ''}
                              onChange={(e) => updateClause({ value: e.target.value })}
                              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                            />
                          ) : (
                            <input
                              type="text"
                              aria-label="Condition text value"
                              value={typeof clause.value === 'string' ? clause.value : ''}
                              onChange={(e) => updateClause({ value: e.target.value })}
                              placeholder="Value..."
                              className="px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                            />
                          )
                        )}
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => {
                    const firstSrc = ruleSourceCandidates[0];
                    if (!firstSrc) return;
                    setGroup({
                      ...group,
                      clauses: [...clauses, buildDefaultClause(firstSrc)],
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[28px] text-[11px] font-medium text-[#155EEF] bg-white border border-[#BFDBFE] rounded hover:bg-blue-50"
                >
                  <Plus className="w-3 h-3" />
                  Add condition
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="bg-white border border-[#DCE4EE] rounded-xl p-6 max-w-2xl space-y-3">
        <div className="flex items-center gap-2 text-[#0F172A] font-semibold text-[16px]">
          <Lock className="w-5 h-5 text-slate-500" />
          Workshop Settings — Manager or Admin Access Required
        </div>
        <p className="text-[13px] text-[#475569]">
          Your active role ({user.role}) automatically sees the published forms and presets for your
          assigned branch during normal bookings, inspection, and diagnosis. Switch to a Manager or
          Admin account to configure setups.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-7xl">
      {/* Header & Clean Category Navigation */}
      <div className="space-y-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold text-[#0F172A] tracking-tight flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-[#155EEF] shrink-0" />
            <span>Workshop Settings · Form Library &amp; Visual Editor</span>
          </h1>
          <p className="text-[13px] text-[#475569] mt-0.5">
            Configure workshop branding, service-specific intake fields, diagnosis fields, conditional rules, checklists,
            and report layouts without coding. Published versions apply to future records only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#DCE4EE] pb-3">
          {(
            [
              ['library', 'Form Library'],
              ...(activeSeries ? ([['wizard', 'Visual Editor']] as Array<[ViewMode, string]>) : []),
              ['masters', 'Master Data'],
              ['reports', 'Report & Branding'],
              ['import', 'Import Blank Form'],
              ['versions', 'Published Versions'],
              ['company', 'Company & Team'],
            ] as Array<[ViewMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                if (mode === viewMode) return;
                if (mode === 'import') {
                  requestLeaveEditor(() => {
                    setImportError(null);
                    setImportResult(null);
                    setImportTargetBranchId(user.allowedBranchIds[0] ?? 'chennai');
                    setViewMode('import');
                  });
                } else {
                  requestLeaveEditor(() => setViewMode(mode));
                }
              }}
              className={`px-3.5 min-h-[38px] text-[13px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                viewMode === mode
                  ? 'bg-[#0B1930] text-white'
                  : 'bg-white border border-[#DCE4EE] text-[#334155] hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-[13px] ${
            banner.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : banner.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {banner.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{banner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[12px] font-medium underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <div className="bg-white border border-[#DCE4EE] rounded-xl p-6 text-[13px] text-[#475569]">
          Loading workshop form library and configurations...
        </div>
      )}
      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-[13px] text-red-800">
          {loadError}
        </div>
      )}

      {/* VIEW 1: VERIFIED FORM LIBRARY & SAVED SETUPS */}
      {!loading && data && viewMode === 'library' && (
        <div className="space-y-5">
          {/* Dynamic Registry Summary + Primary CTA */}
          <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="text-[12px] font-semibold text-[#155EEF] uppercase tracking-wide">
                  Verified Z Auto Form Registry
                </div>
                <h2 className="text-[17px] font-semibold text-[#0F172A] mt-0.5">
                  {activePublishedList.length === 0
                    ? 'Standard Z Auto Setup is active'
                    : `${activePublishedList.length} custom setup${activePublishedList.length === 1 ? '' : 's'} published`}
                </h2>
                <p className="text-[13px] text-[#475569] mt-0.5">
                  Scope resolution order: Branch + Service → Tenant + Service → Branch + All → Tenant + All → Standard.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openNewFormWizard('booking.intake_form')}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  New Custom Form
                </button>
                <button
                  type="button"
                  onClick={onOpenBookings}
                  className="px-3.5 min-h-[40px] text-[13px] font-medium bg-slate-100 hover:bg-slate-200 text-[#0F172A] rounded-lg whitespace-nowrap"
                >
                  Open Bookings &amp; Intake
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="border border-[#DCE4EE] rounded-lg p-3 bg-[#FCFDFE]">
                <div className="text-[11px] text-[#475569] font-medium">Operational Forms</div>
                <div className="text-[20px] font-semibold text-[#0F172A] tabular-nums mt-0.5">
                  {formLibrary.length}
                </div>
              </div>
              <div className="border border-[#DCE4EE] rounded-lg p-3 bg-[#FCFDFE]">
                <div className="text-[11px] text-[#475569] font-medium">Customizable Surfaces</div>
                <div className="text-[20px] font-semibold text-emerald-700 tabular-nums mt-0.5">
                  {formLibrary.filter((f) => f.customizability !== 'PROTECTED').length}
                </div>
              </div>
              <div className="border border-[#DCE4EE] rounded-lg p-3 bg-[#FCFDFE]">
                <div className="text-[11px] text-[#475569] font-medium">Platform-Protected</div>
                <div className="text-[20px] font-semibold text-[#334155] tabular-nums mt-0.5">
                  {formLibrary.filter((f) => f.customizability === 'PROTECTED').length}
                </div>
              </div>
              <div className="border border-[#DCE4EE] rounded-lg p-3 bg-[#FCFDFE]">
                <div className="text-[11px] text-[#475569] font-medium">Published Custom Setups</div>
                <div className="text-[20px] font-semibold text-[#155EEF] tabular-nums mt-0.5">
                  {activePublishedList.length}
                </div>
              </div>
            </div>
          </div>

          {/* Verified Form Library Browser */}
          <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#0F172A]">Form Library</h3>
                <p className="text-[12px] text-[#475569]">
                  Every operational Z Auto form and extension surface across intake, diagnosis, task completion, and protected core workflows.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Search forms..."
                    aria-label="Search Form Library"
                    className="pl-8 pr-3 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg w-44 sm:w-52"
                  />
                </div>
                <select
                  aria-label="Filter by workflow module"
                  value={libraryModuleFilter}
                  onChange={(e) => setLibraryModuleFilter(e.target.value)}
                  className="px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  <option value="ALL">All modules</option>
                  <option value="INTAKE">Intake</option>
                  <option value="DIAGNOSIS">Diagnosis</option>
                  <option value="ESTIMATE">Estimate</option>
                  <option value="REPAIR_EXECUTION">Repair Execution</option>
                  <option value="QC_GATE">QC Gate</option>
                  <option value="RELEASE_BILLING">Release &amp; Billing</option>
                  <option value="PASSPORT_REPORT">Repair Passport</option>
                  <option value="FOLLOW_UP">Follow-up</option>
                  <option value="CRM">Customer &amp; Vehicle</option>
                </select>
                <select
                  aria-label="Filter by customizability"
                  value={libraryCustomFilter}
                  onChange={(e) =>
                    setLibraryCustomFilter(e.target.value as 'ALL' | FormLibraryCustomizability)
                  }
                  className="px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  <option value="ALL">All access levels</option>
                  <option value="CONFIGURABLE">Configurable</option>
                  <option value="PARTIALLY_PROTECTED">Partially Protected</option>
                  <option value="PROTECTED">Protected Core</option>
                </select>
              </div>
            </div>

            {filteredLibrary.length === 0 ? (
              <div className="text-[13px] text-[#475569] py-6 text-center border border-dashed border-[#DCE4EE] rounded-lg">
                No forms match your current search or filters.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredLibrary.map((entry) => {
                  const badge = customizabilityBadge(entry.customizability);
                  const boundariesOpen = Boolean(expandedBoundaries[entry.formId]);
                  return (
                    <div
                      key={entry.formId}
                      data-testid={`form-library-card-${entry.formId}`}
                      className="border border-[#DCE4EE] rounded-xl p-4 bg-[#FCFDFE] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[14px] font-semibold text-[#0F172A]">
                              {entry.displayName}
                            </div>
                            <div className="text-[11px] font-mono text-[#64748B]">
                              {entry.formId} · {entry.workflowStageLabel}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded border shrink-0 ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>

                        <p className="text-[12px] text-[#334155] leading-relaxed">
                          {entry.purpose}
                        </p>

                        <div className="text-[11px] text-[#475569] flex flex-wrap gap-x-3 gap-y-1">
                          <span>
                            Scope: <strong className="text-[#1E293B]">{entry.supportedScopeLabel}</strong>
                          </span>
                          {entry.latestVersionNumber !== null && (
                            <span>
                              Latest: <strong className="text-emerald-700">v{entry.latestVersionNumber}</strong>
                              {entry.lastPublishedAt
                                ? ` (${new Date(entry.lastPublishedAt).toLocaleDateString()})`
                                : ''}
                            </span>
                          )}
                          {entry.draftCount > 0 && (
                            <span className="text-amber-700 font-medium">
                              {entry.draftCount} active draft
                            </span>
                          )}
                        </div>

                        {entry.protectedBoundaries.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedBoundaries((prev) => ({
                                  ...prev,
                                  [entry.formId]: !prev[entry.formId],
                                }))
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
                            >
                              <Shield className="w-3 h-3" />
                              {boundariesOpen ? 'Hide protected boundaries' : 'View protected boundaries'}
                            </button>
                            {boundariesOpen && (
                              <ul className="mt-1.5 list-disc pl-4 text-[11px] text-[#475569] space-y-0.5 bg-white border border-[#DCE4EE] rounded-lg p-2.5">
                                <li className="list-none font-medium text-[#1E293B] mb-1">
                                  {entry.customizationSummary}
                                </li>
                                {entry.protectedBoundaries.map((b, i) => (
                                  <li key={i}>{b}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0]">
                        {entry.canCreateOrEditDraft ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenLibraryForm(entry, 2)}
                              className="px-3 min-h-[32px] text-[12px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                            >
                              {entry.primarySeriesId ? 'Open Editor' : 'Customize Form'}
                            </button>
                            {entry.primarySeriesId && (
                              <button
                                type="button"
                                onClick={() => handleOpenLibraryForm(entry, 3)}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Preview
                              </button>
                            )}
                            {entry.hasVersionHistory && (
                              <button
                                type="button"
                                onClick={() => setViewMode('versions')}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                              >
                                <History className="w-3.5 h-3.5" />
                                History ({entry.publishedVersionCount})
                              </button>
                            )}
                          </div>
                        ) : entry.formId === 'report.passport_template' ? (
                          <button
                            type="button"
                            onClick={() => handleOpenLibraryForm(entry, 2)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                          >
                            <Sliders className="w-3.5 h-3.5" />
                            Configure Field Opt-In
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                            <Lock className="w-3.5 h-3.5" />
                            Locked by Platform Safety Policy
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Saved Custom Setup Series */}
          <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-[15px] font-semibold text-[#0F172A]">
                Custom Configuration Series ({data.series.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter setups..."
                    className="pl-8 pr-3 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg w-44 sm:w-52"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'ALL' | 'PUBLISHED' | 'DRAFT' | 'ARCHIVED')
                  }
                  className="px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  <option value="ALL">All statuses</option>
                  <option value="PUBLISHED">Published</option>
                  <option value="DRAFT">Has draft</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              </div>
            </div>

            {filteredSeries.length === 0 ? (
              <div className="text-[13px] text-[#475569] py-6 text-center border border-dashed border-[#DCE4EE] rounded-lg">
                No custom setup series match this filter. The standard Z Auto setup is active for all services.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredSeries.map((s) => {
                  const activeVer = getActiveVersion(s);
                  const editable = canEditSeries(s);
                  const seriesVersions = data.versions
                    .filter((v) => v.seriesId === s.id)
                    .sort((a, b) => b.versionNumber - a.versionNumber);
                  const showingHistory = historySeriesId === s.id;
                  const countsSource = s.draft ?? activeVer;

                  return (
                    <div
                      key={s.id}
                      className="border border-[#DCE4EE] rounded-xl p-4 space-y-3 bg-[#FCFDFE]"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14px] font-semibold text-[#0F172A]">
                              {s.name}
                            </span>
                            {s.status === 'ARCHIVED' ? (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                                Archived
                              </span>
                            ) : activeVer ? (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                Published v{activeVer.versionNumber}
                              </span>
                            ) : null}
                            {s.draft && s.status === 'ACTIVE' && (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                                Draft pending
                              </span>
                            )}
                            {!editable && (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                Read-only
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>
                              Scope:{' '}
                              <strong className="font-medium text-[#1E293B]">
                                {s.scopeType === 'TENANT'
                                  ? 'Tenant-wide'
                                  : formatBranchName(s.branchId ?? '')}
                              </strong>
                            </span>
                            <span>
                              Service:{' '}
                              <strong className="font-medium text-[#1E293B]">
                                {serviceTypeLabel(s.serviceType)}
                              </strong>
                            </span>
                            <span>
                              {countsSource?.fields.length ?? 0} custom field(s) ·{' '}
                              {countsSource?.checklistItems.length ?? 0} checklist ·{' '}
                              {countsSource?.servicePresets.length ?? 0} preset(s) ·{' '}
                              {countsSource?.servicePackages?.length ?? 0} package(s) ·{' '}
                              {countsSource?.additionalEvidenceRules?.length ?? 0} policy rule(s)
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {editable && s.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => hydrateWizardFromSeries(s, 2)}
                              className="px-3 min-h-[34px] text-[12px] font-medium bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                            >
                              {s.draft ? 'Edit Draft' : 'Edit Setup'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => hydrateWizardFromSeries(s, 3)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDuplicateSeries(s)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Duplicate
                          </button>
                          {seriesVersions.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setHistorySeriesId(showingHistory ? null : s.id)
                              }
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                            >
                              <History className="w-3.5 h-3.5" />
                              History ({seriesVersions.length})
                              {showingHistory ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          {editable && s.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => void handleArchiveSeries(s)}
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-red-200 rounded-lg text-red-700 hover:bg-red-50"
                            >
                              <Archive className="w-3.5 h-3.5" />
                              Archive
                            </button>
                          )}
                        </div>
                      </div>

                      {showingHistory && (
                        <div className="pt-3 border-t border-[#DCE4EE] space-y-2">
                          <div className="text-[12px] font-semibold text-[#334155]">
                            Immutable Version History
                          </div>
                          {seriesVersions.map((ver) => (
                            <div
                              key={ver.id}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-[#DCE4EE] rounded-lg px-3 py-2 text-[12px]"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="font-medium text-[#0F172A]">
                                  v{ver.versionNumber}{' '}
                                  {ver.id === s.activePublishedVersionId && (
                                    <span className="text-emerald-700 font-semibold">(Current)</span>
                                  )}
                                  {ver.restoredFromVersionId && (
                                    <span className="text-[#475569]"> · restored snapshot</span>
                                  )}
                                </div>
                                <div className="text-[#475569] truncate">
                                  {ver.changeSummary} · {new Date(ver.publishedAt).toLocaleString()}
                                </div>
                              </div>
                              {editable &&
                                s.status === 'ACTIVE' &&
                                ver.id !== s.activePublishedVersionId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevertConfirmTarget({ series: s, version: ver });
                                      setRevertChecked(false);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-[#0F172A] rounded-md shrink-0"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Restore as new version
                                  </button>
                                )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 1B: PHASE 4 DROPDOWN & MASTER DATA MANAGER */}
      {!loading && data && viewMode === 'masters' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold text-[#0F172A]">
                  Dropdown &amp; Master Data Manager
                </h2>
                <p className="text-[12px] text-[#475569] mt-0.5">
                  Create reusable, versioned option lists for intake and diagnosis dropdowns. Open and
                  historical jobs stay pinned to the version captured at booking creation.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openNewMasterEditor}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[38px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                >
                  <Plus className="w-4 h-4" />
                  New Master List
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('library')}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Form Library
                </button>
              </div>
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-[12px] text-blue-900">
              <strong>Canonical Z Auto Masters Not Duplicated:</strong> Customers, Vehicles, Technicians,
              Branches, Inventory SKUs, Service Types, and Repair Templates remain governed by their
              existing operational tables. To let a dropdown pick from those records, set its Choice
              Source to <strong>Live Z Auto Entity</strong> in the Visual Editor.
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={masterSearch}
                    onChange={(e) => setMasterSearch(e.target.value)}
                    placeholder="Search master lists..."
                    aria-label="Search Master Lists"
                    className="pl-8 pr-3 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg w-48 sm:w-60"
                  />
                </div>
                <select
                  aria-label="Filter master status"
                  value={masterStatusFilter}
                  onChange={(e) =>
                    setMasterStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'ARCHIVED')
                  }
                  className="px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  <option value="ACTIVE">Active lists</option>
                  <option value="ARCHIVED">Archived lists</option>
                  <option value="ALL">All lists</option>
                </select>
              </div>
              <span className="text-[12px] text-[#64748B]">
                {visibleMasterSeries.length} list(s) visible in your scope
              </span>
            </div>

            {visibleMasterSeries.filter((m) => {
              if (masterStatusFilter !== 'ALL' && m.status !== masterStatusFilter) return false;
              const q = masterSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                m.name.toLowerCase().includes(q) ||
                m.machineKey.toLowerCase().includes(q) ||
                (m.description ?? '').toLowerCase().includes(q)
              );
            }).length === 0 ? (
              <div className="text-[13px] text-[#475569] py-8 text-center border border-dashed border-[#DCE4EE] rounded-lg">
                No dropdown master lists match this filter yet. Click &ldquo;New Master List&rdquo; to create one.
              </div>
            ) : (
              <div className="space-y-3">
                {visibleMasterSeries
                  .filter((m) => {
                    if (masterStatusFilter !== 'ALL' && m.status !== masterStatusFilter) return false;
                    const q = masterSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      m.name.toLowerCase().includes(q) ||
                      m.machineKey.toLowerCase().includes(q) ||
                      (m.description ?? '').toLowerCase().includes(q)
                    );
                  })
                  .map((m) => {
                    const activeVer = getMasterActiveVersion(m);
                    const editable = canManageMasterSeries(m);
                    const versions = visibleMasterVersions
                      .filter((v) => v.masterId === m.id)
                      .sort((a, b) => b.versionNumber - a.versionNumber);
                    const itemsSrc = m.draft?.items ?? activeVer?.items ?? [];
                    const activeCount = itemsSrc.filter((i) => i.active).length;
                    const parentMaster = m.parentMasterId
                      ? visibleMasterSeries.find((pm) => pm.id === m.parentMasterId)
                      : null;
                    const showingHistory = masterHistoryId === m.id;

                    return (
                      <div
                        key={m.id}
                        className="border border-[#DCE4EE] rounded-xl p-4 space-y-3 bg-[#FCFDFE]"
                      >
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-semibold text-[#0F172A]">
                                {m.name}
                              </span>
                              {m.status === 'ARCHIVED' ? (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                                  Archived
                                </span>
                              ) : activeVer ? (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                  Published v{activeVer.versionNumber}
                                </span>
                              ) : (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                  Unpublished Draft
                                </span>
                              )}
                              {m.draft && m.status === 'ACTIVE' && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                                  Draft pending (rev {m.draftRevision})
                                </span>
                              )}
                              {!editable && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                  Read-only
                                </span>
                              )}
                            </div>

                            {m.description && (
                              <div className="text-[12px] text-[#334155]">{m.description}</div>
                            )}

                            <div className="text-[11px] text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>
                                Scope:{' '}
                                <strong className="text-[#1E293B]">
                                  {m.scopeType === 'TENANT'
                                    ? 'Tenant-wide'
                                    : formatBranchName(m.branchId ?? '')}
                                </strong>
                              </span>
                              <span className="font-mono">Key: {m.machineKey}</span>
                              <span>
                                {activeCount}/{itemsSrc.length} active option(s)
                              </span>
                              {parentMaster && (
                                <span>
                                  Child of: <strong>{parentMaster.name}</strong>
                                </span>
                              )}
                              {activeVer && (
                                <span className="font-mono">sha256:{activeVer.sha256.slice(0, 10)}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {editable && m.status === 'ACTIVE' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditMasterEditor(m)}
                                  className="px-3 min-h-[34px] text-[12px] font-medium bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                                >
                                  {m.draft ? 'Edit Draft' : 'Edit / Add Items'}
                                </button>
                                {m.draft && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handlePublishPendingMasterSeries(m)}
                                      className="px-3 min-h-[34px] text-[12px] font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                                    >
                                      Publish Draft
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDiscardMasterDraft(m)}
                                      className="px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                                    >
                                      Discard Draft
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                            {versions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setMasterHistoryId(showingHistory ? null : m.id)}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                              >
                                <History className="w-3.5 h-3.5" />
                                Versions ({versions.length})
                              </button>
                            )}
                            {editable && m.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={() => void handleArchiveMasterSeries(m)}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-red-200 rounded-lg text-red-700 hover:bg-red-50"
                              >
                                <Archive className="w-3.5 h-3.5" />
                                Archive
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {itemsSrc.slice(0, 12).map((item) => (
                            <span
                              key={item.id}
                              className={`text-[11px] px-2 py-0.5 rounded border ${
                                item.active
                                  ? 'bg-white border-[#DCE4EE] text-[#1E293B]'
                                  : 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                              }`}
                            >
                              {item.label}
                              {item.tamilLabel ? ` (${item.tamilLabel})` : ''}
                            </span>
                          ))}
                          {itemsSrc.length > 12 && (
                            <span className="text-[11px] text-[#64748B] px-1.5 py-0.5">
                              +{itemsSrc.length - 12} more
                            </span>
                          )}
                        </div>

                        {showingHistory && (
                          <div className="pt-3 border-t border-[#DCE4EE] space-y-2">
                            <div className="text-[12px] font-semibold text-[#334155]">
                              Immutable Master Version History
                            </div>
                            {versions.map((ver) => (
                              <div
                                key={ver.id}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-[#DCE4EE] rounded-lg px-3 py-2 text-[12px]"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <div className="font-medium text-[#0F172A]">
                                    v{ver.versionNumber}{' '}
                                    {ver.id === m.activePublishedVersionId && (
                                      <span className="text-emerald-700 font-semibold">(Current)</span>
                                    )}
                                    <span className="text-[#64748B] font-mono text-[11px] ml-2">
                                      sha256:{ver.sha256.slice(0, 10)}
                                    </span>
                                  </div>
                                  <div className="text-[#475569] truncate">
                                    {ver.changeSummary} · {ver.items.filter((i) => i.active).length}/
                                    {ver.items.length} active · {new Date(ver.publishedAt).toLocaleString()}
                                  </div>
                                </div>
                                {editable &&
                                  m.status === 'ACTIVE' &&
                                  ver.id !== m.activePublishedVersionId && (
                                    <button
                                      type="button"
                                      onClick={() => setMasterRevertTarget({ series: m, version: ver })}
                                      className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-[#0F172A] rounded-md shrink-0"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      Restore as new version
                                    </button>
                                  )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: PUBLISHED VERSIONS LEDGER */}
      {!loading && data && viewMode === 'versions' && (
        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold text-[#0F172A]">Published Setup Versions</h2>
              <p className="text-[12px] text-[#475569]">
                Immutable snapshots pinned to historical bookings and jobs. Restoring creates a new successor version for future bookings only.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('library')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Form Library
            </button>
          </div>

          {data.versions.length === 0 ? (
            <div className="text-[13px] text-[#475569] py-8 text-center border border-dashed border-[#DCE4EE] rounded-lg">
              No custom setup versions have been published yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.versions
                .slice()
                .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
                .map((ver) => {
                  const series = data.series.find((s) => s.id === ver.seriesId);
                  const isCurrent = series?.activePublishedVersionId === ver.id;
                  const editable = series ? canEditSeries(series) && series.status === 'ACTIVE' : false;
                  return (
                    <div
                      key={ver.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#DCE4EE] rounded-xl p-3.5 bg-[#FCFDFE]"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-[#0F172A]">
                            {ver.name} · v{ver.versionNumber}
                          </span>
                          {isCurrent && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                              Active
                            </span>
                          )}
                          <span className="text-[11px] text-[#475569]">
                            {ver.scopeType === 'TENANT'
                              ? 'Tenant-wide'
                              : formatBranchName(ver.branchId ?? '')}{' '}
                            · {serviceTypeLabel(ver.serviceType)}
                          </span>
                        </div>
                        <div className="text-[12px] text-[#475569]">
                          {ver.changeSummary} · {new Date(ver.publishedAt).toLocaleString()} ·{' '}
                          {ver.fields.length} field(s), {ver.checklistItems.length} check(s),{' '}
                          {ver.servicePresets.length} preset(s)
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {series && (
                          <button
                            type="button"
                            onClick={() => hydrateWizardFromSeries(series, 3)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Preview Series
                          </button>
                        )}
                        {series && editable && !isCurrent && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevertConfirmTarget({ series, version: ver });
                              setRevertChecked(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-slate-100 hover:bg-slate-200 text-[#0F172A] rounded-lg"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore as new version
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* VIEW: PHASE 7 REPORT DESIGNER & WORKSHOP BRANDING */}
      {!loading && data && viewMode === 'reports' && (
        <ReportDesignerPanel
          user={user}
          branches={branches}
          serviceTypes={data.serviceTypes.map((st) => st.value)}
          onBrandingUpdated={onBrandingUpdated}
        />
      )}

      {/* VIEW: PHASE 8B.2 COMPANY, BRANCHES & TEAM MEMBERSHIPS */}
      {!loading && data && viewMode === 'company' && (
        <CompanyTeamPanel user={user} />
      )}

      {/* VIEW 3: PHASE 6 INTELLIGENT BLANK-FORM IMPORT & SIDE-BY-SIDE REVIEW */}
      {!loading && data && viewMode === 'import' && (
        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#DCE4EE] pb-4">
            <div>
              <h2 className="text-[17px] font-semibold text-[#0F172A] flex items-center gap-2">
                <FileUp className="w-5 h-5 text-[#155EEF]" />
                Import Blank Form — Side-by-Side Review
              </h2>
              <p className="text-[13px] text-[#475569] mt-1">
                Upload a <strong>blank</strong> printed inspection or checklist image (PNG or JPEG).
                Processing uses local Tesseract.js OCR with bounding-box regions and BGE-small
                canonical field matching. Original images and OCR text are never stored or
                published automatically.
              </p>
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums shrink-0 sm:text-right">
              <div>Supported: <strong>PNG, JPEG</strong> (max 5 MiB)</div>
              <div>PDF / Handwriting: <strong>Unavailable in this build</strong></div>
            </div>
          </div>

          <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-4 py-3 text-[12px] text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>Blank templates only:</strong> Do not upload customer names, phone numbers,
              vehicle registrations, completed readings, or populated diagnostic reports. Draft
              fields always default to optional and hidden from customer views until reviewed.
            </span>
          </div>

          {importCapabilities && (
            <div className="border border-[#DCE4EE] rounded-lg px-4 py-3 bg-[#F8FAFC] text-[12px] text-[#334155] space-y-1">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <span>
                  OCR: <strong>{importCapabilities.ocrEngine.id}</strong> (printed text + regions)
                </span>
                <span>
                  Semantic Matcher: <strong>{importCapabilities.semanticMatcher.id}</strong>
                </span>
                <span>
                  Docling: <strong>Not installed</strong>
                </span>
                <span>
                  Max image:{' '}
                  <strong className="tabular-nums">
                    {Math.round(importCapabilities.maxPixels / 1_000_000)} MP
                  </strong>{' '}
                  / {importCapabilities.maxDimensionPx} px side
                </span>
              </div>
              <div className="text-[11px] text-[#64748B]">
                {importCapabilities.unsupportedFormats[0]?.reason}
              </div>
            </div>
          )}

          {/* Target scope for resulting draft */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-[12px] font-semibold text-[#334155]">Draft Setup Name</label>
              <input
                type="text"
                value={importSetupName}
                onChange={(e) => setImportSetupName(e.target.value)}
                className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div>
              <label className="text-[12px] font-semibold text-[#334155]">Scope</label>
              <select
                value={importTargetScopeType}
                onChange={(e) => setImportTargetScopeType(e.target.value as WorkshopSetupScopeType)}
                className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
              >
                <option value="BRANCH">Specific branch</option>
                {data.canManageTenant && <option value="TENANT">Tenant-wide</option>}
              </select>
            </div>
            {importTargetScopeType === 'BRANCH' && (
              <div>
                <label className="text-[12px] font-semibold text-[#334155]">Branch</label>
                <select
                  value={importTargetBranchId}
                  onChange={(e) => setImportTargetBranchId(e.target.value)}
                  className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  {branches
                    .filter((b) => data.manageableBranchIds.includes(b.id))
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label className="text-[12px] font-semibold text-[#334155]">Service Type</label>
              <select
                value={importTargetService}
                onChange={(e) => setImportTargetService(e.target.value)}
                className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
              >
                {data.serviceTypes.map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[12px] bg-[#F8FAFC] border border-[#DCE4EE] rounded-lg p-3">
            <span className="font-medium text-[#334155]">Synthetic blank fixtures:</span>
            {([
              ['ac-blank', 'AC Service (.png)'],
              ['general-blank', 'General Inspection (.png)'],
              ['table-checklist', 'Multi-Section Table (.png)'],
              ['task-card', 'Task Card (.png)'],
              ['low-contrast', 'Low Contrast (.png)'],
            ] as const).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                onClick={() => void handleDownloadFixture(kind)}
                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] bg-white border border-[#DCE4EE] rounded-md text-[#155EEF] font-medium hover:bg-blue-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="border-2 border-dashed border-[#CBD5E1] rounded-xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-[#F8FAFC]">
            <div className="space-y-1 min-w-0">
              <label
                htmlFor="blank-form-file-input"
                className="text-[13px] font-semibold text-[#0F172A] block"
              >
                Select blank form image (PNG or JPEG, max 5 MiB)
              </label>
              <input
                id="blank-form-file-input"
                type="file"
                accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                onChange={(e) => handlePickImportFile(e.target.files?.[0] ?? null)}
                className="text-[12px] text-[#334155] max-w-full"
              />
              <div className="text-[11px] text-[#64748B]">
                PDFs, Office files, disguised files, and handwritten forms are rejected or unsupported.
              </div>
            </div>
            <button
              type="button"
              disabled={!importFile || importing}
              onClick={() => void handleRunBlankFormImport()}
              className="px-4 min-h-[40px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {importing ? 'Scanning with OCR & BGE...' : 'Scan & Suggest Fields'}
            </button>
          </div>

          {!importResult && importPreviewUrl && (
            <div className="border border-[#DCE4EE] rounded-lg p-3 bg-white max-w-md">
              <div className="text-[11px] font-medium text-[#64748B] mb-2">
                Transient preview (browser memory only — not uploaded until scan)
              </div>
              <img
                src={importPreviewUrl}
                alt="Selected blank form preview"
                className="max-h-56 w-auto rounded border border-slate-200"
              />
            </div>
          )}

          {importError && (
            <div
              className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-[13px] text-red-800"
              role="alert"
            >
              {importError}
            </div>
          )}

          {importResult && (
            <div className="space-y-4 pt-3 border-t border-[#DCE4EE]">
              {/* Clean summary metrics bar (zero pills, tabular numerals) */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4EE] pb-3 text-[12px] text-[#334155]">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tabular-nums">
                  <span>
                    Format: <strong>{importResult.sourceKind}</strong>
                  </span>
                  <span>
                    OCR: <strong>{importResult.ocrStatus}</strong>
                    {importResult.ocrConfidence !== null ? ` (${importResult.ocrConfidence}%)` : ''}
                  </span>
                  <span>
                    Semantic matcher: <strong>{importResult.semanticStatus}</strong>
                  </span>
                  <span>
                    Candidates:{' '}
                    <strong>{importResult.candidates.length + manualCandidates.length}</strong>
                  </span>
                  {typeof importResult.processingTimeMs === 'number' && (
                    <span>
                      Processed: <strong>{importResult.processingTimeMs} ms</strong>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleAddManualCandidate}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-md text-[#0F172A] hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Missing Field
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[#475569] cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={showAdvancedScores}
                      onChange={(e) => setShowAdvancedScores(e.target.checked)}
                      className="rounded"
                    />
                    Show similarity details
                  </label>
                </div>
              </div>

              {importResult.scoreInterpretationNote && (
                <p className="text-[11px] text-[#64748B]">{importResult.scoreInterpretationNote}</p>
              )}

              {importResult.potentialFilledDocument && importResult.filledDocumentWarning && (
                <div className="bg-red-50 border border-red-300 rounded-lg px-4 py-3 text-[12px] text-red-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  <span>
                    <strong>Potential filled document detected:</strong>{' '}
                    {importResult.filledDocumentWarning}
                  </span>
                </div>
              )}

              {importResult.warnings.length > 0 && (
                <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-3 space-y-1 text-[12px] text-amber-900">
                  {importResult.warnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {/* SIDE-BY-SIDE REVIEW WORKSPACE */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                {/* LEFT: Original transient document preview with bbox region highlight */}
                <div className="xl:col-span-5 xl:sticky xl:top-4 border border-[#DCE4EE] rounded-xl bg-[#F8FAFC] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-[#475569]">
                    <span className="font-semibold text-[#0F172A]">
                      Original Document (Transient Preview)
                    </span>
                    {importResult.imageWidth && importResult.imageHeight && (
                      <span className="tabular-nums">
                        {importResult.imageWidth} × {importResult.imageHeight} px
                      </span>
                    )}
                  </div>

                  {importPreviewUrl ? (
                    <div className="relative bg-white border border-[#DCE4EE] rounded-lg overflow-hidden">
                      <img
                        src={importPreviewUrl}
                        alt="Uploaded blank form preview with region highlighting"
                        className="w-full h-auto block select-none"
                      />
                      {[...importResult.candidates].map((c) => {
                        if (!c.sourceRegion) return null;
                        const isActive = c.id === activeCandidateId;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            aria-label={`Highlight region for ${c.suggestedLabel}`}
                            onClick={() => setActiveCandidateId(c.id)}
                            className={`absolute transition-colors ${
                              isActive
                                ? 'border-2 border-[#155EEF] bg-[#155EEF]/15 z-10'
                                : 'border border-slate-400/50 hover:border-[#155EEF]/70 bg-transparent'
                            }`}
                            style={{
                              left: `${c.sourceRegion.x * 100}%`,
                              top: `${c.sourceRegion.y * 100}%`,
                              width: `${Math.max(0.02, c.sourceRegion.width) * 100}%`,
                              height: `${Math.max(0.015, c.sourceRegion.height) * 100}%`,
                            }}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-white border border-[#DCE4EE] rounded-lg p-6 text-[12px] text-[#64748B] text-center">
                      No local preview available.
                    </div>
                  )}

                  <div className="text-[11px] text-[#64748B] space-y-1">
                    {importResult.orientationNote && <div>{importResult.orientationNote}</div>}
                    {importResult.detectedSections && importResult.detectedSections.length > 0 && (
                      <div>
                        Detected sections:{' '}
                        <strong className="text-[#334155]">
                          {importResult.detectedSections.join(' → ')}
                        </strong>
                      </div>
                    )}
                    {importResult.preprocessingSteps && importResult.preprocessingSteps.length > 0 && (
                      <div>Steps: {importResult.preprocessingSteps.join(' · ')}</div>
                    )}
                    {importResult.retentionPolicyNote && (
                      <div className="pt-1 border-t border-[#DCE4EE]">
                        {importResult.retentionPolicyNote}
                      </div>
                    )}
                  </div>
                </div>

                {/* RIGHT: Reconstructed candidate list with full edit/reorder/remap controls */}
                <div className="xl:col-span-7 space-y-2.5">
                  {(() => {
                    const allById = new Map<string, BlankFormCandidate>();
                    for (const c of importResult.candidates) allById.set(c.id, c);
                    for (const c of manualCandidates) allById.set(c.id, c);
                    const orderedIds =
                      candidateOrder.length > 0
                        ? candidateOrder
                        : [...importResult.candidates, ...manualCandidates].map((c) => c.id);

                    if (orderedIds.length === 0) {
                      return (
                        <div className="border border-[#DCE4EE] rounded-xl p-6 text-center text-[13px] text-[#475569] space-y-3">
                          <div>
                            No readable form fields were detected. Nothing was invented. You can
                            add fields manually below or upload a clearer photo.
                          </div>
                          <button
                            type="button"
                            onClick={handleAddManualCandidate}
                            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                          >
                            <Plus className="w-4 h-4" />
                            Add Field Manually
                          </button>
                        </div>
                      );
                    }

                    const catalogOptions =
                      importResult.canonicalCatalogOptions ??
                      data.canonicalFields.map((f) => ({
                        id: f.id,
                        label: f.label,
                        section: f.section,
                        locked: f.locked,
                        locationLabel: f.locationLabel,
                      }));

                    return orderedIds.map((cid, idx) => {
                      const cand = allById.get(cid);
                      const dec = candidateDecisions[cid];
                      if (!cand || !dec) return null;
                      const isActive = activeCandidateId === cand.id;
                      const statusText =
                        cand.reviewStatus === 'UNSAFE_EXCLUDED'
                          ? 'Unsafe content excluded'
                          : cand.reviewStatus === 'PRIVACY_WARNING'
                            ? 'Privacy warning — review carefully'
                            : cand.reviewStatus === 'DUPLICATE_DETECTED'
                              ? 'Duplicate label detected'
                              : cand.reviewStatus === 'AUTO_SUGGEST_REUSE'
                                ? 'Suggested canonical reuse'
                                : 'Review required';

                      return (
                        <div
                          key={cand.id}
                          onClick={() => setActiveCandidateId(cand.id)}
                          className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
                            cand.unsafeContentWarning || cand.piiWarning
                              ? 'border-red-300 bg-red-50/40'
                              : isActive
                                ? 'border-[#155EEF] bg-[#F8FBFF]'
                                : cand.ambiguityWarning
                                  ? 'border-amber-300 bg-amber-50/25'
                                  : 'border-[#DCE4EE] bg-white'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#64748B] tabular-nums">
                                <span className="font-semibold text-[#0F172A]">#{idx + 1}</span>
                                <span>{statusText}</span>
                                {cand.sourceRegion && (
                                  <span>
                                    Line {cand.sourceRegion.lineIndex} (p.{cand.sourceRegion.page})
                                  </span>
                                )}
                                {cand.layoutKind && (
                                  <span className="text-[#475569]">
                                    {cand.layoutKind.replace(/_/g, ' ').toLowerCase()}
                                  </span>
                                )}
                                {cand.lineOcrConfidence !== null &&
                                  cand.lineOcrConfidence !== undefined && (
                                    <span>OCR {cand.lineOcrConfidence}%</span>
                                  )}
                              </div>
                              <div className="text-[11px] font-mono text-[#475569] truncate">
                                Printed: &ldquo;{cand.rawSnippet}&rdquo;
                              </div>
                              {cand.matchedCoreFieldLabel && (
                                <div className="text-[12px] font-medium text-[#155EEF] flex items-center gap-1.5 flex-wrap">
                                  {cand.protectedMatch && (
                                    <Lock className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <span>
                                    Existing: &ldquo;{cand.matchedCoreFieldLabel}&rdquo;
                                    {cand.matchMethod === 'EXACT_ALIAS'
                                      ? ' (exact alias)'
                                      : ' (BGE semantic similarity)'}
                                    {cand.protectedMatch
                                      ? ' — protected, read-only reuse'
                                      : ''}
                                  </span>
                                </div>
                              )}
                              {cand.matchReason && (
                                <div className="text-[11px] text-[#64748B]">{cand.matchReason}</div>
                              )}
                              {cand.ambiguityWarning && (
                                <div className="text-[11px] text-amber-800">
                                  {cand.ambiguityWarning}
                                </div>
                              )}
                              {cand.duplicateWarning && (
                                <div className="text-[11px] text-amber-800">
                                  {cand.duplicateWarning}
                                </div>
                              )}
                              {cand.piiWarning && (
                                <div className="text-[11px] font-semibold text-red-700">
                                  {cand.piiWarning}
                                </div>
                              )}
                              {cand.unsafeContentWarning && (
                                <div className="text-[11px] font-semibold text-red-700">
                                  {cand.unsafeContentWarning}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Move ${dec.label || cand.suggestedLabel} up`}
                                disabled={idx === 0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveCandidate(cand.id, -1);
                                }}
                                className="p-1.5 border border-[#DCE4EE] rounded-md bg-white text-[#475569] hover:bg-slate-50 disabled:opacity-40"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${dec.label || cand.suggestedLabel} down`}
                                disabled={idx === orderedIds.length - 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveCandidate(cand.id, 1);
                                }}
                                className="p-1.5 border border-[#DCE4EE] rounded-md bg-white text-[#475569] hover:bg-slate-50 disabled:opacity-40"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <select
                                aria-label={`Decision for ${cand.suggestedLabel || 'manual field'}`}
                                value={dec.action}
                                onChange={(e) => {
                                  const nextAction = e.target
                                    .value as BlankFormCandidate['suggestedAction'];
                                  setCandidateDecisions((prev) => ({
                                    ...prev,
                                    [cand.id]: {
                                      ...prev[cand.id],
                                      action: nextAction,
                                      extensionPointId: defaultExtensionPointForSection(
                                        prev[cand.id].section,
                                        nextAction,
                                      ),
                                    },
                                  }));
                                }}
                                className="px-2 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg"
                              >
                                <option value="MAP_TO_EXISTING">Map to Existing</option>
                                <option value="ADD_NEW_FIELD">Add New Field</option>
                                <option value="ADD_CHECKLIST_ITEM">Add Checklist Item</option>
                                <option value="REVIEW_AMBIGUOUS">Skip for Now</option>
                                <option value="IGNORE">Reject / Ignore</option>
                              </select>
                            </div>
                          </div>

                          {dec.action === 'MAP_TO_EXISTING' && (
                            <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2 text-[12px]">
                              <label className="text-[#475569] whitespace-nowrap">
                                Canonical field:
                              </label>
                              <select
                                aria-label={`Canonical field mapping for ${cand.suggestedLabel}`}
                                value={dec.mappedCoreFieldId ?? ''}
                                onChange={(e) =>
                                  setCandidateDecisions((prev) => ({
                                    ...prev,
                                    [cand.id]: {
                                      ...prev[cand.id],
                                      mappedCoreFieldId: e.target.value || null,
                                    },
                                  }))
                                }
                                className="flex-1 px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                              >
                                <option value="">Select existing canonical field...</option>
                                {catalogOptions.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label} ({opt.section}
                                    {opt.locked ? ' · protected read-only' : ''})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {(dec.action === 'ADD_NEW_FIELD' ||
                            dec.action === 'ADD_CHECKLIST_ITEM') && (
                            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 pt-1">
                              <input
                                type="text"
                                value={dec.label}
                                onChange={(e) =>
                                  setCandidateDecisions((prev) => ({
                                    ...prev,
                                    [cand.id]: { ...prev[cand.id], label: e.target.value },
                                  }))
                                }
                                placeholder="Field or checklist label"
                                className="sm:col-span-2 px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                              />
                              <select
                                aria-label={`Section for ${dec.label || cand.suggestedLabel}`}
                                value={dec.section}
                                onChange={(e) => {
                                  const nextSection = e.target.value as WorkshopSetupSection;
                                  setCandidateDecisions((prev) => {
                                    const cur = prev[cand.id];
                                    const nextType =
                                      cur.type === 'PHOTO_ATTACHMENT' && nextSection !== 'INTAKE'
                                        ? 'SHORT_TEXT'
                                        : cur.type;
                                    return {
                                      ...prev,
                                      [cand.id]: {
                                        ...cur,
                                        section: nextSection,
                                        type: nextType,
                                        extensionPointId: defaultExtensionPointForSection(
                                          nextSection,
                                          cur.action,
                                        ),
                                      },
                                    };
                                  });
                                }}
                                className="sm:col-span-2 px-2 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                              >
                                <option value="INTAKE">Intake</option>
                                <option value="DIAGNOSIS">Diagnosis</option>
                                <option value="TASK">Repair Task</option>
                              </select>
                              {dec.action === 'ADD_NEW_FIELD' && (
                                <select
                                  aria-label={`Field type for ${dec.label || cand.suggestedLabel}`}
                                  value={dec.type}
                                  onChange={(e) =>
                                    setCandidateDecisions((prev) => ({
                                      ...prev,
                                      [cand.id]: {
                                        ...prev[cand.id],
                                        type: e.target.value as WorkshopCustomFieldType,
                                      },
                                    }))
                                  }
                                  className="sm:col-span-2 px-2 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                >
                                  {(Object.keys(FIELD_TYPE_LABELS) as WorkshopCustomFieldType[])
                                    .filter(
                                      (t) => t !== 'PHOTO_ATTACHMENT' || dec.section === 'INTAKE',
                                    )
                                    .map((t) => (
                                      <option key={t} value={t}>
                                        {FIELD_TYPE_LABELS[t]}
                                      </option>
                                    ))}
                                </select>
                              )}
                              {dec.action === 'ADD_NEW_FIELD' && dec.type === 'NUMBER' && (
                                <input
                                  type="text"
                                  value={dec.unit}
                                  onChange={(e) =>
                                    setCandidateDecisions((prev) => ({
                                      ...prev,
                                      [cand.id]: { ...prev[cand.id], unit: e.target.value },
                                    }))
                                  }
                                  placeholder="Unit (e.g. °C, psi, mm)"
                                  className="sm:col-span-3 px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                />
                              )}
                              {dec.action === 'ADD_NEW_FIELD' && dec.type === 'SINGLE_CHOICE' && (
                                <input
                                  type="text"
                                  value={dec.optionsText}
                                  onChange={(e) =>
                                    setCandidateDecisions((prev) => ({
                                      ...prev,
                                      [cand.id]: { ...prev[cand.id], optionsText: e.target.value },
                                    }))
                                  }
                                  placeholder="Options separated by / (e.g. Clean / Dirty / Not checked)"
                                  className="sm:col-span-6 px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                />
                              )}
                              <div className="sm:col-span-6 text-[11px] text-[#64748B]">
                                Target extension point:{' '}
                                <span className="font-mono text-[#334155]">
                                  {dec.extensionPointId}
                                </span>{' '}
                                · Optional &amp; hidden from customer view by default.
                              </div>
                            </div>
                          )}

                          {showAdvancedScores && cand.topMatches.length > 0 && (
                            <div className="text-[11px] text-[#475569] font-mono pt-1.5 border-t border-[#E2E8F0] space-y-0.5 tabular-nums">
                              <div className="font-sans text-[#64748B]">
                                Top canonical similarity rankings (heuristic only, not a probability):
                              </div>
                              {cand.topMatches.map((m) => (
                                <div key={m.canonicalFieldId}>
                                  {m.canonicalLabel} [{m.method}
                                  {m.similarityScore !== null ? ` · cos=${m.similarityScore}` : ''}
                                  {m.protectedField ? ' · protected' : ''}]
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#DCE4EE]">
                <p className="text-[11px] text-[#64748B] max-w-xl">{importResult.disclaimer}</p>
                <button
                  type="button"
                  onClick={() => void handleApplyImportToDraft()}
                  className="px-4 min-h-[40px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 whitespace-nowrap"
                >
                  Save Reviewed Suggestions as Draft
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: 4-STEP VISUAL FORM EDITOR, PREVIEW & PUBLISH */}
      {!loading && data && viewMode === 'wizard' && activeSeries && (
        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#DCE4EE] pb-4">
            <div className="flex flex-wrap items-center gap-2">
              {([
                [1, '1. Scope & Merge'],
                [2, '2. Visual Editor'],
                [3, '3. Interactive Preview'],
                [4, '4. Publish'],
              ] as Array<[WizardStep, string]>).map(([num, label]) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setWizardStep(num)}
                  className={`px-3 min-h-[34px] text-[12px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    wizardStep === num
                      ? 'bg-[#155EEF] text-white'
                      : 'bg-slate-100 text-[#334155] hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
              <span className="font-medium text-[#0F172A] truncate max-w-[220px]">{draftName}</span>
              <span
                className={`font-medium ${
                  draftValidationErrors.length > 0
                    ? 'text-red-700'
                    : saveState === 'saved'
                      ? 'text-emerald-700'
                      : saveState === 'conflict' || saveState === 'error'
                        ? 'text-red-700'
                        : dirtyRef.current
                          ? 'text-amber-700'
                          : 'text-[#64748B]'
                }`}
              >
                {draftValidationErrors.length > 0
                  ? 'Unsaved edits — fix rule issues'
                  : saveState === 'saving'
                    ? 'Saving draft...'
                    : saveState === 'saved'
                      ? `Saved (rev ${draftRevision})`
                      : saveState === 'conflict'
                        ? 'Draft conflict — reload required'
                        : saveState === 'error'
                          ? 'Save failed'
                          : dirtyRef.current
                            ? `Unsaved edits (rev ${draftRevision})`
                            : `Draft rev ${draftRevision}`}
              </span>
              {canEditSeries(activeSeries) && !publishedResult && (
                <button
                  type="button"
                  onClick={() => void persistDraftNow()}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg hover:bg-slate-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save
                </button>
              )}
              <button
                type="button"
                onClick={() => requestLeaveEditor(() => setViewMode('library'))}
                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#334155] hover:bg-slate-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Library
              </button>
            </div>
          </div>

          {saveError && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-[13px] text-red-800" role="alert">
              {saveError}
            </div>
          )}

          {/* STEP 1: CHOOSE SCOPE */}
          {wizardStep === 1 && (
            <div className="space-y-4 max-w-2xl">
              <div className="space-y-1.5">
                <label htmlFor="ws-setup-name" className="text-[13px] font-semibold text-[#0F172A]">
                  Setup Name
                </label>
                <input
                  id="ws-setup-name"
                  type="text"
                  value={draftName}
                  onChange={(e) => {
                    setDraftName(e.target.value);
                    markDirty();
                  }}
                  className="w-full px-3 min-h-[40px] text-[14px] border border-[#DCE4EE] rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="ws-scope-type" className="text-[13px] font-semibold text-[#0F172A]">
                    Applies To
                  </label>
                  <select
                    id="ws-scope-type"
                    disabled={Boolean(activeSeries.activePublishedVersionId)}
                    value={draftScopeType}
                    onChange={(e) => {
                      const next = e.target.value as WorkshopSetupScopeType;
                      setDraftScopeType(next);
                      if (next === 'TENANT') setDraftBranchId(null);
                      else setDraftBranchId(user.allowedBranchIds[0] ?? null);
                      markDirty();
                    }}
                    className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white disabled:bg-slate-50"
                  >
                    <option value="BRANCH">Specific Branch</option>
                    {data.canManageTenant && <option value="TENANT">Tenant-wide (All branches)</option>}
                  </select>
                </div>

                {draftScopeType === 'BRANCH' && (
                  <div className="space-y-1.5">
                    <label htmlFor="ws-branch" className="text-[13px] font-semibold text-[#0F172A]">
                      Branch
                    </label>
                    <select
                      id="ws-branch"
                      disabled={Boolean(activeSeries.activePublishedVersionId)}
                      value={draftBranchId ?? ''}
                      onChange={(e) => {
                        setDraftBranchId(e.target.value);
                        markDirty();
                      }}
                      className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white disabled:bg-slate-50"
                    >
                      {branches
                        .filter((b) => data.manageableBranchIds.includes(b.id))
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="ws-service-type" className="text-[13px] font-semibold text-[#0F172A]">
                    Service Type
                  </label>
                  <select
                    id="ws-service-type"
                    disabled={Boolean(activeSeries.activePublishedVersionId)}
                    value={draftServiceType}
                    onChange={(e) => {
                      setDraftServiceType(e.target.value);
                      markDirty();
                    }}
                    className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white disabled:bg-slate-50"
                  >
                    {data.serviceTypes.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="ws-merge-mode" className="text-[13px] font-semibold text-[#0F172A]">
                    Inheritance &amp; Merge Mode
                  </label>
                  <select
                    id="ws-merge-mode"
                    value={draftMergeMode}
                    onChange={(e) => {
                      setDraftMergeMode(e.target.value as WorkshopSetupMergeMode);
                      markDirty();
                    }}
                    className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                  >
                    <option value="EXTEND">
                      Extend parent layers (compose company + branch rules, recommended for specializations)
                    </option>
                    <option value="REPLACE">
                      Replace optional parent rules (keeps platform invariants &amp; locked company rules)
                    </option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: 3-PANE VISUAL FORM EDITOR & CONDITIONAL RULE BUILDER */}
          {wizardStep === 2 && (
            <div className="space-y-4">
              {/* Surface Switcher */}
              <div className="flex flex-wrap gap-2 border-b border-[#DCE4EE] pb-3">
                {([
                  ['intake', `Intake Form & Photos (${draftFields.filter((f) => f.section === 'INTAKE').length})`],
                  ['diagnosis', `Diagnosis Form (${draftFields.filter((f) => f.section === 'DIAGNOSIS').length})`],
                  [
                    'task',
                    `Task Forms & Checklists (${
                      draftFields.filter((f) => f.section === 'TASK').length +
                      draftChecklist.filter((c) => c.section === 'TASK').length
                    })`,
                  ],
                  [
                    'checklist',
                    `Intake Checklist (${
                      draftChecklist.filter((c) => (c.section ?? 'INTAKE') !== 'TASK').length
                    })`,
                  ],
                  ['presets', `Estimate Presets (${draftPresets.length})`],
                  [
                    'packages',
                    `Packages & Evidence Policies (${
                      draftPackages.length + draftAdditionalRules.length
                    })`,
                  ],
                ] as Array<[EditorTab, string]>).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setEditorTab(id);
                      if (id === 'intake' || id === 'diagnosis' || id === 'task') {
                        const targetSec =
                          id === 'intake' ? 'INTAKE' : id === 'diagnosis' ? 'DIAGNOSIS' : 'TASK';
                        const first = draftFields
                          .filter((f) => f.section === targetSec)
                          .sort((a, b) => a.order - b.order)[0];
                        setSelectedFieldId(first?.id ?? null);
                      }
                    }}
                    className={`px-3 min-h-[34px] text-[12px] font-semibold rounded-lg ${
                      editorTab === id
                        ? 'bg-[#0B1930] text-white'
                        : 'bg-slate-100 text-[#334155] hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {(editorTab === 'intake' || editorTab === 'diagnosis' || editorTab === 'task') && (
                <div className="space-y-3">
                  {draftValidationErrors.length > 0 && (
                    <div
                      role="alert"
                      className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-[12px] text-red-900 space-y-1"
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        Unsaved draft rule/dependency issue(s) — fix before saving or publishing:
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {draftValidationErrors.map((err, i) => (
                          <li key={i}>{err.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 3-Pane Editor Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                    {/* LEFT PANE: FIELD PALETTE */}
                    <div className="lg:col-span-3 border border-[#DCE4EE] rounded-xl p-3.5 bg-[#F8FAFC] space-y-3">
                      <div>
                        <div className="text-[12px] font-semibold text-[#0F172A]">Field Palette</div>
                        <div className="text-[11px] text-[#475569]">
                          Click to add a{' '}
                          {activeSection === 'INTAKE'
                            ? 'intake'
                            : activeSection === 'TASK'
                              ? 'per-task'
                              : 'diagnosis'}{' '}
                          field.
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        {(Object.keys(FIELD_TYPE_LABELS) as WorkshopCustomFieldType[])
                          .filter((t) => t !== 'PHOTO_ATTACHMENT' || activeSection === 'INTAKE')
                          .map((t) => (
                            <button
                              key={t}
                              type="button"
                              data-testid={`palette-add-${t}`}
                              onClick={() => addCustomFieldWithType(activeSection, t)}
                              className="w-full text-left flex items-center justify-between gap-2 px-2.5 min-h-[34px] text-[12px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] hover:border-[#155EEF] hover:text-[#155EEF] transition-colors"
                            >
                              <span className="truncate">{FIELD_TYPE_LABELS[t]}</span>
                              <Plus className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          ))}
                      </div>

                      <div className="pt-2 border-t border-[#DCE4EE]">
                        <button
                          type="button"
                          onClick={() => setShowLockedCoreFields((v) => !v)}
                          className="w-full flex items-center justify-between text-[11px] font-semibold text-[#334155]"
                        >
                          <span className="inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" />
                            Built-in Locked Fields
                          </span>
                          {showLockedCoreFields ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {showLockedCoreFields && (
                          <div className="mt-2 space-y-1">
                            {data.canonicalFields
                              .filter((c) =>
                                activeSection === 'INTAKE'
                                  ? c.section === 'VEHICLE' ||
                                    c.section === 'CUSTOMER' ||
                                    c.section === 'INTAKE' ||
                                    c.section === 'BOOKING'
                                  : c.section === 'DIAGNOSIS',
                              )
                              .map((c) => (
                                <div
                                  key={c.id}
                                  title={c.lockReason}
                                  className="px-2 py-1 text-[11px] bg-white border border-[#DCE4EE] rounded text-[#475569] flex items-center gap-1"
                                >
                                  <Lock className="w-2.5 h-2.5 shrink-0 text-slate-400" />
                                  <span className="truncate">{c.label}</span>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* CENTER PANE: FORM CANVAS */}
                    <div className="lg:col-span-5 border border-[#DCE4EE] rounded-xl p-3.5 bg-white space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[12px] font-semibold text-[#0F172A]">
                            {activeSection === 'INTAKE'
                              ? 'Intake Form Canvas'
                              : activeSection === 'TASK'
                                ? 'Per-Task Form Canvas'
                                : 'Diagnosis Form Canvas'}
                          </div>
                          <div className="text-[11px] text-[#475569]">
                            Drag cards or use arrows to reorder. Click a field to inspect or add conditions.
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-[#64748B]">
                          {sectionFields.length} field(s)
                        </span>
                      </div>

                      {sectionFields.length === 0 ? (
                        <div className="border border-dashed border-[#CBD5E1] rounded-xl p-6 text-center text-[12px] text-[#64748B]">
                          No custom {activeSection.toLowerCase()} fields yet. Pick a field type from
                          the left palette to begin.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {sectionFields.map((field, idx, arr) => {
                            const isSelected = selectedField?.id === field.id;
                            const isRequired =
                              field.section === 'INTAKE'
                                ? field.requiredAtIntake
                                : Boolean(field.required);
                            const hasVisRule = Boolean(field.visibilityRule?.clauses.length);
                            const hasReqRule = Boolean(field.requiredRule?.clauses.length);
                            return (
                              <div
                                key={field.id}
                                draggable
                                onDragStart={() => setDraggedFieldId(field.id)}
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={() => {
                                  if (draggedFieldId) {
                                    reorderFieldByDrop(activeSection, draggedFieldId, field.id);
                                  }
                                  setDraggedFieldId(null);
                                }}
                                onClick={() => setSelectedFieldId(field.id)}
                                className={`border rounded-xl p-3 cursor-pointer transition-colors space-y-1.5 ${
                                  isSelected
                                    ? 'border-[#155EEF] bg-[#EAF1FF]/40 ring-1 ring-[#155EEF]/30'
                                    : 'border-[#DCE4EE] bg-[#FCFDFE] hover:border-slate-300'
                                } ${!field.active ? 'opacity-60' : ''}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <GripVertical
                                      className="w-4 h-4 text-slate-400 shrink-0 mt-0.5"
                                      aria-hidden="true"
                                    />
                                    <div className="min-w-0">
                                      <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                                        {field.label}
                                        {field.unit ? ` (${field.unit})` : ''}
                                      </div>
                                      <div className="text-[11px] font-mono text-[#64748B] truncate">
                                        {FIELD_TYPE_LABELS[field.type]} · {field.machineKey ?? field.id}
                                      </div>
                                    </div>
                                  </div>

                                  <div
                                    className="flex items-center gap-1 shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Move ${field.label} up`}
                                      disabled={idx === 0}
                                      onClick={() => moveField(field.section, field.id, -1)}
                                      className="p-1 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Move ${field.label} down`}
                                      disabled={idx === arr.length - 1}
                                      onClick={() => moveField(field.section, field.id, 1)}
                                      className="p-1 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Remove ${field.label}`}
                                      onClick={() => removeField(field.id)}
                                      className="p-1 border border-red-200 rounded bg-white text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-1.5 pl-6">
                                  {isRequired && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                      {field.section === 'DIAGNOSIS' && field.validationCheckpoint === 'BEFORE_ESTIMATE'
                                        ? 'Required before estimate'
                                        : 'Required'}
                                    </span>
                                  )}
                                  {hasVisRule && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                      {field.visibilityRule?.behavior === 'HIDE_WHEN'
                                        ? 'Hide rule'
                                        : 'Show rule'}
                                    </span>
                                  )}
                                  {hasReqRule && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      Conditional required
                                    </span>
                                  )}
                                  {field.customerDisplayAllowed && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                      Customer Print Opt-In
                                    </span>
                                  )}
                                  {!field.active && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                      Inactive
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* RIGHT PANE: FIELD INSPECTOR & CONDITIONAL RULE BUILDER */}
                    <div className="lg:col-span-4 border border-[#DCE4EE] rounded-xl p-3.5 bg-white space-y-3">
                      {!selectedField ? (
                        <div className="py-10 text-center text-[12px] text-[#64748B]">
                          Select a field card in the Form Canvas to configure its properties and
                          conditional rules.
                        </div>
                      ) : (
                        (() => {
                          const isPublishedField = Boolean(
                            getActiveVersion(activeSeries)?.fields.some(
                              (pf) =>
                                pf.id === selectedField.id ||
                                (pf.fieldId && pf.fieldId === selectedField.fieldId),
                            ),
                          );
                          return (
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                                <div className="min-w-0">
                                  <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                                    Field Inspector
                                  </div>
                                  <div className="text-[11px] font-mono text-[#64748B] truncate">
                                    Key: {selectedField.machineKey ?? selectedField.id}
                                  </div>
                                </div>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-[#475569]">
                                  {selectedField.section}
                                </span>
                              </div>

                              <div>
                                <label className="text-[11px] font-semibold text-[#475569]">
                                  Display Label
                                </label>
                                <input
                                  type="text"
                                  value={selectedField.label}
                                  onChange={(e) =>
                                    updateField(selectedField.id, { label: e.target.value })
                                  }
                                  className="w-full mt-0.5 px-3 min-h-[34px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                                />
                                {selectedField.historicalLabels &&
                                  selectedField.historicalLabels.length > 0 && (
                                    <div className="text-[10px] text-[#64748B] mt-0.5">
                                      Prior label(s): {selectedField.historicalLabels.join(', ')}
                                    </div>
                                  )}
                              </div>

                              <div>
                                <label className="text-[11px] font-semibold text-[#475569]">
                                  Tamil Label (optional)
                                </label>
                                <input
                                  type="text"
                                  placeholder="e.g. குளிர்சாதன சோதனை"
                                  value={selectedField.tamilLabel ?? ''}
                                  onChange={(e) =>
                                    updateField(selectedField.id, {
                                      tamilLabel: e.target.value || undefined,
                                    })
                                  }
                                  className="w-full mt-0.5 px-3 min-h-[32px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg"
                                />
                              </div>

                              <div>
                                <label className="text-[11px] font-semibold text-[#475569]">
                                  Field Type
                                </label>
                                <select
                                  disabled={isPublishedField}
                                  value={selectedField.type}
                                  onChange={(e) =>
                                    updateField(selectedField.id, {
                                      type: e.target.value as WorkshopCustomFieldType,
                                    })
                                  }
                                  className="w-full mt-0.5 px-2.5 min-h-[34px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100 disabled:text-[#64748B]"
                                >
                                  {(Object.keys(FIELD_TYPE_LABELS) as WorkshopCustomFieldType[])
                                    .filter(
                                      (t) =>
                                        t !== 'PHOTO_ATTACHMENT' ||
                                        selectedField.section === 'INTAKE',
                                    )
                                    .map((t) => (
                                      <option key={t} value={t}>
                                        {FIELD_TYPE_LABELS[t]}
                                      </option>
                                    ))}
                                </select>
                                {isPublishedField && (
                                  <div className="text-[10px] text-[#64748B] mt-0.5">
                                    Data type is locked after publishing to protect historical records.
                                  </div>
                                )}
                              </div>

                              <div>
                                <label className="text-[11px] font-semibold text-[#475569]">
                                  Helper Text (optional)
                                </label>
                                <input
                                  type="text"
                                  value={selectedField.helperText ?? ''}
                                  onChange={(e) =>
                                    updateField(selectedField.id, { helperText: e.target.value })
                                  }
                                  className="w-full mt-0.5 px-3 min-h-[32px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg"
                                />
                              </div>

                              {selectedField.type === 'NUMBER' && (
                                <div className="grid grid-cols-3 gap-2">
                                  <div>
                                    <label className="text-[11px] font-semibold text-[#475569]">
                                      Unit
                                    </label>
                                    <input
                                      type="text"
                                      value={selectedField.unit ?? ''}
                                      placeholder="°C, psi"
                                      onChange={(e) =>
                                        updateField(selectedField.id, { unit: e.target.value })
                                      }
                                      className="w-full mt-0.5 px-2 min-h-[32px] text-[12px] border border-[#DCE4EE] rounded-lg"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[11px] font-semibold text-[#475569]">
                                      Min
                                    </label>
                                    <input
                                      type="number"
                                      value={selectedField.min ?? ''}
                                      onChange={(e) =>
                                        updateField(selectedField.id, {
                                          min:
                                            e.target.value === ''
                                              ? undefined
                                              : Number(e.target.value),
                                        })
                                      }
                                      className="w-full mt-0.5 px-2 min-h-[32px] text-[12px] border border-[#DCE4EE] rounded-lg"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[11px] font-semibold text-[#475569]">
                                      Max
                                    </label>
                                    <input
                                      type="number"
                                      value={selectedField.max ?? ''}
                                      onChange={(e) =>
                                        updateField(selectedField.id, {
                                          max:
                                            e.target.value === ''
                                              ? undefined
                                              : Number(e.target.value),
                                        })
                                      }
                                      className="w-full mt-0.5 px-2 min-h-[32px] text-[12px] border border-[#DCE4EE] rounded-lg"
                                    />
                                  </div>
                                </div>
                              )}

                              {selectedField.type === 'SINGLE_CHOICE' &&
                                (() => {
                                  const choiceSource: WorkshopChoiceSourceType =
                                    selectedField.choiceSource ?? 'STATIC';
                                  const eligibleMasters = visibleMasterSeries.filter(
                                    (m) =>
                                      m.status === 'ACTIVE' &&
                                      (m.scopeType === 'TENANT' ||
                                        (draftScopeType === 'BRANCH' && m.branchId === draftBranchId)),
                                  );
                                  const parentCandidates = sectionFields.filter(
                                    (f) =>
                                      f.active &&
                                      f.type === 'SINGLE_CHOICE' &&
                                      f.id !== selectedField.id,
                                  );
                                  const selectedParentField = selectedField.parentFieldId
                                    ? parentCandidates.find((f) => f.id === selectedField.parentFieldId)
                                    : undefined;
                                  const parentOptions = selectedParentField
                                    ? resolvedChoicesByFieldId[selectedParentField.id] ??
                                      selectedParentField.options ??
                                      []
                                    : [];
                                  const selectedMaster = selectedField.masterId
                                    ? visibleMasterSeries.find((m) => m.id === selectedField.masterId)
                                    : undefined;
                                  const selectedMasterPublishedVer = selectedMaster?.activePublishedVersionId
                                    ? visibleMasterVersions.find(
                                        (v) => v.id === selectedMaster.activePublishedVersionId,
                                      )
                                    : undefined;

                                  const dependentMode = selectedField.backendEntitySource
                                    ? 'BACKEND_ENTITY'
                                    : selectedField.masterId
                                      ? 'MASTER_DATA'
                                      : 'INLINE';

                                  return (
                                    <div className="space-y-2.5 border border-[#DCE4EE] rounded-lg p-2.5 bg-[#F8FAFC]">
                                      <div>
                                        <label className="text-[11px] font-semibold text-[#475569]">
                                          Choice Source
                                        </label>
                                        <select
                                          aria-label="Single choice source"
                                          value={choiceSource}
                                          onChange={(e) => {
                                            const nextSrc = e.target.value as WorkshopChoiceSourceType;
                                            if (nextSrc === 'STATIC') {
                                              updateField(selectedField.id, {
                                                choiceSource: 'STATIC',
                                                masterId: null,
                                                masterVersionId: null,
                                                masterVersionNumber: null,
                                                parentFieldId: null,
                                                backendEntitySource: null,
                                                options:
                                                  selectedField.options && selectedField.options.length > 0
                                                    ? selectedField.options
                                                    : [
                                                        { id: 'option_1', label: 'Option 1', active: true, sortOrder: 0 },
                                                        { id: 'option_2', label: 'Option 2', active: true, sortOrder: 1 },
                                                      ],
                                              });
                                            } else if (nextSrc === 'MASTER_DATA') {
                                              const firstMaster =
                                                eligibleMasters.find((m) => m.activePublishedVersionId) ??
                                                eligibleMasters[0] ??
                                                null;
                                              updateField(selectedField.id, {
                                                choiceSource: 'MASTER_DATA',
                                                masterId: firstMaster?.id ?? null,
                                                masterVersionId: firstMaster?.activePublishedVersionId ?? null,
                                                parentFieldId: null,
                                                backendEntitySource: null,
                                              });
                                            } else if (nextSrc === 'DEPENDENT') {
                                              updateField(selectedField.id, {
                                                choiceSource: 'DEPENDENT',
                                                parentFieldId:
                                                  selectedField.parentFieldId ??
                                                  parentCandidates[0]?.id ??
                                                  null,
                                              });
                                            } else {
                                              updateField(selectedField.id, {
                                                choiceSource: 'BACKEND_ENTITY',
                                                backendEntitySource:
                                                  selectedField.backendEntitySource ?? 'BRANCH_TECHNICIANS',
                                                masterId: null,
                                                masterVersionId: null,
                                                masterVersionNumber: null,
                                                parentFieldId: null,
                                              });
                                            }
                                          }}
                                          className="w-full mt-0.5 px-2 min-h-[32px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                        >
                                          <option value="STATIC">Inline Static Options</option>
                                          <option value="MASTER_DATA">Reusable Dropdown Master List</option>
                                          <option value="DEPENDENT">Dependent Cascading Dropdown</option>
                                          <option value="BACKEND_ENTITY">Live Z Auto Entity</option>
                                        </select>
                                      </div>

                                      {choiceSource === 'DEPENDENT' && (
                                        <div className="space-y-2">
                                          <div>
                                            <label className="text-[11px] font-semibold text-[#475569]">
                                              Parent Dropdown Field
                                            </label>
                                            <select
                                              aria-label="Dependent parent field"
                                              value={selectedField.parentFieldId ?? ''}
                                              onChange={(e) =>
                                                updateField(selectedField.id, {
                                                  parentFieldId: e.target.value || null,
                                                })
                                              }
                                              className="w-full mt-0.5 px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                            >
                                              <option value="">Select parent field...</option>
                                              {parentCandidates.map((pf) => (
                                                <option key={pf.id} value={pf.id}>
                                                  {pf.label}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <label className="text-[11px] font-semibold text-[#475569]">
                                              Child Choices Source
                                            </label>
                                            <select
                                              aria-label="Dependent backing source"
                                              value={dependentMode}
                                              onChange={(e) => {
                                                const m = e.target.value;
                                                if (m === 'INLINE') {
                                                  updateField(selectedField.id, {
                                                    masterId: null,
                                                    masterVersionId: null,
                                                    backendEntitySource: null,
                                                    options:
                                                      selectedField.options && selectedField.options.length > 0
                                                        ? selectedField.options
                                                        : [
                                                            { id: 'child_1', label: 'Child Option 1', active: true, sortOrder: 0 },
                                                          ],
                                                  });
                                                } else if (m === 'MASTER_DATA') {
                                                  const firstMaster =
                                                    eligibleMasters.find((em) => em.activePublishedVersionId) ??
                                                    eligibleMasters[0] ??
                                                    null;
                                                  updateField(selectedField.id, {
                                                    masterId: firstMaster?.id ?? null,
                                                    masterVersionId: firstMaster?.activePublishedVersionId ?? null,
                                                    backendEntitySource: null,
                                                  });
                                                } else {
                                                  updateField(selectedField.id, {
                                                    backendEntitySource: 'BRANCH_INVENTORY_SKUS',
                                                    masterId: null,
                                                    masterVersionId: null,
                                                  });
                                                }
                                              }}
                                              className="w-full mt-0.5 px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                            >
                                              <option value="INLINE">Inline Parent-Mapped Options</option>
                                              <option value="MASTER_DATA">Child Dropdown Master List</option>
                                              <option value="BACKEND_ENTITY">Parent-Filtered Z Auto Entity</option>
                                            </select>
                                          </div>
                                        </div>
                                      )}

                                      {(choiceSource === 'MASTER_DATA' ||
                                        (choiceSource === 'DEPENDENT' && dependentMode === 'MASTER_DATA')) && (
                                        <div className="space-y-1.5">
                                          <div className="flex items-center justify-between gap-2">
                                            <label className="text-[11px] font-semibold text-[#475569]">
                                              Dropdown Master List
                                            </label>
                                            <button
                                              type="button"
                                              onClick={() => requestLeaveEditor(() => setViewMode('masters'))}
                                              className="text-[11px] font-medium text-[#155EEF] hover:underline"
                                            >
                                              Open Master Data
                                            </button>
                                          </div>
                                          <select
                                            aria-label="Selected dropdown master list"
                                            value={selectedField.masterId ?? ''}
                                            onChange={(e) => {
                                              const nextId = e.target.value || null;
                                              const m = nextId
                                                ? eligibleMasters.find((x) => x.id === nextId)
                                                : undefined;
                                              updateField(selectedField.id, {
                                                masterId: nextId,
                                                masterVersionId: m?.activePublishedVersionId ?? null,
                                              });
                                            }}
                                            className="w-full px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                          >
                                            <option value="">Choose a master list...</option>
                                            {eligibleMasters.map((m) => {
                                              const ver = getMasterActiveVersion(m);
                                              return (
                                                <option key={m.id} value={m.id}>
                                                  {m.name} ({m.scopeType === 'TENANT' ? 'Tenant' : m.branchId}){' '}
                                                  {ver ? `· v${ver.versionNumber}` : '· Draft only'}
                                                </option>
                                              );
                                            })}
                                          </select>
                                          {selectedMaster && (
                                            <div className="text-[11px]">
                                              {selectedMasterPublishedVer ? (
                                                <span className="text-emerald-800">
                                                  Published v{selectedMasterPublishedVer.versionNumber} (
                                                  {selectedMasterPublishedVer.items.filter((i) => i.active).length} active) —
                                                  pinned per booking at runtime.
                                                </span>
                                              ) : (
                                                <span className="text-amber-800">
                                                  Unpublished draft — publish this master list before publishing setup.
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      )}

                                      {(choiceSource === 'BACKEND_ENTITY' ||
                                        (choiceSource === 'DEPENDENT' && dependentMode === 'BACKEND_ENTITY')) && (
                                        <div className="space-y-1.5">
                                          <label className="text-[11px] font-semibold text-[#475569]">
                                            Z Auto Entity Source
                                          </label>
                                          <select
                                            aria-label="Backend entity choice source"
                                            value={selectedField.backendEntitySource ?? 'BRANCH_TECHNICIANS'}
                                            onChange={(e) =>
                                              updateField(selectedField.id, {
                                                backendEntitySource: e.target.value as WorkshopBackendChoiceEntity,
                                              })
                                            }
                                            className="w-full px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                          >
                                            {(Object.keys(BACKEND_ENTITY_LABELS) as WorkshopBackendChoiceEntity[]).map(
                                              (entityKey) => (
                                                <option key={entityKey} value={entityKey}>
                                                  {BACKEND_ENTITY_LABELS[entityKey]}
                                                </option>
                                              ),
                                            )}
                                          </select>
                                          <div className="text-[11px] text-[#475569]">
                                            Resolves live authorized canonical records per branch at runtime — never duplicated.
                                          </div>
                                        </div>
                                      )}

                                      {(choiceSource === 'STATIC' ||
                                        (choiceSource === 'DEPENDENT' && dependentMode === 'INLINE')) && (
                                        <div className="space-y-1.5">
                                          <label className="text-[11px] font-semibold text-[#475569]">
                                            Choice Options
                                          </label>
                                          {(selectedField.options ?? []).map((opt, optIdx) => (
                                            <div
                                              key={opt.id}
                                              className="bg-white border border-[#DCE4EE] rounded-md p-2 space-y-1.5"
                                            >
                                              <div className="flex items-center gap-1.5">
                                                <input
                                                  type="text"
                                                  value={opt.label}
                                                  placeholder="Option label"
                                                  onChange={(e) => {
                                                    const nextOpts = [...(selectedField.options ?? [])];
                                                    nextOpts[optIdx] = { ...opt, label: e.target.value };
                                                    updateField(selectedField.id, { options: nextOpts });
                                                  }}
                                                  className="flex-1 px-2 min-h-[28px] text-[12px] border border-[#DCE4EE] rounded"
                                                />
                                                <input
                                                  type="text"
                                                  value={opt.tamilLabel ?? ''}
                                                  placeholder="Tamil (opt)"
                                                  onChange={(e) => {
                                                    const nextOpts = [...(selectedField.options ?? [])];
                                                    nextOpts[optIdx] = {
                                                      ...opt,
                                                      tamilLabel: e.target.value || undefined,
                                                    };
                                                    updateField(selectedField.id, { options: nextOpts });
                                                  }}
                                                  className="w-24 px-2 min-h-[28px] text-[11px] border border-[#DCE4EE] rounded"
                                                />
                                                <label className="inline-flex items-center gap-1 text-[10px] text-[#475569] shrink-0">
                                                  <input
                                                    type="checkbox"
                                                    checked={opt.active !== false}
                                                    onChange={(e) => {
                                                      const nextOpts = [...(selectedField.options ?? [])];
                                                      nextOpts[optIdx] = { ...opt, active: e.target.checked };
                                                      updateField(selectedField.id, { options: nextOpts });
                                                    }}
                                                    className="rounded"
                                                  />
                                                  <span>On</span>
                                                </label>
                                                <button
                                                  type="button"
                                                  disabled={(selectedField.options?.length ?? 0) <= 1}
                                                  onClick={() => {
                                                    const nextOpts = (selectedField.options ?? []).filter(
                                                      (_, i) => i !== optIdx,
                                                    );
                                                    updateField(selectedField.id, { options: nextOpts });
                                                  }}
                                                  className="p-1 text-red-700 border border-red-200 rounded disabled:opacity-30"
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>
                                              </div>
                                              {selectedParentField && parentOptions.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#475569] pt-0.5">
                                                  <span className="font-medium">Show under parent:</span>
                                                  {parentOptions.map((po) => {
                                                    const checked = (opt.parentOptionIds ?? []).includes(po.id);
                                                    return (
                                                      <label
                                                        key={po.id}
                                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 cursor-pointer"
                                                      >
                                                        <input
                                                          type="checkbox"
                                                          checked={checked}
                                                          onChange={(e) => {
                                                            const curr = opt.parentOptionIds ?? [];
                                                            const nextPids = e.target.checked
                                                              ? Array.from(new Set([...curr, po.id]))
                                                              : curr.filter((id) => id !== po.id);
                                                            const nextOpts = [...(selectedField.options ?? [])];
                                                            nextOpts[optIdx] = {
                                                              ...opt,
                                                              parentOptionIds: nextPids,
                                                            };
                                                            updateField(selectedField.id, { options: nextOpts });
                                                          }}
                                                          className="rounded"
                                                        />
                                                        <span>{po.label}</span>
                                                      </label>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </div>
                                          ))}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const existing = new Set(
                                                (selectedField.options ?? []).map((o) => o.id),
                                              );
                                              const oid = uniqueId('option', existing);
                                              updateField(selectedField.id, {
                                                options: [
                                                  ...(selectedField.options ?? []),
                                                  {
                                                    id: oid,
                                                    label: 'New option',
                                                    active: true,
                                                    sortOrder: selectedField.options?.length ?? 0,
                                                  },
                                                ],
                                              });
                                            }}
                                            className="inline-flex items-center gap-1 px-2 min-h-[28px] text-[11px] font-medium text-[#155EEF] bg-blue-50 rounded"
                                          >
                                            <Plus className="w-3 h-3" />
                                            Add choice
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                              {selectedField.type === 'PHOTO_ATTACHMENT' && (
                                <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-[#1E3A8A]">
                                  Stored privately with SHA-256 verification on the booking intake record.
                                  PNG/JPEG up to 5 MiB. Never counts as verified repair proof.
                                </div>
                              )}

                              {/* Validation & Visibility Switches */}
                              <div className="space-y-2 pt-2 border-t border-[#E2E8F0] text-[12px] text-[#334155]">
                                {selectedField.section === 'INTAKE' ? (
                                  <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={selectedField.requiredAtIntake}
                                      onChange={(e) =>
                                        updateField(selectedField.id, {
                                          requiredAtIntake: e.target.checked,
                                        })
                                      }
                                      className="rounded"
                                    />
                                    <span>Required during intake inspection</span>
                                  </label>
                                ) : selectedField.section === 'DIAGNOSIS' ? (
                                  <div className="space-y-1.5">
                                    <label className="text-[11px] font-semibold text-[#475569] block">
                                      Diagnosis Validation Checkpoint
                                    </label>
                                    <select
                                      aria-label="Diagnosis validation checkpoint"
                                      value={
                                        selectedField.required
                                          ? selectedField.validationCheckpoint === 'BEFORE_ESTIMATE'
                                            ? 'BEFORE_ESTIMATE'
                                            : 'PATCH_JOB_DIAGNOSIS'
                                          : 'NONE'
                                      }
                                      onChange={(e) => {
                                        const val = e.target.value as WorkshopValidationCheckpoint;
                                        if (val === 'NONE') {
                                          updateField(selectedField.id, {
                                            required: false,
                                            validationCheckpoint: 'NONE',
                                          });
                                        } else {
                                          updateField(selectedField.id, {
                                            required: true,
                                            validationCheckpoint: val,
                                          });
                                        }
                                      }}
                                      className="w-full px-2.5 min-h-[32px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                    >
                                      <option value="NONE">Optional (no checkpoint block)</option>
                                      <option value="PATCH_JOB_DIAGNOSIS">
                                        Required when saving Diagnosis
                                      </option>
                                      <option value="BEFORE_ESTIMATE">
                                        Required before submitting Estimate
                                      </option>
                                    </select>
                                    <div className="text-[10px] text-[#64748B]">
                                      Diagnosis fields never block booking intake inspection.
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-2">
                                    <div>
                                      <label className="text-[11px] font-semibold text-[#475569] block">
                                        Task Validation Checkpoint
                                      </label>
                                      <select
                                        aria-label="Task validation checkpoint"
                                        value={
                                          selectedField.required
                                            ? selectedField.validationCheckpoint ===
                                              'PRE_QC_SUBMIT_AND_RELEASE_GATE'
                                              ? 'PRE_QC_SUBMIT_AND_RELEASE_GATE'
                                              : 'BEFORE_TASK_COMPLETE'
                                            : 'NONE'
                                        }
                                        onChange={(e) => {
                                          const val = e.target.value as WorkshopValidationCheckpoint;
                                          if (val === 'NONE') {
                                            updateField(selectedField.id, {
                                              required: false,
                                              validationCheckpoint: 'NONE',
                                            });
                                          } else {
                                            updateField(selectedField.id, {
                                              required: true,
                                              validationCheckpoint: val,
                                            });
                                          }
                                        }}
                                        className="w-full px-2.5 min-h-[32px] text-[12px] bg-white border border-[#DCE4EE] rounded-md"
                                      >
                                        <option value="NONE">Optional (no checkpoint block)</option>
                                        <option value="BEFORE_TASK_COMPLETE">
                                          Required before marking task complete
                                        </option>
                                        <option value="PRE_QC_SUBMIT_AND_RELEASE_GATE">
                                          Required before QC submit &amp; vehicle release
                                        </option>
                                      </select>
                                    </div>
                                    <div>
                                      <label className="text-[11px] font-semibold text-[#475569] block mb-1">
                                        Limit to Repair Types (leave empty for all)
                                      </label>
                                      <div className="flex flex-wrap gap-1.5">
                                        {data.repairTemplates.map((tpl) => {
                                          const checked = (
                                            selectedField.applicableRepairTypes ?? []
                                          ).includes(tpl.repairType);
                                          return (
                                            <label
                                              key={tpl.repairType}
                                              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-[#DCE4EE] bg-[#F8FAFC] cursor-pointer"
                                            >
                                              <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={(e) => {
                                                  const curr =
                                                    selectedField.applicableRepairTypes ?? [];
                                                  const next = e.target.checked
                                                    ? Array.from(
                                                        new Set([...curr, tpl.repairType]),
                                                      )
                                                    : curr.filter((r) => r !== tpl.repairType);
                                                  updateField(selectedField.id, {
                                                    applicableRepairTypes:
                                                      next.length > 0 ? next : undefined,
                                                  });
                                                }}
                                                className="rounded"
                                              />
                                              <span>{tpl.repairType}</span>
                                            </label>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={selectedField.allowNotApplicable}
                                    onChange={(e) =>
                                      updateField(selectedField.id, {
                                        allowNotApplicable: e.target.checked,
                                      })
                                    }
                                    className="rounded"
                                  />
                                  <span>Allow Not applicable (N/A) reason</span>
                                </label>

                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    disabled={Boolean(selectedField.lockedPrivacy)}
                                    checked={selectedField.customerDisplayAllowed}
                                    onChange={(e) =>
                                      updateField(selectedField.id, {
                                        customerDisplayAllowed: e.target.checked,
                                      })
                                    }
                                    className="rounded"
                                  />
                                  <span>
                                    {selectedField.type === 'PHOTO_ATTACHMENT'
                                      ? 'Allow in customer Repair Passport (OFF by default)'
                                      : 'Eligible for customer print (OFF by default)'}
                                  </span>
                                </label>

                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={selectedField.active}
                                    onChange={(e) =>
                                      updateField(selectedField.id, { active: e.target.checked })
                                    }
                                    className="rounded"
                                  />
                                  <span>Active on form</span>
                                </label>
                              </div>

                              {/* Conditional Rule Builders */}
                              <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
                                {renderRuleGroupEditor(
                                  selectedField,
                                  'visibility',
                                  selectedField.visibilityRule,
                                )}
                                {renderRuleGroupEditor(
                                  selectedField,
                                  'required',
                                  selectedField.requiredRule,
                                )}
                              </div>
                            </div>
                          );
                        })()
                      )}
                    </div>
                  </div>

                  {editorTab === 'task' && (
                    <div className="border border-[#DCE4EE] rounded-xl p-4 bg-[#F8FAFC] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-[#0F172A]">
                            Task Completion Checklist (`task.repair_checklist`)
                          </div>
                          <div className="text-[11px] text-[#475569]">
                            Pinned onto matching approved repair tasks. Isolated from booking intake checklists.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => addChecklistItem('TASK')}
                          className="inline-flex items-center gap-1 px-3 min-h-[34px] text-[12px] font-medium bg-white border border-[#155EEF]/40 text-[#155EEF] rounded-lg hover:bg-blue-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Task Checklist Item
                        </button>
                      </div>
                      {draftChecklist.filter((c) => c.section === 'TASK').length === 0 ? (
                        <div className="text-[12px] text-[#64748B] bg-white border border-dashed border-[#DCE4EE] rounded-lg p-4 text-center">
                          No per-task checklist items yet.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {draftChecklist
                            .filter((c) => c.section === 'TASK')
                            .slice()
                            .sort((a, b) => a.order - b.order)
                            .map((item) => (
                              <div
                                key={item.id}
                                className="bg-white border border-[#DCE4EE] rounded-lg p-3 space-y-2"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={item.label}
                                    onChange={(e) => {
                                      setDraftChecklist((prev) =>
                                        prev.map((c) =>
                                          c.id === item.id ? { ...c, label: e.target.value } : c,
                                        ),
                                      );
                                      markDirty();
                                    }}
                                    className="flex-1 px-2.5 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-md"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDraftChecklist((prev) =>
                                        prev.filter((c) => c.id !== item.id),
                                      );
                                      markDirty();
                                    }}
                                    className="p-1.5 border border-red-200 rounded bg-white text-red-700"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[#334155]">
                                  <label className="inline-flex items-center gap-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={item.requiredAtIntake}
                                      onChange={(e) => {
                                        setDraftChecklist((prev) =>
                                          prev.map((c) =>
                                            c.id === item.id
                                              ? { ...c, requiredAtIntake: e.target.checked }
                                              : c,
                                          ),
                                        );
                                        markDirty();
                                      }}
                                      className="rounded"
                                    />
                                    <span>Required before task complete</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={item.allowNotApplicable}
                                      onChange={(e) => {
                                        setDraftChecklist((prev) =>
                                          prev.map((c) =>
                                            c.id === item.id
                                              ? { ...c, allowNotApplicable: e.target.checked }
                                              : c,
                                          ),
                                        );
                                        markDirty();
                                      }}
                                      className="rounded"
                                    />
                                    <span>Allow N/A</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={item.customerDisplayAllowed}
                                      onChange={(e) => {
                                        setDraftChecklist((prev) =>
                                          prev.map((c) =>
                                            c.id === item.id
                                              ? { ...c, customerDisplayAllowed: e.target.checked }
                                              : c,
                                          ),
                                        );
                                        markDirty();
                                      }}
                                      className="rounded"
                                    />
                                    <span>Customer print opt-in</span>
                                  </label>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {editorTab === 'checklist' && (
                <div className="space-y-3">
                  <p className="text-[12px] text-[#475569]">
                    Supplementary intake checks default to &ldquo;Not checked&rdquo;. They never
                    replace mandatory photo/barcode/OCR repair proof or independent QC.
                  </p>
                  {draftChecklist
                    .filter((c) => (c.section ?? 'INTAKE') !== 'TASK')
                    .slice()
                    .sort((a, b) => a.order - b.order)
                    .map((item, idx, arr) => (
                      <div
                        key={item.id}
                        className="border border-[#DCE4EE] rounded-xl p-3.5 space-y-2.5 bg-[#FCFDFE]"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <input
                            type="text"
                            value={item.label}
                            onChange={(e) => {
                              setDraftChecklist((prev) =>
                                prev.map((c) =>
                                  c.id === item.id ? { ...c, label: e.target.value } : c,
                                ),
                              );
                              markDirty();
                            }}
                            className="flex-1 px-3 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveChecklist(item.id, -1)}
                              className="p-1.5 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={() => moveChecklist(item.id, 1)}
                              className="p-1.5 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDraftChecklist((prev) => prev.filter((c) => c.id !== item.id));
                                markDirty();
                              }}
                              className="p-1.5 border border-red-200 rounded bg-white text-red-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-x-5 gap-y-2 text-[12px] text-[#334155]">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.requiredAtIntake}
                              onChange={(e) => {
                                setDraftChecklist((prev) =>
                                  prev.map((c) =>
                                    c.id === item.id
                                      ? { ...c, requiredAtIntake: e.target.checked }
                                      : c,
                                  ),
                                );
                                markDirty();
                              }}
                              className="rounded"
                            />
                            <span>Required at intake</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.allowNotApplicable}
                              onChange={(e) => {
                                setDraftChecklist((prev) =>
                                  prev.map((c) =>
                                    c.id === item.id
                                      ? { ...c, allowNotApplicable: e.target.checked }
                                      : c,
                                  ),
                                );
                                markDirty();
                              }}
                              className="rounded"
                            />
                            <span>Allow N/A</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.customerDisplayAllowed}
                              onChange={(e) => {
                                setDraftChecklist((prev) =>
                                  prev.map((c) =>
                                    c.id === item.id
                                      ? { ...c, customerDisplayAllowed: e.target.checked }
                                      : c,
                                  ),
                                );
                                markDirty();
                              }}
                              className="rounded"
                            />
                            <span>Eligible for customer print</span>
                          </label>
                        </div>
                      </div>
                    ))}
                  <button
                    type="button"
                    onClick={() => addChecklistItem('INTAKE')}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium bg-white border border-[#155EEF]/40 text-[#155EEF] rounded-lg hover:bg-blue-50"
                  >
                    <Plus className="w-4 h-4" />
                    Add Checklist Item
                  </button>
                </div>
              )}

              {editorTab === 'presets' && (
                <div className="space-y-3">
                  <p className="text-[12px] text-[#475569]">
                    Service presets fill editable estimate draft rows using supported Z Auto repair
                    templates. Advisors must still review prices, parts, and customer approval.
                  </p>
                  {draftPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="border border-[#DCE4EE] rounded-xl p-4 space-y-3 bg-[#FCFDFE]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          value={preset.name}
                          onChange={(e) => {
                            setDraftPresets((prev) =>
                              prev.map((p) =>
                                p.id === preset.id ? { ...p, name: e.target.value } : p,
                              ),
                            );
                            markDirty();
                          }}
                          className="flex-1 min-w-[200px] px-3 min-h-[36px] text-[13px] font-semibold bg-white border border-[#DCE4EE] rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setDraftPresets((prev) => prev.filter((p) => p.id !== preset.id));
                            markDirty();
                          }}
                          className="p-1.5 border border-red-200 rounded bg-white text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="space-y-2">
                        {preset.items.map((item, idx) => (
                          <div
                            key={idx}
                            className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-white border border-[#DCE4EE] rounded-lg p-2.5 items-center"
                          >
                            <select
                              value={item.repairType}
                              onChange={(e) => {
                                const rt = e.target.value;
                                setDraftPresets((prev) =>
                                  prev.map((p) =>
                                    p.id === preset.id
                                      ? {
                                          ...p,
                                          items: p.items.map((it, i) =>
                                            i === idx ? { ...it, repairType: rt } : it,
                                          ),
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              className="sm:col-span-4 px-2 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-md bg-white"
                            >
                              {data.repairTemplates.map((tpl) => (
                                <option key={tpl.repairType} value={tpl.repairType}>
                                  {tpl.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={item.description}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftPresets((prev) =>
                                  prev.map((p) =>
                                    p.id === preset.id
                                      ? {
                                          ...p,
                                          items: p.items.map((it, i) =>
                                            i === idx ? { ...it, description: val } : it,
                                          ),
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Suggested description"
                              className="sm:col-span-4 px-2.5 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-md"
                            />
                            <input
                              type="number"
                              min={0}
                              step="1"
                              value={
                                item.defaultLabourPaise !== null &&
                                item.defaultLabourPaise !== undefined
                                  ? String(Math.round(item.defaultLabourPaise / 100))
                                  : ''
                              }
                              onChange={(e) => {
                                const v = e.target.value;
                                const paise =
                                  v === '' ? null : Math.max(0, Math.round(Number(v) * 100));
                                setDraftPresets((prev) =>
                                  prev.map((p) =>
                                    p.id === preset.id
                                      ? {
                                          ...p,
                                          items: p.items.map((it, i) =>
                                            i === idx ? { ...it, defaultLabourPaise: paise } : it,
                                          ),
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Labour ₹ (optional)"
                              className="sm:col-span-3 px-2.5 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-md"
                            />
                            <button
                              type="button"
                              disabled={preset.items.length <= 1}
                              onClick={() => {
                                setDraftPresets((prev) =>
                                  prev.map((p) =>
                                    p.id === preset.id
                                      ? { ...p, items: p.items.filter((_, i) => i !== idx) }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              className="sm:col-span-1 p-1.5 text-red-700 border border-red-200 rounded bg-white disabled:opacity-30 justify-self-end"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            const fallbackTpl = data.repairTemplates[0];
                            setDraftPresets((prev) =>
                              prev.map((p) =>
                                p.id === preset.id
                                  ? {
                                      ...p,
                                      items: [
                                        ...p.items,
                                        {
                                          repairType: fallbackTpl?.repairType ?? 'GENERAL_INSPECTION',
                                          description: fallbackTpl?.name ?? 'Inspection',
                                          defaultLabourPaise: null,
                                          estimatedDurationMinutes: 30,
                                          noPartsRequired: false,
                                        },
                                      ],
                                    }
                                  : p,
                              ),
                            );
                            markDirty();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-[11px] font-medium text-[#155EEF] bg-blue-50 rounded-md"
                        >
                          <Plus className="w-3 h-3" />
                          Add preset line
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addServicePreset}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium bg-white border border-[#155EEF]/40 text-[#155EEF] rounded-lg hover:bg-blue-50"
                  >
                    <Plus className="w-4 h-4" />
                    Add Service Preset
                  </button>
                </div>
              )}

              {editorTab === 'packages' && (
                <div className="space-y-5">
                  {/* Part A: Vehicle-Filtered Service Packages */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-[#0F172A]">
                          Vehicle-Filtered Service Packages ({draftPackages.length})
                        </div>
                        <p className="text-[12px] text-[#475569]">
                          Bundle repair templates, estimate defaults, task checklists/fields, and additive evidence policies for matching vehicles.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={addServicePackage}
                        className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] text-[12px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700"
                      >
                        <Plus className="w-4 h-4" />
                        Add Service Package
                      </button>
                    </div>

                    {draftPackages.map((pkg) => {
                      const availableBranchSkus =
                        draftScopeType === 'TENANT'
                          ? []
                          : inventoryItems.filter((inv) => inv.branchId === draftBranchId);
                      return (
                        <div
                          key={pkg.id}
                          className="border border-[#DCE4EE] rounded-xl p-4 bg-[#FCFDFE] space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <input
                              type="text"
                              value={pkg.name}
                              onChange={(e) => {
                                setDraftPackages((prev) =>
                                  prev.map((p) =>
                                    p.id === pkg.id ? { ...p, name: e.target.value } : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Package name"
                              className="flex-1 min-w-[200px] px-3 min-h-[36px] text-[13px] font-semibold bg-white border border-[#DCE4EE] rounded-lg"
                            />
                            <select
                              value={pkg.serviceType}
                              onChange={(e) => {
                                setDraftPackages((prev) =>
                                  prev.map((p) =>
                                    p.id === pkg.id ? { ...p, serviceType: e.target.value } : p,
                                  ),
                                );
                                markDirty();
                              }}
                              className="px-2.5 min-h-[36px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg"
                            >
                              {data.serviceTypes.map((st) => (
                                <option key={st.value} value={st.value}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                setDraftPackages((prev) => prev.filter((p) => p.id !== pkg.id));
                                markDirty();
                              }}
                              className="p-1.5 border border-red-200 rounded bg-white text-red-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[12px]">
                            <input
                              type="text"
                              value={(pkg.vehicleFilter?.makes ?? []).join(', ')}
                              onChange={(e) => {
                                const makes = e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                setDraftPackages((prev) =>
                                  prev.map((p) =>
                                    p.id === pkg.id
                                      ? {
                                          ...p,
                                          vehicleFilter: { ...(p.vehicleFilter ?? {}), makes },
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Makes (e.g. Hyundai, Tata)"
                              className="px-2.5 min-h-[34px] bg-white border border-[#DCE4EE] rounded-md"
                            />
                            <input
                              type="text"
                              value={(pkg.vehicleFilter?.models ?? []).join(', ')}
                              onChange={(e) => {
                                const models = e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                setDraftPackages((prev) =>
                                  prev.map((p) =>
                                    p.id === pkg.id
                                      ? {
                                          ...p,
                                          vehicleFilter: { ...(p.vehicleFilter ?? {}), models },
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Models (e.g. Creta, Nexon)"
                              className="px-2.5 min-h-[34px] bg-white border border-[#DCE4EE] rounded-md"
                            />
                            <input
                              type="text"
                              value={(pkg.vehicleFilter?.fuelTypes ?? []).join(', ')}
                              onChange={(e) => {
                                const fuelTypes = e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                setDraftPackages((prev) =>
                                  prev.map((p) =>
                                    p.id === pkg.id
                                      ? {
                                          ...p,
                                          vehicleFilter: {
                                            ...(p.vehicleFilter ?? {}),
                                            fuelTypes,
                                          },
                                        }
                                      : p,
                                  ),
                                );
                                markDirty();
                              }}
                              placeholder="Fuel types (Petrol, Diesel, EV)"
                              className="px-2.5 min-h-[34px] bg-white border border-[#DCE4EE] rounded-md"
                            />
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                value={pkg.vehicleFilter?.yearFrom ?? ''}
                                onChange={(e) => {
                                  const yearFrom =
                                    e.target.value === '' ? null : Number(e.target.value);
                                  setDraftPackages((prev) =>
                                    prev.map((p) =>
                                      p.id === pkg.id
                                        ? {
                                            ...p,
                                            vehicleFilter: {
                                              ...(p.vehicleFilter ?? {}),
                                              yearFrom,
                                            },
                                          }
                                        : p,
                                    ),
                                  );
                                  markDirty();
                                }}
                                placeholder="Yr from"
                                className="w-1/2 px-2 min-h-[34px] bg-white border border-[#DCE4EE] rounded-md"
                              />
                              <input
                                type="number"
                                value={pkg.vehicleFilter?.yearTo ?? ''}
                                onChange={(e) => {
                                  const yearTo =
                                    e.target.value === '' ? null : Number(e.target.value);
                                  setDraftPackages((prev) =>
                                    prev.map((p) =>
                                      p.id === pkg.id
                                        ? {
                                            ...p,
                                            vehicleFilter: { ...(p.vehicleFilter ?? {}), yearTo },
                                          }
                                        : p,
                                    ),
                                  );
                                  markDirty();
                                }}
                                placeholder="Yr to"
                                className="w-1/2 px-2 min-h-[34px] bg-white border border-[#DCE4EE] rounded-md"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-[#475569]">
                              Included Repair Types
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {data.repairTemplates.map((tpl) => {
                                const selected = pkg.repairTypes.includes(tpl.repairType);
                                return (
                                  <label
                                    key={tpl.repairType}
                                    className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-[#DCE4EE] bg-white cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      onChange={(e) => {
                                        const nextRt = e.target.checked
                                          ? Array.from(new Set([...pkg.repairTypes, tpl.repairType]))
                                          : pkg.repairTypes.filter((r) => r !== tpl.repairType);
                                        setDraftPackages((prev) =>
                                          prev.map((p) =>
                                            p.id === pkg.id ? { ...p, repairTypes: nextRt } : p,
                                          ),
                                        );
                                        markDirty();
                                      }}
                                      className="rounded"
                                    />
                                    <span>{tpl.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          {pkg.estimatePresetItems.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[11px] font-semibold text-[#475569]">
                                Package Estimate Lines &amp; Default Parts
                              </div>
                              {pkg.estimatePresetItems.map((line, lIdx) => (
                                <div
                                  key={lIdx}
                                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-[#DCE4EE] rounded-lg p-2 text-[12px]"
                                >
                                  <select
                                    value={line.repairType}
                                    onChange={(e) => {
                                      const rt = e.target.value;
                                      setDraftPackages((prev) =>
                                        prev.map((p) =>
                                          p.id === pkg.id
                                            ? {
                                                ...p,
                                                estimatePresetItems: p.estimatePresetItems.map(
                                                  (it, i) =>
                                                    i === lIdx ? { ...it, repairType: rt } : it,
                                                ),
                                              }
                                            : p,
                                        ),
                                      );
                                      markDirty();
                                    }}
                                    className="sm:col-span-3 px-2 min-h-[32px] border border-[#DCE4EE] rounded bg-white"
                                  >
                                    {data.repairTemplates.map((tpl) => (
                                      <option key={tpl.repairType} value={tpl.repairType}>
                                        {tpl.name}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    value={line.description}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraftPackages((prev) =>
                                        prev.map((p) =>
                                          p.id === pkg.id
                                            ? {
                                                ...p,
                                                estimatePresetItems: p.estimatePresetItems.map(
                                                  (it, i) =>
                                                    i === lIdx ? { ...it, description: val } : it,
                                                ),
                                              }
                                            : p,
                                        ),
                                      );
                                      markDirty();
                                    }}
                                    className="sm:col-span-4 px-2 min-h-[32px] border border-[#DCE4EE] rounded"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={
                                      line.defaultLabourPaise != null
                                        ? String(Math.round(line.defaultLabourPaise / 100))
                                        : ''
                                    }
                                    onChange={(e) => {
                                      const paise =
                                        e.target.value === ''
                                          ? null
                                          : Math.max(0, Math.round(Number(e.target.value) * 100));
                                      setDraftPackages((prev) =>
                                        prev.map((p) =>
                                          p.id === pkg.id
                                            ? {
                                                ...p,
                                                estimatePresetItems: p.estimatePresetItems.map(
                                                  (it, i) =>
                                                    i === lIdx
                                                      ? { ...it, defaultLabourPaise: paise }
                                                      : it,
                                                ),
                                              }
                                            : p,
                                        ),
                                      );
                                      markDirty();
                                    }}
                                    placeholder="Labour ₹"
                                    className="sm:col-span-2 px-2 min-h-[32px] border border-[#DCE4EE] rounded"
                                  />
                                  {draftScopeType === 'BRANCH' ? (
                                    <select
                                      value={line.defaultParts?.[0]?.sku ?? ''}
                                      onChange={(e) => {
                                        const sku = e.target.value;
                                        setDraftPackages((prev) =>
                                          prev.map((p) =>
                                            p.id === pkg.id
                                              ? {
                                                  ...p,
                                                  estimatePresetItems: p.estimatePresetItems.map(
                                                    (it, i) =>
                                                      i === lIdx
                                                        ? {
                                                            ...it,
                                                            noPartsRequired: !sku,
                                                            defaultParts: sku
                                                              ? [{ sku, qty: 1 }]
                                                              : [],
                                                          }
                                                        : it,
                                                  ),
                                                }
                                              : p,
                                          ),
                                        );
                                        markDirty();
                                      }}
                                      className="sm:col-span-3 px-2 min-h-[32px] border border-[#DCE4EE] rounded bg-white font-mono text-[11px]"
                                    >
                                      <option value="">No default SKU</option>
                                      {availableBranchSkus.map((inv) => (
                                        <option key={inv.sku} value={inv.sku}>
                                          {inv.sku}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="sm:col-span-3 text-[11px] text-[#64748B]">
                                      Tenant scope (SKUs branch-bound)
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="flex flex-wrap gap-4 text-[12px] text-[#334155]">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(pkg.customerReportEligible)}
                                onChange={(e) => {
                                  setDraftPackages((prev) =>
                                    prev.map((p) =>
                                      p.id === pkg.id
                                        ? { ...p, customerReportEligible: e.target.checked }
                                        : p,
                                    ),
                                  );
                                  markDirty();
                                }}
                                className="rounded"
                              />
                              <span>Eligible for customer Repair Passport (OFF by default)</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={pkg.active}
                                onChange={(e) => {
                                  setDraftPackages((prev) =>
                                    prev.map((p) =>
                                      p.id === pkg.id ? { ...p, active: e.target.checked } : p,
                                    ),
                                  );
                                  markDirty();
                                }}
                                className="rounded"
                              />
                              <span>Package Active</span>
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Part B: Setup-Level Additional Evidence Policies */}
                  <div className="pt-4 border-t border-[#DCE4EE] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-[#0F172A]">
                          Additional Task Evidence Policies ({draftAdditionalRules.length})
                        </div>
                        <p className="text-[12px] text-[#475569]">
                          Strictly additive proof rules pinned onto matching tasks. Protected keys (MATERIAL_ISSUE, PART_CODE, QC_SUPERVISOR) and consumable rules remain locked.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={addAdditionalEvidenceRule}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium bg-white border border-[#155EEF]/40 text-[#155EEF] rounded-lg hover:bg-blue-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Evidence Policy
                      </button>
                    </div>

                    {draftAdditionalRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="border border-[#DCE4EE] rounded-xl p-3 bg-[#FCFDFE] space-y-2 text-[12px]"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <select
                            value={rule.repairType}
                            onChange={(e) => {
                              setDraftAdditionalRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, repairType: e.target.value } : r,
                                ),
                              );
                              markDirty();
                            }}
                            className="sm:col-span-3 px-2 min-h-[34px] border border-[#DCE4EE] rounded-md bg-white"
                          >
                            {data.repairTemplates.map((tpl) => (
                              <option key={tpl.repairType} value={tpl.repairType}>
                                {tpl.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={rule.type}
                            onChange={(e) => {
                              setDraftAdditionalRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id
                                    ? {
                                        ...r,
                                        type: e.target.value as WorkshopAdditionalEvidenceType,
                                      }
                                    : r,
                                ),
                              );
                              markDirty();
                            }}
                            className="sm:col-span-3 px-2 min-h-[34px] border border-[#DCE4EE] rounded-md bg-white"
                          >
                            <option value="IMAGE_QUALITY">Photo Quality Check (Jimp)</option>
                            <option value="REPORT_OCR">Diagnostic Report OCR (Tesseract)</option>
                            <option value="TECHNICIAN_CONFIRMATION">
                              Technician Confirmation
                            </option>
                          </select>
                          <input
                            type="text"
                            value={rule.label}
                            onChange={(e) => {
                              setDraftAdditionalRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, label: e.target.value } : r,
                                ),
                              );
                              markDirty();
                            }}
                            placeholder="Policy label"
                            className="sm:col-span-3 px-2.5 min-h-[34px] border border-[#DCE4EE] rounded-md bg-white"
                          />
                          <input
                            type="text"
                            value={rule.requirementKey}
                            onChange={(e) => {
                              setDraftAdditionalRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id
                                    ? {
                                        ...r,
                                        requirementKey: e.target.value
                                          .toUpperCase()
                                          .replace(/[^A-Z0-9_]/g, '_'),
                                      }
                                    : r,
                                ),
                              );
                              markDirty();
                            }}
                            placeholder="KEY"
                            className="sm:col-span-2 px-2.5 min-h-[34px] font-mono border border-[#DCE4EE] rounded-md bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setDraftAdditionalRules((prev) =>
                                prev.filter((r) => r.id !== rule.id),
                              );
                              markDirty();
                            }}
                            className="sm:col-span-1 p-1.5 border border-red-200 rounded bg-white text-red-700 justify-self-end"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-4 text-[11px] text-[#334155]">
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={rule.required}
                              onChange={(e) => {
                                setDraftAdditionalRules((prev) =>
                                  prev.map((r) =>
                                    r.id === rule.id ? { ...r, required: e.target.checked } : r,
                                  ),
                                );
                                markDirty();
                              }}
                              className="rounded"
                            />
                            <span>Mandatory for QC &amp; release gate</span>
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(rule.customerDisplayAllowed)}
                              onChange={(e) => {
                                setDraftAdditionalRules((prev) =>
                                  prev.map((r) =>
                                    r.id === rule.id
                                      ? { ...r, customerDisplayAllowed: e.target.checked }
                                      : r,
                                  ),
                                );
                                markDirty();
                              }}
                              className="rounded"
                            />
                            <span>Customer print opt-in</span>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: PREVIEW (USES SHARED WorkshopCustomFieldsForm WITH LIVE RULES) */}
          {wizardStep === 3 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewRole('ADVISOR')}
                    className={`px-3 min-h-[34px] text-[12px] font-semibold rounded-lg ${
                      previewRole === 'ADVISOR'
                        ? 'bg-[#0B1930] text-white'
                        : 'bg-slate-100 text-[#334155]'
                    }`}
                  >
                    Advisor (Intake) View
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewRole('DIAGNOSIS')}
                    className={`px-3 min-h-[34px] text-[12px] font-semibold rounded-lg ${
                      previewRole === 'DIAGNOSIS'
                        ? 'bg-[#0B1930] text-white'
                        : 'bg-slate-100 text-[#334155]'
                    }`}
                  >
                    Technician (Diagnosis) View
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewRole('TASK')}
                    className={`px-3 min-h-[34px] text-[12px] font-semibold rounded-lg ${
                      previewRole === 'TASK'
                        ? 'bg-[#0B1930] text-white'
                        : 'bg-slate-100 text-[#334155]'
                    }`}
                  >
                    Technician (Task) View
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMobile(false)}
                    className={`inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] rounded-md border ${
                      !previewMobile
                        ? 'border-[#155EEF] bg-blue-50 text-[#155EEF]'
                        : 'border-[#DCE4EE] text-[#475569]'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    Desktop
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMobile(true)}
                    className={`inline-flex items-center gap-1 px-2.5 min-h-[32px] text-[12px] rounded-md border ${
                      previewMobile
                        ? 'border-[#155EEF] bg-blue-50 text-[#155EEF]'
                        : 'border-[#DCE4EE] text-[#475569]'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mobile (390px)
                  </button>
                </div>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2.5 text-[12px] text-blue-900">
                <strong>Isolated interactive preview:</strong> Test conditional visibility and
                requirement rules live below. Sample entries are never saved to any live booking or
                job. Scope:{' '}
                <strong>
                  {draftScopeType === 'TENANT'
                    ? 'Tenant-wide'
                    : formatBranchName(draftBranchId ?? '')}
                </strong>{' '}
                · <strong>{serviceTypeLabel(draftServiceType)}</strong>.
              </div>

              <div
                className={
                  previewMobile
                    ? 'max-w-[390px] mx-auto border-2 border-slate-300 rounded-2xl p-3 bg-white shadow-sm'
                    : 'border border-[#DCE4EE] rounded-xl p-4 bg-white'
                }
              >
                {(() => {
                  const previewSection: WorkshopSetupSection =
                    previewRole === 'ADVISOR'
                      ? 'INTAKE'
                      : previewRole === 'DIAGNOSIS'
                        ? 'DIAGNOSIS'
                        : 'TASK';
                  const hasSectionFields = draftFields.some(
                    (f) => f.active && f.section === previewSection,
                  );
                  const hasSectionChecklist =
                    previewSection === 'INTAKE'
                      ? draftChecklist.some((c) => c.active && (c.section ?? 'INTAKE') !== 'TASK')
                      : previewSection === 'TASK'
                        ? draftChecklist.some((c) => c.active && c.section === 'TASK')
                        : false;
                  return (
                    <>
                      <WorkshopCustomFieldsForm
                        section={previewSection}
                        fields={draftFields}
                        values={previewFieldValues}
                        onChangeValue={(id, next) =>
                          setPreviewFieldValues((prev) => ({ ...prev, [id]: next }))
                        }
                        checklistItems={draftChecklist}
                        checklistValues={previewChecklistValues}
                        onChangeChecklist={(id, next) =>
                          setPreviewChecklistValues((prev) => ({ ...prev, [id]: next }))
                        }
                        setupLabel={draftName}
                        branchId={
                          draftBranchId ??
                          user.allowedBranchIds[0] ??
                          branches[0]?.id ??
                          'chennai'
                        }
                        serviceType={draftServiceType}
                        previewDraftFields={draftFields}
                        compact={previewMobile}
                        previewMode
                      />
                      {!hasSectionFields && !hasSectionChecklist && (
                        <div className="text-[13px] text-[#475569] py-4 text-center">
                          No custom {previewSection.toLowerCase()} fields added yet. Standard Z Auto
                          fields remain active.
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {draftPresets.length > 0 && (
                <div className="border border-[#DCE4EE] rounded-xl p-4 bg-[#F8FAFC] space-y-2">
                  <div className="text-[13px] font-semibold text-[#0F172A]">
                    Estimate Presets Included ({draftPresets.length})
                  </div>
                  {draftPresets.map((p) => (
                    <div key={p.id} className="text-[12px] text-[#334155]">
                      <strong>{p.name}:</strong>{' '}
                      {p.items
                        .map(
                          (it) =>
                            `${it.description}${
                              it.defaultLabourPaise !== null && it.defaultLabourPaise !== undefined
                                ? ` (${formatPaise(it.defaultLabourPaise)})`
                                : ''
                            }`,
                        )
                        .join(' · ')}
                    </div>
                  ))}
                </div>
              )}

              {(draftPackages.length > 0 || draftAdditionalRules.length > 0) && (
                <div className="border border-[#DCE4EE] rounded-xl p-4 bg-[#F8FAFC] space-y-2">
                  <div className="text-[13px] font-semibold text-[#0F172A]">
                    Service Packages &amp; Evidence Policies (
                    {draftPackages.length + draftAdditionalRules.length})
                  </div>
                  {draftPackages.map((pkg) => (
                    <div key={pkg.id} className="text-[12px] text-[#334155]">
                      <strong>{pkg.name}</strong> ({serviceTypeLabel(pkg.serviceType)}) ·{' '}
                      {pkg.repairTypes.length} repair type(s) ·{' '}
                      {pkg.estimatePresetItems.length} estimate line(s)
                    </div>
                  ))}
                  {draftAdditionalRules.map((rule) => (
                    <div key={rule.id} className="text-[12px] text-[#334155]">
                      Policy <strong>{rule.label}</strong> ({rule.repairType} · {rule.type})
                    </div>
                  ))}
                </div>
              )}

              <div className="border border-[#DCE4EE] rounded-xl p-4 bg-[#FCFDFE] space-y-1.5">
                <div className="text-[12px] font-semibold text-[#334155]">
                  Change Summary vs Current Published Version
                </div>
                {diffPreview.length === 0 ? (
                  <div className="text-[12px] text-[#64748B]">No structural changes detected yet.</div>
                ) : (
                  <ul className="list-disc pl-5 text-[12px] text-[#334155] space-y-0.5">
                    {diffPreview.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: PUBLISH */}
          {wizardStep === 4 && (
            <div className="space-y-4 max-w-2xl">
              {publishedResult ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-900 font-semibold text-[16px]">
                    <CheckCircle2 className="w-5 h-5" />
                    Published &ldquo;{publishedResult.version.name}&rdquo; v
                    {publishedResult.version.versionNumber}
                  </div>
                  <p className="text-[13px] text-emerald-800">
                    New bookings matching this scope and service will automatically receive v
                    {publishedResult.version.versionNumber}. Existing open jobs and delivered
                    records remain unchanged.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onOpenBookings}
                      className="px-4 min-h-[38px] text-[13px] font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                    >
                      Open Bookings &amp; Intake
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('library')}
                      className="px-4 min-h-[38px] text-[13px] font-medium bg-white border border-emerald-300 text-emerald-900 rounded-lg"
                    >
                      Back to Form Library
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-1.5 text-[13px] text-blue-900">
                    <div className="font-semibold">
                      Pre-Publish Impact Scope: Applies to future bookings only
                    </div>
                    <p className="text-[12px]">
                      Scope:{' '}
                      <strong>
                        {draftScopeType === 'TENANT'
                          ? 'Tenant-wide'
                          : formatBranchName(draftBranchId ?? '')}
                      </strong>{' '}
                      · Service: <strong>{serviceTypeLabel(draftServiceType)}</strong> · Merge mode:{' '}
                      <strong>{draftMergeMode}</strong>. Open bookings, active job cards, and
                      delivered Repair Passports retain their original immutable configuration manifest.
                    </p>
                    {effectiveTrace && (
                      <p className="text-[11px] font-mono text-blue-800">
                        Active layer stack:{' '}
                        {effectiveTrace.appliedLayers.map((l) => l.sourceLabel).join(' → ')} · Digest{' '}
                        {effectiveTrace.dependencyDigest.slice(0, 12)}
                      </p>
                    )}
                  </div>

                  {draftValidationErrors.length > 0 && (
                    <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-[12px] text-red-900">
                      Cannot publish while {draftValidationErrors.length} conditional rule or
                      dependent dropdown error(s) remain unsaved in Step 2.
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="ws-publish-note" className="text-[13px] font-semibold text-[#0F172A]">
                      Version Summary Note (optional)
                    </label>
                    <input
                      id="ws-publish-note"
                      type="text"
                      value={changeSummaryNote}
                      onChange={(e) => setChangeSummaryNote(e.target.value)}
                      placeholder="e.g. Added conditional vent temp check and diagnosis checkpoint"
                      className="w-full px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 text-[13px] text-[#0F172A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmFutureOnly}
                      onChange={(e) => setConfirmFutureOnly(e.target.checked)}
                      className="mt-1 rounded"
                    />
                    <span>
                      I confirm this publishes an immutable version that applies to{' '}
                      <strong>new bookings only</strong>. Existing jobs keep their original setup.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={!confirmFutureOnly || publishing || draftValidationErrors.length > 0}
                      onClick={() => void handlePublish()}
                      className="px-5 min-h-[42px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                    >
                      {publishing ? 'Publishing...' : 'Publish Setup'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDiscardDraft()}
                      className="px-4 min-h-[42px] text-[13px] font-medium bg-white border border-red-200 text-red-700 rounded-lg hover:bg-red-50"
                    >
                      Discard Draft
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {!publishedResult && (
            <div className="flex items-center justify-between gap-3 pt-4 border-t border-[#DCE4EE]">
              <button
                type="button"
                disabled={wizardStep === 1}
                onClick={() => setWizardStep((s) => (Math.max(1, s - 1) as WizardStep))}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium bg-white border border-[#DCE4EE] rounded-lg disabled:opacity-40"
              >
                <ArrowLeft className="w-4 h-4" />
                Previous
              </button>
              {wizardStep < 4 && (
                <button
                  type="button"
                  onClick={() => setWizardStep((s) => (Math.min(4, s + 1) as WizardStep))}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[38px] text-[13px] font-semibold bg-[#0B1930] text-white rounded-lg hover:bg-slate-800"
                >
                  Next
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* GUIDED NEW CUSTOM FORM MODAL */}
      {newFormModalOpen && data && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#DCE4EE] max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#0F172A] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#155EEF]" />
                  New Custom Form Configuration
                </h3>
                <p className="text-[12px] text-[#475569] mt-0.5">
                  Bound strictly to verified operational Z Auto extension points.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setNewFormModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[12px] font-semibold text-[#334155]">
                  Target Workflow Surface (Extension Point)
                </label>
                <select
                  aria-label="Target extension point"
                  value={newFormExtId}
                  onChange={(e) => setNewFormExtId(e.target.value as WorkshopExtensionPointId)}
                  className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                >
                  {data.extensionPoints
                    .filter((ep) => EDITABLE_EXTENSION_POINTS.includes(ep.extensionPointId))
                    .map((ep) => (
                      <option key={ep.extensionPointId} value={ep.extensionPointId}>
                        {ep.displayName} ({ep.extensionPointId})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="text-[12px] font-semibold text-[#334155]">Setup Name</label>
                <input
                  type="text"
                  value={newFormName}
                  onChange={(e) => setNewFormName(e.target.value)}
                  className="w-full mt-1 px-3 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[12px] font-semibold text-[#334155]">Scope</label>
                  <select
                    value={newFormScopeType}
                    onChange={(e) => setNewFormScopeType(e.target.value as WorkshopSetupScopeType)}
                    className="w-full mt-1 px-2.5 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                  >
                    <option value="BRANCH">Specific Branch</option>
                    {data.canManageTenant && <option value="TENANT">Tenant-wide</option>}
                  </select>
                </div>

                {newFormScopeType === 'BRANCH' && (
                  <div>
                    <label className="text-[12px] font-semibold text-[#334155]">Branch</label>
                    <select
                      value={newFormBranchId}
                      onChange={(e) => setNewFormBranchId(e.target.value)}
                      className="w-full mt-1 px-2.5 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                    >
                      {branches
                        .filter((b) => data.manageableBranchIds.includes(b.id))
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[12px] font-semibold text-[#334155]">Service Type</label>
                  <select
                    value={newFormServiceType}
                    onChange={(e) => setNewFormServiceType(e.target.value)}
                    className="w-full mt-1 px-2.5 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                  >
                    {data.serviceTypes.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[12px] font-semibold text-[#334155]">Merge Mode</label>
                  <select
                    value={newFormMergeMode}
                    onChange={(e) => setNewFormMergeMode(e.target.value as WorkshopSetupMergeMode)}
                    className="w-full mt-1 px-2.5 min-h-[38px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                  >
                    <option value="EXTEND">Extend parent layers</option>
                    <option value="REPLACE">Replace optional parent rules</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-[12px] text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newFormCloneEffective}
                  onChange={(e) => setNewFormCloneEffective(e.target.checked)}
                  className="rounded"
                />
                <span>Start from currently active setup for this scope</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewFormModalOpen(false)}
                className="px-3.5 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingNewForm}
                onClick={() => void handleCreateGuidedForm()}
                className="px-4 min-h-[36px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {creatingNewForm ? 'Creating Draft...' : 'Create & Open Visual Editor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RESTORE AS NEW VERSION CONFIRMATION MODAL */}
      {revertConfirmTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#DCE4EE] max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#0F172A]">
              Restore v{revertConfirmTarget.version.versionNumber} as a new version?
            </h3>
            <p className="text-[13px] text-[#475569]">
              This publishes a new immutable version copying the settings from v
              {revertConfirmTarget.version.versionNumber}. Existing jobs and Repair Passports keep
              their original pinned version.
            </p>
            <label className="flex items-start gap-2 text-[12px] text-[#1E293B] cursor-pointer">
              <input
                type="checkbox"
                checked={revertChecked}
                onChange={(e) => setRevertChecked(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <span>I confirm this restores the setup for future bookings only.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevertConfirmTarget(null)}
                className="px-3 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!revertChecked}
                onClick={() => void handleConfirmRevert()}
                className="px-3.5 min-h-[36px] text-[13px] font-medium bg-[#155EEF] text-white rounded-lg disabled:opacity-50"
              >
                Publish Restored Version
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MASTER DATA CREATE / EDIT MODAL */}
      {masterEditorOpen && data &&
        (() => {
          const parentMasterSeries = masterFormParentMasterId
            ? visibleMasterSeries.find((m) => m.id === masterFormParentMasterId) ?? null
            : null;
          const parentVer = parentMasterSeries ? getMasterActiveVersion(parentMasterSeries) : null;
          const parentMasterItems = parentVer?.items ?? parentMasterSeries?.draft?.items ?? [];

          return (
            <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl border border-[#DCE4EE] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-xl">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#0F172A]">
                      {editingMasterSeries ? `Edit Master List · ${editingMasterSeries.name}` : 'Create Dropdown Master List'}
                    </h3>
                    <p className="text-[12px] text-[#475569] mt-0.5">
                      Save as draft or publish an immutable SHA-256 versioned option list.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Close master editor"
                    onClick={() => setMasterEditorOpen(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {masterFormError && (
                  <div className="bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 text-[12px] text-red-800" role="alert">
                    {masterFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[12px] font-semibold text-[#334155]">List Name</label>
                    <input
                      type="text"
                      value={masterFormName}
                      onChange={(e) => setMasterFormName(e.target.value)}
                      placeholder="e.g. AC Refrigerant Grades"
                      className="w-full mt-1 px-3 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] font-semibold text-[#334155]">
                      Parent Master List (optional)
                    </label>
                    <select
                      value={masterFormParentMasterId}
                      onChange={(e) => setMasterFormParentMasterId(e.target.value)}
                      className="w-full mt-1 px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white"
                    >
                      <option value="">None (top-level list)</option>
                      {visibleMasterSeries
                        .filter(
                          (m) =>
                            m.status === 'ACTIVE' &&
                            m.id !== editingMasterSeries?.id &&
                            (masterFormScopeType === 'BRANCH' || m.scopeType === 'TENANT'),
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.scopeType === 'TENANT' ? 'Tenant' : m.branchId})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[12px] font-semibold text-[#334155]">Scope</label>
                    <select
                      disabled={Boolean(editingMasterSeries?.activePublishedVersionId)}
                      value={masterFormScopeType}
                      onChange={(e) => {
                        const next = e.target.value as WorkshopSetupScopeType;
                        setMasterFormScopeType(next);
                        if (next === 'BRANCH') {
                          setMasterFormBranchId(data.manageableBranchIds[0] ?? 'chennai');
                        }
                      }}
                      className="w-full mt-1 px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white disabled:bg-slate-100"
                    >
                      <option value="BRANCH">Specific Branch</option>
                      {data.canManageTenant && <option value="TENANT">Tenant-wide</option>}
                    </select>
                  </div>
                  {masterFormScopeType === 'BRANCH' && (
                    <div>
                      <label className="text-[12px] font-semibold text-[#334155]">Branch</label>
                      <select
                        disabled={Boolean(editingMasterSeries?.activePublishedVersionId)}
                        value={masterFormBranchId}
                        onChange={(e) => setMasterFormBranchId(e.target.value)}
                        className="w-full mt-1 px-2.5 min-h-[36px] text-[13px] border border-[#DCE4EE] rounded-lg bg-white disabled:bg-slate-100"
                      >
                        {branches
                          .filter((b) => data.manageableBranchIds.includes(b.id))
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-[12px] font-semibold text-[#334155]">Description (optional)</label>
                  <input
                    type="text"
                    value={masterFormDescription}
                    onChange={(e) => setMasterFormDescription(e.target.value)}
                    placeholder="Where this reusable dropdown list is used..."
                    className="w-full mt-1 px-3 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-lg"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#0F172A]">
                      Master Items ({masterFormItems.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const existing = new Set(masterFormItems.map((it) => it.id));
                        const nextId = uniqueId('item', existing);
                        setMasterFormItems((prev) => [
                          ...prev,
                          {
                            id: nextId,
                            label: 'New item',
                            active: true,
                            sortOrder: prev.length,
                          },
                        ]);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[28px] text-[11px] font-medium text-[#155EEF] bg-blue-50 rounded"
                    >
                      <Plus className="w-3 h-3" />
                      Add item
                    </button>
                  </div>

                  <div className="space-y-2">
                    {masterFormItems.map((item, idx, arr) => (
                      <div
                        key={idx}
                        className="border border-[#DCE4EE] rounded-lg p-2.5 bg-[#F8FAFC] space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            aria-label="Master item slug ID"
                            value={item.id}
                            placeholder="slug_id"
                            onChange={(e) =>
                              setMasterFormItems((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, id: e.target.value } : it)),
                              )
                            }
                            className="sm:col-span-3 px-2 min-h-[30px] text-[11px] font-mono bg-white border border-[#DCE4EE] rounded"
                          />
                          <input
                            type="text"
                            aria-label="Master item label"
                            value={item.label}
                            placeholder="Display label"
                            onChange={(e) =>
                              setMasterFormItems((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)),
                              )
                            }
                            className="sm:col-span-4 px-2 min-h-[30px] text-[12px] bg-white border border-[#DCE4EE] rounded"
                          />
                          <input
                            type="text"
                            aria-label="Master item Tamil label"
                            value={item.tamilLabel ?? ''}
                            placeholder="Tamil (optional)"
                            onChange={(e) =>
                              setMasterFormItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, tamilLabel: e.target.value || undefined } : it,
                                ),
                              )
                            }
                            className="sm:col-span-2 px-2 min-h-[30px] text-[11px] bg-white border border-[#DCE4EE] rounded"
                          />
                          <label className="sm:col-span-1 inline-flex items-center gap-1 text-[11px] text-[#334155]">
                            <input
                              type="checkbox"
                              checked={item.active}
                              onChange={(e) =>
                                setMasterFormItems((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, active: e.target.checked } : it)),
                                )
                              }
                              className="rounded"
                            />
                            <span>Active</span>
                          </label>
                          <div className="sm:col-span-2 flex items-center justify-end gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() =>
                                setMasterFormItems((prev) => {
                                  const next = [...prev];
                                  const [m] = next.splice(idx, 1);
                                  next.splice(idx - 1, 0, m);
                                  return next;
                                })
                              }
                              className="p-1 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={() =>
                                setMasterFormItems((prev) => {
                                  const next = [...prev];
                                  const [m] = next.splice(idx, 1);
                                  next.splice(idx + 1, 0, m);
                                  return next;
                                })
                              }
                              className="p-1 border border-[#DCE4EE] rounded bg-white disabled:opacity-40"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={arr.length <= 1}
                              onClick={() =>
                                setMasterFormItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 border border-red-200 rounded bg-white text-red-700 disabled:opacity-30"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {parentMasterSeries && parentMasterItems.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#475569]">
                            <span className="font-medium">Valid under {parentMasterSeries.name}:</span>
                            {parentMasterItems.map((po) => {
                              const checked = (item.parentOptionIds ?? []).includes(po.id);
                              return (
                                <label
                                  key={po.id}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) =>
                                      setMasterFormItems((prev) =>
                                        prev.map((it, i) => {
                                          if (i !== idx) return it;
                                          const curr = it.parentOptionIds ?? [];
                                          const nextPids = e.target.checked
                                            ? Array.from(new Set([...curr, po.id]))
                                            : curr.filter((pid) => pid !== po.id);
                                          return { ...it, parentOptionIds: nextPids };
                                        }),
                                      )
                                    }
                                    className="rounded"
                                  />
                                  <span>{po.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[12px] font-semibold text-[#334155]">
                    Version Summary Note (optional)
                  </label>
                  <input
                    type="text"
                    value={masterChangeSummary}
                    onChange={(e) => setMasterChangeSummary(e.target.value)}
                    placeholder="e.g. Added R1234yf EV/BS6 refrigerant option"
                    className="w-full mt-1 px-3 min-h-[34px] text-[12px] border border-[#DCE4EE] rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#DCE4EE]">
                  <button
                    type="button"
                    onClick={() => setMasterEditorOpen(false)}
                    className="px-3.5 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={masterFormBusy}
                    onClick={() => {
                      void saveMasterEditorAsDraft().then((saved) => {
                        if (saved) {
                          setMasterEditorOpen(false);
                          setBanner({
                            kind: 'info',
                            message: `Saved draft for "${saved.name}". Publish when ready to make options selectable.`,
                          });
                        }
                      });
                    }}
                    className="px-4 min-h-[36px] text-[13px] font-medium bg-white border border-[#155EEF] text-[#155EEF] rounded-lg hover:bg-blue-50 disabled:opacity-50"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={masterFormBusy}
                    onClick={() => void handlePublishMasterFromEditor()}
                    className="px-4 min-h-[36px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                  >
                    {masterFormBusy ? 'Publishing...' : 'Publish Master Version'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* RESTORE MASTER VERSION CONFIRMATION MODAL */}
      {masterRevertTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#DCE4EE] max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#0F172A]">
              Restore master v{masterRevertTarget.version.versionNumber} as a new version?
            </h3>
            <p className="text-[13px] text-[#475569]">
              Creates a new immutable published version of &ldquo;{masterRevertTarget.series.name}
              &rdquo; with items from v{masterRevertTarget.version.versionNumber}. Existing pinned
              bookings and jobs keep their original snapshots.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMasterRevertTarget(null)}
                className="px-3 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRevertMaster()}
                className="px-3.5 min-h-[36px] text-[13px] font-medium bg-[#155EEF] text-white rounded-lg"
              >
                Publish Restored Master Version
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP UNSAVED CHANGES GUARD MODAL */}
      {pendingLeaveAction && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#DCE4EE] max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#0F172A] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-600" />
              Unsaved Draft Changes
            </h3>
            <p className="text-[13px] text-[#475569]">
              You have unsaved changes in the Visual Editor. Save your draft before leaving or
              discard those edits?
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingLeaveAction(null)}
                className="px-3 min-h-[36px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              >
                Stay in Editor
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingLeaveAction;
                  dirtyRef.current = false;
                  setPendingLeaveAction(null);
                  act();
                }}
                className="px-3 min-h-[36px] text-[13px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
              >
                Discard Unsaved Edits
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingLeaveAction;
                  void persistDraftNow().then((saved) => {
                    if (saved) {
                      setPendingLeaveAction(null);
                      act();
                    }
                  });
                }}
                className="px-3.5 min-h-[36px] text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg"
              >
                Save &amp; Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
