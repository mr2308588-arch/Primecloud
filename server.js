require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use("/api/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 60 }));
app.use(express.static(path.join(__dirname, "public")));

const orderSchema = new mongoose.Schema({
  orderNumber: { type: String, unique: true, index: true },
  hostingType: { type: String, required: true },
  plan: { type: String, required: true },
  amountBDT: { type: Number, required: true },
  appName: { type: String, required: true, maxlength: 80 },
  userAccountId: { type: String, required: true, maxlength: 120 },
  repoUrl: { type: String, default: null },
  isFreeTrial: { type: Boolean, default: false },
  paymentMethod: { type: String, default: null },
  senderNumber: { type: String, default: null },
  transactionId: { type: String, default: null },
  status: {
    type: String,
    enum: ["pending", "approved", "rejected", "provisioning", "active"],
    default: "pending"
  },
  paymentStatus: {
    type: String,
    enum: ["not_required", "unverified", "verified", "rejected"],
    default: "unverified"
  },
  adminNote: { type: String, default: "" }
}, { timestamps: true });

const Order = mongoose.model("Order", orderSchema);

const PLANS = {
  "GitHub Messenger Bot (1-Mo Free for New ID)": { plan: "GitHub Bot Free (New ID)", amount: 0, free: true },
  "Node.js Messenger / Telegram Bot": { plan: "Bot Starter", amount: 490, free: false },
  "Full-Stack Web App / API": { plan: "Pro Turbo", amount: 850, free: false },
  "Static Site / React / Vite": { plan: "Web Starter", amount: 499, free: false },
  "Managed Database (Mongo/Postgres)": { plan: "Pro Turbo", amount: 850, free: false },
  "Custom Docker Container": { plan: "Ultra Scale", amount: 1750, free: false },
  "Dedicated Root VPS": { plan: "Dedicated Cloud VPS", amount: 2990, free: false }
};

function validGitHubRepo(value) {
  try {
    const u = new URL(value);
    const parts = u.pathname.split("/").filter(Boolean);
    return u.protocol === "https:" && u.hostname.toLowerCase() === "github.com" &&
      parts.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(parts[0]) &&
      /^[A-Za-z0-9_.-]+$/.test(parts[1]);
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const supplied = req.get("x-admin-key") || "";
  const expected = process.env.ADMIN_API_KEY || "";
  if (!expected || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ message: "Unauthorized admin request." });
  }
  next();
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, database: mongoose.connection.readyState === 1 ? "connected" : "disconnected" });
});

app.post("/api/orders", async (req, res) => {
  try {
    const {
      hostingType, appName, userAccountId, repoUrl, isFreeTrial,
      paymentMethod, senderNumber, transactionId
    } = req.body || {};

    const selected = PLANS[hostingType];
    if (!selected) return res.status(400).json({ message: "Invalid hosting type." });
    if (typeof appName !== "string" || !appName.trim() || appName.length > 80)
      return res.status(400).json({ message: "Enter a valid project name (max 80 characters)." });
    if (typeof userAccountId !== "string" || !userAccountId.trim() || userAccountId.length > 120)
      return res.status(400).json({ message: "Enter a valid email or account contact." });

    if (Boolean(isFreeTrial) !== selected.free)
      return res.status(400).json({ message: "Trial selection does not match this hosting type." });

    if (selected.free) {
      if (!validGitHubRepo(repoUrl))
        return res.status(400).json({ message: "Enter a valid public GitHub repository URL." });
      const alreadyUsed = await Order.findOne({
        userAccountId: userAccountId.trim().toLowerCase(),
        isFreeTrial: true,
        status: { $ne: "rejected" }
      });
      if (alreadyUsed)
        return res.status(409).json({ message: "A trial request already exists for this account identifier." });
    } else {
      if (!["bKash Send Money", "Nagad Send Money"].includes(paymentMethod))
        return res.status(400).json({ message: "Choose a supported payment method." });
      if (typeof senderNumber !== "string" || !/^01[3-9]\d{8}$/.test(senderNumber.trim()))
        return res.status(400).json({ message: "Enter a valid Bangladesh mobile number." });
      if (typeof transactionId !== "string" || !/^[A-Z0-9]{6,20}$/.test(transactionId.trim().toUpperCase()))
        return res.status(400).json({ message: "Enter a valid transaction ID." });
      const duplicate = await Order.findOne({ transactionId: transactionId.trim().toUpperCase() });
      if (duplicate) return res.status(409).json({ message: "This transaction ID has already been submitted." });
    }

    const order = await Order.create({
      orderNumber: "PC-" + crypto.randomBytes(4).toString("hex").toUpperCase(),
      hostingType,
      plan: selected.plan,
      amountBDT: selected.amount,
      appName: appName.trim(),
      userAccountId: userAccountId.trim().toLowerCase(),
      repoUrl: selected.free ? repoUrl.trim() : null,
      isFreeTrial: selected.free,
      paymentMethod: selected.free ? null : paymentMethod,
      senderNumber: selected.free ? null : senderNumber.trim(),
      transactionId: selected.free ? null : transactionId.trim().toUpperCase(),
      paymentStatus: selected.free ? "not_required" : "unverified"
    });

    res.status(201).json({
      message: "Order request saved. It is not yet approved or deployed.",
      order: { orderNumber: order.orderNumber, status: order.status, paymentStatus: order.paymentStatus }
    });
  } catch (err) {
    console.error("Create order error:", err);
    res.status(500).json({ message: "Server error while saving order." });
  }
});

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  const orders = await Order.find().sort({ createdAt: -1 }).limit(200).lean();
  res.json({ orders });
});

