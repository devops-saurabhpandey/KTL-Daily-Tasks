const { ObjectId } = require("mongodb");
const { resolveOutletInput, hasOutletAccess, outletScopeFilter } = require("./outlet-compatibility");

const DIVISIONS = Object.freeze(["Arena", "Nexa", "True Value", "Commercial", "Insurance", "Service Centre", "RTO", "Other"]);
const STATUSES = Object.freeze(["Lead", "Customer", "Inactive", "New Lead", "Follow-up", "Converted", "Lost"]);

function clean(value, max = 160) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function registerCustomerRoutes({ app, db, auth, outlets }) {
  const customers = db.collection("customers");
  const writable = auth.requireRole("Admin", "Manager", "Executive");

  app.get("/api/customers", auth.requireAuth, async (req, res) => {
    try {
      const filter = {};
      const scope = await outletScopeFilter(db, req.user, outlets);
      if (scope) Object.assign(filter, scope);
      const q = clean(req.query.q, 100);
      if (q) {
        const pattern = escapedRegex(q);
        filter.$or = [
          { name: { $regex: pattern, $options: "i" } },
          { phone: { $regex: pattern, $options: "i" } },
          { email: { $regex: pattern, $options: "i" } },
          { company: { $regex: pattern, $options: "i" } },
          { vehicleNumber: { $regex: pattern, $options: "i" } },
          { chassisNumber: { $regex: pattern, $options: "i" } }
        ];
      }
      if (req.query.division && DIVISIONS.includes(req.query.division)) filter.division = req.query.division;
      const rows = await customers.find(filter, { projection: { name: 1, phone: 1, email: 1, company: 1, vehicleNumber: 1, chassisNumber: 1, value: 1, next: 1, outlet: 1, division: 1, status: 1, source: 1, createdAt: 1, updatedAt: 1 } })
        .sort({ createdAt: -1 }).limit(500).toArray();
      res.json(rows);
    } catch { res.status(500).json({ error: "Unable to load customers." }); }
  });

  app.post("/api/customers", auth.requireAuth, writable, async (req, res) => {
    try {
      const name = clean(req.body.name);
      const phone = clean(req.body.phone, 30);
      const email = clean(req.body.email, 160).toLowerCase();
      const company = clean(req.body.company, 160);
      const vehicleNumber = clean(req.body.vehicleNumber, 40).toUpperCase();
      const chassisNumber = clean(req.body.chassisNumber, 80);
      const value = req.body.value === undefined || req.body.value === "" ? 0 : Number(req.body.value);
      const next = clean(req.body.next, 10);
      let outlet = clean(req.body.outlet, 80);
      const division = clean(req.body.division, 40);
      const status = clean(req.body.status, 20) || "Lead";
      const source = clean(req.body.source, 80);
      if (!name) return res.status(400).json({ error: "Customer name is required." });
      if (phone && !/^[+0-9() .-]{7,30}$/.test(phone)) return res.status(400).json({ error: "Enter a valid phone number." });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
      if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: "Expected value must be a valid non-negative number." });
      if (next && !/^\d{4}-\d{2}-\d{2}$/.test(next)) return res.status(400).json({ error: "Next follow-up date must use YYYY-MM-DD." });
      if (!DIVISIONS.includes(division)) return res.status(400).json({ error: "Please select a valid business division." });
      const outletRecord = await resolveOutletInput(db, outlet, outlets);
      if (!outletRecord) return res.status(400).json({ error: "Please select an active, valid outlet." });
      if (outletRecord.supportedDivisions.length && !outletRecord.supportedDivisions.includes(division)) return res.status(400).json({ error: "This outlet is not configured for the selected division." });
      if (!hasOutletAccess(req.user, outletRecord, outlet)) return res.status(403).json({ error: "You do not have access to this outlet." });
      outlet = outletRecord.name;
      if (!STATUSES.includes(status)) return res.status(400).json({ error: "Please select a valid customer status." });
      const now = new Date();
      const record = {
        name, phone, email, company, vehicleNumber, chassisNumber, value, next, outlet, division, status, source,
        createdBy: String(req.user._id), createdAt: now, updatedAt: now
      };
      const result = await customers.insertOne(record);
      try {
        await db.collection("audit_logs").insertOne({
          actorId: String(req.user._id), actorUsername: req.user.username, actorRole: req.user.role,
          action: "customer_created", entityType: "customer", entityId: String(result.insertedId),
          metadata: { outlet, division, status }, ip: req.ip || "", createdAt: now
        });
      } catch { console.error("Customer audit log write failed: customer_created"); }
      res.status(201).json({ ...record, _id: result.insertedId });
    } catch { res.status(500).json({ error: "Unable to save customer." }); }
  });

  app.patch("/api/customers/:id", auth.requireAuth, writable, async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid customer ID." });
      const _id = new ObjectId(req.params.id);
      const existing = await customers.findOne({ _id });
      if (!existing) return res.status(404).json({ error: "Customer not found." });
      const existingOutlet = await resolveOutletInput(db, existing.outlet, outlets, { allowInactive: true });
      if (!hasOutletAccess(req.user, existingOutlet, existing.outlet)) return res.status(403).json({ error: "You do not have access to this outlet." });
      const update = {};
      if (req.body.name !== undefined) {
        update.name = clean(req.body.name);
        if (!update.name) return res.status(400).json({ error: "Customer name is required." });
      }
      if (req.body.phone !== undefined) {
        update.phone = clean(req.body.phone, 30);
        if (update.phone && !/^[+0-9() .-]{7,30}$/.test(update.phone)) return res.status(400).json({ error: "Enter a valid phone number." });
      }
      if (req.body.email !== undefined) {
        update.email = clean(req.body.email, 160).toLowerCase();
        if (update.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(update.email)) return res.status(400).json({ error: "Enter a valid email address." });
      }
      if (req.body.company !== undefined) update.company = clean(req.body.company, 160);
      if (req.body.vehicleNumber !== undefined) update.vehicleNumber = clean(req.body.vehicleNumber, 40).toUpperCase();
      if (req.body.chassisNumber !== undefined) update.chassisNumber = clean(req.body.chassisNumber, 80);
      if (req.body.value !== undefined) { update.value = req.body.value === "" ? 0 : Number(req.body.value); if (!Number.isFinite(update.value) || update.value < 0) return res.status(400).json({ error: "Expected value must be a valid non-negative number." }); }
      if (req.body.next !== undefined) { update.next = clean(req.body.next, 10); if (update.next && !/^\d{4}-\d{2}-\d{2}$/.test(update.next)) return res.status(400).json({ error: "Next follow-up date must use YYYY-MM-DD." }); }
      if (req.body.outlet !== undefined) {
        const requestedOutlet = clean(req.body.outlet, 80);
        const destination = await resolveOutletInput(db, requestedOutlet, outlets);
        if (!destination) return res.status(400).json({ error: "Please select an active, valid outlet." });
        if (!hasOutletAccess(req.user, destination, requestedOutlet)) return res.status(403).json({ error: "You do not have access to the destination outlet." });
        update.outlet = destination.name;
      }
      if (req.body.division !== undefined) {
        update.division = clean(req.body.division, 40);
        if (!DIVISIONS.includes(update.division)) return res.status(400).json({ error: "Please select a valid business division." });
      }
      const effectiveOutlet = update.outlet ? await resolveOutletInput(db, update.outlet, outlets) : existingOutlet;
      const effectiveDivision = update.division || existing.division;
      if (effectiveOutlet && !effectiveOutlet.legacy && effectiveOutlet.supportedDivisions.length && effectiveDivision && !effectiveOutlet.supportedDivisions.includes(effectiveDivision)) return res.status(400).json({ error: "This outlet is not configured for the selected division." });
      if (req.body.status !== undefined) {
        update.status = clean(req.body.status, 20);
        if (!STATUSES.includes(update.status)) return res.status(400).json({ error: "Please select a valid customer status." });
      }
      if (req.body.source !== undefined) update.source = clean(req.body.source, 80);
      if (Object.keys(update).length === 0) return res.status(400).json({ error: "No supported customer fields were provided." });
      update.updatedAt = new Date();
      await customers.updateOne({ _id }, { $set: update });
      try {
        await db.collection("audit_logs").insertOne({
          actorId: String(req.user._id), actorUsername: req.user.username, actorRole: req.user.role,
          action: "customer_updated", entityType: "customer", entityId: String(_id),
          metadata: { changedFields: Object.keys(update).filter(key => key !== "updatedAt") },
          ip: req.ip || "", createdAt: update.updatedAt
        });
      } catch { console.error("Customer audit log write failed: customer_updated"); }
      res.json({ ...existing, ...update, _id });
    } catch { res.status(500).json({ error: "Unable to update customer." }); }
  });
}

module.exports = { DIVISIONS, registerCustomerRoutes };
