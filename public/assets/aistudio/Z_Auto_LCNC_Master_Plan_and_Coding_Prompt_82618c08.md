# Z Auto LCNC Master Plan

## Gap-Verified Product Strategy, Practical Architecture, Implementation Blueprint and Coding-Agent Prompt

**Product direction:** Z Auto, a configurable multi-company,
multi-branch automobile workshop management platform.

**Document purpose:** This is the revised master plan. It incorporates
the earlier LCNC proposal and the eleven product/technical gaps supplied
for review. It replaces the earlier roadmap where the new analysis gives
a more practical sequence.

**Important status note:** The gaps document describes reported behavior
and prior incidents. The current source code, deployment and database
have not been inspected in this planning exercise. Therefore,
implementation facts must be verified by the coding agent before
changes. This document defines the target behavior and acceptance
criteria; it does not claim that these features already exist.

------------------------------------------------------------------------

# 1. Executive decision

Z Auto should initially target **independent multi-brand automobile
workshops**, including general servicing, repairs and specialist service
packages such as AC servicing and wheel alignment.

The first release should not claim full support for authorized
dealerships, insurance/body shops or specialist EV workshops merely
because custom fields can be added. Those segments may require domain
workflows, compliance rules, integrations, technical algorithms and
evidence models that do not exist in a generic form builder.

The LCNC product must be more than a visual form designer. It needs four
connected capabilities:

1.  **Configure:** Managers can safely adapt supported business forms,
    checklists, service packages, dropdowns and customer reports.
2.  **Execute:** Published configuration appears at a real, defined
    point in the workshop workflow and saves against the correct
    business record.
3.  **Preserve:** Existing jobs, historical answers, evidence and
    customer reports remain understandable after future configuration
    changes.
4.  **Protect:** Tenant boundaries, financial records, inventory,
    independent QC, repair proof, release gates and repair-intelligence
    rules cannot be bypassed by configuration.

The most important implementation decision is to build and prove **one
complete end-to-end customization slice first**, not a large
disconnected builder.

Example first slice: - Manager adds "Vehicle arrival photograph" to the
existing intake inspection. - Manager previews and publishes it for the
Chennai branch. - A new applicable booking loads the published field. -
A service advisor captures the photograph. - Backend validates and
stores the answer and file against the correct inspection record. - The
technician and QC user see only the permitted information. - The
customer report includes it only if explicitly allowed. - Existing jobs
and previously issued passports remain unchanged.

Only after this works reliably should the same foundation expand to
other forms.

------------------------------------------------------------------------

# 2. Product scope and workshop suitability

## 2.1 Initial supported market

  -------------------------------------------------------------------------
  Workshop type           Initial positioning     Why
  ----------------------- ----------------------- -------------------------
  Independent multi-brand Core target             Matches the current
  workshop                                        booking, diagnosis,
                                                  repair, parts, QC and
                                                  billing lifecycle

  General service and     Core target             Uses the standard
  repair workshop                                 lifecycle with
                                                  configurable
                                                  forms/checklists

  AC specialist           Supported as a service  Can be represented
                          specialization          through AC-specific
                                                  measurement fields,
                                                  checklists, service
                                                  packages and evidence
                                                  within existing stages

  Wheel alignment centre  Supported as a service  Can use before/after
                          specialization          measurements, tyre checks
                                                  and service-specific
                                                  reports

  Quick-service centre    Supported where         Service presets,
                          existing workflow fits  checklists and
                                                  streamlined intake can
                                                  cover common work

  Authorized dealership   Future domain extension Manufacturer procedures,
                                                  warranty claims, OEM
                                                  integrations and
                                                  dealer-specific processes
                                                  may be required

  Accident repair /       Future domain extension Claim handling, insurer
  insurance centre                                approvals, estimates,
                                                  parts/labour rules and
                                                  body-shop stages may be
                                                  needed

  Specialist EV service   Future domain extension High-voltage safety,
  centre                                          isolation procedures,
                                                  battery diagnostics and
                                                  specialized
                                                  certification/equipment
                                                  integrations may be
                                                  needed
  -------------------------------------------------------------------------

A manager may create a service label or add a field for a future
segment, but this is not equivalent to complete support for that
segment's operational requirements.

## 2.2 Product capability boundary

**LCNC can configure:** - New service names and service packages that
use existing supported workflow stages. - Additional business fields and
sections. - Inspection checklists and measurements. - Safe conditional
questions. - Dropdown masters and dependencies. - Default estimate line
presets, where supported by the existing estimate model. - Additional
evidence requests that use the existing evidence verification process. -
Customer report section visibility and layout from an allowlisted data
catalogue.

**LCNC cannot independently create:** - Arbitrary backend workflow
stages. - New inventory transaction semantics. - New financial
calculation rules. - New technical verification algorithms. - New
statutory/OEM warranty integrations. - A new QC certification model. - A
way to bypass mandatory evidence, QC, approval or vehicle release gates.

Such capabilities require a deliberate developer-built extension with
its own tests and API contract.

------------------------------------------------------------------------

# 3. Understand and protect the existing product first

## 3.1 Audit before coding

The coding agent must inspect the actual repository and running product
before changing anything.

Inspect: - Frontend framework, routes, components and UI design
system. - Backend framework, route handlers, services and validation. -
Actual persistence store, schema and write behavior. - Authentication,
employee identity and role/permission model. - Company and branch
representation. - Existing operational form components and data
destinations. - Workshop Settings, custom fields, OCR, semantic matching
and service presets. - Configuration scope resolver, publishing,
versioning and pinning. - Evidence upload/storage and QC verification. -
Digital Repair Passport generation and report history. - Collective
Repair Intelligence, repeat-repair logic and retrieval filters. -
Deployment filesystem, database persistence, object/file storage and
backups. - Existing tests, build, lint, logs and known failures.

Run a baseline build and tests. Record failures that existed before the
work. Do not silently classify them as regressions.

## 3.2 Verify the candidate form inventory

The supplied candidate list contains 22 form functions: Login; Customer
Registration; Vehicle Registration; Appointment Booking; Vehicle Intake
Inspection; Diagnosis; Diagnostic Tests and Measurements; Repair
Estimate; Customer Approval; Technician and Bay Assignment; Parts
Allocation; Repair Task Completion; Technician Work Log; Repair Evidence
Submission; Independent QC Review; Payment Recording; Vehicle Release;
Customer Feedback; Repeat Repair Assessment; Custom Field Builder; Blank
Form Import; Service Preset Configuration.

This is **not a verified count of 22 separate form components**. Some
may be pages, dialogs, form sections or administrative tools. Build the
inventory from real routes/components and trace each to its persisted
record.

For every actual form record: - Stable form ID and display name. -
Module and workflow stage. - Component/route. - API and backend
service. - Data record it writes to. - Roles allowed to view, create,
edit, approve. - Current configuration support. - Critical/protected
fields. - Downstream consumers. - Version behavior. - Test coverage.

## 3.3 Verify the existing LCNC baseline

The supplied description reports custom field creation, Tesseract-based
extraction, BGE semantic matching, inspection checklist configuration,
service presets, publishing/versioning and five-level scope resolution.
Verify each in code and runtime.

