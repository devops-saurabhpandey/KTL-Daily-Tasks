const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { MongoClient } = require("mongodb");
const { createAuth } = require("../auth");

const uri = process.env.KTL_TEST_MONGODB_URI || process.env.MONGODB_URI;
test("MongoDB-backed authentication lifecycle and access enforcement", { skip: !uri && !process.env.CI && "Set KTL_TEST_MONGODB_URI or MONGODB_URI to run MongoDB integration tests." }, async t => {
  const client = new MongoClient(uri);
  const dbName = "ktl_auth_test_" + process.pid + "_" + Date.now();
  let server;
  let base;
  let adminCookie;
  let employeeCookie;
  let employeeId;
  const previousSecret = process.env.KTL_BOOTSTRAP_SECRET;
  process.env.KTL_BOOTSTRAP_SECRET = "integration-test-bootstrap-secret-32chars";
  try {
    await client.connect();
    const db = client.db(dbName);
    const accountDepartment = await db.collection("departments").insertOne({ code: "ACCOUNT", name: "Account", codeNormalized: "account", nameNormalized: "account", active: true });
    await db.collection("users").createIndex({ username: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const app = express();
    app.use(express.json());
    const auth = createAuth({ app, db, outlets: ["Ramadevi", "Chunniganj"] });
    app.get("/protected", auth.requireAuth, (req, res) => res.json({ username: req.user.username, role: req.user.role }));
    app.get("/admin-only", auth.requireAuth, auth.requireRole("Admin"), (req, res) => res.json({ ok: true }));
    app.get("/account-full-access", auth.requireAuth, auth.requireAccountFullAccess, (req, res) => res.json({ ok: true }));
    server = await new Promise(resolve => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    base = "http://127.0.0.1:" + server.address().port;
    const call = async (path, options = {}, cookie) => {
      const headers = { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers || {}) };
      if (cookie) headers.cookie = cookie;
      const response = await fetch(base + path, { ...options, headers });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, body, cookie: response.headers.get("set-cookie") };
    };
    const cookieValue = header => header && header.split(";")[0];

    await t.test("bootstrap is one-time and stores no plaintext password", async () => {
      const setup = await call("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({ secret: process.env.KTL_BOOTSTRAP_SECRET, username: "integration-admin", password: "integration-admin-password" }) });
      assert.equal(setup.status, 201);
      const admin = await db.collection("users").findOne({ username: "integration-admin" });
      assert.ok(admin.passwordHash);
      assert.equal(admin.passwordHash.includes("integration-admin-password"), false);
      const duplicate = await call("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({ secret: process.env.KTL_BOOTSTRAP_SECRET, username: "other-admin", password: "integration-admin-password" }) });
      assert.equal(duplicate.status, 409);
    });

    await t.test("unauthenticated requests are rejected and valid login issues an HttpOnly session", async () => {
      assert.equal((await call("/protected")).status, 401);
      assert.equal((await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-admin", password: "wrong-password" }) })).status, 401);
      const login = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-admin", password: "integration-admin-password" }) });
      assert.equal(login.status, 200);
      assert.match(login.cookie, /HttpOnly/i);
      assert.match(login.cookie, /SameSite=Strict/i);
      adminCookie = cookieValue(login.cookie);
      assert.equal((await call("/protected", {}, adminCookie)).body.role, "Admin");
      assert.equal((await call("/account-full-access", {}, adminCookie)).status, 403);
    });

    await t.test("Admin can create an outlet-scoped employee without exposing password fields", async () => {
      const created = await call("/api/users", { method: "POST", body: JSON.stringify({ username: "integration-manager", password: "integration-manager-password", role: "Manager", departmentId: String(accountDepartment.insertedId), designation: "Accountant", outlets: ["Ramadevi"] }) }, adminCookie);
      assert.equal(created.status, 201);
      assert.equal(created.body.user.role, "Manager");
      assert.equal("passwordHash" in created.body.user, false);
      const stored = await db.collection("users").findOne({ username: "integration-manager" });
      employeeId = stored._id;
      assert.equal(stored.departmentId.toString(), String(accountDepartment.insertedId));
      assert.equal(stored.designation, "Accountant");
      assert.equal(stored.caVerification.status, "not_verified");
      assert.equal((await call("/account-full-access", {}, adminCookie)).status, 403);
    });

    await t.test("CA verification is Admin-only, explicit and audited", async () => {
      const ca = await call("/api/users", { method: "POST", body: JSON.stringify({ username: "integration-ca", password: "integration-ca-password", role: "Manager", departmentId: String(accountDepartment.insertedId), designation: "CA", outlets: ["Ramadevi"] }) }, adminCookie);
      assert.equal(ca.status, 201);
      const caId = ca.body.user.id;
      const caLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-ca", password: "integration-ca-password" }) });
      const caCookie = cookieValue(caLogin.cookie);
      assert.equal((await call("/account-full-access", {}, caCookie)).status, 403);
      const denied = await call("/api/users/" + caId + "/ca-verification", { method: "POST", body: JSON.stringify({ status: "verified", certificateReference: "CA-CERT-REVIEWED" }) });
      assert.equal(denied.status, 401);
      const verified = await call("/api/users/" + caId + "/ca-verification", { method: "POST", body: JSON.stringify({ status: "verified", certificateReference: "CA-CERT-REVIEWED" }) }, adminCookie);
      assert.equal(verified.status, 200);
      assert.equal(verified.body.user.caVerificationStatus, "verified");
      assert.equal((await call("/account-full-access", {}, caCookie)).status, 200);
      const md = await call("/api/users", { method: "POST", body: JSON.stringify({ username: "integration-md", password: "integration-md-password", role: "Auditor", departmentId: String(accountDepartment.insertedId), designation: "MD", outlets: ["Ramadevi"] }) }, adminCookie);
      assert.equal(md.status, 201);
      const mdLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-md", password: "integration-md-password" }) });
      assert.equal((await call("/account-full-access", {}, cookieValue(mdLogin.cookie))).status, 200);
      const storedCa = await db.collection("users").findOne({ username: "integration-ca" });
      assert.equal(storedCa.caVerification.verifiedBy, "initial-admin");
      assert.equal((await db.collection("audit_logs").findOne({ action: "ca_qualification_verified" })).entityId, caId);
      const bad = await call("/api/users/" + caId + "/ca-verification", { method: "POST", body: JSON.stringify({ status: "verified", certificateReference: "X".repeat(121) }) }, adminCookie);
      assert.equal(bad.status, 400);
    });

    await t.test("Manager cannot access Admin-only routes", async () => {
      const login = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-manager", password: "integration-manager-password" }) });
      assert.equal(login.status, 200);
      employeeCookie = cookieValue(login.cookie);
      assert.equal((await call("/protected", {}, employeeCookie)).body.role, "Manager");
      assert.equal((await call("/admin-only", {}, employeeCookie)).status, 403);
      assert.equal((await call("/api/users", {}, employeeCookie)).status, 403);
      assert.equal((await call("/api/audit-logs", {}, employeeCookie)).status, 403);
    });

    await t.test("password reset revokes existing employee sessions", async () => {
      const reset = await call("/api/users/" + String(employeeId), { method: "PATCH", body: JSON.stringify({ password: "new-integration-manager-password" }) }, adminCookie);
      assert.equal(reset.status, 200);
      assert.equal((await call("/protected", {}, employeeCookie)).status, 401);
      const oldLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-manager", password: "integration-manager-password" }) });
      assert.equal(oldLogin.status, 401);
      const newLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "integration-manager", password: "new-integration-manager-password" }) });
      assert.equal(newLogin.status, 200);
      employeeCookie = cookieValue(newLogin.cookie);
    });

    await t.test("disabled employee cannot reuse an active session", async () => {
      const disabled = await call("/api/users/" + String(employeeId), { method: "PATCH", body: JSON.stringify({ active: false }) }, adminCookie);
      assert.equal(disabled.status, 200);
      assert.equal((await call("/protected", {}, employeeCookie)).status, 401);
    });

    await t.test("logout revokes Admin session", async () => {
      const logout = await call("/api/auth/logout", { method: "POST", body: "{}" }, adminCookie);
      assert.equal(logout.status, 200);
      assert.equal((await call("/protected", {}, adminCookie)).status, 401);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.db(dbName).dropDatabase().catch(() => {});
    await client.close();
    if (previousSecret === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previousSecret;
  }
});
