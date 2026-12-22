import { createHash, randomBytes } from "crypto";
import express from "express";

/* ---------- MX Training, the iPhone app ----------
   The app never sees the user's Google login or password. It opens
   /app/connect in the system's browser sheet, where the user logs in here as
   usual and approves the app:

     1. GET  /app/connect?challenge&state   approval page (after login)
     2. POST /app/connect                   back to mxtraining://connected?code&state
     3. POST /api/app/token {code, verifier}  the code is swapped for a token

   The code is valid for five minutes, once, and only together with the
   verifier behind the challenge (PKCE, S256), so another app that catches the
   mxtraining:// link cannot use it. Tokens are random and only their hash is
   stored, on the user's account. The app sends "Authorization: Bearer <token>".

     GET    /api/app/calendar    competitions the user takes part in + practices
     POST   /api/app/trainings   adds a finished session (safe to repeat)
     DELETE /api/app/token       disconnects this phone
     DELETE /api/app/account     deletes the account and all its data           */

export const APP_CALLBACK = "mxtraining://connected";
const CODE_MAX_AGE = 5 * 60 * 1000;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const STATE = /^[A-Za-z0-9_-]{16,128}$/;
const SESSION_ID = /^[a-z0-9-]{8,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Same as the client's default settings, for users who have not saved any.
const DEFAULT_TYPES = ["Enduro/terräng", "Teknik", "Bana/MX", "Kondition", "Styrka", "Rörlighet/återhämtning"];

const TEXTS = {
  sv: {
    title: "Anslut MX Training",
    text: "Appen MX Training vill visa dina tävlingar och träningspass och lägga till pass som du har kört.",
    account: "Inloggad som",
    allow: "Anslut",
    other: "Använd ett annat konto",
    bad: "Länken från appen är ogiltig. Gå tillbaka till MX Training och försök igen.",
  },
  en: {
    title: "Connect MX Training",
    text: "The MX Training app wants to show your competitions and practices, and to add sessions you have ridden.",
    account: "Logged in as",
    allow: "Connect",
    other: "Use another account",
    bad: "The link from the app is not valid. Go back to MX Training and try again.",
  },
};

const sha256 = (value) => createHash("sha256").update(value).digest("base64url");
const string = (value) => (typeof value === "string" ? value : "");
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function isDate(value) {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function page(t, lang, body) {
  return `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t.title}</title>
<style>
:root{color-scheme:light dark;--surface:#fff;--text:#191919;--text2:#666;--line:#e2e2dc;--accent:#257de0}
@media (prefers-color-scheme:dark){:root{--surface:#1c1c1c;--text:#efefef;--text2:#9c9c9c;--line:#333;--accent:#338ced}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.45 system-ui,-apple-system,sans-serif;color:var(--text);display:grid;place-items:center;min-height:100vh;padding:20px;background:linear-gradient(180deg,rgba(0,0,0,.15),rgba(0,0,0,.55)),url(/img/bg1.jpg) center 35%/cover fixed #111}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:24px;width:min(380px,100%)}
h1{font-size:22px;margin:0 0 8px}p{color:var(--text2);margin:0 0 18px}b{color:var(--text);overflow-wrap:anywhere}
button{font:inherit;width:100%;padding:12px;border-radius:8px;border:0;background:var(--accent);color:#fff;cursor:pointer}
button.plain{background:none;color:var(--accent);margin-top:6px}
</style></head><body><main class="card"><h1>${t.title}</h1>${body}</main></body></html>`;
}

export function createAppApi({ data, currentUser, clearSession, deleteAccount }) {
  const router = express.Router();
  // Approved codes waiting to be swapped. Kept in memory: a restart only means
  // that someone in the middle of connecting has to try again.
  const codes = new Map();

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  function language(req) {
    const lang = req.query.lang ?? req.body?.lang;
    return lang === "en" ? "en" : "sv";
  }

  // The app's request, or null after answering 400.
  function connectRequest(req, res) {
    const source = req.method === "POST" ? req.body || {} : req.query;
    const challenge = string(source.challenge);
    const state = string(source.state);
    const lang = language(req);
    if (CHALLENGE.test(challenge) && STATE.test(state)) {
      return { challenge, state, lang, url: `/app/connect?${new URLSearchParams({ challenge, state, lang })}` };
    }
    res.status(400).type("html").send(page(TEXTS[lang], lang, `<p>${TEXTS[lang].bad}</p>`));
    return null;
  }

  const toLogin = (res, url) => res.redirect(`/login?next=${encodeURIComponent(url)}`);

  router.get("/app/connect", wrap(async (req, res) => {
    const request = connectRequest(req, res);
    if (!request) return;
    const user = await currentUser(req);
    if (!user) return toLogin(res, request.url);
    const t = TEXTS[request.lang];
    const hidden = ["challenge", "state", "lang"].map((k) => `<input type="hidden" name="${k}" value="${esc(request[k])}">`).join("");
    res.set("Cache-Control", "no-store");
    res.type("html").send(page(t, request.lang, `<p>${t.text}</p><p>${t.account} <b>${esc(user.email || user.name || user.id)}</b></p>
<form method="post" action="/app/connect">${hidden}<button name="action" value="allow">${t.allow}</button><button class="plain" name="action" value="other">${t.other}</button></form>`));
  }));

  // The session cookie is SameSite=Lax, so another site cannot post this form
  // on behalf of a logged-in user.
  router.post("/app/connect", wrap(async (req, res) => {
    const request = connectRequest(req, res);
    if (!request) return;
    if (req.body.action === "other") {
      res.setHeader("Set-Cookie", clearSession());
      return toLogin(res, request.url);
    }
    const user = await currentUser(req);
    if (!user) return toLogin(res, request.url);
    const now = Date.now();
    for (const [key, value] of codes) if (value.exp < now) codes.delete(key);
    const code = randomBytes(32).toString("base64url");
    codes.set(sha256(code), { userId: user.id, challenge: request.challenge, exp: now + CODE_MAX_AGE });
    res.set("Cache-Control", "no-store");
    res.redirect(303, `${APP_CALLBACK}?${new URLSearchParams({ code, state: request.state })}`);
  }));

  router.post("/api/app/token", wrap(async (req, res) => {
    const key = sha256(string(req.body?.code));
    const pending = codes.get(key);
    // One try per code, whether it succeeds or not.
    codes.delete(key);
    if (!pending || pending.exp < Date.now() || sha256(string(req.body?.verifier)) !== pending.challenge) {
      return res.status(400).json({ error: "Invalid or expired code." });
    }
    const token = randomBytes(32).toString("base64url");
    const user = await data.addAppToken(pending.userId, sha256(token));
    if (!user) return res.status(400).json({ error: "Invalid or expired code." });
    res.set("Cache-Control", "no-store");
    res.json({ token, account: user.email || user.name || "" });
  }));

  async function requireApp(req, res, next) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "")?.[1];
    req.tokenHash = token ? sha256(token) : null;
    req.user = token ? await data.userForAppToken(req.tokenHash) : null;
    if (!req.user) return res.status(401).json({ error: "Not connected." });
    await data.touch(req.user.id);
    next();
  }

  router.delete("/api/app/token", wrap(requireApp), wrap(async (req, res) => {
    await data.removeAppToken(req.tokenHash);
    res.status(204).end();
  }));

  router.delete("/api/app/account", wrap(requireApp), wrap(async (req, res) => {
    if (!(await deleteAccount(req.user))) return res.status(403).json({ error: "The owner account cannot be deleted." });
    res.status(204).end();
  }));

  // What the user's own calendar shows: competitions they take part in and all
  // their practices. Notes stay on the website.
  async function calendar(user) {
    const { plan, updatedAt } = await data.mergedPlan(user.id);
    const types = Array.isArray(plan.settings.types) ? plan.settings.types.filter((x) => typeof x === "string" && x) : [];
    return {
      account: user.email || user.name || "",
      updatedAt,
      trainingTypes: types.length ? types : DEFAULT_TYPES,
      competitions: plan.comps
        .filter((c) => data.takesPart(c) && isDate(string(c.date)))
        .map((c) => ({
          id: String(c.id),
          name: string(c.name),
          type: string(c.type),
          status: c.status,
          date: c.date,
          end: isDate(string(c.end)) && c.end > c.date ? c.end : null,
          place: string(c.place),
        })),
      trainings: plan.trainings
        .filter((x) => x && typeof x === "object" && isDate(string(x.date)))
        .map((x) => ({
          id: String(x.id),
          type: string(x.type),
          date: x.date,
          hours: Number(x.hours) || 0,
          done: Boolean(x.done),
          appSession: string(x.appSession) || null,
        })),
    };
  }

  router.get("/api/app/calendar", wrap(requireApp), wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await calendar(req.user));
  }));

  /* Adds a session ridden with the app as a finished practice, or, with
     `completes`, ticks off that planned practice instead so the hours are not
     counted twice. The same session is only added once. */
  router.post("/api/app/trainings", wrap(requireApp), wrap(async (req, res) => {
    const body = req.body || {};
    const session = string(body.session).toLowerCase();
    const type = string(body.type).trim().slice(0, 100);
    const note = string(body.note).trim().slice(0, 2000);
    const hours = Number(body.hours);
    if (!SESSION_ID.test(session) || !isDate(string(body.date)) || !type || !(hours > 0 && hours <= 24)) {
      return res.status(400).json({ error: "Invalid session." });
    }
    let added;
    try {
      added = await data.addAppSession(req.user.id, { session, date: body.date, type, hours, note, completes: string(body.completes) });
    } catch (error) {
      if (error.message === "too large") return res.status(413).json({ error: "The plan is too large." });
      throw error;
    }
    if (!added) return res.status(404).json({ error: "No such practice." });
    res.json(await calendar(req.user));
  }));

  return router;
}