Do not replace working capabilities with a new parallel implementation.
Extend the existing source of truth.

## 3.4 Required audit outputs

Before implementation, create: - `Z_AUTO_EXISTING_PRODUCT_AUDIT.md` -
`Z_AUTO_VERIFIED_FORM_INVENTORY.md` -
`Z_AUTO_DATA_AND_TENANT_BOUNDARY_AUDIT.md` -
`Z_AUTO_WORKFLOW_EXTENSION_POINT_CATALOG.md` -
`Z_AUTO_LCNC_CHANGE_IMPACT.md` - `Z_AUTO_BASELINE_TEST_REPORT.md`

Every finding must be labelled **Verified in code**, **Verified at
runtime**, **Reported but unverified**, or **Proposed**.

**Stop after audit and show the findings and proposed changes for
approval.** No broad rewrite, destructive migration or dependency
replacement during the audit phase.

------------------------------------------------------------------------

# 4. UX redesign: make configuration understandable to workshop owners

## 4.1 Do not overwhelm users with twelve top-level tools

The earlier Configuration Studio listed many areas. That is useful as an
internal architecture map, but too much as a first screen.

Use a compact Workshop Settings navigation:

1.  **Forms & Fields**: existing forms, custom fields and form builder.
2.  **Services & Inspections**: service packages, checklists and
    evidence requirements.
3.  **Master Data**: dropdown choices and dependencies.
4.  **Import Blank Form**: document-to-form workflow.
5.  **Reports & Branding**: Digital Repair Passport and customer-facing
    documents.
6.  **Published Versions**: preview, compare, history and restore.

Show options according to permissions and implementation status. No
inert menu items.

## 4.2 First screen: Form Library

The first screen must list actual existing forms. Managers should not
need to start from a blank canvas.

Each row/card should show: - Form name. - Plain-language purpose. -
Module/workflow stage. - Scope (company, branch, service). - Status:
Standard, Configurable, Draft, Published or Protected. - Last published
version and update time where available. - Actions: Open, Preview,
History.

Include search and filters by module, service, branch and status.

Use the verified form registry, not a hard-coded list of assumed 22
forms.

## 4.3 Existing form editor

When a manager opens a form: - Load its actual current definition. -
Show existing sections and fields. - Mark system/protected fields
clearly. - Permit safe presentation changes and approved custom
fields. - Keep stable field IDs separate from display labels. - Show
which workflow stage uses it. - Show the effective scope and
configuration version. - Preview operational desktop and mobile
layouts. - Save a draft, validate, compare impact and publish.

The manager should understand what will change and which future records
will be affected before publishing.

## 4.4 New form wizard

A new form must be created through a guided flow:

1.  **Basic details:** name, description, category.
2.  **Attach to workflow:** select a supported extension point, not just
    a generic module label.
3.  **Record owner:** booking, inspection, diagnosis, repair task, QC
    record or other supported record type.
4.  **Completion policy:** who can create/edit/submit; single or
    repeatable; required stage; draft/submission rules.
5.  **Scope:** company, branch and applicable service.
6.  **Fields:** add supported field types and sections.
7.  **Data access:** who can view answers; whether approved values may
    appear in customer reports or knowledge review.
8.  **Preview and validation.**
9.  **Publish and verify runtime integration.**

If no supported extension point exists, the UI must say that the form
cannot yet be operationalized and explain the required product
extension. Do not create a fake "assigned" form.

## 4.5 Role-based usability

  -----------------------------------------------------------------------
  User                    Primary need            UX rule
  ----------------------- ----------------------- -----------------------
  Owner/manager           Set up business once    Guided defaults, simple
                                                  language, impact
                                                  preview

  Service advisor         Fast booking/intake     Reuse customer and
                                                  vehicle records; avoid
                                                  duplicate entry

  Technician              Complete work on phone  Large controls, minimal
                                                  typing, photo
                                                  upload/retry

  Parts coordinator       Accurate stock movement Keep inventory
                                                  transactions controlled

  QC inspector            See exact pending       Clear evidence
                          checks                  requirements and
                                                  independent review

  Billing officer         Accurate invoice and    Keep financial
                          settlement              calculations protected

  Customer                Understand repair       Clean customer-safe
                          history                 report
  -----------------------------------------------------------------------

A small workshop may have one employee performing multiple permitted
roles. The authorization model must support role combinations. However,
independent QC must still be performed by a different authorized person
from the technician responsible for the repair.

Demo role switching is not production employee authentication.

## 4.6 Practical usability requirements

-   Standard workflow must work immediately without mandatory
    customization.
-   Optional English and Tamil labels where feasible.
-   Save incomplete operational form drafts.
-   Clear upload progress, failure reason and retry.
-   Mobile-friendly technician screens.
-   Explicit network/offline warnings; do not claim a save succeeded
    when it did not.
-   Preserve user input after recoverable errors.
-   Avoid duplicate submissions.
-   Plain-language validation messages.
-   Keyboard accessibility, visible focus and readable contrast.
-   Responsive layouts without horizontal overflow.

------------------------------------------------------------------------

# 5. The critical architecture: forms must be attached to real workflow extension points

## 5.1 Define an extension point registry

A form is operational only if it is attached to a backend-supported
extension point with a defined contract.

Create a registry in code and expose its permitted options to the
builder. The registry is controlled by developers; managers select from
it.

Example extension point contract:

  -------------------------------------------------------------------------------------------
  Extension      Parent record  Repeat policy       Typical role               Downstream use
  point                                                                        
  -------------- -------------- ------------------- -------------------------- --------------
  Booking        Booking        One current         Service Advisor            Intake
  details                       submission/update                              
                                policy                                         

  Intake         Inspection     One or repeat       Service Advisor/Inspector  Diagnosis,
  inspection     record linked  inspections as                                 evidence
                 to booking/job defined                                        

  Diagnostic     Diagnosis      Repeatable test     Technician/Diagnostician   Estimate, QC
  measurements   record linked  entries                                        context
                 to job                                                        

  Repair task    Individual     One or more work    Assigned Technician        Evidence, QC
  completion     repair task    updates                                        

  QC inspection  QC review      Controlled          Independent QC Inspector   Release
                 record         review/re-review                               eligibility

  Customer       Report         Snapshot at         Authorized Manager         Digital Repair
  report         snapshot       issuance                                       Passport
  additions      linked to                                                     
                 job/delivery                                                  
  -------------------------------------------------------------------------------------------

These are proposed contracts. The agent must map them to the existing
actual lifecycle and record model before finalizing.

## 5.2 Required metadata for every extension point

Each extension point must define: - `extensionPointId` (stable). -
Parent entity type and parent record ID. - Permitted form types. -
Applicable workflow stage. - Roles allowed to view, create, edit, submit
and approve. - Repeatability: one-time, repeatable, or versioned
submissions. - Draft/submitted/locked states. - When mandatory fields
are evaluated. - Whether a submission can be amended and how amendments
are audited. - Configuration manifest/version reference. - Downstream
read permissions. - Customer report exposure policy. - Knowledge
eligibility policy. - Required evidence and verification behavior where
applicable.

Never let a manager invent these backend semantics through a form
editor.

## 5.3 Example: AC Performance Inspection

