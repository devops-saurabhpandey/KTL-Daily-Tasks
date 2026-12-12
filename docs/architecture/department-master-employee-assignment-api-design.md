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

Every endpoint must independently check security role, designation-based department scope, outlet assignment, record ownership/assignment, and any business-segment restrictions applicable to the operation.

## 4. Department and outlet relationship

Departments and outlets are many-to-many. A department can operate at many outlets; an outlet can host many departments. Model this using a separate `outlet_departments` relationship collection or a reviewed, consistently enforced `departmentIds` field on outlet records. Do not place city names in departments or department names in the outlet master.

Implemented initial relationship representation:

- One `outlet_departments` document per outlet, with a unique `outletId`.
- `departmentIds` is the validated set of active Department ObjectIds for that outlet.
- `version` is incremented on each replacement; the Admin PUT endpoint requires `expectedVersion` to reject stale concurrent edits.
- `createdAt`, `updatedAt`, `createdBy`, `updatedBy` provide attribution.

A single document makes the complete relationship-set replacement atomic on standalone MongoDB as well as replica sets. It avoids partially-applied multi-document replacements. The API preserves the outlet and department master records; removing a relationship does not delete either master.

## 5. Proposed API contract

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

## 6. Assignment validation rules

1. Exactly one `departmentId` must be supplied for an assigned employee; reject arrays, multiple values, missing IDs for newly provisioned non-admin staff, and inactive departments.
2. Each assigned outlet must exist and be active.
3. Each `(department, outlet)` pair must be active in `outlet_departments` before assigning an employee to that department at that outlet.
4. Employee security `role` and organisational `designation` remain independent. Department Head and GM are limited to their assigned department; AVP, Director and MD receive cross-department read scope only. Designation must never silently elevate write/approval permissions.
5. Deactivating a department/outlet relationship blocks new assignments and new operational work under policy, but does not delete history.
6. Removing an assignment must not erase historical employee attribution or audit records.
7. All list, detail, create and update endpoints must enforce both department and outlet scope; do not rely on frontend filtering.

## 7. Migration and compatibility

- Do not infer employee departments from usernames, job titles, outlet names, customer division fields, or task content.
- Do not map legacy `division` values to department IDs automatically. For example, legacy Arena/Nexa/Commercial values are business segments, while True Value can be both an organisational department label and an operational workflow category; keep those dimensions distinct.
- First produce an inventory of existing employee accounts and legacy outlet assignments, without changing them.
- KTL must review employee-to-department assignments and the canonical outlet list/mappings.
- Produce a dry-run report of missing departments, inactive relationships, unmapped outlets and affected employee accounts.
- Only after explicit approval may a separate migration add stable IDs. Preserve original fields and provide backup/rollback instructions.

## 8. Required tests and release gates

- Anonymous access denied; Admin-only department and relationship mutations.
- Non-Admin cannot create, rename, deactivate or link departments/outlets.
- Ordinary employees, Department Heads and GMs cannot read another department; AVP, Director and MD can read across departments while still respecting outlet and record-level restrictions.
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

## 9. Explicit non-goals

This design does not seed departments, assign departments to employees, rewrite employees, migrate legacy outlet assignments, reinterpret `division`, implement screens, connect external systems, merge PRs, or deploy. Continue using the existing KTL self-hosted MongoDB baseline; no external database or cloud dependency is introduced.