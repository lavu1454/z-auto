import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import {
  CollectiveIntelligencePanel,
  type DraftDiagnosticTest,
} from './CollectiveIntelligencePanel';
import { ProtectedIntakeAttachment } from './BookingsView';
import {
  buildChecklistInputsFromDraft,
  buildFieldInputsFromDraft,
  draftsFromSavedChecklistValues,
  draftsFromSavedFieldValues,
  formatCustomFieldDisplayValue,
  WorkshopCustomFieldsForm,
  type CustomChecklistDraftState,
  type CustomFieldDraftState,
} from './WorkshopCustomFieldsForm';
import { VehicleServiceHistoryPanel } from './VehicleServiceHistoryPanel';
import { getRecommendedTabForAction } from '../demoRoleHelper';
import {
  EvidenceAndQcPanel,
  type JobUpdateCompletedAction,
  type JobUpdateMeta,
} from './EvidenceAndQcPanel';
import { BillingAndReleasePanel } from './BillingAndReleasePanel';
import { WorkflowGuidanceCard } from './WorkflowGuidanceCard';
import { api, ApiError, formatPaise } from '../api';
import {
  InlineAlert,
  SectionCard,
  StatusBadge,
  TechnicalDetails,
  WorkflowStepper,
} from '../ui/components';
import { AuthorizedLogoPreview } from '../ui/BrandingLogo';
import {
  formatBranchName,
  formatRoleLabel,
  formatServiceTypeLabel,
  formatStageLabel,
  getStageTone,
} from '../ui/labels';
import type {
  DemoAccountSummary,
  EvidenceTemplate,
  FollowUpBookingPrefill,
  InventoryItem,
  JobDetailResponse,
  JobTab,
  PartConsumedEntry,
  PublicUser,
  RepairCase,
  ResolvedReportBranding,
  SimilarCaseMatch,
  SimilarCasesSearchResponse,
  UserRole,
  WorkshopServicePackage,
  WorkshopServicePreset,
  WorkshopServicePresetItem,
} from '../../shared/types';

interface StepFeedbackState {
  title: string;
  subtitle: string;
  tone: 'success' | 'warning' | 'error';
  completedAction?: JobUpdateCompletedAction;
}

interface DraftEstimateItem {
  repairType: string;
  description: string;
  labourRupees: string;
  estimatedDurationMins: string;
  noPartsRequired: boolean;
  sku: string;
  qty: string;
  unitPriceRupees: string;
}

interface JobDetailViewProps {
  jobId: string;
  user: PublicUser;
  demoMode?: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  effectiveBranding?: ResolvedReportBranding | null;
  activeTab?: JobTab;
  onSelectTab?: (tab: JobTab) => void;
  templates: EvidenceTemplate[];
  inventory: InventoryItem[];
  onBack: () => void;
  onJobUpdated: () => void;
  onStartFollowUpBooking?: (prefill: FollowUpBookingPrefill) => void;
}

function tabDisplayLabel(tabKey: JobTab): string {
  switch (tabKey) {
    case 'overview':
      return 'Overview';
    case 'diagnosis':
      return 'Diagnosis & Intelligence';
    case 'estimate':
      return 'Estimate & Approval';
    case 'repairs':
      return 'Parts & Repairs';
    case 'evidence':
      return 'Verification & QC';
    case 'history':
      return 'Billing & Delivery';
  }
}

