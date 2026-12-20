# Z Auto — AI-Assisted Workshop Setup
## Low-Code / No-Code Configuration: implementation plan and Google AI Studio prompt

**Scope:** Implement ONLY the AI-assisted workshop setup innovation now. Continue the existing Z Auto project. Do not implement the separately proposed Diagnostic Equipment Data Bridge, voice features, unrelated modules, or a replacement application. If any of those features already exist, preserve them untouched.

**Execution:** Read the whole document, inspect the running project and protect the current data. Then implement the three setup stages (S1, S2, S3) in sequence. If the backup or a mandatory prerequisite cannot be verified, stop at that checkpoint and explain exactly what is needed. Do not claim any unexecuted work or tests as complete.

---

## 1. Product goal and real-world problem

Independent multi-brand workshops, AC specialists, detailing centres and alignment shops need different service-specific forms and checklists. Their common booking-to-delivery workflow is broadly the same, but the information they want to record varies.

Example: an AC specialist wants to record vent outlet temperature, blower speed and an observed cabin-filter condition. A wheel alignment shop wants tyre condition and measured toe/camber values. Currently, a developer would have to add new fields and redesign screens when each workshop asks for these changes.

Build a controlled configuration layer so a workshop owner or authorized manager can:
- Reuse a standard working Z Auto setup immediately.
- Add or adjust permitted fields, inspection checklist items and reusable service presets without coding.
- Optionally upload an existing **blank** paper form, in order to get a draft digital configuration with AI-assisted field mapping.
- Preview the actual employee screens, then publish the reviewed configuration for the applicable branch/service scope.
- Make later changes without rewriting previous jobs, invoices, approvals or customer records.

This is a no-code configuration feature, not a general-purpose low-code app-development platform. A small set of safe, genuinely useful options is preferable to a complicated workflow builder. Employees should never have to create or edit configurations while servicing vehicles.

### Example: Chennai Main introduces an AC inspection setup

1. The manager opens Workshop Settings and chooses Customize Existing Setup.
2. Selects Chennai Main and the existing AC/climate service type (look up the real service enum from the project).
3. The manager can start with the existing baseline, copy an existing setup, or optionally upload a blank AC inspection checklist as an image or supported PDF.
4. The system reads text and suggests reuse of existing data fields (e.g., vehicle registration, odometer, complaint, technician findings), plus suitable new field candidates. It does not fill any actual customer's record.
5. The manager approves the mappings, adds three service-specific fields, chooses units/options, and chooses whether an intake field is required or optional. Existing system-required fields remain present.
6. Preview the actual intake/diagnosis form using a non-persistent preview fixture. Publish the configuration after validation.
7. The next applicable new booking automatically uses the approved setup. The service advisor enters the usual customer/vehicle details plus only the applicable inspection fields; the technician sees the relevant diagnostic fields.
8. Continue repair, independent QC, billing and delivery as before. The older delivered Seetha job remains unchanged. No developer assistance is required for this supported customization.

The new feature is primarily for onboarding and occasional configuration. The setup should not be a compulsory repeated step for every customer.

---

## 2. Protect the existing app before changing anything

- Determine the actual project files, shared types, existing repair/evidence templates, service identifiers, booking/inspection/diagnosis/estimate screens, routes, roles, persistence and tests. Reuse the actual code; the field and component names here are illustrative.
- Preserve all working Phase 1–7 capabilities: authenticated RBAC/branch isolation; demo-mode role switching and route state; booking, intake and job workflow; estimates, inventory and actual task lifecycle; real BGE retrieval with existing compatibility/eligibility thresholds; real Jimp/ZXing/Tesseract evidence checks; independent QC and release gates; billing and delivery; original Repair Passport; immutable repeat assessment and knowledge exclusion; audit and backup/restore.
- The user previously had JOB-2026-0001 delivered, with published knowledge and stored evidence. Inspect actual current state instead of assuming old counts. Do not modify or replace the user's records or create demo jobs in the active live store.
- Before edits: confirm a fresh full backup has been downloaded outside the AI Studio container via Demo Utilities. Inspect the real backup counts and stored evidence integrity, and make an additional in-container safety snapshot. Record state/evidence hashes and revision. If a recent verified off-container backup is not available, stop before modifying code/data and tell the user how to obtain it. If already confirmed and current, do not ask them repeatedly.
- Existing JSON store, private evidence files and atomic write/concurrency design remain. Only additive, validated and idempotent schema evolution. Configuration and recorded custom values must survive restart, backup/restore and source upgrades. Never promise that ephemeral container disk survives redeployment.
- Use isolated disposable DATA_DIR copies for tests/demos. Never reset/reseed over live data. No cloud service, paid API, environment secret or mandatory new hardware. Add dependencies only if required and verified; do not replace working BGE or OCR implementations.
- Keep professional navy/blue shared design language, accessibility, responsive layout and normal existing navigation. Do not replicate another proprietary interface.

