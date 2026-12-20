import type {
  BookingStatus,
  EvidenceValidationStatus,
  JobStage,
  PaymentMethod,
  UserRole,
} from '../../shared/types';

export type SemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

export function formatRoleLabel(role: UserRole | 'SYSTEM'): string {
  switch (role) {
    case 'ADVISOR':
      return 'Service Advisor';
    case 'MANAGER':
      return 'Workshop Manager';
    case 'TECHNICIAN':
      return 'Technician';
    case 'PARTS':
      return 'Parts Coordinator';
    case 'QC':
      return 'Quality Inspector';
    case 'BILLING':
      return 'Billing Officer';
    case 'ADMIN':
      return 'System Admin';
    case 'SYSTEM':
      return 'System';
  }
}

export function formatStageLabel(stage: JobStage): string {
  switch (stage) {
    case 'BOOKED':
      return 'Booked';
    case 'CHECKED_IN':
      return 'Checked In';
    case 'INSPECTED':
      return 'Inspected';
    case 'JOB_CREATED':
      return 'Intake Logged';
    case 'ESTIMATED':
      return 'Estimate Pending';
    case 'APPROVED':
      return 'Customer Approved';
    case 'ASSIGNED':
      return 'Tech Assigned';
    case 'PARTS_READY':
      return 'Parts Allocated';
    case 'IN_REPAIR':
      return 'In Repair';
    case 'QC_PENDING':
      return 'Awaiting QC';
    case 'QC_REWORK':
      return 'Rework Required';
    case 'QC_PASSED':
      return 'QC Approved';
    case 'BILLED':
      return 'Invoiced';
    case 'PAID':
      return 'Payment Settled';
    case 'DELIVERED':
      return 'Delivered';
    case 'CLOSED':
      return 'Closed';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

export function getStageTone(stage: JobStage): SemanticTone {
  switch (stage) {
    case 'QC_PASSED':
    case 'PAID':
    case 'DELIVERED':
    case 'CLOSED':
    case 'APPROVED':
      return 'success';
    case 'ESTIMATED':
    case 'QC_PENDING':
      return 'warning';
    case 'QC_REWORK':
    case 'CANCELLED':
      return 'error';
    case 'IN_REPAIR':
    case 'ASSIGNED':
    case 'PARTS_READY':
    case 'BILLED':
      return 'info';
    default:
      return 'neutral';
  }
}

export function formatBookingStatus(status: BookingStatus): string {
  switch (status) {
    case 'BOOKED':
      return 'Scheduled';
    case 'CHECKED_IN':
      return 'Checked In';
    case 'INSPECTED':
      return 'Walkaround Done';
    case 'JOB_CREATED':
      return 'Job Card Opened';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

export function getBookingTone(status: BookingStatus): SemanticTone {
  switch (status) {
    case 'JOB_CREATED':
      return 'success';
    case 'CHECKED_IN':
    case 'INSPECTED':
      return 'info';
    case 'CANCELLED':
      return 'error';
    default:
      return 'neutral';
  }
}

export function formatEvidenceStatus(status: EvidenceValidationStatus): string {
  switch (status) {
    case 'PASSED':
      return 'Verified';
    case 'FAILED':
      return 'Failed';
    case 'REVIEW_REQUIRED':
      return 'Review Needed';
    case 'PENDING':
      return 'Pending';
  }
}

export function getEvidenceTone(status: EvidenceValidationStatus): SemanticTone {
  switch (status) {
    case 'PASSED':
      return 'success';
    case 'FAILED':
      return 'error';
    case 'REVIEW_REQUIRED':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function formatRequirementTypeLabel(type: string): string {
  switch (type) {
    case 'IMAGE_QUALITY':
      return 'Repair Photo';
    case 'PART_CODE':
      return 'Part Barcode / QR';
    case 'REPORT_OCR':
      return 'Test Report Scan';
    case 'MATERIAL_ISSUE':
      return 'Stock Issuance';
    case 'TECHNICIAN_CONFIRMATION':
      return 'Technician Sign-off';
    case 'QC_SUPERVISOR':
      return 'Independent QC';
    default:
      return type;
  }
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'MANUAL_DEMO_UPI':
      return 'Manual UPI Transfer (Demo)';
    case 'MANUAL_DEMO_CARD':
      return 'Manual Card Terminal (Demo)';
    case 'MANUAL_DEMO_CASH':
      return 'Manual Cash Receipt (Demo)';
  }
}

export function formatBranchName(branchId: string): string {
  if (branchId === 'chennai') return 'Chennai Main';
  if (branchId === 'coimbatore') return 'Coimbatore Service Center';
  return branchId;
}

export const SERVICE_TYPE_OPTIONS: Array<{ value: string; label: string; isRoutine: boolean }> = [
  { value: 'ROUTINE_SERVICE', label: 'Routine Periodic Service', isRoutine: true },
  { value: 'GENERAL_INSPECTION', label: 'General Health Inspection', isRoutine: true },
  { value: 'AC_SYSTEM_REPAIR', label: 'AC & Climate System Repair', isRoutine: false },
  { value: 'BRAKE_SERVICING', label: 'Brake System Servicing', isRoutine: false },
  { value: 'WHEEL_ALIGNMENT', label: 'Wheel Alignment & Suspension', isRoutine: false },
  { value: 'ENGINE_DIAGNOSTIC', label: 'Engine & Performance Diagnostic', isRoutine: false },
  { value: 'ELECTRICAL_REPAIR', label: 'Electrical & Battery Repair', isRoutine: false },
  { value: 'OTHER', label: 'Other Workshop Repair', isRoutine: false },
];

export function isRoutineServiceType(serviceType?: string | null): boolean {
  if (!serviceType) return false;
  return SERVICE_TYPE_OPTIONS.some((opt) => opt.value === serviceType && opt.isRoutine);
}

export function formatServiceTypeLabel(serviceType?: string | null): string {
  if (!serviceType) return 'Standard Service';
  const found = SERVICE_TYPE_OPTIONS.find((opt) => opt.value === serviceType);
  return found ? found.label : serviceType.replace(/_/g, ' ');
}

export function formatRecurringStatusLabel(status?: string | null): string {
  switch (status) {
    case 'NONE':
      return 'No Recurring Issue';
    case 'MONITORING':
      return 'Monitoring';
    case 'CONFIRMED_REPEAT':
      return 'Confirmed Repeat';
    case 'RESOLVED':
      return 'Resolved';
    default:
      return 'Not Recorded';
  }
}