export function JobDetailView({
  jobId,
  user,
  demoMode = false,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  effectiveBranding = null,
  activeTab,
  onSelectTab,
  templates,
  inventory,
  onBack,
  onJobUpdated,
  onStartFollowUpBooking,
}: JobDetailViewProps) {
  const [detail, setDetail] = useState<JobDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepFeedback, setStepFeedback] = useState<StepFeedbackState | null>(null);
  const prevJobIdRef = useRef<string>(jobId);
  const [localTab, setLocalTab] = useState<JobTab>('overview');
  const tab = activeTab ?? localTab;
  const setTab = onSelectTab ?? setLocalTab;

  const defaultTemplate =
    templates.find((t) => t.repairType === 'AC_SYSTEM_REPAIR') ?? templates[0];

  // Diagnosis form
  const [diagnosisText, setDiagnosisText] = useState('');
  const [dtcText, setDtcText] = useState('');
  const [affectedSystem, setAffectedSystem] = useState('');
  const [structuredSymptomsText, setStructuredSymptomsText] = useState('');
  const [symptomConditions, setSymptomConditions] = useState('');
  const [diagnosticTests, setDiagnosticTests] = useState<DraftDiagnosticTest[]>([]);
  const [ruledOutCausesText, setRuledOutCausesText] = useState('');
  const [customDiagValues, setCustomDiagValues] = useState<Record<string, CustomFieldDraftState>>({});
  const [customDiagErrors, setCustomDiagErrors] = useState<Record<string, string>>({});
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [pendingPreset, setPendingPreset] = useState<WorkshopServicePreset | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [appliedPackageIds, setAppliedPackageIds] = useState<string[]>([]);

  // Estimate builder
  const [estNotes, setEstNotes] = useState('');
  const [estItems, setEstItems] = useState<DraftEstimateItem[]>([
    {
      repairType: defaultTemplate?.repairType ?? 'AC_SYSTEM_REPAIR',
      description: defaultTemplate?.name ?? 'AC System Repair',
      labourRupees: '1500',
      estimatedDurationMins: '60',
      noPartsRequired: !defaultTemplate?.defaultDemoSku,
      sku: defaultTemplate?.defaultDemoSku ?? '',
      qty: '1',
      unitPriceRupees: defaultTemplate?.defaultDemoSku ? '450' : '0',
    },
  ]);

  // Approval form
  const [approverName, setApproverName] = useState('');
  const [approvalNote, setApprovalNote] = useState('');

  // Assign form
  const [techId, setTechId] = useState('');
  const [bay, setBay] = useState('Bay-1');

  // Complete task & work log state
  const [taskWorkMap, setTaskWorkMap] = useState<Record<string, string>>({});
  const [taskCustomValuesMap, setTaskCustomValuesMap] = useState<
    Record<string, Record<string, CustomFieldDraftState>>
  >({});
  const [taskChecklistValuesMap, setTaskChecklistValuesMap] = useState<
    Record<string, Record<string, CustomChecklistDraftState>>
  >({});
  const [taskFieldErrorsMap, setTaskFieldErrorsMap] = useState<
    Record<string, Record<string, string>>
  >({});
  const [taskChecklistErrorsMap, setTaskChecklistErrorsMap] = useState<
    Record<string, Record<string, string>>
  >({});
  const [actualCause, setActualCause] = useState('');
  const [repairSummary, setRepairSummary] = useState('');
  const [workLogTaskId, setWorkLogTaskId] = useState<string>('');
  const [workLogAction, setWorkLogAction] = useState<
    | 'TASK_PROGRESS_LOG'
    | 'INSPECTION_FINDING'
    | 'PARTS_CONSUMPTION_LOG'
    | 'REWORK_ACTION'
    | 'GENERAL_WORK_NOTE'
  >('TASK_PROGRESS_LOG');
  const [workLogNote, setWorkLogNote] = useState('');
  const [workLogPartsText, setWorkLogPartsText] = useState('');

  // Cancel job
  const [cancelReason, setCancelReason] = useState('');

  // Phase 3: Collective Repair Intelligence state
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<SimilarCasesSearchResponse | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [selectedCaseDetail, setSelectedCaseDetail] = useState<RepairCase | null>(null);
  const [detailFetchLoading, setDetailFetchLoading] = useState(false);

  const hydrateFromDetail = useCallback((data: JobDetailResponse) => {
    setDiagnosisText(data.job.diagnosis);
    setDtcText(data.job.dtc.join(', '));
    setAffectedSystem(data.job.affectedSystem ?? '');
    setStructuredSymptomsText((data.job.structuredSymptoms ?? []).join(', '));
    setSymptomConditions(data.job.symptomConditions ?? '');
    setDiagnosticTests(
      (data.job.diagnosticTests ?? []).map((dt) => ({
        id: dt.id,
        testName: dt.testName,
        observedResult: dt.observedResult,
        measuredValue: dt.measuredValue ?? '',
        unit: dt.unit ?? '',
        notes: dt.notes ?? '',
      })),
    );
    setRuledOutCausesText((data.job.ruledOutCauses ?? []).join(', '));
    setCustomDiagValues(draftsFromSavedFieldValues(data.job.customDiagnosticValues));
    setCustomDiagErrors({});
    setAppliedPackageIds(
      data.job.estimate?.appliedPackageIds ?? data.job.appliedPackageIds ?? [],
    );
    const nextTaskFields: Record<string, Record<string, CustomFieldDraftState>> = {};
    const nextTaskChecklists: Record<string, Record<string, CustomChecklistDraftState>> = {};
    for (const t of data.tasks) {
      nextTaskFields[t.id] = draftsFromSavedFieldValues(t.customTaskValues);
      nextTaskChecklists[t.id] = draftsFromSavedChecklistValues(t.taskChecklistValues);
    }
    setTaskCustomValuesMap(nextTaskFields);
    setTaskChecklistValuesMap(nextTaskChecklists);
    setTaskFieldErrorsMap({});
    setTaskChecklistErrorsMap({});
    setApproverName(data.customer.name);
    setActualCause(data.job.actualCause);
    setRepairSummary(data.job.repairSummary);
    if (data.branchTechnicians.length > 0) {
      setTechId(data.job.assignedTechnicianId ?? data.branchTechnicians[0].id);
    }
    if (data.job.bay) setBay(data.job.bay);
  }, []);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getJobDetail(jobId);
      setDetail(data);
      hydrateFromDetail(data);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load job card');
    } finally {
      setLoading(false);
    }
  }, [jobId, hydrateFromDetail]);

  useEffect(() => {
    if (prevJobIdRef.current !== jobId) {
      prevJobIdRef.current = jobId;
      setStepFeedback(null);
    }
    void loadDetail();
    setSimResult(null);
    setSimError(null);
    setSelectedMatchId(null);
    setSelectedCaseDetail(null);
  }, [jobId, loadDetail]);

  function resolveFeedbackTitle(
    updated: JobDetailResponse,
    msg: string,
    action?: JobUpdateCompletedAction,
  ): string {
    switch (action) {
      case 'DIAGNOSIS_SAVED':
        return 'Diagnosis saved successfully';
      case 'ESTIMATE_SAVED':
        return `Estimate v${updated.job.estimateVersion} saved successfully`;
      case 'ESTIMATE_APPROVED':
        return `Estimate v${updated.job.estimateVersion} approved`;
      case 'ESTIMATE_DECLINED':
        return `Estimate v${updated.job.estimateVersion} declined`;
      case 'TECHNICIAN_ASSIGNED':
        return 'Technician assigned successfully';
      case 'PARTS_ALLOCATED':
        return 'Parts ready';
      case 'REPAIR_STARTED':
        return 'Repair started';
      case 'TASK_COMPLETED':
        return updated.tasks.every((t) => t.status === 'COMPLETED')
          ? 'Repairs completed'
          : 'Repair task completed';
      case 'WORK_LOG_ADDED':
        return 'Work log entry recorded';
      case 'EVIDENCE_ACCEPTED':
        return 'Evidence accepted';
      case 'EVIDENCE_REJECTED':
        return 'Evidence rejected';
      case 'QC_SUBMITTED':
        return 'QC review requested';
      case 'QC_APPROVED':
        return 'QC approved';
      case 'QC_REJECTED':
        return 'QC requested rework';
      case 'INVOICE_GENERATED':
        return `Invoice ${updated.invoice?.invoiceNumber ?? ''} generated`;
      case 'PAYMENT_RECORDED':
        return 'Payment recorded';
      case 'VEHICLE_RELEASED':
        return 'Vehicle verified and released';
      case 'FEEDBACK_RECORDED':
        return 'Customer follow-up feedback saved';
      case 'INDEX_RETRIED':
        return 'Repair case indexed successfully';
      case 'REPEAT_CONFIRMED':
        return 'Repeat complaint linked';
      case 'JOB_CANCELLED':
        return 'Job card cancelled';
      default:
        return msg;
    }
  }

  function applyUpdatedDetail(
    updated: JobDetailResponse,
    msg: string,
    meta?: JobUpdateMeta,
  ) {
    setDetail(updated);
    hydrateFromDetail(updated);
    setStepFeedback({
      title: resolveFeedbackTitle(updated, msg, meta?.completedAction),
      subtitle: meta?.subtitle ?? msg,
      tone: meta?.tone ?? 'success',
      completedAction: meta?.completedAction,
    });
    setError(null);
    onJobUpdated();
  }

  async function handleSaveDiagnosis(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const dtc = dtcText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const structuredSymptoms = structuredSymptomsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const ruledOutCauses = ruledOutCausesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const cleanedTests = diagnosticTests
        .filter((dt) => dt.testName.trim() && dt.observedResult.trim())
        .map((dt) => ({
          ...(dt.id ? { id: dt.id } : {}),
          testName: dt.testName.trim(),
          observedResult: dt.observedResult.trim(),
          ...(dt.measuredValue?.trim() ? { measuredValue: dt.measuredValue.trim() } : {}),
          ...(dt.unit?.trim() ? { unit: dt.unit.trim() } : {}),
          ...(dt.notes?.trim() ? { notes: dt.notes.trim() } : {}),
        }));

      setCustomDiagErrors({});
      const diagFields = (detail.job.setupSnapshot?.fields ?? []).filter(
        (f) => f.active && f.section === 'DIAGNOSIS',
      );

      const updated = await api.patchJob(detail.job.id, {
        expectedRevision: detail.job.revision,
        diagnosis: diagnosisText,
        dtc,
        structuredSymptoms,
        affectedSystem: affectedSystem.trim(),
        symptomConditions: symptomConditions.trim(),
        diagnosticTests: cleanedTests,
        ruledOutCauses,
        actualCause: actualCause.trim(),
        ...(diagFields.length > 0
          ? {
              expectedSetupVersionId: detail.job.setupVersionId ?? null,
              customDiagnosticValues: buildFieldInputsFromDraft(diagFields, customDiagValues),
            }
          : {}),
      });
      applyUpdatedDetail(
        updated,
        `Saved structured diagnosis & test findings (rev ${updated.job.revision}).`,
        {
          tone: 'success',
          completedAction: 'DIAGNOSIS_SAVED',
          subtitle: 'Your findings have been recorded in the job card.',
        },
      );
    } catch (err) {
      if (err instanceof ApiError) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as { fieldErrors?: Record<string, string> })
            : null;
        if (details?.fieldErrors) setCustomDiagErrors(details.fieldErrors);
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Failed to save diagnosis');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectSimilarCase(match: SimilarCaseMatch) {
    setSelectedMatchId(match.caseId);
    setDetailFetchLoading(true);
    try {
      const res = await api.getRepairCaseDetail(match.caseId);
      setSelectedCaseDetail(res.repairCase);
    } catch {
      setSelectedCaseDetail(null);
    } finally {
      setDetailFetchLoading(false);
    }
  }

  async function handleFindSimilarCases() {
    if (!detail) return;
    setSimLoading(true);
    setSimError(null);
    try {
      const res = await api.findSimilarCases(detail.job.id, {
        expectedRevision: detail.job.revision,
      });
      setSimResult(res);
      if (res.matches.length > 0) {
        await handleSelectSimilarCase(res.matches[0]);
      } else {
        setSelectedMatchId(null);
        setSelectedCaseDetail(null);
      }
    } catch (err) {
      setSimResult(null);
      setSelectedMatchId(null);
      setSelectedCaseDetail(null);
      setSimError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to query collective repair intelligence service.',
      );
    } finally {
      setSimLoading(false);
    }
  }

  async function handleSubmitEstimate(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const payloadItems = estItems.map((item) => {
        const labourPaise = Math.round(Number(item.labourRupees || '0') * 100);
        const estMins = Math.max(0, Math.round(Number(item.estimatedDurationMins || '0')));
        const parts =
          !item.noPartsRequired && item.sku
            ? [
                {
                  sku: item.sku,
                  qty: Math.max(1, Math.round(Number(item.qty || '1'))),
                  unitPricePaise: Math.round(Number(item.unitPriceRupees || '0') * 100),
                },
              ]
            : [];
        return {
          repairType: item.repairType,
          description: item.description.trim(),
          labourPaise,
          ...(estMins > 0 ? { estimatedDurationMinutes: estMins } : {}),
          noPartsRequired: item.noPartsRequired || parts.length === 0,
          parts,
        };
      });
      const updated = await api.createOrReviseEstimate(detail.job.id, {
        expectedRevision: detail.job.revision,
        diagnosis: diagnosisText,
        notes: estNotes,
        ...(appliedPackageIds.length > 0 ? { appliedPackageIds } : {}),
        items: payloadItems,
      });
      applyUpdatedDetail(
        updated,
        `Estimate v${updated.job.estimateVersion} saved (${formatPaise(updated.job.estimate?.totalPaise ?? 0)}).`,
        {
          tone: 'success',
          completedAction: 'ESTIMATE_SAVED',
          subtitle: `Estimate v${updated.job.estimateVersion} (${formatPaise(updated.job.estimate?.totalPaise ?? 0)}) is ready for customer decision.`,
        },
      );
    } catch (err) {
      if (err instanceof ApiError) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as { fieldErrors?: Record<string, string> })
            : null;
        if (details?.fieldErrors) {
          setCustomDiagErrors(details.fieldErrors);
        }
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Failed to save estimate');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDecision(decision: 'APPROVED' | 'DECLINED') {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const updated = await api.approveOrDeclineJob(detail.job.id, {
        expectedRevision: detail.job.revision,
        decision,
        customerName: approverName.trim() || detail.customer.name,
        note: approvalNote,
      });
      applyUpdatedDetail(
        updated,
        decision === 'APPROVED'
          ? `Estimate v${updated.job.estimateVersion} approved; ${updated.tasks.length} task(s) & ${updated.requirements.length} evidence requirement(s) snapshotted.`
          : `Estimate v${updated.job.estimateVersion} declined. Revise estimate to resubmit.`,
        {
          tone: decision === 'APPROVED' ? 'success' : 'warning',
          completedAction: decision === 'APPROVED' ? 'ESTIMATE_APPROVED' : 'ESTIMATE_DECLINED',
          subtitle:
            decision === 'APPROVED'
              ? `${updated.tasks.length} repair task(s) and ${updated.requirements.length} evidence requirement(s) created.`
              : 'Revise and submit an updated estimate version to proceed.',
        },
      );
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Approval action failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const updated = await api.assignJob(detail.job.id, {
        expectedRevision: detail.job.revision,
        assignedTechnicianId: techId,
        bay,
      });
      applyUpdatedDetail(updated, `Assigned technician and ${bay}.`, {
        tone: 'success',
        completedAction: 'TECHNICIAN_ASSIGNED',
        subtitle: `Assigned to ${bay} (${updated.job.assignedTechnicianId ? 'technician assigned' : 'bay allocated'}).`,
      });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Assignment failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleAllocateParts(noPartsRequired: boolean) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const updated = await api.allocateParts(detail.job.id, {
        expectedRevision: detail.job.revision,
        noPartsRequired,
      });
      applyUpdatedDetail(
        updated,
        noPartsRequired
          ? 'Confirmed no spare parts required. Job is ready for repair.'
          : `Issued ${updated.reservations.filter((r) => r.state === 'ISSUED').length} part reservation(s).`,
        {
          tone: 'success',
          completedAction: 'PARTS_ALLOCATED',
          subtitle: noPartsRequired
            ? 'No spare parts required; job is cleared to begin repair.'
            : `Issued ${updated.reservations.filter((r) => r.state === 'ISSUED').length} required part reservation(s).`,
        },
      );
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Parts allocation failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartRepair() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const updated = await api.startRepair(detail.job.id, {
        expectedRevision: detail.job.revision,
      });
      applyUpdatedDetail(updated, 'Repair started.', {
        tone: 'success',
        completedAction: 'REPAIR_STARTED',
        subtitle: 'Repair execution is underway; complete approved tasks and record work performed.',
      });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to start repair');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteTask(taskId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    setTaskFieldErrorsMap((prev) => ({ ...prev, [taskId]: {} }));
    setTaskChecklistErrorsMap((prev) => ({ ...prev, [taskId]: {} }));
    try {
      const taskObj = detail.tasks.find((t) => t.id === taskId);
      const taskFields = (taskObj?.taskConfigSnapshot?.taskFields ?? []).filter(
        (f) => f.active && f.section === 'TASK',
      );
      const taskChecklistItems = (taskObj?.taskConfigSnapshot?.taskChecklistItems ?? []).filter(
        (c) => c.active && (c.section ?? 'TASK') === 'TASK',
      );
      const customTaskValues =
        taskFields.length > 0
          ? buildFieldInputsFromDraft(taskFields, taskCustomValuesMap[taskId] ?? {})
          : undefined;
      const taskChecklistValues =
        taskChecklistItems.length > 0
          ? buildChecklistInputsFromDraft(
              taskChecklistItems,
              taskChecklistValuesMap[taskId] ?? {},
            )
          : undefined;

      const actualWork = (taskWorkMap[taskId] ?? '').trim();
      const issuedForTask = detail.reservations.filter(
        (r) => r.taskId === taskId && r.state === 'ISSUED',
      );
      const taskEvidenceIds = detail.evidence
        .filter((e) => e.taskId === taskId)
        .map((e) => e.id);
      const updated = await api.completeTask(detail.job.id, {
        expectedRevision: detail.job.revision,
        taskId,
        actualWork,
        ...(issuedForTask.length > 0
          ? { partsConsumed: issuedForTask.map((r) => ({ sku: r.sku, qty: r.qty })) }
          : {}),
        ...(taskEvidenceIds.length > 0 ? { linkedEvidenceIds: taskEvidenceIds } : {}),
        ...(customTaskValues && customTaskValues.length > 0 ? { customTaskValues } : {}),
        ...(taskChecklistValues && taskChecklistValues.length > 0
          ? { taskChecklistValues }
          : {}),
        actualCause: actualCause.trim() || undefined,
        repairSummary: repairSummary.trim() || undefined,
      });
      const allDone = updated.tasks.every((t) => t.status === 'COMPLETED');
      applyUpdatedDetail(updated, 'Recorded task completion.', {
        tone: 'success',
        completedAction: 'TASK_COMPLETED',
        subtitle: allDone
          ? 'All approved repair tasks are completed. Submit mandatory repair proof next.'
          : 'Task marked complete. Finish any remaining tasks before submitting repair proof.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as {
                fieldErrors?: Record<string, string>;
                checklistErrors?: Record<string, string>;
              })
            : null;
        if (details?.fieldErrors) {
          setTaskFieldErrorsMap((prev) => ({ ...prev, [taskId]: details.fieldErrors! }));
        }
        if (details?.checklistErrors) {
          setTaskChecklistErrorsMap((prev) => ({ ...prev, [taskId]: details.checklistErrors! }));
        }
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Failed to complete task');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAddWorkLog(e: FormEvent) {
    e.preventDefault();
    if (!detail || !workLogNote.trim()) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const parsedParts: PartConsumedEntry[] = workLogPartsText
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [skuRaw, qtyRaw] = entry.split(/[:x×]/i).map((s) => s.trim());
          return {
            sku: skuRaw,
            qty: Math.max(1, Number.parseInt(qtyRaw || '1', 10) || 1),
          };
        })
        .filter((p) => p.sku.length > 0);

      const updated = await api.addWorkLog(detail.job.id, {
        expectedRevision: detail.job.revision,
        taskId: workLogTaskId || null,
        action: workLogAction,
        note: workLogNote.trim(),
        ...(parsedParts.length > 0 ? { partsConsumed: parsedParts } : {}),
      });
      setWorkLogNote('');
      setWorkLogPartsText('');
      applyUpdatedDetail(updated, 'Appended work log entry.', {
        tone: 'success',
        completedAction: 'WORK_LOG_ADDED',
        subtitle: 'Work log entry saved in the job execution history.',
      });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to add work log');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelJob(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStepFeedback(null);
    try {
      const updated = await api.cancelJob(detail.job.id, {
        expectedRevision: detail.job.revision,
        reason: cancelReason,
      });
      applyUpdatedDetail(updated, 'Job cancelled and any reserved parts released.', {
        tone: 'warning',
        completedAction: 'JOB_CANCELLED',
        subtitle: 'Reserved spare parts have been released back to branch stock.',
      });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !detail) {
    return (
      <div className="py-12 text-[14px] text-[#334155]">Loading connected job card...</div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#155EEF] hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Job Cards</span>
        </button>
        <InlineAlert tone="error">{error ?? 'Job card could not be loaded.'}</InlineAlert>
      </div>
    );
  }

  const {
    job,
    customer,
    vehicle,
    booking,
    tasks,
    reservations,
    requirements,
    evidenceProgress,
    branchTechnicians,
    auditLogs,
    feedback,
    nextAction,
  } = detail;
  const branchInventory = inventory.filter((i) => i.branchId === job.branchId);
  const anyTaskNeedsParts = tasks.some((t) => t.requiredParts.length > 0);
  const canEditDiagnosis = ['ADVISOR', 'TECHNICIAN', 'MANAGER'].includes(user.role);
  const canEstimateOrApprove = ['ADVISOR', 'MANAGER'].includes(user.role);
  const canAssign = ['MANAGER', 'ADVISOR'].includes(user.role);
  const canParts = user.role === 'PARTS' || (!anyTaskNeedsParts && user.role === 'MANAGER');
  const canRepair =
    (user.role === 'TECHNICIAN' && job.assignedTechnicianId === user.id) || user.role === 'MANAGER';
  const recommendedTab = getRecommendedTabForAction(nextAction.action);
  const userCanExecuteNextAction =
    nextAction.allowedRoles.length === 0 ||
    (nextAction.allowedRoles.includes(user.role) &&
      !(nextAction.action === 'QC_REVIEW' && user.id === job.assignedTechnicianId) &&
      !(
        ['START_REPAIR', 'COMPLETE_TASKS'].includes(nextAction.action) &&
        user.role === 'TECHNICIAN' &&
        job.assignedTechnicianId &&
        user.id !== job.assignedTechnicianId
      ));
  const preferredNextUserId = ['START_REPAIR', 'COMPLETE_TASKS', 'UPLOAD_EVIDENCE', 'SUBMIT_QC'].includes(
    nextAction.action,
  )
    ? job.assignedTechnicianId
    : null;

  const canLogWork =
    ['TECHNICIAN', 'PARTS', 'QC', 'ADVISOR', 'MANAGER'].includes(user.role) &&
    !['DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage) &&
    (user.role !== 'TECHNICIAN' || !job.assignedTechnicianId || job.assignedTechnicianId === user.id);

  function computeGuidanceTarget(): {
    nextStepTitle: string;
    ctaLabel?: string;
    targetTab: JobTab;
    targetElementId?: string;
    allowedRoles: UserRole[];
    preferredUserId?: string | null;
    canCurrentUserExecute: boolean;
    onBackAfterDone?: boolean;
  } {
    if (stepFeedback?.completedAction === 'EVIDENCE_REJECTED') {
      return {
        nextStepTitle: 'Review rejection reasons and re-upload valid evidence',
        ctaLabel: 'Continue to Re-upload Evidence',
        targetTab: 'evidence',
        targetElementId: 'section-evidence-workstation',
        allowedRoles: ['TECHNICIAN', 'MANAGER'],
        preferredUserId: job.assignedTechnicianId,
        canCurrentUserExecute:
          (user.role === 'TECHNICIAN' && job.assignedTechnicianId === user.id) ||
          user.role === 'MANAGER',
      };
    }

    switch (job.stage) {
      case 'JOB_CREATED':
        return {
          nextStepTitle: 'Prepare Repair Estimate',
          ctaLabel: 'Continue to Estimate',
          targetTab: 'estimate',
          targetElementId: 'section-estimate-builder',
          allowedRoles: ['ADVISOR', 'MANAGER'],
          canCurrentUserExecute: canEstimateOrApprove,
        };
      case 'ESTIMATED':
        return {
          nextStepTitle: 'Record Customer Approval',
          ctaLabel: 'Continue to Customer Approval',
          targetTab: 'estimate',
          targetElementId: 'section-customer-approval',
          allowedRoles: ['ADVISOR', 'MANAGER'],
          canCurrentUserExecute: canEstimateOrApprove,
        };
      case 'APPROVED':
        return {
          nextStepTitle: 'Assign technician and service bay',
          ctaLabel: 'Continue to Assign Technician',
          targetTab: 'repairs',
          targetElementId: 'section-assign-technician',
          allowedRoles: ['MANAGER', 'ADVISOR'],
          canCurrentUserExecute: canAssign,
        };
      case 'ASSIGNED':
        return {
          nextStepTitle: anyTaskNeedsParts
            ? 'Allocate spare parts'
            : 'Confirm no parts required',
          ctaLabel: 'Continue to Allocate Parts',
          targetTab: 'repairs',
          targetElementId: 'section-allocate-parts',
          allowedRoles: anyTaskNeedsParts ? ['PARTS'] : ['PARTS', 'MANAGER'],
          canCurrentUserExecute: canParts,
        };
      case 'PARTS_READY':
        return {
          nextStepTitle: 'Start repair',
          ctaLabel: 'Continue to Start Repair',
          targetTab: 'repairs',
          targetElementId: 'section-start-repair',
          allowedRoles: ['TECHNICIAN', 'MANAGER'],
          preferredUserId: job.assignedTechnicianId,
          canCurrentUserExecute: canRepair,
        };
      case 'IN_REPAIR':
      case 'QC_REWORK': {
        if (!evidenceProgress.allTasksCompleted) {
          return {
            nextStepTitle: 'Complete approved repair tasks',
            ctaLabel: 'Continue to Repair Tasks',
            targetTab: 'repairs',
            targetElementId: 'section-repair-tasks',
            allowedRoles: ['TECHNICIAN', 'MANAGER'],
            preferredUserId: job.assignedTechnicianId,
            canCurrentUserExecute: canRepair,
          };
        }
        if (evidenceProgress.passedNonQc < evidenceProgress.totalNonQcRequired) {
          return {
            nextStepTitle: 'Submit evidence',
            ctaLabel: 'Continue to Submit Evidence',
            targetTab: 'evidence',
            targetElementId: 'section-evidence-workstation',
            allowedRoles: ['TECHNICIAN', 'MANAGER'],
            preferredUserId: job.assignedTechnicianId,
            canCurrentUserExecute: canRepair,
          };
        }
        return {
          nextStepTitle: 'Request QC review',
          ctaLabel: 'Continue to Request QC Review',
          targetTab: 'evidence',
          targetElementId: 'section-qc-submit',
          allowedRoles: ['TECHNICIAN', 'MANAGER'],
          preferredUserId: job.assignedTechnicianId,
          canCurrentUserExecute: canRepair,
        };
      }
      case 'QC_PENDING':
        return {
          nextStepTitle: 'Complete independent QC inspection',
          ctaLabel: 'Continue to QC Review',
          targetTab: 'evidence',
          targetElementId: 'section-qc-review',
          allowedRoles: ['QC'],
          canCurrentUserExecute:
            user.role === 'QC' && user.id !== job.assignedTechnicianId,
        };
      case 'QC_PASSED':
        return {
          nextStepTitle: 'Generate invoice',
          ctaLabel: 'Continue to Generate Invoice',
          targetTab: 'history',
          targetElementId: 'section-invoice',
          allowedRoles: ['BILLING', 'MANAGER'],
          canCurrentUserExecute: ['BILLING', 'MANAGER'].includes(user.role),
        };
      case 'BILLED':
        return {
          nextStepTitle: 'Record customer payment',
          ctaLabel: 'Continue to Record Payment',
          targetTab: 'history',
          targetElementId: 'section-payment',
          allowedRoles: ['BILLING', 'MANAGER'],
          canCurrentUserExecute: ['BILLING', 'MANAGER'].includes(user.role),
        };
      case 'PAID':
        return {
          nextStepTitle: 'Verify and release vehicle',
          ctaLabel: 'Continue to Verify & Release Vehicle',
          targetTab: 'history',
          targetElementId: 'section-release',
          allowedRoles: ['ADVISOR', 'BILLING', 'MANAGER'],
          canCurrentUserExecute: ['ADVISOR', 'BILLING', 'MANAGER'].includes(user.role),
        };
      case 'DELIVERED':
      case 'CLOSED':
        if (feedback.length === 0) {
          return {
            nextStepTitle: 'Record post-delivery customer feedback',
            ctaLabel: 'Continue to Follow-up Feedback',
            targetTab: 'history',
            targetElementId: 'section-feedback',
            allowedRoles: ['ADVISOR', 'MANAGER', 'BILLING'],
            canCurrentUserExecute: ['ADVISOR', 'MANAGER', 'BILLING'].includes(user.role),
          };
        }
        return {
          nextStepTitle: 'All workshop lifecycle stages complete',
          ctaLabel: 'Return to All Job Cards',
          targetTab: 'history',
          allowedRoles: [],
          canCurrentUserExecute: true,
          onBackAfterDone: true,
        };
      default:
        return {
          nextStepTitle: nextAction.label,
          targetTab: recommendedTab,
          allowedRoles: nextAction.allowedRoles,
          preferredUserId: preferredNextUserId,
          canCurrentUserExecute: userCanExecuteNextAction,
        };
    }
  }

  const guidanceTarget = stepFeedback ? computeGuidanceTarget() : null;

  function handleGuidanceContinue() {
    if (!guidanceTarget) return;
    if (guidanceTarget.onBackAfterDone) {
      onBack();
      return;
    }
    setTab(guidanceTarget.targetTab);
    if (guidanceTarget.targetElementId) {
      const targetId = guidanceTarget.targetElementId;
      window.setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 70);
    }
  }

  // Live estimate draft totals (in integer paise)
  const draftTotals = estItems.reduce(
    (acc, item) => {
      const labourPaise = Math.max(0, Math.round(Number(item.labourRupees || '0') * 100));
      const partsPaise =
        !item.noPartsRequired && item.sku
          ? Math.max(1, Math.round(Number(item.qty || '1'))) *
            Math.max(0, Math.round(Number(item.unitPriceRupees || '0') * 100))
          : 0;
      const mins = Math.max(0, Math.round(Number(item.estimatedDurationMins || '0')));
      return {
        labour: acc.labour + labourPaise,
        parts: acc.parts + partsPaise,
        total: acc.total + labourPaise + partsPaise,
        durationMinutes: acc.durationMinutes + mins,
      };
    },
    { labour: 0, parts: 0, total: 0, durationMinutes: 0 },
  );

  return (
    <div className="space-y-6">
      {/* Compact Enterprise Job Card Header */}
      <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-5">
        <div className="space-y-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#155EEF] hover:underline"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>All Job Cards</span>
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[24px] sm:text-[26px] font-semibold font-mono text-[#0F172A] tracking-tight">
              {job.displayNumber}
            </h1>
            <StatusBadge label={formatStageLabel(job.stage)} tone={getStageTone(job.stage)} />
            <span className="text-[14px] font-medium text-[#0F172A]">
              {vehicle.registration} · {vehicle.year} {vehicle.make} {vehicle.model} (
              {vehicle.engineVariant})
            </span>
          </div>

          <div className="text-[13px] text-[#334155] flex flex-wrap items-center gap-x-3 gap-y-1">
            {effectiveBranding && (
              <>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                  {effectiveBranding.config.logoAssetId && (
                    <AuthorizedLogoPreview
                      assetId={effectiveBranding.config.logoAssetId}
                      alt={effectiveBranding.config.displayWorkshopName}
                      className="h-4 w-auto max-w-[40px] object-contain"
                    />
                  )}
                  <span>{effectiveBranding.config.displayWorkshopName}</span>
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>
              Customer: <strong className="font-medium text-[#0F172A]">{customer.name}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>Branch: {formatBranchName(job.branchId)}</span>
            <span aria-hidden="true">·</span>
            <span>Complaint: {job.complaint}</span>
          </div>
        </div>

        <div className="bg-[#F8FAFC] border border-[#DCE4EE] rounded-xl p-4 space-y-2.5 xl:min-w-[340px] xl:max-w-md shrink-0">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] font-medium text-[#334155]">Next Workflow Action</span>
            {nextAction.allowedRoles.length > 0 && (
              <span className="text-[12px] text-[#334155]">
                {nextAction.allowedRoles.map(formatRoleLabel).join(' / ')}
              </span>
            )}
          </div>
          <div className="text-[14px] font-semibold text-[#0F172A]">{nextAction.label}</div>
          <div className="flex flex-wrap items-center gap-2.5">
            {nextAction.action !== 'NONE' && recommendedTab !== tab && (
              <button
                type="button"
                onClick={() => setTab(recommendedTab)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap"
              >
                <span>Open {tabDisplayLabel(recommendedTab)}</span>
              </button>
            )}
            {!userCanExecuteNextAction && (
              <ContextualRoleSwitchBar
                demoMode={demoMode}
                user={user}
                demoAccounts={demoAccounts}
                allowedRoles={nextAction.allowedRoles}
                branchId={job.branchId}
                preferredUserId={preferredNextUserId}
                targetJobTab={recommendedTab}
                switchingRole={switchingRole}
                onSwitchDemoRole={onSwitchDemoRole}
                label="Switch:"
              />
            )}
          </div>
        </div>
      </div>

      {/* Responsive 11-stage Progression Stepper */}
      <WorkflowStepper currentStage={job.stage} />

      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      {stepFeedback && guidanceTarget && (
        <WorkflowGuidanceCard
          title={stepFeedback.title}
          subtitle={stepFeedback.subtitle}
          tone={stepFeedback.tone}
          nextStepTitle={guidanceTarget.nextStepTitle}
          ctaLabel={guidanceTarget.ctaLabel}
          canCurrentUserExecute={guidanceTarget.canCurrentUserExecute}
          allowedRoles={guidanceTarget.allowedRoles}
          demoMode={demoMode}
          user={user}
          demoAccounts={demoAccounts}
          branchId={job.branchId}
          preferredUserId={guidanceTarget.preferredUserId}
          targetJobTab={guidanceTarget.targetTab}
          switchingRole={switchingRole}
          onSwitchDemoRole={onSwitchDemoRole}
          onContinue={guidanceTarget.ctaLabel ? handleGuidanceContinue : undefined}
          onDismiss={() => setStepFeedback(null)}
        />
      )}

      {/* Tab Navigation Bar */}
      <div
        role="tablist"
        aria-label="Job card sections"
        className="flex items-center gap-1.5 p-1.5 bg-white border border-[#DCE4EE] rounded-xl overflow-x-auto"
      >
        {(
          [
            ['overview', 'Overview'],
            ['diagnosis', 'Diagnosis & Intelligence'],
            ['estimate', `Estimate & Approval (v${job.estimateVersion})`],
            ['repairs', `Parts & Repairs (${tasks.length})`],
            ['evidence', `Verification & QC (${requirements.length})`],
            ['history', `Billing & Delivery (${auditLogs.length})`],
          ] as Array<[JobTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`px-4 min-h-[40px] text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              tab === key
                ? 'bg-[#EAF1FF] text-[#155EEF] font-semibold'
                : 'text-[#334155] hover:bg-slate-50 hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SectionCard title="Vehicle & Intake Summary">
              <dl className="space-y-3 text-[14px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Vehicle Configuration</dt>
                  <dd className="font-medium text-[#0F172A] text-right">
                    {vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.engineVariant} (
                    {vehicle.fuel})
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Registration</dt>
                  <dd className="font-mono font-semibold text-[#0F172A]">{vehicle.registration}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Customer</dt>
                  <dd className="font-medium text-[#0F172A]">
                    {customer.name} {customer.contact ? `(${customer.contact})` : ''}
                  </dd>
                </div>
                {job.serviceType && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Service Type</dt>
                    <dd className="font-medium text-[#155EEF] text-right">
                      {formatServiceTypeLabel(job.serviceType)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Initial Walkaround Inspection</dt>
                  <dd className="text-[#0F172A] text-right">
                    {booking.inspection
                      ? `${booking.inspection.odometerKm.toLocaleString()} km · Fuel: ${booking.inspection.fuelLevel}${
                          booking.inspection.existingCondition
                            ? ` · Condition: ${booking.inspection.existingCondition}`
                            : ''
                        }`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Customer Complaint</dt>
                  <dd className="text-[#0F172A] text-right">{job.complaint}</dd>
                </div>
                {(job.complaintDetails || job.symptomDuration) && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Symptom Context</dt>
                    <dd className="text-[13px] text-[#334155] text-right">
                      {job.symptomDuration ? `Duration: ${job.symptomDuration}` : ''}
                      {job.symptomDuration && job.complaintDetails ? ' · ' : ''}
                      {job.complaintDetails ?? ''}
                    </dd>
                  </div>
                )}
                {(job.preferredAppointmentAt || job.preferredDeliveryAt) && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Schedule &amp; Target Delivery</dt>
                    <dd className="text-[12px] font-mono text-[#334155] text-right">
                      {job.preferredAppointmentAt
                        ? `Appt: ${new Date(job.preferredAppointmentAt).toLocaleString()}`
                        : ''}
                      {job.preferredDeliveryAt
                        ? ` · Target: ${new Date(job.preferredDeliveryAt).toLocaleString()}`
                        : ''}
                    </dd>
                  </div>
                )}
                {booking.inspection?.damageNotes && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Pre-existing Damage</dt>
                    <dd className="text-[13px] text-[#B45309] text-right">
                      {booking.inspection.damageNotes}
                    </dd>
                  </div>
                )}
              </dl>

              {booking.inspection?.checklist && booking.inspection.checklist.length > 0 && (
                <div className="mt-4 pt-3 border-t border-[#DCE4EE] space-y-2">
                  <div className="text-[12px] font-semibold text-[#334155]">
                    Intake Inspection Checklist
                  </div>
                  <div className="flex flex-wrap gap-2 text-[12px]">
                    {booking.inspection.checklist.map((chk, idx) => (
                      <span
                        key={idx}
                        className={`px-2.5 py-1 rounded-md border ${
                          chk.status === 'ATTENTION'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-[#F8FAFC] border-[#DCE4EE] text-[#334155]'
                        }`}
                      >
                        {chk.item}: <strong className="font-mono">{chk.status}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(job.setupSeriesName ||
                (job.appliedPackageIds?.length ?? 0) > 0 ||
                (booking.inspection?.customFieldValues?.length ?? 0) > 0 ||
                (booking.inspection?.customChecklistValues?.length ?? 0) > 0 ||
                (job.customDiagnosticValues?.length ?? 0) > 0) && (
                <div className="mt-4 pt-3 border-t border-[#DCE4EE] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12px] font-semibold text-[#334155]">
                      Workshop Setup Details (Pinned)
                    </div>
                    {job.setupSeriesName && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#EAF1FF] border border-[#BFDBFE] text-[#1E3A8A]">
                        {job.setupSeriesName}
                        {job.setupVersionNumber ? ` · v${job.setupVersionNumber}` : ''}
                      </span>
                    )}
                  </div>
                  {(job.appliedPackageIds?.length ?? 0) > 0 && (
                    <div className="text-[12px] text-[#334155]">
                      <span className="font-medium text-[#0F172A]">Applied Service Packages: </span>
                      {(job.appliedPackageIds ?? [])
                        .map(
                          (pid) =>
                            job.setupSnapshot?.servicePackages?.find((p) => p.id === pid)?.name ??
                            detail.applicableServicePackages?.find((p) => p.id === pid)?.name ??
                            pid,
                        )
                        .join(', ')}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 text-[12px]">
                    {(booking.inspection?.customFieldValues ?? []).map((val) => (
                      <span
                        key={`intake-${val.fieldId}`}
                        className="px-2.5 py-1 rounded-md bg-[#F8FAFC] border border-[#DCE4EE] text-[#334155]"
                      >
                        {val.labelSnapshot}:{' '}
                        <strong className="font-medium text-[#0F172A]">
                          {formatCustomFieldDisplayValue(val)}
                        </strong>
                        {val.type === 'PHOTO_ATTACHMENT' && !val.notApplicable ? (
                          <span className="text-[11px] text-[#64748B]"> (intake only)</span>
                        ) : null}
                      </span>
                    ))}
                    {(booking.inspection?.customChecklistValues ?? []).map((chk) => (
                      <span
                        key={`chk-${chk.itemId}`}
                        className={`px-2.5 py-1 rounded-md border ${
                          chk.status === 'ATTENTION'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-[#F8FAFC] border-[#DCE4EE] text-[#334155]'
                        }`}
                      >
                        {chk.labelSnapshot}: <strong className="font-mono">{chk.status}</strong>
                      </span>
                    ))}
                    {(job.customDiagnosticValues ?? []).map((val) => (
                      <span
                        key={`diag-${val.fieldId}`}
                        className="px-2.5 py-1 rounded-md bg-[#F8FAFC] border border-[#DCE4EE] text-[#334155]"
                      >
                        {val.labelSnapshot}:{' '}
                        <strong className="font-medium text-[#0F172A]">
                          {formatCustomFieldDisplayValue(val)}
                        </strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(booking.intakeAttachments?.length || booking.inspection?.attachments?.length) ? (
                <div className="mt-4 pt-3 border-t border-[#DCE4EE] space-y-2">
                  <div className="text-[12px] font-semibold text-[#334155]">
                    Protected Intake Photos (SHA-256 Verified)
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {(booking.intakeAttachments ?? booking.inspection?.attachments ?? []).map(
                      (att) => (
                        <ProtectedIntakeAttachment
                          key={att.id}
                          bookingId={booking.id}
                          attachment={att}
                        />
                      ),
                    )}
                  </div>
                </div>
              ) : null}
            </SectionCard>

            <SectionCard title="Service & Financial Status">
              <dl className="space-y-3 text-[14px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Current Stage</dt>
                  <dd>
                    <StatusBadge label={formatStageLabel(job.stage)} tone={getStageTone(job.stage)} />
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Assigned Technician &amp; Bay</dt>
                  <dd className="font-medium text-[#0F172A] text-right">
                    {branchTechnicians.find((t) => t.id === job.assignedTechnicianId)?.displayName ??
                      'Unassigned'}
                    {job.bay ? ` · ${job.bay}` : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Parts Allocation</dt>
                  <dd className="text-[#0F172A]">
                    {job.partsMode === 'ALLOCATED'
                      ? 'Stock Issued'
                      : job.partsMode === 'NO_PARTS'
                        ? 'No Parts Required'
                        : 'Pending Allocation'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Active Estimate Total</dt>
                  <dd className="font-mono tabular-nums font-semibold text-[#0F172A] text-right">
                    {job.estimate
                      ? `${formatPaise(job.estimate.totalPaise)} (v${job.estimate.version}${
                          job.estimate.totalEstimatedDurationMinutes
                            ? ` · ${job.estimate.totalEstimatedDurationMinutes} mins`
                            : ''
                        })`
                      : 'Not estimated'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#334155]">Invoice &amp; Handover</dt>
                  <dd className="font-mono text-[13px] text-[#0F172A] text-right">
                    {detail.invoice
                      ? `${detail.invoice.invoiceNumber} (${detail.invoice.paymentStatus})`
                      : 'Not invoiced'}
                    {detail.delivery ? ' · Delivered' : ''}
                  </dd>
                </div>
                {job.actualCause && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Confirmed Cause</dt>
                    <dd className="text-[#0F172A] text-right">{job.actualCause}</dd>
                  </div>
                )}
                {job.repeatOfJobId && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#334155]">Repeat Visit Link</dt>
                    <dd className="font-mono text-[#B45309] font-medium">
                      {detail.priorVehicleJobs.find((p) => p.id === job.repeatOfJobId)
                        ?.displayNumber ?? job.repeatOfJobId}
                    </dd>
                  </div>
                )}
              </dl>
            </SectionCard>
          </div>

          <VehicleServiceHistoryPanel
            registration={vehicle.registration}
            vehicleSummary={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
            records={detail.vehicleHistory}
            currentJobId={job.id}
            title="Prior Vehicle Service History"
          />

          <TechnicalDetails summary="Internal record UUIDs, store revision, and inspection notes">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[12px]">
              <div>
                <dt className="text-[#334155]">Job UUID</dt>
                <dd className="text-[#0F172A]">{job.id}</dd>
              </div>
              <div>
                <dt className="text-[#334155]">Booking UUID</dt>
                <dd className="text-[#0F172A]">{booking.id}</dd>
              </div>
              <div>
                <dt className="text-[#334155]">Customer UUID</dt>
                <dd className="text-[#0F172A]">{customer.id}</dd>
              </div>
              <div>
                <dt className="text-[#334155]">Vehicle UUID</dt>
                <dd className="text-[#0F172A]">{vehicle.id}</dd>
              </div>
              <div>
                <dt className="text-[#334155]">Backend Stage / Revision</dt>
                <dd className="text-[#0F172A]">
                  {job.stage} · rev {job.revision}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Inspection Notes</dt>
                <dd className="text-[#0F172A] font-sans">
                  {booking.inspection?.notes ?? '—'}
                </dd>
              </div>
            </dl>
          </TechnicalDetails>
        </div>
      )}

      {/* TAB: DIAGNOSIS + INNOVATION 1 COLLECTIVE REPAIR INTELLIGENCE */}
      {tab === 'diagnosis' && (
        <CollectiveIntelligencePanel
          job={job}
          vehicle={vehicle}
          user={user}
          demoMode={demoMode}
          demoAccounts={demoAccounts}
          switchingRole={switchingRole}
          onSwitchDemoRole={onSwitchDemoRole}
          canEditDiagnosis={canEditDiagnosis}
          busy={busy}
          dtcText={dtcText}
          onDtcTextChange={setDtcText}
          affectedSystem={affectedSystem}
          onAffectedSystemChange={setAffectedSystem}
          structuredSymptomsText={structuredSymptomsText}
          onStructuredSymptomsTextChange={setStructuredSymptomsText}
          symptomConditions={symptomConditions}
          onSymptomConditionsChange={setSymptomConditions}
          diagnosticTests={diagnosticTests}
          onDiagnosticTestsChange={setDiagnosticTests}
          ruledOutCausesText={ruledOutCausesText}
          onRuledOutCausesTextChange={setRuledOutCausesText}
          actualCause={actualCause}
          onActualCauseChange={setActualCause}
          diagnosisText={diagnosisText}
          onDiagnosisTextChange={setDiagnosisText}
          onSaveDiagnosis={handleSaveDiagnosis}
          simLoading={simLoading}
          simError={simError}
          simResult={simResult}
          selectedMatchId={selectedMatchId}
          selectedCaseDetail={selectedCaseDetail}
          detailFetchLoading={detailFetchLoading}
          onFindSimilarCases={handleFindSimilarCases}
          onSelectSimilarCase={handleSelectSimilarCase}
          currentTasks={tasks}
          currentEvidenceProgress={evidenceProgress}
          currentQcReviews={detail.qcReviews}
          onJobUpdated={applyUpdatedDetail}
          customDiagValues={customDiagValues}
          onCustomDiagValueChange={(fieldId, next) => {
            setCustomDiagValues((prev) => ({ ...prev, [fieldId]: next }));
            if (customDiagErrors[fieldId]) {
              setCustomDiagErrors((prev) => {
                const copy = { ...prev };
                delete copy[fieldId];
                return copy;
              });
            }
          }}
          customDiagErrors={customDiagErrors}
        />
      )}

      {/* TAB: ESTIMATE & APPROVAL */}
      {tab === 'estimate' && (
        <div className="space-y-6">
          {job.stage === 'ESTIMATED' && job.estimate && canEstimateOrApprove && (
            <div id="section-customer-approval" className="scroll-mt-20">
              <SectionCard
                title={`Customer Approval — Estimate v${job.estimate.version}`}
              subtitle={`Total estimate amount: ${formatPaise(job.estimate.totalPaise)}`}
              headerRight={<StatusBadge label="Awaiting Customer Decision" tone="warning" />}
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="approver-name"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Approver / Customer Name <span className="text-[#B91C1C]">*</span>
                    </label>
                    <input
                      id="approver-name"
                      type="text"
                      value={approverName}
                      onChange={(e) => setApproverName(e.target.value)}
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="approval-note"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Customer Remarks (Optional)
                    </label>
                    <input
                      id="approval-note"
                      type="text"
                      value={approvalNote}
                      onChange={(e) => setApprovalNote(e.target.value)}
                      placeholder="Optional customer confirmation note..."
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('APPROVED')}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Approve Estimate v{job.estimate.version}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('DECLINED')}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-[#B91C1C] bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Decline Estimate (Keep History &amp; Revise)
                  </button>
                </div>
              </div>
              </SectionCard>
            </div>
          )}

          {job.stage === 'ESTIMATED' && job.estimate && !canEstimateOrApprove && (
            <SectionCard
              title={`Customer Approval Pending — Estimate v${job.estimate.version} (${formatPaise(job.estimate.totalPaise)})`}
              subtitle="Requires Service Advisor or Workshop Manager to record the customer decision."
            >
              <ContextualRoleSwitchBar
                demoMode={demoMode}
                user={user}
                demoAccounts={demoAccounts}
                allowedRoles={['ADVISOR', 'MANAGER']}
                branchId={job.branchId}
                targetJobTab="estimate"
                switchingRole={switchingRole}
                onSwitchDemoRole={onSwitchDemoRole}
              />
            </SectionCard>
          )}

          {!canEstimateOrApprove && job.stage === 'JOB_CREATED' && (
            <SectionCard
              title="Estimate Preparation"
              subtitle="Requires Service Advisor or Workshop Manager to build and submit an estimate."
            >
              <ContextualRoleSwitchBar
                demoMode={demoMode}
                user={user}
                demoAccounts={demoAccounts}
                allowedRoles={['ADVISOR', 'MANAGER']}
                branchId={job.branchId}
                targetJobTab="estimate"
                switchingRole={switchingRole}
                onSwitchDemoRole={onSwitchDemoRole}
              />
            </SectionCard>
          )}

          {canEstimateOrApprove &&
            [
              'JOB_CREATED',
              'ESTIMATED',
              'APPROVED',
              'ASSIGNED',
              'PARTS_READY',
              'IN_REPAIR',
              'QC_PENDING',
              'QC_REWORK',
              'QC_PASSED',
            ].includes(job.stage) && (
              <div id="section-estimate-builder" className="scroll-mt-20">
                <SectionCard
                  title={
                    job.estimateVersion === 0
                      ? 'Build Service Estimate (v1)'
                      : `Create Revised Estimate (v${job.estimateVersion + 1})`
                  }
                subtitle="Select repair templates, set labour and spare part pricing, and calculate totals."
                headerRight={
                  <div className="flex flex-wrap items-center gap-2">
                    {(job.setupSnapshot?.servicePresets ?? []).some((p) => p.active) && (
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Select service estimate preset"
                          value={selectedPresetId}
                          onChange={(e) => setSelectedPresetId(e.target.value)}
                          className="px-2.5 min-h-[38px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] max-w-[200px]"
                        >
                          <option value="">Use service preset...</option>
                          {(job.setupSnapshot?.servicePresets ?? [])
                            .filter((p) => p.active)
                            .map((preset) => (
                              <option key={preset.id} value={preset.id}>
                                {preset.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!selectedPresetId}
                          onClick={() => {
                            const chosen = (job.setupSnapshot?.servicePresets ?? []).find(
                              (p) => p.active && p.id === selectedPresetId,
                            );
                            if (!chosen) return;
                            const hasExisting = estItems.length > 0 && estItems.some((r) => r.description.trim());
                            if (hasExisting) {
                              setPendingPreset(chosen);
                            } else {
                              setEstItems(
                                chosen.items.map((pi) => {
                                  const tpl = templates.find((t) => t.repairType === pi.repairType);
                                  const noParts = pi.noPartsRequired ?? !tpl?.defaultDemoSku;
                                  return {
                                    repairType: pi.repairType,
                                    description: pi.description,
                                    labourRupees:
                                      typeof pi.defaultLabourPaise === 'number'
                                        ? String(Math.round(pi.defaultLabourPaise / 100))
                                        : '0',
                                    estimatedDurationMins:
                                      typeof pi.estimatedDurationMinutes === 'number'
                                        ? String(pi.estimatedDurationMinutes)
                                        : '',
                                    noPartsRequired: noParts,
                                    sku: noParts ? '' : (tpl?.defaultDemoSku ?? ''),
                                    qty: '1',
                                    unitPriceRupees: noParts
                                      ? '0'
                                      : tpl?.defaultDemoSku
                                        ? '450'
                                        : '0',
                                  };
                                }),
                              );
                            }
                          }}
                          className="px-3 min-h-[38px] text-[12px] font-medium text-[#1E293B] bg-white border border-[#DCE4EE] hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          Apply Preset
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setEstItems((prev) => [
                          ...prev,
                          {
                            repairType: templates[0]?.repairType ?? 'AC_SYSTEM_REPAIR',
                            description: 'Additional repair task',
                            labourRupees: '500',
                            estimatedDurationMins: '30',
                            noPartsRequired: true,
                            sku: '',
                            qty: '1',
                            unitPriceRupees: '0',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 rounded-lg whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      <span>Add Repair Task</span>
                    </button>
                  </div>
                }
              >
                {((detail.applicableServicePackages ?? []).length > 0 ||
                  appliedPackageIds.length > 0) && (
                  <div className="mb-4 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-semibold text-[#0F172A]">
                          Applicable Vehicle Service Packages
                        </div>
                        <div className="text-[11px] text-[#475569]">
                          Matched to {vehicle.make} {vehicle.model} ({vehicle.year}, {vehicle.fuel}) · Adding a package merges its repair lines &amp; task policies before approval.
                        </div>
                      </div>
                      {(detail.applicableServicePackages ?? []).length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Apply service package"
                            value={selectedPackageId}
                            onChange={(e) => setSelectedPackageId(e.target.value)}
                            className="px-2.5 min-h-[36px] text-[12px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] max-w-[240px]"
                          >
                            <option value="">Choose service package...</option>
                            {(detail.applicableServicePackages ?? []).map((pkg: WorkshopServicePackage) => {
                              const alreadyApplied = appliedPackageIds.includes(pkg.id);
                              return (
                                <option key={pkg.id} value={pkg.id} disabled={alreadyApplied}>
                                  {pkg.name} ({pkg.repairTypes.length} task type
                                  {pkg.repairTypes.length === 1 ? '' : 's'})
                                  {alreadyApplied ? ' — already applied' : ''}
                                </option>
                              );
                            })}
                          </select>
                          <button
                            type="button"
                            disabled={!selectedPackageId || appliedPackageIds.includes(selectedPackageId)}
                            onClick={() => {
                              const chosen = (detail.applicableServicePackages ?? []).find(
                                (p) => p.id === selectedPackageId,
                              );
                              if (!chosen) return;
                              if (appliedPackageIds.includes(chosen.id)) {
                                setStepFeedback({
                                  title: 'Package already applied',
                                  subtitle: `"${chosen.name}" is already in this estimate draft. Duplicate lines were not added.`,
                                  tone: 'warning',
                                });
                                setSelectedPackageId('');
                                return;
                              }
                              const isFirstPackage = appliedPackageIds.length === 0;
                              setAppliedPackageIds((prev) =>
                                prev.includes(chosen.id) ? prev : [...prev, chosen.id],
                              );
                              const presetItems: WorkshopServicePresetItem[] =
                                chosen.estimatePresetItems.length > 0
                                  ? chosen.estimatePresetItems
                                  : chosen.repairTypes.map((rt) => ({
                                      repairType: rt,
                                      description:
                                        templates.find((t) => t.repairType === rt)?.name ?? rt,
                                      defaultLabourPaise: null,
                                      estimatedDurationMinutes: 45,
                                      noPartsRequired: false,
                                    }));
                              const presetRows: DraftEstimateItem[] = presetItems.map((pi) => {
                                const tpl = templates.find((t) => t.repairType === pi.repairType);
                                const firstPart = pi.defaultParts?.[0];
                                const fallbackSku = firstPart?.sku ?? tpl?.defaultDemoSku ?? '';
                                const noParts =
                                  pi.noPartsRequired ??
                                  (!firstPart && !tpl?.defaultDemoSku);
                                return {
                                  repairType: pi.repairType,
                                  description: pi.description,
                                  labourRupees:
                                    typeof pi.defaultLabourPaise === 'number'
                                      ? String(Math.round(pi.defaultLabourPaise / 100))
                                      : '800',
                                  estimatedDurationMins:
                                    typeof pi.estimatedDurationMinutes === 'number'
                                      ? String(pi.estimatedDurationMinutes)
                                      : '45',
                                  noPartsRequired: noParts,
                                  sku: noParts ? '' : fallbackSku,
                                  qty: String(firstPart?.qty ?? 1),
                                  unitPriceRupees: noParts
                                    ? '0'
                                    : typeof firstPart?.unitPricePaise === 'number'
                                      ? String(Math.round(firstPart.unitPricePaise / 100))
                                      : fallbackSku
                                        ? '450'
                                        : '0',
                                };
                              });
                              if (presetRows.length > 0) {
                                setEstItems((prev) => {
                                  const isDefaultSingle =
                                    prev.length === 1 &&
                                    prev[0].description ===
                                      (defaultTemplate?.name ?? 'AC System Repair') &&
                                    isFirstPackage;
                                  return isDefaultSingle ? presetRows : [...prev, ...presetRows];
                                });
                              }
                              setSelectedPackageId('');
                            }}
                            className="px-3 min-h-[36px] text-[12px] font-semibold bg-[#155EEF] text-white hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                          >
                            Apply Package
                          </button>
                        </div>
                      )}
                    </div>
                    {appliedPackageIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="font-medium text-[#334155]">Selected packages:</span>
                        {appliedPackageIds.map((pid) => {
                          const pkg =
                            detail.applicableServicePackages?.find((p) => p.id === pid) ??
                            job.setupSnapshot?.servicePackages?.find((p) => p.id === pid);
                          return (
                            <span
                              key={pid}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-[#BFDBFE] text-[#1E3A8A]"
                            >
                              <span>{pkg?.name ?? pid}</span>
                              <button
                                type="button"
                                aria-label={`Remove package ${pkg?.name ?? pid}`}
                                onClick={() =>
                                  setAppliedPackageIds((prev) => prev.filter((id) => id !== pid))
                                }
                                className="text-[#475569] hover:text-[#B91C1C]"
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {pendingPreset && (
                  <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                    <span>
                      Replace current estimate draft rows with preset{' '}
                      <strong>{pendingPreset.name}</strong>? You can still edit every row before
                      saving. No estimate is auto-approved.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEstItems(
                            pendingPreset.items.map((pi) => {
                              const tpl = templates.find((t) => t.repairType === pi.repairType);
                              const noParts = pi.noPartsRequired ?? !tpl?.defaultDemoSku;
                              return {
                                repairType: pi.repairType,
                                description: pi.description,
                                labourRupees:
                                  typeof pi.defaultLabourPaise === 'number'
                                    ? String(Math.round(pi.defaultLabourPaise / 100))
                                    : '0',
                                estimatedDurationMins:
                                  typeof pi.estimatedDurationMinutes === 'number'
                                    ? String(pi.estimatedDurationMinutes)
                                    : '',
                                noPartsRequired: noParts,
                                sku: noParts ? '' : (tpl?.defaultDemoSku ?? ''),
                                qty: '1',
                                unitPriceRupees: noParts
                                  ? '0'
                                  : tpl?.defaultDemoSku
                                    ? '450'
                                    : '0',
                              };
                            }),
                          );
                          setPendingPreset(null);
                        }}
                        className="px-3 py-1.5 font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-lg"
                      >
                        Replace Draft Rows
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingPreset(null)}
                        className="px-3 py-1.5 font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                <form onSubmit={handleSubmitEstimate} className="space-y-4">
                  <div className="space-y-3">
                    {estItems.map((item, idx) => {
                      const tpl = templates.find((t) => t.repairType === item.repairType);
                      return (
                        <div
                          key={idx}
                          className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                            <div className="sm:col-span-3">
                              <label className="block text-[13px] font-medium text-[#334155] mb-1">
                                Repair Template <span className="text-[#B91C1C]">*</span>
                              </label>
                              <select
                                value={item.repairType}
                                onChange={(e) => {
                                  const nextType = e.target.value;
                                  const nextTpl = templates.find((t) => t.repairType === nextType);
                                  setEstItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            repairType: nextType,
                                            description: nextTpl?.name ?? row.description,
                                            noPartsRequired: !nextTpl?.defaultDemoSku,
                                            sku: nextTpl?.defaultDemoSku ?? '',
                                            unitPriceRupees: nextTpl?.defaultDemoSku ? '450' : '0',
                                          }
                                        : row,
                                    ),
                                  );
                                }}
                                className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                              >
                                {templates.map((t) => (
                                  <option key={t.repairType} value={t.repairType}>
                                    {t.name} ({t.repairType})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="sm:col-span-4">
                              <label className="block text-[13px] font-medium text-[#334155] mb-1">
                                Task Description <span className="text-[#B91C1C]">*</span>
                              </label>
                              <input
                                type="text"
                                required
                                value={item.description}
                                onChange={(e) =>
                                  setEstItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, description: e.target.value } : row,
                                    ),
                                  )
                                }
                                className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[13px] font-medium text-[#334155] mb-1">
                                Labour (₹) <span className="text-[#B91C1C]">*</span>
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="1"
                                required
                                value={item.labourRupees}
                                onChange={(e) =>
                                  setEstItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, labourRupees: e.target.value } : row,
                                    ),
                                  )
                                }
                                className="w-full px-3 min-h-[40px] text-[13px] font-mono tabular-nums bg-white border border-[#DCE4EE] rounded-lg"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[13px] font-medium text-[#334155] mb-1">
                                Est. Mins
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="5"
                                value={item.estimatedDurationMins}
                                onChange={(e) =>
                                  setEstItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? { ...row, estimatedDurationMins: e.target.value }
                                        : row,
                                    ),
                                  )
                                }
                                className="w-full px-3 min-h-[40px] text-[13px] font-mono tabular-nums bg-white border border-[#DCE4EE] rounded-lg"
                              />
                            </div>

                            <div className="sm:col-span-1 flex justify-end">
                              {estItems.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEstItems((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="p-2 text-slate-400 hover:text-[#B91C1C] rounded-lg"
                                  aria-label="Remove repair task"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 pt-1 text-[13px]">
                            <label className="inline-flex items-center gap-2 text-[#0F172A] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={item.noPartsRequired}
                                onChange={(e) =>
                                  setEstItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            noPartsRequired: e.target.checked,
                                            sku: e.target.checked
                                              ? ''
                                              : tpl?.defaultDemoSku ?? branchInventory[0]?.sku ?? '',
                                          }
                                        : row,
                                    ),
                                  )
                                }
                              />
                              <span>No replacement parts required</span>
                            </label>

                            {!item.noPartsRequired && (
                              <div className="flex flex-wrap items-center gap-2.5">
                                <select
                                  required
                                  value={item.sku}
                                  onChange={(e) =>
                                    setEstItems((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, sku: e.target.value } : row,
                                      ),
                                    )
                                  }
                                  className="px-3 min-h-[38px] text-[13px] font-mono bg-white border border-[#DCE4EE] rounded-lg"
                                >
                                  <option value="">Select Demo SKU...</option>
                                  {branchInventory.map((inv) => (
                                    <option key={inv.sku} value={inv.sku}>
                                      {inv.sku} (avail: {inv.availableQty})
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="number"
                                  min={1}
                                  value={item.qty}
                                  onChange={(e) =>
                                    setEstItems((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, qty: e.target.value } : row,
                                      ),
                                    )
                                  }
                                  className="w-20 px-2.5 min-h-[38px] text-[13px] font-mono tabular-nums bg-white border border-[#DCE4EE] rounded-lg"
                                  aria-label="Part quantity"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  value={item.unitPriceRupees}
                                  onChange={(e) =>
                                    setEstItems((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? { ...row, unitPriceRupees: e.target.value }
                                          : row,
                                      ),
                                    )
                                  }
                                  className="w-28 px-2.5 min-h-[38px] text-[13px] font-mono tabular-nums bg-white border border-[#DCE4EE] rounded-lg"
                                  placeholder="Unit ₹"
                                  aria-label="Unit price in rupees"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end pt-2">
                    <div className="lg:col-span-7">
                      <label
                        htmlFor="estimate-notes"
                        className="block text-[13px] font-medium text-[#334155] mb-1.5"
                      >
                        Estimate Notes (Optional)
                      </label>
                      <input
                        id="estimate-notes"
                        type="text"
                        value={estNotes}
                        onChange={(e) => setEstNotes(e.target.value)}
                        placeholder="Reason for estimate or revision..."
                        className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg"
                      />
                    </div>

                    <div className="lg:col-span-5 flex flex-wrap items-center justify-between gap-4 p-3.5 rounded-xl bg-[#EAF1FF]/60 border border-blue-200">
                      <div className="text-[13px]">
                        <div className="text-[#334155]">
                          Labour: <span className="font-mono tabular-nums">{formatPaise(draftTotals.labour)}</span> ·
                          Parts: <span className="font-mono tabular-nums">{formatPaise(draftTotals.parts)}</span>
                          {draftTotals.durationMinutes > 0 && (
                            <> · Est. {draftTotals.durationMinutes} mins</>
                          )}
                        </div>
                        <div className="font-semibold text-[#0F172A] font-mono tabular-nums text-[15px]">
                          Draft Total: {formatPaise(draftTotals.total)}
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={busy}
                        className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        Submit Estimate v{job.estimateVersion + 1}
                      </button>
                    </div>
                  </div>
                </form>
                </SectionCard>
              </div>
            )}

          {/* Expandable Estimate Version & Approval History Accordion */}
          {job.estimateHistory.length > 0 && (
            <SectionCard
              title="Estimate & Approval History"
              subtitle={`${job.estimateHistory.length} saved estimate version(s)`}
            >
              <div className="space-y-2.5">
                {job.estimateHistory
                  .slice()
                  .reverse()
                  .map((snap, index) => {
                    const appr = job.approvalHistory.find((a) => a.estimateVersion === snap.version);
                    return (
                      <details
                        key={snap.version}
                        open={index === 0}
                        className="group rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]"
                      >
                        <summary className="cursor-pointer select-none px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium text-[#0F172A] list-none">
                          <span className="inline-flex items-center gap-2">
                            <ChevronRight
                              className="w-4 h-4 text-[#334155] transition-transform group-open:rotate-90"
                              aria-hidden="true"
                            />
                            <span className="font-mono font-semibold">Estimate v{snap.version}</span>
                            <span className="text-[#334155]">
                              · {snap.items.length} task(s)
                              {snap.totalEstimatedDurationMinutes
                                ? ` · ${snap.totalEstimatedDurationMinutes} mins`
                                : ''}
                            </span>
                          </span>
                          <span className="flex items-center gap-3">
                            {appr && (
                              <StatusBadge
                                label={appr.decision === 'APPROVED' ? 'Approved' : 'Declined'}
                                tone={appr.decision === 'APPROVED' ? 'success' : 'error'}
                              />
                            )}
                            <span className="font-mono tabular-nums font-semibold">
                              {formatPaise(snap.totalPaise)}
                            </span>
                          </span>
                        </summary>
                        <div className="px-4 pb-3.5 pt-2 border-t border-[#DCE4EE] space-y-2 text-[13px]">
                          {snap.items.map((it) => (
                            <div key={it.id} className="flex justify-between gap-4 text-[#334155]">
                              <span>
                                <span className="font-mono font-medium text-[#0F172A]">
                                  {it.repairType}
                                </span>{' '}
                                — {it.description}{' '}
                                {it.parts.length > 0
                                  ? `(${it.parts.map((p) => `${p.sku} ×${p.qty}`).join(', ')})`
                                  : '(No parts)'}
                                {it.estimatedDurationMinutes
                                  ? ` · ${it.estimatedDurationMinutes} mins`
                                  : ''}
                              </span>
                              <span className="font-mono tabular-nums text-[#0F172A] shrink-0">
                                {formatPaise(it.lineTotalPaise)}
                              </span>
                            </div>
                          ))}
                          {appr && (
                            <div
                              className={`pt-2 border-t border-[#DCE4EE]/80 text-[12px] font-medium ${
                                appr.decision === 'APPROVED' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {appr.decision} by {appr.customerName} on{' '}
                              {new Date(appr.decidedAt).toLocaleString()}
                              {appr.note ? ` — ${appr.note}` : ''}
                            </div>
                          )}
                        </div>
                      </details>
                    );
                  })}
              </div>
            </SectionCard>
          )}
        </div>
      )}

      {/* TAB: PARTS & REPAIRS */}
      {tab === 'repairs' && (
        <div className="space-y-6">
          {job.stage === 'APPROVED' && (
            <div id="section-assign-technician" className="scroll-mt-20">
              <SectionCard title="Allocate Technician & Service Bay">
              {canAssign ? (
                <form
                  onSubmit={handleAssign}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end"
                >
                  <div>
                    <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Branch Technician ({formatBranchName(job.branchId)})
                    </label>
                    <select
                      required
                      value={techId}
                      onChange={(e) => setTechId(e.target.value)}
                      className="w-full px-3.5 min-h-[42px] text-[14px] bg-white border border-[#DCE4EE] rounded-lg"
                    >
                      {branchTechnicians.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Service Bay
                    </label>
                    <input
                      type="text"
                      required
                      value={bay}
                      onChange={(e) => setBay(e.target.value)}
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy || branchTechnicians.length === 0}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Assign Technician &amp; Bay
                  </button>
                </form>
              ) : (
                <div className="space-y-2.5 text-[13px] text-[#334155]">
                  <p>Requires Workshop Manager or Service Advisor to assign technician and bay.</p>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['MANAGER', 'ADVISOR']}
                    branchId={job.branchId}
                    targetJobTab="repairs"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
              </SectionCard>
            </div>
          )}

          {job.stage === 'ASSIGNED' && (
            <div id="section-allocate-parts" className="scroll-mt-20">
              <SectionCard
                title={`Spare Parts Allocation (${anyTaskNeedsParts ? 'Parts Required' : 'No Parts Required'})`}
              >
              {canParts ? (
                anyTaskNeedsParts ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAllocateParts(false)}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Reserve &amp; Issue Required Stock Atomically
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAllocateParts(true)}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Confirm No Spare Parts Needed
                  </button>
                )
              ) : (
                <div className="space-y-2.5 text-[13px] text-[#334155]">
                  <p>
                    {anyTaskNeedsParts
                      ? 'Switch to the branch Parts Coordinator to reserve and issue required stock.'
                      : 'Switch to Parts Coordinator or Workshop Manager to confirm no parts are required.'}
                  </p>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={anyTaskNeedsParts ? ['PARTS'] : ['PARTS', 'MANAGER']}
                    branchId={job.branchId}
                    targetJobTab="repairs"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
              </SectionCard>
            </div>
          )}

          {job.stage === 'PARTS_READY' && (
            <div id="section-start-repair" className="scroll-mt-20">
              <SectionCard title="Ready to Begin Repair">
              {canRepair ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStartRepair()}
                  className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  Start Repair Work
                </button>
              ) : (
                <div className="space-y-2.5 text-[13px] text-[#334155]">
                  <p>Requires the assigned technician or Workshop Manager to begin service work.</p>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['TECHNICIAN', 'MANAGER']}
                    branchId={job.branchId}
                    preferredUserId={job.assignedTechnicianId}
                    targetJobTab="repairs"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
              </SectionCard>
            </div>
          )}

          <div id="section-repair-tasks" className="scroll-mt-20">
            <SectionCard
              title={`Approved Repair Tasks (Estimate v${job.approval?.estimateVersion ?? '—'})`}
            headerRight={
              <span className="text-[13px] font-mono tabular-nums text-[#334155]">
                {tasks.filter((t) => t.status === 'COMPLETED').length}/{tasks.length} completed
              </span>
            }
          >
            {tasks.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[#334155]">
                Repair tasks are created automatically when the customer approves an estimate.
              </div>
            ) : (
              <div className="space-y-4">
                {['IN_REPAIR', 'QC_REWORK'].includes(job.stage) && canRepair && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                    <div>
                      <label className="block text-[13px] font-medium text-[#334155] mb-1">
                        Confirmed Root Cause (Optional)
                      </label>
                      <input
                        type="text"
                        value={actualCause}
                        onChange={(e) => setActualCause(e.target.value)}
                        placeholder="e.g. Refrigerant O-ring leak confirmed"
                        className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[13px] font-medium text-[#334155] mb-1">
                        Overall Repair Summary (Optional)
                      </label>
                      <input
                        type="text"
                        value={repairSummary}
                        onChange={(e) => setRepairSummary(e.target.value)}
                        placeholder="e.g. Replaced seal and verified cooling vent temperature"
                        className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                      />
                    </div>
                  </div>
                )}

                {tasks.map((t) => {
                  const taskNonQcReqs = requirements.filter(
                    (r) => r.taskId === t.id && r.type !== 'QC_SUPERVISOR',
                  );
                  const taskPassedReqs = taskNonQcReqs.filter(
                    (r) => r.validationStatus === 'PASSED',
                  ).length;
                  return (
                    <div
                      key={t.id}
                      className="p-4 rounded-xl border border-[#DCE4EE] space-y-3 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[#0F172A] text-[14px]">
                            {t.description}{' '}
                            <span className="font-mono text-[12px] font-normal text-[#334155]">
                              ({t.repairType} · tpl v{t.templateVersion})
                            </span>
                          </div>
                          {t.appliedPackageIds && t.appliedPackageIds.length > 0 && (
                            <div className="text-[11px] font-medium text-[#1E3A8A]">
                              Package:{' '}
                              {(
                                t.taskConfigSnapshot?.appliedPackageNames ??
                                t.appliedPackageIds
                              ).join(', ')}
                            </div>
                          )}
                          {t.requiredParts.length > 0 && (
                            <div className="font-mono text-[12px] text-[#334155]">
                              Approved parts:{' '}
                              {t.requiredParts.map((p) => `${p.sku} ×${p.qty}`).join(', ')}
                            </div>
                          )}
                          {(t.startedAt || t.completedAt || (t.partsConsumed && t.partsConsumed.length > 0) || (t.linkedEvidenceIds && t.linkedEvidenceIds.length > 0)) && (
                            <div className="font-mono text-[11px] text-[#334155] flex flex-wrap gap-x-3 gap-y-0.5">
                              {t.startedAt && (
                                <span>Started: {new Date(t.startedAt).toLocaleString()}</span>
                              )}
                              {t.completedAt && (
                                <span>Completed: {new Date(t.completedAt).toLocaleString()}</span>
                              )}
                              {t.partsConsumed && t.partsConsumed.length > 0 && (
                                <span>
                                  Consumed:{' '}
                                  {t.partsConsumed.map((p) => `${p.sku} ×${p.qty}`).join(', ')}
                                </span>
                              )}
                              {t.linkedEvidenceIds && t.linkedEvidenceIds.length > 0 && (
                                <span>Evidence linked: {t.linkedEvidenceIds.length}</span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-[12px] text-[#334155] tabular-nums">
                            Proof {taskPassedReqs}/{taskNonQcReqs.length}
                          </span>
                          <StatusBadge
                            label={t.status === 'COMPLETED' ? 'Completed' : 'Pending'}
                            tone={t.status === 'COMPLETED' ? 'success' : 'warning'}
                          />
                        </div>
                      </div>

                      {t.status === 'COMPLETED' ? (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-3 text-[#334155]">
                            <span>
                              Work recorded:{' '}
                              <strong className="font-medium text-[#0F172A]">{t.actualWork}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => setTab('evidence')}
                              className="text-[#155EEF] font-medium hover:underline whitespace-nowrap"
                            >
                              Upload / Inspect Task Proof →
                            </button>
                          </div>
                          {((t.customTaskValues?.length ?? 0) > 0 ||
                            (t.taskChecklistValues?.length ?? 0) > 0) && (
                            <div className="rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] p-2.5 flex flex-wrap gap-2 text-[12px]">
                              {(t.customTaskValues ?? []).map((val) => (
                                <span
                                  key={`tval-${val.fieldId}`}
                                  className="px-2 py-0.5 rounded bg-white border border-[#DCE4EE] text-[#334155]"
                                >
                                  {val.labelSnapshot}:{' '}
                                  <strong className="text-[#0F172A]">
                                    {formatCustomFieldDisplayValue(val)}
                                  </strong>
                                </span>
                              ))}
                              {(t.taskChecklistValues ?? []).map((chk) => (
                                <span
                                  key={`tchk-${chk.itemId}`}
                                  className="px-2 py-0.5 rounded bg-white border border-[#DCE4EE] text-[#334155]"
                                >
                                  {chk.labelSnapshot}:{' '}
                                  <strong className="font-mono text-[#0F172A]">{chk.status}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : ['IN_REPAIR', 'QC_REWORK'].includes(job.stage) && canRepair ? (
                        <div className="space-y-3 pt-1">
                          {t.taskConfigSnapshot &&
                            (t.taskConfigSnapshot.taskFields.some(
                              (f) => f.active && f.section === 'TASK',
                            ) ||
                              t.taskConfigSnapshot.taskChecklistItems.some(
                                (c) => c.active && (c.section ?? 'TASK') === 'TASK',
                              )) && (
                              <WorkshopCustomFieldsForm
                                section="TASK"
                                jobId={job.id}
                                taskId={t.id}
                                repairType={t.repairType}
                                branchId={job.branchId}
                                serviceType={job.serviceType}
                                fields={t.taskConfigSnapshot.taskFields}
                                checklistItems={t.taskConfigSnapshot.taskChecklistItems}
                                pinnedDropdownMasters={t.taskConfigSnapshot.pinnedDropdownMasters}
                                values={taskCustomValuesMap[t.id] ?? {}}
                                onChangeValue={(fieldId, next) => {
                                  setTaskCustomValuesMap((prev) => ({
                                    ...prev,
                                    [t.id]: { ...(prev[t.id] ?? {}), [fieldId]: next },
                                  }));
                                  if (taskFieldErrorsMap[t.id]?.[fieldId]) {
                                    setTaskFieldErrorsMap((prev) => {
                                      const taskCopy = { ...(prev[t.id] ?? {}) };
                                      delete taskCopy[fieldId];
                                      return { ...prev, [t.id]: taskCopy };
                                    });
                                  }
                                }}
                                fieldErrors={taskFieldErrorsMap[t.id]}
                                checklistValues={taskChecklistValuesMap[t.id] ?? {}}
                                onChangeChecklist={(itemId, next) => {
                                  setTaskChecklistValuesMap((prev) => ({
                                    ...prev,
                                    [t.id]: { ...(prev[t.id] ?? {}), [itemId]: next },
                                  }));
                                  if (taskChecklistErrorsMap[t.id]?.[itemId]) {
                                    setTaskChecklistErrorsMap((prev) => {
                                      const taskCopy = { ...(prev[t.id] ?? {}) };
                                      delete taskCopy[itemId];
                                      return { ...prev, [t.id]: taskCopy };
                                    });
                                  }
                                }}
                                checklistErrors={taskChecklistErrorsMap[t.id]}
                                setupLabel={
                                  t.taskConfigSnapshot.appliedPackageNames?.join(', ') ||
                                  job.setupSeriesName
                                }
                                setupVersionNumber={job.setupVersionNumber}
                                disabled={busy}
                                compact
                              />
                            )}
                          <div className="flex flex-col sm:flex-row gap-2.5">
                            <input
                              type="text"
                              value={taskWorkMap[t.id] ?? ''}
                              onChange={(e) =>
                                setTaskWorkMap((prev) => ({ ...prev, [t.id]: e.target.value }))
                              }
                              placeholder="Describe actual repair work performed..."
                              className="flex-1 px-3.5 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
                            />
                            <button
                              type="button"
                              disabled={busy || !(taskWorkMap[t.id] ?? '').trim()}
                              onClick={() => void handleCompleteTask(t.id)}
                              className="px-4 min-h-[40px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                            >
                              Mark Task Complete
                            </button>
                          </div>
                        </div>
                      ) : ['IN_REPAIR', 'QC_REWORK'].includes(job.stage) ? (
                        <div className="pt-1 space-y-2 text-[#334155]">
                          <div>
                            Requires assigned technician or Workshop Manager to complete this task.
                          </div>
                          <ContextualRoleSwitchBar
                            demoMode={demoMode}
                            user={user}
                            demoAccounts={demoAccounts}
                            allowedRoles={['TECHNICIAN', 'MANAGER']}
                            branchId={job.branchId}
                            preferredUserId={job.assignedTechnicianId}
                            targetJobTab="repairs"
                            switchingRole={switchingRole}
                            onSwitchDemoRole={onSwitchDemoRole}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] flex flex-wrap items-center justify-between gap-3 text-[13px]">
                  <div>
                    <span className="font-semibold text-[#0F172A]">
                      Mandatory Repair Proof: {evidenceProgress.passedNonQc}/
                      {evidenceProgress.totalNonQcRequired} passed
                    </span>
                    <span className="text-[#334155] ml-2">
                      · QC Status: {evidenceProgress.qcSupervisorStatus}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('evidence')}
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] font-medium text-white bg-[#0B1930] hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>Open Verification &amp; QC Workstation</span>
                  </button>
                </div>
              </div>
            )}
            </SectionCard>
          </div>

          {reservations.length > 0 && (
            <SectionCard title="Issued Parts Reservations">
              <div className="divide-y divide-[#DCE4EE] text-[13px]">
                {reservations.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between font-mono">
                    <span className="text-[#0F172A]">
                      {r.sku} ×{r.qty}
                    </span>
                    <StatusBadge
                      label={r.state === 'ISSUED' ? 'Issued' : 'Released'}
                      tone={r.state === 'ISSUED' ? 'success' : 'neutral'}
                    />
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {/* Append-Only Task Work Log & Execution History */}
          <SectionCard
            title="Append-Only Task Work Log"
            subtitle="Structured technician & workshop execution entries (parts consumed, linked proof, stage actions)"
            headerRight={
              <span className="text-[12px] font-mono text-[#334155]">
                {detail.workLogs.length} entr{detail.workLogs.length === 1 ? 'y' : 'ies'}
              </span>
            }
          >
            <div className="space-y-4 text-[13px]">
              {canLogWork && (
                <form
                  onSubmit={handleAddWorkLog}
                  className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#334155] mb-1">
                        Task (Optional)
                      </label>
                      <select
                        value={workLogTaskId}
                        onChange={(e) => setWorkLogTaskId(e.target.value)}
                        className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                      >
                        <option value="">General job work note</option>
                        {tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.repairType} — {t.description}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#334155] mb-1">
                        Entry Type
                      </label>
                      <select
                        value={workLogAction}
                        onChange={(e) =>
                          setWorkLogAction(
                            e.target.value as
                              | 'TASK_PROGRESS_LOG'
                              | 'INSPECTION_FINDING'
                              | 'PARTS_CONSUMPTION_LOG'
                              | 'REWORK_ACTION'
                              | 'GENERAL_WORK_NOTE',
                          )
                        }
                        className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                      >
                        <option value="TASK_PROGRESS_LOG">Task Progress Note</option>
                        <option value="INSPECTION_FINDING">Inspection Finding</option>
                        <option value="PARTS_CONSUMPTION_LOG">Parts Consumption Note</option>
                        <option value="REWORK_ACTION">Rework Action</option>
                        <option value="GENERAL_WORK_NOTE">General Work Note</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#334155] mb-1">
                        Parts Consumed (Optional SKU:qty)
                      </label>
                      <input
                        type="text"
                        value={workLogPartsText}
                        onChange={(e) => setWorkLogPartsText(e.target.value)}
                        placeholder="e.g. AC-ORING-01:1"
                        className="w-full px-3 min-h-[38px] text-[13px] font-mono bg-white border border-[#DCE4EE] rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={workLogNote}
                      onChange={(e) => setWorkLogNote(e.target.value)}
                      placeholder="Document work step, observation, torque/leak verification, or consumable used..."
                      className="flex-1 px-3.5 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={busy || workLogNote.trim().length < 3}
                      className="px-4 min-h-[40px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      Append Work Log
                    </button>
                  </div>
                </form>
              )}

              {detail.workLogs.length === 0 ? (
                <p className="text-[#334155]">
                  No structured work log events recorded on this job yet.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE4EE]">
                  {detail.workLogs.map((wl) => (
                    <div key={wl.id} className="py-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[#0F172A]">
                            {wl.action}
                          </span>
                          {wl.repairType && (
                            <span className="font-mono text-[#155EEF]">{wl.repairType}</span>
                          )}
                          {(wl.beforeState || wl.afterState) && (
                            <span className="font-mono text-[#334155]">
                              ({wl.beforeState ?? '—'} → {wl.afterState ?? '—'})
                            </span>
                          )}
                        </div>
                        <span className="text-[#334155]">
                          {wl.actorName} ({formatRoleLabel(wl.actorRole)}) ·{' '}
                          {new Date(wl.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-[#0F172A]">{wl.note}</div>
                      {(wl.partsConsumed?.length || wl.linkedEvidenceIds?.length) ? (
                        <div className="font-mono text-[11px] text-[#334155] flex flex-wrap gap-3">
                          {wl.partsConsumed && wl.partsConsumed.length > 0 && (
                            <span>
                              Parts: {wl.partsConsumed.map((p) => `${p.sku} ×${p.qty}`).join(', ')}
                            </span>
                          )}
                          {wl.linkedEvidenceIds && wl.linkedEvidenceIds.length > 0 && (
                            <span>Linked evidence: {wl.linkedEvidenceIds.length}</span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB: VERIFICATION & QC (DIGITAL REPAIR PROOF) */}
      {tab === 'evidence' && (
        <EvidenceAndQcPanel
          detail={detail}
          user={user}
          demoMode={demoMode}
          demoAccounts={demoAccounts}
          switchingRole={switchingRole}
          onSwitchDemoRole={onSwitchDemoRole}
          onOpenBillingTab={() => setTab('history')}
          onOpenRepairsTab={() => setTab('repairs')}
          onStartRepair={async () => {
            const updated = await api.startRepair(detail.job.id, {
              expectedRevision: detail.job.revision,
            });
            applyUpdatedDetail(updated, 'Repair started.', {
              tone: 'success',
              completedAction: 'REPAIR_STARTED',
              subtitle:
                'Repair execution is underway; complete approved tasks and confirm work.',
            });
          }}
          onCompleteTask={async (taskId: string, actualWorkText: string) => {
            const issuedForTask = detail.reservations.filter(
              (r) => r.taskId === taskId && r.state === 'ISSUED',
            );
            const taskEvidenceIds = detail.evidence
              .filter((e) => e.taskId === taskId)
              .map((e) => e.id);
            const updated = await api.completeTask(detail.job.id, {
              expectedRevision: detail.job.revision,
              taskId,
              actualWork: actualWorkText,
              ...(issuedForTask.length > 0
                ? { partsConsumed: issuedForTask.map((r) => ({ sku: r.sku, qty: r.qty })) }
                : {}),
              ...(taskEvidenceIds.length > 0 ? { linkedEvidenceIds: taskEvidenceIds } : {}),
              actualCause: actualCause.trim() || undefined,
              repairSummary: repairSummary.trim() || undefined,
            });
            const allDone = updated.tasks.every((t) => t.status === 'COMPLETED');
            applyUpdatedDetail(updated, 'Task completed and confirmed.', {
              tone: 'success',
              completedAction: 'TASK_COMPLETED',
              subtitle: allDone
                ? 'All approved tasks are completed. Verify any remaining proof and request QC.'
                : 'Task marked complete and technician confirmation recorded.',
            });
          }}
          onJobUpdated={applyUpdatedDetail}
        />
      )}

      {/* TAB: BILLING, RELEASE & AUDIT HISTORY */}
      {tab === 'history' && (
        <div className="space-y-6">
          <BillingAndReleasePanel
            detail={detail}
            user={user}
            demoMode={demoMode}
            demoAccounts={demoAccounts}
            switchingRole={switchingRole}
            onSwitchDemoRole={onSwitchDemoRole}
            effectiveBranding={effectiveBranding}
            onJobUpdated={applyUpdatedDetail}
            onStartFollowUpBooking={onStartFollowUpBooking}
          />

          {canEstimateOrApprove &&
            !['PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage) && (
              <SectionCard
                title="Cancel Job Card"
                subtitle="Releases any reserved or issued parts back into branch inventory atomically."
              >
                <form
                  onSubmit={handleCancelJob}
                  className="flex flex-col sm:flex-row gap-3 items-end"
                >
                  <div className="flex-1 w-full">
                    <label
                      htmlFor="cancel-job-reason"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Cancellation Reason <span className="text-[#B91C1C]">*</span>
                    </label>
                    <input
                      id="cancel-job-reason"
                      type="text"
                      required
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Enter reason for cancelling this job card..."
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 min-h-[44px] text-[14px] font-medium text-[#B91C1C] bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    Cancel Job Card
                  </button>
                </form>
              </SectionCard>
            )}

          <SectionCard title="Job Audit Timeline" subtitle={`${auditLogs.length} server-recorded events`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-[#DCE4EE] text-[#334155]">
                    <th className="py-2.5 pr-3 font-medium">Action</th>
                    <th className="py-2.5 px-3 font-medium">Role</th>
                    <th className="py-2.5 px-3 font-medium">Transition</th>
                    <th className="py-2.5 px-3 font-medium">Details</th>
                    <th className="py-2.5 pl-3 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE4EE]">
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 pr-3 font-mono font-medium text-[#0F172A] whitespace-nowrap">
                        {a.action}
                      </td>
                      <td className="py-2.5 px-3 text-[#334155] whitespace-nowrap">
                        {formatRoleLabel(a.actorRole)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-[#334155] whitespace-nowrap">
                        {a.beforeStage ?? '—'} → {a.afterStage ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[#0F172A]">{a.reason}</td>
                      <td className="py-2.5 pl-3 font-mono tabular-nums text-right text-[#334155] whitespace-nowrap">
                        {new Date(a.timestamp).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
