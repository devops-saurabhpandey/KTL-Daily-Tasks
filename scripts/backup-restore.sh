#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

usage() {
  cat <<'USAGE'
Usage:
  scripts/backup-restore.sh backup [encrypted-output-file]
  scripts/backup-restore.sh restore <encrypted-backup-file> [empty-target-database]

Required environment:
  MONGODB_URI             MongoDB connection URI
  MONGODB_DB              Source database (default: ktl_daily_tasks)
  KTL_BACKUP_PASSPHRASE   Strong backup encryption passphrase (never commit it)

Restore never drops collections. It refuses to restore into a non-empty target database.
Install MongoDB Database Tools (mongodump/mongorestore), mongosh, and GnuPG (gpg) on the host.
USAGE
}

fail() { printf 'ERROR: %s\\n' "$*" >&2; exit 1; }
command -v mongodump >/dev/null 2>&1 || fail "mongodump is required (MongoDB Database Tools)."
command -v mongorestore >/dev/null 2>&1 || fail "mongorestore is required (MongoDB Database Tools)."
command -v mongosh >/dev/null 2>&1 || fail "mongosh is required."
command -v gpg >/dev/null 2>&1 || fail "gpg (GnuPG) is required for authenticated encrypted backups."
: "${MONGODB_URI:?Set MONGODB_URI to the self-hosted MongoDB connection URI.}"
: "${KTL_BACKUP_PASSPHRASE:?Set KTL_BACKUP_PASSPHRASE in the shell environment; do not put it in this script or Git.}"
SOURCE_DB="${MONGODB_DB:-ktl_daily_tasks}"
[[ "$SOURCE_DB" =~ ^[A-Za-z0-9_-]+$ ]] || fail "MONGODB_DB contains unsupported characters."

MODE="${1:-}"
case "$MODE" in
  backup)
    OUTPUT="${2:-./ktl-${SOURCE_DB}-$(date -u +%Y%m%dT%H%M%SZ).archive.gz.gpg}"
    [[ ! -e "$OUTPUT" ]] || fail "Output already exists; choose a new filename."
    mkdir -p "$(dirname "$OUTPUT")"
    TMP="$(mktemp "${OUTPUT}.tmp.XXXXXX")"
    trap 'rm -f "$TMP"' EXIT
    mongodump --uri="$MONGODB_URI" --db="$SOURCE_DB" --archive --gzip |
      gpg --batch --yes --pinentry-mode loopback --force-mdc --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-count 65011712 --passphrase-fd 3 --output "$TMP" 3<<<"$KTL_BACKUP_PASSPHRASE"
    mv "$TMP" "$OUTPUT"
    trap - EXIT
    chmod 600 "$OUTPUT"
    printf 'Authenticated encrypted backup created: %s\\n' "$OUTPUT"
    printf 'Store a second copy on a separate, access-controlled device. Keep the passphrase separately.\\n'
    ;;
  restore)
    INPUT="${2:-}"
    TARGET_DB="${3:-${SOURCE_DB}_restore_check}"
    [[ -n "$INPUT" && -f "$INPUT" ]] || fail "Provide an existing encrypted backup file."
    [[ "$TARGET_DB" =~ ^[A-Za-z0-9_-]+$ ]] || fail "Target database contains unsupported characters."
    [[ "$TARGET_DB" != "$SOURCE_DB" ]] || fail "Restore target must differ from the source database."
    mongosh "$MONGODB_URI" --quiet --eval "const target = db.getSiblingDB('$TARGET_DB'); const names = target.getCollectionNames(); if (names.length) { print('Target database is not empty.'); quit(3); } print('Restore target is empty.');" ||
      fail "Could not verify that the target database is empty; no restore was started."
    printf 'Restoring into empty database "%s" (source "%s"); existing databases will not be dropped.\\n' "$TARGET_DB" "$SOURCE_DB"
    gpg --batch --yes --pinentry-mode loopback --force-mdc --decrypt --output - --passphrase-fd 3 "$INPUT" 3<<<"$KTL_BACKUP_PASSPHRASE" |
      mongorestore --uri="$MONGODB_URI" --archive --gzip --nsFrom="${SOURCE_DB}.*" --nsTo="${TARGET_DB}.*"
    printf 'Restore completed into "%s". Verify record counts and application behavior before any cutover.\\n' "$TARGET_DB"
    ;;
  *)
    usage
    exit 2
    ;;
esac
