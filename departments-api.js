const { ObjectId } = require("mongodb");

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}
function isBoundedString(value, max) {
  return typeof value === "string" && value.trim().length <= max;
}
function normalize(value) {
  return clean(value, 120).toLocaleLowerCase("en");
}
function registerDepartmentRoutes({ app, db, auth }) {
  const departments = db.collection("departments");
  const outlets = db.collection("outlets");
  const relationships = db.collection("outlet_departments");
  const audit = db.collection("audit_logs");

  async function recordAudit(req, action, entityType, entityId, metadata) {
    try {
      await audit.insertOne({
        actorId: String(req.user._id), actorUsername: req.user.username, actorRole: req.user.role,
        action, entityType, entityId: String(entityId), metadata, ip: req.ip || "", createdAt: new Date()
      });
    } catch (error) {
      console.error("Organization audit write failed:", action, error.message);
    }
  }

  app.get("/api/departments", auth.requireAuth, async (req, res) => {
    try {
      const filter = req.user.role === "Admin" && req.query.includeInactive === "true" ? {} : { active: true };
      const rows = await departments.find(filter, {
        projection: { code: 1, name: 1, description: 1, active: 1, createdAt: 1, updatedAt: 1 }
      }).sort({ name: 1 }).limit(200).toArray();
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Unable to load departments." });
    }
  });

  app.post("/api/departments", auth.requireAuth, auth.requireRole("Admin"), async (req, res) => {
    try {
      const allowed = ["code", "name", "description"];
      if (Object.keys(req.body || {}).some(key => !allowed.includes(key))) return res.status(400).json({ error: "Unsupported department field." });
      if (!isBoundedString(req.body.code, 40) || !isBoundedString(req.body.name, 120) ||
          (req.body.description !== undefined && !isBoundedString(req.body.description, 500))) {
        return res.status(400).json({ error: "Department code, name or description exceeds its allowed length or has an invalid type." });
      }
      const code = clean(req.body.code).toUpperCase();
      const name = clean(req.body.name);
      const description = req.body.description === undefined ? "" : clean(req.body.description);
      if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) return res.status(400).json({ error: "Department code must be 2–40 uppercase letters, numbers or underscores." });
      if (!name) return res.status(400).json({ error: "Department name is required." });
      const now = new Date();
      const record = {
        code, codeNormalized: normalize(code), name, nameNormalized: normalize(name),
        description, active: true, createdBy: String(req.user._id), updatedBy: String(req.user._id),
        createdAt: now, updatedAt: now
      };
      const result = await departments.insertOne(record);
      await recordAudit(req, "department_created", "department", result.insertedId, { code, name });
      res.status(201).json({ ...record, _id: result.insertedId });
    } catch (error) {
      if (error && error.code === 11000) return res.status(409).json({ error: "Department code or name already exists." });
      res.status(500).json({ error: "Unable to create department." });
    }
  });

  app.patch("/api/departments/:id", auth.requireAuth, auth.requireRole("Admin"), async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid department ID." });
      const allowed = ["name", "description", "active"];
      if (Object.keys(req.body || {}).some(key => !allowed.includes(key))) return res.status(400).json({ error: "Unsupported department field. Department codes are immutable." });
      const _id = new ObjectId(req.params.id);
      const existing = await departments.findOne({ _id });
      if (!existing) return res.status(404).json({ error: "Department not found." });
      const update = {};
      if (req.body.name !== undefined) {
        if (!isBoundedString(req.body.name, 120)) return res.status(400).json({ error: "Department name must be a string of at most 120 characters." });
        update.name = clean(req.body.name);
        if (!update.name) return res.status(400).json({ error: "Department name is required." });
        update.nameNormalized = normalize(update.name);
      }
      if (req.body.description !== undefined) {
        if (!isBoundedString(req.body.description, 500)) return res.status(400).json({ error: "Department description must be a string of at most 500 characters." });
        update.description = clean(req.body.description);
      }
      if (req.body.active !== undefined) {
        if (typeof req.body.active !== "boolean") return res.status(400).json({ error: "Active must be true or false." });
        update.active = req.body.active;
      }
      if (!Object.keys(update).length) return res.status(400).json({ error: "No supported department changes supplied." });
      update.updatedBy = String(req.user._id);
      update.updatedAt = new Date();
      await departments.updateOne({ _id }, { $set: update });
      await recordAudit(req, "department_updated", "department", _id, { changedFields: Object.keys(update).filter(key => !["updatedBy", "updatedAt"].includes(key)) });
      res.json({ ...existing, ...update, _id });
    } catch (error) {
      if (error && error.code === 11000) return res.status(409).json({ error: "Department name already exists." });
      res.status(500).json({ error: "Unable to update department." });
    }
  });

  app.get("/api/outlets/:id/departments", auth.requireAuth, async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid outlet ID." });
      const outletId = new ObjectId(req.params.id);
      const outlet = await outlets.findOne({ _id: outletId });
      if (!outlet) return res.status(404).json({ error: "Outlet not found." });
      if (req.user.role !== "Admin") {
        const assigned = Array.isArray(req.user.outlets) ? req.user.outlets : [];
        const accepted = [outlet.name, outlet.code, ...(outlet.aliases || [])];
        if (!assigned.some(value => accepted.includes(value))) return res.status(403).json({ error: "You do not have access to this outlet." });
        if (outlet.active === false) return res.status(404).json({ error: "Outlet not found." });
      }
      const relation = await relationships.findOne({ outletId });
      const ids = relation && Array.isArray(relation.departmentIds) ? relation.departmentIds : [];
      const rows = ids.length ? await departments.find({ _id: { $in: ids }, active: true }, {
        projection: { code: 1, name: 1, description: 1, active: 1 }
      }).sort({ name: 1 }).toArray() : [];
      res.json({ outletId: String(outletId), version: relation ? relation.version : 0, departments: rows });
    } catch {
      res.status(500).json({ error: "Unable to load outlet departments." });
    }
  });

  app.put("/api/outlets/:id/departments", auth.requireAuth, auth.requireRole("Admin"), async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid outlet ID." });
      if (Object.keys(req.body || {}).some(key => !["departmentIds", "expectedVersion"].includes(key))) return res.status(400).json({ error: "Unsupported relationship field." });
      const outletId = new ObjectId(req.params.id);
      const outlet = await outlets.findOne({ _id: outletId, active: true });
      if (!outlet) return res.status(404).json({ error: "Active outlet not found." });
      const { departmentIds, expectedVersion } = req.body || {};
      if (!Array.isArray(departmentIds) || departmentIds.length > 100 || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
        return res.status(400).json({ error: "Provide departmentIds and a non-negative expectedVersion." });
      }
      const parsed = departmentIds.map(id => ObjectId.isValid(id) ? new ObjectId(id) : null);
      if (parsed.some(id => !id) || new Set(parsed.map(String)).size !== parsed.length) return res.status(400).json({ error: "Department IDs must be valid and unique." });
      const activeCount = parsed.length ? await departments.countDocuments({ _id: { $in: parsed }, active: true }) : 0;
      if (activeCount !== parsed.length) return res.status(400).json({ error: "Every department must exist and be active." });
      const current = await relationships.findOne({ outletId });
      const currentVersion = current ? current.version : 0;
      if (currentVersion !== expectedVersion) return res.status(409).json({ error: "Relationship set changed. Reload and retry with the latest version." });
      const nextVersion = currentVersion + 1;
      if (current) {
        const changed = await relationships.updateOne(
          { _id: current._id, version: expectedVersion },
          { $set: { departmentIds: parsed, version: nextVersion, updatedBy: String(req.user._id), updatedAt: new Date() } }
        );
        if (!changed.modifiedCount) return res.status(409).json({ error: "Relationship set changed. Reload and retry." });
      } else {
        try {
          await relationships.insertOne({ outletId, departmentIds: parsed, version: nextVersion, createdBy: String(req.user._id), updatedBy: String(req.user._id), createdAt: new Date(), updatedAt: new Date() });
        } catch (error) {
          if (error && error.code === 11000) return res.status(409).json({ error: "Relationship set was created concurrently. Reload and retry." });
          throw error;
        }
      }
      await recordAudit(req, "outlet_departments_replaced", "outlet", outletId, { departmentIds: parsed.map(String), version: nextVersion });
      res.json({ outletId: String(outletId), departmentIds: parsed.map(String), version: nextVersion });
    } catch {
      res.status(500).json({ error: "Unable to update outlet departments." });
    }
  });
}

module.exports = { registerDepartmentRoutes };
