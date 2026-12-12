# KTL 100 TB Document Storage Capacity Plan

## Status and scope

This is an architecture and capacity requirement for KTL PVT LTD. It does **not** provision physical disks, create cloud storage, migrate customer files, or change production infrastructure. The implementation remains subject to review and explicit release approval.

KTL remains a self-hosted system using its existing MongoDB baseline. Customer and operational records stay in the database; large document binaries are stored in a dedicated KTL-controlled file/object storage layer.

## 15-year planning workload

- New customers: 10,000 per year
- Planning horizon: 15 years
- Total customers: 150,000
- Documents per customer: 100 A4 pages
- Total pages: 15,000,000 (1.5 crore)

At an assumed average stored size of 5 MB per scanned page:

- Primary document payload: 75,000,000 MB, approximately 75 TB using decimal units.
- Target usable primary storage: 100 TB.
- Remaining capacity at this workload: approximately 25 TB before other storage overheads and operational reserves.

The 5 MB/page figure is a planning assumption, not a guaranteed maximum. If average pages are larger, or photos, video, duplicate versions, or additional records are retained, capacity needs increase. Capacity must be validated using representative KTL scans and file formats before hardware procurement.

## Capacity rules

1. Treat **100 TB as usable application-level primary capacity**, after RAID/erasure coding, filesystem metadata, and reserved system space—not raw disk capacity.
2. Keep a separate capacity pool for backups. A second full copy of 100 TB requires up to another 100 TB usable, before backup retention, snapshots, and growth. Backup is not counted inside the 100 TB primary target.
3. Do not claim 15-year retention is guaranteed until backup, restore, integrity, and retention tests pass.
4. Track capacity by used, reserved, free, and forecast values. Alert at 70%, 80%, and 90% utilization; block uncontrolled uploads before exhausting the storage pool.
5. Reforecast at least quarterly using actual average file size, page count, customer growth, duplicate/version rate, and retention policy.
6. Keep database indexes, application logs, audit records, temporary uploads, and backup staging capacity accounted for separately.

## Data architecture

- MongoDB stores customer/vehicle/case relationships and document metadata only: document ID, customer ID, related case/vehicle ID, category, original filename, MIME type, byte size, checksum, storage key, version, upload time, uploader, access classification, and retention status.
- Document binaries live in KTL-controlled storage, not inside MongoDB documents and not in GitHub.
- Use opaque generated storage keys; never construct storage paths from user-supplied filenames.
- Link every document to the shared KTL customer record and, where relevant, the vehicle, RTO case, insurance policy/claim, sales transaction, or service job card.
- Support resumable/retry-safe uploads, file size/type validation, malware scanning, checksum verification, and duplicate detection.
- Enforce role- and outlet-scoped authorization on both metadata and file download. Do not expose public unauthenticated file URLs.
- Encrypt data at rest and in transit; keep encryption keys and credentials outside source control.
- Record upload, view, download, replacement, deletion, and permission changes in the audit trail.
- Apply retention/legal-hold rules and controlled deletion; never silently overwrite an existing customer document.

## Backup and recovery

- Maintain at least one independent backup copy on separate KTL-controlled storage; define a third/off-site copy only after KTL approves the location and security design.
- Back up MongoDB metadata and document binaries consistently so restored references resolve to the correct files.
- Use encrypted backups, immutable or append-only protection where feasible, documented retention, and periodic restore drills.
- Define and test RPO/RTO before production release. A successful backup job alone is not proof of recoverability.

## Performance and acceptance tests

Before release, test with synthetic data and representative documents:
- 150,000 customer records and 15,000,000 document-page metadata entries.
- Concurrent uploads/downloads at an agreed workload.
- Large files, interrupted uploads, retries, duplicate uploads, checksum mismatch, and storage-full behavior.
- Search/list operations without loading document binaries into MongoDB.
- Outlet/role access denial, audit coverage, encryption, backup restore, and disaster recovery.
- Capacity forecasting and alerting at the defined thresholds.

## Procurement and implementation gate

The 100 TB target is a logical usable-capacity requirement. Physical drive count and raw capacity must be sized only after choosing redundancy, filesystem/object-store design, spare-disk policy, replication, and backup topology. No paid cloud, public deployment, hardware purchase, production exposure, or customer-data migration is authorized by this document.

## Current implementation boundary

The current customer API work is a foundation only. This plan does not mean the 100 TB storage system has been built or attached. Storage provisioning, upload/download APIs, malware scanning, encryption/key management, monitoring, backup automation, restore verification, and load testing remain future implementation and release-gate work.
