# KTL Account & Finance Module — General Ledger, Tax and Financial Statements

**Status:** Architecture specification for the next implementation stage. This document does not create accounting records, calculate statutory tax, file returns, or change production data. It extends the existing KTL service and MongoDB database; it does not create a second customer, employee, outlet, or database system.

## 1. Purpose and boundaries

The Account module must let authorized Account staff record and review accounting activity and let the CA prepare:
- account ledgers and trial balance;
- profit and loss statement;
- balance sheet;
- cash/bank and outstanding summaries;
- tax working papers and reconciliation reports, including GST/TDS schedules where applicable.

A report is only as reliable as its posted source entries and supporting documents. The system must never fabricate missing invoices, tax classifications, tax rates, opening balances, or statutory filing values.

KTL's Account module is the accounting system of record for entries posted through it. Sales, RTO, Insurance, Service Centre and other workflows may provide source references, but must not maintain competing copies of the general ledger. Existing RTO task amounts and customer CRM fields are not, by themselves, accounting vouchers.

## 2. Existing shared masters

Reuse the existing canonical records:
- Customer: reference by `customerId`; do not duplicate customer contact/profile data in vouchers.
- Employee/User: reference by `employeeId`; do not create a separate Account login.
- Outlet: reference by `outletId`; outlet is a reporting dimension, not a department.
- Department: Account is one department; do not confuse department with outlet or business segment.
- Sales/RTO/other source records: store source type and source record ID/reference, not copied mutable records.

All records are stored in the existing KTL MongoDB database. No second finance database or duplicate identity service is permitted.

## 3. Core accounting model

### Chart of Accounts — `account_heads`
Each account head has immutable code, name, class (ASSET, LIABILITY, EQUITY, INCOME, EXPENSE), parent reference, normal balance, active status, effective dates, and audit metadata. Codes are unique and cannot be reused after posting. Parent/child cycles are rejected. The initial chart is not seeded until KTL/CA approves it.

### Fiscal periods — `accounting_periods`
Store fiscal year, start/end dates, status (OPEN, SOFT_CLOSED, CLOSED), close/reopen actor, reason, timestamps and version. Prevent overlapping periods. Posting into closed periods is blocked; reopening requires an explicit privileged action, reason and audit entry.

### Vouchers — `account_vouchers`
Store immutable voucher number, voucher type, voucher date, accounting period, outlet, optional canonical customer/vendor/employee references, source type/reference, narration, attachment references, status (DRAFT, PENDING_APPROVAL, APPROVED, POSTED, REVERSED), version, creator/reviewer/poster and timestamps.

Voucher types should include journal, receipt, payment, contra, sales invoice reference, purchase invoice reference, debit note and credit note. Enable types only after their validation and approval rules exist. Do not use one free-text amount field for every voucher.

### Voucher lines — `account_voucher_lines`
Each line references one active account head and contains debit or credit as integer minor units (paise), never floating-point values. A line cannot have both debit and credit. Voucher totals must balance exactly: total debit = total credit, total must be positive, and currency must be explicit (INR initially unless separately approved). Store outlet and permitted dimensions per line where needed for branch-wise statements. Validate account class and allowed posting rules server-side.

### Posted journal — `account_journal_entries`
Posting produces an immutable journal batch and immutable lines linked to the source voucher. A posted entry is never edited or deleted. Corrections use a reversal/adjustment voucher referencing the original journal batch. Unique idempotency keys prevent duplicate posting on retries. Each posted line stores the account, debit/credit, currency, outlet, period, source reference, posting timestamp and actor.

### Tax working papers — `tax_workpapers`
Tax data is derived from approved source invoices/vouchers and retains source IDs, tax period, tax category/code, taxable base, tax component amounts, counterparty tax identifiers only where lawfully required, reconciliation status, rule-set version and reviewer notes. Tax codes and rules must be versioned and effective-dated. Do not hardcode changing GST/TDS rates or infer tax eligibility from a free-text description. CA review and correction history must be preserved.

### Attachments
Store only references to the approved secure document-storage service. Do not store certificate scans or invoice binaries directly in MongoDB documents. Until secure document storage is implemented, allow a controlled external reference field only if policy approves it; never expose arbitrary filesystem paths.

## 4. Accounting invariants

1. Every posted voucher has at least two lines and balances exactly in the same currency.
2. No posted voucher, journal batch or journal line can be hard-deleted or silently edited.
3. All monetary values use integer paise; all currency values identify the currency.
4. Posting requires an open period, active account heads, valid dimensions and all required approvals.
5. A source event cannot post twice; use unique source/idempotency constraints.
6. A reversal links to the original posted batch and creates opposite entries; the original remains visible.
7. Draft, pending and rejected vouchers are excluded from financial statements.
8. Reports are calculated only from posted journal entries, with an explicit as-of date/period, outlet scope and accounting basis.
9. Backdated entries after period close require explicit reopen or controlled adjustment-period policy.
10. Every create, edit, approve, reject, post, reverse, close, reopen, export and privileged report access is attributable and audited.
11. If a durable audit write fails, a sensitive financial mutation must not silently succeed. Use a transaction where supported or a durable outbox/reconciliation design verified for the actual MongoDB topology.
12. No report should silently treat missing opening balances or unreconciled source records as zero; show a visible incomplete/reconciliation status.

## 5. Reports

### Trial Balance
For a selected fiscal period and outlet scope, sum posted debit and credit balances per account. Show opening, period movement and closing balances. A non-zero difference is a blocking integrity warning, not something to auto-adjust.

### Profit & Loss
Aggregate posted INCOME and EXPENSE account balances for a selected period and approved accounting basis. Show outlet-wise and consolidated views only within the caller's authorization.

