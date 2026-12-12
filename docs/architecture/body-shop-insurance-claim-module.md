# Body Shop (Insurance Claim) Module — Architecture and API Design

**Status:** Design specification only. No Body Shop routes, database collections, screens, integrations, or production workflows are implemented by this document.

## 1. Purpose and module boundary

Body Shop is a distinct KTL operational module for accident-repair work associated with an insurance claim. It must not be collapsed into the ordinary Service Centre job-card workflow. It reuses canonical KTL Customer, Vehicle, Outlet, Employee, Insurance, Finance, document-storage, audit, and MIS foundations; it must not create duplicate customer or vehicle masters.

The module owns the accident repair case, damage assessment, insurer/surveyor review milestones, repair estimate, repair job card, repair progress, completion evidence, and claim-related handover checklist. Ordinary periodic servicing remains in Service Centre.

## 2. End-to-end workflow

1. **Claim registration:** create a Body Shop case linked to an existing customer and vehicle; capture insurer, policy reference, claim number (when issued), incident date, reported date, incident description, and responsible outlet.
2. **Vehicle intake and inspection:** record odometer, vehicle condition, intake checklist, visible damage, and timestamped photographs/documents. Record consent and custody/keys/accessories checklist where applicable.
3. **Surveyor review:** record surveyor identity/contact, appointment, inspection date, requested evidence, observations, and insurer/surveyor decision. Do not mark approval based only on an uploaded document; record who verified it and when.
4. **Estimate and insurer approval:** version repair estimates with labour, parts, taxes, deductions, customer-payable/excess and insurer-payable amounts. Track submitted/revised/approved/rejected/partially-approved amounts and approval reference. Never silently overwrite a prior estimate.
5. **Repair authorisation and job card:** create the Body Shop Job Card only after the required customer and insurer authorisations are recorded. Link it to the case and approved estimate version.
6. **Repair execution:** track work operations, technician assignment, parts requested/reserved/issued/returned, outsourced work, quality checks, hold reasons, and progress timestamps.
7. **Completion and billing:** capture completion inspection, road-test evidence where applicable, final parts/labour/tax breakdown, insurer/customer invoice allocations, and outstanding amounts.
8. **Delivery and settlement follow-up:** record customer handover, delivery date/time, acknowledgements, pending insurer settlement, settlement references/amount/date, customer balance, and follow-up actions. Case closure requires a documented closure reason and outstanding-balance disposition.

A case may be paused, reopened with an audited reason, or cancelled with an audited reason. A claim rejection must not erase repair work or customer-payable obligations.

## 3. Suggested case lifecycle

Use explicit, validated transitions rather than free-form status edits:

- `registered`
- `vehicle_received`
- `inspection_in_progress`
- `awaiting_surveyor`
- `survey_completed`
- `estimate_draft`
- `estimate_submitted`
- `awaiting_insurer_approval`
- `approval_partial` / `approval_rejected` / `approval_received`
- `awaiting_customer_authorisation`
- `repair_authorised`
- `repair_in_progress`
- `quality_check`
- `repair_completed`
- `ready_for_delivery`
- `delivered`
- `settlement_pending`
- `closed`

Exceptional states: `on_hold`, `cancelled`, and `reopened`. Store the previous state, next state, actor, timestamp, reason, and related evidence for every transition. Enforce prerequisites server-side; UI visibility is not authorisation.

## 4. Core records and relationships

All IDs should be MongoDB ObjectIds or the repository's established identifier convention. Use references, not embedded copies of mutable master records.

- **body_shop_cases:** case number, customerId, vehicleId, outletId, division, insurancePolicyId (optional until matched), claim number, insurer reference, incident/intake details, current state, assigned advisor, timestamps, closure data.
- **body_shop_inspections:** caseId, inspection type, inspector, odometer, checklist, damage items, notes, evidence document IDs, inspectedAt.
- **body_shop_estimates:** caseId, monotonically increasing version, line items, labour/parts/tax/deductible/customer and insurer allocations, totals, submittedAt, decision, approval reference, decision evidence.
- **body_shop_job_cards:** caseId, estimateId/version, job-card number, authorised scope, technician assignments, planned/actual work, status, timestamps.
- **body_shop_parts_usage:** caseId, jobCardId, part/SKU reference, quantity, issue/return events, cost and source reference. Inventory integration must be added only after a canonical inventory contract exists.
- **body_shop_claim_events:** caseId, event type, external reference, amount/date where applicable, notes, evidence document IDs, actor and timestamp.
- **body_shop_deliveries:** caseId, vehicle handover checklist, recipient/authorisation, delivery timestamp, acknowledgements, pending items.

Do not duplicate customer name/phone, vehicle identity, employee, outlet, policy or invoice masters. Display snapshots may be stored only where legally/operationally necessary and must be labelled as historical snapshots.