---

## 3. User interface: one configuration workspace, no complexity for normal employees

Add ONE new sidebar route under System: **Workshop Settings** (or integrate into existing authenticated settings entry if one exists). The server, not just the menu, enforces permissions. Manager may manage configuration within authorized branches; admin can manage tenant-wide defaults and cross-branch scope if permitted. Never allow arbitrary custom role permissions or add a "superuser bypass". Normal employee screens only render the applicable published fields and presets.

### 3.1 Landing screen

Show **Current published setup** (scope, service, version, status; simple count of custom fields and preset items), and a compact list of setups with Draft / Published / Archived status; workflow for edit, duplicate, preview and publish. Respect search and filtering if setup count grows. Include three visible starting choices:
- **Use standard setup** — existing Z Auto form, ready without any configuration.
- **Customize existing setup** — clone active/base setup to draft and open the simple form editor.
- **Import a blank form** — optional AI-assisted route.

Keep advanced version history and mapping diagnostics secondary/expandable. Empty state explains the standard setup is already active. Do not force upload, onboarding wizard completion, AI model call or a new role switch before the rest of the app works.

### 3.2 Wizard (four short steps, draft autosave with visible status)

Step 1 **Choose scope:** name the setup, choose an authorized branch or tenant-wide scope (admin only), and choose an existing service type or All services. Use actual existing branch/service names and IDs; do not create a new repair type unsupported by evidence/workflow rules.

Step 2 **Customize:** use a list of fields arranged by their existing screen (Intake & Inspection, Diagnosis). The manager sees existing system fields and added custom fields. Existing required/system-controlled fields are labelled Locked; explain why in one short tooltip. Where a core field is already stored, reuse that field rather than creating a duplicate input. Do not let owners rename machine-readable IDs, hide mandatory information or change the meaning of existing data.

Step 3 **Preview:** use the same renderer/components used by real intake/diagnosis screens, with clearly labelled, isolated preview values. Preview the chosen branch/service, how a typical advisor/technician sees it, required fields, and mobile layout. No data writes to live bookings/jobs. Show a short change summary from current version. Verify that the preview matches the published form. A manager can return to edit or discard their own draft.

Step 4 **Publish:** server validates schema, permissions, uniqueness, field keys, service/branch compatibility and version conflicts. Show "Applies to new bookings only; existing jobs keep their original form." Require one explicit confirmation with scope and changes. Publication is atomic. Show published version and an **Open Bookings & Intake** shortcut. Do not automatically create a booking, estimate or completed task.

Draft editing, autosave, publish and revert must have inline error/success feedback. Use optimistic concurrency and persistent drafts, not browser-only localStorage. If stale, reload/compare without overwriting another user's edits. No fake success on network failure.

---

## 4. Practical no-code configuration: bounded fields, checklists, service presets

### 4.1 Field builder

Support a small, typed catalog that a nontechnical manager can understand:

| Display type | Example | Expected validation |
|---|---|---|
| Short text | Customer's preferred contact instruction (staff-only) | Length bound; plain text |
| Long text | Additional AC observations | Length bound; plain text |
| Number with explicit unit | Vent outlet temperature (°C) | Finite number, optional user-set input bounds; no invented safe limits |
| Single choice | Cabin filter condition | Manager-defined choices, stable option IDs |
| Yes / No / Not checked | Blower operation checked | No preselected result; distinguish false from missing |
| Date | Document date, when useful | Valid date; no fabricated default date |

Allow label, short helper text, section, order (move up/down controls; drag optional), appropriate options/unit, active/archive state, and a **Required during final intake inspection** switch for new intake fields. Do not force custom fields at the initial appointment/booking entry; render them at the existing inspection step. Support an optional explicit Not applicable / Not recorded reason when configured by the manager. Required fields must not be auto-filled with invented readings; a value of 0 or No must be treated as valid when appropriate. Honour server-side validation and show errors next to the field.

