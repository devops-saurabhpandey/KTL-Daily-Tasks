const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { MongoClient } = require("mongodb");
const { createAuth } = require("../auth");
const { registerDepartmentRoutes } = require("../departments-api");

const uri = process.env.KTL_TEST_MONGODB_URI || process.env.MONGODB_URI;
test("department master and outlet-department mapping enforce access and version checks", {
  skip: !uri && !process.env.CI && "Set KTL_TEST_MONGODB_URI or MONGODB_URI to run MongoDB integration tests."
}, async t => {
  const client = new MongoClient(uri);
  const dbName = "ktl_department_api_test_" + process.pid + "_" + Date.now();
  let server;
  const previousSecret = process.env.KTL_BOOTSTRAP_SECRET;
  process.env.KTL_BOOTSTRAP_SECRET = "department-api-test-bootstrap-secret-32chars";
  try {
    await client.connect();
    const db = client.db(dbName);
    await db.collection("users").createIndex({ username: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true });
    await db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("departments").createIndex({ codeNormalized: 1 }, { unique: true });
    await db.collection("departments").createIndex({ nameNormalized: 1 }, { unique: true });
    await db.collection("outlet_departments").createIndex({ outletId: 1 }, { unique: true });
    const app = express();
    app.use(express.json());
    const auth = createAuth({ app, db, outlets: [] });
    registerDepartmentRoutes({ app, db, auth });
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
      secret: process.env.KTL_BOOTSTRAP_SECRET, username: "dept-admin", password: "department-admin-password-123"
    }) });
    assert.equal(setup.status, 201);
    const adminLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "dept-admin", password: "department-admin-password-123" }) });
    const adminCookie = cookieValue(adminLogin.cookie);
    assert.equal(adminLogin.status, 200);

    const employeeDepartment = await db.collection("departments").insertOne({ code: "TESTDEPT", name: "Test Department", codeNormalized: "testdept", nameNormalized: "test department", active: true });
    const outletResult = await db.collection("outlets").insertOne({
      code: "KAN-DEPT", name: "KTL Department Test Outlet", aliases: ["Dept Outlet Alias"],
      active: true, codeNormalized: "kan-dept", nameNormalized: "ktl department test outlet"
    });
    // Create the employee with a real password through the Admin-only account API.
    const createdEmployee = await call("/api/users", { method: "POST", body: JSON.stringify({
      username: "dept-exec", password: "department-exec-password-123", role: "Executive", departmentId: String(employeeDepartment.insertedId), designation: "Executive", outlets: ["Dept Outlet Alias"]
    }) }, adminCookie);
    assert.equal(createdEmployee.status, 201);
    const execLogin = await call("/api/auth/login", { method: "POST", body: JSON.stringify({
      username: "dept-exec", password: "department-exec-password-123"
    }) });
    const execCookie = cookieValue(execLogin.cookie);

    await t.test("department master is Admin-managed, validated and immutable by code", async () => {
      assert.equal((await call("/api/departments")).status, 401);
      const created = await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "ACCOUNT", name: "Account", description: "Accounts department"
      }) }, adminCookie);
      assert.equal(created.status, 201);
      assert.equal((await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "X".repeat(41), name: "Too Long Code"
      }) }, adminCookie)).status, 400);
      assert.equal((await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "LONGNAME", name: "N".repeat(121)
      }) }, adminCookie)).status, 400);
      assert.equal((await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "LONGDESC", name: "Long Description", description: "D".repeat(501)
      }) }, adminCookie)).status, 400);
      assert.equal((await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "ACCOUNT", name: "Duplicate"
      }) }, adminCookie)).status, 409);
      assert.equal((await call("/api/departments/" + created.body._id, {
        method: "PATCH", body: JSON.stringify({ code: "FINANCE" })
      }, adminCookie)).status, 400);
      assert.equal((await call("/api/departments", { method: "POST", body: JSON.stringify({
        code: "HR", name: "Human Resources"
      }) }, execCookie)).status, 403);
      assert.equal((await call("/api/departments")).status, 401);
      assert.equal((await call("/api/departments", {}, execCookie)).status, 200);
    });

    await t.test("outlet mapping is scoped and rejects stale relationship versions", async () => {
      const department = await db.collection("departments").findOne({ code: "ACCOUNT" });
      const path = "/api/outlets/" + String(outletResult.insertedId) + "/departments";
      assert.equal((await call(path, { method: "GET" }, execCookie)).status, 200);
      const updated = await call(path, { method: "PUT", body: JSON.stringify({
        departmentIds: [String(department._id)], expectedVersion: 0
      }) }, adminCookie);
      assert.equal(updated.status, 200);
      assert.equal(updated.body.version, 1);
      assert.equal((await call(path, { method: "PUT", body: JSON.stringify({
        departmentIds: [], expectedVersion: 0
      }) }, adminCookie)).status, 409);
      const visible = await call(path, {}, execCookie);
      assert.equal(visible.status, 200);
      assert.equal(visible.body.departments.length, 1);
      assert.equal(visible.body.departments[0].code, "ACCOUNT");
      const forbidden = await call("/api/outlets/" + String(new (require("mongodb").ObjectId)()) + "/departments", {}, execCookie);
      assert.equal(forbidden.status, 404);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.db(dbName).dropDatabase().catch(() => {});
    await client.close();
    if (previousSecret === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previousSecret;
  }
});
