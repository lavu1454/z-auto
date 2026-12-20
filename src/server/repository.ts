import type {
  AuditLogEntry,
  Booking,
  Branch,
  Customer,
  DeliveryRecord,
  EvidenceRecord,
  FeedbackRecord,
  InventoryItem,
  InventoryReservation,
  Invoice,
  IssuedReportRecord,
  JobCard,
  JobRequirementSnapshot,
  QcReview,
  RepairCase,
  RepairTask,
  ReportAmendmentRecord,
  TenantSecurityContext,
  Vehicle,
  WorkLogEntry,
  WorkshopBrandingAsset,
  WorkshopBrandingSeries,
  WorkshopBrandingVersion,
  WorkshopConfigurationManifest,
  WorkshopDropdownMasterSeries,
  WorkshopDropdownMasterVersion,
  WorkshopReportTemplateSeries,
  WorkshopReportTemplateVersion,
  WorkshopSetupSeries,
  WorkshopSetupVersion,
} from '../shared/types.ts';
import type { StoreState } from './schema.ts';
import { canUserAccessBranchInCompany, recordBelongsToCompany } from './tenantSecurity.ts';

/**
 * Tenant-aware read repository wrapping a StoreState snapshot and a server-verified
 * TenantSecurityContext. Every lookup strictly enforces company ownership (and branch
 * authorization where applicable). Cross-company IDs return null / empty arrays so routes
 * never leak existence or payloads across company boundaries.
 */
export class ScopedWorkshopRepository {
  private readonly state: StoreState;
  private readonly ctx: TenantSecurityContext;
  private readonly branchIdsInCompany: Set<string>;
  private readonly legacyFallback: boolean;

  constructor(state: StoreState, ctx: TenantSecurityContext) {
    this.state = state;
    this.ctx = ctx;
    this.legacyFallback = ctx.isLegacySingleTenant;
    this.branchIdsInCompany = new Set(
      state.branches.filter((b) => b.tenantId === ctx.companyId).map((b) => b.id),
    );
  }

  public getCompanyId(): string {
    return this.ctx.companyId;
  }

  public getContext(): TenantSecurityContext {
    return this.ctx;
  }

  public getBranches(): Branch[] {
    return this.state.branches.filter(
      (b) => b.tenantId === this.ctx.companyId && this.ctx.allowedBranchIds.includes(b.id),
    );
  }

  public getAllCompanyBranches(): Branch[] {
    return this.state.branches.filter((b) => b.tenantId === this.ctx.companyId);
  }

  public getBranchById(branchId: string): Branch | null {
    const branch = this.state.branches.find((b) => b.id === branchId && b.tenantId === this.ctx.companyId);
    return branch ?? null;
  }

  private owns(record: { tenantId?: string | null; branchId?: string | null }): boolean {
    return recordBelongsToCompany(this.state, this.ctx.companyId, record, {
      allowSingleTenantLegacyFallback: this.legacyFallback,
    });
  }

  private canBranch(branchId: string | null | undefined): boolean {
    return canUserAccessBranchInCompany(this.state, this.ctx, branchId);
  }

  public getCustomers(branchId?: string | null): Customer[] {
    return this.state.customers.filter((c) => {
      if (!this.owns(c) || !this.canBranch(c.branchId)) return false;
      return !branchId || branchId === 'ALL' || c.branchId === branchId;
    });
  }

  public getCustomerById(id: string): Customer | null {
    const c = this.state.customers.find((item) => item.id === id);
    if (!c || !this.owns(c)) return null;
    return c;
  }

  public getVehicles(branchId?: string | null): Vehicle[] {
    return this.state.vehicles.filter((v) => {
      if (!this.owns(v) || !this.canBranch(v.branchId)) return false;
      return !branchId || branchId === 'ALL' || v.branchId === branchId;
    });
  }

  public getVehicleById(id: string): Vehicle | null {
    const v = this.state.vehicles.find((item) => item.id === id);
    if (!v || !this.owns(v)) return null;
    return v;
  }

  public getBookings(branchId?: string | null): Booking[] {
    return this.state.bookings.filter((b) => {
      if (!this.owns(b) || !this.canBranch(b.branchId)) return false;
      return !branchId || branchId === 'ALL' || b.branchId === branchId;
    });
  }

  public getBookingById(id: string): Booking | null {
    const b = this.state.bookings.find((item) => item.id === id);
    if (!b || !this.owns(b)) return null;
    return b;
  }

  public getJobs(branchId?: string | null): JobCard[] {
    return this.state.jobs.filter((j) => {
      if (!this.owns(j) || !this.canBranch(j.branchId)) return false;
      return !branchId || branchId === 'ALL' || j.branchId === branchId;
    });
  }

  public getJobById(id: string): JobCard | null {
    const j = this.state.jobs.find((item) => item.id === id);
    if (!j || !this.owns(j)) return null;
    return j;
  }

  public getTasksForJob(jobId: string): RepairTask[] {
    const job = this.getJobById(jobId);
    if (!job) return [];
    return this.state.tasks.filter((t) => t.jobId === job.id);
  }

  public getRequirementsForJob(jobId: string): JobRequirementSnapshot[] {
    const job = this.getJobById(jobId);
    if (!job) return [];
    return this.state.jobRequirements.filter((r) => r.jobId === job.id);
  }

  public getEvidenceById(id: string): EvidenceRecord | null {
    const ev = this.state.evidence.find((e) => e.id === id);
    if (!ev) return null;
    const job = this.getJobById(ev.jobId);
    if (!job) return null;
    if (ev.tenantId && ev.tenantId !== this.ctx.companyId) return null;
    return ev;
  }