A manager creates a service-specific diagnostic form: - Vehicle mileage
(km). - Cabin vent temperature (°C). - Testing condition: engine idle /
vehicle moving. - Technician observations.

The system must resolve: - Parent: current job's diagnosis record. -
Stage: diagnosis. - Who can fill: assigned technician/authorized
diagnostician. - Repeatability: multiple test runs may be recorded, each
timestamped. - Persistence: diagnosis measurement submission with job
ID, company ID, branch ID and exact configuration manifest. - QC
visibility: approved diagnostic observations visible to QC as read-only
context. - Customer visibility: only selected, approved fields can enter
the passport. - Version: the job's pinned configuration manifest
determines field definitions.

A form label saying "Diagnosis" is not enough. The backend contract is
what makes it real.

------------------------------------------------------------------------

# 6. Configuration scope: define replacement versus additive behavior

The reported precedence is:

1.  Branch + Specific Service
2.  Company + Specific Service
3.  Branch + All Services
4.  Company + All Services
5.  Default Standard Setup

Keep this as the **base resolution order only if code audit confirms
it**. The crucial improvement is to distinguish configuration layers
from the policy composition model.

## 6.1 Use three configuration layers

**Layer A: Platform/system safety policy** - Mandatory QC rules. -
Mandatory evidence rules. - Protected fields. - Billing and release
invariants. - Security and privacy restrictions. This layer is never
removable by a tenant manager.

**Layer B: Company policy** - Company-required inspection items. -
Company standard sections. - Company branding and defaults. Company
policies can add requirements but cannot weaken platform safety policy.

**Layer C: Branch/service customization** - Branch-specific additional
fields. - Service-specific checklist additions. - Local display labels
and optional fields. These customize the company's baseline within
permitted limits.

## 6.2 Explicit merge modes

For each configurable section, support only two controlled modes:

-   **Replace base layout:** use the selected child layout instead of
    the parent layout for that section, but never remove protected or
    mandatory requirements.
-   **Extend base layout:** inherit parent items and add child items.

Do not silently merge every field from every scope. This can create
duplicates and contradictory rules.

Default behavior: - Optional presentation fields: child may replace or
extend, according to explicit setting. - Mandatory company requirements:
inherited and additive. - Platform safety requirements: always
enforced. - Same stable field ID: one logical field; apply documented
override rules to allowed presentation properties only. - Conflicting
validation rules: publication blocked until resolved.

## 6.3 Preview the effective configuration

Before publishing, show: - Selected base configuration. - Applied
company policy. - Applied branch/service additions or overrides. -
Protected requirements that remain enforced. - Fields added, changed,
hidden or overridden. - Any conflicts or duplicate field IDs. - Number
of future bookings/jobs potentially affected. - A preview for a sample
company/branch/service combination.

Example: Chennai AC inspection should clearly show company-wide AC
temperature measurement, Chennai general arrival photograph and Chennai
AC refrigerant inspection if those rules are intended to be additive.
The manager must not guess whether the highest-priority branch+service
configuration erased the company AC requirement.

------------------------------------------------------------------------

# 7. Versioning: pin a complete configuration manifest, not just one form version

## 7.1 Configuration manifest

A job/booking must pin the exact versions of every configuration
dependency used by its workflow.

Example manifest:

``` json
{
  "manifestId": "generated-id",
  "companyId": "company-id",
  "branchId": "branch-id",
  "serviceId": "service-id",
  "resolvedAt": "timestamp",
  "components": {
    "intakeForm": "version-id",
    "diagnosisForm": "version-id",
    "inspectionChecklist": "version-id",
    "servicePreset": "version-id",
    "dropdownMasters": {
      "vehicleCondition": "version-id"
    },
    "evidencePolicy": "version-id",
    "reportTemplate": "version-id"
  }
}
```

This is a conceptual example. Adapt it to the actual schema.

The manifest must be immutable and retrievable. Store the resolved
configuration snapshot or immutable version references plus all required
dependency versions. Do not reference a mutable "latest" dropdown master
from an old job.

## 7.2 Version pinning rules

-   New booking/job: resolve and pin the applicable manifest at the
    verified lifecycle boundary.
-   Existing open job: continue using its pinned manifest for form
    definitions and rules.
-   New published version: affects eligible future records only.
-   Restore: publish a new version derived from an earlier version;
    never rewrite version history.
-   Report issued: pin report template/branding snapshot at
    issuance/delivery.
-   Historical values: retain stable field IDs, original
    labels/types/units or a historical display snapshot.

## 7.3 Change handling matrix

  -----------------------------------------------------------------------
  Change                  Existing open job       New job
  ----------------------- ----------------------- -----------------------
  Dropdown option         Historical value        Uses current active
  deactivated             remains readable;       option set
                          selection policy        
                          follows pinned version  
                          unless safety requires  
                          blocking new selection  

  Field label changed     Preserve original label New label
                          in historical view or   
                          render via pinned       
                          version                 

  Field deleted           Retain archived         Omit if not in new
                          definition and value;   manifest
                          do not erase history    

  Field type changed      Keep old typed          New type only after
                          value/schema; do not    validated migration/new
                          reinterpret silently    field version

  Service type changes    Re-resolve only through Resolve new service
                          an explicit controlled  configuration
                          transition; show impact 
                          and require             
                          authorization           

  Job moves branch        Do not silently replace Resolve destination
                          manifest; apply         branch
                          explicit                
                          transfer/rebase         
                          workflow and record     
                          both original and new   
                          context                 

  Administrator restores  Existing jobs unchanged New jobs use newly
  old config                                      published restore
                                                  version

  Live                    Always query current    Always query current
  stock/technician/bay    operational data        operational data
  availability changes                            
  -----------------------------------------------------------------------

Do not freeze real-time operational facts in a configuration snapshot. A
manifest pins configuration definitions, not current stock, technician
availability, bay availability, payment status or vehicle-release state.

## 7.4 Concurrent editing and publication

Use optimistic concurrency: - Each draft has a revision number/ETag. -
Save/publish must include the revision last read. - If another manager
changed it, reject with a conflict and show compare/reload. - Never
silently overwrite another manager's work.

Publishing must be atomic: validate all referenced versions and
dependencies, create immutable version and update active pointer in one
transaction or equivalent safe operation. On failure, previous published
version remains active.

------------------------------------------------------------------------

# 8. Custom field engine: controlled no-code, not arbitrary programming

## 8.1 Supported MVP field types

Only expose field types whose rendering, validation, persistence,
permissions and tests are implemented: - Short text / long text. -
Integer / decimal. - Date / time / date-time. - Single-select
dropdown. - Multi-select only where the data model supports it. - Radio
/ checkbox / Yes-No. - Measurement with unit and precision. - Photo/file
upload using the secure evidence/file pipeline. - Repeating table only
after a stable row schema and validation model exists. -
Read-only/system value.

Do not add signatures or arbitrary formula fields merely to make the
palette look comprehensive.

## 8.2 Field identity and duplicate prevention

Each field has: - Stable immutable `fieldId`. - Stable machine key. -
Editable display label(s), including optional Tamil label. - Type and
schema version. - Validation definition. - Unit/precision where
relevant. - Scope and applicability. - Data classification. - Visibility
permissions. - Report eligibility. - Knowledge eligibility. - Lifecycle
status.

