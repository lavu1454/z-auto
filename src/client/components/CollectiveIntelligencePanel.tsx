import { useState, type FormEvent } from 'react';
import { BrainCircuit, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { RepairCaseExplorer } from './RepairCaseExplorer';
import { RepeatComparisonPanel } from './RepeatComparisonPanel';
import {
  WorkshopCustomFieldsForm,
  type CustomFieldDraftState,
} from './WorkshopCustomFieldsForm';
import type { JobUpdateMeta } from './EvidenceAndQcPanel';
import {
  InlineAlert,
  SectionCard,
  StatusBadge,
} from '../ui/components';
import {
  formatBranchName,
  formatServiceTypeLabel,
  isRoutineServiceType,
} from '../ui/labels';
import type {
  DemoAccountSummary,
  EvidenceProgressSummary,
  JobCard,
  JobDetailResponse,
  JobTab,
  PublicUser,
  QcReview,
  RepairCase,
  RepairTask,
  SimilarCaseMatch,
  SimilarCasesSearchResponse,
  Vehicle,
} from '../../shared/types';

export interface DraftDiagnosticTest {
  id?: string;
  testName: string;
  observedResult: string;
  measuredValue?: string;
  unit?: string;
  notes?: string;
}

interface CollectiveIntelligencePanelProps {
  job: JobCard;
  vehicle: Vehicle;
  user: PublicUser;
  demoMode: boolean;
  demoAccounts: DemoAccountSummary[];
  switchingRole: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  canEditDiagnosis: boolean;
  busy: boolean;
  dtcText: string;
  onDtcTextChange: (value: string) => void;
  affectedSystem: string;
  onAffectedSystemChange: (value: string) => void;
  structuredSymptomsText: string;
  onStructuredSymptomsTextChange: (value: string) => void;
  symptomConditions: string;
  onSymptomConditionsChange: (value: string) => void;
  diagnosticTests: DraftDiagnosticTest[];
  onDiagnosticTestsChange: (tests: DraftDiagnosticTest[]) => void;
  ruledOutCausesText: string;
  onRuledOutCausesTextChange: (value: string) => void;
  actualCause: string;
  onActualCauseChange: (value: string) => void;
  diagnosisText: string;
  onDiagnosisTextChange: (value: string) => void;
  onSaveDiagnosis: (e: FormEvent) => Promise<void>;
  simLoading: boolean;
  simError: string | null;
  simResult: SimilarCasesSearchResponse | null;
  selectedMatchId: string | null;
  selectedCaseDetail: RepairCase | null;
  detailFetchLoading: boolean;
  onFindSimilarCases: () => Promise<void>;
  onSelectSimilarCase: (match: SimilarCaseMatch) => Promise<void>;
  currentTasks?: RepairTask[];
  currentEvidenceProgress?: EvidenceProgressSummary;
  currentQcReviews?: QcReview[];
  onJobUpdated?: (updated: JobDetailResponse, notice: string, meta?: JobUpdateMeta) => void;
  customDiagValues?: Record<string, CustomFieldDraftState>;
  onCustomDiagValueChange?: (fieldId: string, next: CustomFieldDraftState) => void;
  customDiagErrors?: Record<string, string>;
}

export function CollectiveIntelligencePanel({
  job,
  vehicle,
  user,
  demoMode,
  demoAccounts,
  switchingRole,
  onSwitchDemoRole,
  canEditDiagnosis,
  busy,
  dtcText,
  onDtcTextChange,
  affectedSystem,
  onAffectedSystemChange,
  structuredSymptomsText,
  onStructuredSymptomsTextChange,
  symptomConditions,
  onSymptomConditionsChange,
  diagnosticTests,
  onDiagnosticTestsChange,
  ruledOutCausesText,
  onRuledOutCausesTextChange,
  actualCause,
  onActualCauseChange,
  diagnosisText,
  onDiagnosisTextChange,
  onSaveDiagnosis,
  simLoading,
  simError,
  simResult,
  selectedMatchId,
  selectedCaseDetail,
  detailFetchLoading,
  onFindSimilarCases,
  onSelectSimilarCase,
  currentTasks = [],
  currentEvidenceProgress,
  currentQcReviews = [],
  onJobUpdated,
  customDiagValues = {},
  onCustomDiagValueChange,
  customDiagErrors = {},
}: CollectiveIntelligencePanelProps) {
  const routineMode = isRoutineServiceType(job.serviceType);
  const hasExistingFaultFields = Boolean(
    job.dtc.length > 0 ||
      job.affectedSystem ||
      job.symptomConditions ||
      (job.structuredSymptoms && job.structuredSymptoms.length > 0) ||
      (job.diagnosticTests && job.diagnosticTests.length > 0) ||
      (job.ruledOutCauses && job.ruledOutCauses.length > 0),
  );
  const [showFaultDetails, setShowFaultDetails] = useState(
    !routineMode || hasExistingFaultFields,
  );

  const activeMatch =
    simResult && simResult.matches.length > 0
      ? simResult.matches.find((m) => m.caseId === selectedMatchId) ?? simResult.matches[0]
      : null;

  const activeDetail =
    activeMatch && selectedCaseDetail && selectedCaseDetail.id === activeMatch.caseId
      ? selectedCaseDetail
      : null;

  return (
    <div className="space-y-6">
      {job.repeatOfJobId && currentEvidenceProgress && (
        <RepeatComparisonPanel
          job={job}
          currentTasks={currentTasks}
          currentEvidenceProgress={currentEvidenceProgress}
          currentQcReviews={currentQcReviews}
          user={user}
          demoMode={demoMode}
          demoAccounts={demoAccounts}
          switchingRole={switchingRole}
          onSwitchDemoRole={onSwitchDemoRole}
          onJobUpdated={onJobUpdated}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT PANEL: Compact Vehicle Context + Complaint + Ranked Historical Matches (<= 3) */}
      <div className="lg:col-span-4 space-y-4">
        <SectionCard
          title="Collective Repair Intelligence"
          subtitle="QC-passed cross-branch semantic lookup"
          headerRight={
            <div className="w-9 h-9 rounded-lg bg-[#EAF1FF] text-[#155EEF] flex items-center justify-center">
              <BrainCircuit className="w-5 h-5" aria-hidden="true" />
            </div>
          }
        >
          <div className="space-y-3.5">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px] pb-3.5 border-b border-[#DCE4EE]">
              <div>
                <dt className="text-[#334155]">Vehicle</dt>
                <dd className="font-semibold text-[#0F172A] mt-0.5">
                  {vehicle.year} {vehicle.make} {vehicle.model}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Engine &amp; Fuel</dt>
                <dd className="font-medium text-[#0F172A] mt-0.5">
                  {vehicle.engineVariant} · {vehicle.fuel}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Service Type</dt>
                <dd className="font-medium text-[#155EEF] mt-0.5">
                  {job.serviceType ? formatServiceTypeLabel(job.serviceType) : 'Standard Repair'}
                </dd>
              </div>
              <div>
                <dt className="text-[#334155]">Recorded DTCs</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">
                  {job.dtc.length > 0 ? job.dtc.join(', ') : 'None'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[#334155]">Complaint</dt>
                <dd className="text-[13px] font-medium text-[#0F172A] mt-0.5">
                  {job.complaint}
                </dd>
                {(job.symptomDuration || job.affectedSystem) && (
                  <dd className="text-[11px] text-[#334155] mt-1">
                    {job.affectedSystem ? `System: ${job.affectedSystem}` : ''}
                    {job.affectedSystem && job.symptomDuration ? ' · ' : ''}
                    {job.symptomDuration ? `Duration: ${job.symptomDuration}` : ''}
                  </dd>
                )}
              </div>
            </dl>

            {canEditDiagnosis ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={simLoading || busy}
                  onClick={() => void onFindSimilarCases()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {simLoading ? (
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {simLoading ? 'Searching Verified Cases...' : 'Find Similar Repair Cases'}
                  </span>
                </button>
                <p className="text-[11px] text-[#334155]">
                  Matches by vehicle spec (±2y) and BGE cosine proximity — not diagnostic probability.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-[12px] text-[#334155]">
                  Semantic repair lookup is restricted to Service Advisor, Technician, or Manager roles.
                </p>
                <ContextualRoleSwitchBar
                  demoMode={demoMode}
                  user={user}
                  demoAccounts={demoAccounts}
                  allowedRoles={['TECHNICIAN', 'ADVISOR', 'MANAGER']}
                  branchId={job.branchId}
                  targetJobTab="diagnosis"
                  switchingRole={switchingRole}
                  onSwitchDemoRole={onSwitchDemoRole}
                />
              </div>
            )}

            {simError && (
              <div className="space-y-2">
                <InlineAlert tone="error" title="Semantic Retrieval Unavailable">
                  {simError}
                </InlineAlert>
                {canEditDiagnosis && (
                  <button
                    type="button"
                    disabled={simLoading}
                    onClick={() => void onFindSimilarCases()}
                    className="px-3.5 min-h-[36px] text-[12px] font-medium text-[#B91C1C] bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg whitespace-nowrap"
                  >
                    Retry Search
                  </button>
                )}
              </div>
            )}
          </div>
        </SectionCard>

        {simLoading && (
          <div className="bg-white border border-[#DCE4EE] rounded-xl p-4 text-[12px] text-[#334155]">
            Generating 384d structured query embedding and ranking QC-passed cases...
          </div>
        )}

        {!simLoading && simResult && (
          <div className="space-y-2.5">
            <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#334155]">
              <span>
                <span className="font-semibold tabular-nums text-[#0F172A]">
                  {simResult.vehicleCompatibleCases}
                </span>{' '}
                compatible /{' '}
                <span className="tabular-nums">{simResult.eligibleTenantCases}</span> eligible (
                {simResult.excludedNonEligibleCount} excluded)
              </span>
              <span className="font-mono tabular-nums">
                Top {simResult.matches.length}/3 · &ge; {simResult.threshold.toFixed(2)}
              </span>
            </div>

            {simResult.matches.length === 0 ? (
              <SectionCard>
                <div className="space-y-1.5 text-[12px]">
                  <div className="font-semibold text-[#0F172A]">
                    No Matching Historical Cases Found
                  </div>
                  <p className="text-[#334155]">
                    {simResult.emptyReason ??
                      'No compatible QC-passed cases met the vehicle specification and similarity threshold.'}
                  </p>
                  <p className="text-[#334155]">
                    Proceed with independent inspection and diagnosis entry on the right.
                  </p>
                </div>
              </SectionCard>
            ) : (
              <div className="space-y-2.5">
                {simResult.matches.map((match) => {
                  const selected = activeMatch?.caseId === match.caseId;
                  return (
                    <button
                      key={match.caseId}
                      type="button"
                      onClick={() => void onSelectSimilarCase(match)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors space-y-1.5 ${
                        selected
                          ? 'bg-[#EAF1FF] border-[#155EEF] shadow-[0_1px_2px_rgba(21,94,239,0.08)]'
                          : 'bg-white border-[#DCE4EE] hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[12px] font-semibold text-[#0F172A]">
                            #{match.rank} · {match.caseId}
                          </span>
                          <StatusBadge label="QC Passed" tone="success" />
                        </div>
                        <span className="font-mono tabular-nums text-[12px] font-semibold text-[#155EEF] shrink-0">
                          {match.similarityScore.toFixed(4)}
                        </span>
                      </div>

                      <div className="text-[11px] text-[#334155]">
                        {match.vehicle.year} {match.vehicle.make} {match.vehicle.model} ·{' '}
                        {formatBranchName(match.branchId)} ·{' '}
                        {match.synthetic ? 'Synthetic Demo' : 'Workshop Job'}
                      </div>

                      <p className="text-[13px] font-medium text-[#0F172A] leading-snug">
                        {match.complaint}
                      </p>

                      <div className="text-[11px] text-[#334155] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#DCE4EE]/80">
                        <span className="truncate max-w-[190px]">
                          {match.affectedSystem ?? 'Semantic proximity'}
                        </span>
                        {match.matchedDtc.length > 0 && (
                          <span className="font-mono font-medium text-[#155EEF]">
                            DTC: {match.matchedDtc.join(', ')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT PANEL: 5-Tab Reference Case Explorer + Current Vehicle Diagnosis Form */}
      <div className="lg:col-span-8 space-y-5">
        {activeMatch && simResult ? (
          <SectionCard
            title={`Reference Case: ${activeMatch.caseId}`}
            subtitle={`${activeMatch.vehicle.year} ${activeMatch.vehicle.make} ${activeMatch.vehicle.model} (${activeMatch.vehicle.engineVariant}, ${activeMatch.vehicle.fuel}) · ${formatBranchName(activeMatch.branchId)}`}
            headerRight={
              <div className="text-right">
                <div className="font-mono tabular-nums text-[13px] font-semibold text-[#155EEF]">
                  Similarity {activeMatch.similarityScore.toFixed(4)}
                </div>
                <div className="text-[11px] text-[#334155]">Text proximity only</div>
              </div>
            }
          >
            <div className="space-y-4">
              <InlineAlert tone="warning" title="Advisory Historical Reference">
                {simResult.disclaimer}
              </InlineAlert>

              <RepairCaseExplorer
                key={activeMatch.caseId}
                match={activeMatch}
                repairCase={activeDetail}
                loading={detailFetchLoading}
              />
            </div>
          </SectionCard>
        ) : (
          <SectionCard
            title="Historical Case Reference Explorer"
            subtitle="Run a similarity lookup on the left to inspect up to 3 compatible QC-passed repairs"
          >
            <p className="text-[13px] text-[#334155] leading-relaxed">
              Collective Repair Intelligence evaluates QC-passed, non-repeat repairs within ±2 model years of this{' '}
              <span className="font-medium text-[#0F172A]">
                {vehicle.year} {vehicle.make} {vehicle.model} ({vehicle.engineVariant})
              </span>{' '}
              using <span className="font-mono text-[#0F172A]">Xenova/bge-small-en-v1.5</span> structured embeddings. Select a matched case to inspect diagnostic investigations, parts consumed, QC verification outcome, and timeline.
            </p>
          </SectionCard>
        )}

        {/* Current Vehicle Technician Diagnosis Form — preserved cleanly */}
        <SectionCard
          title="Current Vehicle Investigation & Diagnosis"
          subtitle="Record independent findings, structured symptoms, diagnostic test measurements, and confirmed cause"
          headerRight={
            <button
              type="button"
              onClick={() => setShowFaultDetails((prev) => !prev)}
              className="text-[12px] font-medium text-[#155EEF] hover:underline whitespace-nowrap"
            >
              {showFaultDetails
                ? 'Hide Fault & Test Fields'
                : 'Expand Fault & Diagnostic Tests (Optional)'}
            </button>
          }
        >
          <form onSubmit={onSaveDiagnosis} className="space-y-4">
            {routineMode && !showFaultDetails && (
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[12px] text-[#334155]">
                Routine servicing / inspection mode: DTCs, fault symptom conditions, and
                diagnostic measurements are optional and collapsed. Record your servicing
                observations below.
              </div>
            )}

            {showFaultDetails && (
              <div className="space-y-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="job-affected-system"
                      className="block text-[12px] font-medium text-[#334155] mb-1"
                    >
                      Affected System (Optional)
                    </label>
                    <input
                      id="job-affected-system"
                      type="text"
                      disabled={!canEditDiagnosis || busy}
                      value={affectedSystem}
                      onChange={(e) => onAffectedSystemChange(e.target.value)}
                      placeholder="e.g. HVAC / Cooling, Braking, Engine"
                      className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="job-dtc-input"
                      className="block text-[12px] font-medium text-[#334155] mb-1"
                    >
                      Diagnostic Trouble Codes (comma-separated, optional)
                    </label>
                    <input
                      id="job-dtc-input"
                      type="text"
                      disabled={!canEditDiagnosis || busy}
                      value={dtcText}
                      onChange={(e) => onDtcTextChange(e.target.value)}
                      placeholder="e.g. P0532, B1204"
                      className="w-full px-3 min-h-[38px] text-[13px] font-mono bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="job-structured-symptoms"
                      className="block text-[12px] font-medium text-[#334155] mb-1"
                    >
                      Structured Symptoms (comma-separated, optional)
                    </label>
                    <input
                      id="job-structured-symptoms"
                      type="text"
                      disabled={!canEditDiagnosis || busy}
                      value={structuredSymptomsText}
                      onChange={(e) => onStructuredSymptomsTextChange(e.target.value)}
                      placeholder="e.g. warm cabin air, compressor clutch short cycling"
                      className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="job-symptom-conditions"
                      className="block text-[12px] font-medium text-[#334155] mb-1"
                    >
                      Conditions Where Symptoms Occur (Optional)
                    </label>
                    <input
                      id="job-symptom-conditions"
                      type="text"
                      disabled={!canEditDiagnosis || busy}
                      value={symptomConditions}
                      onChange={(e) => onSymptomConditionsChange(e.target.value)}
                      placeholder="e.g. idling in traffic, afternoon heat"
                      className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-1 border-t border-[#DCE4EE]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#0F172A]">
                      Diagnostic Tests &amp; Measured Readings (Optional)
                    </span>
                    {canEditDiagnosis && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onDiagnosticTestsChange([
                            ...diagnosticTests,
                            { testName: '', observedResult: '', measuredValue: '', unit: '', notes: '' },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 rounded-md"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add Test</span>
                      </button>
                    )}
                  </div>

                  {diagnosticTests.length === 0 ? (
                    <p className="text-[12px] text-[#334155]">
                      No diagnostic tests logged yet. Click &ldquo;Add Test&rdquo; to record a pressure, electrical, or visual test result.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {diagnosticTests.map((dt, idx) => (
                        <div
                          key={dt.id ?? idx}
                          className="p-3 rounded-lg bg-white border border-[#DCE4EE] space-y-2"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <input
                              type="text"
                              disabled={!canEditDiagnosis || busy}
                              value={dt.testName}
                              onChange={(e) =>
                                onDiagnosticTestsChange(
                                  diagnosticTests.map((row, i) =>
                                    i === idx ? { ...row, testName: e.target.value } : row,
                                  ),
                                )
                              }
                              placeholder="Test name (e.g. Manifold Pressure)"
                              className="sm:col-span-4 px-2.5 py-1.5 text-[12px] border border-[#DCE4EE] rounded"
                            />
                            <input
                              type="text"
                              disabled={!canEditDiagnosis || busy}
                              value={dt.observedResult}
                              onChange={(e) =>
                                onDiagnosticTestsChange(
                                  diagnosticTests.map((row, i) =>
                                    i === idx ? { ...row, observedResult: e.target.value } : row,
                                  ),
                                )
                              }
                              placeholder="Observed result (e.g. Low static pressure)"
                              className="sm:col-span-4 px-2.5 py-1.5 text-[12px] border border-[#DCE4EE] rounded"
                            />
                            <input
                              type="text"
                              disabled={!canEditDiagnosis || busy}
                              value={dt.measuredValue ?? ''}
                              onChange={(e) =>
                                onDiagnosticTestsChange(
                                  diagnosticTests.map((row, i) =>
                                    i === idx ? { ...row, measuredValue: e.target.value } : row,
                                  ),
                                )
                              }
                              placeholder="Value"
                              className="sm:col-span-2 px-2.5 py-1.5 text-[12px] font-mono border border-[#DCE4EE] rounded"
                            />
                            <div className="sm:col-span-2 flex items-center gap-1">
                              <input
                                type="text"
                                disabled={!canEditDiagnosis || busy}
                                value={dt.unit ?? ''}
                                onChange={(e) =>
                                  onDiagnosticTestsChange(
                                    diagnosticTests.map((row, i) =>
                                      i === idx ? { ...row, unit: e.target.value } : row,
                                    ),
                                  )
                                }
                                placeholder="Unit"
                                className="w-full px-2 py-1.5 text-[12px] font-mono border border-[#DCE4EE] rounded"
                              />
                              {canEditDiagnosis && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    onDiagnosticTestsChange(
                                      diagnosticTests.filter((_, i) => i !== idx),
                                    )
                                  }
                                  className="p-1 text-slate-400 hover:text-[#B91C1C]"
                                  aria-label="Remove diagnostic test"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <input
                            type="text"
                            disabled={!canEditDiagnosis || busy}
                            value={dt.notes ?? ''}
                            onChange={(e) =>
                              onDiagnosticTestsChange(
                                diagnosticTests.map((row, i) =>
                                  i === idx ? { ...row, notes: e.target.value } : row,
                                ),
                              )
                            }
                            placeholder="Optional test note (e.g. UV dye trace found at suction O-ring)"
                            className="w-full px-2.5 py-1.5 text-[12px] border border-[#DCE4EE] rounded"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="job-ruled-out"
                    className="block text-[12px] font-medium text-[#334155] mb-1"
                  >
                    Ruled-Out Causes (comma-separated, optional)
                  </label>
                  <input
                    id="job-ruled-out"
                    type="text"
                    disabled={!canEditDiagnosis || busy}
                    value={ruledOutCausesText}
                    onChange={(e) => onRuledOutCausesTextChange(e.target.value)}
                    placeholder="e.g. Compressor relay fault, Blower motor resistor"
                    className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="job-diagnosis-notes"
                className="block text-[13px] font-medium text-[#334155] mb-1.5"
              >
                Technician Investigation &amp; Findings
              </label>
              <textarea
                id="job-diagnosis-notes"
                rows={3}
                disabled={!canEditDiagnosis || busy}
                value={diagnosisText}
                onChange={(e) => onDiagnosisTextChange(e.target.value)}
                placeholder="Inspect the vehicle independently and document measured findings..."
                className="w-full px-3.5 py-2.5 text-[14px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="job-actual-cause"
                className="block text-[13px] font-medium text-[#334155] mb-1.5"
              >
                Confirmed Root Cause (Optional)
              </label>
              <input
                id="job-actual-cause"
                type="text"
                disabled={!canEditDiagnosis || busy}
                value={actualCause}
                onChange={(e) => onActualCauseChange(e.target.value)}
                placeholder="e.g. Leaking compressor suction line O-ring seal"
                className="w-full px-3.5 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
              />
            </div>

            {onCustomDiagValueChange &&
              job.setupSnapshot?.fields.some((f) => f.active && f.section === 'DIAGNOSIS') && (
                <WorkshopCustomFieldsForm
                  section="DIAGNOSIS"
                  fields={job.setupSnapshot.fields}
                  values={customDiagValues}
                  onChangeValue={onCustomDiagValueChange}
                  fieldErrors={customDiagErrors}
                  disabled={!canEditDiagnosis || busy}
                  setupLabel={job.setupSeriesName ?? job.setupSnapshot.setupSeriesName}
                  setupVersionNumber={
                    job.setupVersionNumber ?? job.setupSnapshot.setupVersionNumber
                  }
                  jobId={job.id}
                  branchId={job.branchId}
                  serviceType={job.serviceType}
                  pinnedDropdownMasters={job.setupSnapshot.pinnedDropdownMasters}
                />
              )}

            {canEditDiagnosis && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  Save Diagnosis
                </button>
                <span className="text-[12px] text-[#334155]">
                  Historical cases are advisory only — confirm root cause physically.
                </span>
              </div>
            )}
          </form>
        </SectionCard>
      </div>
      </div>
    </div>
  );
}
