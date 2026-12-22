import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  History,
  Image as ImageIcon,
  Lock,
  Mail,
  MapPin,
  Palette,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { AuthorizedLogoPreview } from '../ui/BrandingLogo';
import {
  FIXED_HEADER_SECTION_ID,
  resolveEffectiveReportLayout,
} from '../../shared/reportLayout';
import type {
  PublicUser,
  ReportChecklistPresentation,
  ReportDesignerOverviewResponse,
  ReportLayoutPreset,
  ReportPhotoPresentation,
  ReportTemplateSectionConfig,
  ReportTypographyPreset,
  WorkshopBrandingAsset,
  WorkshopBrandingContent,
  WorkshopBrandingSeries,
  WorkshopReportTemplateContent,
  WorkshopReportTemplateSeries,
  WorkshopSetupScopeType,
} from '../../shared/types';

interface ReportDesignerPanelProps {
  user: PublicUser;
  branches: Array<{ id: string; name: string }>;
  serviceTypes: string[];
  onBrandingUpdated?: () => void;
}

type SubTab = 'branding' | 'templates';

const TYPOGRAPHY_OPTIONS: Array<{ value: ReportTypographyPreset; label: string; cssFont: string }> = [
  { value: 'INTER', label: 'Modern Sans (Inter)', cssFont: 'font-sans' },
  { value: 'SYSTEM_SANS', label: 'Clean System Sans', cssFont: 'font-sans' },
  { value: 'CLASSIC_SERIF', label: 'Classic Serif', cssFont: 'font-serif' },
];

const LAYOUT_OPTIONS: Array<{ value: ReportLayoutPreset; label: string; desc: string }> = [
  { value: 'EXECUTIVE_A4', label: 'Executive A4', desc: 'Accent top rule and structured summary band.' },
  { value: 'COMPACT_A4', label: 'Compact A4', desc: 'Tighter spacing for single-page printouts.' },
  { value: 'CLASSIC_BORDERED', label: 'Classic Bordered', desc: 'Framed outer border with formal header.' },
];

