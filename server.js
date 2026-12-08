import express from "express";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createStore } from "./store.js";

function loadEnvFile() {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key && value && process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isInside(dir, root) {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

// På Railway sätts RAILWAY_VOLUME_MOUNT_PATH när en volym är kopplad. Utan volym
// ligger filen i containern och försvinner vid varje deploy.
const ON_RAILWAY = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID);
const VOLUME_PATH = process.env.RAILWAY_VOLUME_MOUNT_PATH || "";
const DATA_DIR = process.env.DATA_DIR || VOLUME_PATH || path.join(__dirname, "data");
const PERSISTENT = !ON_RAILWAY || Boolean(VOLUME_PATH && isInside(DATA_DIR, VOLUME_PATH));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_USER = process.env.ADMIN_USER || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(32).toString("hex");
const COOKIE = "enduro_admin";

const planStore = createStore(DATA_DIR);

function cleanPlan(plan) {
  if (!plan || !Array.isArray(plan.comps) || !Array.isArray(plan.trainings)) return null;
  const settings = plan.settings && typeof plan.settings === "object" ? plan.settings : {};
  return { comps: plan.comps, trainings: plan.trainings, settings };
}

/* ---------- inloggning ---------- */

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (!left.length || !right.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function sessionToken() {
  const payload = "ok";
  const sig = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function isAuthed(req) {
  const [payload, sig] = (parseCookies(req)[COOKIE] || "").split(".");
  if (payload !== "ok" || !sig) return false;
  const expected = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return safeEqual(sig, expected);
}

function cookieHeader(clear = false) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  if (clear) return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
  return `${COOKIE}=${encodeURIComponent(sessionToken())}; HttpOnly; Path=/; SameSite=Lax; Max-Age=7776000${secure}`;
}

function safeNext(value) {
  const next = String(value || "/");
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function requireAdminPage(req, res, next) {
  if (isAuthed(req)) return next();
  res.redirect(`/login?next=${encodeURIComponent(req.originalUrl || "/")}`);
}

function requireAdminApi(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: "Login required." });
}

/* ---------- app ---------- */

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
  });
  next();
});
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: false }));

app.get("/login", (req, res) => {
  if (isAuthed(req)) return res.redirect(safeNext(req.query.next));
  res.sendFile(path.join(PUBLIC_DIR, "login.html"));
});

// Samma tolerans som birthday: Mac/iPhone gör gärna om "..." till "…" och
// raka citattecken till typografiska när värden skrivs in i Railway.
function normalizeCredential(value) {
  let out = String(value || "")
    .trim()
    .replaceAll("\u2026", "...")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
  if (out.length >= 2 && (out[0] === '"' || out[0] === "'") && out.at(-1) === out[0]) out = out.slice(1, -1);
  return out;
}

app.post("/login", (req, res) => {
  const user = normalizeCredential(req.body?.username);
  const pass = normalizeCredential(req.body?.password);
  const expectedUser = normalizeCredential(ADMIN_USER);
  const expectedPass = normalizeCredential(ADMIN_PASSWORD);
  if (!expectedUser || !expectedPass) {
    console.warn("Inloggning misslyckades: ADMIN_USER eller ADMIN_PASSWORD är inte satt.");
    return res.redirect("/login?error=1");
  }
  if (!safeEqual(user.toLowerCase(), expectedUser.toLowerCase()) || !safeEqual(pass, expectedPass)) {
    console.warn("Inloggning misslyckades: fel användarnamn eller lösenord.");
    return res.redirect("/login?error=1");
  }
  res.setHeader("Set-Cookie", cookieHeader());
  res.redirect(safeNext(req.body?.next));
});

app.post("/logout", (_req, res) => {
  res.setHeader("Set-Cookie", cookieHeader(true));
  res.redirect("/login");
});