## 5. Proposed API contract

All routes are proposals; implement only after the security base and shared master contracts are verified.

- `POST /api/body-shop/cases` — register a case; validate customer, vehicle, outlet and actor access.
- `GET /api/body-shop/cases` — filtered, paginated list; enforce outlet and role scope on the server.
- `GET /api/body-shop/cases/:id` — case detail with authorised related records.
- `PATCH /api/body-shop/cases/:id` — update only allow-listed mutable fields; state changes go through a transition endpoint.
- `POST /api/body-shop/cases/:id/transitions` — validate state machine, prerequisites, role, reason and idempotency key.
- `POST /api/body-shop/cases/:id/inspections` — create inspection and link existing document IDs.
- `POST /api/body-shop/cases/:id/estimates` — create a new immutable estimate version.
- `POST /api/body-shop/estimates/:id/decisions` — record insurer decision and approval evidence.
- `POST /api/body-shop/cases/:id/job-cards` — create job card against a specifically authorised estimate version.
- `POST /api/body-shop/job-cards/:id/work-events` — record work, parts, holds and quality checks.
- `POST /api/body-shop/cases/:id/delivery` — record authorised vehicle handover.
- `POST /api/body-shop/cases/:id/settlement-events` — append insurer/customer settlement events; never overwrite financial history.

Use the existing authenticated API conventions, consistent error envelopes, bounded pagination, input schemas, ObjectId validation, and audit logging. Add indexes for case number uniqueness, customerId, vehicleId, outletId, claim number where unique within insurer, current state, and relevant date filters. Avoid unbounded embedded event arrays; use append-only event collections.

## 6. Access control and audit

- Admin: configure module access and manage permitted reference mappings.
- Manager: view/manage cases within authorised outlets; approve operational exceptions within delegated limits.
- Body Shop Advisor: register/intake cases, inspections, estimates and customer follow-ups within assigned outlets.
- Surveyor/Insurer liaison: record survey and insurer decision evidence only within assigned cases; external portal access is not implied.
- Technician: see assigned repair tasks and record work/parts events; cannot approve estimates, settle claims, or deliver vehicles.
- Finance: view approved financial allocations and append verified invoice/settlement records; cannot rewrite repair evidence.
- Auditor: read-only access to authorised audit/report views.

Every read/list/detail and write must enforce outlet scope, division access, record ownership/assignment and least privilege. Sensitive customer documents require per-document authorisation. Record actor, action, caseId, before/after references or safe change summary, timestamp, request/correlation ID, and reason. Never put passwords, session tokens, or unnecessary personal data in logs.

## 7. Documents, privacy and retention

Store photographs, policy copies, estimates, survey reports, approvals, invoices and delivery acknowledgements through the separately specified KTL document-storage service; MongoDB records only metadata and opaque document IDs. Do not put binary files or base64 payloads in MongoDB. Follow the document-storage design's mount checks, malware quarantine, MIME/signature validation, SHA-256 integrity, encryption, retention/legal-hold and restore requirements. No upload endpoint or physical 100 TB storage is implied by this design.

Apply least-privilege access, access logging, retention schedules approved by KTL, and controlled purge. Do not expose insurer/customer documents through public GitHub Pages or unauthenticated URLs.

## 8. Integrations and reporting

- **Customer / Vehicle:** canonical references; no duplicate masters.
- **Insurance:** link existing policy and insurer records where available; Body Shop owns claim-repair workflow, not a duplicate policy master.
- **Service Centre:** share vehicle and customer context, but keep Body Shop claim job cards distinct from routine service job cards.
- **Finance:** reference invoices, receipts and settlement transactions; financial ledger remains authoritative.
- **Outlet / Employee:** enforce active outlet and assignment scope.
- **MIS:** report cases by outlet, insurer, state, ageing, approval turnaround, estimate variance, repair cycle time, parts/labour cost, delivery, outstanding insurer settlement and customer balance. Reports must respect the same access scope.

Insurer APIs, OEM systems, messaging, payments and inventory integrations are future work requiring explicit provider contracts, credentials, permission review and approval. Do not scrape portals or automate submissions without permission.

## 9. Required tests and release gates

Before implementation is considered complete, test: unauthenticated denial; role matrix; cross-outlet and cross-division denial; invalid/missing customer or vehicle references; duplicate claim handling; state-transition prerequisites; immutable estimate versions; partial/rejected approval; claim cancellation/reopening; duplicate request/idempotency; audit completeness; document access and quarantine; financial rounding/reconciliation; delivery prerequisites; pagination and query limits; concurrent updates; backup/restore; and regression of existing RTO tasks, customer API and Outlet Master.

Release only after security review, CI success, real MongoDB integration tests, document-storage restore drill, operational backup/monitoring and KTL approval. Until then this document is architecture only: no case data, APIs, UI, integrations, deployment or migration are created.
