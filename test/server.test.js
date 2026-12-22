import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const key of ["RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID", "RAILWAY_VOLUME_MOUNT_PATH", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) delete process.env[key];
// server.js builds a default app from the environment on import; point it at a
// throwaway folder. Every test below builds its own app with createApp().
const IMPORT_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mx-cal-import-"));
process.env.DATA_DIR = IMPORT_DIR;
const { createApp } = await import("../server.js");

const quiet = { log() {}, warn() {}, error() {} };

// The old single-user plan, as it lies in plan.json before this change.
const PLAN = {
  comps: [
    { id: "c1", name: "SM Enduro 1", type: "SM", status: "Anmäld", date: "2027-04-10", end: "", place: "Ludvika", hours: 3.5, note: "Startnummer 42, privat" },
    { id: "c2", name: "Hemlig idé", type: "Lokal", status: "Idé", date: "2027-05-01", end: "", place: "", hours: "", note: "kanske" },
    { id: "c3", name: "Inställd", type: "Lokal", status: "Struken", date: "2027-06-01", end: "", place: "", hours: "", note: "" },
    { id: "c4", name: "Okänd status", type: "Lokal", status: "Privat", date: "2027-07-01", end: "", place: "", hours: "", note: "" },
    { id: "c5", name: "Klassiker", type: "Klassiker", status: "Genomförd", date: "2027-08-01", end: "2027-08-02", place: "Tranås", hours: 6, note: "Kom 12:a" },
  ],
  trainings: [{ id: "t1", seriesId: "s1", date: "2027-01-05", type: "Cross", hours: 1.5, done: true, note: "ont i handleden" }],
  settings: { weeklyGoal: 8, types: ["Cross", "Gym"] },
};

const PEOPLE = {
  jonas: { sub: "g-jonas", email: "jonas@example.com", emailVerified: true, name: "Jonas" },
  anna: { sub: "g-anna", email: "anna@example.com", emailVerified: true, name: "Anna </script><b>" },
  bob: { sub: "g-bob", email: "bob@other.org", emailVerified: true, name: "Bob" },
  unverified: { sub: "g-x", email: "x@example.com", emailVerified: false, name: "X" },
};

// Stands in for Google: the "code" in the callback names the person.
const fakeGoogle = {
  async start({ redirectUri }) {
    return { url: `https://accounts.google.test/auth?redirect_uri=${encodeURIComponent(redirectUri)}`, checks: { state: "st-1", nonce: "n-1", verifier: "v-1" } };
  },
  async finish({ callbackUrl, checks }) {
    if (callbackUrl.searchParams.get("state") !== checks.state) throw new Error("state mismatch");
    const person = PEOPLE[callbackUrl.searchParams.get("code")];
    if (!person) throw new Error("bad code");
    return person;
  },
};

let dir, server, base;

async function start(env = {}, { legacy = PLAN, version = 3 } = {}) {
  if (legacy !== false) await fs.writeFile(path.join(dir, "plan.json"), JSON.stringify({ version, updatedAt: "2026-12-01T10:00:00.000Z", plan: legacy }));
  const app = createApp({
    dataDir: dir,
    persistent: true,
    google: fakeGoogle,
    log: quiet,
    env: { ADMIN_USER: "admin", ADMIN_PASSWORD: "hemligt", SESSION_SECRET: "test-secret", ADMIN_EMAIL: "jonas@example.com", ...env },
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return app;
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mx-cal-test-"));
});

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
  await fs.rm(dir, { recursive: true, force: true });
});

function req(url, { cookie, ...opts } = {}) {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  return fetch(base + url, { redirect: "manual", ...opts, headers });
}

const cookieOf = (res, name) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .find((c) => c.startsWith(name + "=") && c.length > name.length + 1);

async function passwordLogin() {
  const res = await req("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=admin&password=hemligt&next=/",
  });
  assert.equal(res.status, 302);
  return cookieOf(res, "enduro_session");
}

