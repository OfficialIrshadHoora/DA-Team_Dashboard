// server.ts
import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var IS_PRODUCTION = process.env.NODE_ENV === "production";
function loadFirebaseConfig() {
  try {
    const configPath = path.resolve(__dirname, "firebase-applet-config.json");
    const raw = fs.readFileSync(configPath, "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
var FIREBASE_CONFIG = loadFirebaseConfig();
var FIREBASE_WEB_API_KEY = FIREBASE_CONFIG.apiKey?.trim() || "";
function getAdminEmailAllowlist() {
  const configured = (process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const defaults = ["irshad.hoora@gmail.com", "md.irshad@hoora.me"];
  return /* @__PURE__ */ new Set([...defaults, ...configured]);
}
async function verifyFirebaseBearerToken(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || !FIREBASE_WEB_API_KEY) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_WEB_API_KEY
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token })
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const u = data.users?.[0];
    if (!u?.localId || !u?.email || !u.emailVerified) return null;
    return {
      uid: u.localId,
      email: u.email.toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
      idToken: token
    };
  } catch {
    return null;
  }
}
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.post("/api/auth/admin-eligibility", async (req, res) => {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      res.status(401).json({ canBootstrapAdmin: false });
      return;
    }
    const allowlist = getAdminEmailAllowlist();
    res.json({ canBootstrapAdmin: allowlist.has(verifiedUser.email) });
  });
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Hoora DA Task Tracker server listening on http://0.0.0.0:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
