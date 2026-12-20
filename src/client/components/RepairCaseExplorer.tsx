import { useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  Info,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import hvacDiagram from '../../assets/images/diagram_hvac_cooling_1797596373102.jpg';
import brakingDiagram from '../../assets/images/diagram_braking_system_1797596372874.jpg';
import electricalDiagram from '../../assets/images/diagram_battery_electrical_1797596373529.jpg';
import engineDiagram from '../../assets/images/diagram_engine_lubrication_1797596375579.jpg';
import steeringDiagram from '../../assets/images/diagram_steering_alignment_1797596375922.jpg';
import { formatPaise } from '../api';
import { StatusBadge, TechnicalDetails } from '../ui/components';
import { formatBranchName, formatServiceTypeLabel } from '../ui/labels';
import type {
  RepairCase,
  RepairCaseEvidenceSummary,
  RepairCaseFollowUpStatus,
  RepairCaseInvestigation,
  RepairCaseMatchExplanation,
  RepairCasePartUsed,
  RepairCaseQcOutcome,
  RepairCaseTaskSummary,
  RepairCaseTimelineEvent,
  SimilarCaseMatch,
} from '../../shared/types';

export type ExplorerTab =
  | 'overview'
  | 'diagnostics'
  | 'repair_parts'
  | 'qc_outcome'
  | 'timeline';

const EXPLORER_TABS: Array<{ id: ExplorerTab; label: string }> = [
  { id: 'overview', label: 'Case Overview' },
  { id: 'diagnostics', label: 'Diagnostic Investigation' },
  { id: 'repair_parts', label: 'Repair & Parts' },
  { id: 'qc_outcome', label: 'QC & Outcome' },
  { id: 'timeline', label: 'Case Timeline' },
];

interface ResolvedDiagram {
  src: string;
  subsystemLabel: string;
  alt: string;
}

function resolveSubsystemDiagram(params: {
  affectedSystem?: string | null;
  complaintCategory?: string | null;
  complaint?: string;
}): ResolvedDiagram | null {
  const hay = `${params.affectedSystem ?? ''} ${params.complaintCategory ?? ''} ${params.complaint ?? ''}`.toLowerCase();
  if (/hvac|a\/c|\bac\b|condenser|blower|cooling\s+fan|cabin\s+air|compressor|evaporator|refrigerant/.test(hay)) {
    return {
      src: hvacDiagram,
      subsystemLabel: 'HVAC & Condenser Cooling Circuit',
      alt: 'Illustrative automotive HVAC and condenser cooling assembly diagram',
    };
  }
  if (/brake|braking|rotor|caliper|pad|abs|fluid/.test(hay)) {
    return {
      src: brakingDiagram,
      subsystemLabel: 'Hydraulic Braking & ABS Assembly',
      alt: 'Illustrative automotive disc brake caliper and rotor assembly diagram',
    };
  }
  if (/battery|alternator|starter|charging|electrical|starting|crank|relay|ignition\s+switch/.test(hay)) {
    return {
      src: electricalDiagram,
      subsystemLabel: '12V Starting & Charging Circuit',
      alt: 'Illustrative 12V battery, alternator, and starter motor circuit diagram',
    };
  }
  if (/steering|suspension|alignment|strut|tie\s+rod|rack|knuckle|pulling|vibration|tyre|tire/.test(hay)) {
    return {
      src: steeringDiagram,
      subsystemLabel: 'Front Suspension & Steering Rack',
      alt: 'Illustrative MacPherson strut suspension and steering rack diagram',
    };
  }
  if (/engine|coolant|radiator|thermostat|misfire|oil|lubrication|idle|fuel|throttle|overheat/.test(hay)) {
    return {
      src: engineDiagram,
      subsystemLabel: 'Engine Cooling & Lubrication Circuit',
      alt: 'Illustrative 4-cylinder engine cooling and lubrication assembly diagram',
    };
  }
  return null;
}

function SubsystemIllustrationCard({
  affectedSystem,
  complaintCategory,
  complaint,
}: {
  affectedSystem?: string | null;
  complaintCategory?: string | null;
  complaint?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = resolveSubsystemDiagram({ affectedSystem, complaintCategory, complaint });
  if (!resolved) return null;

  return (
    <div className="rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[#DCE4EE] bg-white flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-[#0F172A]">
          {resolved.subsystemLabel}
        </span>
        <span className="text-[11px] font-medium text-[#334155]">
          Illustrative Reference Diagram — Not Actual Vehicle Evidence
        </span>
      </div>
      {!imgFailed ? (
        <div className="p-2 flex items-center justify-center bg-[#F8FAFC]">
          <img
            src={resolved.src}
            alt={resolved.alt}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full max-h-[210px] object-contain rounded-lg"
          />
        </div>
      ) : (
        <div className="p-5 flex items-center gap-3 text-[12px] text-[#334155]">
          <Wrench className="w-5 h-5 text-[#155EEF] shrink-0" aria-hidden="true" />
          <span>
            Reference subsystem schematic ({resolved.subsystemLabel}). Illustrative overview only; inspect physical vehicle components on bay.
          </span>
        </div>
      )}
    </div>
  );
}

function formatNullableMetric(value: number | null | undefined, unit: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not recorded';
  return `${value.toLocaleString('en-IN')} ${unit}`;
}

function formatNullableCost(paise: number | null | undefined): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return 'Not recorded';
  return formatPaise(paise);
}

function qualityTone(status: RepairCase['qualityStatus'], repeat: boolean) {
  if (repeat || status === 'UNDER_REVIEW') return 'warning' as const;
  if (status === 'QC_FAILED') return 'error' as const;
  return 'success' as const;
}

export interface RepairCaseExplorerProps {
  /** Present when inspecting a ranked search match; omitted in standalone Repair Knowledge corpus view */
  match?: SimilarCaseMatch | null;
  /** Full sanitized RepairCase (fetched from /api/repair-cases/:id or selected in corpus view) */
  repairCase?: RepairCase | null;
  loading?: boolean;
  /** Optional header slot right of ID */
  headerRight?: React.ReactNode;
}

export function RepairCaseExplorer({
  match = null,
  repairCase = null,
  loading = false,
}: RepairCaseExplorerProps) {
  const [activeTab, setActiveTab] = useState<ExplorerTab>('overview');

  const caseId = repairCase?.id ?? match?.caseId ?? '';
  if (!caseId) return null;

  const source = repairCase?.source ?? match?.source ?? 'SYNTHETIC_SEED';
  const synthetic = repairCase?.synthetic ?? match?.synthetic ?? false;
  const branchId = repairCase?.branchId ?? match?.branchId ?? '';
  const vehicle = repairCase?.vehicle ?? match!.vehicle;
  const odometerKm = repairCase?.odometerKm ?? match?.odometerKm ?? null;
  const complaint = repairCase?.complaint ?? match!.complaint;
  const symptomDuration = repairCase?.symptomDuration ?? match?.symptomDuration ?? null;
  const occurrenceConditions =
    repairCase?.occurrenceConditions ?? match?.occurrenceConditions ?? null;
  const affectedSystem = repairCase?.affectedSystem ?? match?.affectedSystem ?? null;
  const complaintCategory = repairCase?.complaintCategory ?? match?.complaintCategory ?? null;
  const dtcList = repairCase?.dtc ?? match?.dtc ?? [];
  const matchedDtc = match?.matchedDtc ?? [];
  const testsPerformed = repairCase?.testsPerformed ?? match?.testsPerformed ?? [];
  const diagnosticInvestigations: RepairCaseInvestigation[] =
    repairCase?.diagnosticInvestigations ?? [];
  const rootCause = repairCase?.rootCause ?? match?.rootCause ?? '';
  const ruledOutCauses: string[] = repairCase?.ruledOutCauses ?? [];
  const repairSummary = repairCase?.repairSummary ?? match?.repairSummary ?? '';
  const tasksPerformed: RepairCaseTaskSummary[] = repairCase?.tasksPerformed ?? [];
  const partsConsumed: RepairCasePartUsed[] = repairCase?.partsConsumed ?? [];
  const actualLabourMinutes =
    repairCase?.actualLabourMinutes ?? match?.actualLabourMinutes ?? null;
  const labourCostPaise = repairCase?.labourCostPaise ?? null;
  const partsCostPaise = repairCase?.partsCostPaise ?? null;
  const historicalCostPaise =
    repairCase?.historicalCostPaise ?? match?.historicalCostPaise ?? null;
  const beforeAfterFindings = repairCase?.beforeAfterFindings ?? null;
  const qcOutcome: RepairCaseQcOutcome | null = repairCase?.qcOutcome ?? null;
  const technicianRef = repairCase?.technicianRef ?? match?.technicianRef ?? null;
  const followUpStatus: RepairCaseFollowUpStatus | null =
    repairCase?.followUpStatus ?? match?.followUpStatus ?? null;
  const timeline: RepairCaseTimelineEvent[] = repairCase?.timeline ?? [];
  const matchExplanation: RepairCaseMatchExplanation | null = match?.matchExplanation ?? null;
  const qualityStatus = repairCase?.qualityStatus ?? match?.qualityStatus ?? 'QC_PASSED';
  const repeatComplaint = repairCase?.repeatComplaint ?? match?.repeatComplaint ?? false;
  const completedAt = repairCase?.completedAt ?? match?.completedAt ?? '';
  const provenance = repairCase?.provenance ?? match?.provenance ?? '';
  const sourceJobId = repairCase?.sourceJobId ?? match?.sourceJobId ?? null;
  const embeddingInfo = repairCase?.embeddingMetadata
    ? {
        modelId: repairCase.embeddingMetadata.modelId,
        dimensions: repairCase.embeddingMetadata.dimensions,
        strategyVersion: repairCase.embeddingMetadata.strategyVersion ?? 'v1',
        textHash: repairCase.embeddingMetadata.textHash,
      }
    : match
      ? {
          modelId: match.embeddingInfo.modelId,
          dimensions: match.embeddingInfo.dimensions,
          strategyVersion: match.embeddingInfo.strategyVersion ?? 'v2-structured-context',
          textHash: match.embeddingInfo.textHash,
        }
      : null;

  return (
    <div className="space-y-4">
      {/* Structured 5-Tab Bar — crisp single line labels */}
      <div
        role="tablist"
        aria-label="Historical repair case sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-[#DCE4EE] pb-2"
      >
        {EXPLORER_TABS.map((tabItem) => {
          const active = activeTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tabItem.id)}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#155EEF] text-white'
                  : 'text-[#334155] hover:bg-slate-100 hover:text-[#0F172A]'
              }`}
            >
              {tabItem.label}
            </button>
          );
        })}
        {loading && (
          <span className="ml-auto text-[11px] font-mono text-[#334155] shrink-0">
            Syncing record...
          </span>
        )}
      </div>

      {/* TAB 1: CASE OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Why This Case Matched (only shown in active similarity lookup) */}
          {matchExplanation && match && (
            <div className="rounded-xl border border-blue-200 bg-[#EAF1FF]/60 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                  <Info className="w-4 h-4 text-[#155EEF] shrink-0" aria-hidden="true" />
                  <span>Why This Case Matched</span>
                </div>
                <span className="font-mono tabular-nums text-[12px] font-semibold text-[#155EEF]">
                  Cosine Similarity {match.similarityScore.toFixed(4)}
                </span>
              </div>
              <ul className="space-y-1 text-[12px] text-[#0F172A]">
                {matchExplanation.reasons.map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-[#155EEF] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-blue-200/80 text-[11px] text-[#334155]">
                <div>
                  <span className="font-medium text-[#0F172A]">Vehicle Spec:</span>{' '}
                  {matchExplanation.vehicleCompatibilitySummary} (Δ {matchExplanation.yearDelta}y)
                </div>
                <div>
                  <span className="font-medium text-[#0F172A]">Overlapping Terms:</span>{' '}
                  {matchExplanation.matchedSymptomTerms.length > 0
                    ? matchExplanation.matchedSymptomTerms.join(', ')
                    : 'Semantic paraphrase proximity'}
                </div>
                <div>
                  <span className="font-medium text-[#0F172A]">Matched DTCs:</span>{' '}
                  <span className="font-mono">
                    {matchedDtc.length > 0 ? matchedDtc.join(', ') : 'None'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Complaint & Confirmed Root Cause */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
            <div className="p-3.5 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#334155]">
                Recorded Customer Complaint
              </div>
              <div className="text-[14px] font-medium text-[#0F172A] mt-1">{complaint}</div>
              {occurrenceConditions && (
                <div className="text-[12px] text-[#334155] mt-1.5">
                  <span className="font-medium text-[#0F172A]">Conditions:</span>{' '}
                  {occurrenceConditions}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#334155]">
                Confirmed Historical Root Cause
              </div>
              <div className="text-[14px] font-semibold text-[#0F172A] mt-1">{rootCause}</div>
              <div className="text-[12px] text-[#334155] mt-1.5">
                <span className="font-medium text-[#0F172A]">Repair Summary:</span>{' '}
                {repairSummary}
              </div>
            </div>
          </div>

          {/* Compact Structured Case Context Grid */}
          <div className="rounded-xl border border-[#DCE4EE] overflow-hidden">
            <table className="w-full text-left border-collapse text-[12px]">
              <tbody className="divide-y divide-[#DCE4EE]">
                <tr>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155] w-1/4">
                    Affected System
                  </th>
                  <td className="py-2 px-3 text-[#0F172A] font-medium">
                    {affectedSystem ?? 'Not recorded'}
                  </td>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155] w-1/4">
                    Complaint Category
                  </th>
                  <td className="py-2 px-3 text-[#0F172A]">
                    {complaintCategory ?? 'Not recorded'}
                  </td>
                </tr>
                <tr>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155]">
                    Odometer Reading
                  </th>
                  <td className="py-2 px-3 font-mono tabular-nums text-[#0F172A]">
                    {formatNullableMetric(odometerKm, 'km')}
                  </td>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155]">
                    Symptom Duration
                  </th>
                  <td className="py-2 px-3 text-[#0F172A]">
                    {symptomDuration ?? 'Not recorded'}
                  </td>
                </tr>
                <tr>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155]">
                    Source Branch &amp; Origin
                  </th>
                  <td className="py-2 px-3 text-[#0F172A]">
                    {formatBranchName(branchId)} ·{' '}
                    {synthetic ? 'Synthetic Archive' : 'Verified Workshop Job'}
                  </td>
                  <th className="py-2 px-3 bg-[#F8FAFC] font-medium text-[#334155]">
                    Technician Ref &amp; Completed
                  </th>
                  <td className="py-2 px-3 font-mono tabular-nums text-[#0F172A]">
                    {technicianRef ?? 'Not recorded'} ·{' '}
                    {completedAt ? new Date(completedAt).toLocaleDateString() : 'Not recorded'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Ruled-Out Causes */}
          <div className="p-3.5 rounded-xl border border-[#DCE4EE] bg-white text-[12px]">
            <div className="font-semibold text-[#0F172A] mb-1">Ruled-Out Causes</div>
            {ruledOutCauses.length > 0 ? (
              <ul className="list-disc pl-5 space-y-0.5 text-[#334155]">
                {ruledOutCauses.map((cause, idx) => (
                  <li key={idx}>{cause}</li>
                ))}
              </ul>
            ) : (
              <div className="text-[#334155]">None recorded</div>
            )}
          </div>

          {/* Illustrative Subsystem Reference Diagram */}
          <SubsystemIllustrationCard
            affectedSystem={affectedSystem}
            complaintCategory={complaintCategory}
            complaint={complaint}
          />
        </div>
      )}

      {/* TAB 2: DIAGNOSTIC INVESTIGATION */}
      {activeTab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]">
            <div>
              <span className="font-medium text-[#334155]">Recorded DTCs:</span>{' '}
              <span className="font-mono font-semibold text-[#0F172A]">
                {dtcList.length > 0 ? dtcList.join(', ') : 'None recorded'}
              </span>
            </div>
            <div>
              <span className="font-medium text-[#334155]">Vehicle Spec:</span>{' '}
              <span className="font-mono text-[#0F172A]">
                {vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.engineVariant}
              </span>
            </div>
          </div>

          {diagnosticInvestigations.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-[#DCE4EE]">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[#DCE4EE] bg-[#F8FAFC] text-[#334155]">
                    <th className="py-2.5 px-3 font-medium">Diagnostic Check / Test</th>
                    <th className="py-2.5 px-3 font-medium">Observed Result</th>
                    <th className="py-2.5 px-3 font-medium">Measured Reading</th>
                    <th className="py-2.5 px-3 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE4EE]">
                  {diagnosticInvestigations.map((inv, idx) => (
                    <tr key={idx} className="align-top">
                      <td className="py-2.5 px-3 font-medium text-[#0F172A]">{inv.testName}</td>
                      <td className="py-2.5 px-3 text-[#334155]">{inv.observedResult}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                        {inv.measuredValue
                          ? `${inv.measuredValue}${inv.unit ? ` ${inv.unit}` : ''}`
                          : 'Not recorded'}
                      </td>
                      <td className="py-2.5 px-3 text-[#334155]">
                        {inv.notes ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-2 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <FileSearch className="w-4 h-4 text-[#155EEF]" aria-hidden="true" />
                <span>Tests Performed</span>
              </div>
              {testsPerformed.length > 0 ? (
                <ul className="list-disc pl-5 space-y-1 text-[#334155]">
                  {testsPerformed.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[#334155]">No detailed diagnostic test log recorded.</p>
              )}
            </div>
          )}

          {testsPerformed.length > 0 && diagnosticInvestigations.length > 0 && (
            <TechnicalDetails summary={`Summary test list (${testsPerformed.length})`}>
              <ul className="list-disc pl-5 space-y-1 text-[12px] text-[#334155]">
                {testsPerformed.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </TechnicalDetails>
          )}
        </div>
      )}

      {/* TAB 3: REPAIR & PARTS */}
      {activeTab === 'repair_parts' && (
        <div className="space-y-4">
          {/* Labour Duration & Cost Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
            <div className="p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[#334155]">Actual Labour</div>
              <div className="font-mono tabular-nums font-semibold text-[#0F172A] mt-0.5">
                {formatNullableMetric(actualLabourMinutes, 'min')}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[#334155]">Labour Cost</div>
              <div className="font-mono tabular-nums font-semibold text-[#0F172A] mt-0.5">
                {formatNullableCost(labourCostPaise)}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[#334155]">Parts Cost</div>
              <div className="font-mono tabular-nums font-semibold text-[#0F172A] mt-0.5">
                {formatNullableCost(partsCostPaise)}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC]">
              <div className="text-[#334155]">Total Historical Cost</div>
              <div className="font-mono tabular-nums font-semibold text-[#155EEF] mt-0.5">
                {formatNullableCost(historicalCostPaise)}
              </div>
            </div>
          </div>

          {/* Tasks Executed Table */}
          <div className="space-y-1.5">
            <h4 className="text-[12px] font-semibold text-[#0F172A]">Repair Tasks Executed</h4>
            {tasksPerformed.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-[#DCE4EE]">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] bg-[#F8FAFC] text-[#334155]">
                      <th className="py-2 px-3 font-medium">Repair Type</th>
                      <th className="py-2 px-3 font-medium">Task Description</th>
                      <th className="py-2 px-3 font-medium">Actual Work Recorded</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {tasksPerformed.map((t, idx) => (
                      <tr key={idx} className="align-top">
                        <td className="py-2 px-3 font-mono text-[#334155] whitespace-nowrap">
                          {formatServiceTypeLabel(t.repairType)}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0F172A]">{t.description}</td>
                        <td className="py-2 px-3 text-[#334155]">
                          {t.actualWork ?? 'Not recorded'}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#15803D] whitespace-nowrap">
                          {t.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-3 rounded-lg border border-[#DCE4EE] text-[12px] text-[#334155]">
                {repairSummary}
              </div>
            )}
          </div>

          {/* Parts Consumed Table */}
          <div className="space-y-1.5">
            <h4 className="text-[12px] font-semibold text-[#0F172A]">
              Spare Parts &amp; Consumables Used
            </h4>
            {partsConsumed.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-[#DCE4EE]">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] bg-[#F8FAFC] text-[#334155]">
                      <th className="py-2 px-3 font-medium">SKU</th>
                      <th className="py-2 px-3 font-medium">Part Description</th>
                      <th className="py-2 px-3 font-medium text-right">Qty</th>
                      <th className="py-2 px-3 font-medium">Identifier / Batch</th>
                      <th className="py-2 px-3 font-medium text-right">Unit Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {partsConsumed.map((p, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-mono text-[#334155] whitespace-nowrap">
                          {p.sku ?? 'N/A'}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0F172A]">
                          {p.description}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-right text-[#0F172A]">
                          {p.qty}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#334155] whitespace-nowrap">
                          {p.identifier ?? 'Not recorded'}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-right text-[#0F172A] whitespace-nowrap">
                          {formatNullableCost(p.unitPricePaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-3 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] text-[12px] text-[#334155]">
                No spare parts or consumables required for this repair.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: QC & OUTCOME */}
      {activeTab === 'qc_outcome' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                <ShieldCheck className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
                <span>Independent QC &amp; Verification Outcome</span>
              </div>
              <StatusBadge
                label={
                  repeatComplaint
                    ? 'UNDER_REVIEW (Repeat Flagged)'
                    : qcOutcome?.decision ?? qualityStatus
                }
                tone={qualityTone(qualityStatus, repeatComplaint)}
              />
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
              <div>
                <dt className="text-[#334155]">Reviewer Role</dt>
                <dd className="font-mono font-medium text-[#0F172A] mt-0.5">
                  {qcOutcome?.reviewerRole ?? 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Physical Inspection</dt>
                <dd className="font-medium text-[#0F172A] mt-0.5">
                  {qcOutcome
                    ? qcOutcome.physicalInspectionConfirmed
                      ? 'Confirmed by QC'
                      : 'Not confirmed'
                    : 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Rework Cycles</dt>
                <dd className="font-mono tabular-nums font-medium text-[#0F172A] mt-0.5">
                  {qcOutcome?.reworkCount ?? 0}
                </dd>
              </div>
            </dl>

            {(beforeAfterFindings || qcOutcome?.beforeAfterFindings) && (
              <div className="p-3 rounded-lg bg-white border border-[#DCE4EE] text-[12px]">
                <div className="font-semibold text-[#0F172A] mb-0.5">
                  Before / After Findings
                </div>
                <div className="text-[#334155]">
                  {beforeAfterFindings ?? qcOutcome?.beforeAfterFindings}
                </div>
              </div>
            )}

            {qcOutcome?.notes && (
              <div className="text-[12px] text-[#334155]">
                <span className="font-medium text-[#0F172A]">QC Sign-Off Notes:</span>{' '}
                {qcOutcome.notes}
              </div>
            )}
          </div>

          {/* Evidence Summary */}
          {qcOutcome?.evidenceSummary && qcOutcome.evidenceSummary.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0F172A]">
                <ClipboardCheck className="w-4 h-4 text-[#155EEF]" aria-hidden="true" />
                <span>Verified Evidence Summary</span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-[#DCE4EE]">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] bg-[#F8FAFC] text-[#334155]">
                      <th className="py-2 px-3 font-medium">Proof Type</th>
                      <th className="py-2 px-3 font-medium">Requirement</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium">Verification Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {qcOutcome.evidenceSummary.map((ev: RepairCaseEvidenceSummary, idx: number) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-mono text-[#334155] whitespace-nowrap">
                          {ev.requirementType}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0F172A]">{ev.label}</td>
                        <td
                          className={`py-2 px-3 font-mono font-semibold whitespace-nowrap ${
                            ev.validationStatus === 'PASSED'
                              ? 'text-[#15803D]'
                              : ev.validationStatus === 'FAILED'
                                ? 'text-[#B91C1C]'
                                : 'text-[#334155]'
                          }`}
                        >
                          {ev.validationStatus}
                        </td>
                        <td className="py-2 px-3 text-[#334155]">{ev.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Rework History (Expandable when present) */}
          {qcOutcome && qcOutcome.reworkHistory && qcOutcome.reworkHistory.length > 0 && (
            <TechnicalDetails summary={`Rework History (${qcOutcome.reworkHistory.length})`}>
              <ul className="list-disc pl-5 space-y-1 text-[12px] text-[#334155]">
                {qcOutcome.reworkHistory.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </TechnicalDetails>
          )}

          {/* Post-Delivery Follow-Up Status */}
          <div className="p-3.5 rounded-xl border border-[#DCE4EE] bg-white text-[12px] space-y-1.5">
            <div className="font-semibold text-[#0F172A]">
              Post-Delivery Follow-Up &amp; Repeat Complaint Check
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[#334155]">
              <div>
                <span className="font-medium text-[#0F172A]">Status:</span>{' '}
                <span className="font-mono">
                  {followUpStatus?.status ?? (repeatComplaint ? 'CONFIRMED_REPEAT' : 'NONE')}
                </span>
              </div>
              <div>
                <span className="font-medium text-[#0F172A]">Follow-Up Date:</span>{' '}
                <span className="font-mono tabular-nums">
                  {followUpStatus?.followUpDate ?? 'Not recorded'}
                </span>
              </div>
              <div>
                <span className="font-medium text-[#0F172A]">Repeat Flag:</span>{' '}
                <span className={repeatComplaint ? 'font-semibold text-[#B45309]' : ''}>
                  {repeatComplaint ? 'YES (Excluded)' : 'NO'}
                </span>
              </div>
            </div>
            {followUpStatus?.repeatFlagReason && (
              <div className="text-[#B45309] pt-1">
                Exclusion Reason: {followUpStatus.repeatFlagReason}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CASE TIMELINE & PROVENANCE */}
      {activeTab === 'timeline' && (
        <div className="space-y-4">
          {timeline.length > 0 ? (
            <div className="rounded-xl border border-[#DCE4EE] bg-white p-4">
              <ol className="space-y-3 border-l-2 border-[#DCE4EE] ml-2 pl-4">
                {timeline.map((ev, idx) => (
                  <li key={idx} className="relative text-[12px]">
                    <span
                      className="w-2.5 h-2.5 rounded-full bg-[#155EEF] absolute -left-[22px] top-1 ring-2 ring-white"
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">{ev.label}</span>
                      <span className="font-mono tabular-nums text-[11px] text-[#334155]">
                        {new Date(ev.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[#334155] mt-0.5">
                      <span className="font-mono text-[11px]">{ev.stage}</span>
                      {ev.actorRef ? ` · ${ev.actorRef}` : ''}
                      {ev.detail ? ` — ${ev.detail}` : ''}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] flex items-center gap-2 text-[12px] text-[#334155]">
              <CalendarClock className="w-4 h-4 text-[#155EEF]" aria-hidden="true" />
              <span>
                Completed on{' '}
                {completedAt ? new Date(completedAt).toLocaleString() : 'Not recorded'}. No intermediate milestones recorded.
              </span>
            </div>
          )}

          <TechnicalDetails summary="Provenance & BGE Embedding Vector Metadata">
            <div className="space-y-1.5 text-[12px] font-mono text-[#334155]">
              <div>
                Record Origin: {source} ({synthetic ? 'Synthetic Demo Scenario' : 'Actual Workshop Record'}) · Customer PII Excluded
              </div>
              <div>
                Provenance: {provenance || 'Fictional workshop scenario'}
              </div>
              <div>
                Source Job ID: {sourceJobId ?? 'Seed Archive'} · Quality: {qualityStatus}
              </div>
              <div>
                Embedding:{' '}
                {embeddingInfo
                  ? `${embeddingInfo.modelId} (${embeddingInfo.dimensions}d · ${embeddingInfo.strategyVersion}) · textHash ${embeddingInfo.textHash.slice(0, 12)}`
                  : 'Not indexed'}
              </div>
            </div>
          </TechnicalDetails>
        </div>
      )}
    </div>
  );
}