async function googleLogin(code, next = "/") {
  const first = await req(`/auth/google?next=${encodeURIComponent(next)}`);
  assert.equal(first.status, 302);
  assert.match(first.headers.get("location"), /^https:\/\/accounts\.google\.test\/auth\?redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fauth%2Fgoogle%2Fcallback$/);
  const pending = cookieOf(first, "enduro_oauth");
  assert.ok(pending);
  const res = await req(`/auth/google/callback?code=${code}&state=st-1`, { cookie: pending });
  return { res, cookie: cookieOf(res, "enduro_session") };
}

async function loginAs(code) {
  const { res, cookie } = await googleLogin(code);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/");
  assert.ok(cookie, `no session for ${code}`);
  return cookie;
}

async function getPlan(cookie) {
  const res = await req("/api/plan", { cookie });
  assert.equal(res.status, 200);
  return res.json();
}

function putPlan(cookie, version, plan) {
  return req("/api/plan", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version, plan }),
  });
}

const byId = (plan, id) => plan.comps.find((c) => c.id === id);
const publicPlan = async () => (await req("/api/public/plan")).json();

/* ---------- migration of the single-user plan ---------- */

test("the old plan.json moves to the owner account without loss", async () => {
  await start();
  const before = await fs.readFile(path.join(dir, "plan.json"), "utf8");
  const got = await getPlan(await passwordLogin());
  assert.equal(got.version, "3.3");
  assert.deepEqual(got.plan, PLAN);
  assert.equal(got.me.id, "owner");
  assert.equal(got.me.admin, true);
  // The old file is left as it was, as a safety copy.
  assert.equal(await fs.readFile(path.join(dir, "plan.json"), "utf8"), before);
  const catalogue = JSON.parse(await fs.readFile(path.join(dir, "catalogue.json"), "utf8"));
  for (const c of catalogue.plan.comps) assert.deepEqual(Object.keys(c).sort(), ["date", "end", "id", "name", "place", "type"]);
});

test("the first Google login with ADMIN_EMAIL gets the old plan", async () => {
  await start();
  const cookie = await loginAs("jonas");
  const got = await getPlan(cookie);
  assert.deepEqual(got.plan, PLAN);
  assert.deepEqual(got.me, { id: "owner", name: "Jonas", email: "jonas@example.com", admin: true });
  // Password and Google login now reach the same account.
  assert.deepEqual((await getPlan(await passwordLogin())).plan, PLAN);
});

test("ADMIN_EMAIL set after a first Google login still moves that login to the old plan", async () => {
  await start({ ADMIN_EMAIL: "" });
  const early = await loginAs("jonas");
  assert.equal((await getPlan(early)).me.admin, false);
  await new Promise((resolve) => server.close(resolve));
  await start({ ADMIN_EMAIL: "jonas@example.com" }, { legacy: false });
  const got = await getPlan(await loginAs("jonas"));
  assert.equal(got.me.id, "owner");
  assert.deepEqual(got.plan, PLAN);
});

/* ---------- per-user isolation ---------- */

test("a new user sees the shared competitions but none of the owner's data", async () => {
  await start();
  const anna = await getPlan(await loginAs("anna"));
  assert.equal(anna.me.admin, false);
  assert.deepEqual(anna.plan.trainings, []);
  assert.deepEqual(anna.plan.settings, {});
  assert.deepEqual(anna.plan.comps.map((c) => c.id), ["c1", "c2", "c3", "c4", "c5"]);
  for (const c of anna.plan.comps) assert.equal(c.status, "Idé");
  const raw = JSON.stringify(anna);
  for (const secret of ["privat", "kanske", "ont i handleden", "Kom 12:a", "Anmäld", "Genomförd", "Struken", "weeklyGoal", "seriesId"]) {
    assert.ok(!raw.includes(secret), `leaks ${secret}`);
  }
});