For diagnosis, add optional measurement/observation fields to the existing Diagnosis & Intelligence form. Use existing structured diagnostic test types for compatible data where feasible; if no dedicated diagnosis finalization stage exists, do not invent one. Do not block search, estimates or release through a new custom diagnosis gate. The actual technician confirms diagnosis using existing workflow.

For choice fields, options may include "Not checked" explicitly; never default to "Good"/"Passed". User input bounds are form input validation, not vehicle health standards. Do not auto-interpret a measured value as safe/unsafe. If units change after publishing, keep historical units and values intact; no silent conversion.

Allow manager to control the order of new fields, disable/archive unused custom fields for future versions, and reorder/hide existing fields ONLY if the actual project identifies them as safe optional presentation fields and no safety, API, billing or eligibility dependency is affected. Otherwise they remain locked. Do not blindly hide core fields. Always show actual existing recorded information in the authorized history even if a newer setup no longer displays that field.

### 4.2 Configurable inspection checklist

Allow manager to add service-specific inspection items (for example: AC vent condition; blower response; unusual cabin noise). Reuse the same typed field/checklist definitions and applicability logic, not a second unrelated checklist database. Store actual observations with status, optional note and actor/timestamp according to existing inspection APIs. Items default to Not checked; no automatic passes. An intake checklist can be designated required for that existing inspection-save action only, with a configured N/A reason where applicable.

This supplementary inspection checklist must not replace task-specific proof templates, mandatory photos/barcodes/OCR/material issue checks, independent QC, release blocking or existing audit requirements. It is not a new mechanic safety certificate. MVP must NOT offer an arbitrary evidence requirement editor or ability to turn off existing QC/release checks. Extending protected proof policies is a separate, controlled change.

### 4.3 Service presets for repeatable estimates

Provide a small reusable service-preset editor in the same configuration workspace. A manager selects existing supported repair task templates and optional default descriptions/labour amounts as **editable estimate suggestions**. Example AC Service preset suggests AC system repair and general inspection using actual existing repair template identifiers. Do not create new arbitrary repair type IDs or unsupported QC templates from an uploaded form.

Expose a compact **Use Service Preset** action in the existing estimate draft. It populates draft rows after explicit selection; existing unsaved rows are preserved or explicitly replaced with confirmation. Do not auto-approve estimates, assign technicians, reserve parts, apply payment, mark tasks complete, or create actual repair jobs. Existing price/versioning/stock/approval rules apply; prices stored using existing integer-paise validation. Presets may suggest no fixed price (blank editable amount, not an invented quote). Final parts selection/availability remains in the existing flow. Do not put a mandatory preset-chooser in every job; use normal estimate creation if no preset is needed.

---

## 5. Real AI-assisted setup from existing blank forms

This is the innovation's intelligent onboarding capability, not a mock chatbot and not OCR of customer data for its own sake.

### 5.1 Import blank form

Manager uploads a blank form (PNG/JPEG, and text PDF if supported by a tested library). State clearly: upload a blank checklist/form without customer identifiers, registrations, completed measurements or confidential personal data. Do not require any form upload; blank/manual builder always works.

Use private, bounded, server-side processing:
- Real existing Tesseract.js OCR for PNG/JPEG; use text extraction for selectable PDF only if installed/verified; if needed choose a maintained compatible PDF parser. For scanned PDF, support only if safe rendering and actual OCR are tested; otherwise show "Please upload a clear photo or use manual setup." No claim of universal handwriting, table understanding or every PDF format.
- Verify MIME/magic bytes, size, image dimensions, resource/time/page limits, safe file handling. Reject encrypted/malformed/unreadable documents. No external AI transfer by default. Treat OCR text as untrusted content; embedded scripts/instructions/URLs do not change system behavior. No executable expressions or arbitrary code generated from documents.
- Use transient private upload/processing storage and clean up on cancel, commit or bounded expiry. Do not permanently retain raw uploaded forms or OCR text unless explicitly necessary and separately approved. Persist approved configuration/field labels, extraction method and limited non-sensitive mapping provenance; do not put personal information from a source form in a knowledge base or logs. Remind that automated checks cannot guarantee a form is free of customer data; preview and remove accidental sensitive labels/values.

### 5.2 Convert text into reviewable suggestions

Use reliable parsing of printed labels, headings, colon-separated prompts, recognizable option groups and checklist text. Do not claim layout/checkbox detection if unsupported. Extract candidate field labels and source snippets. Existing BGE-small model provides **real semantic field matching** between candidate labels and a curated catalog of existing Z Auto fields (canonical display label, description and safe synonyms). Keep this separate from repair knowledge retrieval, with independent cache/queries and no repair-index changes.

