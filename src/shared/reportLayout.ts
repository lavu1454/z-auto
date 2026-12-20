import type {
  EffectiveReportRenderModel,
  ReportChecklistPresentation,
  ReportLayoutPreset,
  ReportPhotoPresentation,
  ReportSectionCatalogEntry,
  ReportSectionId,
  ReportTypographyPreset,
  ResolvedReportBranding,
  ResolvedReportSection,
  ResolvedReportTemplate,
  WorkshopBrandingContent,
  WorkshopCustomChecklistValue,
  WorkshopCustomFieldValue,
  WorkshopReportTemplateContent,
} from './types.ts';

export const FIXED_HEADER_SECTION_ID: ReportSectionId = 'vehicle_details';

export const REPORT_SECTION_CATALOG: ReportSectionCatalogEntry[] = [
  {
    sectionId: 'vehicle_details',
    defaultLabel: 'Vehicle & Job Details',
    description:
      'Core vehicle registration, make/model, odometer, branch, and job identifier. Fixed at the top of the report header band.',
    protected: true,
    fixedPosition: true,
    positionNote: 'Pinned at top identity header band',
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 0,
  },
  {
    sectionId: 'complaint',
    defaultLabel: 'Reported Complaint',
    description: 'Customer-reported concern and intake context recorded at arrival.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 1,
  },
  {
    sectionId: 'inspection_findings',
    defaultLabel: 'Inspection Findings',
    description: 'Structured intake inspection checklist results and arrival observations.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 2,
  },
  {
    sectionId: 'diagnosis',
    defaultLabel: 'Diagnosis & Root Cause',
    description: 'Technical diagnosis, DTC codes, and confirmed root cause.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 3,
  },
  {
    sectionId: 'measurements',
    defaultLabel: 'Diagnostic Measurements',
    description: 'Recorded numeric and instrument readings captured during diagnosis.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 4,
  },
  {
    sectionId: 'repair_work',
    defaultLabel: 'Repair Work Performed',
    description: 'Summary of completed work and before/after findings.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 5,
  },
  {
    sectionId: 'approved_parts',
    defaultLabel: 'Approved Parts & Consumables',
    description: 'Parts and consumables recorded on the approved invoice and repair tasks.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 6,
  },
  {
    sectionId: 'custom_fields',
    defaultLabel: 'Workshop Custom Fields',
    description: 'Opt-in customer-approved custom intake, diagnostic, and task fields only.',
    protected: false,
    requiresOptIn: true,
    defaultEnabled: true,
    defaultOrder: 7,
  },
  {
    sectionId: 'intake_photos',
    defaultLabel: 'Arrival Photographs',
    description: 'Opt-in customer-approved intake photographs (never counted as repair proof).',
    protected: false,
    requiresOptIn: true,
    defaultEnabled: false,
    defaultOrder: 8,
  },
  {
    sectionId: 'repair_evidence',
    defaultLabel: 'Verified Repair Evidence',
    description: 'Accepted repair proof references with live SHA-256 integrity status and mandatory warnings.',
    protected: true,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 9,
  },
  {
    sectionId: 'independent_qc',
    defaultLabel: 'Independent QC Decision',
    description: 'Protected final quality-control approval record. Cannot be hidden or altered.',
    protected: true,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 10,
  },
  {
    sectionId: 'billing_summary',
    defaultLabel: 'Invoice & Payment Summary',
    description: 'Protected read-only billing totals and payment status from the verified invoice.',
    protected: true,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 11,
  },
  {
    sectionId: 'customer_instructions',
    defaultLabel: 'Customer Instructions & Warranty',
    description: 'Approved post-service guidance, handover items, and warranty notes.',
    protected: false,
    requiresOptIn: false,
    defaultEnabled: true,
    defaultOrder: 12,
  },
];

export const PROTECTED_REPORT_SECTION_IDS = new Set<ReportSectionId>(
  REPORT_SECTION_CATALOG.filter((s) => s.protected).map((s) => s.sectionId),
);

export function getDefaultReportTemplateContent(): WorkshopReportTemplateContent {
  return {
    sections: REPORT_SECTION_CATALOG.map((s) => ({
      sectionId: s.sectionId,
      enabled: s.defaultEnabled,
      order: s.defaultOrder,
      displayLabel: s.defaultLabel,
    })),
    selectedCustomFieldIds: [],
    includeApprovedIntakePhotos: false,
    photoPresentation: 'GRID_2COL',
    checklistPresentation: 'TABLE',
    showPartSkusToCustomer: false,
  };
}

export interface EffectiveBrandingLayoutTokens {
  primaryColor: string;
  secondaryColor: string;
  typographyPreset: ReportTypographyPreset;
  typographyClass: string;
  layoutPreset: ReportLayoutPreset;
  layoutFrameClass: string;
  densitySpacingClass: string;
  densityTextClass: string;
  cardPaddingClass: string;
  previewTextClass: string;
  headerAccentStyle: 'TOP_RULE' | 'BORDERED' | 'COMPACT';
}

