import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Jimp } from 'jimp';
import type {
  Booking,
  Branch,
  Customer,
  DeliveryRecord,
  Invoice,
  IssuedReportFrozenEvidenceRef,
  IssuedReportRecord,
  JobCard,
  QcReview,
  ReportAmendmentRecord,
  ReportSectionCatalogEntry,
  ReportSectionId,
  ResolvedReportBranding,
  ResolvedReportTemplate,
  UserRole,
  Vehicle,
  WorkshopBrandingAsset,
  WorkshopBrandingContent,
  WorkshopReportTemplateContent,
  WorkshopSetupScopeType,
} from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import type { StoreState } from './schema.ts';
import { HttpError } from './workflow.ts';
import {
  nextCompanyAmendmentNumber,
  nextCompanyReportNumber,
} from './tenantSecurity.ts';
import { assertSafeSetupText, sanitizeSetupText } from './workshopSetup.ts';

import {
  FIXED_HEADER_SECTION_ID,
  PROTECTED_REPORT_SECTION_IDS,
  REPORT_SECTION_CATALOG,
  getDefaultReportTemplateContent,
} from '../shared/reportLayout.ts';

export {
  FIXED_HEADER_SECTION_ID,
  PROTECTED_REPORT_SECTION_IDS,
  REPORT_SECTION_CATALOG,
  getDefaultReportTemplateContent,
};

export const REPORT_RENDERER_VERSION = 'zauto-report-v1';
export const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_LOGO_DIMENSION_PX = 2048;
export const MAX_LOGO_PIXELS = 4_000_000;

export function getDefaultBrandingContent(branchName?: string): WorkshopBrandingContent {
  return {
    displayWorkshopName: branchName ? `Z Auto — ${branchName}` : 'Z Auto Workshop',
    tagline: 'Precision Automotive Care & Diagnostics',
    website: '',
    contactPhone: '',
    contactEmail: '',
    addressText: '',
    registrationNote: '',
    logoAssetId: null,
    primaryColor: '#155EEF',
    secondaryColor: '#0F172A',
    typographyPreset: 'INTER',
    layoutPreset: 'EXECUTIVE_A4',
    headerNote: 'Digital Repair Passport & Verified Service Summary',
    footerNote: 'Generated from verified workshop records. Integrity warnings reflect live file verification.',
    customerInstructions: '',
    warrantyNotes: '',
  };
}

export function resolveSafeBrandingAssetPath(config: AppConfig, storedFilename: string): string {
  const base = path.basename(storedFilename);
  if (!base || base !== storedFilename || base.includes('\0') || base.includes('..')) {
    throw new HttpError(400, 'INVALID_ASSET_PATH', 'Invalid branding logo filename.');
  }
  const resolved = path.resolve(config.brandingDir, base);
  const root = path.resolve(config.brandingDir);
  if (!resolved.startsWith(root + path.sep)) {
    throw new HttpError(400, 'INVALID_ASSET_PATH', 'Branding asset path escapes storage directory.');
  }
  return resolved;
}

