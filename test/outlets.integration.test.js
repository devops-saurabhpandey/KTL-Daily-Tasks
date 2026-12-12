const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { MongoClient } = require("mongodb");
const { createAuth } = require("../auth");
const { registerOutletRoutes } = require("../outlets-api");

const uri = process.env.KTL_TEST_MONGODB_URI || process.env.MONGODB_URI;
test("outlet master enforces Admin management and employee read scope", { skip: !uri && !process.env.CI && "Set KTL_TEST_MONGODB_URI or MONGODB_URI to run MongoDB integration tests." }, async t => {
  const client = new MongoClient(uri);
  const dbName = "ktl_outlet_api_test_" + process.pid + "_" + Date.now();
  let server;
  const previousSecret = process.env.KTL_BOOTSTRAP_SECRET;
  process.env.KTL_BOOTSTRAP_SECRET = "outlet-api-test-bootstrap-secret-32chars";
  try {
    await client.connect();
    const db = client.db(dbName);
    await db.collection("users").createIndex({ username: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("outlets").createIndex({ codeNormalized: 1 }, { unique: true });
    await db.collection("outlets").createIndex({ nameNormalized: 1 }, { unique: true });
    const app = express();
    app.use(express.json());
    const auth = createAuth({ app, db, outlets: ["Ramadevi"] });
    registerOutletRoutes({ app, db, auth });
    server = await new Promise(resolve => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const base = "http://127.0.0.1:" + server.address().port;
    const call = async (path, options = {}, cookie) => {
      const headers = { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers || {}) };
      if (cookie) headers.cookie = cookie;
      const response = await fetch(base + path, { ...options, headers });
      return { status: response.status, body: await response.json().catch(() => ({})), cookie: response.headers.get("set-cookie") };
    };
    const cookieValue = header => header && header.split(";")[0];

    const setup = await call("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({
      secret: process.env.KTL_BOOTSTRAP_SECRET, username: "outlet-admin", password: "outlet-admin-password-123"
    }) });
    assert.equal(setup.status, 201);
    const adminLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "outlet-admin", password: "outlet-admin-password-123" }) });
    const adminCookie = cookieValue(adminLogin.cookie);
    assert.equal(adminLogin.status, 200);
    const managerCreated = await call("/api/users", { method: "POST", body: JSON.stringify({
      username: "outlet-manager", password: "outlet-manager-password-123", role: "Manager", outlets: ["Ramadevi"]
    }) }, adminCookie);
    assert.equal(managerCreated.status, 201);
    const managerLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "outlet-manager", password: "outlet-manager-password-123" }) });
    const managerCookie = cookieValue(managerLogin.cookie);

    await t.test("anonymous access is denied and Admin creates a validated outlet", async () => {
      assert.equal((await call("/api/outlets")).status, 401);
      const invalid = await call("/api/outlets", { method: "POST", body: JSON.stringify({ code: "x", name: "No Location", supportedDivisions: ["Arena"] }) }, adminCookie);
      assert.equal(invalid.status, 400);
      const created = await call("/api/outlets", { method: "POST", body: JSON.stringify({
        code: "KAN-NEW",
        name: "KTL New Outlet",
        city: "Kanpur",
        state: "Uttar Pradesh",
        supportedDivisions: ["Arena", "RTO"]
      }) }, adminCookie);
      assert.equal(created.status, 201);
      assert.equal(created.body.code, "KAN-NEW");
      assert.equal(created.body.active, true);
      assert.ok(await db.collection("audit_logs").findOne({ action: "outlet_created", entityId: String(created.body._id) }));
      const duplicate = await call("/api/outlets", { method: "POST", body: JSON.stringify({
        code: "KAN-NEW", name: "Duplicate Outlet", city: "Kanpur", state: "Uttar Pradesh", supportedDivisions: ["Arena"]
      }) }, adminCookie);
      assert.equal(duplicate.status, 409);
    });

    await t.test("employee sees only assigned outlets and cannot manage the master", async () => {
      const visible = await call("/api/outlets", {}, managerCookie);
      assert.equal(visible.status, 200);
      assert.deepEqual(visible.body, []);
      assert.equal((await call("/api/outlets", { method: "POST", body: JSON.stringify({
        code: "KAN-MGR", name: "Manager Outlet", city: "Kanpur", state: "Uttar Pradesh", supportedDivisions: ["Arena"]
      }) }, managerCookie)).status, 403);
    });

    await t.test("Admin can deactivate an outlet without deleting its history", async () => {
      const row = await db.collection("outlets").findOne({ code: "KAN-NEW" });
      const changed = await call("/api/outlets/" + String(row._id), { method: "PATCH", body: JSON.stringify({ active: false }) }, adminCookie);
      assert.equal(changed.status, 200);
      assert.equal(changed.body.active, false);
      assert.ok(await db.collection("outlets").findOne({ _id: row._id }));
      assert.ok(await db.collection("audit_logs").findOne({ action: "outlet_updated", entityId: String(row._id) }));
      const activeRows = await call("/api/outlets", {}, adminCookie);
      assert.equal(activeRows.body.length, 0);
      const allRows = await call("/api/outlets?includeInactive=true", {}, adminCookie);
      assert.equal(allRows.body.length, 1);
    });

    await t.test("invalid IDs and unsupported updates are rejected", async () => {
      assert.equal((await call("/api/outlets/not-an-id", { method: "PATCH", body: JSON.stringify({ active: true }) }, adminCookie)).status, 400);
      const row = await db.collection("outlets").findOne({ code: "KAN-NEW" });
      assert.equal((await call("/api/outlets/" + String(row._id), { method: "PATCH", body: JSON.stringify({ code: "CHANGED" }) }, adminCookie)).status, 400);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.db(dbName).dropDatabase().catch(() => {});
    await client.close();
    if (previousSecret === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previousSecret;
  }
});
