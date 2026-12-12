const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { MongoClient } = require("mongodb");
const { createAuth } = require("../auth");
const { registerCustomerRoutes } = require("../customer-api");

const uri = process.env.KTL_TEST_MONGODB_URI || process.env.MONGODB_URI;
test("shared customer API validates data and enforces role/outlet scope", { skip: !uri && !process.env.CI && "Set KTL_TEST_MONGODB_URI or MONGODB_URI to run MongoDB integration tests." }, async t => {
  const client = new MongoClient(uri);
  const dbName = "ktl_customer_api_test_" + process.pid + "_" + Date.now();
  let server;
  const previousSecret = process.env.KTL_BOOTSTRAP_SECRET;
  process.env.KTL_BOOTSTRAP_SECRET = "customer-api-test-bootstrap-secret-32chars";
  try {
    await client.connect();
    const db = client.db(dbName);
    const outlets = ["Ramadevi", "Chunniganj"];
    const app = express();
    app.use(express.json());
    const auth = createAuth({ app, db, outlets });
    registerCustomerRoutes({ app, db, auth, outlets });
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

    const setup = await call("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({ secret: process.env.KTL_BOOTSTRAP_SECRET, username: "customer-admin", password: "customer-admin-password-123" }) });
    assert.equal(setup.status, 201);
    const adminLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "customer-admin", password: "customer-admin-password-123" }) });
    assert.equal(adminLogin.status, 200);
    const adminCookie = cookieValue(adminLogin.cookie);

    await call("/api/users", { method: "POST", body: JSON.stringify({ username: "customer-manager", password: "customer-manager-password-123", role: "Manager", outlets: ["Ramadevi"] }) }, adminCookie);
    await call("/api/users", { method: "POST", body: JSON.stringify({ username: "customer-auditor", password: "customer-auditor-password-123", role: "Auditor", outlets: ["Ramadevi"] }) }, adminCookie);
    const managerLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "customer-manager", password: "customer-manager-password-123" }) });
    const managerCookie = cookieValue(managerLogin.cookie);
    const auditorLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "customer-auditor", password: "customer-auditor-password-123" }) });
    const auditorCookie = cookieValue(auditorLogin.cookie);

    await t.test("rejects anonymous access and invalid customer data", async () => {
      assert.equal((await call("/api/customers")).status, 401);
      assert.equal((await call("/api/customers", { method: "POST", body: JSON.stringify({ name: "No Outlet" }) }, managerCookie)).status, 400);
      assert.equal((await call("/api/customers", { method: "POST", body: JSON.stringify({ name: "Bad Email", email: "bad", outlet: "Ramadevi", division: "Arena" }) }, managerCookie)).status, 400);
      assert.equal((await call("/api/customers", { method: "POST", body: JSON.stringify({ name: "Bad Value", value: -1, outlet: "Ramadevi", division: "Arena" }) }, managerCookie)).status, 400);
    });

    let customerId;
    await t.test("Manager creates customer in assigned outlet and audit event is written", async () => {
      const created = await call("/api/customers", { method: "POST", body: JSON.stringify({
        name: "Integration Customer", phone: "+91 9876543210", email: "customer@example.test", company: "KTL",
        vehicleNumber: "up78ab1234", chassisNumber: "CHASSIS-001", value: 450000, next: "2026-12-20",
        outlet: "Ramadevi", division: "Arena", status: "New Lead", source: "Walk-in"
      }) }, managerCookie);
      assert.equal(created.status, 201);
      customerId = String(created.body._id);
      assert.equal(created.body.division, "Arena");
      assert.equal(created.body.status, "New Lead");
      assert.equal(created.body.vehicleNumber, "UP78AB1234");
      assert.equal(created.body.chassisNumber, "CHASSIS-001");
      assert.equal(created.body.value, 450000);
      assert.equal(created.body.next, "2026-12-20");
      assert.ok(await db.collection("audit_logs").findOne({ action: "customer_created", entityId: customerId }));
      const denied = await call("/api/customers", { method: "POST", body: JSON.stringify({
        name: "Outside Outlet", outlet: "Chunniganj", division: "Nexa"
      }) }, managerCookie);
      assert.equal(denied.status, 403);
    });

    await t.test("customer list is scoped and search is literal-safe", async () => {
      await db.collection("customers").insertOne({ name: "Other Outlet", outlet: "Chunniganj", division: "Nexa", status: "Lead", createdAt: new Date(), updatedAt: new Date() });
      const managerRows = await call("/api/customers?q=Integration", {}, managerCookie);
      assert.equal(managerRows.status, 200);
      assert.equal(managerRows.body.length, 1);
      assert.equal(managerRows.body[0].outlet, "Ramadevi");
      assert.equal((await call("/api/customers", {}, auditorCookie)).body.length, 1);
      assert.equal((await call("/api/customers", {}, adminCookie)).body.length, 2);
    });

    await t.test("Auditor is read-only and cannot update customer records", async () => {
      assert.equal((await call("/api/customers", { method: "POST", body: JSON.stringify({ name: "No Write", outlet: "Ramadevi", division: "Arena" }) }, auditorCookie)).status, 403);
      assert.equal((await call("/api/customers/" + customerId, { method: "PATCH", body: JSON.stringify({ status: "Customer" }) }, auditorCookie)).status, 403);
    });

    await t.test("Manager can update allowed fields but cannot move a customer outside scope", async () => {
      const updated = await call("/api/customers/" + customerId, { method: "PATCH", body: JSON.stringify({ status: "Converted", division: "Insurance", value: 500000 }) }, managerCookie);
      assert.equal(updated.status, 200);
      assert.equal(updated.body.status, "Converted");
      assert.equal(updated.body.value, 500000);
      assert.ok(await db.collection("audit_logs").findOne({ action: "customer_updated", entityId: customerId }));
      const denied = await call("/api/customers/" + customerId, { method: "PATCH", body: JSON.stringify({ outlet: "Chunniganj" }) }, managerCookie);
      assert.equal(denied.status, 403);
      assert.equal((await db.collection("customers").findOne({ _id: new (require("mongodb").ObjectId)(customerId) })).outlet, "Ramadevi");
    });

    await t.test("unsupported fields and malformed IDs are rejected", async () => {
      assert.equal((await call("/api/customers/not-an-id", { method: "PATCH", body: JSON.stringify({ name: "X" }) }, managerCookie)).status, 400);
      assert.equal((await call("/api/customers/" + customerId, { method: "PATCH", body: JSON.stringify({ role: "Admin" }) }, managerCookie)).status, 400);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.db(dbName).dropDatabase().catch(() => {});
    await client.close();
    if (previousSecret === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previousSecret;
  }
});
