import { useEffect, useState, type FormEvent } from 'react';
import { CalendarPlus, ArrowRight, CheckCircle2, Camera } from 'lucide-react';
import { api, ApiError } from '../api';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { WorkflowGuidanceCard } from './WorkflowGuidanceCard';
import {
  buildChecklistInputsFromDraft,
  buildFieldInputsFromDraft,
  formatCustomFieldDisplayValue,
  WorkshopCustomFieldsForm,
  type CustomChecklistDraftState,
  type CustomFieldDraftState,
} from './WorkshopCustomFieldsForm';
import { formatServiceTypeLabel, SERVICE_TYPE_OPTIONS } from '../ui/labels';
import type {
  Booking,
  Branch,
  Customer,
  DemoAccountSummary,
  FollowUpBookingPrefill,
  IntakeAttachment,
  IntakeChecklistItem,
  JobListItem,
  JobTab,
  PublicUser,
  Vehicle,
} from '../../shared/types';

const DEFAULT_INTAKE_CHECKLIST: IntakeChecklistItem[] = [
  { item: 'Exterior Body & Panels', status: 'OK', note: '' },
  { item: 'Tyres & Wheel Rims', status: 'OK', note: '' },
  { item: 'Battery & Warning Lights', status: 'OK', note: '' },
  { item: 'Cabin & AC Controls', status: 'OK', note: '' },
  { item: 'Under-hood Fluid Levels & Leaks', status: 'OK', note: '' },
];

export function ProtectedIntakeAttachment({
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
          err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to load attachment',
        );
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [bookingId, attachment.id]);

  if (errMsg) {
    return <span className="text-[11px] text-red-700 font-mono">{errMsg}</span>;
  }

  if (!objectUrl) {
    return (
      <div className="h-16 w-24 rounded border border-[#DCE4EE] bg-slate-100 flex items-center justify-center text-[10px] text-slate-500">
        Verifying...
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#DCE4EE] bg-white p-1.5 space-y-1 max-w-[140px]">
      <img
        src={objectUrl}
        alt={attachment.caption || attachment.originalFilename}
        className="h-20 w-full object-cover rounded border border-slate-200"
      />
      <div className="text-[10px] text-[#334155] truncate" title={attachment.caption || attachment.originalFilename}>
        {attachment.caption || attachment.originalFilename}
      </div>
    </div>
  );
}

interface BookingsViewProps {
  user: PublicUser;
  demoMode?: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  branches: Branch[];
  bookings: Booking[];
  customers: Customer[];
  vehicles: Vehicle[];
  jobs?: JobListItem[];
  followUpPrefill?: FollowUpBookingPrefill | null;
  onClearFollowUpPrefill?: () => void;
  onRefresh: () => void;
  onOpenJob: (jobId: string, initialTab?: JobTab) => void;
  onGoToCustomers: () => void;
}