### Balance Sheet
Aggregate ASSET, LIABILITY and EQUITY balances as of a selected date, including approved opening balances and retained earnings/period result treatment. The CA-approved chart and year-close policy must define the exact mapping; never invent it.

### Tax reports
Generate tax working papers and reconciliations from posted source documents with tax rule-set version, missing-document flags, duplicate invoice checks, credit/debit note handling and reconciliation totals. The app prepares schedules for CA review; it must not claim to submit returns or guarantee statutory compliance unless an approved filing integration is separately built and validated.

### Cash/Bank and Outstanding
Derive from posted account entries and linked receipts/payments. Reconciliation to actual bank statements requires an approved statement-import/matching workflow; no bank connector or payment gateway is assumed.

Every report is bounded, paginated or aggregated server-side, filterable by authorized outlet and period, export-audited, and reproducible from the same source journal and rule versions.

## 6. Access control

- **CA assigned to Account:** Account Department Admin; full Account operational access, including preparing and reviewing financial reports and managing Account workflows, subject to statutory controls and separation of duties.
- **MD:** organisation-wide authority, including Account visibility and approved high-risk actions, subject to audit and statutory controls.
- **HR:** may inspect a CA certificate as part of employee onboarding and record the employee's CA designation; this does not grant Account data access.
- **System Admin:** manages technical accounts and infrastructure. Admin security role alone does not grant Account full access or financial approval authority.
- **Other Account employees:** only explicitly assigned least-privilege permissions, such as voucher preparation, document indexing, reconciliation assistance or read-only reports. No automatic full access.
- **AVP, Director, GM, Department Head:** no Account full access merely by title. Any limited cross-department report permission must be explicit, field-minimized, outlet-scoped and audited.

The employee designation `CA` is recorded during normal onboarding. Only MD or HR may inspect the certificate during onboarding. There is no separate in-app certificate-verification workflow and the certificate itself is not stored in the employee account. The server authorization rule is designation `CA` plus assignment to the Account department, or designation `MD`; never infer either from the login/security role.

High-risk actions such as posting, reversal, period close/reopen, tax-rule changes and approval of one's own voucher must follow a separately approved segregation-of-duties matrix. Full department access does not bypass those controls.

## 7. API outline (planned, not implemented)

- `GET/POST /api/account/heads` — read/manage chart of accounts under dedicated permissions.
- `GET/POST /api/account/periods` and `POST /api/account/periods/:id/close|reopen` — period management.
- `GET/POST /api/account/vouchers`, `GET/PATCH /api/account/vouchers/:id` — draft voucher workflow.
- `POST /api/account/vouchers/:id/submit|approve|reject|post|reverse` — explicit state transitions with version and idempotency checks.
- `GET /api/account/reports/trial-balance`, `/profit-loss`, `/balance-sheet`, `/tax`, `/cash-bank`, `/outstanding` — posted-entry-only reports.
- `GET/POST /api/account/tax-workpapers` — versioned tax working papers and review.

Every endpoint must apply authentication, Account access middleware, action-specific permission, outlet scope, period checks, validation, audit and bounded-query limits. No Account route should be registered without the server-side guard. UI hiding is not authorization.

## 8. MongoDB consistency, indexes and scale

Proposed unique indexes:
- `account_heads.code`;
- `accounting_periods.fiscalYear` (with explicit overlap validation);
- `account_vouchers.voucherNumber`;
- `account_journal_entries.voucherId` (one posting batch per voucher);
- unique idempotency key for source posting commands;
- `account_journal_entries: { periodId, outletId, accountHeadId, postedAt }`;
- `account_journal_entries: { accountHeadId, postedAt }`;
- `tax_workpapers: { taxPeriod, ruleSetVersion, sourceReference }` where the key is valid for the chosen source model.

Before implementing multi-document posting, verify whether KTL MongoDB is a replica set. If transactions are unavailable, use a tested durable posting state machine/outbox with idempotent replay and reconciliation. Do not assume a transaction exists. Never report a voucher as POSTED until the journal batch is durably written and reconciled.

## 9. Implementation sequence and release gates

1. Review existing customer/employee/department/outlet APIs and confirm Account Department ID from actual master data; do not seed guessed department IDs.
2. Confirm fiscal year start, approved chart of accounts, voucher numbering, opening balances, accounting basis and outlet allocation policy with KTL/CA.
3. Confirm MongoDB topology and implement durable, idempotent posting/audit semantics.
4. Implement chart of accounts and fiscal period APIs with tests.
5. Implement draft voucher, balanced-line validation, submit/approve/post/reverse lifecycle and audit-failure tests.
6. Implement trial balance and reconcile it against posted journal totals.
7. Implement P&L and balance sheet using CA-approved mappings and opening/closing rules.
8. Implement tax workpapers with effective-dated CA-approved rule sets and source-document reconciliation. Do not hardcode statutory rates.
9. Add permission, outlet isolation, period-close, duplicate-post, reversal, concurrency, export and performance tests.
10. Complete security review, backup/restore drill and controlled release before production data entry.

## 10. Explicit exclusions

This specification does not authorize:
- importing or editing existing financial/customer data;
- inventing opening balances, chart-of-account codes, tax rates, GST/TDS classification or voucher numbers;
- submitting tax returns or integrating with GSTN, banks, payment gateways or external accounting products;
- production deployment, merging this Draft PR, or enabling financial posting;
- storing sensitive certificate or invoice files in user records or unprotected paths.

The first live accounting report must be reconciled against source documents and approved opening balances by the CA and MD before it is treated as an official business statement.