test("each user's statuses, notes, practices, settings and own competitions stay their own", async () => {
  await start();
  const annaCookie = await loginAs("anna");
  const bobCookie = await loginAs("bob");
  const ownerCookie = await passwordLogin();

  const anna = await getPlan(annaCookie);
  byId(anna.plan, "c2").status = "Anmäld";
  byId(anna.plan, "c2").note = "Annas anteckning";
  anna.plan.comps.push({ id: "a1", name: "Annas klubbträff", type: "Lokal", status: "Planerad", date: "2027-03-03", place: "Hemma", private: true });
  anna.plan.trainings.push({ id: "at1", date: "2027-02-02", type: "Gym", hours: 1, done: false, note: "Annas pass" });
  anna.plan.settings = { weeklyTarget: 4 };
  const put = await putPlan(annaCookie, anna.version, anna.plan);
  assert.equal(put.status, 200);
  assert.equal((await put.json()).version, "3.1");

  const annaAgain = await getPlan(annaCookie);
  assert.equal(byId(annaAgain.plan, "c2").status, "Anmäld");
  assert.equal(byId(annaAgain.plan, "a1").private, true);
  assert.equal(annaAgain.plan.trainings[0].note, "Annas pass");
  assert.deepEqual(annaAgain.plan.settings, { weeklyTarget: 4 });

  for (const cookie of [bobCookie, ownerCookie]) {
    const other = await getPlan(cookie);
    const raw = JSON.stringify(other);
    for (const secret of ["Annas anteckning", "Annas klubbträff", "Annas pass", "weeklyTarget"]) assert.ok(!raw.includes(secret), `leaks ${secret}`);
  }
  assert.equal(byId((await getPlan(ownerCookie)).plan, "c2").status, "Idé");
  assert.equal(byId((await getPlan(ownerCookie)).plan, "c2").note, "kanske");

  // Private competitions are not in the public calendar either.
  assert.ok(!JSON.stringify(await publicPlan()).includes("Annas"));
});

test("a non-admin cannot change or remove shared competitions", async () => {
  await start();
  const cookie = await loginAs("anna");
  const anna = await getPlan(cookie);
  const before = await publicPlan();
  byId(anna.plan, "c1").name = "Omdöpt";
  byId(anna.plan, "c1").date = "2027-12-24";
  byId(anna.plan, "c1").status = "Planerad";
  anna.plan.comps = anna.plan.comps.filter((c) => c.id !== "c3");
  assert.equal((await putPlan(cookie, anna.version, anna.plan)).status, 200);

  assert.deepEqual(await publicPlan(), before);
  const after = await getPlan(cookie);
  assert.equal(byId(after.plan, "c1").name, "SM Enduro 1");
  assert.equal(byId(after.plan, "c1").date, "2027-04-10");
  assert.equal(byId(after.plan, "c1").status, "Planerad");
  assert.ok(byId(after.plan, "c3"), "c3 is still there");
  // Her new competitions are private, not added to the catalogue.
  after.plan.comps.push({ id: "n1", name: "Ny", type: "Lokal", status: "Planerad", date: "2027-09-09", private: true });
  // Without the private mark it cannot sneak into the catalogue either.
  after.plan.comps.push({ id: "n2", name: "Smyg", type: "SM", status: "Planerad", date: "2027-09-10" });
  assert.equal((await putPlan(cookie, after.version, after.plan)).status, 200);
  assert.deepEqual(await publicPlan(), before);
  const last = await getPlan(cookie);
  assert.equal(byId(last.plan, "n1").private, true);
  assert.equal(byId(last.plan, "n2"), undefined);
});

test("an admin's catalogue changes reach everyone, without blocking their saves", async () => {
  await start();
  const annaCookie = await loginAs("anna");
  const ownerCookie = await passwordLogin();
  const anna = await getPlan(annaCookie);

  const owner = await getPlan(ownerCookie);
  owner.plan.comps.push({ id: "c6", name: "Ny SM", type: "SM", status: "Planerad", date: "2027-09-01", place: "Malung" });
  byId(owner.plan, "c1").place = "Hedemora";
  owner.plan.comps = owner.plan.comps.filter((c) => c.id !== "c4");
  const put = await putPlan(ownerCookie, owner.version, owner.plan);
  assert.equal(put.status, 200);
  assert.equal((await put.json()).version, "4.4");

  const pub = await publicPlan();
  assert.deepEqual(pub.plan.comps.map((c) => c.id), ["c1", "c2", "c3", "c5", "c6"]);
  assert.equal(byId(pub.plan, "c1").place, "Hedemora");

  // Anna saves from her stale copy: accepted, and she gets the fresh plan back.
  byId(anna.plan, "c5").status = "Planerad";
  const res = await putPlan(annaCookie, anna.version, anna.plan);
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.equal(saved.version, "4.1");
  assert.deepEqual(saved.plan.comps.map((c) => c.id), ["c1", "c2", "c3", "c5", "c6"]);
  assert.equal(byId(saved.plan, "c5").status, "Planerad");
  assert.equal(byId(saved.plan, "c1").place, "Hedemora");
});

