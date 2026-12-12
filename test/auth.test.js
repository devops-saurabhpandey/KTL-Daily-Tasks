const test = require("node:test");
const assert = require("node:assert/strict");
const { createAuth, ROLES } = require("../auth");
const { canAccessOutlet, taskOutletFilter, canModifyTasks } = require("../access-control");

function harness(userCollectionOverrides = {}) {
  const routes = { get: {}, post: {}, patch: {} };
  const app = {
    use() {},
    get(path, ...handlers) { routes.get[path] = handlers; },
    post(path, ...handlers) { routes.post[path] = handlers; },
    patch(path, ...handlers) { routes.patch[path] = handlers; }
  };
  const emptyCollection = {
    findOne: async () => null,
    insertOne: async () => ({ insertedId: "new-id" }),
    find: () => ({ sort: () => ({ toArray: async () => [] }) }),
    updateOne: async () => ({ modifiedCount: 1 }),
    deleteOne: async () => ({ deletedCount: 1 }),
    deleteMany: async () => ({ deletedCount: 0 }),
    countDocuments: async () => 1
  };
  const db = { collection: name => name === "users" ? { ...emptyCollection, ...userCollectionOverrides } : { ...emptyCollection } };
  return { routes, auth: createAuth({ app, db, outlets: ["Ramadevi", "Chunniganj"] }) };
}
function response() {
  return { code: 200, payload: null, status(code) { this.code = code; return this; }, json(payload) { this.payload = payload; return this; } };
}

test("supported roles are explicit", () => {
  assert.deepEqual(ROLES, ["Admin", "Manager", "Executive", "Auditor"]);
});

test("role middleware rejects missing identity", () => {
  const { auth } = harness();
  const res = response();
  auth.requireRole("Admin")({}, res, () => assert.fail("next must not run"));
  assert.equal(res.code, 401);
});

test("role middleware rejects an Executive from Admin-only actions", () => {
  const { auth } = harness();
  const res = response();
  auth.requireRole("Admin")({ user: { role: "Executive" } }, res, () => assert.fail("next must not run"));
  assert.equal(res.code, 403);
});

test("role middleware permits Admin", () => {
  const { auth } = harness();
  const res = response();
  let called = false;
  auth.requireRole("Admin")({ user: { role: "Admin" } }, res, () => { called = true; });
  assert.equal(called, true);
});

test("first-admin bootstrap stores a fixed singleton ID and never returns password material", async () => {
  const inserted = [];
  let existing = null;
  const { routes } = harness({
    findOne: async () => existing,
    insertOne: async doc => { inserted.push(doc); existing = doc; return { insertedId: doc._id }; }
  });
  const previous = process.env.KTL_BOOTSTRAP_SECRET;
  process.env.KTL_BOOTSTRAP_SECRET = "test-bootstrap-secret-32-characters-min";
  try {
    const req = { body: { secret: process.env.KTL_BOOTSTRAP_SECRET, username: "ktladmin", password: "long-test-password-123" } };
    const res = response();
    await routes.post["/api/auth/bootstrap"][0](req, res);
    assert.equal(res.code, 201);
    assert.equal(inserted[0]._id, "initial-admin");
    assert.equal(inserted[0].role, "Admin");
    assert.equal(typeof inserted[0].passwordHash, "string");
    assert.equal(inserted[0].passwordHash.includes("long-test-password-123"), false);
    assert.equal(res.payload.success, true);
  } finally {
    if (previous === undefined) delete process.env.KTL_BOOTSTRAP_SECRET;
    else process.env.KTL_BOOTSTRAP_SECRET = previous;
  }
});

test("Admin can access every outlet", () => {
  assert.equal(canAccessOutlet({ role: "Admin", outlets: [] }, "Ramadevi"), true);
});
test("employee outlet access is restricted to assigned outlets", () => {
  const manager = { role: "Manager", outlets: ["Ramadevi"] };
  assert.equal(canAccessOutlet(manager, "Ramadevi"), true);
  assert.equal(canAccessOutlet(manager, "Chunniganj"), false);
});
test("Auditor can read but cannot modify tasks", () => {
  const auditor = { role: "Auditor", outlets: ["Kannauj"] };
  assert.deepEqual(taskOutletFilter(auditor), { outlet: { $in: ["Kannauj"] } });
  assert.equal(canModifyTasks(auditor), false);
});
test("Manager and Executive can modify tasks, Admin is unrestricted", () => {
  for (const role of ["Admin", "Manager", "Executive"]) assert.equal(canModifyTasks({ role }), true);
  assert.equal(taskOutletFilter({ role: "Admin" }), null);
});

test("audit history route is registered behind authentication and Admin role checks", () => {
  const { routes } = harness();
  const handlers = routes.get["/api/audit-logs"];
  assert.equal(handlers.length, 3);
  const res = response();
  handlers[1]({ user: { role: "Auditor" } }, res, () => assert.fail("Auditor must not reach audit history"));
  assert.equal(res.code, 403);
});