export interface ResolvedEffectiveReportLayout {
  templateSource: 'DEFAULT' | 'PUBLISHED_VERSION' | 'FROZEN_SNAPSHOT';
  templateVersionId: string;
  templateVersionNumber: number;
  templateName: string;
  headerSection: ResolvedReportSection;
  allSections: ResolvedReportSection[];
  orderedBodySections: ResolvedReportSection[];
  hiddenOptionalSectionIds: ReportSectionId[];
  sectionById: Record<ReportSectionId, ResolvedReportSection>;
  isCustomFieldSelectionRestricted: boolean;
  selectedCustomFieldIds: string[];
  intakePhotoTemplateAllowed: boolean;
  includeApprovedIntakePhotos: boolean;
  photoPresentation: ReportPhotoPresentation;
  photoGridClass: string;
  intakePhotoGridClass: string;
  photoImageMaxHeightClass: string;
  checklistPresentation: ReportChecklistPresentation;
  showPartSkusToCustomer: boolean;
  branding: EffectiveBrandingLayoutTokens;
}

const CATALOG_BY_ID = new Map<ReportSectionId, ReportSectionCatalogEntry>(
  REPORT_SECTION_CATALOG.map((entry) => [entry.sectionId, entry]),
);

function normalizeLabel(raw: string | undefined | null, fallback: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed || fallback;
}

function getTypographyClass(preset: ReportTypographyPreset): string {
  return preset === 'CLASSIC_SERIF' ? 'font-serif' : 'font-sans';
}

export function resolveBrandingLayoutTokens(
  branding?: WorkshopBrandingContent | null,
): EffectiveBrandingLayoutTokens {
  const primaryColor = branding?.primaryColor || '#155EEF';
  const secondaryColor = branding?.secondaryColor || '#0F172A';
  const typographyPreset: ReportTypographyPreset = branding?.typographyPreset ?? 'INTER';
  const layoutPreset: ReportLayoutPreset = branding?.layoutPreset ?? 'EXECUTIVE_A4';

  const layoutFrameClass =
    layoutPreset === 'CLASSIC_BORDERED'
      ? 'border-2 border-[#0F172A] rounded-lg p-3 sm:p-4'
      : layoutPreset === 'EXECUTIVE_A4'
        ? 'border-t-4 pt-3'
        : 'p-1';

  const densitySpacingClass = layoutPreset === 'COMPACT_A4' ? 'space-y-3' : 'space-y-5';
  const densityTextClass = layoutPreset === 'COMPACT_A4' ? 'text-[12px]' : 'text-[13px]';
  const cardPaddingClass = layoutPreset === 'COMPACT_A4' ? 'p-3' : 'p-4';
  const previewTextClass = layoutPreset === 'COMPACT_A4' ? 'text-[10.5px]' : 'text-[11.5px]';
  const headerAccentStyle =
    layoutPreset === 'CLASSIC_BORDERED'
      ? 'BORDERED'
      : layoutPreset === 'COMPACT_A4'
        ? 'COMPACT'
        : 'TOP_RULE';

  return {
    primaryColor,
    secondaryColor,
    typographyPreset,
    typographyClass: getTypographyClass(typographyPreset),
    layoutPreset,
    layoutFrameClass,
    densitySpacingClass,
    densityTextClass,
    cardPaddingClass,
    previewTextClass,
    headerAccentStyle,
  };
}