export function validateBrandingContent(content: WorkshopBrandingContent): WorkshopBrandingContent {
  assertSafeSetupText(content.displayWorkshopName, 'Workshop display name');
  assertSafeSetupText(content.tagline ?? '', 'Tagline');
  assertSafeSetupText(content.website ?? '', 'Website');
  assertSafeSetupText(content.contactPhone, 'Contact phone');
  assertSafeSetupText(content.contactEmail, 'Contact email');
  assertSafeSetupText(content.addressText, 'Address');
  assertSafeSetupText(content.registrationNote, 'Registration note');
  assertSafeSetupText(content.headerNote, 'Header note');
  assertSafeSetupText(content.footerNote, 'Footer note');
  assertSafeSetupText(content.customerInstructions, 'Customer instructions');
  assertSafeSetupText(content.warrantyNotes, 'Warranty notes');

  if (!/^#[0-9A-Fa-f]{6}$/.test(content.primaryColor)) {
    throw new HttpError(422, 'INVALID_COLOR', 'Primary color must be a valid 6-digit hex code.');
  }
  if (!/^#[0-9A-Fa-f]{6}$/.test(content.secondaryColor)) {
    throw new HttpError(422, 'INVALID_COLOR', 'Secondary color must be a valid 6-digit hex code.');
  }
  if (content.logoAssetId && /^https?:|^data:|^javascript:/i.test(content.logoAssetId)) {
    throw new HttpError(
      422,
      'REMOTE_LOGO_NOT_ALLOWED',
      'Remote image URLs, data URIs, and script URLs are not permitted for workshop logos. Upload a PNG or JPEG file directly.',
    );
  }

  return {
    displayWorkshopName: sanitizeSetupText(content.displayWorkshopName),
    tagline: sanitizeSetupText(content.tagline ?? ''),
    website: sanitizeSetupText(content.website ?? ''),
    contactPhone: sanitizeSetupText(content.contactPhone),
    contactEmail: sanitizeSetupText(content.contactEmail),
    addressText: sanitizeSetupText(content.addressText),
    registrationNote: sanitizeSetupText(content.registrationNote),
    logoAssetId: content.logoAssetId ? content.logoAssetId.trim() : null,
    primaryColor: content.primaryColor.toUpperCase(),
    secondaryColor: content.secondaryColor.toUpperCase(),
    typographyPreset: content.typographyPreset,
    layoutPreset: content.layoutPreset,
    headerNote: sanitizeSetupText(content.headerNote),
    footerNote: sanitizeSetupText(content.footerNote),
    customerInstructions: sanitizeSetupText(content.customerInstructions),
    warrantyNotes: sanitizeSetupText(content.warrantyNotes),
  };
}

export function validateAndNormalizeReportTemplateContent(
  state: StoreState,
  content: WorkshopReportTemplateContent,
): WorkshopReportTemplateContent {
  const byId = new Map<ReportSectionId, (typeof content.sections)[number]>();
  for (const sec of content.sections) {
    assertSafeSetupText(sec.displayLabel, `Section label "${sec.displayLabel}"`);
    const catalogEntry = REPORT_SECTION_CATALOG.find((c) => c.sectionId === sec.sectionId);
    if (!catalogEntry) {
      throw new HttpError(422, 'UNKNOWN_REPORT_SECTION', `Unknown report section "${sec.sectionId}".`);
    }
    if (catalogEntry.protected && !sec.enabled) {
      throw new HttpError(
        422,
        'PROTECTED_SECTION_CANNOT_BE_HIDDEN',
        `Protected report section "${catalogEntry.defaultLabel}" cannot be disabled.`,
      );
    }
    byId.set(sec.sectionId, {
      sectionId: sec.sectionId,
      enabled: catalogEntry.protected ? true : Boolean(sec.enabled),
      order: sec.order,
      displayLabel: sanitizeSetupText(sec.displayLabel) || catalogEntry.defaultLabel,
    });
  }

  // Ensure every catalog section exists so protected sections can never be dropped by omitting them
  for (const entry of REPORT_SECTION_CATALOG) {
    if (!byId.has(entry.sectionId)) {
      byId.set(entry.sectionId, {
        sectionId: entry.sectionId,
        enabled: entry.protected ? true : entry.defaultEnabled,
        order: entry.defaultOrder,
        displayLabel: entry.defaultLabel,
      });
    }
  }

  const normalizedSections = Array.from(byId.values())
    .sort((a, b) => {
      if (a.sectionId === FIXED_HEADER_SECTION_ID && b.sectionId !== FIXED_HEADER_SECTION_ID) return -1;
      if (b.sectionId === FIXED_HEADER_SECTION_ID && a.sectionId !== FIXED_HEADER_SECTION_ID) return 1;
      return a.order - b.order;
    })
    .map((s, idx) => ({ ...s, order: idx }));

  // Verify selected custom fields ONLY reference eligible opt-in customerDisplayAllowed fields
  const eligibleFieldIds = new Set<string>();
  for (const v of state.workshopSetupVersions ?? []) {
    for (const f of v.fields) {
      if (f.customerDisplayAllowed) {
        eligibleFieldIds.add(f.fieldId ?? f.id);
        eligibleFieldIds.add(f.id);
      }
    }
  }
  for (const s of state.workshopSetupSeries ?? []) {
    for (const f of s.draft?.fields ?? []) {
      if (f.customerDisplayAllowed) {
        eligibleFieldIds.add(f.fieldId ?? f.id);
        eligibleFieldIds.add(f.id);
      }
    }
  }

  const uniqueCustomIds = Array.from(new Set(content.selectedCustomFieldIds.map((id) => id.trim()).filter(Boolean)));
  for (const fid of uniqueCustomIds) {
    if (!eligibleFieldIds.has(fid)) {
      throw new HttpError(
        422,
        'CUSTOMER_PRIVACY_VIOLATION',
        `Custom field "${fid}" is not eligible for customer-facing reports (must be explicitly marked customer-display allowed).`,
      );
    }
  }

  return {
    sections: normalizedSections,
    selectedCustomFieldIds: uniqueCustomIds,
    includeApprovedIntakePhotos: Boolean(content.includeApprovedIntakePhotos),
    photoPresentation: content.photoPresentation,
    checklistPresentation: content.checklistPresentation,
    showPartSkusToCustomer: Boolean(content.showPartSkusToCustomer),
  };
}