app.patch("/api/admin/orders/:id", requireAdmin, async (req, res) => {
  const allowed = ["pending", "approved", "rejected", "provisioning", "active"];
  const { status, adminNote, paymentStatus } = req.body || {};
  if (!allowed.includes(status))
    return res.status(400).json({ message: "Invalid order status." });

  const update = { status, adminNote: String(adminNote || "").slice(0, 500) };
  if (paymentStatus && ["unverified", "verified", "rejected", "not_required"].includes(paymentStatus))
    update.paymentStatus = paymentStatus;

  const order = await Order.findByIdAndUpdate(req.params.id, update, { new: true });
  if (!order) return res.status(404).json({ message: "Order not found." });
  res.json({ message: "Order updated.", order });
});


// ---- Render-powered Web + Bot hosting API ----
// Keep RENDER_API_KEY on the backend only. Never send it to browser JavaScript.
const hostedServiceSchema = new mongoose.Schema({
  providerServiceId: { type: String, required: true, unique: true, index: true },
  customerRef: { type: String, required: true, index: true },
  name: { type: String, required: true },
  hostingType: { type: String, enum: ["website", "webapp", "bot"], required: true },
  repoUrl: { type: String, required: true },
  branch: { type: String, default: "main" },
  serviceUrl: { type: String, default: null },
  providerStatus: { type: String, default: "creating" }
}, { timestamps: true });
const HostedService = mongoose.model("HostedService", hostedServiceSchema);

function safeSecretEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb);
}
function requireHostingKey(req, res, next) {
  const expected = process.env.HOSTING_API_KEY;
  const supplied = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!expected || !safeSecretEqual(supplied, expected))
    return res.status(401).json({ message: "Invalid or missing hosting API key." });
  next();
}
function isPublicGitHubRepo(value) {
  try {
    const u = new URL(value);
    const parts = u.pathname.split("/").filter(Boolean);
    return u.protocol === "https:" && u.hostname.toLowerCase() === "github.com" &&
      parts.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(parts[0]) &&
      /^[A-Za-z0-9_.-]+$/.test(parts[1]) && !u.username && !u.password;
  } catch { return false; }
}
function renderConfigReady() {
  return Boolean(process.env.RENDER_API_KEY && process.env.RENDER_OWNER_ID);
}
async function renderRequest(apiPath, { method = "GET", body } = {}) {
  const response = await fetch(`https://api.render.com/v1${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.RENDER_API_KEY}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data?.message || data?.error?.message || `Render API returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}
function cleanServiceName(value) {
  return String(value || "").toLowerCase().trim()
    .replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
}

// Create a static website or a continuously running Node.js bot.
// This route is server-to-server: do not expose HOSTING_API_KEY in frontend code.
app.post("/api/hosting/deploy", requireHostingKey, async (req, res) => {
  try {
    if (!renderConfigReady())
      return res.status(503).json({ message: "Render is not configured. Set RENDER_API_KEY and RENDER_OWNER_ID on the backend." });

    const { name, repoUrl, customerRef, branch = "main", hostingType, publishPath = "public" } = req.body || {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80)
      return res.status(400).json({ message: "Project name is required (maximum 80 characters)." });
    if (!isPublicGitHubRepo(repoUrl))
      return res.status(400).json({ message: "Provide a public HTTPS GitHub repository URL." });
    if (typeof customerRef !== "string" || !customerRef.trim() || customerRef.trim().length > 120)
      return res.status(400).json({ message: "customerRef is required." });
    if (!/^[A-Za-z0-9._/-]{1,80}$/.test(String(branch)))
      return res.status(400).json({ message: "Invalid branch name." });
    if (!["website", "webapp", "bot"].includes(hostingType))
      return res.status(400).json({ message: "hostingType must be website, webapp, or bot." });

    const safeName = cleanServiceName(name);
    if (!safeName) return res.status(400).json({ message: "Project name must contain letters or numbers." });
    const existing = await HostedService.findOne({ customerRef: customerRef.trim(), name: safeName });
    if (existing) return res.status(409).json({ message: "This customer already has a project with that name." });

    let payload;
    if (hostingType === "website") {
      const safePublishPath = String(publishPath).trim();
      if (!safePublishPath || safePublishPath.startsWith("/") || safePublishPath.includes(".."))
        return res.status(400).json({ message: "publishPath must be a relative folder such as public or dist." });
      payload = {
        type: "static_site",
        name: `pc-${safeName}`,
        ownerId: process.env.RENDER_OWNER_ID,
        repo: repoUrl.trim(),
        branch: String(branch),
        autoDeployTrigger: "commit",
        serviceDetails: { publishPath: safePublishPath }
      };
    } else if (hostingType === "webapp") {
      // Dynamic Node.js sites/APIs receive HTTP traffic and must listen on process.env.PORT.
      payload = {
        type: "web_service",
        name: `pc-${safeName}`,
        ownerId: process.env.RENDER_OWNER_ID,
        repo: repoUrl.trim(),
        branch: String(branch),
        autoDeployTrigger: "commit",
        serviceDetails: {
          runtime: "node",
          region: process.env.RENDER_REGION || "singapore",
          plan: process.env.RENDER_WEB_PLAN || "free",
          numInstances: 1,
          envSpecificDetails: {
            buildCommand: process.env.RENDER_WEB_BUILD_COMMAND || "npm install",
            startCommand: process.env.RENDER_WEB_START_COMMAND || "npm start"
          }
        }
      };
    } else {
      // Render background workers are continuously running and do not expose a public URL.
      // Render requires a paid plan for background workers.
      payload = {
        type: "background_worker",
        name: `pc-${safeName}`,
        ownerId: process.env.RENDER_OWNER_ID,
        repo: repoUrl.trim(),
        branch: String(branch),
        autoDeployTrigger: "commit",
        serviceDetails: {
          runtime: "node",
          region: process.env.RENDER_REGION || "singapore",
          plan: process.env.RENDER_BOT_PLAN || "starter",
          numInstances: 1,
          envSpecificDetails: {
            buildCommand: process.env.RENDER_BOT_BUILD_COMMAND || "npm install",
            startCommand: process.env.RENDER_BOT_START_COMMAND || "npm start"
          }
        }
      };
    }

    const created = await renderRequest("/services", { method: "POST", body: payload });
    const service = created?.service || created;
    if (!service?.id) throw new Error("Render accepted the request but returned no service ID.");

    const saved = await HostedService.create({
      providerServiceId: service.id,
      customerRef: customerRef.trim(),
      name: safeName,
      hostingType,
      repoUrl: repoUrl.trim(),
      branch: String(branch),
      serviceUrl: service.serviceDetails?.url || null,
      providerStatus: service.suspended || "creating"
    });

    res.status(201).json({
      message: "Deployment requested. Render is building the project; check status shortly.",
      service: {
        id: saved.providerServiceId,
        name: saved.name,
        hostingType: saved.hostingType,
        status: saved.providerStatus,
        url: saved.serviceUrl,
        dashboardUrl: service.dashboardUrl || null
      }
    });
  } catch (err) {
    console.error("Render deploy error:", err.message);
    res.status(err.status && err.status < 500 ? err.status : 502).json({ message: err.message || "Render deployment failed." });
  }
});

// Read live service status from Render.
app.get("/api/hosting/servers/:serviceId", requireHostingKey, async (req, res) => {
  try {
    const customerRef = String(req.query.customerRef || "");
    const record = await HostedService.findOne({ providerServiceId: req.params.serviceId, customerRef }).lean();
    if (!record) return res.status(404).json({ message: "Hosted project not found for this customer." });
    const data = await renderRequest(`/services/${encodeURIComponent(record.providerServiceId)}`);
    const service = data?.service || data;
    const details = service?.serviceDetails || {};
    res.json({ service: {
      id: record.providerServiceId,
      name: record.name,
      hostingType: record.hostingType,
      status: service?.suspended || "not_suspended",
      url: details.url || record.serviceUrl,
      dashboardUrl: service?.dashboardUrl || null,
      updatedAt: service?.updatedAt || null
    }});
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 502).json({ message: err.message || "Could not read Render service status." });
  }
});