export function resolveEffectiveReportLayout(
  template: Pick<ResolvedReportTemplate, 'source' | 'versionId' | 'versionNumber' | 'name' | 'config'> | null | undefined,
  branding?: Pick<ResolvedReportBranding, 'config'> | WorkshopBrandingContent | null,
): ResolvedEffectiveReportLayout {
  const templateSource = template?.source ?? 'DEFAULT';
  const config = template?.config ?? getDefaultReportTemplateContent();
  const brandingContent: WorkshopBrandingContent | null = branding
    ? 'config' in branding
      ? branding.config
      : branding
    : null;

  const configuredById = new Map<ReportSectionId, { enabled: boolean; order: number; displayLabel: string }>();
  for (const s of config.sections ?? []) {
    if (!CATALOG_BY_ID.has(s.sectionId)) continue;
    configuredById.set(s.sectionId, {
      enabled: Boolean(s.enabled),
      order: typeof s.order === 'number' && Number.isFinite(s.order) ? s.order : 999,
      displayLabel: s.displayLabel,
    });
  }

  const normalized: ResolvedReportSection[] = REPORT_SECTION_CATALOG.map((entry) => {
    const raw = configuredById.get(entry.sectionId);
    const fixedPosition = Boolean(entry.fixedPosition);
    return {
      sectionId: entry.sectionId,
      enabled: entry.protected ? true : raw ? raw.enabled : entry.defaultEnabled,
      order: fixedPosition ? -1 : raw ? raw.order : entry.defaultOrder,
      displayLabel: normalizeLabel(raw?.displayLabel, entry.defaultLabel),
      protected: entry.protected,
      fixedPosition,
      requiresOptIn: entry.requiresOptIn,
    };
  });

  const sorted = normalized.slice().sort((a, b) => {
    if (a.fixedPosition && !b.fixedPosition) return -1;
    if (!a.fixedPosition && b.fixedPosition) return 1;
    if (a.order !== b.order) return a.order - b.order;
    const defA = CATALOG_BY_ID.get(a.sectionId)?.defaultOrder ?? 0;
    const defB = CATALOG_BY_ID.get(b.sectionId)?.defaultOrder ?? 0;
    return defA - defB;
  });

  const allSections: ResolvedReportSection[] = sorted.map((s, idx) => ({
    ...s,
    order: idx,
  }));

  const sectionById = {} as Record<ReportSectionId, ResolvedReportSection>;
  for (const s of allSections) {
    sectionById[s.sectionId] = s;
  }

  const headerSection = sectionById[FIXED_HEADER_SECTION_ID];
  const orderedBodySections = allSections.filter(
    (s) => s.sectionId !== FIXED_HEADER_SECTION_ID && s.enabled,
  );
  const hiddenOptionalSectionIds = allSections
    .filter((s) => s.sectionId !== FIXED_HEADER_SECTION_ID && !s.protected && !s.enabled)
    .map((s) => s.sectionId);

  const isCustomFieldSelectionRestricted = templateSource !== 'DEFAULT';
  const selectedCustomFieldIds = Array.from(
    new Set((config.selectedCustomFieldIds ?? []).map((id) => id.trim()).filter(Boolean)),
  );

  const intakeSectionEnabled = Boolean(sectionById.intake_photos?.enabled);
  const includeApprovedIntakePhotos =
    Boolean(config.includeApprovedIntakePhotos) && intakeSectionEnabled;

  // For built-in DEFAULT templates (no custom template published), preserve pre-Phase-7
  // opt-in intake photo behavior when staff explicitly checks the opt-in box.
  const intakePhotoTemplateAllowed = isCustomFieldSelectionRestricted
    ? includeApprovedIntakePhotos
    : true;

  const photoPresentation: ReportPhotoPresentation =
    config.photoPresentation === 'COMPACT_LIST' ? 'COMPACT_LIST' : 'GRID_2COL';
  const checklistPresentation: ReportChecklistPresentation =
    config.checklistPresentation === 'COMPACT' ? 'COMPACT' : 'TABLE';

  return {
    templateSource,
    templateVersionId: template?.versionId ?? 'builtin-report-template-v1',
    templateVersionNumber: template?.versionNumber ?? 0,
    templateName: template?.name ?? 'Standard Digital Repair Passport',
    headerSection,
    allSections,
    orderedBodySections,
    hiddenOptionalSectionIds,
    sectionById,
    isCustomFieldSelectionRestricted,
    selectedCustomFieldIds,
    intakePhotoTemplateAllowed,
    includeApprovedIntakePhotos,
    photoPresentation,
    photoGridClass:
      photoPresentation === 'COMPACT_LIST'
        ? 'grid grid-cols-1 gap-2'
        : 'grid grid-cols-1 md:grid-cols-2 gap-3',
    intakePhotoGridClass:
      photoPresentation === 'COMPACT_LIST'
        ? 'grid grid-cols-1 gap-2'
        : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5',
    photoImageMaxHeightClass: photoPresentation === 'COMPACT_LIST' ? 'max-h-28' : 'max-h-48',
    checklistPresentation,
    showPartSkusToCustomer: Boolean(config.showPartSkusToCustomer),
    branding: resolveBrandingLayoutTokens(brandingContent),
  };
}

export function isCustomFieldAllowedInReport(
  field: Pick<WorkshopCustomFieldValue, 'fieldId' | 'customerDisplayAllowedSnapshot'>,
  layout: ResolvedEffectiveReportLayout,
  customerPreview: boolean,
  includeApprovedCustomFields: boolean,
): boolean {
  if (!customerPreview) return true;
  if (!includeApprovedCustomFields) return false;
  if (field.customerDisplayAllowedSnapshot !== true) return false;
  if (!layout.sectionById.custom_fields?.enabled) return false;
  if (layout.isCustomFieldSelectionRestricted) {
    return layout.selectedCustomFieldIds.includes(field.fieldId);
  }
  return true;
}