export async function validateAndPersistBrandingLogo(
  config: AppConfig,
  params: {
    companyId?: string;
    buffer: Buffer;
    originalFilename: string;
    scopeType: WorkshopSetupScopeType;
    branchId: string | null;
    uploadedBy: string;
  },
): Promise<WorkshopBrandingAsset> {
  const { buffer, originalFilename, scopeType, branchId, uploadedBy } = params;
  const resolvedCompanyId = params.companyId ?? config.tenantId;

  if (!buffer || buffer.length === 0) {
    throw new HttpError(422, 'EMPTY_FILE', 'Logo file is empty.');
  }
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new HttpError(422, 'FILE_TOO_LARGE', `Logo exceeds maximum size of ${MAX_LOGO_BYTES / (1024 * 1024)} MiB.`);
  }

  const safeName = path.basename(originalFilename || 'logo.png');
  if (safeName.includes('\0') || originalFilename.includes('..')) {
    throw new HttpError(422, 'INVALID_FILENAME', 'Uploaded logo filename contains disallowed characters.');
  }
  const ext = path.extname(safeName).toLowerCase();
  if (ext === '.svg' || ext === '.html' || ext === '.htm' || ext === '.js') {
    throw new HttpError(
      422,
      'SVG_OR_SCRIPT_NOT_ALLOWED',
      'Executable SVG, HTML, and script files are rejected for security. Upload a PNG or JPEG logo image.',
    );
  }
  if (!['.png', '.jpg', '.jpeg', ''].includes(ext)) {
    throw new HttpError(422, 'INVALID_FILE_EXTENSION', 'Only PNG and JPEG logo images are supported.');
  }

  // Sniff magic bytes — reject disguised SVG/XML/HTML/PDF regardless of filename
  const headText = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf8').toLowerCase();
  if (headText.includes('<svg') || headText.includes('<script') || headText.includes('<!doctype html')) {
    throw new HttpError(
      422,
      'SVG_OR_SCRIPT_NOT_ALLOWED',
      'File contents resemble SVG or HTML markup and are rejected. Upload a valid PNG or JPEG image.',
    );
  }

  let detectedMime: 'image/png' | 'image/jpeg';
  let fileExt: '.png' | '.jpg';
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = 'image/png';
    fileExt = '.png';
  } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
    fileExt = '.jpg';
  } else {
    throw new HttpError(422, 'INVALID_IMAGE_MAGIC', 'Logo header does not match a valid PNG or JPEG image.');
  }

  let width = 0;
  let height = 0;
  try {
    const decoded = await Jimp.read(buffer);
    width = decoded.width;
    height = decoded.height;
    if (
      width <= 0 ||
      height <= 0 ||
      width > MAX_LOGO_DIMENSION_PX ||
      height > MAX_LOGO_DIMENSION_PX ||
      width * height > MAX_LOGO_PIXELS
    ) {
      throw new HttpError(
        422,
        'IMAGE_TOO_MANY_PIXELS',
        `Logo dimensions (${width}x${height}) exceed limit (${MAX_LOGO_DIMENSION_PX}px max side, 4 MP max).`,
      );
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, 'CORRUPT_IMAGE', 'Unable to decode uploaded logo image.');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const storedFilename = `logo-${sha256}${fileExt}`;
  await fsp.mkdir(config.brandingDir, { recursive: true });
  const targetPath = resolveSafeBrandingAssetPath(config, storedFilename);
  // Content-addressed immutable write: never overwrite an existing immutable logo file
  if (!fs.existsSync(targetPath)) {
    const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpPath, buffer, { mode: 0o600 });
    await fsp.rename(tmpPath, targetPath);
  }

  return {
    id: `logo_${crypto.randomUUID().slice(0, 12)}`,
    tenantId: resolvedCompanyId,
    scopeType,
    branchId,
    storedFilename,
    originalFilename: safeName.slice(0, 160),
    detectedMime,
    byteSize: buffer.length,
    width,
    height,
    sha256,
    uploadedAt: new Date().toISOString(),
    uploadedBy,
  };
}

