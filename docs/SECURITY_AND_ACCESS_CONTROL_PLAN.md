# KTL Daily Tasks — Authentication and Access-Control Plan

## Current verified baseline

- The Express API currently exposes task list, create, and update endpoints without authentication.
- The browser UI is served publicly by the same Express process.
- MongoDB is currently self-hosted through Docker Compose, with a persistent named volume and no published MongoDB host port.
- The current application has no user, role, outlet-scope, session, or audit-log model.
- Do not expose the app publicly or enter real customer personal data until the security release gates below pass.

## Decisions and constraints

- Keep the existing self-hosted MongoDB deployment for this phase. Do not migrate to a hosted database or introduce another database.
- Keep KTL separate from Shivasha. Do not merge repositories or identity systems.
- Do not commit credentials, access tokens, default passwords, or production customer data.
- Do not enable public deployment as part of this work.
- Existing task records must remain intact during schema evolution.

## Target user roles

1. **Owner/Admin** — manage users, roles, outlets, settings, and all KTL records.
2. **Manager** — view operational records for assigned outlets, assign work, and review reports.
3. **Executive** — create and update permitted customer/vehicle tasks for assigned outlets.
4. **Read-only/Auditor** — view explicitly permitted records and audit history; no mutation.

Permissions must be enforced on the server for every API request. Hiding buttons in the browser is not authorization.

## Implementation sequence

### A. Identity and session foundation
- Add a users collection with normalized unique username, password hash, role, assigned outlet IDs, active/disabled state, and timestamps.
- Use a modern password-hashing library (Argon2id preferred; otherwise a maintained bcrypt implementation with a suitable work factor).
- Create the first admin only through a one-time setup flow or an explicit environment-provided bootstrap secret; never ship a default password.
- Use server-managed sessions with cryptographically random session IDs, server-side session storage in MongoDB, secure/HttpOnly/SameSite cookies, idle and absolute expiry, and logout/revocation.
- Require HTTPS in production before secure cookies are enabled; provide local-development behavior separately.
- Add login throttling and generic authentication error messages.

### B. Authorization and data isolation
- Protect all task APIs, exports, user-management APIs, and operational endpoints.
- Apply role and outlet scope checks on the server to reads and writes.
- Validate ObjectId, request body shape, enum values, string lengths, dates, and numeric limits.
- Do not allow a client to set privileged fields such as owner, role, audit metadata, or outlet scope.
- Keep health checks minimal and never expose secrets or customer data from them.

### C. Auditability
- Add append-only audit events for login/logout, failed login, user/role changes, task create/update, RC status changes, and exports.
- Record actor ID, action, target ID, timestamp, and safe before/after field summaries.
- Never log passwords, session IDs, access tokens, or full sensitive customer details.
- Restrict audit-log access to Admin and authorized Auditor roles.

### D. Operations and recovery
- Add authenticated backup/restore procedures for the MongoDB volume, with documented off-device backup copies and restore drills.
- Add database indexes for users, sessions, tasks, and audit events.
- Add request size limits, security headers, rate limits, structured redacted logs, and graceful shutdown.
- Keep MongoDB private to the Docker network; do not publish its port.
- Document HTTPS/VPN deployment and firewall requirements. Do not imply that a LAN-only HTTP setup is safe for internet exposure.

## Required automated tests

- Unauthenticated requests to every protected endpoint return 401.
- Authenticated users can only access permitted outlets and actions.
- Disabled users and revoked/expired sessions are rejected.
- Admin bootstrap cannot be repeated after setup.
- Passwords and session tokens never appear in API responses or logs.
- Invalid payloads, mass-assignment attempts, malformed IDs, and oversized bodies are rejected.
- Audit events are written for all required operations and cannot be changed through normal application APIs.
- Existing task records remain readable after migration.
- Backup restore test proves data can be recovered.

## Release gates

Do not call this production-ready until all of the following are true:

- Authentication and server-side authorization are implemented and tested.
- Admin bootstrap and account recovery are documented and secured.
- HTTPS is configured for any remote access.
- Backup and restore have been tested successfully.
- Automated tests and dependency/security checks pass.
- No secrets or real customer records are committed to GitHub.
- A final review confirms the app is not publicly exposed without the above controls.

## Out of scope for this phase

- Changing the database technology.
- Migrating KTL into Shivasha.
- Public hosting or DNS changes.
- Automatic WhatsApp messaging without explicit customer consent and approved templates.
- Payroll, accounting, inventory, or unrelated modules; these should be separately scoped after the core system is secured.

## Implementation progress — authentication foundation

Implemented on the existing security branch (not merged or deployed):

- One-time first-admin bootstrap requires a privately configured `KTL_BOOTSTRAP_SECRET` of at least 32 characters and a 12–128 character password. The first-admin record uses a fixed singleton ID to prevent a second bootstrap administrator.
- Passwords are stored as salted scrypt hashes; plaintext passwords are not stored.
- Login creates a random opaque session token; MongoDB stores only its SHA-256 hash. Session cookies are HttpOnly, SameSite=Strict, and Secure in production; sessions expire after eight hours and are removed by a TTL index.
- Task list/create/update APIs now require an authenticated session. Login/logout and session-status UI are included.
- Docker image now copies the authentication module. A GitHub Actions syntax-check workflow was added.

Not yet implemented or verified: employee account administration, role permissions, outlet-level authorization, comprehensive automated security/integration tests, production HTTPS/reverse-proxy configuration, operational backup/restore, and deployment. This is an authentication foundation only—not production-ready. Keep the service private and do not enter real customer data until remaining release gates are complete.

## Employee accounts and role-based access — implementation progress

The existing security branch now includes an initial employee-account workflow:

- Admin can create employee usernames and temporary passwords, assign one of three non-admin roles, and choose one or more KTL outlets.
- Admin can change an employee's role, assigned outlets, active/disabled state, and reset their password.
- Passwords use per-account random salts and scrypt hashes. Password hashes and salts are excluded from employee-list API responses.
- Disabling an account or resetting its password revokes that account's active sessions. Role and outlet changes take effect on the next authenticated request.
- At least one active Admin account must remain.
- Admin can access all outlets. Manager and Executive can create/update tasks only within assigned outlets. Auditor can read/export tasks for assigned outlets but cannot create or update them.
- API-side authorization is enforced independently of the browser UI. Cross-origin and cross-site write requests are rejected.
- Added Node built-in unit tests for role middleware and one-time Admin bootstrap, plus browser inline-script syntax validation in CI.

Role matrix:
| Role | View tasks | Create/update tasks | Manage employees | Outlet scope |
| --- | --- | --- | --- | --- |
| Admin | Yes | Yes | Yes | All |
| Manager | Yes | Yes | No | Assigned |
| Executive | Yes | Yes | No | Assigned |
| Auditor | Yes | No | No | Assigned |

This remains a staged implementation, not a production release. Full end-to-end tests against a disposable MongoDB instance, security review, audit-log coverage, backup/restore verification, HTTPS/reverse-proxy review, and deployment validation are still outstanding. Keep the service private and do not enter real customer data until those gates pass.

## Audit history — initial coverage

The app now records successful login/logout, employee account creation/update, and task creation/update events. Admin can view the most recent 200 events in the Admin dashboard or through the Admin-only `GET /api/audit-logs` endpoint. Entries avoid passwords, password hashes, session tokens, and customer contact details; task events record the task ID, actor, outlet, and changed field names.

This is application-level audit history, not a tamper-proof compliance log. Hardened append-only storage, retention policy, export controls, alerting, and independent audit review remain future release gates.
