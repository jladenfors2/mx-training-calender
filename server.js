import express from "express";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createAppApi } from "./app-api.js";
import { createAppleAuth } from "./apple.js";
import { createData } from "./data.js";
import { createGoogleAuth } from "./google.js";
import { createLoginLimit } from "./login-limit.js";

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

// Sign in with Apple needs all four variables. A key that cannot be read turns
// it off instead of stopping the server.
function appleFromEnv(env, log) {
  const { APPLE_CLIENT_ID: clientId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: privateKey } = env;
  if (!clientId || !teamId || !keyId || !privateKey) return null;
  try {
    return createAppleAuth({ clientId, teamId, keyId, privateKey });
  } catch (err) {
    log.error(`APPLE_PRIVATE_KEY could not be read, so Sign in with Apple is off: ${err.message}`);
    return null;
  }
}

/* Builds the app. Options default to the environment, so `node server.js`
   needs no code changes; tests pass their own data dir, a fake Google and a fake Apple. */
export function createApp({
  dataDir = DATA_DIR,
  persistent = PERSISTENT,
  env = process.env,
  google,
  apple,
  log = console,
} = {}) {
  const adminUser = env.ADMIN_USER || "";
  const adminPassword = env.ADMIN_PASSWORD || "";
  const sessionSecret = env.SESSION_SECRET || randomBytes(32).toString("hex");
  const adminEmails = emailList(env.ADMIN_EMAIL);
  const allowedEmails = emailList(env.ALLOWED_EMAILS);
  const googleAuth =
    google ?? (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? createGoogleAuth({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }) : null);
  const appleAuth = apple ?? appleFromEnv(env, log);
  const passwordLogin = Boolean(adminUser && adminPassword);
  const secureCookie = env.NODE_ENV === "production" ? "; Secure" : "";

  const data = createData(dataDir, { log });
  const loginLimit = createLoginLimit();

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
    res.type("html").send(withData(pages.login, "AUTH", { google: Boolean(googleAuth), apple: Boolean(appleAuth), password: passwordLogin }));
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
    // Checked before the password, so that a blocked guess says nothing about it.
    if (loginLimit.blocked(req.ip)) {
      log.warn("Inloggning stoppad: för många misslyckade försök.");
      return res.redirect("/login?error=wait");
    }
    if (!safeEqual(user.toLowerCase(), expectedUser.toLowerCase()) || !safeEqual(pass, expectedPass)) {
      loginLimit.failed(req.ip);
      log.warn("Inloggning misslyckades: fel användarnamn eller lösenord.");
      return res.redirect("/login?error=1");
    }
    loginLimit.succeeded(req.ip);
    res.setHeader("Set-Cookie", sessionCookie(await data.userForPassword()));
    res.redirect(safeNext(req.body?.next));
  });

  /* ---------- Google and Apple login ---------- */

  const providers = {
    google: { auth: googleAuth, redirectUri: env.GOOGLE_REDIRECT_URI, userFor: data.userForGoogle },
    apple: { auth: appleAuth, redirectUri: env.APPLE_REDIRECT_URI, userFor: data.userForApple },
  };
  // Apple answers with a POST from its own site, and browsers only send
  // SameSite=None cookies with that. The cookie is signed and short-lived, and
  // useless without the matching answer from the provider.
  const oauthCookie = (name, value, maxAge) => {
    const text = cookie(OAUTH_COOKIE, value, maxAge, "/auth");
    return name === "apple" ? `${text.replace("SameSite=Lax", "SameSite=None").replace("; Secure", "")}; Secure` : text;
  };

  async function startLogin(name, req, res) {
    const { auth, redirectUri } = providers[name];
    if (!auth) return res.status(404).send(`${name} login is not configured.`);
    try {
      const uri = redirectUri || `${req.protocol}://${req.get("host")}/auth/${name}/callback`;
      const { url, checks } = await auth.start({ redirectUri: uri });
      const pending = { ...checks, provider: name, uri, next: safeNext(req.query.next), exp: Date.now() + 10 * 60 * 1000 };
      res.setHeader("Set-Cookie", oauthCookie(name, pending, 600));
      res.redirect(url);
    } catch (err) {
      log.error(`${name} login could not start: ${err.message}`);
      res.redirect(`/login?error=${name}`);
    }
  }

  // `answer` is what the provider sent back: state and code, or error.
  async function finishLogin(name, answer, req, res) {
    const { auth, userFor } = providers[name];
    const pending = unsign(parseCookies(req)[OAUTH_COOKIE]);
    const clear = oauthCookie(name, null, 0);
    // 303 so that the browser follows Apple's POST with a GET.
    const go = (url) => res.redirect(name === "apple" ? 303 : 302, url);
    res.setHeader("Set-Cookie", clear);
    if (!auth || !pending || pending.provider !== name) return go(`/login?error=${name}`);
    if (answer.get("error")) return go(`/login?next=${encodeURIComponent(pending.next)}`);
    try {
      const callbackUrl = new URL(pending.uri);
      callbackUrl.search = answer.toString();
      const claims = await auth.finish({ callbackUrl, checks: pending });
      if (!claims.sub || !claims.email || !claims.emailVerified) return go(`/login?error=${name}`);
      if (!isAllowed(claims.email)) {
        log.warn(`${name} login refused for ${claims.email}: not in ALLOWED_EMAILS.`);
        return go("/login?error=denied");
      }
      // The first ADMIN_EMAIL owns the plan from before multi-user support.
      const user = await userFor(claims, { claimsOwner: (email) => email === adminEmails[0] });
      res.setHeader("Set-Cookie", [clear, sessionCookie(user)]);
      go(pending.next);
    } catch (err) {
      log.error(`${name} login failed: ${err.message}`);
      go(`/login?error=${name}`);
    }
  }

  app.get("/auth/google", (req, res) => startLogin("google", req, res));
  app.get("/auth/google/callback", (req, res) => finishLogin("google", new URL(req.originalUrl, "http://x").searchParams, req, res));
  app.get("/auth/apple", (req, res) => startLogin("apple", req, res));
  app.post("/auth/apple/callback", (req, res) => {
    const answer = new URLSearchParams();
    for (const key of ["code", "state", "error"]) if (typeof req.body?.[key] === "string") answer.set(key, req.body[key]);
    return finishLogin("apple", answer, req, res);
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
      if (error.message === "too large") return res.status(413).json({ error: "The plan is too large." });
      log.error(error);
      res.status(500).json({ error: "Could not save the plan." });
    }
  });

  // Deletes the account and its data. False for the owner account.
  async function deleteAccount(user) {
    const deleted = await data.deleteAccount(user.id);
    if (!deleted) return false;
    if (deleted.appleToken && appleAuth) {
      // Best effort: the account is gone here even if Apple cannot be reached.
      await appleAuth.revoke(deleted.appleToken).catch((err) => log.error(`Apple login could not be revoked: ${err.message}`));
    }
    return true;
  }

  app.delete("/api/account", requireUserApi, async (req, res) => {
    if (!(await deleteAccount(req.user))) return res.status(403).json({ error: "The owner account cannot be deleted." });
    res.setHeader("Set-Cookie", cookie(COOKIE, null, 0));
    res.status(204).end();
  });

  // Phones connected with the MX Training app, and a way to disconnect them all
  // from here, e.g. when a phone is lost.
  app.get("/api/account/phones", requireUserApi, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ phones: (req.user.appTokens || []).map((x) => ({ connectedAt: x.createdAt })) });
  });

  app.delete("/api/account/phones", requireUserApi, async (req, res) => {
    await data.removeAppTokens(req.user.id);
    res.status(204).end();
  });

  // MX Training, the iPhone app: connecting it and its own small API.
  app.use(createAppApi({ data, currentUser, deleteAccount, clearSession: () => cookie(COOKIE, null, 0) }));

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
  app.locals.config = { google: Boolean(googleAuth), apple: Boolean(appleAuth), password: passwordLogin, adminEmails };
  return app;
}

const app = createApp();

export { app, publicPlan };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) app.listen(PORT, async () => {
  const { google, apple, password, adminEmails } = app.locals.config;
  console.log(`Inloggning: Google ${google ? "på" : "av (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET saknas)"}, Apple ${apple ? "på" : "av"}, lösenord ${password ? "på" : "av"}, ADMIN_EMAIL ${adminEmails.length ? "satt" : "saknas"}, SESSION_SECRET ${process.env.SESSION_SECRET ? "satt" : "saknas (alla loggas ut vid omstart)"}`);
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