export function resolveLogoIntegrity(
  config: AppConfig,
  state: StoreState,
  logoAssetId: string | null,
  expectedSha256?: string | null,
  expectedCompanyId?: string | null,
): {
  logoUrl: string | null;
  status: 'NONE' | 'VERIFIED' | 'MISSING' | 'INTEGRITY_MISMATCH';
  message: string | null;
  sha256: string | null;
} {
  if (!logoAssetId) {
    return { logoUrl: null, status: 'NONE', message: null, sha256: null };
  }
  const asset = (state.brandingAssets ?? []).find(
    (a) => a.id === logoAssetId && (!expectedCompanyId || a.tenantId === expectedCompanyId),
  );
  if (!asset) {
    return {
      logoUrl: null,
      status: 'MISSING',
      message: 'Referenced branding logo asset record is missing.',
      sha256: expectedSha256 ?? null,
    };
  }
  const requiredSha = expectedSha256 ?? asset.sha256;
  try {
    const filePath = resolveSafeBrandingAssetPath(config, asset.storedFilename);
    if (!fs.existsSync(filePath)) {
      return {
        logoUrl: null,
        status: 'MISSING',
        message: 'Workshop branding logo file is missing from storage.',
        sha256: requiredSha,
      };
    }
    const bytes = fs.readFileSync(filePath);
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== requiredSha) {
      return {
        logoUrl: null,
        status: 'INTEGRITY_MISMATCH',
        message: 'Workshop branding logo failed SHA-256 integrity verification.',
        sha256: requiredSha,
      };
    }
    return {
      logoUrl: `/api/workshop-setup/branding/assets/${encodeURIComponent(asset.id)}`,
      status: 'VERIFIED',
      message: null,
      sha256: actualSha,
    };
  } catch {
    return {
      logoUrl: null,
      status: 'MISSING',
      message: 'Unable to read workshop branding logo from private storage.',
      sha256: requiredSha,
    };
  }
}