Before adding a field, suggest existing reusable fields based on exact
key and semantic similarity. Require manager confirmation. Do not allow
two fields to represent the same canonical business fact in the same
extension point unless explicitly justified.

## 8.3 Declarative conditional rules

MVP operators: - Equals / does not equal. - Contains / does not
contain. - Greater than / less than / greater-or-equal /
less-or-equal. - Is empty / is not empty. - AND / OR groups.

No arbitrary JavaScript, SQL, API calls, executable formulas or
user-authored code.

Build a dependency graph and reject cycles at draft validation/publish.
Conditions may depend only on fields in the same allowed context and
permitted upstream data.

## 8.4 Hidden mandatory field behavior

Define the rule precisely: - A field hidden by a valid condition is not
required for that submission. - A field that becomes hidden after the
user entered a value must not silently delete the value. - The UI should
retain it in draft state and clearly mark it as inactive/not submitted,
or preserve it in a separate audit-safe state according to policy. -
Backend validation evaluates the same condition graph as the frontend. -
A mandatory protected field cannot be hidden by tenant conditions. - On
submit, validate the active required fields for the exact pinned schema.

## 8.5 Correct value semantics

Do not use truthiness to decide whether a field is missing: - `0` is a
valid numeric answer. - `false` is a valid boolean answer. - Empty
string, null and absent property are distinct where relevant. - Numeric
precision, minimum/maximum and unit conversion must be explicit. - Store
canonical value and unit; display formatting can vary by locale. -
Validate dropdown values against the exact allowed version. - Prevent
invalid parent-child combinations on the backend.

------------------------------------------------------------------------

# 9. Service packages: new service versus new backend capability

## 9.1 What a manager can create

A manager may create "Premium AC Health Check" using supported existing
capabilities: - Service name, description and category. - Applicable
vehicle/service filters supported by current data. - Inspection
checklist. - Diagnostic measurement form. - Default estimate item/labour
preset using existing estimate model. - Additional evidence request
using existing evidence verification. - Customer report sections. -
Branch availability and active status.

## 9.2 What needs a developer extension

A manager cannot create an entirely new technical operation that
requires: - A new workflow stage. - New state transitions. - New
inventory semantics. - New approval authority. - A new safety
certification algorithm. - New OEM/insurance/EV integration. - A new
evidence verification method.

Create a documented extension request path for these needs. Do not
represent a custom form as an implemented domain capability.

## 9.3 Evidence policy

A new photo field is not automatically verified repair proof.

Evidence must carry: - Evidence requirement ID. - Job/task
association. - Uploader identity and timestamp. - Original file
identity/hash where supported. - Verification state. - Reviewer identity
and decision. - Rejection reason and resubmission history.

Only evidence accepted through the existing verification mechanism can
satisfy mandatory repair proof. A custom field cannot set
`verified=true`, certify a repair or bypass QC.

------------------------------------------------------------------------

# 10. Multi-company and multi-branch architecture

## 10.1 Tenant model

Company is the tenant boundary. Branches belong to a company.

Each tenant owns: - Employees and role assignments. - Customers and
vehicles according to the chosen product ownership model. - Bookings and
jobs. - Repair history and evidence. - Configuration drafts and
published versions. - Service packages and master data. - Reports and
branding. - Tenant audit records and data exports.

Define explicitly whether a customer/vehicle may be shared between
branches within the same company. Do not infer cross-company sharing.
Cross-company access must be denied by default.

## 10.2 Company onboarding

Provisioning flow: 1. Company registration. 2. Verify owner/admin
identity. 3. Create company tenant. 4. Create first branch. 5. Create
initial company administrator membership. 6. Assign default standard
configuration pack. 7. Create company-scoped storage namespace and
settings. 8. Record provisioning audit event. 9. Confirm completion only
after all required steps succeed.

Provisioning should be all-or-nothing or safely resumable with
cleanup/rollback. Never leave a half-created company with ambiguous
access.

## 10.3 Employee lifecycle

Support: - Invite employee. - Accept invitation. - Assign one or more
permitted roles. - Assign company and branch access. -
Activate/deactivate membership. - Revoke sessions on deactivation. -
Transfer employee between branches with audit history. - Transfer
between companies only through an explicit offboarding/onboarding
process.

Do not let an employee-supplied company ID grant membership.

## 10.4 Tenant isolation enforcement

Every tenant-owned API, query, file, cache, job and search must use
server-verified tenant context.

Required rules: - Derive company identity from authenticated membership
and authorized selection, not arbitrary request input. - Check object
ownership on every read/write/update/delete. - Include tenant scope in
database queries and unique constraints where appropriate. - Branch
access is separately authorized within the company. - Scope file object
keys and authorize every upload/download/signed URL. - Include tenant
identity in cache keys for tenant-specific data. - Propagate verified
tenant context to background jobs and revalidate it in workers. - Scope
rate limits/quotas where shared resources could affect other tenants. -
Keep platform-admin cross-tenant operations separate, least-privileged
and audited. - Do not assume UUIDs or random IDs provide security.

If PostgreSQL is adopted, evaluate Row-Level Security as defense in
depth, while retaining application authorization. RLS is not a
substitute for correctly scoped application logic and must be tested
with actual database roles.

## 10.5 Repair intelligence tenant boundaries

This is especially important.

Company A's technician must not retrieve Company B's private repair case
simply because both involve the same make/model.

Default policy: - Private repair records remain tenant-private. -
Knowledge publication requires an explicit eligibility pipeline. -
Remove or exclude customer identity, contact information, registration
numbers, personal notes, uploaded documents and unrelated fields. - Only
approved technical observations and verified outcomes can be considered
for knowledge. - Cross-tenant collective intelligence is disabled by
default until an explicit governance, consent, anonymization,
authorization and product policy is designed. - If a future shared
knowledge corpus is allowed, it must contain curated de-identified
technical knowledge, not raw job records. - Tenant-specific retrieval
must always filter by authorized scope. - Platform/global knowledge must
be a separate, explicitly governed dataset.

## 10.6 Tenant isolation acceptance tests

Create Company A and Company B with similar vehicles and repair cases.
Attempt cross-tenant access through: - Direct API IDs. - Search. -
Semantic/vector retrieval. - File URLs. - Reports. - Caches. -
Background jobs. - Exports and backups.

All unauthorized access must fail. A Company A user must not discover
the existence or content of Company B's private record.

------------------------------------------------------------------------

# 11. Persistence and production reliability

## 11.1 Immediate risk

The supplied gap report describes a real deployment reset where
customer, vehicle and job-card entries disappeared until backup
restoration. Treat this as a release-blocking reliability issue, not a
minor future enhancement.

A local JSON file may be acceptable for a prototype or controlled
single-process demo. It is not a sufficient production persistence
strategy for concurrent multi-company workshop operations unless the
deployment environment explicitly guarantees durable storage and the
application safely handles concurrent writes. Even then, a database is
the preferred production direction.

## 11.2 Safe migration strategy

Do not abruptly replace the current JSON store.

