# KTL Central Outlet Master — API and Migration Design

## Status
Design specification only. This document does not implement routes, alter MongoDB data, migrate records, or deploy anything.

## Current-state findings
- `server.js` currently defines an `OUTLETS` array in source code.
- The same array is passed into authentication and customer-route registration.
- Employee account creation validates assigned outlet names against that array.
- RTO task create/update validates the legacy `outlet` string against that array.
- Customer create/update also validates the legacy `outlet` string against that array.
- Existing task and customer records store outlet names as strings. Existing user records store outlet-name arrays.
- Consequently, renaming an outlet or changing the list requires coordinated code changes and risks breaking existing assignments and records.

## Target design
Introduce one MongoDB `outlets` collection as the authoritative master. Keep stable immutable `outletId` values and human-readable `name` values separate.

Suggested record:
```json
{
  "_id": "MongoDB ObjectId",
  "code": "KAN-RAMADEVI",
  "name": "Ramadevi",
  "aliases": [],
  "city": "Kanpur",
  "state": "Uttar Pradesh",
  "country": "India",
  "active": true,
  "supportedDivisions": ["Arena", "Nexa", "True Value", "Commercial", "Insurance", "Service Centre", "RTO"],
  "createdAt": "date",
  "updatedAt": "date"
}
```

Required indexes:
- Unique normalized `code`.
- Unique normalized `name` for active outlets, with an explicit policy for historical aliases.
- Query indexes on `active`, `city`, and supported divisions where justified.

## API contract
- `GET /api/outlets`: authenticated users see only outlets they are assigned to; Admin sees all. Support active-only filtering by default and an Admin-only option to include inactive outlets.
- `POST /api/outlets`: Admin only. Validate code, name, location, supported divisions and duplicates. Create an audit event.
- `PATCH /api/outlets/:id`: Admin only. Permit controlled edits to name, address/location, supported divisions and active state. Never mutate the stable ID or code after issuance without a separately reviewed migration. Create an audit event.
- All IDs must be validated. Responses must use an explicit projection and bounded pagination.
- API errors must not expose database internals.

## Compatibility and migration
1. Preserve current strings in `tasks.outlet`, `customers.outlet`, and `users.outlets` while the new master is introduced.
2. Seed candidate outlet records from the currently configured list only after an Admin reviews and approves the proposed list. Do not assume that the current eight names are the complete or final business footprint.
3. Add a compatibility resolver that accepts an active outlet's exact current name and explicitly approved aliases; reject unknown names.
4. During a transition, store the stable `outletId` alongside legacy `outlet` on newly created or updated records. Existing records remain readable by their legacy name until separately reconciled.
5. Employee assignments should gain stable outlet IDs while preserving the existing names until every account is mapped and verified.
6. Produce a dry-run reconciliation report showing unmatched names, duplicates, inactive outlets, and records affected. No automatic renaming or deletion.
7. Only after verified coverage and explicit approval may a separate migration add IDs to historical records. Keep backups and rollback instructions.

## Authorization rules
- Admin may manage all outlets.
- Manager, Executive and Auditor may read only assigned active outlets, with a narrowly scoped Admin-approved historical read policy if needed.
- Only Admin may create, edit, deactivate, or reactivate outlet master records.
- Deactivation must not delete or rewrite historical tasks, customers, employee assignments, audit events, or invoices.
- Customer and task endpoints must verify the outlet assignment against the stable ID after migration; never trust a client-supplied outlet name or ID alone.

## Division and outlet relationship
An outlet may support one or more of Arena, Nexa, True Value, Commercial, Insurance, Service Centre and RTO. Division membership is configuration, not a separate duplicate outlet. Validate the selected division against the outlet's supported divisions when creating a new operational record.

## Required tests before implementation is accepted
- Anonymous access denied.
- Admin can create/read/update/deactivate outlets.
- Non-Admin cannot mutate outlet master.
- Non-Admin reads and writes remain outlet-scoped.
- Duplicate code/name and invalid divisions rejected.
- Inactive outlets unavailable for new records but historical records remain readable under policy.
- Legacy string compatibility works during transition.
- Existing RTO task and customer APIs continue to pass regression tests.
- Audit events are written for every master mutation.
- Pagination and projections prevent unbounded or sensitive responses.

## Release gates
- No production seed, data migration, or deployment from this design document.
- Confirm the actual outlet list and supported divisions with KTL before seeding.
- Implement API and tests on the existing feature branch only after reviewing the complete current test suite.
- Run real MongoDB integration tests and Docker startup tests; syntax checks alone are insufficient.
- Keep PRs Draft until security and data compatibility review is complete.
