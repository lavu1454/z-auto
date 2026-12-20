import { useState } from 'react';
import { CalendarPlus, History, ChevronRight, ShieldCheck } from 'lucide-react';
import { formatPaise } from '../api';
import { SectionCard, StatusBadge } from '../ui/components';
import { RepairPassportModal } from './RepairPassportModal';
import {
  formatBranchName,
  formatRecurringStatusLabel,
  formatServiceTypeLabel,
  formatStageLabel,
  getStageTone,
} from '../ui/labels';
import type {
  FollowUpBookingPrefill,
  VehicleHistoryJobRecord,
} from '../../shared/types';

interface VehicleServiceHistoryPanelProps {
  registration: string;
  vehicleId?: string;
  customerId?: string;
  vehicleSummary?: string;
  records: VehicleHistoryJobRecord[];
  currentJobId?: string;
  title?: string;
  subtitle?: string;
  canCreateFollowUpBooking?: boolean;
  onStartFollowUpBooking?: (prefill: FollowUpBookingPrefill) => void;
  onOpenJob?: (jobId: string) => void;
}

export function VehicleServiceHistoryPanel({
  registration,
  vehicleId,
  customerId,
  vehicleSummary,
  records,
  currentJobId,
  title = 'Vehicle Service History',
  subtitle,
  canCreateFollowUpBooking = false,
  onStartFollowUpBooking,
  onOpenJob,
}: VehicleServiceHistoryPanelProps) {
  const [passportJobId, setPassportJobId] = useState<string | null>(null);
  const displayRecords = currentJobId
    ? records.filter((r) => r.jobId !== currentJobId)
    : records;

  return (
    <SectionCard
      title={title}
      subtitle={
        subtitle ??
        `${registration}${vehicleSummary ? ` · ${vehicleSummary}` : ''} — previous workshop visits, odometer readings, repairs, and follow-up outcomes`
      }
      headerRight={
        <div className="inline-flex items-center gap-2 text-[12px] font-mono text-[#334155]">
          <History className="w-4 h-4 text-[#155EEF]" aria-hidden="true" />
          <span>{displayRecords.length} record(s)</span>
        </div>
      }
    >
      {displayRecords.length === 0 ? (
        <p className="text-[13px] text-[#334155]">
          No previous service records found for vehicle{' '}
          <span className="font-mono font-medium text-[#0F172A]">{registration}</span>.
        </p>
      ) : (
        <div className="space-y-3">
          {displayRecords.map((rec, idx) => (
            <details
              key={rec.jobId}
              open={idx === 0}
              className="group rounded-xl border border-[#DCE4EE] bg-[#F8FAFC]"
            >
              <summary className="cursor-pointer select-none px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] list-none">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <ChevronRight
                    className="w-4 h-4 text-[#334155] transition-transform group-open:rotate-90 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {rec.displayNumber}
                  </span>
                  <StatusBadge
                    label={formatStageLabel(rec.stage)}
                    tone={getStageTone(rec.stage)}
                  />
                  {rec.serviceType && (
                    <span className="text-[12px] font-medium text-[#155EEF]">
                      {formatServiceTypeLabel(rec.serviceType)}
                    </span>
                  )}
                  <span className="text-[#334155] truncate max-w-md">{rec.complaint}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] text-[#334155] shrink-0">
                  {typeof rec.odometerKm === 'number' && (
                    <span>{rec.odometerKm.toLocaleString()} km</span>
                  )}
                  {rec.invoiceTotalPaise !== null && (
                    <span className="font-semibold text-[#0F172A]">
                      {formatPaise(rec.invoiceTotalPaise)}
                    </span>
                  )}
                  <span>
                    {new Date(rec.deliveredAt ?? rec.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </summary>

              <div className="px-4 pb-4 pt-3 border-t border-[#DCE4EE] space-y-3 text-[13px]">
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <dt className="text-[12px] text-[#334155]">Branch</dt>
                    <dd className="font-medium text-[#0F172A] mt-0.5">
                      {formatBranchName(rec.branchId)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[#334155]">Intake Odometer &amp; Fuel</dt>
                    <dd className="font-mono text-[#0F172A] mt-0.5">
                      {typeof rec.odometerKm === 'number'
                        ? `${rec.odometerKm.toLocaleString()} km`
                        : '—'}
                      {rec.fuelLevel ? ` · Fuel: ${rec.fuelLevel}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[#334155]">Affected System</dt>
                    <dd className="text-[#0F172A] mt-0.5">{rec.affectedSystem ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[#334155]">QC at Delivery</dt>
                    <dd className="text-[#0F172A] mt-0.5 font-medium">
                      {rec.qcDecisionAtDelivery === 'APPROVED'
                        ? 'Approved (Independent)'
                        : rec.qcDecisionAtDelivery === 'REJECTED'
                          ? 'Rejected / Rework'
                          : 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[#334155]">Follow-Up / Review Status</dt>
                    <dd className="font-mono text-[#0F172A] mt-0.5">
                      {rec.publishedCaseRepeatFlagged
                        ? `Repeat Flagged (${rec.publishedCaseId})`
                        : rec.latestFeedback?.recurringComplaintStatus
                          ? formatRecurringStatusLabel(rec.latestFeedback.recurringComplaintStatus)
                          : rec.publishedCaseId
                            ? `${rec.publishedCaseId} (${rec.publishedCaseQualityStatus ?? 'Verified'})`
                            : 'No follow-up recorded'}
                    </dd>
                  </div>
                </dl>

                {(rec.complaintDetails || rec.diagnosis || rec.actualCause || rec.repairSummary) && (
                  <div className="p-3 rounded-lg bg-white border border-[#DCE4EE] space-y-1.5">
                    {rec.complaintDetails && (
                      <div>
                        <span className="font-medium text-[#334155]">Complaint Details: </span>
                        <span className="text-[#0F172A]">{rec.complaintDetails}</span>
                      </div>
                    )}
                    {rec.diagnosis && (
                      <div>
                        <span className="font-medium text-[#334155]">Investigation / Diagnosis: </span>
                        <span className="text-[#0F172A]">{rec.diagnosis}</span>
                      </div>
                    )}
                    {rec.actualCause && (
                      <div>
                        <span className="font-medium text-[#334155]">Confirmed Cause: </span>
                        <span className="font-medium text-[#0F172A]">{rec.actualCause}</span>
                      </div>
                    )}
                    {rec.repairSummary && (
                      <div>
                        <span className="font-medium text-[#334155]">Repair Outcome Summary: </span>
                        <span className="text-[#0F172A]">{rec.repairSummary}</span>
                      </div>
                    )}
                  </div>
                )}

                {rec.diagnosticTests.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold text-[#334155]">
                      Diagnostic Tests Recorded
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {rec.diagnosticTests.map((t) => (
                        <div
                          key={t.id}
                          className="p-2.5 rounded-lg bg-white border border-[#DCE4EE] text-[12px]"
                        >
                          <div className="font-semibold text-[#0F172A]">{t.testName}</div>
                          <div className="text-[#334155]">
                            Result: {t.observedResult}
                            {t.measuredValue
                              ? ` (${t.measuredValue}${t.unit ? ` ${t.unit}` : ''})`
                              : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {rec.tasks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold text-[#334155]">
                      Tasks &amp; Parts Replaced
                    </div>
                    <div className="space-y-1.5">
                      {rec.tasks.map((t) => (
                        <div
                          key={t.id}
                          className="p-2.5 rounded-lg bg-white border border-[#DCE4EE] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                        >
                          <div>
                            <span className="font-semibold text-[#0F172A]">{t.description}</span>{' '}
                            <span className="font-mono text-[#334155]">({t.repairType})</span>
                            {t.actualWork && (
                              <div className="text-[#334155] mt-0.5">Work: {t.actualWork}</div>
                            )}
                          </div>
                          <div className="font-mono text-[#334155]">
                            {t.partsUsed.length > 0
                              ? t.partsUsed.map((p) => `${p.sku} ×${p.qty}`).join(', ')
                              : 'No parts'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(rec.deliveryOutcome || rec.serviceRecommendations.length > 0 || rec.latestFeedback) && (
                  <div className="p-3 rounded-lg bg-white border border-[#DCE4EE] space-y-1.5 text-[12px]">
                    {rec.deliveryOutcome && (
                      <div>
                        <span className="font-medium text-[#334155]">Delivery Outcome: </span>
                        <span className="text-[#0F172A]">{rec.deliveryOutcome}</span>
                      </div>
                    )}
                    {rec.serviceRecommendations.length > 0 && (
                      <div>
                        <span className="font-medium text-[#334155]">
                          Service Recommendations:{' '}
                        </span>
                        <span className="text-[#0F172A]">
                          {rec.serviceRecommendations.join('; ')}
                        </span>
                      </div>
                    )}
                    {rec.latestFeedback && (
                      <div>
                        <span className="font-medium text-[#334155]">Latest Follow-up: </span>
                        <span className="text-[#0F172A]">
                          {rec.latestFeedback.rating ? `${rec.latestFeedback.rating}/5 · ` : ''}
                          {rec.latestFeedback.comment} (
                          {formatRecurringStatusLabel(
                            rec.latestFeedback.recurringComplaintStatus,
                          )}
                          {rec.latestFeedback.followUpDate
                            ? ` · Next follow-up: ${rec.latestFeedback.followUpDate}`
                            : ''}
                          )
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    data-testid={`history-view-passport-${rec.jobId}`}
                    onClick={() => setPassportJobId(rec.jobId)}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {rec.isDelivered || ['DELIVERED', 'CLOSED'].includes(rec.stage)
                        ? 'View Repair Passport'
                        : 'View Progress Passport'}
                    </span>
                  </button>
                  {canCreateFollowUpBooking &&
                    onStartFollowUpBooking &&
                    vehicleId &&
                    customerId &&
                    (rec.isDelivered || ['DELIVERED', 'CLOSED'].includes(rec.stage)) && (
                      <button
                        type="button"
                        data-testid={`history-followup-booking-${rec.jobId}`}
                        onClick={() =>
                          onStartFollowUpBooking({
                            branchId: rec.branchId,
                            customerId,
                            vehicleId,
                            serviceType: rec.serviceType,
                            repeatOfJobId: rec.jobId,
                            previousJobDisplayNumber: rec.displayNumber,
                            previousJobDeliveredAt: rec.deliveredAt,
                            previousComplaint: rec.complaint,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-[#BFDBFE] rounded-lg whitespace-nowrap"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>New Follow-up Booking</span>
                      </button>
                    )}
                  {onOpenJob && (
                    <button
                      type="button"
                      onClick={() => onOpenJob(rec.jobId)}
                      className="text-[12px] font-medium text-[#155EEF] hover:underline"
                    >
                      Open Job Card {rec.displayNumber} →
                    </button>
                  )}
                </div>
              </div>
            </details>
          ))}
        </div>
      )}
      {passportJobId && (
        <RepairPassportModal
          jobId={passportJobId}
          onClose={() => setPassportJobId(null)}
          onOpenJob={onOpenJob}
          canCreateFollowUpBooking={canCreateFollowUpBooking}
          onStartFollowUpBooking={onStartFollowUpBooking}
        />
      )}
    </SectionCard>
  );
}
