function hasAccountFullAccess(user, accountDepartmentId) {
  if (!user || !accountDepartmentId) return false;
  if (user.designation === "MD") return true;
  return user.designation === "CA" &&
    String(user.departmentId || "") === String(accountDepartmentId);
}
module.exports = { hasAccountFullAccess };