export function resolveEffectiveBrandingForBranch(
  state: StoreState,
  branchId: string,
  branchName?: string,
  companyId?: string,
): {
  source: 'DEFAULT' | 'PUBLISHED_VERSION';
  seriesId: string | null;
  versionId: string;
  versionNumber: number;
  config: WorkshopBrandingContent;
  logoSha256Snapshot: string | null;
} {
  const ownerCompany =
    companyId ??
    state.branches.find((b) => b.id === branchId)?.tenantId ??
    state.tenantId;
  const series = (state.brandingSeries ?? []).filter((s) => s.tenantId === ownerCompany);
  const versions = (state.brandingVersions ?? []).filter((v) => v.tenantId === ownerCompany);

  // Branch-scoped published version wins over tenant-wide published version within the same company
  const branchMatch = series
    .filter((s) => s.status === 'ACTIVE' && s.scopeType === 'BRANCH' && s.branchId === branchId && s.activePublishedVersionId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

  const tenantMatch = series
    .filter((s) => s.status === 'ACTIVE' && s.scopeType === 'TENANT' && s.activePublishedVersionId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

  const chosenSeries = branchMatch ?? tenantMatch ?? null;
  if (chosenSeries?.activePublishedVersionId) {
    const version = versions.find((v) => v.id === chosenSeries.activePublishedVersionId);
    if (version) {
      return {
        source: 'PUBLISHED_VERSION',
        seriesId: chosenSeries.id,
        versionId: version.id,
        versionNumber: version.versionNumber,
        config: {
          displayWorkshopName: version.displayWorkshopName,
          ...(version.tagline !== undefined ? { tagline: version.tagline } : {}),
          ...(version.website !== undefined ? { website: version.website } : {}),
          contactPhone: version.contactPhone,
          contactEmail: version.contactEmail,
          addressText: version.addressText,
          registrationNote: version.registrationNote,
          logoAssetId: version.logoAssetId,
          primaryColor: version.primaryColor,
          secondaryColor: version.secondaryColor,
          typographyPreset: version.typographyPreset,
          layoutPreset: version.layoutPreset,
          headerNote: version.headerNote,
          footerNote: version.footerNote,
          customerInstructions: version.customerInstructions,
          warrantyNotes: version.warrantyNotes,
        },
        logoSha256Snapshot: version.logoSha256Snapshot,
      };
    }
  }

  return {
    source: 'DEFAULT',
    seriesId: null,
    versionId: 'builtin-branding-default-v1',
    versionNumber: 0,
    config: getDefaultBrandingContent(branchName),
    logoSha256Snapshot: null,
  };
}

export function resolveEffectiveReportTemplate(
  state: StoreState,
  branchId: string,
  serviceType: string | null | undefined,
  companyId?: string,
): {
  source: 'DEFAULT' | 'PUBLISHED_VERSION';
  seriesId: string | null;
  versionId: string;
  versionNumber: number;
  name: string;
  config: WorkshopReportTemplateContent;
} {
  const ownerCompany =
    companyId ??
    state.branches.find((b) => b.id === branchId)?.tenantId ??
    state.tenantId;
  const series = (state.reportTemplateSeries ?? []).filter(
    (s) => s.tenantId === ownerCompany && s.status === 'ACTIVE' && Boolean(s.activePublishedVersionId),
  );
  const versions = (state.reportTemplateVersions ?? []).filter((v) => v.tenantId === ownerCompany);
  const normSvc = serviceType ? serviceType.trim().toUpperCase() : null;

  // Deterministic precedence:
  // 1) Branch + matching serviceType
  // 2) Branch + all services (null)
  // 3) Tenant + matching serviceType
  // 4) Tenant + all services (null)
  const pick = (fn: (s: (typeof series)[number]) => boolean) =>
    series.filter(fn).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;

  const chosen =
    (normSvc ? pick((s) => s.scopeType === 'BRANCH' && s.branchId === branchId && s.serviceType === normSvc) : null) ??
    pick((s) => s.scopeType === 'BRANCH' && s.branchId === branchId && !s.serviceType) ??
    (normSvc ? pick((s) => s.scopeType === 'TENANT' && s.serviceType === normSvc) : null) ??
    pick((s) => s.scopeType === 'TENANT' && !s.serviceType);

  if (chosen?.activePublishedVersionId) {
    const version = versions.find((v) => v.id === chosen.activePublishedVersionId);
    if (version) {
      return {
        source: 'PUBLISHED_VERSION',
        seriesId: chosen.id,
        versionId: version.id,
        versionNumber: version.versionNumber,
        name: version.name,
        config: {
          sections: version.sections,
          selectedCustomFieldIds: version.selectedCustomFieldIds,
          includeApprovedIntakePhotos: version.includeApprovedIntakePhotos,
          photoPresentation: version.photoPresentation,
          checklistPresentation: version.checklistPresentation,
          showPartSkusToCustomer: version.showPartSkusToCustomer,
        },
      };
    }
  }

  return {
    source: 'DEFAULT',
    seriesId: null,
    versionId: 'builtin-report-template-v1',
    versionNumber: 0,
    name: 'Standard Digital Repair Passport',
    config: getDefaultReportTemplateContent(),
  };
}

export function computeIssuedReportSha256(
  recordWithoutHash: Omit<IssuedReportRecord, 'snapshotSha256'>,
): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(recordWithoutHash))
    .digest('hex');
}

