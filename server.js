import express from "express";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createAppApi } from "./app-api.js";
import { createData } from "./data.js";
import { createGoogleAuth } from "./google.js";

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

const COOKIE = "enduro_session";
const OAUTH_COOKIE = "enduro_oauth";
const SESSION_MAX_AGE = 90 * 24 * 3600;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
const emailList = (value) =>
  String(value || "")
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

function cleanPlan(plan) {
  if (!plan || !Array.isArray(plan.comps) || !Array.isArray(plan.trainings)) return null;
  const settings = isObject(plan.settings) ? plan.settings : {};
  return { comps: plan.comps, trainings: plan.trainings, settings };
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {}
  }
  return out;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (!left.length || !right.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function safeNext(value) {
  const next = String(value || "/");
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

// Samma tolerans som birthday: Mac/iPhone gör gärna om "..." till "…" och
// raka citattecken till typografiska när värden skrivs in i Railway.
function normalizeCredential(value) {
  let out = String(value || "")
    .trim()
    .replaceAll("…", "...")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
  if (out.length >= 2 && (out[0] === '"' || out[0] === "'") && out.at(-1) === out[0]) out = out.slice(1, -1);
  return out;
}

// Public calendar: the shared catalogue of competitions. Only name, type,
// dates and place; whether anyone takes part, notes, race hours, practices
// and settings are private and stay behind the login.
function publicPlan(store) {
  const plan = isObject(store.plan) ? store.plan : {};
  const comps = Array.isArray(plan.comps) ? plan.comps : [];
  return {
    version: Number(store.version) || 0,
    updatedAt: store.updatedAt || null,
    plan: {
      comps: comps
        .filter(isObject)
        .map((c) => ({
          id: text(c.id),
          name: text(c.name),
          type: text(c.type),
          date: text(c.date),
          end: text(c.end),
          place: text(c.place),
        })),
      trainings: [],
      settings: {},
    },
  };
}

// Puts a small inline script with server data in front of the first script
// tag of a page. "<" is escaped so the JSON cannot end the script tag.
function withData(html, name, data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return html.replace("<script", () => `<script>window.${name} = ${json};</script>\n<script`);
}

/* Builds the app. Options default to the environment, so `node server.js`
   needs no code changes; tests pass their own data dir and a fake Google. */
export function createApp({
  dataDir = DATA_DIR,
  persistent = PERSISTENT,
  env = process.env,
  google,
  log = console,
} = {}) {
  const adminUser = env.ADMIN_USER || "";
  const adminPassword = env.ADMIN_PASSWORD || "";
  const sessionSecret = env.SESSION_SECRET || randomBytes(32).toString("hex");
  const adminEmails = emailList(env.ADMIN_EMAIL);
  const allowedEmails = emailList(env.ALLOWED_EMAILS);
  const googleAuth =
    google ?? (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? createGoogleAuth({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }) : null);
  const passwordLogin = Boolean(adminUser && adminPassword);
  const secureCookie = env.NODE_ENV === "production" ? "; Secure" : "";

  const data = createData(dataDir, { log });

  const isAdminEmail = (email) => Boolean(email) && adminEmails.includes(String(email).toLowerCase());
  const isAdmin = (user) => user.id === "owner" || isAdminEmail(user.email);
  function isAllowed(email) {
    if (!allowedEmails.length || isAdminEmail(email)) return true;
    const domain = email.slice(email.lastIndexOf("@"));
    return allowedEmails.includes(email) || allowedEmails.includes(domain);
  }

  /* ---------- signed cookies ---------- */

  function sign(value) {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    const sig = createHmac("sha256", sessionSecret).update(payload).digest("base64url");
    return `${payload}.${sig}`;
  }

  function unsign(token) {
    const [payload, sig, extra] = String(token || "").split(".");
    if (!payload || !sig || extra !== undefined) return null;
    const expected = createHmac("sha256", sessionSecret).update(payload).digest("base64url");
    if (!safeEqual(sig, expected)) return null;
    try {
      const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (!isObject(value) || (value.exp && value.exp < Date.now())) return null;
      return value;
    } catch {
      return null;
    }
  }

  function cookie(name, value, maxAge, cookiePath = "/") {
    if (value === null) return `${name}=; HttpOnly; Path=${cookiePath}; SameSite=Lax; Max-Age=0${secureCookie}`;
    return `${name}=${encodeURIComponent(sign(value))}; HttpOnly; Path=${cookiePath}; SameSite=Lax; Max-Age=${maxAge}${secureCookie}`;
  }

  const sessionCookie = (user) => cookie(COOKIE, { u: user.id, exp: Date.now() + SESSION_MAX_AGE * 1000 }, SESSION_MAX_AGE);

  // Looks up the logged-in user from the session cookie. The account must
  // still exist, so deleting it from users.json logs that user out.
  async function currentUser(req) {
    const session = unsign(parseCookies(req)[COOKIE]);
    if (!session || typeof session.u !== "string") return null;
    const user = await data.getUser(session.u);
    if (!user) return null;
    await data.touch(user.id);
    return { ...user, admin: isAdmin(user) };
  }

  const me = (user) => ({ id: user.id, name: user.name || "", email: user.email || "", admin: user.admin });

  async function requireUserApi(req, res, next) {
    req.user = await currentUser(req);
    if (req.user) return next();
    res.status(401).json({ error: "Login required." });
  }

  // Admin-only API: 401 without a login, 403 for everyone but admins.
  async function requireAdminApi(req, res, next) {
    req.user = await currentUser(req);
    if (!req.user) return res.status(401).json({ error: "Login required." });
    if (!req.user.admin) return res.status(403).json({ error: "Admins only." });
    next();
  }

  /* ---------- app ---------- */

  const app = express();
  app.disable("x-powered-by");
  // Railway terminates TLS in front of the app; trust its X-Forwarded-Proto so
  // the Google redirect URI is built with https.
  app.set("trust proxy", 1);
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

  const pages = {
    index: readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8"),
    login: readFileSync(path.join(PUBLIC_DIR, "login.html"), "utf8"),
  };

  app.get("/login", async (req, res) => {
    if (await currentUser(req)) return res.redirect(safeNext(req.query.next));
    res.type("html").send(withData(pages.login, "AUTH", { google: Boolean(googleAuth), password: passwordLogin }));
  });

  // Password login for the owner account (ADMIN_USER/ADMIN_PASSWORD). Optional
  // once Google login is set up; leave the variables empty to turn it off.
  app.post("/login", async (req, res) => {
    const user = normalizeCredential(req.body?.username);
    const pass = normalizeCredential(req.body?.password);
    const expectedUser = normalizeCredential(adminUser);
    const expectedPass = normalizeCredential(adminPassword);
    if (!expectedUser || !expectedPass) {
      log.warn("Inloggning misslyckades: ADMIN_USER eller ADMIN_PASSWORD är inte satt.");
      return res.redirect("/login?error=1");
    }
    if (!safeEqual(user.toLowerCase(), expectedUser.toLowerCase()) || !safeEqual(pass, expectedPass)) {
      log.warn("Inloggning misslyckades: fel användarnamn eller lösenord.");
      return res.redirect("/login?error=1");
    }
    res.setHeader("Set-Cookie", sessionCookie(await data.userForPassword()));
    res.redirect(safeNext(req.body?.next));
  });

  /* ---------- Google login ---------- */

  const redirectUri = (req) => env.GOOGLE_REDIRECT_URI || `${req.protocol}://${req.get("host")}/auth/google/callback`;

  app.get("/auth/google", async (req, res, next) => {
    if (!googleAuth) return res.status(404).send("Google login is not configured.");
    try {
      const uri = redirectUri(req);
      const { url, checks } = await googleAuth.start({ redirectUri: uri });
      const pending = { ...checks, uri, next: safeNext(req.query.next), exp: Date.now() + 10 * 60 * 1000 };
      res.setHeader("Set-Cookie", cookie(OAUTH_COOKIE, pending, 600, "/auth"));
      res.redirect(url);
    } catch (err) {
      log.error(`Google login could not start: ${err.message}`);
      res.redirect("/login?error=google");
    }
  });

  app.get("/auth/google/callback", async (req, res) => {
    const pending = unsign(parseCookies(req)[OAUTH_COOKIE]);
    res.setHeader("Set-Cookie", cookie(OAUTH_COOKIE, null, 0, "/auth"));
    if (!googleAuth || !pending) return res.redirect("/login?error=google");
    if (req.query.error) return res.redirect("/login");
    try {
      const callbackUrl = new URL(pending.uri);
      callbackUrl.search = new URL(req.originalUrl, "http://x").search;
      const claims = await googleAuth.finish({ callbackUrl, checks: pending });
      if (!claims.sub || !claims.email || !claims.emailVerified) return res.redirect("/login?error=google");
      if (!isAllowed(claims.email)) {
        log.warn(`Google login refused for ${claims.email}: not in ALLOWED_EMAILS.`);
        return res.redirect("/login?error=denied");
      }
      // The first ADMIN_EMAIL owns the plan from before multi-user support.
      const user = await data.userForGoogle(claims, { claimsOwner: (email) => email === adminEmails[0] });
      res.setHeader("Set-Cookie", [cookie(OAUTH_COOKIE, null, 0, "/auth"), sessionCookie(user)]);
      res.redirect(pending.next);
    } catch (err) {
      log.error(`Google login failed: ${err.message}`);
      res.redirect("/login?error=google");
    }
  });

  app.post("/logout", (_req, res) => {
    res.setHeader("Set-Cookie", cookie(COOKIE, null, 0));
    res.redirect("/login");
  });

  /* ---------- pages ---------- */

  app.get(["/", "/index.html"], async (req, res) => {
    // Den som inte är inloggad hamnar på den publika kalendern.
    const user = await currentUser(req);
    if (!user) return res.redirect("/kalender");
    res.set("Cache-Control", "no-store");
    res.type("html").send(withData(pages.index, "ME", me(user)));
  });

  // Publik, skrivskyddad kalender. Samma sida, men klienten visar bara
  // kalendervyn och hämtar data från /api/public/plan.
  app.get(["/kalender", "/kalender/"], (_req, res) => {
    res.type("html").send(withData(pages.index, "ME", null));
  });

  /* ---------- API ---------- */

  app.get("/api/public/plan", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(publicPlan(await data.readPublic()));
  });

  app.get("/api/plan", requireUserApi, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ ...(await data.mergedPlan(req.user.id)), me: me(req.user), storage: { persistent, dataDir } });
  });

  // The client sends the version it started from. If the plan changed on
  // another device since then, the answer is 409 with the latest plan.
  app.put("/api/plan", requireUserApi, async (req, res) => {
    const plan = cleanPlan(req.body?.plan);
    if (!plan) return res.status(400).json({ error: "Invalid plan." });
    try {
      res.json(await data.savePlan(req.user, plan, req.body?.version, { admin: req.user.admin }));
    } catch (error) {
      if (error.message === "conflict") return res.status(409).json(error.payload);
      log.error(error);
      res.status(500).json({ error: "Could not save the plan." });
    }
  });

  // MX Training, the iPhone app: connecting it and its own small API.
  app.use(createAppApi({ data, currentUser, clearSession: () => cookie(COOKIE, null, 0) }));

  /* ---------- admin: who uses the app and what they have saved (read-only) ---------- */

  app.get("/api/admin/users", requireAdminApi, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const overview = await data.usersOverview();
    for (const u of overview.users) u.admin = isAdmin(u);
    res.json(overview);
  });

  // One user's plan exactly as that user sees it.
  app.get("/api/admin/users/:id", requireAdminApi, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const id = req.params.id;
    const user = data.validId(id) ? (await data.usersOverview()).users.find((u) => u.id === id) : null;
    if (!user) return res.status(404).json({ error: "No such user." });
    user.admin = isAdmin(user);
    res.json({ user, ...(await data.mergedPlan(id)) });
  });

  // Shared UI translations, used by the app, the public calendar and the login page.
  app.get("/i18n.js", (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, "i18n.js"));
  });

  // The achievement rules, loaded by index.html. No user data in it.
  app.get("/achievements.js", (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, "achievements.js"));
  });

  // Only the images are served as static files. index.html and login.html
  // always go through the routes above, so the login check cannot be
  // bypassed with e.g. /%69ndex.html.
  app.use("/img", express.static(path.join(PUBLIC_DIR, "img"), { index: false }));

  app.use((err, _req, res, _next) => {
    log.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });

  app.locals.data = data;
  app.locals.config = { google: Boolean(googleAuth), password: passwordLogin, adminEmails };
  return app;
}

const app = createApp();

export { app, publicPlan };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) app.listen(PORT, async () => {
  const { google, password, adminEmails } = app.locals.config;
  console.log(`Inloggning: Google ${google ? "på" : "av (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET saknas)"}, lösenord ${password ? "på" : "av"}, ADMIN_EMAIL ${adminEmails.length ? "satt" : "saknas"}, SESSION_SECRET ${process.env.SESSION_SECRET ? "satt" : "saknas (alla loggas ut vid omstart)"}`);
  console.log(`Lagring: DATA_DIR ${DATA_DIR}, volym ${VOLUME_PATH || "ingen"}`);
  if (!PERSISTENT) console.warn(`VARNING: ${DATA_DIR} ligger inte på en Railway-volym. Planen försvinner vid nästa deploy.`);
  try {
    const data = app.locals.data;
    await data.migrate();
    const cat = await data.catalogue.read();
    const users = await data.listUsers();
    console.log(`Katalog laddad: version ${cat.version}, ${cat.plan?.comps?.length ?? 0} tävlingar. ${users.length} användare.`);
  } catch (err) {
    console.error(`Kunde inte läsa datan vid start: ${err.message}`);
  }
  console.log(`Enduro plan running at http://localhost:${PORT}`);
});
