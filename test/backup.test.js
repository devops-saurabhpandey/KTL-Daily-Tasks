const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const script = path.join(__dirname, "..", "scripts", "backup-restore.sh");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ktl-backup-test-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  const mock = (name, source) => {
    const file = path.join(bin, name);
    fs.writeFileSync(file, "#!/usr/bin/env bash\\nset -e\\n" + source + "\\n");
    fs.chmodSync(file, 0o700);
  };
  mock("mongodump", 'printf "mock-dump-data"');
  mock("mongorestore", 'cat > "$KTL_MOCK_RESTORE_CAPTURE"');
  mock("mongosh", '[[ "${KTL_MOCK_TARGET_EMPTY:-yes}" == "yes" ]]');
  mock("gpg", 'mode="encrypt"; output=""; input=""; while (($#)); do case "$1" in --decrypt) mode="decrypt";; --output) output="$2"; shift;; --passphrase-fd|--pinentry-mode|--cipher-algo|--s2k-mode|--s2k-count) shift;; --batch|--yes|--force-mdc|--symmetric) ;; *) [[ "$1" == -* ]] || input="$1";; esac; shift; done; if [[ "$mode" == "decrypt" ]]; then cat "$input"; else cat > "$output"; fi');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    MONGODB_URI: "mongodb://127.0.0.1:27017",
    MONGODB_DB: "ktl_test_db",
    KTL_BACKUP_PASSPHRASE: "test-only-long-passphrase-not-for-real-data",
    KTL_MOCK_RESTORE_CAPTURE: path.join(root, "restored.archive"),
    KTL_MOCK_TARGET_EMPTY: "yes"
  };
  return { root, env, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("backup creates a new authenticated encrypted archive and refuses overwrite", () => {
  const f = fixture();
  try {
    const output = path.join(f.root, "backup.archive.gz.gpg");
    execFileSync("bash", [script, "backup", output], { env: f.env });
    assert.equal(fs.readFileSync(output, "utf8"), "mock-dump-data");
    assert.throws(() => execFileSync("bash", [script, "backup", output], { env: f.env }));
  } finally { f.cleanup(); }
});

test("restore targets an empty separate database and does not drop existing data", () => {
  const f = fixture();
  try {
    const input = path.join(f.root, "backup.archive.gz.gpg");
    fs.writeFileSync(input, "encrypted-mock-data");
    execFileSync("bash", [script, "restore", input, "ktl_test_restore"], { env: f.env });
    assert.equal(fs.readFileSync(f.env.KTL_MOCK_RESTORE_CAPTURE, "utf8"), "encrypted-mock-data");
    const blocked = spawnSync("bash", [script, "restore", input, "ktl_test_restore"], { env: { ...f.env, KTL_MOCK_TARGET_EMPTY: "no" }, encoding: "utf8" });
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /empty/);
    const sourceBlocked = spawnSync("bash", [script, "restore", input, "ktl_test_db"], { env: f.env, encoding: "utf8" });
    assert.notEqual(sourceBlocked.status, 0);
    assert.match(sourceBlocked.stderr, /differ from the source/);
  } finally { f.cleanup(); }
});

test("restore refuses missing backup files", () => {
  const f = fixture();
  try {
    const result = spawnSync("bash", [script, "restore", path.join(f.root, "missing.gpg")], { env: f.env, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /existing encrypted backup/);
  } finally { f.cleanup(); }
});