test("saving from an outdated copy of your own plan gives 409 with the latest plan", async () => {
  await start();
  const cookie = await loginAs("anna");
  const first = await getPlan(cookie);
  assert.equal((await putPlan(cookie, first.version, { ...first.plan, trainings: [{ id: "x", date: "2027-01-01", hours: 1 }] })).status, 200);
  const res = await putPlan(cookie, first.version, first.plan);
  assert.equal(res.status, 409);
  const latest = await res.json();
  assert.equal(latest.version, "3.1");
  assert.equal(latest.plan.trainings.length, 1);
  // A plain number from an old browser cache is a conflict too, never a blind overwrite.
  assert.equal((await putPlan(cookie, 1, first.plan)).status, 409);
});

test("two admins: a catalogue edit from an outdated copy gives 409", async () => {
  await start({ ADMIN_EMAIL: "jonas@example.com, anna@example.com" });
  const annaCookie = await loginAs("anna");
  const jonasCookie = await loginAs("jonas");
  const anna = await getPlan(annaCookie);
  const jonas = await getPlan(jonasCookie);
  assert.equal(anna.me.admin, true);
  assert.notEqual(anna.me.id, "owner", "only the first ADMIN_EMAIL gets the old plan");
  assert.equal(jonas.me.id, "owner");

  byId(jonas.plan, "c1").name = "SM Enduro 1 (flyttad)";
  assert.equal((await putPlan(jonasCookie, jonas.version, jonas.plan)).status, 200);
  byId(anna.plan, "c2").name = "Annas namn";
  const res = await putPlan(annaCookie, anna.version, anna.plan);
  assert.equal(res.status, 409);
  assert.equal(byId((await res.json()).plan, "c1").name, "SM Enduro 1 (flyttad)");
  assert.equal(byId((await publicPlan()).plan, "c2").name, "Hemlig idé");
});

/* ---------- Google login ---------- */

test("the Google callback needs the matching login cookie and state", async () => {
  await start();
  let res = await req("/auth/google/callback?code=anna&state=st-1");
  assert.equal(res.headers.get("location"), "/login?error=google");
  assert.equal(cookieOf(res, "enduro_session"), undefined);

  const first = await req("/auth/google");
  const pending = cookieOf(first, "enduro_oauth");
  res = await req("/auth/google/callback?code=anna&state=wrong", { cookie: pending });
  assert.equal(res.headers.get("location"), "/login?error=google");
  assert.equal(cookieOf(res, "enduro_session"), undefined);

  res = await req("/auth/google/callback?code=anna&state=st-1", { cookie: pending.replace(/.$/, (c) => (c === "A" ? "B" : "A")) });
  assert.equal(res.headers.get("location"), "/login?error=google");
});

test("Google login keeps a safe next path only", async () => {
  await start();
  for (const [next, expected] of [["/kalender", "/kalender"], ["//evil.example", "/"], ["https://evil.example", "/"]]) {
    const { res } = await googleLogin("anna", next);
    assert.equal(res.headers.get("location"), expected, next);
  }
});

test("unverified Google emails are refused", async () => {
  await start();
  const { res, cookie } = await googleLogin("unverified");
  assert.equal(res.headers.get("location"), "/login?error=google");
  assert.equal(cookie, undefined);
});

test("ALLOWED_EMAILS limits who can log in; admins always can", async () => {
  await start({ ALLOWED_EMAILS: "anna@example.com, @friends.se" });
  assert.ok(await loginAs("anna"));
  assert.ok(await loginAs("jonas"));
  const { res, cookie } = await googleLogin("bob");
  assert.equal(res.headers.get("location"), "/login?error=denied");
  assert.equal(cookie, undefined);
});

test("Google login is off without a client id and secret", async () => {
  server = createApp({ dataDir: dir, log: quiet, env: { SESSION_SECRET: "s" } }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await req("/auth/google")).status, 404);
  const page = await (await req("/login")).text();
  assert.match(page, /window\.AUTH = \{"google":false,"apple":false,"password":false\}/);
});

