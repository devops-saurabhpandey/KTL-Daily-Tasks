const crypto = require("node:crypto");
const { ObjectId } = require("mongodb");
const { normalizeAssignedOutlets } = require("./outlet-compatibility");
const { hasAccountFullAccess } = require("./account-access");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_NAME = "ktl_session";
const ROLES = ["Admin", "Manager", "Executive", "Auditor"];
const scrypt = (password, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve(key));
});
const hashToken = value => crypto.createHash("sha256").update(value).digest("hex");
const validUsername = value => /^[a-z0-9._-]{3,40}$/.test(value);
const validPassword = value => typeof value === "string" && value.length >= 12 && value.length <= 128;
const publicUser = user => ({
  id: String(user._id), username: user.username, role: user.role,
  departmentId: user.departmentId ? String(user.departmentId) : null,
  designation: user.designation || null,
  caVerificationStatus: user.caVerification && user.caVerification.status === "verified" ? "verified" : "not_verified",
  outlets: Array.isArray(user.outlets) ? user.outlets : [], active: user.active !== false
});

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || "").split(";").map(part => {
    const i = part.indexOf("=");
    return i < 0 ? ["", ""] : [part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim())];
  }).filter(([key]) => key));
}
function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure}`);
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}
function createAuth({ app, db, outlets }) {
  const users = db.collection("users");
  const sessions = db.collection("sessions");
  const auditLogs = db.collection("audit_logs");
  const attempts = new Map();
  async function recordAudit(actor, action, entityType, entityId, metadata = {}, ip = "") {
    try {
      await auditLogs.insertOne({ actorId: actor && actor._id ? String(actor._id) : null, actorUsername: actor && actor.username ? actor.username : "system", actorRole: actor && actor.role ? actor.role : "system", action, entityType, entityId: entityId ? String(entityId) : null, metadata, ip, createdAt: new Date() });
    } catch { console.error("Audit log write failed for action:", action); }
  }

  app.get("/api/auth/status", async (req, res) => {
    try { res.json({ configured: Boolean(await users.findOne({}, { projection: { _id: 1 } })) }); }
    catch { res.status(503).json({ error: "Authentication service unavailable." }); }
  });

  app.post("/api/auth/bootstrap", async (req, res) => {
    try {
      const configuredSecret = process.env.KTL_BOOTSTRAP_SECRET;
      if (!configuredSecret || configuredSecret.length < 32) return res.status(503).json({ error: "Set a strong KTL_BOOTSTRAP_SECRET (at least 32 characters) before first-time setup." });
      const supplied = typeof req.body.secret === "string" ? req.body.secret : "";
      const expected = Buffer.from(configuredSecret);
      const actual = Buffer.from(supplied);
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return res.status(403).json({ error: "Invalid bootstrap secret." });
      if (await users.findOne({}, { projection: { _id: 1 } })) return res.status(409).json({ error: "Admin account is already configured." });
      const username = String(req.body.username || "").trim().toLowerCase();
      const password = req.body.password;
      if (!validUsername(username)) return res.status(400).json({ error: "Username must be 3–40 characters (letters, numbers, dot, underscore or hyphen)." });
      if (!validPassword(password)) return res.status(400).json({ error: "Password must be 12–128 characters." });
      const salt = crypto.randomBytes(16);
      const passwordHash = await scrypt(password, salt);
      await users.insertOne({ _id: "initial-admin", username, passwordHash: passwordHash.toString("hex"), salt: salt.toString("hex"), role: "Admin", outlets: [], active: true, createdAt: new Date(), updatedAt: new Date() });
      res.status(201).json({ success: true, message: "Admin created. Sign in to continue." });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ error: "Admin account is already configured or username is in use." });
      res.status(500).json({ error: "Unable to complete initial setup." });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const ip = req.ip || "unknown";
    const now = Date.now();
    const state = attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
    if (now > state.until) { state.count = 0; state.until = now + 15 * 60 * 1000; }
    if (state.count >= 10) return res.status(429).json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
    state.count += 1;
    if (attempts.size > 5000) for (const [key, value] of attempts) if (now > value.until) attempts.delete(key);
    attempts.set(ip, state);
    try {
      const username = String(req.body.username || "").trim().toLowerCase();
      const password = typeof req.body.password === "string" ? req.body.password : "";
      const user = await users.findOne({ username, active: true });
      let valid = false;
      if (user && user.salt && user.passwordHash) {
        const candidate = await scrypt(password, Buffer.from(user.salt, "hex"));
        const stored = Buffer.from(user.passwordHash, "hex");
        valid = stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
      }
      if (!valid) return res.status(401).json({ error: "Invalid username or password." });
      attempts.delete(ip);
      const token = crypto.randomBytes(32).toString("base64url");
      await sessions.insertOne({ tokenHash: hashToken(token), userId: user._id, expiresAt: new Date(now + SESSION_TTL_MS), createdAt: new Date(now) });
      setSessionCookie(res, token);
      await recordAudit(user, "login", "session", null, {}, ip);
      res.json({ success: true, user: publicUser(user) });
    } catch { res.status(500).json({ error: "Unable to sign in." }); }
  });

  async function resolveSession(req) {
    const token = cookies(req)[COOKIE_NAME];
    if (!token) return null;
    const session = await sessions.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
    if (!session) return null;
    const user = await users.findOne({ _id: session.userId, active: true });
    return user ? { user, session } : null;
  }

  app.get("/api/auth/me", async (req, res) => {
    try {
      const current = await resolveSession(req);
      if (!current) return res.status(401).json({ error: "Authentication required." });
      res.json({ user: publicUser(current.user) });
    } catch { res.status(500).json({ error: "Unable to check session." }); }
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const current = await resolveSession(req);
      const token = cookies(req)[COOKIE_NAME];
      if (token) await sessions.deleteOne({ tokenHash: hashToken(token) });
      if (current) await recordAudit(current.user, "logout", "session", current.session._id, {}, req.ip || "");
      clearSessionCookie(res);
      res.json({ success: true });
    } catch { res.status(500).json({ error: "Unable to sign out." }); }
  });

  async function requireAuth(req, res, next) {
    try {
      const current = await resolveSession(req);
      if (!current) return res.status(401).json({ error: "Authentication required." });
      req.user = current.user;
      next();
    } catch { res.status(500).json({ error: "Unable to verify session." }); }
  }
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user) return res.status(401).json({ error: "Authentication required." });
      if (!roles.includes(req.user.role)) return res.status(403).json({ error: "You do not have permission to perform this action." });
      next();
    };
  }
  async function requireAccountFullAccess(req, res, next) {
    try {
      const accountDepartment = await db.collection("departments").findOne({ code: "ACCOUNT", active: true });
      if (!accountDepartment) return res.status(503).json({ error: "Account department access policy is not configured." });
      if (!hasAccountFullAccess(req.user, accountDepartment._id)) return res.status(403).json({ error: "Full Account department access is restricted to a verified CA assigned to Account or the MD." });
      next();
    } catch { res.status(500).json({ error: "Unable to verify Account department access." }); }
  }

  app.get("/api/audit-logs", requireAuth, requireRole("Admin"), async (req, res) => {
    try {
      const rows = await auditLogs.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
      res.json(rows);
    } catch { res.status(500).json({ error: "Unable to load audit logs." }); }
  });

  app.get("/api/users", requireAuth, requireRole("Admin"), async (req, res) => {
    try {
      const rows = await users.find({}, { projection: { passwordHash: 0, salt: 0 } }).sort({ createdAt: -1 }).toArray();
      res.json(rows.map(publicUser));
    } catch { res.status(500).json({ error: "Unable to load employee accounts." }); }
  });

  app.post("/api/users", requireAuth, requireRole("Admin"), async (req, res) => {
    try {
      const username = String(req.body.username || "").trim().toLowerCase();
      const password = req.body.password;
      const role = req.body.role;
      const assigned = req.body.outlets;
      if (!validUsername(username)) return res.status(400).json({ error: "Username must be 3–40 characters." });
      if (!validPassword(password)) return res.status(400).json({ error: "Password must be 12–128 characters." });
      if (!ROLES.includes(role) || role === "Admin") return res.status(400).json({ error: "New employee role must be Manager, Executive or Auditor." });
      const departmentId = ObjectId.isValid(req.body.departmentId) ? new ObjectId(req.body.departmentId) : null;
      const designation = typeof req.body.designation === "string" ? req.body.designation.trim() : "";
      if (!departmentId || !designation || designation.length > 80) return res.status(400).json({ error: "Assign exactly one valid department and a designation." });
      const department = await db.collection("departments").findOne({ _id: departmentId, active: true });
      if (!department) return res.status(400).json({ error: "Choose an active department." });
      if (Object.prototype.hasOwnProperty.call(req.body, "caVerification")) return res.status(400).json({ error: "CA verification can only be recorded through the Admin verification endpoint." });
      const normalizedAssigned = await normalizeAssignedOutlets(db, assigned, outlets);
      if (!normalizedAssigned) return res.status(400).json({ error: "Choose active, valid, non-duplicate assigned outlets." });
      if (role !== "Admin" && normalizedAssigned.length === 0) return res.status(400).json({ error: "Assign at least one outlet." });
      const salt = crypto.randomBytes(16);
      const passwordHash = await scrypt(password, salt);
      const record = { username, passwordHash: passwordHash.toString("hex"), salt: salt.toString("hex"), role, departmentId, designation, caVerification: { status: "not_verified" }, outlets: normalizedAssigned, active: true, createdAt: new Date(), updatedAt: new Date() };
      const result = await users.insertOne(record);
      await recordAudit(req.user, "employee_created", "user", result.insertedId, { username, role, outlets: normalizedAssigned });
      res.status(201).json({ user: publicUser({ ...record, _id: result.insertedId }) });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ error: "Username is already in use." });
      res.status(500).json({ error: "Unable to create employee account." });
    }
  });

  app.post("/api/users/:id/ca-verification", requireAuth, requireRole("Admin"), async (req, res) => {
    try {
      const rawId = req.params.id;
      const id = rawId === "initial-admin" ? rawId : (ObjectId.isValid(rawId) ? new ObjectId(rawId) : null);
      if (!id) return res.status(400).json({ error: "Invalid employee ID." });
      const target = await users.findOne({ _id: id });
      if (!target) return res.status(404).json({ error: "Employee account not found." });
      if (target.designation !== "CA") return res.status(400).json({ error: "Only an employee with CA designation can be verified through this endpoint." });
      const status = req.body.status;
      if (!["verified", "revoked"].includes(status)) return res.status(400).json({ error: "Status must be verified or revoked." });
      const certificateReference = typeof req.body.certificateReference === "string" ? req.body.certificateReference.trim() : "";
      const reason = typeof req.body.reason === "string" ? req.body.reason.trim() : "";
      if (certificateReference.length > 120 || reason.length > 300 || (status === "verified" && !certificateReference) || (status === "revoked" && !reason)) return res.status(400).json({ error: "A certificate reference is required for verification; a reason is required when revoking verification." });
      const caVerification = {
        status, verifiedBy: String(req.user._id), verifiedAt: new Date(),
        certificateReference: status === "verified" ? certificateReference : "",
        reason
      };
      await users.updateOne({ _id: id }, { $set: { caVerification, updatedAt: new Date() } });
      await recordAudit(req.user, status === "verified" ? "ca_qualification_verified" : "ca_qualification_revoked", "user", id, { targetUsername: target.username, certificateReference, reason });
      const changed = await users.findOne({ _id: id });
      res.json({ user: publicUser(changed) });
    } catch { res.status(500).json({ error: "Unable to update CA verification status." }); }
  });

  app.patch("/api/users/:id", requireAuth, requireRole("Admin"), async (req, res) => {
    try {
      const rawId = req.params.id;
      const id = rawId === "initial-admin" ? rawId : (ObjectId.isValid(rawId) ? new ObjectId(rawId) : null);
      if (!id) return res.status(400).json({ error: "Invalid employee ID." });
      const target = await users.findOne({ _id: id });
      if (!target) return res.status(404).json({ error: "Employee account not found." });
      if (target.role === "Admin" && target.active !== false && ((req.body.active === false) || (req.body.role && req.body.role !== "Admin"))) {
        const activeAdmins = await users.countDocuments({ role: "Admin", active: true });
        if (activeAdmins <= 1) return res.status(400).json({ error: "At least one active Admin account must remain." });
      }
      if (String(req.user._id) === String(target._id) && (req.body.active === false || (req.body.role && req.body.role !== "Admin"))) return res.status(400).json({ error: "You cannot disable or demote your own administrator account." });
      const update = {};
      if (req.body.departmentId !== undefined) {
        if (!ObjectId.isValid(req.body.departmentId)) return res.status(400).json({ error: "Invalid department ID." });
        const departmentId = new ObjectId(req.body.departmentId);
        const department = await db.collection("departments").findOne({ _id: departmentId, active: true });
        if (!department) return res.status(400).json({ error: "Choose an active department." });
        update.departmentId = departmentId;
      }
      if (req.body.designation !== undefined) {
        if (typeof req.body.designation !== "string" || !req.body.designation.trim() || req.body.designation.trim().length > 80) return res.status(400).json({ error: "Designation must be a non-empty string up to 80 characters." });
        update.designation = req.body.designation.trim();
      }
      if (Object.prototype.hasOwnProperty.call(req.body, "caVerification")) return res.status(400).json({ error: "CA verification can only be recorded through the Admin verification endpoint." });
      if (req.body.role !== undefined) {
        if (!ROLES.includes(req.body.role)) return res.status(400).json({ error: "Invalid role." });
        update.role = req.body.role;
      }
      if (req.body.outlets !== undefined) {
        const normalizedAssigned = await normalizeAssignedOutlets(db, req.body.outlets, outlets);
        if (!normalizedAssigned) return res.status(400).json({ error: "Choose active, valid, non-duplicate assigned outlets." });
        if ((update.role || target.role) !== "Admin" && normalizedAssigned.length === 0) return res.status(400).json({ error: "Assign at least one outlet." });
        update.outlets = normalizedAssigned;
      }
      if (req.body.active !== undefined) {
        if (typeof req.body.active !== "boolean") return res.status(400).json({ error: "Active must be true or false." });
        update.active = req.body.active;
      }
      if (req.body.password !== undefined) {
        if (!validPassword(req.body.password)) return res.status(400).json({ error: "Password must be 12–128 characters." });
        const salt = crypto.randomBytes(16);
        update.salt = salt.toString("hex");
        update.passwordHash = (await scrypt(req.body.password, salt)).toString("hex");
      }
      if (!Object.keys(update).length) return res.status(400).json({ error: "No supported account changes supplied." });
      update.updatedAt = new Date();
      await users.updateOne({ _id: id }, { $set: update });
      if (update.active === false || update.passwordHash) await sessions.deleteMany({ userId: id });
      const changed = await users.findOne({ _id: id });
      const safeChanges = { ...update }; delete safeChanges.passwordHash; delete safeChanges.salt;
      await recordAudit(req.user, "employee_updated", "user", id, { targetUsername: target.username, changes: safeChanges });
      res.json({ user: publicUser(changed) });
    } catch { res.status(500).json({ error: "Unable to update employee account." }); }
  });

  return { requireAuth, requireRole, requireAccountFullAccess };
}
module.exports = { createAuth, ROLES };