export function isCustomChecklistAllowedInReport(
  item: Pick<WorkshopCustomChecklistValue, 'itemId' | 'customerDisplayAllowedSnapshot'>,
  layout: ResolvedEffectiveReportLayout,
  customerPreview: boolean,
  includeApprovedCustomFields: boolean,
): boolean {
  if (!customerPreview) return true;
  if (!includeApprovedCustomFields) return false;
  if (item.customerDisplayAllowedSnapshot !== true) return false;
  if (!layout.sectionById.custom_fields?.enabled) return false;
  if (layout.isCustomFieldSelectionRestricted) {
    // Only show custom checklists when explicitly selected or when custom_fields section is enabled without hiding
    return layout.selectedCustomFieldIds.length > 0
      ? layout.selectedCustomFieldIds.includes(item.itemId)
      : false;
  }
  return true;
}

export function buildEffectiveReportRenderModel(params: {
  audience: 'CUSTOMER' | 'STAFF';
  template: Pick<ResolvedReportTemplate, 'source' | 'versionId' | 'versionNumber' | 'name' | 'config'> | null | undefined;
  branding?: Pick<ResolvedReportBranding, 'config'> | WorkshopBrandingContent | null;
  availableCustomFields?: Array<{
    fieldId: string;
    customerDisplayAllowedSnapshot?: boolean;
  }>;
  availableIntakePhotos?: Array<{
    fieldId: string;
    attachmentId: string;
    customerDisplayAllowed: boolean;
  }>;
  hasMandatoryIntegrityWarning?: boolean;
}): EffectiveReportRenderModel {
  const layout = resolveEffectiveReportLayout(params.template, params.branding);
  const isCustomer = params.audience === 'CUSTOMER';

  const visibleSections = (isCustomer ? layout.orderedBodySections : layout.allSections.filter((s) => s.sectionId !== FIXED_HEADER_SECTION_ID))
    .map((s) => ({
      sectionId: s.sectionId,
      displayLabel: s.displayLabel,
      order: s.order,
      protected: s.protected,
      fixedPosition: s.fixedPosition,
      enabledInTemplate: s.enabled,
      renderedInView: isCustomer ? s.enabled : true,
    }));

  const selectedSet = new Set(layout.selectedCustomFieldIds);
  const includedCustomFieldIds: string[] = [];
  const excludedCustomFieldIds: string[] = [];
  const seenFields = new Set<string>();
  for (const f of params.availableCustomFields ?? []) {
    if (seenFields.has(f.fieldId)) continue;
    seenFields.add(f.fieldId);
    const allowedByPrivacy = f.customerDisplayAllowedSnapshot === true;
    const allowedBySection = Boolean(layout.sectionById.custom_fields?.enabled);
    const allowedByTemplate = !layout.isCustomFieldSelectionRestricted || selectedSet.has(f.fieldId);
    const allowed = isCustomer ? allowedByPrivacy && allowedBySection && allowedByTemplate : true;
    if (allowed) includedCustomFieldIds.push(f.fieldId);
    else excludedCustomFieldIds.push(f.fieldId);
  }

  const eligibleIntakePhotoCount = (params.availableIntakePhotos ?? []).filter((p) =>
    isCustomer ? p.customerDisplayAllowed === true && layout.intakePhotoTemplateAllowed : true,
  ).length;

  return {
    audience: params.audience,
    templateSource: layout.templateSource,
    templateVersionId: layout.templateVersionId,
    templateVersionNumber: layout.templateVersionNumber,
    templateName: layout.templateName,
    headerSection: {
      sectionId: layout.headerSection.sectionId,
      displayLabel: layout.headerSection.displayLabel,
      protected: true,
      fixedPosition: true,
    },
    orderedVisibleSectionIds: [
      layout.headerSection.sectionId,
      ...visibleSections.filter((s) => s.renderedInView).map((s) => s.sectionId),
    ],
    hiddenOptionalSectionIds: layout.hiddenOptionalSectionIds,
    sections: visibleSections,
    includedCustomFieldIds,
    excludedCustomFieldIds,
    isCustomFieldSelectionRestricted: layout.isCustomFieldSelectionRestricted,
    intakePhotosIncluded: isCustomer ? layout.intakePhotoTemplateAllowed : true,
    eligibleIntakePhotoCount,
    photoPresentation: layout.photoPresentation,
    checklistPresentation: layout.checklistPresentation,
    showPartSkusToCustomer: layout.showPartSkusToCustomer,
    layoutPreset: layout.branding.layoutPreset,
    typographyPreset: layout.branding.typographyPreset,
    primaryColor: layout.branding.primaryColor,
    secondaryColor: layout.branding.secondaryColor,
    mandatoryWarningsProtected: true,
    hasMandatoryIntegrityWarning: Boolean(params.hasMandatoryIntegrityWarning),
  };
}
