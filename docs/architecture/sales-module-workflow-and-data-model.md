# KTL Sales Module — Workflow, Data Model and HR Incentive Source

**Status:** Architecture specification only. No Sales collection, Sales endpoint, Sales UI, incentive calculation, or migration is implemented by this document. It is designed for the existing KTL service and MongoDB baseline; it does not create another app or customer database.

## 1. Goals and boundaries

Build one auditable Sales workflow for the KTL business segments:
- Maruti Arena — new vehicle enquiry through delivery.
- Maruti Nexa — premium new vehicle enquiry through delivery.
- Maruti Commercial — commercial vehicle enquiry through delivery.
- Maruti True Value — used-vehicle sale; acquisition, appraisal and stock preparation remain upstream inventory workflows.

The Sales department is an organisational department. Arena, Nexa, Commercial and True Value are business segments. Outlet is a physical operating location. These are separate dimensions and must never be stored in one overloaded field.

The module reuses the existing canonical Customer, Employee/User, Outlet and Vehicle masters. It references Finance for payment/accounting and RTO for registration/RC follow-up. It must not copy customer profiles, create another employee identity store, or become the source of truth for Finance or RTO.

**Non-goals for the first implementation:** insurer integrations, manufacturer/dealer DMS integration, automatic tax/GST interpretation, incentive payout approval, payroll posting, external payment collection, document storage implementation, customer-data import, and production deployment.

## 2. End-to-end operating workflow

1. **Enquiry / lead:** create or link an existing customer; capture source, requested segment/model, assigned salesperson, outlet, date and next follow-up. A customer may enter through any KTL module; search and link the existing customer rather than creating a duplicate.
2. **Qualification:** record requirement, budget/finance preference, trade-in interest, expected purchase period and follow-up history. Keep sensitive customer fields in Customer Master, not copied into Sales.
3. **Quotation:** create a versioned quotation with vehicle/product lines, approved price components, discount approvals and validity. Editing a sent/approved quotation creates a new version; do not silently overwrite the accepted quote.
4. **Booking:** record booking reference/date, selected vehicle/model, booking amount receipt reference from Finance, customer acceptance and cancellation terms. A booking is not a completed sale and is not incentive-final by itself.
5. **Vehicle allocation:** link a stock/vehicle master record and record allocation history. Prevent the same active stock vehicle from being allocated to two live orders. Do not duplicate vehicle identity fields as an independent master.
6. **Invoice / sale finalization:** link the authoritative invoice/financial document reference; validate approved order, vehicle allocation and required approvals. Finalized status is not inferred from a payment amount alone.
7. **Delivery / handover:** record delivery date, handover checklist completion and customer acceptance. Link the relevant RTO record for registration/RC tracking; Sales does not replace the RTO workflow.
8. **After-sale adjustments:** cancellations, returns, reversals, credit notes and corrected invoices are explicit, reasoned, attributable events. Never delete or silently rewrite a finalized sale. Link the corresponding Finance adjustment document.
9. **MIS and HR incentives:** derive Sales reports from scoped Sales records. HR receives only the dedicated, read-only incentive projection described in section 8.

A customer may start directly in True Value, Insurance, Service Centre, RTO or Body Shop. Sales must link that canonical customer record and must not require a CRM-only origin.

## 3. Segment-specific requirements

| Segment | Sales-specific fields / checks |
|---|---|
| Arena | model/variant, new vehicle stock allocation, booking, invoice, delivery |
| Nexa | premium model/variant and Nexa outlet/segment reporting; same core lifecycle |
| Commercial | commercial model/category and required commercial-vehicle details; same core lifecycle |
| True Value | used-vehicle stock reference, inspection/appraisal reference, ownership/stock readiness, negotiated sale and delivery |

Segment is a validated enum/reference, not a department or outlet. Do not assume every outlet supports every segment; validate against the approved outlet-segment relationship master. Do not invent outlet mappings or seed records.

## 4. Proposed MongoDB collections

All IDs are MongoDB ObjectIds unless an immutable business reference is explicitly stated.

### `sales_orders` — current operational projection

