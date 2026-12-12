const test = require("node:test");
const assert = require("node:assert/strict");
const {
  resolveOutletInput,
  hasOutletAccess,
  outletScopeFilter,
  normalizeAssignedOutlets
} = require("../outlet-compatibility");

function fakeDb(records) {
  return {
    collection(name) {
      assert.equal(name, "outlets");
      return {
        async findOne(query) {
          return records.find(record =>
            (query.$or || []).some(condition =>
              (condition.nameNormalized && record.nameNormalized === condition.nameNormalized) ||
              (condition.codeNormalized && record.codeNormalized === condition.codeNormalized) ||
              (condition.aliases && record.aliases.includes(condition.aliases))
            )
          ) || null;
        },
        find(query) {
          let rows = records.filter(record => (query.$or || []).some(condition =>
            (condition.name && condition.name.$in.some(value => record.name === value)) ||
            (condition.nameNormalized && condition.nameNormalized.$in.includes(record.nameNormalized)) ||
            (condition.codeNormalized && condition.codeNormalized.$in.includes(record.codeNormalized)) ||
            (condition.aliases && condition.aliases.$in.some(value => record.aliases.includes(value)))
          ));
          return {
            limit() { return this; },
            async toArray() { return rows; }
          };
        }
      };
    }
  };
}

test("Outlet Master resolver supports canonical name, code and legacy aliases without migration", async () => {
  const db = fakeDb([{
    name: "Ramadevi Main",
    nameNormalized: "ramadevi main",
    code: "KAN-RAM",
    codeNormalized: "kan-ram",
    aliases: ["Ramadevi"],
    supportedDivisions: ["RTO", "Arena"],
    active: true
  }]);
  const byAlias = await resolveOutletInput(db, "Ramadevi", ["Ramadevi", "Chunniganj"]);
  assert.equal(byAlias.name, "Ramadevi Main");
  assert.equal(byAlias.legacy, false);
  assert.equal((await resolveOutletInput(db, "KAN-RAM", [])).name, "Ramadevi Main");
  assert.equal((await resolveOutletInput(db, "Chunniganj", ["Chunniganj"])).legacy, true);
  assert.equal(await resolveOutletInput(db, "Unknown", ["Ramadevi"]), null);
});

test("inactive master outlets cannot receive new work but existing records can still be resolved for access checks", async () => {
  const db = fakeDb([{
    name: "Closed Outlet", nameNormalized: "closed outlet", code: "KAN-CLO",
    codeNormalized: "kan-clo", aliases: ["Old Branch"], supportedDivisions: ["RTO"], active: false
  }]);
  assert.equal(await resolveOutletInput(db, "Closed Outlet", []), null);
  const existing = await resolveOutletInput(db, "Old Branch", [], { allowInactive: true });
  assert.equal(existing.active, false);
  assert.equal(hasOutletAccess({ role: "Manager", outlets: ["Old Branch"] }, existing, "Old Branch"), true);
});

test("outlet access and list filters expand assigned legacy aliases to canonical names", async () => {
  const db = fakeDb([{
    name: "Ramadevi Main", nameNormalized: "ramadevi main", code: "KAN-RAM",
    codeNormalized: "kan-ram", aliases: ["Ramadevi"], active: true
  }]);
  const user = { role: "Manager", outlets: ["Ramadevi"] };
  const filter = await outletScopeFilter(db, user, ["Ramadevi"]);
  assert.deepEqual(filter.outlet.$in.sort(), ["KAN-RAM", "Ramadevi", "Ramadevi Main"].sort());
  assert.equal(hasOutletAccess(user, await resolveOutletInput(db, "KAN-RAM"), "KAN-RAM"), true);
});

test("new employee assignments normalize to canonical outlet names and reject duplicate aliases", async () => {
  const db = fakeDb([{
    name: "Ramadevi Main", nameNormalized: "ramadevi main", code: "KAN-RAM",
    codeNormalized: "kan-ram", aliases: ["Ramadevi"], active: true
  }]);
  assert.deepEqual(await normalizeAssignedOutlets(db, ["KAN-RAM"], []), ["Ramadevi Main"]);
  assert.equal(await normalizeAssignedOutlets(db, ["Ramadevi", "Ramadevi Main"], []), null);
  assert.equal(await normalizeAssignedOutlets(db, ["Missing"], []), null);
});