export function BookingsView({
  user,
  demoMode = false,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  branches,
  bookings,
  customers,
  vehicles,
  jobs = [],
  followUpPrefill = null,
  onClearFollowUpPrefill,
  onRefresh,
  onOpenJob,
  onGoToCustomers,
}: BookingsViewProps) {
  const canCreateOrCheckIn = ['ADVISOR', 'MANAGER'].includes(user.role);
  const canInspect = ['ADVISOR', 'MANAGER', 'TECHNICIAN'].includes(user.role);

  const [selectedBranch, setSelectedBranch] = useState(
    branches[0]?.id ?? user.allowedBranchIds[0] ?? 'chennai',
  );
  const [customerId, setCustomerId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [serviceType, setServiceType] = useState('AC_SYSTEM_REPAIR');
  const [complaint, setComplaint] = useState('');
  const [complaintDetails, setComplaintDetails] = useState('');
  const [symptomDuration, setSymptomDuration] = useState('');
  const [walkIn, setWalkIn] = useState(false);
  const [appointmentAt, setAppointmentAt] = useState('');
  const [preferredDeliveryAt, setPreferredDeliveryAt] = useState('');
  const [showMoreBookingFields, setShowMoreBookingFields] = useState(false);
  const [repeatOfJobId, setRepeatOfJobId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bookingGuidance, setBookingGuidance] = useState<{
    stage: 'BOOKED' | 'CHECKED_IN' | 'INSPECTED';
    bookingId: string;
    vehicleLabel: string;
  } | null>(null);

  // Inspection inline state
  const [inspectingBookingId, setInspectingBookingId] = useState<string | null>(null);
  const [odometerKm, setOdometerKm] = useState('32500');
  const [fuelLevel, setFuelLevel] = useState('Half');
  const [existingCondition, setExistingCondition] = useState('GOOD');
  const [inspectNotes, setInspectNotes] = useState(
    'No external body damage noted; customer complaint recorded.',
  );
  const [damageNotes, setDamageNotes] = useState('');
  const [checklist, setChecklist] = useState<IntakeChecklistItem[]>(
    DEFAULT_INTAKE_CHECKLIST.map((c) => ({ ...c })),
  );
  const [attachmentCaption, setAttachmentCaption] = useState('');
  const [uploadingBookingId, setUploadingBookingId] = useState<string | null>(null);
  const [uploadingFieldId, setUploadingFieldId] = useState<string | null>(null);
  const [uploadedAttachmentsByBooking, setUploadedAttachmentsByBooking] = useState<
    Record<string, IntakeAttachment[]>
  >({});
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, CustomFieldDraftState>>({});
  const [customChecklistValues, setCustomChecklistValues] = useState<
    Record<string, CustomChecklistDraftState>
  >({});
  const [customFieldErrors, setCustomFieldErrors] = useState<Record<string, string>>({});
  const [customChecklistErrors, setCustomChecklistErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!followUpPrefill) return;
    setSelectedBranch(followUpPrefill.branchId);
    setCustomerId(followUpPrefill.customerId);
    setVehicleId(followUpPrefill.vehicleId);
    if (followUpPrefill.serviceType) {
      setServiceType(followUpPrefill.serviceType);
    }
    setRepeatOfJobId(followUpPrefill.repeatOfJobId);
    setComplaint('');
    setComplaintDetails('');
    setSymptomDuration('');
    setError(null);
    setNotice(null);
  }, [followUpPrefill]);

  useEffect(() => {
    if (followUpPrefill) return;
    const validIds = branches.map((b) => b.id);
    if (validIds.length > 0 && !validIds.includes(selectedBranch)) {
      setSelectedBranch(validIds[0]);
      setCustomerId('');
      setVehicleId('');
    } else if (validIds.length === 0 && !user.allowedBranchIds.includes(selectedBranch)) {
      setSelectedBranch(user.allowedBranchIds[0] ?? 'chennai');
      setCustomerId('');
      setVehicleId('');
    }
  }, [followUpPrefill, branches, selectedBranch, user.allowedBranchIds]);

  const branchCustomers = customers.filter((c) => c.branchId === selectedBranch);
  const customerVehicles = vehicles.filter((v) => v.customerId === customerId);
  const priorJobsForSelectedVehicle = jobs.filter(
    (j) => vehicleId && j.vehicleId === vehicleId && ['DELIVERED', 'CLOSED'].includes(j.stage),
  );

  function resolveVehicleLabel(bookingId: string, vehId?: string): string {
    const targetVehId = vehId ?? bookings.find((b) => b.id === bookingId)?.vehicleId;
    const veh = vehicles.find((v) => v.id === targetVehId);
    return veh ? `${veh.registration} · ${veh.year} ${veh.make} ${veh.model}` : 'Vehicle';
  }

  async function handleCreateBooking(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const created = await api.createBooking({
        customerId,
        vehicleId,
        branchId: selectedBranch,
        serviceType: serviceType || undefined,
        complaint,
        complaintDetails: complaintDetails.trim() || undefined,
        symptomDuration: symptomDuration.trim() || undefined,
        walkIn,
        appointmentAt: appointmentAt ? new Date(appointmentAt).toISOString() : undefined,
        preferredDeliveryAt: preferredDeliveryAt
          ? new Date(preferredDeliveryAt).toISOString()
          : undefined,
        repeatOfJobId: repeatOfJobId || undefined,
      });
      const vehicleLabel = resolveVehicleLabel(created.booking.id, created.booking.vehicleId);
      setComplaint('');
      setComplaintDetails('');
      setSymptomDuration('');
      setPreferredDeliveryAt('');
      setRepeatOfJobId('');
      onClearFollowUpPrefill?.();
      setBookingGuidance({
        stage: 'BOOKED',
        bookingId: created.booking.id,
        vehicleLabel,
      });
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to create booking');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn(id: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.checkInBooking(id);
      setBookingGuidance({
        stage: 'CHECKED_IN',
        bookingId: id,
        vehicleLabel: resolveVehicleLabel(id),
      });
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Check-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectSubmit(e: FormEvent, bookingId: string) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCustomFieldErrors({});
    setCustomChecklistErrors({});
    setBusy(true);
    try {
      const booking = bookings.find((row) => row.id === bookingId);
      const pinned = booking?.setupSnapshot;
      const intakeFields = (pinned?.fields ?? []).filter((f) => f.active && f.section === 'INTAKE');
      const intakeChecklistItems = (pinned?.checklistItems ?? []).filter(
        (c) => c.active && (c.section ?? 'INTAKE') !== 'TASK',
      );

      const cleanedChecklist = checklist.map((c) => ({
        item: c.item,
        status: c.status,
        ...(c.note?.trim() ? { note: c.note.trim() } : {}),
      }));
      await api.inspectBooking(bookingId, {
        odometerKm: Number(odometerKm),
        fuelLevel,
        notes: inspectNotes,
        existingCondition,
        damageNotes: damageNotes.trim() || undefined,
        checklist: cleanedChecklist,
        expectedSetupVersionId: booking?.setupVersionId ?? null,
        ...(intakeFields.length > 0
          ? { customFieldValues: buildFieldInputsFromDraft(intakeFields, customFieldValues) }
          : {}),
        ...(intakeChecklistItems.length > 0
          ? {
              customChecklistValues: buildChecklistInputsFromDraft(
                intakeChecklistItems,
                customChecklistValues,
              ),
            }
          : {}),
      });
      setInspectingBookingId(null);
      setDamageNotes('');
      setChecklist(DEFAULT_INTAKE_CHECKLIST.map((c) => ({ ...c })));
      setCustomFieldValues({});
      setCustomChecklistValues({});
      setCustomFieldErrors({});
      setCustomChecklistErrors({});
      setBookingGuidance({
        stage: 'INSPECTED',
        bookingId,
        vehicleLabel: resolveVehicleLabel(bookingId),
      });
      onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as {
                fieldErrors?: Record<string, string>;
                itemErrors?: Record<string, string>;
              })
            : null;
        if (details?.fieldErrors) setCustomFieldErrors(details.fieldErrors);
        if (details?.itemErrors) setCustomChecklistErrors(details.itemErrors);
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Inspection failed');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadAttachment(bookingId: string, file: File) {
    setError(null);
    setNotice(null);
    setUploadingBookingId(bookingId);
    try {
      const res = await api.uploadBookingAttachment(bookingId, file, attachmentCaption);
      setAttachmentCaption('');
      setUploadedAttachmentsByBooking((prev) => ({
        ...prev,
        [bookingId]: [...(prev[bookingId] ?? []), res.attachment],
      }));
      setNotice(`Uploaded intake photo "${res.attachment.originalFilename}" (SHA-256 verified).`);
      onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to upload intake photo',
      );
    } finally {
      setUploadingBookingId(null);
    }
  }

  async function handleUploadFieldPhoto(
    bookingId: string,
    fieldId: string,
    file: File,
    caption?: string,
  ): Promise<IntakeAttachment> {
    setError(null);
    setNotice(null);
    setUploadingFieldId(fieldId);
    try {
      const res = await api.uploadBookingAttachment(bookingId, file, caption);
      setUploadedAttachmentsByBooking((prev) => ({
        ...prev,
        [bookingId]: [...(prev[bookingId] ?? []), res.attachment],
      }));
      setCustomFieldValues((prev) => ({
        ...prev,
        [fieldId]: {
          value: res.attachment.id,
          attachmentId: res.attachment.id,
          notApplicable: false,
          naReason: '',
        },
      }));
      setCustomFieldErrors((prev) => {
        if (!prev[fieldId]) return prev;
        const copy = { ...prev };
        delete copy[fieldId];
        return copy;
      });
      setNotice(`Uploaded arrival photograph "${res.attachment.originalFilename}" (SHA-256 verified).`);
      return res.attachment;
    } finally {
      setUploadingFieldId(null);
    }
  }

  async function handleCreateJobCard(bookingId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await api.createJobCardFromBooking(bookingId);
      setBookingGuidance(null);
      onRefresh();
      onOpenJob(res.job.id, 'diagnosis');
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Job card creation failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Bookings &amp; Vehicle Check-in
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Connected intake sequence: Booking (or Walk-in) · Check-in · Initial Inspection · Job Card Creation.
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToCustomers}
          className="text-xs font-medium text-[#155EEF] hover:underline whitespace-nowrap shrink-0"
        >
          Manage Customers &amp; Vehicles
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {bookingGuidance && (
        <WorkflowGuidanceCard
          title={
            bookingGuidance.stage === 'BOOKED'
              ? 'Booking created successfully'
              : bookingGuidance.stage === 'CHECKED_IN'
                ? 'Vehicle checked in successfully'
                : 'Inspection completed successfully'
          }
          subtitle={
            bookingGuidance.stage === 'BOOKED'
              ? `${bookingGuidance.vehicleLabel} has been scheduled in the workshop intake queue.`
              : bookingGuidance.stage === 'CHECKED_IN'
                ? `${bookingGuidance.vehicleLabel} is checked in at the service bay intake.`
                : `Initial odometer, fuel, and walkaround condition recorded for ${bookingGuidance.vehicleLabel}.`
          }
          nextStepTitle={
            bookingGuidance.stage === 'BOOKED'
              ? 'Check in vehicle'
              : bookingGuidance.stage === 'CHECKED_IN'
                ? 'Complete intake inspection'
                : 'Create job card'
          }
          ctaLabel={
            bookingGuidance.stage === 'BOOKED'
              ? 'Continue to Check In Vehicle'
              : bookingGuidance.stage === 'CHECKED_IN'
                ? 'Continue to Inspection'
                : 'Continue to Create Job Card'
          }
          continueDisabled={busy}
          canCurrentUserExecute={
            bookingGuidance.stage === 'CHECKED_IN' ? canInspect : canCreateOrCheckIn
          }
          allowedRoles={
            bookingGuidance.stage === 'CHECKED_IN'
              ? ['ADVISOR', 'MANAGER', 'TECHNICIAN']
              : ['ADVISOR', 'MANAGER']
          }
          demoMode={demoMode}
          user={user}
          demoAccounts={demoAccounts}
          branchId={selectedBranch}
          switchingRole={switchingRole}
          onSwitchDemoRole={onSwitchDemoRole}
          onDismiss={() => setBookingGuidance(null)}
          onContinue={() => {
            if (bookingGuidance.stage === 'BOOKED') {
              void handleCheckIn(bookingGuidance.bookingId);
            } else if (bookingGuidance.stage === 'CHECKED_IN') {
              setInspectingBookingId(bookingGuidance.bookingId);
              window.setTimeout(() => {
                document
                  .getElementById(`booking-row-${bookingGuidance.bookingId}`)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 60);
            } else {
              void handleCreateJobCard(bookingGuidance.bookingId);
            }
          }}
        />
      )}

      {!canCreateOrCheckIn && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs text-slate-600">
          <div>
            Creating bookings, checking in vehicles, and opening job cards require{' '}
            <span className="font-mono">ADVISOR</span> or <span className="font-mono">MANAGER</span>.
          </div>
          <ContextualRoleSwitchBar
            demoMode={demoMode}
            user={user}
            demoAccounts={demoAccounts}
            allowedRoles={['ADVISOR', 'MANAGER']}
            branchId={user.allowedBranchIds[0]}
            switchingRole={switchingRole}
            onSwitchDemoRole={onSwitchDemoRole}
          />
        </div>
      )}

      {canCreateOrCheckIn && (
        <form onSubmit={handleCreateBooking} className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              {followUpPrefill ? 'New Linked Follow-up Booking' : 'New Booking / Walk-in Intake'}
            </h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={walkIn}
                onChange={(e) => setWalkIn(e.target.checked)}
                className="rounded border-slate-300 text-[#155EEF] focus:ring-[#155EEF]"
              />
              <span>Walk-in Intake</span>
            </label>
          </div>

          {followUpPrefill && repeatOfJobId === followUpPrefill.repeatOfJobId && (
            <div
              data-testid="followup-booking-banner"
              className="flex flex-wrap items-start justify-between gap-3 p-3.5 rounded-lg bg-[#EAF1FF] border border-[#BFDBFE] text-xs text-[#0F172A]"
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-[#155EEF]">
                  Linked Follow-up Visit — Prior Job{' '}
                  <span className="font-mono">{followUpPrefill.previousJobDisplayNumber}</span>
                </div>
                <div className="text-[#334155]">
                  Enter the customer&apos;s fresh complaint below. The prior delivered job card and
                  repair knowledge case remain unchanged unless a manager confirms a repeat repair
                  after investigation.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRepeatOfJobId('');
                  onClearFollowUpPrefill?.();
                }}
                className="text-xs font-medium text-[#334155] hover:text-[#0F172A] underline whitespace-nowrap"
              >
                Remove link
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
              <select
                value={selectedBranch}
                onChange={(e) => {
                  setSelectedBranch(e.target.value);
                  setCustomerId('');
                  setVehicleId('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer</label>
              <select
                required
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  const firstVeh = vehicles.find((v) => v.customerId === e.target.value);
                  setVehicleId(firstVeh?.id ?? '');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select customer...</option>
                {branchCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle</label>
              <select
                required
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select vehicle...</option>
                {customerVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration} · {v.year} {v.make} {v.model}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Service Type</label>
              <select
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {SERVICE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {walkIn ? 'Walk-in Time (Now)' : 'Appointment Time'}
              </label>
              <input
                type="datetime-local"
                disabled={walkIn}
                value={appointmentAt}
                onChange={(e) => setAppointmentAt(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className={priorJobsForSelectedVehicle.length > 0 ? 'lg:col-span-6' : 'lg:col-span-9'}>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Customer Complaint / Service Request
              </label>
              <input
                type="text"
                required
                value={complaint}
                onChange={(e) => setComplaint(e.target.value)}
                placeholder="e.g. Air conditioner blows warm air and barely cools the cabin"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Symptom Duration (Optional)
              </label>
              <input
                type="text"
                value={symptomDuration}
                onChange={(e) => setSymptomDuration(e.target.value)}
                placeholder="e.g. 2 weeks / first noticed yesterday"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            {priorJobsForSelectedVehicle.length > 0 && (
              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Optional Repeat Visit Link
                </label>
                <select
                  value={repeatOfJobId}
                  onChange={(e) => setRepeatOfJobId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                >
                  <option value="">Fresh service (no repeat link)</option>
                  {priorJobsForSelectedVehicle.map((pj) => (
                    <option key={pj.id} value={pj.id}>
                      Repeat of {pj.displayNumber}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowMoreBookingFields((prev) => !prev)}
              className="text-xs font-medium text-[#155EEF] hover:underline"
            >
              {showMoreBookingFields
                ? 'Hide additional complaint details & delivery window'
                : '+ Add detailed complaint notes & preferred delivery time (optional)'}
            </button>

            {showMoreBookingFields && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE]">
                <div className="lg:col-span-8">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Detailed Complaint Description (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={complaintDetails}
                    onChange={(e) => setComplaintDetails(e.target.value)}
                    placeholder="Additional context reported by customer (speed, weather, prior temporary checks)..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="lg:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Preferred Delivery Time (Optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={preferredDeliveryAt}
                    onChange={(e) => setPreferredDeliveryAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={busy || !customerId || !vehicleId}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{walkIn ? 'Create Walk-in Booking' : 'Create Booking'}</span>
          </button>
        </form>
      )}

      <section className="bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Active &amp; Recent Bookings</h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {bookings.length} records · Synthetic Demo
          </span>
        </div>

        {bookings.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            No bookings created yet. Register a customer and vehicle, then create a booking above.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {bookings.map((b) => {
              const cust = customers.find((c) => c.id === b.customerId);
              const veh = vehicles.find((v) => v.id === b.vehicleId);
              const isInspecting = inspectingBookingId === b.id;
              const attachments = b.intakeAttachments ?? b.inspection?.attachments ?? [];

              return (
                <div key={b.id} id={`booking-row-${b.id}`} className="py-4 space-y-3 scroll-mt-20">
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {veh?.registration ?? '—'}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-700">
                          {veh
                            ? `${veh.year} ${veh.make} ${veh.model} (${veh.engineVariant})`
                            : 'Unknown vehicle'}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{cust?.name ?? 'Unknown customer'}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-500">{b.branchId}</span>
                        {b.serviceType && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="text-[#155EEF] font-medium">
                              {formatServiceTypeLabel(b.serviceType)}
                            </span>
                          </>
                        )}
                        {b.walkIn && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="text-amber-700 font-medium">Walk-in</span>
                          </>
                        )}
                        {b.repeatOfJobId && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="font-mono text-red-700 font-medium">Repeat Link</span>
                          </>
                        )}
                      </div>
                      <div className="text-xs text-slate-700 font-medium">{b.complaint}</div>
                      {(b.complaintDetails || b.symptomDuration || b.preferredDeliveryAt) && (
                        <div className="text-[11px] text-slate-500 space-x-2">
                          {b.symptomDuration && <span>Duration: {b.symptomDuration}</span>}
                          {b.preferredDeliveryAt && (
                            <span>
                              · Target delivery: {new Date(b.preferredDeliveryAt).toLocaleString()}
                            </span>
                          )}
                          {b.complaintDetails && <span>· {b.complaintDetails}</span>}
                        </div>
                      )}
                      {b.inspection && (
                        <div className="text-xs text-slate-600 space-y-1">
                          <div className="font-mono">
                            Inspection: {b.inspection.odometerKm.toLocaleString()} km · Fuel:{' '}
                            {b.inspection.fuelLevel}
                            {b.inspection.existingCondition
                              ? ` · Condition: ${b.inspection.existingCondition}`
                              : ''}{' '}
                            · {b.inspection.notes}
                          </div>
                          {b.inspection.damageNotes && (
                            <div className="text-amber-800">
                              Pre-existing damage noted: {b.inspection.damageNotes}
                            </div>
                          )}
                          {b.inspection.checklist && b.inspection.checklist.length > 0 && (
                            <div className="flex flex-wrap gap-2 text-[11px]">
                              {b.inspection.checklist.map((chk, idx) => (
                                <span
                                  key={idx}
                                  className={`px-2 py-0.5 rounded border ${
                                    chk.status === 'ATTENTION'
                                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                                      : 'bg-slate-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {chk.item}: {chk.status}
                                </span>
                              ))}
                            </div>
                          )}
                          {((b.inspection.customFieldValues &&
                            b.inspection.customFieldValues.length > 0) ||
                            (b.inspection.customChecklistValues &&
                              b.inspection.customChecklistValues.length > 0)) && (
                            <div className="pt-1 space-y-1">
                              <div className="text-[11px] font-medium text-[#334155]">
                                {b.setupSeriesName
                                  ? `${b.setupSeriesName}${b.setupVersionNumber ? ` · v${b.setupVersionNumber}` : ''}`
                                  : 'Service-specific intake details'}
                              </div>
                              <div className="flex flex-wrap gap-1.5 text-[11px]">
                                {(b.inspection.customFieldValues ?? []).map((val) => {
                                  if (val.type === 'PHOTO_ATTACHMENT' && !val.notApplicable) {
                                    const attId =
                                      val.attachmentId ||
                                      (typeof val.value === 'string' ? val.value : '');
                                    const matchedAtt = attachments.find((a) => a.id === attId);
                                    return (
                                      <span
                                        key={val.fieldId}
                                        className="px-2 py-0.5 rounded bg-[#EAF1FF] border border-[#BFDBFE] text-[#1E3A8A]"
                                      >
                                        {val.labelSnapshot}:{' '}
                                        {matchedAtt ? 'Photo attached (not repair proof)' : 'Not attached'}
                                      </span>
                                    );
                                  }
                                  return (
                                    <span
                                      key={val.fieldId}
                                      className="px-2 py-0.5 rounded bg-[#EAF1FF] border border-[#BFDBFE] text-[#1E3A8A]"
                                    >
                                      {val.labelSnapshot}: {formatCustomFieldDisplayValue(val)}
                                    </span>
                                  );
                                })}
                                {(b.inspection.customChecklistValues ?? []).map((val) => (
                                  <span
                                    key={val.itemId}
                                    className={`px-2 py-0.5 rounded border ${
                                      val.status === 'ATTENTION'
                                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                                        : 'bg-slate-50 border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    {val.labelSnapshot}: {val.status}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1.5">
                          {attachments.map((att) => (
                            <ProtectedIntakeAttachment
                              key={att.id}
                              bookingId={b.id}
                              attachment={att}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono font-medium text-slate-700">
                        {b.status}
                      </span>

                      {b.status === 'BOOKED' && canCreateOrCheckIn && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCheckIn(b.id)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          Check In
                        </button>
                      )}

                      {b.status === 'CHECKED_IN' && canInspect && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setInspectingBookingId(isInspecting ? null : b.id);
                            setCustomFieldValues({});
                            setCustomChecklistValues({});
                            setCustomFieldErrors({});
                            setCustomChecklistErrors({});
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          {isInspecting ? 'Close Form' : 'Record Inspection'}
                        </button>
                      )}

                      {b.status === 'INSPECTED' && canCreateOrCheckIn && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCreateJobCard(b.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          <span>Create Job Card</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}

                      {b.status === 'JOB_CREATED' && b.jobId && (
                        <button
                          type="button"
                          onClick={() => onOpenJob(b.jobId!)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#155EEF] hover:underline whitespace-nowrap"
                        >
                          <span>Open Job Card</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isInspecting && (
                    <form
                      onSubmit={(e) => void handleInspectSubmit(e, b.id)}
                      className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-4"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Odometer (km)
                          </label>
                          <input
                            type="number"
                            required
                            min={0}
                            value={odometerKm}
                            onChange={(e) => setOdometerKm(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Fuel Level
                          </label>
                          <select
                            value={fuelLevel}
                            onChange={(e) => setFuelLevel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          >
                            <option value="Empty">Empty</option>
                            <option value="Quarter">Quarter</option>
                            <option value="Half">Half</option>
                            <option value="Three-Quarter">Three-Quarter</option>
                            <option value="Full">Full</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Existing Condition
                          </label>
                          <select
                            value={existingCondition}
                            onChange={(e) => setExistingCondition(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          >
                            <option value="GOOD">Good</option>
                            <option value="FAIR">Fair</option>
                            <option value="POOR">Needs Attention / Poor</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Pre-existing Damage Notes (Optional)
                          </label>
                          <input
                            type="text"
                            value={damageNotes}
                            onChange={(e) => setDamageNotes(e.target.value)}
                            placeholder="Scratches, dents, missing trim..."
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Condition &amp; Intake Summary Notes
                        </label>
                        <input
                          type="text"
                          required
                          value={inspectNotes}
                          onChange={(e) => setInspectNotes(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-slate-800">
                          Intake Inspection Checklist
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {checklist.map((chk, idx) => (
                            <div
                              key={chk.item}
                              className="p-2.5 rounded-lg bg-white border border-[#DCE4EE] flex flex-wrap items-center justify-between gap-2"
                            >
                              <span className="text-xs font-medium text-slate-800">{chk.item}</span>
                              <div className="flex items-center gap-1.5">
                                {(['OK', 'ATTENTION', 'NA'] as const).map((statusOption) => (
                                  <button
                                    key={statusOption}
                                    type="button"
                                    onClick={() =>
                                      setChecklist((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, status: statusOption } : row,
                                        ),
                                      )
                                    }
                                    className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                                      chk.status === statusOption
                                        ? statusOption === 'ATTENTION'
                                          ? 'bg-amber-100 border-amber-400 text-amber-900'
                                          : 'bg-[#EAF1FF] border-[#155EEF] text-[#155EEF]'
                                        : 'bg-slate-50 border-slate-200 text-slate-600'
                                    }`}
                                  >
                                    {statusOption}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {b.setupSnapshot &&
                        (b.setupSnapshot.fields.some((f) => f.active && f.section === 'INTAKE') ||
                          b.setupSnapshot.checklistItems.some(
                            (c) => c.active && (c.section ?? 'INTAKE') !== 'TASK',
                          )) && (
                          <WorkshopCustomFieldsForm
                            section="INTAKE"
                            fields={b.setupSnapshot.fields}
                            values={customFieldValues}
                            onChangeValue={(fieldId, next) => {
                              setCustomFieldValues((prev) => ({ ...prev, [fieldId]: next }));
                              if (customFieldErrors[fieldId]) {
                                setCustomFieldErrors((prev) => {
                                  const copy = { ...prev };
                                  delete copy[fieldId];
                                  return copy;
                                });
                              }
                            }}
                            fieldErrors={customFieldErrors}
                            checklistItems={b.setupSnapshot.checklistItems}
                            checklistValues={customChecklistValues}
                            onChangeChecklist={(itemId, next) => {
                              setCustomChecklistValues((prev) => ({ ...prev, [itemId]: next }));
                              if (customChecklistErrors[itemId]) {
                                setCustomChecklistErrors((prev) => {
                                  const copy = { ...prev };
                                  delete copy[itemId];
                                  return copy;
                                });
                              }
                            }}
                            checklistErrors={customChecklistErrors}
                            disabled={busy}
                            setupLabel={b.setupSeriesName ?? b.setupSnapshot.setupSeriesName}
                            setupVersionNumber={
                              b.setupVersionNumber ?? b.setupSnapshot.setupVersionNumber
                            }
                            bookingId={b.id}
                            branchId={b.branchId}
                            serviceType={b.serviceType}
                            pinnedDropdownMasters={b.setupSnapshot.pinnedDropdownMasters}
                            intakeAttachments={[
                              ...attachments,
                              ...(uploadedAttachmentsByBooking[b.id] ?? []).filter(
                                (u) => !attachments.some((a) => a.id === u.id),
                              ),
                            ]}
                            onUploadPhoto={(fieldId, file, caption) =>
                              handleUploadFieldPhoto(b.id, fieldId, file, caption)
                            }
                            uploadingFieldId={uploadingFieldId}
                          />
                        )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#DCE4EE]">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={attachmentCaption}
                            onChange={(e) => setAttachmentCaption(e.target.value)}
                            placeholder="Optional photo caption..."
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-44"
                          />
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer">
                            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {uploadingBookingId === b.id
                                ? 'Uploading...'
                                : 'Attach Intake Photo (PNG/JPEG)'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                              disabled={uploadingBookingId !== null}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) void handleUploadAttachment(b.id, file);
                              }}
                              className="sr-only"
                            />
                          </label>
                        </div>

                        <button
                          type="submit"
                          disabled={busy}
                          className="px-4 py-2 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          Save Inspection
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