  public getQcReviewsForJob(jobId: string): QcReview[] {
    const job = this.getJobById(jobId);
    if (!job) return [];
    return this.state.qcReviews.filter((q) => q.jobId === job.id);
  }

  public getInvoicesForCompany(): Invoice[] {
    return this.state.invoices.filter((inv) => this.owns(inv));
  }

  public getDeliveriesForCompany(): DeliveryRecord[] {
    return this.state.deliveries.filter((d) => this.owns(d));
  }

  public getFeedbackForCompany(): FeedbackRecord[] {
    return this.state.feedback.filter((f) => this.owns(f));
  }

  public getWorkLogsForJob(jobId: string): WorkLogEntry[] {
    const job = this.getJobById(jobId);
    if (!job) return [];
    return this.state.workLogs.filter((w) => w.jobId === job.id && this.owns(w));
  }

  public getInventory(branchId?: string | null): InventoryItem[] {
    return this.state.inventory.filter((item) => {
      if (!this.owns(item) || !this.canBranch(item.branchId)) return false;
      return !branchId || branchId === 'ALL' || item.branchId === branchId;
    });
  }

  public getReservations(branchId?: string | null): InventoryReservation[] {
    return this.state.reservations.filter((r) => {
      if (!this.owns(r) || !this.canBranch(r.branchId)) return false;
      return !branchId || branchId === 'ALL' || r.branchId === branchId;
    });
  }

  public getAuditLogs(branchId?: string | null): AuditLogEntry[] {
    return this.state.auditLogs.filter((entry) => {
      if (entry.tenantId && entry.tenantId !== this.ctx.companyId) return false;
      if (!entry.tenantId) {
        if (entry.branchId) {
          if (!this.branchIdsInCompany.has(entry.branchId)) return false;
        } else if (!this.legacyFallback) {
          return false;
        }
      }
      if (entry.branchId === null) {
        return !branchId || branchId === 'ALL' ? true : false;
      }
      if (!this.canBranch(entry.branchId)) return false;
      return !branchId || branchId === 'ALL' || entry.branchId === branchId;
    });
  }

  public getRepairCases(): RepairCase[] {
    return this.state.repairCases.filter((rc) => {
      const explicitTenant = rc.tenantId ?? null;
      const branchObj = this.state.branches.find((b) => b.id === rc.branchId);
      if (!branchObj) return false;
      if (branchObj.tenantId !== this.ctx.companyId) return false;
      if (explicitTenant && explicitTenant !== this.ctx.companyId) return false;
      if (!explicitTenant && !this.legacyFallback) return false;
      return true;
    });
  }

  public getRepairCaseById(id: string): RepairCase | null {
    const rc = this.state.repairCases.find((c) => c.id === id);
    if (!rc) return null;
    const branchObj = this.state.branches.find((b) => b.id === rc.branchId);
    if (!branchObj || branchObj.tenantId !== this.ctx.companyId) return null;
    if (rc.tenantId && rc.tenantId !== this.ctx.companyId) return null;
    if (!rc.tenantId && !this.legacyFallback) return null;
    return rc;
  }

  public getWorkshopSetupSeries(): WorkshopSetupSeries[] {
    return (this.state.workshopSetupSeries ?? []).filter((s) => s.tenantId === this.ctx.companyId);
  }

  public getWorkshopSetupVersions(): WorkshopSetupVersion[] {
    return (this.state.workshopSetupVersions ?? []).filter((v) => v.tenantId === this.ctx.companyId);
  }

  public getDropdownMasterSeries(): WorkshopDropdownMasterSeries[] {
    return (this.state.dropdownMasterSeries ?? []).filter((s) => s.tenantId === this.ctx.companyId);
  }

  public getDropdownMasterVersions(): WorkshopDropdownMasterVersion[] {
    return (this.state.dropdownMasterVersions ?? []).filter((v) => v.tenantId === this.ctx.companyId);
  }

  public getConfigManifests(): WorkshopConfigurationManifest[] {
    return (this.state.configManifests ?? []).filter((m) => m.tenantId === this.ctx.companyId);
  }

  public getBrandingAssetById(assetId: string): WorkshopBrandingAsset | null {
    const asset = (this.state.brandingAssets ?? []).find((a) => a.id === assetId);
    if (!asset || asset.tenantId !== this.ctx.companyId) return null;
    return asset;
  }

  public getBrandingAssets(): WorkshopBrandingAsset[] {
    return (this.state.brandingAssets ?? []).filter((a) => a.tenantId === this.ctx.companyId);
  }

  public getBrandingSeries(): WorkshopBrandingSeries[] {
    return (this.state.brandingSeries ?? []).filter((s) => s.tenantId === this.ctx.companyId);
  }

  public getBrandingVersions(): WorkshopBrandingVersion[] {
    return (this.state.brandingVersions ?? []).filter((v) => v.tenantId === this.ctx.companyId);
  }

  public getReportTemplateSeries(): WorkshopReportTemplateSeries[] {
    return (this.state.reportTemplateSeries ?? []).filter((s) => s.tenantId === this.ctx.companyId);
  }

  public getReportTemplateVersions(): WorkshopReportTemplateVersion[] {
    return (this.state.reportTemplateVersions ?? []).filter((v) => v.tenantId === this.ctx.companyId);
  }

  public getIssuedReports(): IssuedReportRecord[] {
    return (this.state.issuedReports ?? []).filter((r) => r.tenantId === this.ctx.companyId);
  }

  public getReportAmendments(): ReportAmendmentRecord[] {
    return (this.state.reportAmendments ?? []).filter((a) => a.tenantId === this.ctx.companyId);
  }
}