export function buildImmutableIssuedReportSnapshot(
  draft: StoreState,
  params: {
    job: JobCard;
    booking: Booking | null;
    branch: Branch;
    customer: Customer;
    vehicle: Vehicle;
    qcReview: QcReview;
    invoice: Invoice;
    delivery: DeliveryRecord;
    issuer: { id: string; displayName: string; role: UserRole };
    issuedAt: string;
  },
): IssuedReportRecord {
  const { job, booking, branch, customer, vehicle, qcReview, invoice, delivery, issuer, issuedAt } = params;

  const companyId = branch.tenantId;
  const existing = (draft.issuedReports ?? []).find(
    (r) => r.jobId === job.id && r.tenantId === companyId,
  );
  if (existing) {
    return existing;
  }

  const year = issuedAt.slice(0, 4);
  const reportNumber = nextCompanyReportNumber(draft, companyId, year);

  const pinnedTemplate = resolveEffectiveReportTemplate(
    draft,
    job.branchId,
    job.serviceType ?? booking?.serviceType ?? null,
    companyId,
  );
  const pinnedBranding = resolveEffectiveBrandingForBranch(draft, job.branchId, branch.name, companyId);

  // Find pinned config manifest for this job/booking within the same company
  const manifestId = job.configManifestId ?? booking?.configManifestId ?? null;
  const manifest = manifestId
    ? (draft.configManifests ?? []).find((m) => m.manifestId === manifestId && m.tenantId === companyId) ?? null
    : null;

  // Capture accepted evidence references + recorded SHA-256 digests (NO binary blobs in state.json)
  const snapshotEvIds = new Set((qcReview.evidenceSnapshotHashes ?? []).map((h) => h.evidenceId));
  const reqs = draft.jobRequirements.filter((r) => r.jobId === job.id);
  const reqById = new Map(reqs.map((r) => [r.id, r]));
  const acceptedEvidenceRefs: IssuedReportFrozenEvidenceRef[] = draft.evidence
    .filter((e) => {
      if (e.jobId !== job.id) return false;
      if (snapshotEvIds.size > 0) return snapshotEvIds.has(e.id);
      const req = reqById.get(e.requirementId);
      return Boolean(req?.activeEvidenceId === e.id && e.validationStatus === 'PASSED');
    })
    .map((e) => {
      const req = reqById.get(e.requirementId);
      return {
        evidenceId: e.id,
        taskId: e.taskId,
        requirementId: e.requirementId,
        requirementType: e.requirementType,
        labelSnapshot: req?.label ?? e.requirementType,
        originalFilename: e.originalFilename ?? null,
        storedFilename: e.storedFilename ?? null,
        detectedMime: e.detectedMime ?? null,
        recordedSha256: e.sha256 ?? null,
        validationStatus: e.validationStatus,
        uploadedAt: e.uploadedAt,
        reason: e.reason,
      };
    });

  const qcReviewer = draft.users.find((u) => u.id === qcReview.reviewerId);

  const withoutHash: Omit<IssuedReportRecord, 'snapshotSha256'> = {
    id: `rpt_${crypto.randomUUID()}`,
    reportNumber,
    tenantId: companyId,
    jobId: job.id,
    displayNumber: job.displayNumber,
    branchId: job.branchId,
    branchName: branch.name,
    deliveryId: delivery.id,
    reportSchemaVersion: 1,
    rendererVersion: REPORT_RENDERER_VERSION,
    issuedAt,
    issuedByUserId: issuer.id,
    issuedByName: issuer.displayName,
    issuedByRole: issuer.role,
    pinnedConfigManifestId: manifest?.manifestId ?? manifestId,
    pinnedConfigManifestHash: manifest?.dependencyDigest ?? null,
    pinnedReportTemplate: pinnedTemplate,
    pinnedBranding,
    frozenFacts: {
      customer: {
        id: customer.id,
        name: customer.name,
        contact: customer.contact,
      },
      vehicle: {
        id: vehicle.id,
        registration: vehicle.registration,
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        engineVariant: vehicle.engineVariant,
        fuel: vehicle.fuel,
      },
      complaint: job.complaint,
      complaintDetails: job.complaintDetails ?? booking?.complaintDetails ?? null,
      serviceType: job.serviceType ?? booking?.serviceType ?? null,
      odometerKm: booking?.inspection?.odometerKm ?? job.intakeOdometerKm ?? null,
      fuelLevel: booking?.inspection?.fuelLevel ?? job.intakeFuelLevel ?? null,
      inspectionChecklist: booking?.inspection?.checklist ?? [],
      inspectionNotes: booking?.inspection?.notes ?? null,
      diagnosis: job.diagnosis?.trim() || null,
      actualCause: job.actualCause?.trim() || null,
      repairSummary: job.repairSummary?.trim() || null,
      beforeAfterFindings: qcReview.beforeAfterFindings?.trim() || null,
      dtc: job.dtc ?? [],
      diagnosticTests: job.diagnosticTests ?? [],
      customFieldValues: booking?.inspection?.customFieldValues ?? [],
      customChecklistValues: booking?.inspection?.customChecklistValues ?? [],
      customDiagnosticValues: job.customDiagnosticValues ?? [],
      acceptedEvidenceRefs,
      qcReview: {
        id: qcReview.id,
        decision: qcReview.decision,
        reviewedAt: qcReview.reviewedAt,
        reviewedBy: qcReview.reviewerId,
        reviewedByName: qcReviewer?.displayName ?? null,
        notes: qcReview.notes,
      },
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        estimateVersion: invoice.estimateVersion,
        items: invoice.items,
        labourTotalPaise: invoice.labourTotalPaise,
        partsTotalPaise: invoice.partsTotalPaise,
        totalPaise: invoice.totalPaise,
        paymentStatus: invoice.paymentStatus,
        paymentMethod: invoice.paymentMethod ?? null,
        paidAmountPaise: invoice.paidAmountPaise ?? null,
        paidAt: invoice.paidAt ?? null,
        issuedAt: invoice.issuedAt,
      },
      handoverChecklist: delivery.handoverChecklist ?? [],
      serviceRecommendations: delivery.serviceRecommendations ?? [],
      outcomeSummary: delivery.outcomeSummary ?? null,
      deliveredAt: delivery.timestamp,
    },
  };

  return {
    ...withoutHash,
    snapshotSha256: computeIssuedReportSha256(withoutHash),
  };
}