// Bot: start/resume, stop/suspend, restart. Websites support restart only where Render allows it.
app.post("/api/hosting/servers/:serviceId/power", requireHostingKey, async (req, res) => {
  try {
    const customerRef = String(req.body?.customerRef || "");
    const action = req.body?.action;
    if (!["start", "stop", "restart"].includes(action))
      return res.status(400).json({ message: "action must be start, stop, or restart." });
    const record = await HostedService.findOne({ providerServiceId: req.params.serviceId, customerRef }).lean();
    if (!record) return res.status(404).json({ message: "Hosted project not found for this customer." });
    const endpoint = action === "start" ? "resume" : action === "stop" ? "suspend" : "restart";
    await renderRequest(`/services/${encodeURIComponent(record.providerServiceId)}/${endpoint}`, { method: "POST" });
    res.json({ message: `Render ${action} request accepted.`, id: record.providerServiceId });
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 502).json({ message: err.message || "Render power action failed." });
  }
});

app.delete("/api/hosting/servers/:serviceId", requireHostingKey, async (req, res) => {
  try {
    const customerRef = String(req.body?.customerRef || req.query.customerRef || "");
    const record = await HostedService.findOne({ providerServiceId: req.params.serviceId, customerRef });
    if (!record) return res.status(404).json({ message: "Hosted project not found for this customer." });
    await renderRequest(`/services/${encodeURIComponent(record.providerServiceId)}`, { method: "DELETE" });
    await record.deleteOne();
    res.json({ message: "Render service deletion requested." });
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 502).json({ message: err.message || "Could not delete Render service." });
  }
});


app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));
app.get(/.*/, (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

// Netlify Functions are short-lived. Reuse the MongoDB connection when the
// execution environment is warm, and reconnect automatically after cold starts.
let mongoConnectionPromise;
app.locals.connectDatabase = async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return;
  if (!process.env.MONGODB_URI) throw new Error("Missing MONGODB_URI environment variable.");
  if (!mongoConnectionPromise) {
    mongoConnectionPromise = mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000
    }).catch(error => {
      mongoConnectionPromise = null;
      throw error;
    });
  }
  await mongoConnectionPromise;
};

// Netlify's function entrypoint imports this Express app.
// For local development you can still run `npm start`.
if (require.main === module) {
  app.locals.connectDatabase()
    .then(() => app.listen(PORT, () => console.log(`PrimeCloud running on port ${PORT}`)))
    .catch(err => {
      console.error("Startup failed:", err.message);
      process.exit(1);
    });
}

module.exports = app;