Suggested matching approach:
1. Normalize case, whitespace and punctuation; try deterministic exact aliases first.
2. Embed unmatched candidate labels and allowed schema descriptions using existing local BGE inference. Compute actual cosine similarity and rank a small set of plausible existing fields. Use conservative, configurable internal thresholds and ambiguity gap based on a labelled setup fixture evaluation, not the repair-case retrieval threshold. Never show an arbitrary "AI accuracy" percentage. Show "Suggested: existing odometer field", alternatives, and uncertain/no match. The numerical similarity itself is optional in advanced details and is not probability.
3. If no credible match, propose a custom field name and an editable type. Infer a number/unit from explicit printed units where possible; propose a select only if options were actually captured. Otherwise default to generic text or ask the manager to choose. Do not invent missing options/units, auto-mark a field as required, or populate actual measurements.
4. Detect duplicate/near-duplicate labels within the draft and compare against existing fields. Offer Map to Existing / Add New / Ignore; flag conflicting semantic matches, ambiguous fields and unsafe candidate labels. A manager may correct the mapping. If OCR or BGE fails, retain safe extracted text when available and permit exact alias/manual setup; report which capability failed. Do not silently fabricate inference output or fallback into a fake AI result.

Example (fictional blank form; all suggestions require human review):

| Printed label | Suggested action | Review result |
|---|---|---|
| Vehicle Reg. No. | Reuse existing vehicle registration | No duplicate field |
| KM Reading | Reuse existing odometer field | No duplicate field |
| AC Vent Temp (°C) | Add numeric field, unit °C | Manager may rename it |
| Blower Speed | Add a field; type/options need review | Manager chooses options |
| Filter Condition: Clean / Dirty / Not checked | Add single-choice field | Manager confirms actual source options |

If an existing field is already recorded in customer/vehicle or booking, the generated config should refer to that actual value or show existing input in its normal place; never introduce another mandatory copy. Mapping to a core field does not alter its underlying validation, permission or semantics. Publish only manager-approved choices. No generated actual vehicle diagnosis, repair tasks, estimate decisions or root causes.

### 5.3 What "AI-assisted" means for the MVP

OCR recognizes printed text; semantic embeddings suggest matching existing data fields; bounded deterministic parsing and a human review produce the safe versioned configuration. This is genuine AI assistance without a mandatory cloud LLM. It is NOT general natural-language code generation or automatic reconstruction of arbitrary forms. Manual setup is fully supported even if the AI model is unavailable. Optional later natural-language configuration from an owner instruction requires its own validated intent-to-schema proposal and review; do NOT add a free-form LLM chat agent or paid API in this phase.

---

## 6. Runtime integration, data model and publication rules

Extend actual shared types, validation and store with an additive configuration layer. Suggested concepts (adapt names to real project):
- Setup series ID, tenant ID, authorized scope, selected existing service ID or all services, human-readable name.
- Immutable published setup version, editable draft/revision, field definitions (stable IDs and typed options), allowed existing field references, checklist definitions, estimate presets and lifecycle/audit metadata.
- Custom values stored with field ID, definition/version reference and actual value, unit/option label snapshot as needed; associate with booking/inspection or job diagnosis. No generic arbitrary JSON injection or raw executable rule objects.
- Existing jobs without customization remain on the legacy/standard form; do not backfill synthetic data. Store stable version references for new applicable bookings and reuse the same snapshot on resulting job cards and later delivery/history. Retain or archive old published definitions so historical values remain readable. Do not delete published field definitions/versions that are referenced by records.

### 6.1 Scope and applicability

Keep applicability simple: one effective setup for a newly created booking. Suggested deterministic precedence after tenant/branch authorization:
1. Branch + exact service
2. Tenant-wide + exact service
3. Branch + all services
4. Tenant-wide + all services
5. Built-in standard setup

Resolve exactly one version, not an unpredictable merge of multiple setups. Explain override priority in the publish preview. The draft should copy the current effective configuration as a starting point so the manager can deliberately inherit relevant items without hidden merging. Allow only one active published setup for a given exact scope and service. Block ambiguous/duplicate publications. Tenant-wide scopes are admin-only; branch-limited managers cannot edit another branch or publish broadly. Preview verifies the selected scope. Where no matching config exists, built-in baseline automatically applies.