1.  Make a verified external backup of the database/state file, evidence
    files, configuration versions and report artifacts.
2.  Restore that backup into a disposable test environment.
3.  Document current schema and references.
4.  Design an export/import migration with record counts and checksums.
5.  Run migration on a copy.
6.  Validate customers, vehicles, jobs, stock, invoices, payments,
    evidence, configs and versions.
7.  Test rollback.
8.  Cut over only after acceptance and explicit approval.

Never run destructive migration tests against the only copy of
production data.

## 11.3 Production persistence target

Evaluate a managed/durable relational database such as PostgreSQL for
transactional business records and configuration metadata.

Potential model: - Relational tables for companies, branches,
memberships, customers, vehicles, bookings, jobs, tasks, inventory,
estimates, invoices, payments, evidence metadata, QC reviews and audit
events. - JSON/JSONB for versioned form schemas, flexible custom values
and configuration snapshots where appropriate. - Immutable configuration
version records and manifest references. - Object storage for evidence,
logos and generated reports, with tenant-aware authorization.

Do not store large evidence binaries in JSON state files. Store metadata
and secure object references in the database.

## 11.4 Required reliability controls

-   Durable production database and persistent object storage.
-   Atomic database transactions for related business updates.
-   Safe concurrency handling for simultaneous edits.
-   Automated backups and documented retention.
-   Point-in-time recovery where supported by the chosen service.
-   Regular restore drills, not merely "backup job succeeded".
-   Tenant-safe export and restore procedures.
-   File checksum/integrity verification.
-   Migration version tracking.
-   Monitoring for failed writes, storage errors and backup failures.
-   No success UI before durable write confirmation.

Backup acceptance test: restore a known backup into a clean environment
and verify record counts, relationships, evidence links, configuration
manifests and report snapshots. Test recovery for one tenant without
exposing another tenant's data.

------------------------------------------------------------------------

# 12. Document importer: staged, measurable and privacy-aware

## 12.1 Correct target

The importer should convert a blank workshop document into an editable
**draft form**, not promise pixel-perfect automatic reconstruction.

The current report says the importer uses Tesseract.js and BGE-small.
Verify exact implementation and versions before changing them.

## 12.2 Processing pipeline

1.  Validate file and user permission.
2.  Detect whether the document appears blank/template-like or contains
    personal/customer data.
3.  Warn/reject filled customer documents according to privacy policy.
4.  Validate file signature, allowed type, size, page count, dimensions
    and processing limits.
5.  Render/normalize pages and orientation.
6.  Extract native PDF text where available.
7.  Run OCR only where required.
8.  Detect layout: columns, sections, headings, tables, checkboxes,
    lines, labels and input regions.
9.  Identify candidate fields and preserve source page/coordinates.
10. Suggest types only when evidence supports them.
11. Match extracted labels to existing fields.
12. Calculate confidence/review state.
13. Show original and reconstructed form side-by-side.
14. Require manager correction/confirmation.
15. Validate the draft.
16. Save as draft configuration only.
17. Clean up temporary source and intermediate files according to
    retention policy.

## 12.3 Tool strategy

Do not replace tools based on a feature checklist. Benchmark them on
10--15 real, authorized blank automotive forms with different layouts.

-   **Tesseract:** retain as a baseline for printed text OCR. Use
    structured output such as TSV/hOCR for word coordinates and
    confidence. It is not a complete layout-to-form reconstruction
    engine and handwriting is a known weak point.
-   **Docling:** evaluate for PDF/image document parsing and
    layout/table structure. Its supported input list includes PDF and
    common image formats. A scanned PDF still needs OCR; PDF parsing
    alone does not magically read a scan.
-   **BGE-small:** retain for candidate semantic matching only.
    Similarity is not proof of correct field type, unit, validation or
    business meaning.
-   **Tamil + English:** test actual language packs and mixed-script
    samples. If OCR quality is inadequate, mark for manual entry rather
    than hallucinating.
-   **Vision-language model:** optional later experiment only if
    privacy, hosting, cost, latency and data handling are acceptable.
    Never send private customer documents to an external model without
    an approved data policy.

Official technical references are listed in Section 22.

## 12.4 Difficult document cases

Explicitly test: - Poor-quality photos and shadows. - Rotation and
perspective distortion. - Handwritten labels. - Tamil-English mixed
content. - Multi-column layouts. - Tables with merged cells. -
Checkboxes and tick marks. - Duplicate labels in different sections. -
Missing headings. - Unusual units. - Filled-in forms containing personal
data. - Multi-page documents. - Logos and headers/footers.

## 12.5 No-invention rule

Never invent: - Missing labels. - Dropdown options. - Field types when
ambiguous. - Required status. - Units. - Validation rules. - Customer or
vehicle information.

Mark uncertainty visibly. Allow user to skip a candidate, edit it or
create the field manually. If extraction fails, manual builder remains
fully usable.

## 12.6 Import evaluation metrics

For each sample document, measure: - Text label accuracy. - Field
boundary/position quality. - Reading order. - Section grouping. - Table
structure accuracy. - Checkbox detection accuracy. - Correct field-type
suggestion rate. - Incorrect semantic mapping rate. - Manual correction
time. - Total time saved compared with manual creation. - Failure rate
by document/language type.

Do not advertise an accuracy percentage until measured on representative
forms.

## 12.7 Upload security and privacy

-   Allowlist file types and verify actual file signatures, not only
    extension or Content-Type.
-   Generate server-side filenames.
-   Limit file size, page count, dimensions and processing time.
-   Store outside the web root or in protected object storage.
-   Authorize every access.
-   Use malware scanning/sandboxing where available.
-   Avoid public predictable URLs.
-   Expire temporary imports.
-   Do not retain raw images/OCR text permanently unless the user
    explicitly saves the source as a business record under an approved
    policy.
-   Log metadata and outcome without logging sensitive document
    contents.

------------------------------------------------------------------------

# 13. Preserve Z Auto's original innovations

LCNC must enhance, not weaken, these existing product capabilities:

1.  Collective Repair Intelligence.
2.  Digital Repair Proof and Intelligent Quality Verification.
3.  Digital Repair Passport.
4.  Repeat Repair Assessment and Knowledge Exclusion.

The coding agent must inspect their current implementation and create
protected interfaces/contracts.

## 13.1 Collective Repair Intelligence

Custom fields are not automatically knowledge fields.

Use explicit field/data classifications: - Private operational data. -
Internal technical notes. - Customer-visible data. - Candidate technical
knowledge. - Approved knowledge.

Only allowlisted, approved technical observations can enter knowledge
processing. Exclude personal/customer information, registration numbers,
contact data, private notes, raw evidence and irrelevant fields.

Cross-company retrieval is off by default. Any future shared knowledge
corpus requires a separate policy and de-identification/approval design.

## 13.2 Repeat Repair Assessment and Knowledge Exclusion

-   Preserve the existing repeat-repair eligibility and exclusion rules.
-   Failed, unverified or confirmed repeat cases must be treated
    according to the current documented algorithm.
-   LCNC cannot override exclusion status.
-   A manager cannot add a checkbox that makes a case eligible.
-   Any configuration changes to fields used by the algorithm require
    compatibility review and tests.
-   Keep original case identity and audit trail.

