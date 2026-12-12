# KTL Organization Taxonomy — Departments, Outlets and Business Segments

**Status:** Approved domain clarification for architecture. This is a design document only; it does not seed outlet records, alter existing customer/task/employee data, or deploy anything.

## 1. Keep three dimensions separate

KTL must model **Department**, **Outlet**, and **Business Segment** as separate concepts. Do not store department names in the outlet master, and do not treat town/city names as departments.

### Departments

The initial department list supplied by KTL is:
- Account
- HR
- Insurance
- True Value
- Finance
- EDP
- Sales

This is the department master. It will later support employee department assignment, department permissions, work queues, responsibility ownership, and department-wise MIS. The list is extensible through controlled administration; do not silently invent additional departments.

### Outlets

Outlets are physical business locations/branches. The initial examples supplied by KTL are:
- Kanpur
- Akbarpur
- Hamirpur
- Kannauj
- Chhibramau
- Unnao
- Bilhaur
- Shivrajpur
- Other locations to be confirmed by KTL

This list is illustrative and not an approved seed dataset. Preserve the supplied spelling as display labels until KTL confirms canonical spelling, outlet code, address, and any aliases. Do not create or seed outlet records from examples without KTL review.

### Business segments / operational areas

Existing business segments such as Arena, Nexa, Commercial and other operational categories remain a separate dimension where required by the workflow. Do not confuse them with departments or outlets. In particular, True Value appears in the user's department list and may also be a business workflow/segment in the legacy application; model the two relationships explicitly rather than overloading one field.

## 2. Relationship model

- Each employee belongs to exactly one department through a single `departmentId`; multiple department membership is not permitted.
- Department Head and GM can view only their assigned department. AVP, Director and MD can view all departments, subject to outlet, record-level and action permissions.
- Purpose-limited exceptions do not change department membership: HR may read only the minimum Sales data needed for employee incentive calculation/verification through a dedicated read-only permission. It does not grant HR unrestricted Sales or customer-data access, and the access must be outlet-scoped where applicable and audit-logged.
- Organisational designation is separate from login/security role; senior designation does not automatically grant write or approval permissions.
- **Account department exception:** Full Account-department access is limited to an employee whose recorded designation is `CA` and whose single assigned department is Account, plus the `MD`. The CA designation is recorded through normal employee onboarding; there is no separate CA verification workflow in the application. As part of hiring/onboarding, only MD or HR may inspect the CA certificate and record the employee's CA designation. The certificate itself is not stored in the employee account. No Admin/security role or other designation automatically grants Account full access. Other Account employees receive least-privilege task permissions. Full access remains auditable and does not override statutory controls or segregation-of-duties approvals.
- An employee may be assigned to one or more outlets.
- A department can operate at multiple outlets.
- An outlet can host multiple departments.
- A customer, task, policy, sale, service case or finance record links to its relevant outlet and, where applicable, its responsible department and business segment.
- Outlet access and department permissions are separate authorization checks. Access to one outlet does not automatically grant access to every department there, and department membership does not grant access to every outlet.
- MIS must be filterable by department, outlet and business segment independently.

## 3. Data/API implications

- Keep the MongoDB outlets collection exclusively for outlet/location master records.
- Introduce a controlled departments master for the seven supplied departments.
- Employee records should ultimately reference one `departmentId`, a separately validated `designation`, and outlet IDs; preserve legacy fields during a reviewed compatibility period.
- Operational records should carry separate departmentId, outletId and businessSegment (or the repository's equivalent stable references) as applicable.
- Validate department membership and outlet assignment independently on every read/write route.
- Do not migrate old strings or seed master records until KTL reviews the proposed master list, mappings and dry-run report.
- Existing division fields are legacy compatibility data. Do not silently reinterpret them as department IDs or replace their values in this clarification change.

## 4. Safe implementation sequence

1. Audit all current division, outlet, employee assignment and report usages.
2. Define department master schema, stable codes, one-department-per-employee assignment, designation-based visibility and route-level permissions.
3. Keep Outlet Master limited to physical outlets and add the supplied locations only after KTL confirms canonical names and addresses.
4. Design backward-compatible API fields and route-level tests.
5. Produce dry-run reports for legacy mappings; no automatic rewrite.
6. Obtain explicit approval before any historical data migration, merge or deployment.

## 5. Release and safety boundary

This document does not create departments/outlets in MongoDB, change existing records, expose APIs publicly, or deploy. The existing KTL PRs remain Draft. No external cloud database is introduced; continue using the existing KTL self-hosted MongoDB baseline unless KTL explicitly approves a reviewed change.