Pin the effective published version when the NEW booking is created (including walk-in via existing workflow) and carry it forward into the job. Do not apply later versions to open bookings/jobs or delivered history. Preserve the pinned configuration if an existing permitted booking edit changes service or branch; show the original recorded setup and use existing manual/core workflow rather than silently rebinding custom data. A future controlled migration of open jobs is out of scope; managers should publish changes for future bookings. If a follow-up booking is created, it chooses the currently effective version for the new booking while the linked historical job keeps its old version.

### 6.2 Save, validate, display

- Authorization is server-side and uses existing role/branch/job permissions. Runtime form config available only where scope is authorized. Server derives effective setup and validates custom keys/type/options/required stage; reject spoofed field IDs and options, unknown IDs, wrong version, cross-scope modification and invalid values. Keep default system validators separate and locked.
- Record custom intake fields with existing inspection save; do not require them just to schedule a booking. Record custom diagnostic fields via existing permitted diagnosis save. Persist atomically with relevant records, preserve existing fields and work on retry/reload, respect concurrency, and handle unsaved field edits gracefully. Keep ordinary forms short: only active fields applicable to selected service. Render section only when there is something to answer.
- All delivery, estimate, assignment, parts, QC and feedback stages continue with existing server rules. Config can add agreed form data and preset suggestions; it cannot execute server transitions, bypass payment or override safety conditions. No custom scripts, arbitrary conditional expression engine, user-defined APIs or workflow DAG designer.
- Add an audit trail for draft creation/update as appropriate, publish, revert, archive, and relevant validated custom field changes with actor/time/version/scope. Avoid raw OCR or private customer values in general logs.
- Restore previous config by publishing a **new** version from the earlier snapshot for future bookings. Do not change records attached to either historical version. Deactivate/archive unused configurations without deleting history. Confirm before publish/revert and show impact.
- Show stored custom observations in the existing authorized job overview/intake/diagnosis summary and staff Repair Passport only where useful. Customer-safe printing of new custom fields is OFF by default; a manager may mark a non-sensitive field eligible for customer display, but staff explicitly review/select it in the existing customer preview, and protected/private fields stay excluded. Do not expose arbitrary free-text custom values or PII to cross-branch embeddings, case retrieval or public reports. Keep Collective Repair Intelligence current inputs, filters and publication behavior intact; use existing mapped canonical fields normally. Custom field values are not automatically promoted into the shared knowledge base.
- Include configuration versions and values in complete backup/restore, validate restored schema and references, preserve older bundles. No secret/session export. Verify restart persistence.

---

## 7. Implementation stages (one innovation only)

**S1 — Foundation and manual no-code setup.** Inspect and verify backup first. Implement schema, role-scoped configuration APIs, immutable publication, draft/preview, scope matching and version-pinned runtime rendering. Integrate typed intake/diagnosis fields and checklist entries, estimate draft presets and history. No AI dependency for this stage. Run focused tests and existing regressions.

**S2 — AI-assisted blank-form onboarding.** Add secure import UI, actual OCR/text extraction, normalized candidates, real schema matching with BGE, corrective review, duplicate detection and manual alternatives. The output feeds the SAME draft editor and publication flow from S1, not a second form engine. Use labelled synthetic blank fixtures and genuine local inference. No automatic publication.

**S3 — End-to-end integration and demonstration readiness.** Verify actual role-specific UI, persistence and regression tests. Perform browser checks if an available browser supports them. Update README (supported field types, scope/version behavior, user guide, source-form support, backup steps, limitations). Export clean source excluding runtime records, sessions/secrets, backups, dependencies and caches. Confirm live data/evidence untouched by tests, healthy server, and recommend another full backup. Report actual observations; mark unrun checks.

---

## 8. Required acceptance tests

All state-changing tests and demo rehearsals must run on disposable isolated stores. Do not alter the user's delivered example.