app.get(["/", "/index.html"], (req, res) => {
  // Den som inte är inloggad hamnar på den publika kalendern.
  if (!isAuthed(req)) return res.redirect("/kalender");
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// Publik, skrivskyddad kalender. Samma sida, men klienten visar bara
// kalendervyn och hämtar data från /api/public/plan.
app.get(["/kalender", "/kalender/"], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// Bara tävlingar med de här statusarna visas publikt. Idé, Struken och allt
// okänt (t.ex. en status som läggs till senare) stannar bakom inloggningen.
const PUBLIC_STATUSES = new Set(["Planerad", "Anmäld", "Genomförd"]);

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");

// Bara det kalendern behöver, med fälten uppräknade ett och ett. Anteckningar,
// körtider, inställningar och idéer stannar bakom inloggningen.
function publicPlan(store) {
  const plan = isObject(store.plan) ? store.plan : {};
  const comps = Array.isArray(plan.comps) ? plan.comps : [];
  const trainings = Array.isArray(plan.trainings) ? plan.trainings : [];
  return {
    version: Number(store.version) || 0,
    updatedAt: store.updatedAt || null,
    plan: {
      comps: comps
        .filter((c) => isObject(c) && PUBLIC_STATUSES.has(c.status))
        .map((c) => ({
          id: text(c.id),
          name: text(c.name),
          type: text(c.type),
          status: c.status,
          date: text(c.date),
          end: text(c.end),
          place: text(c.place),
        })),
      trainings: trainings
        .filter(isObject)
        .map((t) => ({ id: text(t.id), date: text(t.date), type: text(t.type), hours: Number(t.hours) || 0, done: t.done === true })),
      settings: {},
    },
  };
}

app.get("/api/public/plan", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(publicPlan(await planStore.read()));
});

app.get("/api/plan", requireAdminApi, async (_req, res) => {
  res.json({ ...(await planStore.read()), storage: { persistent: PERSISTENT, dataDir: DATA_DIR } });
});

// Klienten skickar med versionen den utgick från. Har planen ändrats från
// en annan enhet sedan dess svarar vi 409 med den senaste versionen.
app.put("/api/plan", requireAdminApi, async (req, res) => {
  const plan = cleanPlan(req.body?.plan);
  if (!plan) return res.status(400).json({ error: "Invalid plan." });
  const baseVersion = Number(req.body?.version);
  try {
    const saved = await planStore.update((store) => {
      if (baseVersion !== store.version) {
        const error = new Error("conflict");
        error.store = { ...store };
        throw error;
      }
      store.plan = plan;
      store.version += 1;
      store.updatedAt = new Date().toISOString();
      return { version: store.version, updatedAt: store.updatedAt };
    });
    res.json(saved);
  } catch (error) {
    if (error.message === "conflict") return res.status(409).json(error.store);
    console.error(error);
    res.status(500).json({ error: "Could not save the plan." });
  }
});

// Bara bilderna serveras som statiska filer. index.html och login.html går
// alltid via routerna ovan, så att inloggningskontrollen inte kan kringgås
// med t.ex. /%69ndex.html.
app.use("/img", express.static(path.join(PUBLIC_DIR, "img"), { index: false }));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong." });
});

export { app, publicPlan };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) app.listen(PORT, async () => {
  console.log(`ADMIN_USER ${ADMIN_USER ? "satt" : "SAKNAS"}, ADMIN_PASSWORD ${ADMIN_PASSWORD ? "satt" : "SAKNAS"}, SESSION_SECRET ${process.env.SESSION_SECRET ? "satt" : "saknas (alla loggas ut vid omstart)"}`);
  console.log(`Lagring: DATA_DIR ${DATA_DIR}, volym ${VOLUME_PATH || "ingen"}, plan i ${planStore.dataFile}, kopior i ${planStore.backupDir}`);
  if (!PERSISTENT) console.warn(`VARNING: ${DATA_DIR} ligger inte på en Railway-volym. Planen försvinner vid nästa deploy.`);
  try {
    const current = await planStore.read();
    const p = current.plan;
    console.log(p
      ? `Plan laddad: version ${current.version}, sparad ${current.updatedAt}, ${p.comps.length} tävlingar, ${p.trainings.length} pass.`
      : "Ingen sparad plan ännu.");
  } catch (err) {
    console.error(`Kunde inte läsa planen vid start: ${err.message}`);
  }
  console.log(`Enduro plan running at http://localhost:${PORT}`);
});
