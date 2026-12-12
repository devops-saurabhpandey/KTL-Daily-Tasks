# KTL Department Master and Employee Assignment — API Design

**Status:** Department Master and versioned Outlet–Department API are implemented on the Draft PR branch. KTL has confirmed one department per employee and designation-based department visibility. This document records the approved policy; employee assignment and authorization enforcement remain unimplemented until the API and route-level tests are completed. No department records are seeded and no employee accounts are changed.

## 1. Current code audit

- `auth.js` currently exposes employee `role` and `outlets` in `publicUser`; employee create/update validates and stores outlet assignments, but has no department assignment.
- Roles currently include Admin, Manager, Executive and Auditor. These are security roles, not departments.
- Employee account mutations are Admin-only. The current `users` collection is the employee identity/account store.
- `server.js` still has a legacy hard-coded outlet allow-list. The Outlet Master compatibility layer accepts approved master matches and legacy fallback values; the actual historical list has not been reconciled with the user's new outlet examples.
- `customers` and RTO `tasks` currently have legacy `division` fields/values. These must not be silently renamed to departments.

## 2. Initial department master

Create a dedicated MongoDB `departments` collection. Initial proposed departments, subject to controlled Admin review before seeding:

| Display name | Proposed stable code |
|---|---|
| Account | ACCOUNT |
| HR | HR |
| Insurance | INSURANCE |
| True Value | TRUE_VALUE |
| Finance | FINANCE |
| EDP | EDP |
| Sales | SALES |

Codes are proposed identifiers for review, not created records. A department record should include `_id`, immutable `code`, normalized code/name, display `name`, optional description, `active`, timestamps, and actor references. Enforce unique normalized code and name. Deactivation must preserve historical references.

## 3. Employee assignment model

Keep security role separate from department membership and outlet assignment.

Approved employee fields and cardinality:
- `departmentId`: one stable Department ObjectId per employee; never an array. An employee can belong to only one department.
- `designation`: a separate organisational designation, not a login/security role. Initial approved visibility designations are Department Head, GM, AVP, Director and MD.
- `outletIds`: array of stable Outlet ObjectIds once Outlet Master reconciliation is complete.
- Legacy `outlets`: preserve during compatibility; do not rewrite existing assignments automatically.
- `role`: retain current login/security role and its existing authorization meaning (Admin, Manager, Executive, Auditor). Do not infer designation from role.

Approved department visibility policy:

| Designation | Department visibility |
|---|---|
| Employee / Executive / Manager (department-scoped staff) | Only their one assigned department |
| Department Head | Only their one assigned department |
| GM | Only their one assigned department |
| AVP | All departments |
| Director | All departments |
| MD | All departments |

Department-wide visibility is not an automatic bypass of outlet scope, record-level permissions, sensitive-field restrictions, or action permissions. AVP, Director and MD may read across departments; write/approve actions must still be checked against their security role and explicit permission. Department Head and GM cannot see another department merely because of seniority. If an AVP, Director or MD also has an assigned department for organisational reporting, that does not reduce their all-department read scope.

Admin is a security role, not an organisational designation. Admin account access must remain governed by explicit endpoint permissions and must not be treated as MD/Director/AVP by inference. Legacy employees without a confirmed department/designation must not be auto-assigned or granted broader visibility.

**Account department full-access restriction (newly confirmed):** Full access to the Account department is reserved exclusively for employees with the confirmed `CA` (Chartered Accountant) designation who are assigned to the Account department, and the `MD` designation. No other designation, including Admin, AVP, Director, Department Head or GM, receives Account full access by inference. Other Account employees receive only the specific least-privilege permissions needed for their assigned duties. “Full access” means the complete Account department operational scope, subject to authentication, audit logging, legal/statutory controls and explicit high-risk action approvals; it does not bypass immutable audit history or segregation-of-duties controls. A CA designation must be explicitly verified and recorded; do not infer it from a name, job title text or security role.

Every endpoint must independently check security role, designation-based department scope, outlet assignment, record ownership/assignment, and any business-segment restrictions applicable to the operation.

## 4. Purpose-limited cross-department access

Department membership is still exactly one department per employee. However, some jobs require narrowly-scoped data from another department. This is an explicit permission grant for a defined purpose, not membership in that department and not unrestricted department visibility.