export const ReportDesignerPanel: React.FC<ReportDesignerPanelProps> = ({
  branches,
  serviceTypes,
  onBrandingUpdated,
}) => {
  const [overview, setOverview] = useState<ReportDesignerOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [subTab, setSubTab] = useState<SubTab>('branding');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Branding editor state
  const [selectedBrandingId, setSelectedBrandingId] = useState<string | null>(null);
  const [brandingName, setBrandingName] = useState('');
  const [brandingScope, setBrandingScope] = useState<WorkshopSetupScopeType>('BRANCH');
  const [brandingBranchId, setBrandingBranchId] = useState<string>('');
  const [brandingForm, setBrandingForm] = useState<WorkshopBrandingContent | null>(null);
  const [brandingChangeSummary, setBrandingChangeSummary] = useState('');
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Report template editor state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [templateScope, setTemplateScope] = useState<WorkshopSetupScopeType>('BRANCH');
  const [templateBranchId, setTemplateBranchId] = useState<string>('');
  const [templateServiceType, setTemplateServiceType] = useState<string>('');
  const [templateForm, setTemplateForm] = useState<WorkshopReportTemplateContent | null>(null);
  const [templateChangeSummary, setTemplateChangeSummary] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [previewLogoUrl, setPreviewLogoUrl] = useState<string | null>(null);

  const activePreviewLogoAssetId =
    brandingForm?.logoAssetId ?? overview?.defaultBranding.logoAssetId ?? null;

  useEffect(() => {
    if (!activePreviewLogoAssetId) {
      setPreviewLogoUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    api
      .fetchBrandingAssetBlob(activePreviewLogoAssetId)
      .then(({ blob }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewLogoUrl(objectUrl);
      })
      .catch(() => {
        if (!active) return;
        setPreviewLogoUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activePreviewLogoAssetId]);

  useEffect(() => {
    if (subTab === 'templates' && templateForm) {
      document.body.classList.add('report-preview-print-active');
      return () => {
        document.body.classList.remove('report-preview-print-active');
      };
    }
    document.body.classList.remove('report-preview-print-active');
    return undefined;
  }, [subTab, templateForm]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getReportDesignerOverview();
      setOverview(res);
      const defaultBranch = res.manageableBranchIds[0] ?? branches[0]?.id ?? '';
      setBrandingBranchId((prev) => prev || defaultBranch);
      setTemplateBranchId((prev) => prev || defaultBranch);
      const preferredBranding =
        res.brandingSeries.find((s) => s.activePublishedVersionId && s.draft) ??
        res.brandingSeries.find((s) => s.draft) ??
        null;
      setSelectedBrandingId((prev) => {
        if (prev && res.brandingSeries.some((s) => s.id === prev)) return prev;
        return preferredBranding?.id ?? null;
      });
      setBrandingForm((prev) => {
        if (prev) return prev;
        if (preferredBranding?.draft) {
          return {
            displayWorkshopName: preferredBranding.draft.displayWorkshopName,
            tagline: preferredBranding.draft.tagline ?? '',
            website: preferredBranding.draft.website ?? '',
            contactPhone: preferredBranding.draft.contactPhone,
            contactEmail: preferredBranding.draft.contactEmail,
            addressText: preferredBranding.draft.addressText,
            registrationNote: preferredBranding.draft.registrationNote,
            logoAssetId: preferredBranding.draft.logoAssetId,
            primaryColor: preferredBranding.draft.primaryColor,
            secondaryColor: preferredBranding.draft.secondaryColor,
            typographyPreset: preferredBranding.draft.typographyPreset,
            layoutPreset: preferredBranding.draft.layoutPreset,
            headerNote: preferredBranding.draft.headerNote,
            footerNote: preferredBranding.draft.footerNote,
            customerInstructions: preferredBranding.draft.customerInstructions,
            warrantyNotes: preferredBranding.draft.warrantyNotes,
          };
        }
        return res.defaultBranding;
      });
      if (preferredBranding && !brandingName) {
        setBrandingName(preferredBranding.draft?.name ?? preferredBranding.name);
        setBrandingScope(preferredBranding.scopeType);
        if (preferredBranding.branchId) {
          setBrandingBranchId(preferredBranding.branchId);
        }
      }
      setTemplateForm((prev) => prev ?? res.defaultTemplate);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to load Report & Branding settings.',
      });
    } finally {
      setLoading(false);
    }
  }, [branches]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const activeBrandingSeries: WorkshopBrandingSeries | null = useMemo(() => {
    if (!overview || !selectedBrandingId) return null;
    return overview.brandingSeries.find((s) => s.id === selectedBrandingId) ?? null;
  }, [overview, selectedBrandingId]);

  const activeBrandingVersions = useMemo(() => {
    if (!overview || !activeBrandingSeries) return [];
    return overview.brandingVersions
      .filter((v) => v.seriesId === activeBrandingSeries.id)
      .slice()
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }, [overview, activeBrandingSeries]);

  const activeTemplateSeries: WorkshopReportTemplateSeries | null = useMemo(() => {
    if (!overview || !selectedTemplateId) return null;
    return overview.reportTemplateSeries.find((s) => s.id === selectedTemplateId) ?? null;
  }, [overview, selectedTemplateId]);

  const activeTemplateVersions = useMemo(() => {
    if (!overview || !activeTemplateSeries) return [];
    return overview.reportTemplateVersions
      .filter((v) => v.seriesId === activeTemplateSeries.id)
      .slice()
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }, [overview, activeTemplateSeries]);

  const availableAssets: WorkshopBrandingAsset[] = useMemo(() => {
    if (!overview) return [];
    return overview.brandingAssets.filter((a) =>
      brandingScope === 'TENANT'
        ? a.scopeType === 'TENANT'
        : a.scopeType === 'TENANT' || a.branchId === brandingBranchId,
    );
  }, [overview, brandingScope, brandingBranchId]);

  const selectBrandingSeries = (series: WorkshopBrandingSeries) => {
    setSelectedBrandingId(series.id);
    setBrandingName(series.draft?.name ?? series.name);
    setBrandingScope(series.scopeType);
    setBrandingBranchId(series.branchId ?? overview?.manageableBranchIds[0] ?? '');
    if (series.draft) {
      setBrandingForm({
        displayWorkshopName: series.draft.displayWorkshopName,
        tagline: series.draft.tagline ?? '',
        website: series.draft.website ?? '',
        contactPhone: series.draft.contactPhone,
        contactEmail: series.draft.contactEmail,
        addressText: series.draft.addressText,
        registrationNote: series.draft.registrationNote,
        logoAssetId: series.draft.logoAssetId,
        primaryColor: series.draft.primaryColor,
        secondaryColor: series.draft.secondaryColor,
        typographyPreset: series.draft.typographyPreset,
        layoutPreset: series.draft.layoutPreset,
        headerNote: series.draft.headerNote,
        footerNote: series.draft.footerNote,
        customerInstructions: series.draft.customerInstructions,
        warrantyNotes: series.draft.warrantyNotes,
      });
    }
    setBrandingChangeSummary(series.draft?.changeSummary ?? '');
    setNotice(null);
  };

  const startNewBranding = () => {
    if (!overview) return;
    setSelectedBrandingId(null);
    setBrandingName('');
    const nextScope: WorkshopSetupScopeType = overview.canManageTenant ? 'TENANT' : 'BRANCH';
    setBrandingScope(nextScope);
    setBrandingBranchId(overview.manageableBranchIds[0] ?? '');
    setBrandingForm({ ...overview.defaultBranding });
    setBrandingChangeSummary('');
    setNotice(null);
  };

  const selectTemplateSeries = (series: WorkshopReportTemplateSeries) => {
    setSelectedTemplateId(series.id);
    setTemplateName(series.draft?.name ?? series.name);
    setTemplateScope(series.scopeType);
    setTemplateBranchId(series.branchId ?? overview?.manageableBranchIds[0] ?? '');
    setTemplateServiceType(series.serviceType ?? '');
    if (series.draft) {
      setTemplateForm({
        sections: series.draft.sections.map((s) => ({ ...s })),
        selectedCustomFieldIds: [...series.draft.selectedCustomFieldIds],
        includeApprovedIntakePhotos: series.draft.includeApprovedIntakePhotos,
        photoPresentation: series.draft.photoPresentation,
        checklistPresentation: series.draft.checklistPresentation,
        showPartSkusToCustomer: series.draft.showPartSkusToCustomer,
      });
    }
    setTemplateChangeSummary(series.draft?.changeSummary ?? '');
    setNotice(null);
  };

  const startNewTemplate = () => {
    if (!overview) return;
    setSelectedTemplateId(null);
    setTemplateName('');
    const nextScope: WorkshopSetupScopeType = overview.canManageTenant ? 'TENANT' : 'BRANCH';
    setTemplateScope(nextScope);
    setTemplateBranchId(overview.manageableBranchIds[0] ?? '');
    setTemplateServiceType('');
    setTemplateForm({
      ...overview.defaultTemplate,
      sections: overview.defaultTemplate.sections.map((s) => ({ ...s })),
      selectedCustomFieldIds: [],
    });
    setTemplateChangeSummary('');
    setNotice(null);
  };

  const handleUploadLogo = async (file: File) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.uploadBrandingLogo({
        file,
        filename: file.name,
        scopeType: brandingScope,
        branchId: brandingScope === 'BRANCH' ? brandingBranchId : null,
      });
      setBrandingForm((prev) => (prev ? { ...prev, logoAssetId: res.asset.id } : prev));
      await loadOverview();
      setNotice({
        kind: 'success',
        text: `Logo "${res.asset.originalFilename}" validated (${res.asset.width}x${res.asset.height}px) and stored with SHA-256 verification.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Logo upload failed.',
      });
    } finally {
      setBusy(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleSaveBranding = async () => {
    if (!brandingForm) return;
    if (brandingName.trim().length < 2) {
      setNotice({ kind: 'error', text: 'Enter a branding profile name (at least 2 characters).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      if (!activeBrandingSeries) {
        const created = await api.createBrandingSeries({
          ...brandingForm,
          name: brandingName.trim(),
          scopeType: brandingScope,
          branchId: brandingScope === 'BRANCH' ? brandingBranchId : null,
        });
        await loadOverview();
        setSelectedBrandingId(created.id);
        setNotice({ kind: 'success', text: `Created branding draft "${created.name}".` });
      } else {
        const saved = await api.saveBrandingDraft(activeBrandingSeries.id, {
          ...brandingForm,
          expectedDraftRevision: activeBrandingSeries.draftRevision,
          name: brandingName.trim(),
          scopeType: activeBrandingSeries.scopeType,
          branchId: activeBrandingSeries.branchId,
          changeSummary: brandingChangeSummary.trim() || undefined,
        });
        await loadOverview();
        setSelectedBrandingId(saved.id);
        setNotice({ kind: 'success', text: `Saved branding draft (rev ${saved.draftRevision}).` });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save branding draft.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePublishBranding = async () => {
    if (!activeBrandingSeries || !brandingForm) return;
    setBusy(true);
    setNotice(null);
    try {
      const saved = await api.saveBrandingDraft(activeBrandingSeries.id, {
        ...brandingForm,
        expectedDraftRevision: activeBrandingSeries.draftRevision,
        name: brandingName.trim() || activeBrandingSeries.name,
        scopeType: activeBrandingSeries.scopeType,
        branchId: activeBrandingSeries.branchId,
        changeSummary: brandingChangeSummary.trim() || undefined,
      });
      const published = await api.publishBranding(saved.id, {
        expectedDraftRevision: saved.draftRevision,
        changeSummary: brandingChangeSummary.trim() || undefined,
      });
      await loadOverview();
      setSelectedBrandingId(published.series.id);
      onBrandingUpdated?.();
      setNotice({
        kind: 'success',
        text: `Published branding "${published.version.name}" v${published.version.versionNumber}. Future delivered reports will pin this version.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to publish branding version.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevertBranding = async (versionId: string, versionNumber: number) => {
    if (!activeBrandingSeries) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.revertBranding(activeBrandingSeries.id, {
        versionId,
        changeSummary: `Restored from branding v${versionNumber}`,
      });
      await loadOverview();
      selectBrandingSeries(res.series);
      onBrandingUpdated?.();
      setNotice({
        kind: 'success',
        text: `Restored v${versionNumber} as new immutable version v${res.version.versionNumber}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to restore branding version.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMoveSection = (sectionId: string, dir: -1 | 1) => {
    if (sectionId === FIXED_HEADER_SECTION_ID) return;
    setTemplateForm((prev) => {
      if (!prev) return prev;
      const ordered = prev.sections.slice().sort((a, b) => a.order - b.order);
      const idx = ordered.findIndex((s) => s.sectionId === sectionId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= ordered.length) return prev;
      if (ordered[target]?.sectionId === FIXED_HEADER_SECTION_ID) return prev;
      const copy = ordered.slice();
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return { ...prev, sections: copy.map((s, i) => ({ ...s, order: i })) };
    });
  };

  const updateSection = (
    sectionId: string,
    patch: Partial<Pick<ReportTemplateSectionConfig, 'enabled' | 'displayLabel'>>,
  ) => {
    setTemplateForm((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: prev.sections.map((s) => (s.sectionId === sectionId ? { ...s, ...patch } : s)),
      };
    });
  };

  const toggleCustomField = (fieldId: string) => {
    setTemplateForm((prev) => {
      if (!prev) return prev;
      const exists = prev.selectedCustomFieldIds.includes(fieldId);
      return {
        ...prev,
        selectedCustomFieldIds: exists
          ? prev.selectedCustomFieldIds.filter((id) => id !== fieldId)
          : [...prev.selectedCustomFieldIds, fieldId],
      };
    });
  };

  const handleSaveTemplate = async () => {
    if (!templateForm) return;
    if (templateName.trim().length < 2) {
      setNotice({ kind: 'error', text: 'Enter a template name (at least 2 characters).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      if (!activeTemplateSeries) {
        const created = await api.createReportTemplateSeries({
          ...templateForm,
          name: templateName.trim(),
          scopeType: templateScope,
          branchId: templateScope === 'BRANCH' ? templateBranchId : null,
          serviceType: templateServiceType.trim() || null,
        });
        await loadOverview();
        setSelectedTemplateId(created.id);
        setNotice({ kind: 'success', text: `Created report template draft "${created.name}".` });
      } else {
        const saved = await api.saveReportTemplateDraft(activeTemplateSeries.id, {
          ...templateForm,
          expectedDraftRevision: activeTemplateSeries.draftRevision,
          name: templateName.trim(),
          scopeType: activeTemplateSeries.scopeType,
          branchId: activeTemplateSeries.branchId,
          serviceType: templateServiceType.trim() || null,
          changeSummary: templateChangeSummary.trim() || undefined,
        });
        await loadOverview();
        setSelectedTemplateId(saved.id);
        setNotice({ kind: 'success', text: `Saved template draft (rev ${saved.draftRevision}).` });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save report template draft.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePublishTemplate = async () => {
    if (!activeTemplateSeries || !templateForm) return;
    setBusy(true);
    setNotice(null);
    try {
      const saved = await api.saveReportTemplateDraft(activeTemplateSeries.id, {
        ...templateForm,
        expectedDraftRevision: activeTemplateSeries.draftRevision,
        name: templateName.trim() || activeTemplateSeries.name,
        scopeType: activeTemplateSeries.scopeType,
        branchId: activeTemplateSeries.branchId,
        serviceType: templateServiceType.trim() || null,
        changeSummary: templateChangeSummary.trim() || undefined,
      });
      const published = await api.publishReportTemplate(saved.id, {
        expectedDraftRevision: saved.draftRevision,
        changeSummary: templateChangeSummary.trim() || undefined,
      });
      await loadOverview();
      setSelectedTemplateId(published.series.id);
      setNotice({
        kind: 'success',
        text: `Published report template "${published.version.name}" v${published.version.versionNumber}. Existing issued reports remain pinned to their original version.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to publish report template.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevertTemplate = async (versionId: string, versionNumber: number) => {
    if (!activeTemplateSeries) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.revertReportTemplate(activeTemplateSeries.id, {
        versionId,
        changeSummary: `Restored from report template v${versionNumber}`,
      });
      await loadOverview();
      selectTemplateSeries(res.series);
      setNotice({
        kind: 'success',
        text: `Restored v${versionNumber} as new immutable version v${res.version.versionNumber}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to restore template version.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-[#DCE4EE] rounded-xl p-6 text-[13px] text-[#475569]">
        Loading Report &amp; Branding configuration...
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-[13px] text-red-900">
        Unable to load Report &amp; Branding settings.
      </div>
    );
  }

  const branchLabel = (branchId: string | null) =>
    branchId ? branches.find((b) => b.id === branchId)?.name ?? branchId : 'All Branches (Tenant)';

  const previewBranding = brandingForm ?? overview.defaultBranding;
  const previewLayout = resolveEffectiveReportLayout(
    {
      source: activeTemplateSeries?.activePublishedVersionId ? 'PUBLISHED_VERSION' : 'DEFAULT',
      versionId: activeTemplateSeries?.activePublishedVersionId ?? 'draft-preview',
      versionNumber: activeTemplateVersions[0]?.versionNumber ?? 0,
      name: templateName || activeTemplateSeries?.name || 'Draft Template',
      config: templateForm ?? overview.defaultTemplate,
    },
    previewBranding,
  );
  const previewFontClass = previewLayout.branding.typographyClass;
  const orderedSections = previewLayout.allSections;

  const renderA4PreviewSheet = (forPrint: boolean) => (
    <div
      className={`bg-white text-[#0F172A] ${previewFontClass} ${
        forPrint
          ? previewBranding.layoutPreset === 'CLASSIC_BORDERED'
            ? 'border-2 border-[#0F172A]'
            : ''
          : `shadow-sm rounded-lg overflow-hidden ${
              previewBranding.layoutPreset === 'CLASSIC_BORDERED'
                ? 'border-2 border-[#0F172A]'
                : 'border border-[#CBD5E1]'
            }`
      } ${previewBranding.layoutPreset === 'COMPACT_A4' ? 'text-[10.5px]' : 'text-[11.5px]'}`}
    >
      <div
        className="passport-page-break-avoid px-4 py-3 text-white flex items-center justify-between gap-3"
        style={{ backgroundColor: previewBranding.primaryColor }}
      >
        <div className="min-w-0">
          <div className="font-bold text-[13px] truncate">
            {previewBranding.displayWorkshopName || 'Z Auto Workshop'}
          </div>
          {previewBranding.tagline && (
            <div className="text-[10px] opacity-90 truncate">
              {previewBranding.tagline}
            </div>
          )}
          <div className="text-[10.5px] opacity-90 truncate">
            {previewBranding.headerNote || 'Digital Repair Passport'}
          </div>
        </div>
        {previewBranding.logoAssetId && (
          <div className="bg-white/95 rounded p-1 shrink-0">
            {previewLogoUrl ? (
              <img
                src={previewLogoUrl}
                alt="Preview workshop logo"
                className="h-7 w-auto max-w-[76px] object-contain"
              />
            ) : (
              <AuthorizedLogoPreview
                assetId={previewBranding.logoAssetId}
                alt="Preview workshop logo"
                className="h-7 w-auto max-w-[76px] object-contain"
              />
            )}
          </div>
        )}
      </div>

      {(previewBranding.contactPhone ||
        previewBranding.contactEmail ||
        previewBranding.website ||
        previewBranding.addressText ||
        previewBranding.registrationNote) && (
        <div className="passport-page-break-avoid px-4 py-1.5 bg-slate-50 border-b border-slate-200 text-[10px] text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
          {previewBranding.contactPhone && <span>{previewBranding.contactPhone}</span>}
          {previewBranding.contactEmail && <span>{previewBranding.contactEmail}</span>}
          {previewBranding.website && <span>{previewBranding.website}</span>}
          {previewBranding.addressText && <span>{previewBranding.addressText}</span>}
          {previewBranding.registrationNote && (
            <span>{previewBranding.registrationNote}</span>
          )}
        </div>
      )}

      <div className={previewLayout.branding.layoutPreset === 'COMPACT_A4' ? 'p-3 space-y-1.5' : 'p-4 space-y-2.5'}>
        <div className="passport-page-break-avoid text-[10px] text-[#64748B] border-b border-slate-200 pb-1.5 flex flex-wrap items-center justify-between gap-1">
          <span>Layout preview only. Actual issued reports display frozen verified job data; missing fields show &ldquo;Not recorded&rdquo;.</span>
          <span className="font-mono">
            Photos: {previewLayout.photoPresentation === 'COMPACT_LIST' ? 'Compact' : '2-Col'} · Checklists: {previewLayout.checklistPresentation === 'COMPACT' ? 'Compact' : 'Table'} · SKUs: {previewLayout.showPartSkusToCustomer ? 'Shown' : 'Hidden'}
          </span>
        </div>
        <div
          className="passport-page-break-avoid border border-slate-300 bg-slate-50 rounded px-2.5 py-1.5"
          data-preview-section={forPrint ? undefined : previewLayout.headerSection.sectionId}
        >
          <div
            className="font-bold text-[11px] flex items-center justify-between gap-2"
            style={{ color: previewLayout.branding.secondaryColor }}
          >
            <span>{previewLayout.headerSection.displayLabel}</span>
            <span className="text-[9.5px] font-semibold text-[#475569]">
              Protected &middot; Header Band
            </span>
          </div>
          <div className="text-[10.5px] text-[#64748B] mt-0.5">Not recorded</div>
        </div>
        {previewLayout.orderedBodySections.map((sec) => (
          <div
            key={sec.sectionId}
            data-preview-section={forPrint ? undefined : sec.sectionId}
            className="passport-page-break-avoid border border-slate-200 rounded px-2.5 py-1.5"
          >
            <div
              className="font-bold text-[11px] flex items-center justify-between gap-2"
              style={{ color: previewLayout.branding.secondaryColor }}
            >
              <span>{sec.displayLabel}</span>
              {sec.protected && (
                <span className="text-[9.5px] font-semibold text-[#475569]">
                  Protected
                </span>
              )}
            </div>
            <div className="text-[10.5px] text-[#64748B] mt-0.5">
              {sec.sectionId === 'customer_instructions' &&
              (previewBranding.customerInstructions || previewBranding.warrantyNotes) ? (
                <div className="space-y-0.5 text-[#334155]">
                  {previewBranding.customerInstructions && (
                    <div>{previewBranding.customerInstructions}</div>
                  )}
                  {previewBranding.warrantyNotes && (
                    <div>Warranty: {previewBranding.warrantyNotes}</div>
                  )}
                </div>
              ) : sec.sectionId === 'custom_fields' ? (
                templateForm && templateForm.selectedCustomFieldIds.length > 0 ? (
                  <span>
                    {templateForm.selectedCustomFieldIds.length} opt-in field(s) selected — Not recorded in preview
                  </span>
                ) : (
                  <span>No opt-in custom fields selected</span>
                )
              ) : sec.sectionId === 'intake_photos' ? (
                <span>
                  {previewLayout.includeApprovedIntakePhotos
                    ? `Approved intake photos (${previewLayout.photoPresentation === 'COMPACT_LIST' ? 'compact list' : '2-column grid'})`
                    : 'Excluded (enable intake photo toggle below to show)'}
                </span>
              ) : (
                <span>Not recorded</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="passport-page-break-avoid px-4 py-2 bg-slate-50 border-t border-slate-200 text-[9.5px] text-[#64748B]">
        {previewBranding.footerNote || 'Generated from verified workshop records.'}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4EE] pb-3">
        <div>
          <h3 className="text-[16px] font-bold text-[#0B1930]">
            Report Designer &amp; Workshop Branding
          </h3>
          <p className="text-[12.5px] text-[#475569]">
            Configure presentation-only branding and customer-safe A4 report layouts. Issued reports freeze their exact template and branding version at delivery.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('branding')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[36px] text-[13px] font-semibold rounded-lg whitespace-nowrap transition-colors ${
              subTab === 'branding'
                ? 'bg-[#0B1930] text-white'
                : 'bg-white border border-[#DCE4EE] text-[#334155] hover:bg-slate-50'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>Workshop Branding</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('templates')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[36px] text-[13px] font-semibold rounded-lg whitespace-nowrap transition-colors ${
              subTab === 'templates'
                ? 'bg-[#0B1930] text-white'
                : 'bg-white border border-[#DCE4EE] text-[#334155] hover:bg-slate-50'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Report Templates</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-lg border text-[13px] ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[12px] font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {subTab === 'branding' && brandingForm && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left rail: branding profiles */}
          <div className="xl:col-span-4 space-y-3">
            <div className="bg-white border border-[#DCE4EE] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-[13px] font-bold text-[#0B1930]">Branding Profiles</h4>
                <button
                  type="button"
                  onClick={startNewBranding}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-semibold rounded-lg bg-[#155EEF] text-white hover:bg-[#0F4CD4]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              </div>
              <p className="text-[11.5px] text-[#64748B]">
                Branch-scoped published branding overrides tenant-wide branding. Built-in safe defaults apply when none is published.
              </p>
              <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                {overview.brandingSeries.length === 0 ? (
                  <p className="py-3 text-[12.5px] text-[#64748B]">
                    No custom branding profiles yet. Using built-in safe defaults.
                  </p>
                ) : (
                  overview.brandingSeries.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => selectBrandingSeries(s)}
                      className={`w-full text-left py-2.5 px-2 transition-colors ${
                        selectedBrandingId === s.id ? 'bg-blue-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-[13px] font-semibold text-[#0B1930]">{s.name}</div>
                      <div className="text-[11.5px] text-[#64748B] flex items-center justify-between gap-2 mt-0.5 tabular-nums">
                        <span>{s.scopeType === 'TENANT' ? 'Tenant-wide' : branchLabel(s.branchId)}</span>
                        <span>
                          {s.activePublishedVersionId ? `${s.versionIds.length} pub.` : 'Draft only'}
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {activeBrandingSeries && activeBrandingVersions.length > 0 && (
              <div className="bg-white border border-[#DCE4EE] rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#0B1930]">
                  <History className="w-4 h-4 text-[#475569]" />
                  <span>Version History</span>
                </div>
                <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                  {activeBrandingVersions.map((v) => (
                    <div key={v.id} className="py-2 text-[12px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0B1930] tabular-nums">
                          v{v.versionNumber}
                          {activeBrandingSeries.activePublishedVersionId === v.id ? ' (Active)' : ''}
                        </span>
                        {activeBrandingSeries.activePublishedVersionId !== v.id && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevertBranding(v.id, v.versionNumber)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#155EEF] hover:underline disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                        )}
                      </div>
                      <div className="text-[#475569]">{v.changeSummary}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {v.publishedByName} &middot; {new Date(v.publishedAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right editor */}
          <div className="xl:col-span-8 bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div>
                <h4 className="text-[14px] font-bold text-[#0B1930]">
                  {activeBrandingSeries ? `Editing: ${activeBrandingSeries.name}` : 'New Branding Profile'}
                </h4>
                <p className="text-[11.5px] text-[#64748B]">
                  {activeBrandingSeries
                    ? `Draft revision ${activeBrandingSeries.draftRevision}. Presentation only — does not change legal business identity or permissions.`
                    : 'Choose scope and configure report header, colors, typography, and approved workshop logo.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveBranding()}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12.5px] font-semibold rounded-lg border border-[#DCE4EE] bg-white text-[#0B1930] hover:bg-slate-50 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Draft
                </button>
                {activeBrandingSeries && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePublishBranding()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12.5px] font-semibold rounded-lg bg-[#0B1930] text-white hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Publish Version
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Profile Name
                </label>
                <input
                  type="text"
                  value={brandingName}
                  onChange={(e) => setBrandingName(e.target.value)}
                  placeholder="e.g., Chennai Main Branding"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Scope
                </label>
                <select
                  value={brandingScope}
                  disabled={Boolean(activeBrandingSeries)}
                  onChange={(e) => setBrandingScope(e.target.value as WorkshopSetupScopeType)}
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px] bg-white disabled:bg-slate-50"
                >
                  <option value="BRANCH">Branch-specific</option>
                  {overview.canManageTenant && <option value="TENANT">Tenant-wide</option>}
                </select>
              </div>
              {brandingScope === 'BRANCH' && (
                <div>
                  <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                    Branch
                  </label>
                  <select
                    value={brandingBranchId}
                    disabled={Boolean(activeBrandingSeries)}
                    onChange={(e) => setBrandingBranchId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px] bg-white disabled:bg-slate-50"
                  >
                    {overview.manageableBranchIds.map((bid) => (
                      <option key={bid} value={bid}>
                        {branchLabel(bid)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Display Workshop Name
                </label>
                <input
                  type="text"
                  value={brandingForm.displayWorkshopName}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, displayWorkshopName: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Tagline
                </label>
                <input
                  type="text"
                  value={brandingForm.tagline ?? ''}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, tagline: e.target.value })
                  }
                  placeholder="e.g., Precision Automotive Care & Diagnostics"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Website
                </label>
                <input
                  type="text"
                  value={brandingForm.website ?? ''}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, website: e.target.value })
                  }
                  placeholder="https://www.yourworkshop.com"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Registration / GST Note
                </label>
                <input
                  type="text"
                  value={brandingForm.registrationNote}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, registrationNote: e.target.value })
                  }
                  placeholder="Optional presentation note"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Contact Phone
                </label>
                <input
                  type="text"
                  value={brandingForm.contactPhone}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, contactPhone: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Contact Email
                </label>
                <input
                  type="text"
                  value={brandingForm.contactEmail}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, contactEmail: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Workshop Address
                </label>
                <input
                  type="text"
                  value={brandingForm.addressText}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, addressText: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
            </div>

            {/* Logo uploader */}
            <div className="border-t border-[#E2E8F0] pt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[12.5px] font-bold text-[#0B1930] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[#475569]" />
                    <span>Workshop Logo (PNG or JPEG only, max 2 MiB / 2048px)</span>
                  </div>
                  <p className="text-[11.5px] text-[#64748B]">
                    SVG, HTML, JavaScript, and remote URLs are rejected. Stored privately with SHA-256 integrity checks.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadLogo(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[12px] font-semibold text-[#0B1930] hover:bg-slate-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Logo
                  </button>
                  {brandingForm.logoAssetId && (
                    <button
                      type="button"
                      onClick={() => setBrandingForm({ ...brandingForm, logoAssetId: null })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-[12px] font-semibold text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {brandingForm.logoAssetId ? (
                  <div className="p-2 border border-[#DCE4EE] rounded-lg bg-slate-50">
                    <AuthorizedLogoPreview
                      assetId={brandingForm.logoAssetId}
                      alt="Selected workshop logo"
                    />
                  </div>
                ) : (
                  <span className="text-[12px] text-[#64748B]">No logo attached.</span>
                )}
                {availableAssets.length > 0 && (
                  <select
                    value={brandingForm.logoAssetId ?? ''}
                    onChange={(e) =>
                      setBrandingForm({
                        ...brandingForm,
                        logoAssetId: e.target.value || null,
                      })
                    }
                    className="h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                  >
                    <option value="">No logo</option>
                    {availableAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.originalFilename} ({a.width}x{a.height})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Colors & typography */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 border-t border-[#E2E8F0] pt-4">
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Primary Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={brandingForm.primaryColor}
                    onChange={(e) =>
                      setBrandingForm({ ...brandingForm, primaryColor: e.target.value.toUpperCase() })
                    }
                    className="w-9 h-9 rounded border border-[#CBD5E1] cursor-pointer"
                  />
                  <input
                    type="text"
                    value={brandingForm.primaryColor}
                    onChange={(e) =>
                      setBrandingForm({ ...brandingForm, primaryColor: e.target.value.toUpperCase() })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#CBD5E1] text-[12.5px] font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Secondary Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={brandingForm.secondaryColor}
                    onChange={(e) =>
                      setBrandingForm({
                        ...brandingForm,
                        secondaryColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-9 h-9 rounded border border-[#CBD5E1] cursor-pointer"
                  />
                  <input
                    type="text"
                    value={brandingForm.secondaryColor}
                    onChange={(e) =>
                      setBrandingForm({
                        ...brandingForm,
                        secondaryColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#CBD5E1] text-[12.5px] font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Typography
                </label>
                <select
                  value={brandingForm.typographyPreset}
                  onChange={(e) =>
                    setBrandingForm({
                      ...brandingForm,
                      typographyPreset: e.target.value as ReportTypographyPreset,
                    })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                >
                  {TYPOGRAPHY_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Layout Preset
                </label>
                <select
                  value={brandingForm.layoutPreset}
                  onChange={(e) =>
                    setBrandingForm({
                      ...brandingForm,
                      layoutPreset: e.target.value as ReportLayoutPreset,
                    })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                >
                  {LAYOUT_OPTIONS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Header Subtitle
                </label>
                <input
                  type="text"
                  value={brandingForm.headerNote}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, headerNote: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Footer Note
                </label>
                <input
                  type="text"
                  value={brandingForm.footerNote}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, footerNote: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Customer Instructions
                </label>
                <textarea
                  rows={2}
                  value={brandingForm.customerInstructions}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, customerInstructions: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-[12.5px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Warranty Notes
                </label>
                <textarea
                  rows={2}
                  value={brandingForm.warrantyNotes}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, warrantyNotes: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-[12.5px]"
                />
              </div>
            </div>

            {activeBrandingSeries && (
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Change Summary (recorded on publish)
                </label>
                <input
                  type="text"
                  value={brandingChangeSummary}
                  onChange={(e) => setBrandingChangeSummary(e.target.value)}
                  placeholder="Describe what changed in this branding version"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
            )}

            {/* Immediate Workshop Profile Live Preview */}
            <div className="border-t border-[#E2E8F0] pt-4 space-y-2">
              <div className="flex items-center justify-between text-[12px] font-semibold text-[#334155]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#155EEF]" />
                  <span>Live Workshop Profile Preview</span>
                </span>
                <span className="text-[11px] text-[#64748B]">
                  Updates immediately as you type · Publish to apply app-wide
                </span>
              </div>
              <div className="rounded-xl border border-[#CBD5E1] bg-slate-50/60 overflow-hidden">
                <div
                  className="h-1.5 w-full"
                  style={{ backgroundColor: brandingForm.primaryColor }}
                />
                <div className="p-4 flex flex-wrap items-start justify-between gap-4 bg-white">
                  <div className="flex items-start gap-3 min-w-0">
                    {brandingForm.logoAssetId && (
                      <div className="p-1.5 border border-[#DCE4EE] rounded-lg bg-slate-50 shrink-0">
                        <AuthorizedLogoPreview
                          assetId={brandingForm.logoAssetId}
                          alt={brandingForm.displayWorkshopName || 'Workshop logo'}
                          className="h-10 w-auto max-w-[100px] object-contain"
                        />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="text-[16px] font-bold text-[#0B1930] truncate">
                        {brandingForm.displayWorkshopName || 'Z Auto Workshop'}
                      </div>
                      {brandingForm.tagline && (
                        <div className="text-[12.5px] text-[#475569]">{brandingForm.tagline}</div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[12px] text-[#475569]">
                        {brandingForm.contactPhone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5 text-[#64748B]" />
                            {brandingForm.contactPhone}
                          </span>
                        )}
                        {brandingForm.contactEmail && (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3.5 h-3.5 text-[#64748B]" />
                            {brandingForm.contactEmail}
                          </span>
                        )}
                        {brandingForm.website && (
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-3.5 h-3.5 text-[#64748B]" />
                            {brandingForm.website}
                          </span>
                        )}
                        {brandingForm.addressText && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-[#64748B]" />
                            {brandingForm.addressText}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {brandingForm.registrationNote && (
                    <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-slate-100 text-[#334155]">
                      {brandingForm.registrationNote}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'templates' && templateForm && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left rail: template list + version history */}
          <div className="xl:col-span-3 space-y-3">
            <div className="bg-white border border-[#DCE4EE] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-[13px] font-bold text-[#0B1930]">Report Templates</h4>
                <button
                  type="button"
                  onClick={startNewTemplate}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-semibold rounded-lg bg-[#155EEF] text-white hover:bg-[#0F4CD4]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Precedence: Branch + Service &gt; Branch + All &gt; Tenant + Service &gt; Tenant + All &gt; Default.
              </p>
              <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                {overview.reportTemplateSeries.length === 0 ? (
                  <p className="py-3 text-[12.5px] text-[#64748B]">
                    No custom report templates yet. Standard passport layout applies.
                  </p>
                ) : (
                  overview.reportTemplateSeries.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => selectTemplateSeries(s)}
                      className={`w-full text-left py-2.5 px-2 transition-colors ${
                        selectedTemplateId === s.id ? 'bg-blue-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-[13px] font-semibold text-[#0B1930]">{s.name}</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                        {s.scopeType === 'TENANT' ? 'Tenant' : branchLabel(s.branchId)}
                        {s.serviceType ? ` · ${s.serviceType}` : ' · All services'} ·{' '}
                        {s.activePublishedVersionId ? `${s.versionIds.length} pub.` : 'Draft'}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {activeTemplateSeries && activeTemplateVersions.length > 0 && (
              <div className="bg-white border border-[#DCE4EE] rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#0B1930]">
                  <History className="w-4 h-4 text-[#475569]" />
                  <span>Version History</span>
                </div>
                <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                  {activeTemplateVersions.map((v) => (
                    <div key={v.id} className="py-2 text-[12px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0B1930] tabular-nums">
                          v{v.versionNumber}
                          {activeTemplateSeries.activePublishedVersionId === v.id ? ' (Active)' : ''}
                        </span>
                        {activeTemplateSeries.activePublishedVersionId !== v.id && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevertTemplate(v.id, v.versionNumber)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#155EEF] hover:underline disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                        )}
                      </div>
                      <div className="text-[#475569]">{v.changeSummary}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {v.publishedByName} &middot; {new Date(v.publishedAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Center editor */}
          <div className="xl:col-span-5 bg-white border border-[#DCE4EE] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div>
                <h4 className="text-[14px] font-bold text-[#0B1930]">
                  {activeTemplateSeries ? activeTemplateSeries.name : 'New Report Template'}
                </h4>
                <p className="text-[11.5px] text-[#64748B]">
                  Protected facts (vehicle, evidence, QC, billing) cannot be disabled or altered.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-semibold rounded-lg border border-[#DCE4EE] text-[#334155] hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save as PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowPreview((p) => !p)}
                  className="xl:hidden inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-semibold rounded-lg border border-[#DCE4EE] text-[#334155] hover:bg-slate-50"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {showPreview ? 'Editor' : 'Preview'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Template Name
                </label>
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="e.g., AC Service Customer Passport"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">Scope</label>
                <select
                  value={templateScope}
                  disabled={Boolean(activeTemplateSeries)}
                  onChange={(e) => setTemplateScope(e.target.value as WorkshopSetupScopeType)}
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white disabled:bg-slate-50"
                >
                  <option value="BRANCH">Branch-specific</option>
                  {overview.canManageTenant && <option value="TENANT">Tenant-wide</option>}
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Service Type (Optional)
                </label>
                <select
                  value={templateServiceType}
                  onChange={(e) => setTemplateServiceType(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                >
                  <option value="">All Services</option>
                  {serviceTypes.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              {templateScope === 'BRANCH' && (
                <div className="sm:col-span-2">
                  <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                    Branch
                  </label>
                  <select
                    value={templateBranchId}
                    disabled={Boolean(activeTemplateSeries)}
                    onChange={(e) => setTemplateBranchId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white disabled:bg-slate-50"
                  >
                    {overview.manageableBranchIds.map((bid) => (
                      <option key={bid} value={bid}>
                        {branchLabel(bid)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Section catalog */}
            <div className="space-y-1.5 border-t border-[#E2E8F0] pt-3">
              <div className="text-[12px] font-bold text-[#0B1930]">Authorized Report Sections</div>
              <p className="text-[11px] text-[#64748B]">
                Protected sections cannot be disabled. Vehicle &amp; Job Details stays pinned at the top identity header band; all other sections follow the order shown here in both preview and printed customer reports.
              </p>
              <div className="divide-y divide-[#E2E8F0] border border-[#DCE4EE] rounded-lg">
                {orderedSections.map((sec, idx) => {
                  const meta = overview.sectionCatalog.find((c) => c.sectionId === sec.sectionId);
                  const isProtected = Boolean(meta?.protected);
                  const isFixedPosition = Boolean(meta?.fixedPosition || sec.fixedPosition);
                  const prevIsFixed =
                    idx > 0 &&
                    Boolean(orderedSections[idx - 1]?.fixedPosition);
                  return (
                    <div key={sec.sectionId} className="p-2.5 flex items-center gap-2 bg-white">
                      <input
                        type="checkbox"
                        checked={isProtected ? true : sec.enabled}
                        disabled={isProtected}
                        onChange={(e) =>
                          updateSection(sec.sectionId, { enabled: e.target.checked })
                        }
                        aria-label={`Include ${meta?.defaultLabel ?? sec.sectionId}`}
                        className="w-4 h-4 accent-[#155EEF] shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <input
                          type="text"
                          value={sec.displayLabel}
                          onChange={(e) =>
                            updateSection(sec.sectionId, { displayLabel: e.target.value })
                          }
                          className="w-full h-7 px-2 rounded border border-[#E2E8F0] text-[12.5px] font-medium text-[#0B1930]"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10.5px] text-[#64748B]">
                          {isProtected && (
                            <span className="inline-flex items-center gap-0.5 font-semibold text-[#0B1930]">
                              <Lock className="w-3 h-3" /> Protected
                            </span>
                          )}
                          {isFixedPosition && (
                            <span className="font-medium text-[#334155]">
                              &middot; Fixed header position
                            </span>
                          )}
                          {meta?.requiresOptIn && <span>Opt-in customer data only</span>}
                          {!isProtected && !meta?.requiresOptIn && <span>Optional section</span>}
                        </div>
                      </div>
                      {isFixedPosition ? (
                        <span className="text-[10.5px] font-semibold text-[#64748B] px-2 shrink-0">
                          Pinned
                        </span>
                      ) : (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0 || prevIsFixed}
                            onClick={() => handleMoveSection(sec.sectionId, -1)}
                            aria-label={`Move ${sec.displayLabel} up`}
                            className="p-1 rounded border border-[#E2E8F0] text-[#475569] hover:bg-slate-50 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedSections.length - 1}
                            onClick={() => handleMoveSection(sec.sectionId, 1)}
                            aria-label={`Move ${sec.displayLabel} down`}
                            className="p-1 rounded border border-[#E2E8F0] text-[#475569] hover:bg-slate-50 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Presentation options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#E2E8F0] pt-3">
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Photo Presentation
                </label>
                <select
                  value={templateForm.photoPresentation}
                  onChange={(e) =>
                    setTemplateForm({
                      ...templateForm,
                      photoPresentation: e.target.value as ReportPhotoPresentation,
                    })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                >
                  <option value="GRID_2COL">2-Column Grid</option>
                  <option value="COMPACT_LIST">Compact List</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Checklist Presentation
                </label>
                <select
                  value={templateForm.checklistPresentation}
                  onChange={(e) =>
                    setTemplateForm({
                      ...templateForm,
                      checklistPresentation: e.target.value as ReportChecklistPresentation,
                    })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[12.5px] bg-white"
                >
                  <option value="TABLE">Structured Table</option>
                  <option value="COMPACT">Compact Rows</option>
                </select>
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 text-[12.5px] text-[#334155]">
                <input
                  type="checkbox"
                  checked={templateForm.includeApprovedIntakePhotos}
                  onChange={(e) =>
                    setTemplateForm({
                      ...templateForm,
                      includeApprovedIntakePhotos: e.target.checked,
                    })
                  }
                  className="w-4 h-4 accent-[#155EEF]"
                />
                <span>Include customer-approved intake photographs (never counted as repair proof)</span>
              </label>
              <label className="sm:col-span-2 flex items-center gap-2 text-[12.5px] text-[#334155]">
                <input
                  type="checkbox"
                  checked={templateForm.showPartSkusToCustomer}
                  onChange={(e) =>
                    setTemplateForm({
                      ...templateForm,
                      showPartSkusToCustomer: e.target.checked,
                    })
                  }
                  className="w-4 h-4 accent-[#155EEF]"
                />
                <span>Show part SKU codes on customer-facing invoice &amp; parts table</span>
              </label>
            </div>

            {/* Opt-in custom fields */}
            <div className="border-t border-[#E2E8F0] pt-3 space-y-2">
              <div className="text-[12px] font-bold text-[#0B1930]">
                Eligible Custom Fields (Customer-Display Opt-In Only)
              </div>
              {overview.eligibleCustomFields.length === 0 ? (
                <p className="text-[12px] text-[#64748B]">
                  No custom fields are currently marked customer-display allowed in published forms or drafts.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {overview.eligibleCustomFields.map((f) => (
                    <label
                      key={f.fieldId}
                      className="flex items-center gap-2 text-[12.5px] text-[#334155]"
                    >
                      <input
                        type="checkbox"
                        checked={templateForm.selectedCustomFieldIds.includes(f.fieldId)}
                        onChange={() => toggleCustomField(f.fieldId)}
                        className="w-4 h-4 accent-[#155EEF]"
                      />
                      <span>
                        {f.label}{' '}
                        <span className="text-[11px] text-[#64748B]">
                          ({f.section} · {f.serviceType})
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {activeTemplateSeries && (
              <div>
                <label className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                  Change Summary
                </label>
                <input
                  type="text"
                  value={templateChangeSummary}
                  onChange={(e) => setTemplateChangeSummary(e.target.value)}
                  placeholder="Describe layout or section changes"
                  className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-[13px]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveTemplate()}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg border border-[#DCE4EE] bg-white text-[#0B1930] hover:bg-slate-50 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                Save Draft
              </button>
              {activeTemplateSeries && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePublishTemplate()}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg bg-[#0B1930] text-white hover:bg-[#1E293B] disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Publish Version
                </button>
              )}
            </div>
          </div>

          {/* Right live A4 preview (uses honest "Not recorded" placeholders, NEVER fabricated facts) */}
          <div className={`${showPreview ? 'block' : 'hidden xl:block'} xl:col-span-4 xl:sticky xl:top-20 self-start bg-slate-100 border border-[#CBD5E1] rounded-xl p-4 space-y-2`}>
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#475569]">
                <span>A4 Customer Report Preview</span>
                <span>{previewBranding.layoutPreset.replace(/_/g, ' ')}</span>
              </div>
              {renderA4PreviewSheet(false)}
            </div>
          {typeof document !== 'undefined' &&
            createPortal(
              <div className="report-designer-print-portal hidden" aria-hidden="true">
                {renderA4PreviewSheet(true)}
              </div>,
              document.body,
            )}
        </div>
      )}
    </div>
  );
};
