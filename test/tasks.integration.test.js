const test = require("node:test");
const assert = require("node:assert/strict");
const { MongoClient, ObjectId } = require("mongodb");
const { app, configureDatabase, OUTLETS } = require("../server");

const uri = process.env.KTL_TEST_MONGODB_URI || process.env.MONGODB_URI;
test("MongoDB-backed task API enforces outlet and role permissions", { skip: !uri && !process.env.CI && "Set KTL_TEST_MONGODB_URI or MONGODB_URI to run API integration tests." }, async t => {
  const client = new MongoClient(uri);
  const dbName = "ktl_task_api_test_" + process.pid + "_" + Date.now();
  let server;
  const previousSecret = process.env.KTL_BOOTSTRAP_SECRET;
  const previousWhatsApp = {
    phone: process.env.WHATSAPP_PHONE_NUMBER_ID,
    token: process.env.WHATSAPP_ACCESS_TOKEN,
    template: process.env.WHATSAPP_RC_TEMPLATE_NAME
  };
  process.env.KTL_BOOTSTRAP_SECRET = "task-api-test-bootstrap-secret-32chars";
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_RC_TEMPLATE_NAME;
  try {
    await client.connect();
    const db = client.db(dbName);
    await configureDatabase(db);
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
    const setup = await call("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({ secret: process.env.KTL_BOOTSTRAP_SECRET, username: "api-admin", password: "api-admin-password-123" }) });
    assert.equal(setup.status, 201);
    const adminLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "api-admin", password: "api-admin-password-123" }) });
    assert.equal(adminLogin.status, 200);
    const adminCookie = cookieValue(adminLogin.cookie);
    const managerCreate = await call("/api/users", { method: "POST", body: JSON.stringify({ username: "api-manager", password: "api-manager-password-123", role: "Manager", outlets: ["Ramadevi"] }) }, adminCookie);
    assert.equal(managerCreate.status, 201);
    const auditorCreate = await call("/api/users", { method: "POST", body: JSON.stringify({ username: "api-auditor", password: "api-auditor-password-123", role: "Auditor", outlets: ["Ramadevi"] }) }, adminCookie);
    assert.equal(auditorCreate.status, 201);
    const managerLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "api-manager", password: "api-manager-password-123" }) });
    assert.equal(managerLogin.status, 200);
    const managerCookie = cookieValue(managerLogin.cookie);
    const auditorLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "api-auditor", password: "api-auditor-password-123" }) });
    assert.equal(auditorLogin.status, 200);
    const auditorCookie = cookieValue(auditorLogin.cookie);

    const task = {
      customerName: "Integration Customer", executiveName: "Test Executive", outlet: "Ramadevi",
      phone: "9876543210", chassisNumber: "TEST-CHASSIS-001", engineNumber: "TEST-ENGINE-001",
      vehicleNumber: "UP78TEST001", vehicleType: "Private", exShowroomPrice: 650000,
      taxAmount: 12000, penalty: 0, taskDate: "2026-12-12",
      numberPlateStatus: "Pending", rcStatus: "Pending"
    };

    await t.test("unauthenticated task access is rejected", async () => {
      assert.equal((await call("/api/tasks")).status, 401);
      assert.equal((await call("/api/tasks", { method: "POST", body: JSON.stringify(task) })).status, 401);
    });

    let ownTaskId;
    await t.test("Manager can create tasks only in assigned outlet", async () => {
      const allowed = await call("/api/tasks", { method: "POST", body: JSON.stringify(task) }, managerCookie);
      assert.equal(allowed.status, 201);
      ownTaskId = String(allowed.body._id);
      const denied = await call("/api/tasks", { method: "POST", body: JSON.stringify({ ...task, outlet: "Chunniganj" }) }, managerCookie);
      assert.equal(denied.status, 403);
    });

    let foreignTaskId;
    await t.test("task listing is filtered by outlet on the server", async () => {
      const foreign = await db.collection("tasks").insertOne({ ...task, outlet: "Chunniganj", customerName: "Other Outlet Customer", createdAt: new Date(), updatedAt: new Date() });
      foreignTaskId = String(foreign.insertedId);
      const managerRows = await call("/api/tasks", {}, managerCookie);
      assert.equal(managerRows.status, 200);
      assert.equal(managerRows.body.length, 1);
      assert.equal(managerRows.body[0].outlet, "Ramadevi");
      const adminRows = await call("/api/tasks", {}, adminCookie);
      assert.equal(adminRows.status, 200);
      assert.equal(adminRows.body.length, 2);
    });

    await t.test("Manager cannot update a task in an unassigned outlet", async () => {
      const denied = await call("/api/tasks/" + foreignTaskId, { method: "PATCH", body: JSON.stringify({ customerName: "Unauthorized edit" }) }, managerCookie);
      assert.equal(denied.status, 403);
      const unchanged = await db.collection("tasks").findOne({ _id: new ObjectId(foreignTaskId) });
      assert.equal(unchanged.customerName, "Other Outlet Customer");
    });

    await t.test("Auditor can read but cannot create or update tasks", async () => {
      assert.equal((await call("/api/tasks", {}, auditorCookie)).status, 200);
      assert.equal((await call("/api/tasks", { method: "POST", body: JSON.stringify(task) }, auditorCookie)).status, 403);
      assert.equal((await call("/api/tasks/" + ownTaskId, { method: "PATCH", body: JSON.stringify({ customerName: "Auditor edit" }) }, auditorCookie)).status, 403);
    });

    await t.test("task validation rejects unsupported vehicle type and negative amounts", async () => {
      assert.equal((await call("/api/tasks", { method: "POST", body: JSON.stringify({ ...task, vehicleType: "Unknown" }) }, managerCookie)).status, 400);
      assert.equal((await call("/api/tasks", { method: "POST", body: JSON.stringify({ ...task, taxAmount: -1 }) }, managerCookie)).status, 400);
    });

    await t.test("Manager can update own task and update is recorded in audit history", async () => {
      const updated = await call("/api/tasks/" + ownTaskId, { method: "PATCH", body: JSON.stringify({ rcStatus: "Received" }) }, managerCookie);
      assert.equal(updated.status, 200);
      const saved = await db.collection("tasks").findOne({ _id: new ObjectId(ownTaskId) });
      assert.equal(saved.rcStatus, "Received");
      const audit = await db.collection("audit_logs").findOne({ action: "task_updated", entityId: ownTaskId });
      assert.ok(audit);
      assert.equal(audit.actorUsername, "api-manager");
    });

    assert.ok(OUTLETS.includes("Ramadevi"));
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.db(dbName).dropDatabase().catch(() => {});
    await client.close();
    if (previousSecret === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previousSecret;
    for (const [key, value] of Object.entries({
      WHATSAPP_PHONE_NUMBER_ID: previousWhatsApp.phone,
      WHATSAPP_ACCESS_TOKEN: previousWhatsApp.token,
      WHATSAPP_RC_TEMPLATE_NAME: previousWhatsApp.template
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
