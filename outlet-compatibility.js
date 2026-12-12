function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}
function normalize(value) {
  return clean(value).toLocaleLowerCase("en");
}

async function resolveOutletInput(db, value, legacyOutlets = [], options = {}) {
  const input = clean(value);
  if (!input) return null;
  const normalized = normalize(input);
  const record = await db.collection("outlets").findOne({
    $or: [
      { nameNormalized: normalized },
      { codeNormalized: normalized },
      { aliases: input }
    ]
  });
  if (record) {
    if (record.active === false && !options.allowInactive) return null;
    return { ...record, legacy: false };
  }
  if (legacyOutlets.includes(input)) {
    return { name: input, aliases: [], active: true, supportedDivisions: [], legacy: true };
  }
  return null;
}

function hasOutletAccess(user, outlet, requestedValue) {
  if (!user || !outlet) return false;
  if (user.role === "Admin") return true;
  const assigned = Array.isArray(user.outlets) ? user.outlets : [];
  const accepted = [outlet.name, outlet.code, ...(Array.isArray(outlet.aliases) ? outlet.aliases : []), requestedValue].filter(Boolean);
  return assigned.some(value => accepted.includes(value));
}

async function outletScopeFilter(db, user, legacyOutlets = [], field = "outlet") {
  if (user && user.role === "Admin") return null;
  const assigned = user && Array.isArray(user.outlets) ? user.outlets : [];
  const values = new Set(assigned);
  if (assigned.length) {
    const matches = await db.collection("outlets").find({
      $or: [
        { name: { $in: assigned } },
        { nameNormalized: { $in: assigned.map(normalize) } },
        { codeNormalized: { $in: assigned.map(normalize) } },
        { aliases: { $in: assigned } }
      ]
    }, { projection: { name: 1, code: 1, aliases: 1 } }).limit(200).toArray();
    for (const outlet of matches) {
      if (outlet.name) values.add(outlet.name);
      if (outlet.code) values.add(outlet.code);
      for (const alias of outlet.aliases || []) values.add(alias);
    }
  }
  return { [field]: { $in: [...values] } };
}

async function normalizeAssignedOutlets(db, assigned, legacyOutlets = []) {
  if (!Array.isArray(assigned)) return null;
  const canonical = [];
  for (const value of assigned) {
    const outlet = await resolveOutletInput(db, value, legacyOutlets);
    if (!outlet) return null;
    canonical.push(outlet.name);
  }
  if (new Set(canonical).size !== canonical.length) return null;
  return canonical;
}

module.exports = { resolveOutletInput, hasOutletAccess, outletScopeFilter, normalizeAssignedOutlets };