test("the login page and the app get what they need from the server", async () => {
  await start();
  assert.match(await (await req("/login")).text(), /window\.AUTH = \{"google":true,"apple":false,"password":true\}/);
  const page = await (await req("/", { cookie: await loginAs("anna") })).text();
  assert.match(page, /window\.ME = \{"id":"[0-9a-f]{16}","name":"Anna \\u003c\/script>\\u003cb>","email":"anna@example.com","admin":false\}/);
  assert.ok(!page.includes("Anna </script>"));
  assert.match(await (await req("/kalender")).text(), /window\.ME = null/);
});

test("a session for an account that no longer exists is logged out", async () => {
  await start();
  const cookie = await loginAs("anna");
  const users = JSON.parse(await fs.readFile(path.join(dir, "users.json"), "utf8"));
  users.users = users.users.filter((u) => u.sub !== "g-anna");
  await fs.writeFile(path.join(dir, "users.json"), JSON.stringify(users));
  assert.equal((await req("/api/plan", { cookie })).status, 401);
});

/* ---------- writes need a login ---------- */

test("PUT /api/plan without a login gives 401 and changes nothing", async () => {
  await start();
  await publicPlan();
  const before = await fs.readFile(path.join(dir, "catalogue.json"), "utf8");
  const res = await putPlan(undefined, "3.3", { comps: [], trainings: [], settings: {} });
  assert.equal(res.status, 401);
  assert.equal(await fs.readFile(path.join(dir, "catalogue.json"), "utf8"), before);
});

test("PUT /api/plan with a forged cookie gives 401", async () => {
  await start();
  const forged = ["enduro_session=ok", "enduro_session=ok.deadbeef", "enduro_admin=ok", "enduro_session=", `enduro_session=${Buffer.from('{"u":"owner"}').toString("base64url")}.abc`];
  for (const cookie of forged) {
    const res = await putPlan(cookie, "3.3", { comps: [], trainings: [], settings: {} });
    assert.equal(res.status, 401, cookie);
  }
  assert.equal((await publicPlan()).plan.comps.length, 5);
});

test("GET /api/plan without a login gives 401", async () => {
  await start();
  const res = await req("/api/plan");
  assert.equal(res.status, 401);
  assert.ok(!(await res.text()).includes("privat"));
});

test("the public API takes no writes", async () => {
  await start();
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const res = await req("/api/public/plan", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 3, plan: { comps: [], trainings: [], settings: {} } }),
    });
    assert.equal(res.status, 404, method);
  }
  assert.equal((await publicPlan()).plan.comps.length, 5);
});

test("a wrong password gives no cookie", async () => {
  await start();
  const res = await req("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=admin&password=fel",
  });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/login?error=1");
  assert.equal(cookieOf(res, "enduro_session"), undefined);
});

/* ---------- the public calendar ---------- */

test("/api/public/plan shows all competitions but no practices, statuses, notes or settings", async () => {
  await start();
  const res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const raw = await res.text();
  for (const secret of ["privat", "kanske", "ont i handleden", "Kom 12:a", "Cross", "Anmäld", "Genomförd", "Struken", "Privat", "weeklyGoal", "seriesId", "storage", dir]) {
    assert.ok(!raw.includes(secret), `leaks ${secret}`);
  }
  const { version, plan } = JSON.parse(raw);
  assert.equal(version, 3);
  assert.deepEqual(plan.settings, {});
  assert.deepEqual(plan.comps.map((c) => c.id), ["c1", "c2", "c3", "c4", "c5"]);
  for (const c of plan.comps) assert.deepEqual(Object.keys(c).sort(), ["date", "end", "id", "name", "place", "type"]);
  assert.deepEqual(plan.trainings, []);
});

test("/api/public/plan handles no data at all", async () => {
  await start({}, { legacy: false });
  const res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { version: 0, updatedAt: null, plan: { comps: [], trainings: [], settings: {} } });
});

test("/api/public/plan handles an old plan.json with no plan", async () => {
  await start({}, { legacy: null, version: 2 });
  assert.deepEqual((await publicPlan()).plan, { comps: [], trainings: [], settings: {} });
});

