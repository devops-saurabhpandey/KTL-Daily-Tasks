const { ObjectId } = require("mongodb");

const DIVISIONS = Object.freeze(["Arena", "Nexa", "True Value", "Commercial", "Insurance", "Service Centre", "RTO"]);

function clean(value, max = 120) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function normalize(value) {
  return clean(value, 120).toLocaleLowerCase("en");
}
function validStringArray(value, allowed) {
  return Array.isArray(value) && value.length > 0 &&
    value.every(item => typeof item === "string" && allowed.includes(item)) &&
    new Set(value).size === value.length;
}

function registerOutletRoutes({ app, db, auth }) {
  const outlets = db.collection("outlets");
  const audit = db.collection("audit_logs");

  app.get("/api/outlets", auth.requireAuth, async (req, res) => {
    try {
      const filter = {};
      if (req.user.role !== "Admin") {
        filter.active = true;
        const assigned = Array.isArray(req.user.outlets) ? req.user.outlets : [];
        filter.$or = [
          { name: { $in: assigned } },
          { code: { $in: assigned } },
          { aliases: { $in: assigned } }
        ];
      } else if (req.query.includeInactive !== "true") {
        filter.active = true;
      }
      const rows = await outlets.find(filter, {
        projection: { code: 1, name: 1, aliases: 1, city: 1, state: 1, country: 1, supportedDivisions: 1, active: 1, createdAt: 1, updatedAt: 1 }
      }).sort({ name: 1 }).limit(200).toArray();
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Unable to load outlets." });
    }
  });

  app.post("/api/outlets", auth.requireAuth, auth.requireRole("Admin"), async (req, res) => {
    try {
      const code = clean(req.body.code, 40).toUpperCase();
      const name = clean(req.body.name);
      const city = clean(req.body.city, 100);
      const state = clean(req.body.state, 100);
      const country = clean(req.body.country, 80) || "India";
      const supportedDivisions = req.body.supportedDivisions;
      const aliases = req.body.aliases === undefined ? [] : req.body.aliases;
      if (!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code)) return res.status(400).json({ error: "Outlet code must be 3–40 letters, numbers or hyphens." });
      if (!name || !city || !state) return res.status(400).json({ error: "Outlet name, city and state are required." });
      if (!validStringArray(supportedDivisions, DIVISIONS)) return res.status(400).json({ error: "Choose one or more valid, non-duplicate supported divisions." });
      if (!Array.isArray(aliases) || aliases.length > 20 || aliases.some(alias => typeof alias !== "string" || !clean(alias, 120))) return res.status(400).json({ error: "Aliases must be a list of up to 20 non-empty names." });
      const now = new Date();
      const record = {
        code, codeNormalized: normalize(code), name, nameNormalized: normalize(name),
        aliases: [...new Set(aliases.map(alias => clean(alias, 120)))],
        city, state, country, supportedDivisions, active: true,
        createdBy: String(req.user._id), updatedBy: String(req.user._id),
        createdAt: now, updatedAt: now
      };
      const result = await outlets.insertOne(record);
      await audit.insertOne({
        actorId: String(req.user._id), actorUsername: req.user.username, actorRole: req.user.role,
        action: "outlet_created", entityType: "outlet", entityId: String(result.insertedId),
        metadata: { code, name, supportedDivisions }, ip: req.ip || "", createdAt: now
      });
      res.status(201).json({ ...record, _id: result.insertedId });
    } catch (error) {
      if (error && error.code === 11000) return res.status(409).json({ error: "Outlet code or name already exists." });
      res.status(500).json({ error: "Unable to create outlet." });
    }
  });

  app.patch("/api/outlets/:id", auth.requireAuth, auth.requireRole("Admin"), async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid outlet ID." });
      const _id = new ObjectId(req.params.id);
      const existing = await outlets.findOne({ _id });
      if (!existing) return res.status(404).json({ error: "Outlet not found." });
      const update = {};
      if (req.body.name !== undefined) {
        update.name = clean(req.body.name);
        if (!update.name) return res.status(400).json({ error: "Outlet name is required." });
        update.nameNormalized = normalize(update.name);
      }
      for (const key of ["city", "state", "country"]) {
        if (req.body[key] !== undefined) {
          update[key] = clean(req.body[key], 100);
          if (!update[key]) return res.status(400).json({ error: key + " is required." });
        }
      }
      if (req.body.supportedDivisions !== undefined) {
        if (!validStringArray(req.body.supportedDivisions, DIVISIONS)) return res.status(400).json({ error: "Choose one or more valid, non-duplicate supported divisions." });
        update.supportedDivisions = req.body.supportedDivisions;
      }
      if (req.body.active !== undefined) {
        if (typeof req.body.active !== "boolean") return res.status(400).json({ error: "Active must be true or false." });
        update.active = req.body.active;
      }
      if (Object.keys(update).length === 0) return res.status(400).json({ error: "No supported outlet fields were provided." });
      update.updatedBy = String(req.user._id);
      update.updatedAt = new Date();
      await outlets.updateOne({ _id }, { $set: update });
      await audit.insertOne({
        actorId: String(req.user._id), actorUsername: req.user.username, actorRole: req.user.role,
        action: "outlet_updated", entityType: "outlet", entityId: String(_id),
        metadata: { changedFields: Object.keys(update).filter(key => !["updatedBy", "updatedAt"].includes(key)), active: update.active ?? existing.active },
        ip: req.ip || "", createdAt: update.updatedAt
      });
      res.json({ ...existing, ...update, _id });
    } catch (error) {
      if (error && error.code === 11000) return res.status(409).json({ error: "Outlet name already exists." });
      res.status(500).json({ error: "Unable to update outlet." });
    }
  });
}

module.exports = { DIVISIONS, registerOutletRoutes };
