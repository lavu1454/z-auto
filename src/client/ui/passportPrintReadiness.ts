import { resolveEffectiveReportLayout } from '../../shared/reportLayout.ts';
import type {
  RepairPassportIntakePhotoItem,
  RepairPassportResponse,
  ResolvedReportTemplate,
} from '../../shared/types';

export type PassportImageLoadState =
  | { status: 'loading'; url: null; error: null }
  | { status: 'loaded'; url: string; error: null }
  | { status: 'error'; url: null; error: string };

export interface PassportPrintReadiness {
  stillLoading: boolean;
  loadingEvidenceCount: number;
  loadingIntakeCount: number;
  failedCount: number;
  failedIntakeCount: number;
  missingIntegrityCount: number;
  missingIntakeIntegrityCount: number;
  hasIncompleteReportWarning: boolean;
  printMode: 'STAFF_INTERNAL' | 'CUSTOMER_SAFE';
  printButtonLabel: string;
  printButtonTitle: string;
}

export function getIntakePhotoStateKey(
  item: Pick<RepairPassportIntakePhotoItem, 'fieldId' | 'attachmentId'>,
): string {
  return `${item.fieldId}:${item.attachmentId}`;
}

export function isIntakePhotoVisible(
  photo: RepairPassportIntakePhotoItem,
  customerPreview: boolean,
  includeApprovedCustomFields: boolean,
  reportTemplate?: ResolvedReportTemplate | null,
): boolean {
  if (!customerPreview) return true;
  if (!includeApprovedCustomFields || photo.customerDisplayAllowed !== true) return false;
  if (reportTemplate && reportTemplate.source !== 'DEFAULT') {
    const layout = resolveEffectiveReportLayout(reportTemplate, null);
    return layout.intakePhotoTemplateAllowed;
  }
  return true;
}

export function getVisibleIntakePhotos(
  items: RepairPassportIntakePhotoItem[] | undefined,
  customerPreview: boolean,
  includeApprovedCustomFields: boolean,
  reportTemplate?: ResolvedReportTemplate | null,
): RepairPassportIntakePhotoItem[] {
  return (items ?? []).filter((item) =>
    isIntakePhotoVisible(item, customerPreview, includeApprovedCustomFields, reportTemplate),
  );
}

export interface ComputePassportPrintReadinessInput {
  passport: Pick<RepairPassportResponse, 'tasks' | 'intake' | 'reportTemplate'> | null;
  customerPreview: boolean;
  includeApprovedCustomFields: boolean;
  selectedShareIds: Set<string>;
  imageStates: Record<string, PassportImageLoadState>;
  intakeImageStates: Record<string, PassportImageLoadState>;
}

export function computePassportPrintReadiness({
  passport,
  customerPreview,
  includeApprovedCustomFields,
  selectedShareIds,
  imageStates,
  intakeImageStates,
}: ComputePassportPrintReadinessInput): PassportPrintReadiness {
  const printMode: 'STAFF_INTERNAL' | 'CUSTOMER_SAFE' = customerPreview
    ? 'CUSTOMER_SAFE'
    : 'STAFF_INTERNAL';

  if (!passport) {
    return {
      stillLoading: false,
      loadingEvidenceCount: 0,
      loadingIntakeCount: 0,
      failedCount: 0,
      failedIntakeCount: 0,
      missingIntegrityCount: 0,
      missingIntakeIntegrityCount: 0,
      hasIncompleteReportWarning: false,
      printMode,
      printButtonLabel: customerPreview ? 'Print Customer Report' : 'Print Staff Copy (Internal)',
      printButtonTitle: customerPreview
        ? 'Open browser Print / Save as PDF dialog for customer-safe report'
        : 'Open browser Print / Save as PDF dialog for internal staff copy (do not share with customer)',
    };
  }

  let loadingEvidenceCount = 0;
  let loadingIntakeCount = 0;
  let failedCount = 0;
  let failedIntakeCount = 0;
  let missingIntegrityCount = 0;
  let missingIntakeIntegrityCount = 0;

  for (const t of passport.tasks) {
    for (const ev of t.acceptedEvidence) {
      if (!ev.hasFile) continue;
      if (ev.integrity.status !== 'VERIFIED') {
        missingIntegrityCount += 1;
        continue;
      }
      if (customerPreview && !selectedShareIds.has(ev.id)) continue;
      const st = imageStates[ev.id];
      if (!st || st.status === 'loading') loadingEvidenceCount += 1;
      if (st?.status === 'error') failedCount += 1;
    }
  }

  const visibleIntakePhotos = getVisibleIntakePhotos(
    passport.intake.intakePhotoItems,
    customerPreview,
    includeApprovedCustomFields,
    passport.reportTemplate ?? null,
  );
  const bookingId = passport.intake.bookingId;

  for (const photo of visibleIntakePhotos) {
    if (photo.integrityStatus !== 'VERIFIED') {
      missingIntakeIntegrityCount += 1;
      continue;
    }
    if (!bookingId || !photo.fileUrl) {
      failedIntakeCount += 1;
      continue;
    }
    const key = getIntakePhotoStateKey(photo);
    const st = intakeImageStates[key];
    if (!st || st.status === 'loading') loadingIntakeCount += 1;
    if (st?.status === 'error') failedIntakeCount += 1;
  }

  const stillLoading = loadingEvidenceCount > 0 || loadingIntakeCount > 0;
  const hasIncompleteReportWarning =
    missingIntegrityCount > 0 ||
    missingIntakeIntegrityCount > 0 ||
    failedCount > 0 ||
    failedIntakeCount > 0;

  let printButtonLabel: string;
  let printButtonTitle: string;

  if (stillLoading) {
    const totalLoading = loadingEvidenceCount + loadingIntakeCount;
    printButtonLabel =
      totalLoading === 1 ? 'Loading Image (1)...' : `Loading Images (${totalLoading})...`;
    printButtonTitle =
      'Waiting for visible authorized photographs and evidence previews to finish loading and decoding before printing.';
  } else if (customerPreview) {
    printButtonLabel = hasIncompleteReportWarning
      ? 'Print Customer Report (Warnings)'
      : 'Print Customer Report';
    printButtonTitle = hasIncompleteReportWarning
      ? 'Customer-safe preview contains missing or failed images that are explicitly warned on the report.'
      : 'Open browser Print / Save as PDF dialog for customer-safe report.';
  } else {
    printButtonLabel = hasIncompleteReportWarning
      ? 'Print Staff Copy (Internal · Warnings)'
      : 'Print Staff Copy (Internal)';
    printButtonTitle =
      'Internal staff copy may include internal-only notes, staff metadata, and arrival photographs. Switch to Preview Customer Report before sharing with a customer.';
  }

  return {
    stillLoading,
    loadingEvidenceCount,
    loadingIntakeCount,
    failedCount,
    failedIntakeCount,
    missingIntegrityCount,
    missingIntakeIntegrityCount,
    hasIncompleteReportWarning,
    printMode,
    printButtonLabel,
    printButtonTitle,
  };
}
