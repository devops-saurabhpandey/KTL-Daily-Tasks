const WRITE_ROLES = Object.freeze(["Admin", "Manager", "Executive"]);
function canAccessOutlet(user, outlet) {
  if (!user || !outlet) return false;
  return user.role === "Admin" || (Array.isArray(user.outlets) && user.outlets.includes(outlet));
}
function taskOutletFilter(user) {
  return user && user.role === "Admin" ? null : { outlet: { $in: user && Array.isArray(user.outlets) ? user.outlets : [] } };
}
function canModifyTasks(user) {
  return Boolean(user && WRITE_ROLES.includes(user.role));
}
module.exports = { WRITE_ROLES, canAccessOutlet, taskOutletFilter, canModifyTasks };
