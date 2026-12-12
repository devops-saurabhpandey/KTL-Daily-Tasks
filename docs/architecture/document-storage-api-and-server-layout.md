# KTL Document Storage API and Server Layout

## Decision

The 100 TB target is **usable primary capacity** on KTL-controlled storage. This document defines the next implementation contract; it does not provision hardware or enable uploads. The current Docker Compose deployment is localhost-bound and has only a MongoDB named volume. The document store must not be placed in the MongoDB volume or committed to Git.

## Host and container layout

- Provision a dedicated, monitored filesystem or object-store volume on KTL-owned hardware.
- Mount it on the host at a stable path such as `/srv/ktl/document-store`; the exact mount point and filesystem are deployment configuration, not a hard-coded application assumption.
- Pass a configurable `KTL_DOCUMENT_STORAGE_ROOT` into the app container and bind-mount that exact host volume read/write into the app container.
- Verify at startup that the configured path exists, is writable, is on the expected mounted filesystem, and has sufficient free space. Fail closed for document writes if checks fail; do not silently fall back to the container writable layer.
- Run the app as a non-root UID/GID with least-privilege access to the storage directory. Keep MongoDB data and document binaries on separately managed volumes.
- Keep storage root outside the public static directory. Never serve files using Express static middleware.

## Metadata model

Store metadata in MongoDB collection `documents`; do not store binary data in MongoDB documents.

Required fields:
- `_id`: generated ObjectId
- `customerId`: ObjectId referencing the shared KTL customer
- `outlet`, `division`: copied authorization scope at upload time
- `relatedEntityType` and `relatedEntityId`: optional vehicle, RTO case, insurance policy/claim, sales transaction, service job card, or other approved record
- `category`: controlled document category
- `originalFilename`: sanitized display-only filename
- `mimeType`, `byteSize`, `sha256`
- `storageKey`: opaque server-generated key, never a client path
- `version`, `status` (pending, active, quarantined, deleted)
- `uploadedBy`, `createdAt`, `updatedAt`, `retentionUntil`, `legalHold`

Create indexes for customerId + createdAt, outlet + createdAt, relatedEntityType + relatedEntityId, status + createdAt, and unique storageKey. Add pagination; never return binary data in list/search responses.

## API contract (authenticated)

1. `POST /api/customers/:customerId/documents`
   - Creates a pending upload reservation with validated customer, outlet, division, category, expected size, and original filename.
   - Enforce customer access and upload role on the server.
   - Return a short-lived upload ID, not a public storage URL.
2. `PUT /api/documents/:documentId/content`
   - Accepts a raw streaming request body (not JSON/base64).
   - Enforce a configurable maximum request size and timeout.
   - Stream to a temporary file under the storage root while calculating SHA-256 and byte count; never buffer the entire file in RAM.
   - Validate actual size against reservation, allowlisted file types using file signatures as well as declared MIME, and reject path traversal, symlinks, and unexpected content.
   - Scan/quarantine before making a file active. If malware scanning is unavailable, keep the document quarantined and do not allow download.
   - On success, atomically move to an opaque final storage key and mark metadata active. On any failure, clean up partial temporary data and keep metadata non-downloadable.
   - Make retries idempotent; do not overwrite an existing active object.
3. `GET /api/customers/:customerId/documents`
   - Returns paginated metadata only, scoped by the user's outlet/role and customer access.
4. `GET /api/documents/:documentId/content`
   - Authorize every download, verify active status and integrity metadata, stream from storage, and set safe Content-Disposition and X-Content-Type-Options headers.
   - No permanent/public URL, no cross-customer lookup, and no direct filesystem path in responses.
5. `DELETE /api/documents/:documentId`
   - Soft-delete with audit event and retention/legal-hold checks. Physical purge is a separate scheduled, reviewed retention operation; never immediate unlink on an ordinary API request.

## Security and reliability requirements

- Reuse the authenticated session middleware and outlet-scoped access model, but implement document-specific customer authorization. Never assume knowing an ObjectId grants access.
- Admin/Manager/Executive upload rights must be explicitly scoped; Auditor is read-only. A user's outlet scope must be checked on create, list, download, and delete.
- Verify customer exists and the requested outlet/division matches its authoritative record. Do not trust client-supplied outlet or customer ownership.
- Apply rate limits, per-user quotas, global free-space thresholds, request timeouts, and concurrent-upload limits.
- Keep temporary and quarantine areas on the same filesystem as final storage so atomic rename is possible.
- Generate opaque storage keys with cryptographically secure randomness; normalize display filenames only for response headers.
- Encrypt the storage volume at rest and use HTTPS in transit. Key management must be outside source control and documented for recovery.
- Log upload reservation, successful/failed upload, download, quarantine, soft-delete, restore, and permission-denial events without logging document contents, secrets, or unnecessary personal data.
- Reconcile metadata against stored objects and orphaned objects on a scheduled job; report discrepancies, do not auto-delete unknown data.
- Back up MongoDB metadata and document binaries as a consistent recovery set. Test restoration of both and verify SHA-256 checksums.

## Capacity and operational controls

- The storage system must report total, used, reserved, free, and forecast bytes.
- Alert at 70%, 80%, and 90%; reject new uploads before exhaustion using a configurable hard floor.
- Use 100 TB as usable primary capacity after redundancy and filesystem overhead. Backup capacity is additional and separately monitored.
- Measure real KTL PDF/image sizes and growth before purchasing disks. The 5 MB/page assumption yields approximately 75 TB for 15 million pages; the 100 TB target leaves approximately 25 TB before other content and growth.
- Set per-file, per-customer, per-outlet, and global quotas only after the business retention policy is approved.

## Release gates

Do not enable production document uploads until:
- Storage filesystem is provisioned and mounted persistently on KTL-owned hardware.
- App container has least-privilege access and startup mount checks pass.
- Upload/download authorization tests cover every role and cross-outlet/cross-customer denial.
- File signature validation, malware scanning/quarantine, checksum verification, size limits, interrupted-upload cleanup, and retry tests pass.
- Encryption at rest/in transit and key recovery are validated.
- MongoDB + binary backup and a full restore drill pass.
- Capacity alerts, free-space protection, monitoring, and retention/legal-hold rules are tested.
- Independent security review and explicit KTL production approval are complete.

## Current state

No document upload/download API or 100 TB filesystem is implemented by this specification. No customer documents were uploaded, migrated, or modified. No production server, disk, public endpoint, or external cloud storage was changed.