test("broken entries in the old plan do not crash or leak", async () => {
  await start({}, {
    legacy: {
      comps: [null, "x", { id: "c1", name: { note: "smygläcka" }, status: "Planerad", date: "2027-01-01" }],
      trainings: [null, { id: "t1", date: "2027-01-02", type: "Gym", hours: "2", done: "true", note: "nej" }],
    },
    version: 1,
  });
  const res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!raw.includes("smygläcka"));
  const { plan } = JSON.parse(raw);
  assert.equal(plan.comps.length, 1);
  assert.equal(plan.comps[0].name, "");
  assert.deepEqual(plan.trainings, []);
});

/* ---------- pages ---------- */

test("logged-out visitors land on the public calendar", async () => {
  await start();
  for (const url of ["/", "/index.html"]) {
    const res = await req(url);
    assert.equal(res.status, 302, url);
    assert.equal(res.headers.get("location"), "/kalender");
  }
  const res = await req("/kalender");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
});

test("index.html cannot be reached past the login via static files", async () => {
  await start();
  for (const url of ["/%69ndex.html", "/index.html/", "/login.html", "/img/../index.html", "/img/%2e%2e/index.html"]) {
    const res = await req(url);
    assert.ok(res.status === 302 || res.status === 404, `${url} gave ${res.status}`);
  }
  assert.equal((await req("/img/bg1.jpg")).status, 200);
});

test("responses have basic security headers", async () => {
  await start();
  const res = await req("/kalender");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-powered-by"), null);
});

