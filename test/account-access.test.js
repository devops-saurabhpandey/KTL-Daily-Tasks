const test = require("node:test");
const assert = require("node:assert/strict");
const { hasAccountFullAccess } = require("../account-access");

const accountId = "64a000000000000000000001";
const otherId = "64a000000000000000000002";

test("verified CA assigned to Account receives full Account access", () => {
  assert.equal(hasAccountFullAccess({ designation: "CA", departmentId: accountId, caVerification: { status: "verified" } }, accountId), true);
});
test("CA without verification or assigned to another department is denied", () => {
  assert.equal(hasAccountFullAccess({ designation: "CA", departmentId: accountId, caVerification: { status: "not_verified" } }, accountId), false);
  assert.equal(hasAccountFullAccess({ designation: "CA", departmentId: otherId, caVerification: { status: "verified" } }, accountId), false);
});
test("MD receives full Account access independent of security role or department", () => {
  assert.equal(hasAccountFullAccess({ designation: "MD", role: "Auditor", departmentId: otherId }, accountId), true);
});
test("Admin role, AVP, Director, GM and Department Head do not receive full Account access by inference", () => {
  for (const user of [
    { role: "Admin", designation: "Admin", departmentId: accountId },
    { role: "Admin", designation: "AVP", departmentId: accountId },
    { designation: "Director", departmentId: accountId },
    { designation: "GM", departmentId: accountId },
    { designation: "Department Head", departmentId: accountId }
  ]) assert.equal(hasAccountFullAccess(user, accountId), false);
});
test("other Account employees do not receive full access", () => {
  assert.equal(hasAccountFullAccess({ designation: "Accountant", departmentId: accountId }, accountId), false);
});
