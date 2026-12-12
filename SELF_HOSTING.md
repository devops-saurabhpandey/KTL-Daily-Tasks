# KTL Daily Tasks — Self-hosting

This runs the app and MongoDB on a computer you control. It does not require Render or MongoDB Atlas.

## Requirements
- A Windows 10/11, Linux, or macOS computer that can remain powered on
- Docker Desktop (Windows/macOS) or Docker Engine + Compose (Linux)
- Reliable internet for remote use; local use works on the same network

## Start
1. Install Docker.
2. Download/clone this repository on the server computer.
3. In the project folder, copy `.env.example` to `.env` and set `KTL_BOOTSTRAP_SECRET` to a private random value of at least 32 characters. Keep `.env` off GitHub.
4. Run `docker compose up -d --build`.
5. Open `http://localhost:3000` on the server and complete the first Admin setup using the bootstrap secret.
6. Remove `KTL_BOOTSTRAP_SECRET` from `.env` after setup, then run `docker compose up -d` to restart without the bootstrap secret.
7. By default, the app listens only on the server's localhost. Do not expose it to the LAN or internet until the remaining security release gates are complete. After validation, change the Compose port mapping to `3000:3000` only if LAN access is required, and restrict access with the host firewall.

## Check and stop
- Status: `docker compose ps`
- Logs: `docker compose logs -f app`
- Stop app: `docker compose down`
- Restart: `docker compose up -d`

MongoDB data is stored in the persistent Docker volume `ktl_mongo_data`. Do not run `docker compose down -v` unless you intentionally want to delete that database volume.

## Important security note
Login, employee roles, outlet-scoped permissions, and initial application audit history are implemented on the open security PR. The PR is not merged or deployed. MongoDB-backed authentication and task API integration tests now run in CI. Do not expose port 3000 to the public internet or enter real customer data until an independent security review, a real backup/restore drill, HTTPS/reverse-proxy review, and deployment validation are complete. Set a private `KTL_BOOTSTRAP_SECRET` of at least 32 random characters in the `.env` file before first startup; use it once for Admin setup and then remove it from the running environment. MongoDB is intentionally not published as a host port.

For access from outside your home/office, set up a secure HTTPS tunnel or VPN only after securing the app. Your router, ISP, internet connection, power, and computer must remain on for 24/7 availability. Local hosting avoids hosting subscriptions, but is not literally cost-free: electricity and internet still cost money, and power/internet outages take the app offline.

## WhatsApp
If you configure WhatsApp Cloud API, copy `.env.example` to `.env`, enter credentials locally, and keep `.env` private. Never paste access tokens into chat or commit them to GitHub. A valid approved template and customer opt-in may be required.

## Authenticated encrypted MongoDB backup and restore

The backup utility uses the existing self-hosted MongoDB database. It does not send data to an external cloud service.

### Prerequisites
Install MongoDB Database Tools (`mongodump`, `mongorestore`), `mongosh`, and GnuPG (`gpg`) on the trusted host that can reach the MongoDB service.

Set these variables in the shell session (do not put secrets in Git or chat):
- `MONGODB_URI`: private MongoDB connection URI.
- `MONGODB_DB`: database name (defaults to `ktl_daily_tasks`).
- `KTL_BACKUP_PASSPHRASE`: a long, unique passphrase stored separately from the backup.

### Create an encrypted backup
```bash
export MONGODB_URI='mongodb://127.0.0.1:27017'
export MONGODB_DB='ktl_daily_tasks'
read -rsp 'Backup passphrase: ' KTL_BACKUP_PASSPHRASE; export KTL_BACKUP_PASSPHRASE; echo
bash scripts/backup-restore.sh backup /secure-backup-path/ktl-daily.archive.gz.gpg
unset KTL_BACKUP_PASSPHRASE
```

The utility streams `mongodump --archive --gzip` through GnuPG symmetric AES-256 encryption with OpenPGP integrity protection (MDC), writes a restrictive file, refuses to overwrite an existing output, and removes incomplete temporary output on failure. GnuPG verifies the integrity protection during decryption; corrupted or modified backup data is rejected before it can be restored. Keep the encryption passphrase separately. Store a second encrypted copy on a separate access-controlled device; never commit backups to GitHub.

### Restore drill (non-destructive)
Restore into a new, empty database first; the utility refuses to use the source database or a target containing collections. It does not use `--drop`.
```bash
read -rsp 'Backup passphrase: ' KTL_BACKUP_PASSPHRASE; export KTL_BACKUP_PASSPHRASE; echo
bash scripts/backup-restore.sh restore /secure-backup-path/ktl-daily.archive.gz.gpg ktl_daily_tasks_restore_check
unset KTL_BACKUP_PASSPHRASE
```

After restore, compare expected collection names and record counts, verify key task/customer records, and exercise login, role/outlet access, and task updates against the restored database. Keep the restored database isolated until checks pass. A restore into the live database is deliberately not automated; plan a separately reviewed maintenance window and cutover.

### Operational policy
- Run backups on a schedule appropriate to business data loss tolerance; keep multiple dated generations.
- Test restoration regularly, not just backup creation.
- Restrict backup directory permissions and access; encrypt disks and off-host copies.
- Record backup time, database name, file size, and restore-test outcome without recording secrets or customer data.
- Backups contain sensitive customer/employee information. Apply retention and deletion policies to every copy.
- This utility is an operational baseline, not proof of a completed recovery drill or a production-ready disaster-recovery plan.