export function buildResolvedBrandingResponse(
  config: AppConfig,
  state: StoreState,
  branchId: string,
  branchName: string,
  frozen?: IssuedReportRecord['pinnedBranding'] | null,
  companyId?: string,
): ResolvedReportBranding {
  const now = new Date().toISOString();
  const targetCompanyId =
    companyId ?? state.branches.find((b) => b.id === branchId)?.tenantId ?? state.tenantId;
  if (frozen) {
    const logo = resolveLogoIntegrity(
      config,
      state,
      frozen.config.logoAssetId,
      frozen.logoSha256Snapshot,
      targetCompanyId,
    );
    return {
      source: 'FROZEN_SNAPSHOT',
      seriesId: frozen.seriesId,
      versionId: frozen.versionId,
      versionNumber: frozen.versionNumber,
      config: frozen.config,
      logoUrl: logo.logoUrl,
      logoIntegrityStatus: logo.status,
      logoIntegrityMessage: logo.message,
      logoSha256: logo.sha256,
      resolvedAt: now,
    };
  }
  const live = resolveEffectiveBrandingForBranch(state, branchId, branchName, targetCompanyId);
  const logo = resolveLogoIntegrity(
    config,
    state,
    live.config.logoAssetId,
    live.logoSha256Snapshot,
    targetCompanyId,
  );
  return {
    source: live.source,
    seriesId: live.seriesId,
    versionId: live.versionId,
    versionNumber: live.versionNumber,
    config: live.config,
    logoUrl: logo.logoUrl,
    logoIntegrityStatus: logo.status,
    logoIntegrityMessage: logo.message,
    logoSha256: logo.sha256,
    resolvedAt: now,
  };
}