## 13.3 Digital Repair Proof and Intelligent QC

-   Custom photo/file fields do not count as verified evidence by
    default.
-   Evidence requirement definitions are protected.
-   Evidence must pass the existing verification process.
-   Rejected evidence attempts remain internal and must not appear in
    customer reports unless explicitly required by a lawful policy.
-   Technician cannot approve their own independent QC.
-   Custom fields cannot mark a job certified or QC-passed.
-   Vehicle release remains a backend-enforced decision.

## 13.4 Digital Repair Passport

-   Use only approved customer-facing data sources.
-   Do not expose internal notes, rejected evidence, private employee
    information, unrelated customer data or raw intelligence metadata.
-   Preserve the exact report version or rendered snapshot at issuance.
-   Old passports remain reproducible after branding/form changes.

------------------------------------------------------------------------

# 14. Report Designer and historical record preservation

## 14.1 Allowlisted report catalogue

Do not let managers select arbitrary database fields.

Expose only report-safe data blocks, for example: - Company/branch
identity and branding. - Customer/vehicle details approved for the
customer. - Booking/service summary. - Approved inspection findings. -
Approved diagnosis/repair summary. - Verified customer-shareable
evidence. - Actual invoice details from billing source. - Actual payment
status from billing source. - QC outcome from QC source. - Delivery
details and timestamps.

Some source values are immutable facts, even if their display
presentation is configurable.

## 14.2 Customizable versus protected

  -----------------------------------------------------------------------
  Element                 Customizable?           Rule
  ----------------------- ----------------------- -----------------------
  Logo, company name and  Yes                     Tenant/branch scoped
  permitted contact                               
  details                                         

  Section order, font,    Yes                     Presentation only
  spacing and layout                              

  Approved additional     Yes                     Allowlisted and
  fields                                          classified

  Actual invoice amount   No                      Read from billing
                                                  record

  Recorded repair outcome No                      Read from
                                                  signed/approved
                                                  operational record

  QC approval status      No                      Read from QC record

  Original evidence and   No                      Preserve source
  timestamps                                      integrity

  Payment status          No                      Read from
                                                  billing/payment source

  Internal notes and      No by default           Excluded from
  rejected evidence                               customer-facing
                                                  catalogue
  -----------------------------------------------------------------------

## 14.3 Historical snapshot

At report issuance/delivery: - Pin report template version. - Pin
branding version or copy the rendered branding data. - Pin the
configuration manifest. - Store the generated PDF/report artifact or a
reproducible immutable data snapshot. - Store issuance time, issuer and
linked job/delivery record. - Preserve source evidence references and
checksums. - Do not regenerate an old report from today's mutable
template.

If a correction is needed, issue a new amended report with an audit
trail. Do not silently overwrite the old customer document.

------------------------------------------------------------------------

# 15. Module communication and data ownership

## 15.1 Single source of truth

Define ownership for each business fact. Avoid duplicated editable
copies.

Proposed ownership to verify: - Customer/vehicle master: customer and
vehicle module. - Booking: booking module. - Inspection responses:
inspection module. - Diagnosis and measurements: diagnosis module. -
Estimate and approval: estimate module. - Stock/reservation/issue:
inventory module. - Repair task/work log: repair module. - Evidence
verification: proof/evidence service. - QC decision: independent QC
module. - Invoice/payment: billing module. - Release eligibility:
release policy/service. - Report snapshot: report service. - Form
definitions and manifests: configuration service.

## 15.2 API/service contracts

Operational modules should request a resolved form schema from the
configuration service, then submit values to the owning business
service.

The backend must validate: - Authenticated user and role. - Company and
branch scope. - Parent record ownership. - Exact pinned
manifest/version. - Field existence and type. - Conditional/required
rules. - Dropdown option validity. - Protected field policy. - Workflow
state and allowed transition. - Evidence/file permissions.

Do not let the frontend directly write arbitrary custom values into
unrelated records.

## 15.3 Events and asynchronous work

Use events only where asynchronous processing is useful, such as: -
Evidence uploaded. - Repair task submitted. - QC completed. - Report
issued. - Knowledge candidate approved.

Events must carry trusted tenant and record context. Consumers must
re-authorize and be idempotent. A queue is not a tenant security
boundary.

------------------------------------------------------------------------

# 16. Roles, staffing and permissions

Support role-based permissions without assuming every workshop has a
separate employee for every job.

A small workshop owner may perform service-advisor and billing tasks if
the company grants those permissions. Keep role assignment and
separation-of-duty policies distinct.

Minimum protected separation: - Independent QC reviewer must differ from
the technician responsible for the repair. - Only authorized users can
publish configuration. - Only authorized billing users can record/adjust
payments. - Only authorized inventory users can issue/adjust stock. -
Vehicle release requires backend checks, not a user-editable field. -
Platform administration is separate from tenant administration.

Build a permission matrix by action, entity, company, branch and
workflow state. Verify current role names from the codebase.

------------------------------------------------------------------------

# 17. Revised implementation roadmap

Security, authorization, tenant isolation and regression tests run in
every phase. They are not postponed to the final phase.

## Phase 0 --- Audit, backup and baseline

-   Inspect code and runtime.
-   Verify form inventory and current LCNC.
-   Trace all workflow extension points.
-   Inspect repair intelligence, evidence, passport and repeat-repair
    protections.
-   Verify persistence and deployment reset risk.
-   Create and restore a complete external backup in a disposable
    environment.
-   Produce audit documents and baseline tests.

**Exit gate:** Existing system is understood; data recovery has been
proven; no broad changes yet.

## Phase 1 --- One end-to-end customization vertical slice

Use an existing intake inspection as the pilot.

-   Add one custom field, such as "Vehicle arrival photograph" or
    "Additional intake observation".
-   Configure label, type, required rule and branch/service scope.
-   Draft, preview and publish.
-   Load it in the real intake screen for a new applicable booking.
-   Save its answer to the correct inspection record.
-   Verify role access and tenant scope.
-   Verify downstream visibility and customer report policy.
-   Verify old booking/job remains unchanged.
-   Add automated tests.

**Exit gate:** One real customization works end-to-end with durable
persistence and no regression. Do not build a large visual builder
before this is proven.

## Phase 2 --- Configuration foundation

-   Stable form/field IDs.
-   Extension point registry.
-   Configuration resolver.
-   Explicit replacement/additive scope semantics.
-   Manifest/version dependency model.
-   Draft revision and optimistic concurrency.
-   Atomic publication and immutable versions.
-   Protected field and policy validation.
-   Audit history.

**Exit gate:** Configurations are deterministic, traceable and safe
under concurrent edits.

## Phase 3 --- Form Library and Form Editor

-   Verified existing forms registry.
-   Compact Form Library UI.
-   Existing form editing.
-   Safe custom field palette.
-   Sections, ordering and properties.
-   Conditional rule builder.
-   Dependency cycle detection.
-   Desktop/mobile preview.
-   Draft/validate/publish/compare.

**Exit gate:** Managers can customize supported forms without code and
without disconnecting them from workflows.

## Phase 4 --- Dropdown and master data