- `_id`, immutable unique `orderNumber`, `schemaVersion`, `version` (optimistic concurrency).
- `customerId` → canonical Customer; no duplicate customer profile or contact details.
- `departmentId` → Sales department master; `segmentCode` → ARENA | NEXA | COMMERCIAL | TRUE_VALUE.
- `outletId` → canonical Outlet; validate active outlet-segment relationship.
- `primaryEmployeeId` → employee responsible for the order; optional `attributedEmployeeIds` for collaboration only if an approved attribution policy exists. Never accept client-supplied employee attribution without server-side validation.
- `vehicleId` or approved stock reference; vehicle identity remains in Vehicle/Inventory master. Store a snapshot of display-only model/variant labels only where needed for historical document rendering.
- `status`, `statusChangedAt`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`.
- References to current accepted quotation, booking receipt, invoice, delivery and linked RTO record.
- Amounts are integer minor units (paise) with explicit currency; no floating-point money. Detailed pricing/tax calculation must follow a separately approved finance/tax policy.
- No unrestricted payment ledger copy. Finance remains authoritative for receipts, refunds, credit notes and accounting postings.

### `sales_order_events` — append-only lifecycle history

Each event records `orderId`, event type, prior/new status, actor ID, actor role, timestamp, reason, source reference, idempotency key, and minimal changed-field metadata. Events are append-only; correction is a compensating event, not deletion. Do not store customer contact data in event metadata.

### `sales_quotations` — versioned quotations

Store `orderId`, version, line references, amount components, discount/approval references, validity, state (draft/sent/accepted/expired/superseded), creator and timestamps. Accepted versions are immutable; later changes create a new version and preserve the accepted snapshot.

### `sales_adjustments` — cancellation, return and reversal facts

Store order/invoice reference, type (cancellation, return, reversal, credit-note adjustment), effective date, reason code, affected line/quantity/amount, Finance source-document reference, approval reference, actor and state. A finalized sale is not physically deleted. Reversals link to the original adjustment and must be idempotent.

### `sales_targets` — approved performance targets

Store employee, period, outlet and segment scope, metric, target value/unit, effective dates, version, approval reference and audit metadata. Targets must be versioned; historical incentive calculations use the target version effective for the relevant period. Target creation/approval permissions are not granted by the HR read-only Sales access.

### `sales_incentive_snapshots` — optional calculation evidence

Only after a separately approved incentive policy exists, persist a reproducible calculation snapshot: employee, period, eligible source-order/event IDs, target version, policy version, calculation timestamp, formula/version identifier, input totals and result. Do not use this collection as a payment ledger. Approval/payment remains a separately authorized workflow and may belong to HR/Finance according to a later decision.

## 5. Status lifecycle and invariants

Proposed controlled states:
- `ENQUIRY` → `QUALIFIED` → `QUOTED` → `BOOKED` → `ALLOCATED` → `INVOICED` → `DELIVERED`.
- `CANCELLED` may be reached from permitted pre-delivery states under a reason and approval policy.
- Post-invoice cancellation, return, credit or reversal must create explicit adjustment records and Finance references; do not simply set a delivered order back to an earlier state.
- Reopened/corrected cases require a distinct audited event and explicit permission.

Server-side invariants:
1. Customer, employee, outlet, segment and vehicle references must exist and be active where required.
2. The order's department is Sales; segment and outlet are separate fields.
3. Employee attribution must point to an active employee; the employee's department/outlet scope and approved collaboration rules are enforced server-side.
4. A quotation must be accepted before booking; a valid booking before allocation; required invoice reference before final sale; delivery checks before delivered status. Exact exceptions require documented role/approval rules.
5. One active order cannot reserve the same stock vehicle concurrently. Use a unique/conditional reservation strategy and concurrency tests.
6. Every mutation checks expected `version`, records actor/reason and writes an audit event. Reject unknown fields and invalid state transitions.
7. All amounts use integer minor units and explicit currency; never calculate incentive from unverified free-text amounts.
8. No hard delete of finalized order, quotation, invoice link, adjustment, event or incentive snapshot.

## 6. API contract (proposed, not implemented)

- `GET /api/sales/orders` — bounded, paginated list with server-side department, outlet, segment, employee and status scope.
- `POST /api/sales/orders` — create enquiry/order linked to canonical customer and masters.
- `GET /api/sales/orders/:id` — scoped detail with safe projection.
- `PATCH /api/sales/orders/:id` — validated state/field update with expected version and audit.
- `POST /api/sales/orders/:id/quotations` — create a new quotation version.
- `POST /api/sales/orders/:id/transitions` — explicit transition command with reason, expected version and idempotency key.
- `POST /api/sales/orders/:id/adjustments` — cancellation/return/reversal/credit adjustment request; Finance reference and approval rules required.
- `GET /api/sales/reports` — Sales-scoped MIS projection, bounded filters and aggregates.
- `GET /api/hr/incentives/sales-summary` — HR-only read projection described in section 8; implement only after the Sales source model and incentive policy are approved.

All endpoints require authentication, explicit action permission, department scope, outlet scope, segment scope and record-level checks. UI filtering is not authorization. Use bounded date ranges, page sizes and aggregation limits; validate ObjectIds and dates; apply same-origin write protection already used by the service.

## 7. Indexing, consistency and audit

Proposed indexes:
- unique `sales_orders.orderNumber`;
- `sales_orders: { outletId, segmentCode, status, createdAt }`;
- `sales_orders: { customerId, createdAt }`;
- `sales_orders: { primaryEmployeeId, createdAt }`;
- `sales_order_events: { orderId, createdAt }` and unique idempotency key within the applicable command scope;
- `sales_quotations: { orderId, version }` unique;
- `sales_adjustments: { orderId, effectiveAt }`;
- `sales_targets: { employeeId, periodStart, periodEnd, version }`.

Before implementation, verify the self-hosted MongoDB topology. If multi-document writes are used for order state, event journal and adjustment/Finance references, require replica-set transaction support or design and test a durable idempotent outbox/reconciliation strategy for standalone MongoDB. Do not assume transactions are available. A failed audit write must not silently produce an unaudited business mutation; define fail-closed or durable-outbox behavior and test it.

## 8. HR Sales incentive read model

HR remains assigned to exactly one HR department. A dedicated permission such as `incentives.sales.read` allows only the purpose-limited projection; it does not make HR a Sales member and does not grant generic Sales API access.

The projection may contain only:
- employee identifier and display name needed for attribution;
- order/booking reference (not customer profile);
- outlet and segment;
- transaction/finalization date;
- eligible net sales amount and eligible units;
- target/achievement inputs and the relevant approved target/policy versions;
- finalization, cancellation, return, reversal and adjustment status.

It must not contain customer name, phone, email, address, full customer record, negotiation notes, complete sales documents, unrelated Finance ledger or credentials.

Eligibility rules:
- booking alone is not a finalized sale;
- only the explicitly approved final status/document source is eligible;
- cancelled, returned, reversed and credited amounts/units reduce or remove eligibility according to a separately approved policy;
- post-period adjustments must be traceable and trigger recalculation/reconciliation;
- calculations must be reproducible from source order/event/adjustment IDs and versioned target/policy inputs.

The endpoint must enforce HR department membership and the dedicated permission, caller outlet scope, date range and field projection on the server. An outlet query parameter may narrow but never widen the caller's assigned outlets. Audit actor, purpose, period, allowed outlet scope, result count and policy/version metadata. HR read access does not grant the right to create/edit/approve/cancel Sales transactions, change targets, approve incentive payouts or post payroll. Those actions need separate, explicit permissions.

**Dependency:** the repository currently has no canonical Sales transaction/booking ledger. Do not implement the incentive endpoint against CRM customer records or RTO tasks. First implement and verify the Sales source model; then approve incentive formula, eligibility dates, employee attribution/split rules, treatment of cancellations/returns, rounding and payout authority.

## 9. Security and role boundaries

- Department membership is exactly one department per employee. Sales operational access is restricted to Sales department employees plus explicitly authorized cross-department projections.
- Account department access is separately restricted: only a verified CA assigned to Account and the MD receive full Account operational access. Admin, AVP and Director do not receive Account full access by designation/security role alone. Other Account employees receive only explicit least-privilege permissions. All high-risk finance/accounting actions remain audited and subject to applicable approval and segregation-of-duties controls.
- Department Head and GM see only their assigned department; AVP, Director and MD may read across departments subject to outlet/record/action scope. Designation never grants write or approval by itself.
- HR's incentive permission is a narrow read-only exception, not broad Sales visibility.
- Admin is a security role, not an organisational designation. Do not infer MD/Director/AVP from Admin.
- Sales staff may access only assigned outlets/segments/records under their granted action permissions.
- Customer PII is returned only to authorized customer workflows; HR incentive projection must not include it.
- Every privileged read and mutation must be audited; protect against mass export, unbounded queries and IDOR.

## 10. Implementation sequence and release gates

1. Review and approve this model, segment values and outlet-segment relationship source.
2. Confirm canonical Vehicle/Inventory master and Finance document-reference contract; do not create duplicates.
3. Confirm MongoDB topology and atomicity/outbox approach.
4. Implement Sales collections/indexes, validation helpers and server-side access middleware.
5. Implement order/enquiry, quotation versioning, booking, allocation, invoice/delivery links and immutable event history.
6. Implement adjustments and test cancellations, returns, reversals and idempotent replay.
7. Implement Sales reports with department/outlet/segment/employee scopes.
8. Approve employee attribution, targets, incentive formula, eligibility and payout authority; then implement HR read-only projection and snapshot evidence.
9. Add real MongoDB integration tests, concurrency tests, authorization tests, audit-failure tests, backup/restore and performance tests.
10. Connect existing CRM UI only after a previewable, reversible import and integration plan; preserve browser localStorage data until explicit migration approval.

No seeding, customer import, historical rewrite, external integration, merge, deployment or production data entry is authorized by this architecture document.