test("the translations script is public, so the login page and public calendar can use it", async () => {
  await start();
  const res = await req("/i18n.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  const body = await res.text();
  assert.match(body, /window\.I18N/);
  assert.match(body, /en:\s*\{/);
  assert.match(body, /'login\.google'/);
});

test("every UI string exists in both Swedish and English", async () => {
  const src = await fs.readFile(new URL("../public/i18n.js", import.meta.url), "utf8");
  const window = {};
  new Function("window", "localStorage", "document", src)(window, { getItem() {}, setItem() {} }, { documentElement: { dataset: {} }, querySelectorAll: () => [] });
  for (const key of ["login.google", "login.apple", "login.errorGoogle", "login.errorApple", "set.delete", "set.deleteInfo", "set.confirmDelete", "login.errorDenied", "login.none", "login.or", "comps.private", "dlg.sharedLocked", "dlg.sharedAdmin", "dlg.privateComp"]) {
    window.I18N.setLang("sv");
    const sv = window.I18N.t(key);
    window.I18N.setLang("en");
    const en = window.I18N.t(key);
    assert.notEqual(sv, key, `sv ${key}`);
    assert.notEqual(en, key, `en ${key}`);
    assert.notEqual(sv, en, `${key} is not translated`);
  }
});

/* ---------- admin: users overview ---------- */

const adminUsers = (cookie) => req("/api/admin/users", { cookie });

test("the admin user list needs a login and an admin; others get 401/403", async () => {
  await start();
  assert.equal((await adminUsers()).status, 401);
  const anna = await loginAs("anna");
  const res = await adminUsers(anna);
  assert.equal(res.status, 403);
  assert.ok(!(await res.text()).includes("anna@example.com"));
  const owner = await getPlan(await passwordLogin());
  assert.equal((await req(`/api/admin/users/${owner.me.id}`, { cookie: anna })).status, 403);
  assert.equal((await req(`/api/admin/users/${owner.me.id}`)).status, 401);
  // A second admin from ADMIN_EMAIL gets in.
  await new Promise((resolve) => server.close(resolve));
  await start({ ADMIN_EMAIL: "jonas@example.com, anna@example.com" }, { legacy: false });
  assert.equal((await adminUsers(await loginAs("anna"))).status, 200);
});

test("admins see every user, when they signed in and what they have saved", async () => {
  await start();
  const anna = await loginAs("anna");
  await loginAs("anna");
  const annaPlan = await getPlan(anna);
  const comps = annaPlan.plan.comps.map((c) => (c.id === "c1" ? { ...c, status: "Anmäld", note: "kör!" } : c));
  comps.push({ id: "own1", name: "Klubbträning", type: "Lokal", date: "2027-03-01", end: "", place: "", status: "Planerad", private: true });
  const trainings = [
    { id: "t1", date: "2027-01-02", type: "Cross", hours: 2, done: true, note: "" },
    { id: "t2", date: "2027-01-03", type: "Gym", hours: 1.5, done: false, note: "" },
  ];
  assert.equal((await putPlan(anna, annaPlan.version, { comps, trainings, settings: { weeklyTarget: 5 } })).status, 200);

  const jonas = await loginAs("jonas");
  const res = await adminUsers(jonas);
  assert.equal(res.status, 200);
  const { users, catalogue } = await res.json();
  assert.equal(catalogue.comps, 5);
  const a = users.find((u) => u.email === "anna@example.com");
  assert.equal(a.loginCount, 2);
  assert.equal(a.lastLoginMethod, "google");
  assert.equal(a.admin, false);
  assert.ok(a.createdAt && a.lastLogin && a.lastSeen);
  assert.deepEqual({ ...a.data, updatedAt: undefined }, { updatedAt: undefined, saves: 1, compsTakingPart: 2, privateComps: 1, trainings: 2, trainingsDone: 1, trainingHours: 3.5 });
  const owner = users.find((u) => u.id === "owner");
  assert.equal(owner.admin, true);
  assert.equal(owner.loginCount, 1);
  assert.equal(owner.data.trainings, 1);

  // Drill-down: Anna's plan as she sees it, read-only.
  const detail = await (await req(`/api/admin/users/${a.id}`, { cookie: jonas })).json();
  assert.equal(detail.user.email, "anna@example.com");
  assert.equal(detail.plan.comps.find((c) => c.id === "c1").note, "kör!");
  assert.deepEqual(detail.plan.trainings, trainings);
  assert.equal((await req("/api/admin/users/nobody", { cookie: jonas })).status, 404);
  assert.equal((await req("/api/admin/users/..%2Fcatalogue", { cookie: jonas })).status, 404);
  // There is no way to write through the admin API.
  assert.equal((await req(`/api/admin/users/${a.id}`, { method: "PUT", cookie: jonas })).status, 404);
});

test("accounts from before login tracking are listed without a login count", async () => {
  await start();
  await loginAs("anna");
  // Make Anna's account look like one created before this change.
  const file = path.join(dir, "users.json");
  const users = JSON.parse(await fs.readFile(file, "utf8"));
  for (const u of users.users) if (u.sub === "g-anna") for (const k of ["loginCount", "countedSince", "lastLoginMethod", "lastSeen"]) delete u[k];
  await fs.writeFile(file, JSON.stringify(users));

  const jonas = await loginAs("jonas");
  let anna = (await (await adminUsers(jonas)).json()).users.find((u) => u.email === "anna@example.com");
  assert.equal(anna.loginCount, null);
  assert.equal(anna.lastSeen, anna.lastLogin);
  await loginAs("anna");
  anna = (await (await adminUsers(jonas)).json()).users.find((u) => u.email === "anna@example.com");
  assert.equal(anna.loginCount, 1);
  assert.ok(anna.countedSince >= anna.createdAt);
});

test("password logins are recorded on the owner account", async () => {
  await start();
  const cookie = await passwordLogin();
  await passwordLogin();
  const owner = (await (await adminUsers(cookie)).json()).users.find((u) => u.id === "owner");
  assert.equal(owner.loginCount, 2);
  assert.equal(owner.lastLoginMethod, "password");
});

test("admin UI strings exist in both languages", async () => {
  const src = await fs.readFile(new URL("../public/i18n.js", import.meta.url), "utf8");
  const window = {};
  new Function("window", "localStorage", "document", src)(window, { getItem() {}, setItem() {} }, { documentElement: { dataset: {} }, querySelectorAll: () => [] });
  const keys = [...src.matchAll(/'(admin\.[\w.]+)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 20);
  for (const key of keys) {
    for (const lang of ["sv", "en"]) {
      window.I18N.setLang(lang);
      assert.notEqual(window.I18N.t(key), key, `${lang} ${key}`);
    }
  }
  const page = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  for (const [, key] of page.matchAll(/t\('(admin\.[\w.]*\w)'/g)) assert.ok(keys.includes(key), `missing ${key}`);
});