-   Static options.
-   Reusable master data.
-   Dependent dropdowns.
-   Backend-driven choices.
-   Parent-child validation.
-   Historical option preservation.
-   Branch/company scope and permission tests.

**Exit gate:** No stale/invalid child values or cross-tenant master data
leakage.

## Phase 5 --- Services, inspections, diagnosis and repair extensions

-   Service package builder using existing supported capabilities.
-   Inspection checklist extension.
-   Diagnostic measurements.
-   Repair task form extensions.
-   Additional evidence requirements through existing verification.
-   QC context access.
-   Role and state validation.

**Exit gate:** Supported service variations work through the real
workshop lifecycle.

## Phase 6 --- Document import

-   Blank-document detection and privacy warning.
-   OCR/layout benchmark.
-   Original/reconstructed review UI.
-   Semantic field suggestions.
-   Confidence and manual correction.
-   Draft generation only.
-   PDF support after resource/security validation.

**Exit gate:** Measured time savings and acceptable accuracy on
representative real forms. Manual builder remains fallback.

## Phase 7 --- Reports and branding

-   Allowlisted report data catalogue.
-   Tenant/branch branding.
-   Report layout customization.
-   Report template version pinning.
-   Issued report snapshot/reproducibility.
-   Privacy and historical tests.

**Exit gate:** Old passports remain correct after new branding/templates
publish.

## Phase 8 --- Multi-company provisioning and production persistence

Some tenant boundaries must be designed in Phase 0/1, but full
onboarding and production deployment are completed here: - Company
registration/provisioning. - Employee invitation and membership. -
Tenant-safe storage and file handling. - Durable relational
persistence. - Migration and rollback. - Backup/restore and disaster
recovery. - Tenant-aware logs, caches, background jobs and search. -
Production authentication replacing demo role switching.

**Exit gate:** Two independent companies can operate without
cross-tenant access, and data survives redeploy/restart with proven
recovery.

## Phase 9 --- Real workshop pilot

Pilot with: - Owner/manager. - Service advisor. - Technician. - Parts
coordinator. - Independent QC user. - Billing user.

Observe actual task completion, mistakes, mobile usability, setup time
and training burden. Fix usability issues before broad rollout.

## Phase 10 --- Future domain extensions

Only after core platform stability: - Authorized dealership workflows. -
Accident/insurance workflows. - Specialized EV workflows. - New
technical verification algorithms. - New workflow stages and
integrations.

Each extension requires a domain design, backend implementation,
security review and regression suite.

------------------------------------------------------------------------

# 18. Real-world acceptance scenarios

  -----------------------------------------------------------------------
  Scenario                            Required result
  ----------------------------------- -----------------------------------
  Workshop adds one intake field      Manager adds, publishes and uses it
                                      without developer coding

  Existing label appears in imported  Suggest existing field; manager
  form                                confirms reuse; no duplicate

  AC and wheel alignment need         Correct service-specific
  different forms                     configuration resolves

  Chennai branch adds an inspection   Only applicable scope changes;
                                      company mandatory rules remain

  Another company has different forms Separate configs, customers, staff,
                                      files and repair history

  Company A searches same vehicle     No private Company B case appears
  model as Company B                  

  Job is open while manager publishes Job retains its pinned manifest

  Dropdown master is updated          Existing job uses its pinned
                                      version; new job uses current
                                      published version

  Two managers edit same draft        Second save/publish detects
                                      revision conflict

  Parent dropdown changes             Child values clear or revalidate;
                                      invalid combination rejected by
                                      backend

  Conditional field becomes hidden    It is not incorrectly required;
                                      prior draft value is not silently
                                      destroyed

  Form contains circular conditions   Publish blocked with plain-language
                                      explanation

  Numeric value is zero               Accepted when within validation
                                      rules

  Boolean answer is false             Treated as a real answer, not
                                      missing

  Field type changes after records    Historical data remains readable;
  exist                               no silent coercion

  Manager creates Premium AC Health   Supported
  Check                               package/checklist/fields/presets
                                      work in existing stages

  Manager requests a new technical    Clearly identified as developer
  workflow stage                      extension, not faked by LCNC

  Custom image field is added         Does not count as verified proof
                                      until evidence pipeline accepts it

  User tries to remove mandatory QC   Backend rejects

  Technician attempts own QC approval Backend rejects

  Report template changes             Previously issued passport remains
                                      unchanged

  Report designer selects internal    Field is unavailable or rejected by
  notes                               backend allowlist

  Importer cannot read handwriting    Marks uncertain; manual form
                                      creation remains available

  Importer receives filled customer   Privacy warning/rejection; no
  form                                accidental personal data extraction
                                      into a template

  Server crashes during publish       Previous published version remains
                                      active

  App is redeployed                   Data and evidence remain durable;
                                      restore process is proven

  Workshop uses default settings only Standard lifecycle works without
                                      customization

  Owner performs multiple roles       Allowed where policy permits

  Only one person is available for QC Release remains blocked until an
                                      independent authorized reviewer
                                      completes QC
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# 19. Definition of done and release gates

Every feature is complete only when: 1. Implemented in the actual
application. 2. Connected to real APIs and persistence. 3. Authorization
and company/branch isolation enforced. 4. Loading, empty, success,
validation and error states work. 5. Existing records remain compatible.
6. Automated tests pass. 7. Build and lint pass. 8. Relevant
full-workflow regression passes. 9. No new critical console/server
errors. 10. Documentation and audit notes updated. 11. Backup/rollback
path exists for data or schema changes. 12. Remaining limitations are
disclosed.

Release blockers: - Data loss after redeploy. - Cross-company data
access. - Configuration publish corrupting active version. - Historical
job changing unexpectedly. - QC/evidence/release bypass. - Incorrect
invoice/payment data. - Old passport changing after reconfiguration. -
Unverified repair knowledge leaking between companies.

------------------------------------------------------------------------

# 20. Master prompt for GPT / Google AI Studio / coding agent

You are acting as a senior product architect, full-stack engineer,
database architect, security engineer, UX architect and QA lead.

Your task is to evolve the existing Z Auto automobile workshop
management application into a professional, configurable, multi-company,
multi-branch Low-Code/No-Code platform.

This is an enhancement of a working application, not a greenfield
rewrite. Your first responsibility is to understand and preserve the
existing product.

## Stage 1: Audit only

1.  Inspect the complete repository.
2.  Identify frontend, backend, persistence, routes, APIs, services,
    models, auth, roles and tests.
3.  Run the application and baseline tests.
4.  Trace the real workflow from booking through delivery.
5.  Verify every actual form and its persisted record.
6.  Verify current LCNC, OCR, BGE matching, scope resolution, publishing
    and version pinning.
7.  Inspect Collective Repair Intelligence, Digital Repair Proof/QC,
    Digital Repair Passport and Repeat Repair Assessment/Knowledge
    Exclusion.
8.  Inspect deployment persistence, evidence storage, backup and
    recovery.
9.  Produce the audit documents specified in this plan.
10. Label every finding as verified in code, verified at runtime,
    reported but unverified or proposed.

Do not modify source code, dependencies, database structures, routes or
UI during Stage 1. Do not invent counts or capabilities. Stop and
present the audit and change-impact plan for approval.

## Stage 2: Implement the first end-to-end slice