**Approved HR → Sales incentive access:**
- HR may read the minimum Sales data needed to calculate, verify and report employee incentives.
- The permitted dataset should include employee identifier/name, sales/booking reference, responsible employee, outlet/business segment, transaction date, eligible net sales/units, target/achievement values, and approval/cancellation/return/reversal status, plus the incentive-rule inputs needed for calculation.
- HR must not receive unrestricted access to Sales customer profiles, customer contact details, complete sales documents, pricing negotiations or unrelated Sales operational screens merely because it calculates incentives.
- Access is read-only for HR. HR cannot create, edit, approve or cancel Sales transactions through this permission.
- Sales remains responsible for the correctness and final status of sales transactions. Incentive calculations must use the approved/finalized status and account for cancellations, returns and reversals.
- Every cross-department read must be purpose-scoped, outlet-scoped where applicable, field-minimized and audit-logged. Record who accessed what incentive dataset and when.
- This HR permission does not grant Sales employees access to HR employee/payroll records. It also does not by itself define who approves or pays the incentive; that workflow needs a separately approved permission rule.

Implement this as a named permission such as `incentives.sales.read` (exact identifier subject to code review), evaluated server-side on incentive-specific endpoints or projections. Do not broaden the generic Sales department API scope to make HR access work.

**Proposed read-only endpoint contract (not implemented):**
- `GET /api/hr/incentives/sales-summary?from=YYYY-MM-DD&to=YYYY-MM-DD&outletId=...`
- Permit only an authenticated user whose assigned department is HR and whose account has the explicit `incentives.sales.read` permission; AVP/Director/MD cross-department visibility does not automatically grant this HR-specific endpoint.
- Apply the caller's assigned outlet scope on the server. An outlet filter may narrow that scope but must never expand it.
- Return only employee identity needed for incentive attribution, sale/booking reference, outlet and business segment, transaction date, eligible net amount/units, target/achievement inputs, and finalized/cancelled/returned/reversed status. No customer phone, email, address, full customer profile, payment credentials or unrestricted sale document.
- Read only finalized/approved source transactions for payable eligibility; cancelled, returned and reversed amounts/units must be excluded or adjusted according to the approved incentive policy. Keep an auditable calculation snapshot/version so later reversals can trigger recalculation.
- Use bounded date ranges, pagination/aggregation limits, safe projections and audit each read with actor, period, outlet scope, result count and permission reason. Do not expose a generic Sales collection endpoint to HR.

**Implementation dependency:** the current KTL codebase has no Sales transaction/booking API or canonical sales collection. The existing customer API and RTO tasks are not sales ledgers and must not be treated as a source of incentive truth. Therefore this endpoint cannot be safely implemented until the Sales module defines canonical transaction states, employee attribution, outlet/business-segment references, return/reversal handling and the incentive policy inputs. No placeholder sales data, new sales collection or guessed calculations should be created in this foundation change.

## 5. Department and outlet relationship

Departments and outlets are many-to-many. A department can operate at many outlets; an outlet can host many departments. Model this using a separate `outlet_departments` relationship collection or a reviewed, consistently enforced `departmentIds` field on outlet records. Do not place city names in departments or department names in the outlet master.

Implemented initial relationship representation:

- One `outlet_departments` document per outlet, with a unique `outletId`.
- `departmentIds` is the validated set of active Department ObjectIds for that outlet.
- `version` is incremented on each replacement; the Admin PUT endpoint requires `expectedVersion` to reject stale concurrent edits.
- `createdAt`, `updatedAt`, `createdBy`, `updatedBy` provide attribution.

A single document makes the complete relationship-set replacement atomic on standalone MongoDB as well as replica sets. It avoids partially-applied multi-document replacements. The API preserves the outlet and department master records; removing a relationship does not delete either master.

## 6. Proposed API contract

All routes below are proposals, not implemented endpoints:

- `GET /api/departments`: implemented authenticated list of active departments; Admin can request inactive entries.
- `POST /api/departments`: implemented Admin-only create after code/name validation and audit.
- `PATCH /api/departments/:id`: implemented Admin-only display-name/description/active changes; stable code is immutable.
- `GET /api/outlets/:id/departments`: implemented; returns active department relationships for an outlet, subject to outlet access.
- `PUT /api/outlets/:id/departments`: implemented Admin-only replacement with validated IDs and required `expectedVersion`; stale writes return HTTP 409.
- Employee department assignment and designation-based visibility are approved policy but not yet implemented. Planned employee create/update fields are one `departmentId` and a controlled `designation`; reject `departmentIds` arrays and unknown designations.
- `POST /api/users` and `PATCH /api/users/:id`: accept department assignment only after the department and outlet relationship are validated; preserve old request compatibility during transition.
- `GET /api/users`: Admin-only employee account list must return safe public fields, including department display values/IDs, never password hashes, salts or session tokens.