export function buildResolvedTemplateResponse(
  state: StoreState,
  branchId: string,
  serviceType: string | null | undefined,
  frozen?: IssuedReportRecord['pinnedReportTemplate'] | null,
  companyId?: string,
): ResolvedReportTemplate {
  const now = new Date().toISOString();
  const targetCompanyId =
    companyId ?? state.branches.find((b) => b.id === branchId)?.tenantId ?? state.tenantId;
  if (frozen) {
    return {
      source: 'FROZEN_SNAPSHOT',
      seriesId: frozen.seriesId,
      versionId: frozen.versionId,
      versionNumber: frozen.versionNumber,
      name: frozen.name,
      config: frozen.config,
      resolvedAt: now,
    };
  }
  const live = resolveEffectiveReportTemplate(state, branchId, serviceType, targetCompanyId);
  return {
    source: live.source,
    seriesId: live.seriesId,
    versionId: live.versionId,
    versionNumber: live.versionNumber,
    name: live.name,
    config: live.config,
    resolvedAt: now,
  };
}

export function createReportAmendment(
  draft: StoreState,
  params: {
    originalReport: IssuedReportRecord;
    amendmentType: ReportAmendmentRecord['amendmentType'];
    summary: string;
    reason: string;
    actor: { id: string; displayName: string; role: UserRole };
    auditLogId: string | null;
  },
): ReportAmendmentRecord {
  assertSafeSetupText(params.summary, 'Amendment summary');
  assertSafeSetupText(params.reason, 'Amendment reason');
  const companyId = params.originalReport.tenantId;
  const now = new Date().toISOString();
  const amendment: ReportAmendmentRecord = {
    id: `amd_${crypto.randomUUID()}`,
    amendmentNumber: nextCompanyAmendmentNumber(draft, companyId, now.slice(0, 4)),
    tenantId: companyId,
    originalReportId: params.originalReport.id,
    originalReportNumber: params.originalReport.reportNumber,
    jobId: params.originalReport.jobId,
    branchId: params.originalReport.branchId,
    amendmentType: params.amendmentType,
    summary: sanitizeSetupText(params.summary),
    reason: sanitizeSetupText(params.reason),
    createdAt: now,
    createdByUserId: params.actor.id,
    createdByName: params.actor.displayName,
    createdByRole: params.actor.role,
    auditLogId: params.auditLogId,
  };
  draft.reportAmendments = draft.reportAmendments ?? [];
  draft.reportAmendments.push(amendment);
  return amendment;
}

export function verifyIssuedReportIntegrity(report: IssuedReportRecord): 'VERIFIED' | 'INTEGRITY_MISMATCH' {
  const { snapshotSha256, ...rest } = report;
  const computed = computeIssuedReportSha256(rest);
  return computed === snapshotSha256 ? 'VERIFIED' : 'INTEGRITY_MISMATCH';
}