| Test | Observed result required |
|---|---|
| S01 Baseline | Entire normal booking-to-delivery works with zero custom setup or AI calls. |
| S02 Manual builder | Authorized manager adds, orders and edits typed fields/checklist, with no coding. A draft does not change live employee screens. |
| S03 Scope | Publish AC setup for Chennai. Applicable new booking sees fields; other service/branch remains baseline or its own authorized setup. Exact precedence and duplicates handled. |
| S04 Permissions | Advisor/technician cannot publish or spoof config; branch manager cannot edit another branch or tenant-wide scope; admin scopes validated. |
| S05 Typed validation | Number zero, No and optional blank stored correctly; malformed numbers, forged choices/IDs, stale versions and missing required final intake fields rejected with clear local feedback. |
| S06 Existing fields | Map registration/odometer to actual fields, no redundant input; locked system fields cannot be hidden/removed or repurposed. |
| S07 Runtime | Advisor saves inspection and technician saves diagnosis using the SAME published definitions as preview. Actual values persisted and visible after refresh. |
| S08 Service preset | Selected preset fills only editable estimate draft with actual supported task references; estimate approval, inventory, QC, billing and release gates still enforced. |
| S09 Real OCR | Labelled blank image is genuinely OCR processed. Parsed candidates include actual source text; no invented labels in failed/blank input. |
| S10 Real semantic mapping | Nonidentical labels mapped/suggested using real BGE inference; ambiguity or low confidence requires review; test actual model failure and manual/exact fallback without fabricated scores. |
| S11 Source review | New fields/types/options/units explicitly reviewed, duplicates mapped/ignored; populated/unsafe snippets can be excluded, imported content never executes or publishes automatically. |
| S12 Lifecycle versioning | Booking/job pinned to v1 remains v1 after v2 publish, including existing custom values and original historical units. New booking receives v2. Restore v1 as v3 only affects future bookings. |
| S13 History / privacy | New stored data appears in staff view as applicable; customer print only includes approved safe fields; old delivered passport and case eligibility unchanged; custom PII never enters shared retrieval. |
| S14 Security | Test disguised file, excessive input, malformed template, cross-tenant/branch access, role spoofing, unsafe labels/scripts, concurrency and audit. |
| S15 Durability | Drafts, published versions, values and presets survive restart and full backup/restore; legacy backup loads; existing live job/evidence hashes remain intact. |
| S16 UI | Test desktop and 390px mobile builder, preview, runtime forms, keyboard access, errors and role switching; no unintended clipping or extra mandatory onboarding. |
| S17 Regression | Production Vite build, TypeScript check, previously passing backend suites and new tests run successfully, or explicitly report exact failures/unrun checks. |

## 9. Demonstration to Team Lead (3–5 minutes, isolated data only)

Prepare two small fictional **blank** inspection form fixtures: AC service and general inspection. The AC fixture contains existing labels (Vehicle Reg. No., KM Reading) and new labels (AC Vent Temp °C, Blower Speed, Filter Condition). Labels are test examples, not verified manufacturer-specified service limits. Use actual OCR and actual BGE; a generated sample is not an authentic workshop form.

1. Sign in as workshop manager. Show the default app already works, open Workshop Settings, choose AC service + a permitted demo branch.
2. Upload blank AC form; watch source text become candidate fields. Show reuse of existing registration/odometer rather than duplicate inputs. Add/adjust custom labels and choices with simple buttons. Optionally show a manually added field.
3. Preview the actual employee form, save/publish only to the chosen scope.
4. Switch to advisor; create an isolated new booking for the corresponding service and branch, open the normal intake. Show new fields automatically present; enter clearly synthetic sample values. Open unrelated service to show no extra clutter.
5. Switch to technician in the applicable demo job, show the service-specific diagnosis fields in the existing screen, and use the existing supported estimate preset if appropriate. Optionally open the old job to show its original form remains unchanged.
6. Return to Workshop Settings, modify one field/publish another version. Explain why already-created jobs and customer histories cannot change. Show that a workshop can configure future requirements itself without editing source code.

Do not claim the end-to-end repair has been completed if the demo only covered setup/booking. Do not claim handwriting or universal document conversion. Show actual working saved configuration and persisted job values, not a decorative settings page.

### Field validation before claiming production readiness

Ask a participating workshop to provide one or two redacted blank forms and have its owner/manager perform setup without developer help. Observe configuration time, mapping corrections, whether required fields make intake slower, and employee usability for the resulting form. Compare with the old manual configuration/developer change path only using measured results. Adjust supported fields and defaults to actual user needs. Until then describe this accurately as a configurable MVP with AI-assisted setup, not a fully validated industry-wide system.

**Final instruction to AI Studio:** Do not make a generic form-builder separate from Z Auto. Deliver a safe single configuration layer that changes actual existing forms and applicable service presets, with real AI-assisted onboarding, simple manager review and publication, future-only versioning, strong permissions, and no impact on existing core workflow or stored records. No dummy implementation, hidden route bypass, unsupported API or fabricated success. Implement this innovation only; stop after verification.
