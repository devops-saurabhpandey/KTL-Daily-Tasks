const crypto = require("node:crypto");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_NAME = "ktl_session";
const scrypt = (password, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve(key));
});
const hashToken = value => crypto.createHash("sha256").update(value).digest("hex");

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
function createAuth({ app, db }) {
  const users = db.collection("users");
  const sessions = db.collection("sessions");
  const attempts = new Map();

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
      const password = String(req.body.password || "");
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) return res.status(400).json({ error: "Username must be 3–40 characters (letters, numbers, dot, underscore or hyphen)." });
      if (password.length < 12 || password.length > 128) return res.status(400).json({ error: "Password must be 12–128 characters." });
      const salt = crypto.randomBytes(16);
      const passwordHash = await scrypt(password, salt);
      await users.insertOne({ username, passwordHash: passwordHash.toString("hex"), salt: salt.toString("hex"), role: "Admin", active: true, createdAt: new Date() });
      res.status(201).json({ success: true, message: "Admin created. Sign in to continue." });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ error: "Username is already in use." });
      res.status(500).json({ error: "Unable to complete initial setup." });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const ip = req.ip || "unknown";
    const now = Date.now();
    const state = attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
    if (now > state.until) { state.count = 0; state.until = now + 15 * 60 * 1000; }
    if (state.count >= 10) return res.status(429).json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
    state.count += 1; attempts.set(ip, state);
    try {
      const username = String(req.body.username || "").trim().toLowerCase();
      const password = String(req.body.password || "");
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
      res.json({ success: true, user: { username: user.username, role: user.role } });
    } catch { res.status(500).json({ error: "Unable to sign in." }); }
  });

  async function resolveSession(req) {
    const token = cookies(req)[COOKIE_NAME];
    if (!token) return null;
    const session = await sessions.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
    if (!session) return null;
    const user = await users.findOne({ _id: session.userId, active: true }, { projection: { username: 1, role: 1 } });
    return user ? { user, session } : null;
  }

  app.get("/api/auth/me", async (req, res) => {
    try {
      const current = await resolveSession(req);
      if (!current) return res.status(401).json({ error: "Authentication required." });
      res.json({ user: { username: current.user.username, role: current.user.role } });
    } catch { res.status(500).json({ error: "Unable to check session." }); }
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const token = cookies(req)[COOKIE_NAME];
      if (token) await sessions.deleteOne({ tokenHash: hashToken(token) });
      clearSessionCookie(res);
      res.json({ success: true });
    } catch { res.status(500).json({ error: "Unable to sign out." }); }
  });

  return async function requireAuth(req, res, next) {
    try {
      const current = await resolveSession(req);
      if (!current) return res.status(401).json({ error: "Authentication required." });
      req.user = current.user;
      next();
    } catch { res.status(500).json({ error: "Unable to verify session." }); }
  };
}
module.exports = { createAuth };