After approval, implement one small customization end-to-end using an
existing intake inspection: - Add a custom field. - Draft and preview. -
Publish with scope. - Resolve it for a new booking. - Render it in the
real intake workflow. - Validate and save it to the correct record. -
Verify tenant/role permissions. - Verify downstream/report visibility
policy. - Prove old jobs are unchanged. - Add automated tests.

Do not proceed to a large visual builder until this slice works.

## Stage 3: Build the configuration foundation

Implement or formalize: - Stable form and field identity. -
Backend-supported extension point registry. - Configuration resolver. -
Scope merge semantics: replace versus extend. - Protected
platform/company policies. - Configuration manifests pinning all
dependent versions. - Optimistic concurrency for drafts. - Atomic
immutable publication. - Audit history and restore-as-new-version. -
Backend schema and business validation.

## Stage 4: Build the manager experience

Create the compact Workshop Settings navigation: - Forms & Fields. -
Services & Inspections. - Master Data. - Import Blank Form. - Reports &
Branding. - Published Versions.

Start with Form Library showing actual existing forms. Add a safe editor
for existing forms before new form creation. Keep protected fields
visibly distinct.

## Stage 5: Dropdowns and conditions

Implement static, shared master, dependent and backend-driven options.
Validate parent-child relationships on the backend. Support only
controlled declarative conditions. Reject cycles, unsafe rules and
hidden mandatory protected fields. Preserve historical values.

## Stage 6: Service and operational extensions

Allow service packages that use existing supported stages. Connect
inspection, diagnosis, repair task and evidence forms to real backend
extension points. Do not fake arbitrary workflow creation. Additional
images do not automatically count as verified repair proof.

## Stage 7: Importer

Benchmark current OCR against representative real blank automotive
forms. Evaluate Tesseract structured output and Docling for
layout/document parsing. Preserve source coordinates and uncertainty.
BGE similarity is only a suggestion. Do not invent field types, options,
units or rules. Require human review and save only as draft. Keep manual
builder as fallback.

## Stage 8: Innovation protections

Do not weaken: - Collective Repair Intelligence. - Digital Repair Proof
and Intelligent Quality Verification. - Digital Repair Passport. -
Repeat Repair Assessment and Knowledge Exclusion.

Custom fields must have data classifications and explicit
report/knowledge eligibility. Private customer/repair data must not
enter cross-company retrieval. QC, evidence and release checks remain
backend-enforced.

## Stage 9: Historical reports

Use an allowlisted report data catalogue. Pin report
template/branding/config manifest at issuance and store a reproducible
snapshot or immutable artifact. Never regenerate an old passport from
mutable current settings.

## Stage 10: Multi-tenancy and production readiness

Enforce server-verified tenant membership on all APIs, queries, files,
caches, background jobs and semantic retrieval. Build company onboarding
and employee membership safely. Migrate persistence only after backup,
restore test, schema mapping, copy migration and rollback plan.
Production requires durable database and file storage, automated backups
and proven restore.

## Strict implementation rules

1.  Do not rebuild the application from scratch.
2.  Do not delete working modules.
3.  Do not create duplicate form/configuration systems.
4.  Do not invent APIs, data models, routes, counts or features.
5.  Do not use mock data for production behavior.
6.  Do not hard-code master data that should come from real records.
7.  Do not allow arbitrary JavaScript, SQL or API calls in LCNC.
8.  Do not trust frontend-only validation or tenant filtering.
9.  Do not let custom fields override protected business rules.
10. Do not silently change historical records.
11. Do not publish if configuration dependencies conflict.
12. Do not overwrite another manager's draft silently.
13. Do not report success before durable backend confirmation.
14. Do not claim tests passed unless actually run.
15. Do not claim a feature is complete unless it is integrated and
    tested.
16. Keep changes small, reviewable, reversible and documented.

## Workflow for every implementation phase

Before coding: - Explain the change. - List affected files/modules. -
Explain data impact and risks. - Define acceptance tests.

After coding: - Run targeted tests. - Run build and lint. - Run workflow
regression. - Test tenant/role boundaries. - Inspect actual UI and
logs. - Report changed files, test results, known failures and
limitations.

If a requirement conflicts with existing business logic, stop and
explain the conflict. Do not choose a risky interpretation.

**First action: perform Stage 1 audit only. Do not start coding.**

------------------------------------------------------------------------

# 21. First message to send the coding agent

> Read this complete Z Auto LCNC Master Plan, including the critical-gap
> analysis. For now, perform only the repository, runtime, workflow,
> form inventory, existing LCNC, innovation-protection and persistence
> audit. Do not modify source code, dependencies, database structures,
> routes or UI. Run the current application and baseline tests if
> possible. Produce all audit documents requested in Section 3.4. Verify
> the actual data-loss risk and perform a backup/restore test only on a
> disposable copy. Clearly separate verified facts from assumptions and
> proposals. Then show me the first end-to-end customization slice, its
> extension-point contract, affected files, risks and acceptance tests.
> Wait for approval before implementation.

------------------------------------------------------------------------

# 22. Technical references reviewed

These references inform the architecture choices; they do not prove that
a particular tool or architecture is automatically correct for Z Auto.

1.  **OWASP Multi-Tenant Security Cheat Sheet**\
    https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html\
    Relevant to verified tenant context, tenant-scoped queries, cache
    isolation, file storage, onboarding/offboarding, background jobs,
    audit and tenant-safe restore.

2.  **OWASP File Upload Cheat Sheet**\
    https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html\
    Relevant to file signature validation, allowlists, size limits,
    generated filenames, protected storage, malware scanning and upload
    access control.

3.  **PostgreSQL Row Security Policies**\
    https://www.postgresql.org/docs/current/ddl-rowsecurity.html\
    Relevant to evaluating database-enforced row-level tenant boundaries
    as defense in depth.

4.  **PostgreSQL Transaction Isolation**\
    https://www.postgresql.org/docs/current/transaction-iso.html\
    Relevant to atomic publication and concurrent update handling.
    Application-level conflict detection and transaction design are
    still required.

5.  **Docling Supported Formats**\
    https://docling-project.github.io/docling/usage/supported_formats/\
    Relevant to evaluating PDF and image ingestion. Format support alone
    does not guarantee accurate form reconstruction.

6.  **Docling PDF documentation**\
    https://docling-project.github.io/docling-pdf/\
    Notes that text-based PDF parsing provides page text/coordinates;
    scanned pages require OCR.

7.  **Docling OCR installation guidance**\
    https://docling-project.github.io/docling/getting_started/installation/\
    Relevant to available OCR engine choices.

8.  **Tesseract User Manual**\
    https://tesseract-ocr.github.io/tessdoc/\
    Relevant to printed-text OCR and supported language data.

9.  **Tesseract output formats**\
    https://tesseract-ocr.github.io/tessdoc/FAQ\
    Relevant to TSV/hOCR structured outputs for coordinates and
    extraction review.

------------------------------------------------------------------------

# 23. Final product rule

**Make the business experience configurable. Keep the operational truth
protected. Make every published configuration work in a real workflow.
Preserve every historical record. Never trade reliability or tenant
privacy for a more impressive builder UI.**