Every endpoint must validate ObjectIds, reject unknown fields, use bounded pagination/projections, enforce same-origin write protection, and emit audit events. Do not accept a client-supplied department name as proof of authorization.

## 7. Assignment validation rules

1. Exactly one `departmentId` must be supplied for an assigned employee; reject arrays, multiple values, missing IDs for newly provisioned non-admin staff, and inactive departments.
2. Each assigned outlet must exist and be active.
3. Each `(department, outlet)` pair must be active in `outlet_departments` before assigning an employee to that department at that outlet.
4. Employee security `role` and organisational `designation` remain independent. Department Head and GM are limited to their assigned department; AVP, Director and MD receive cross-department read scope only. Designation must never silently elevate write/approval permissions.
5. Deactivating a department/outlet relationship blocks new assignments and new operational work under policy, but does not delete history.
6. Removing an assignment must not erase historical employee attribution or audit records.
7. All list, detail, create and update endpoints must enforce both department and outlet scope; do not rely on frontend filtering.

## 8. Migration and compatibility

- Do not infer employee departments from usernames, job titles, outlet names, customer division fields, or task content.
- Do not map legacy `division` values to department IDs automatically. For example, legacy Arena/Nexa/Commercial values are business segments, while True Value can be both an organisational department label and an operational workflow category; keep those dimensions distinct.
- First produce an inventory of existing employee accounts and legacy outlet assignments, without changing them.
- KTL must review employee-to-department assignments and the canonical outlet list/mappings.
- Produce a dry-run report of missing departments, inactive relationships, unmapped outlets and affected employee accounts.
- Only after explicit approval may a separate migration add stable IDs. Preserve original fields and provide backup/rollback instructions.

## 9. Required tests and release gates

- Anonymous access denied; Admin-only department and relationship mutations.
- Non-Admin cannot create, rename, deactivate or link departments/outlets.
- Ordinary employees, Department Heads and GMs cannot read another department except through a separately granted, purpose-limited permission; HR can read only the minimum Sales incentive dataset via its dedicated read-only permission. AVP, Director and MD can read across departments while still respecting outlet and record-level restrictions.
- HR incentive permission cannot expose unrelated Sales customer or operational data, and cannot modify Sales transactions.
- Sales cancellation/return/reversal changes are reflected in incentive eligibility and the cross-department access is audit-logged.
- Employee department assignment is exactly one stable ID; arrays/multiple department assignment are rejected.
- Designation is validated independently from security role; Admin is not inferred to be MD/Director/AVP.
- Employee cannot access an outlet outside their assignment.
- Department membership never bypasses role restrictions.
- Inactive department/outlet relationship blocks new assignment/work while historical records remain readable under policy.
- Duplicate department code/name and duplicate outlet-department pair rejected.
- Legacy users without departmentIds continue to authenticate and use only explicitly supported compatibility routes.
- Safe public user projection excludes passwordHash, salt and tokens.
- Audit events for every master/assignment mutation.
- Real MongoDB integration tests, Docker startup, regression suite, backup/restore drill and security review before release.

## 10. Explicit non-goals

This design does not seed departments, assign departments to employees, rewrite employees, migrate legacy outlet assignments, reinterpret `division`, implement screens, connect external systems, merge PRs, or deploy. Continue using the existing KTL self-hosted MongoDB baseline; no external database or cloud dependency is introduced.

### Employee assignment and Account full-access enforcement implementation status
- Employee account creation now requires exactly one active `departmentId` and a non-empty `designation`; the security `role` remains a separate field. Existing legacy accounts are not auto-assigned.
- Admin may update department and designation through the employee account API. CA verification cannot be set through ordinary create/update payloads.
- Admin-only `POST /api/users/:id/ca-verification` records `verified` or `revoked`, verifier identity, timestamp, certificate reference and reason. A certificate reference is mandatory for verification; a reason is mandatory for revocation. The certificate itself is not stored in this record.
- The reusable `requireAccountFullAccess` middleware grants Account full access only to (a) designation `MD`, or (b) designation `CA` whose `departmentId` is the active Account department and whose CA verification status is `verified`. Admin role alone, AVP, Director, GM, Department Head and other Account designations do not qualify.
- Account full-access middleware is available for Account endpoints, but this repository does not yet contain a complete Account operational API/module to protect. Each future Account route must explicitly apply the middleware plus its own action-level permissions; this change alone does not create the Account module.
- Automated tests cover the access helper and the authenticated middleware path for Admin denial, unverified CA denial, verified Account CA allow and MD allow. CI is required before this work is considered verified.
