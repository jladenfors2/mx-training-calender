import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Miljön måste vara satt innan server.js laddas, eftersom den läses vid import.
const DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mx-cal-test-"));
process.env.DATA_DIR = DATA_DIR;
process.env.ADMIN_USER = "admin";
process.env.ADMIN_PASSWORD = "hemligt";
process.env.SESSION_SECRET = "test-secret";
for (const key of ["RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID", "RAILWAY_VOLUME_MOUNT_PATH"]) delete process.env[key];

const { app } = await import("../server.js");
const DATA_FILE = path.join(DATA_DIR, "plan.json");

let server, base, adminCookie;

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

async function writePlan(store) {
  await fs.writeFile(DATA_FILE, JSON.stringify(store));
}

function req(url, { cookie, ...opts } = {}) {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  return fetch(base + url, { redirect: "manual", ...opts, headers });
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await req("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=admin&password=hemligt&next=/",
  });
  assert.equal(res.status, 302);
  adminCookie = res.headers.get("set-cookie").split(";")[0];
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(DATA_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await writePlan({ version: 3, updatedAt: "2026-12-01T10:00:00.000Z", plan: PLAN });
});

/* ---------- skrivningar kräver inloggning ---------- */

test("PUT /api/plan utan inloggning ger 401 och ändrar inget", async () => {
  const before = await fs.readFile(DATA_FILE, "utf8");
  const res = await req("/api/plan", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 3, plan: { comps: [], trainings: [], settings: {} } }),
  });
  assert.equal(res.status, 401);
  assert.equal(await fs.readFile(DATA_FILE, "utf8"), before);
});

test("PUT /api/plan med förfalskad cookie ger 401", async () => {
  for (const cookie of ["enduro_admin=ok", "enduro_admin=ok.deadbeef", "enduro_admin=admin.abc", "enduro_admin="]) {
    const res = await req("/api/plan", {
      method: "PUT",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 3, plan: { comps: [], trainings: [], settings: {} } }),
    });
    assert.equal(res.status, 401, cookie);
  }
  const store = JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
  assert.equal(store.version, 3);
});

test("GET /api/plan utan inloggning ger 401", async () => {
  const res = await req("/api/plan");
  assert.equal(res.status, 401);
  const body = await res.text();
  assert.ok(!body.includes("privat"));
});

test("den publika API:n tar inte emot skrivningar", async () => {
  const before = await fs.readFile(DATA_FILE, "utf8");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const res = await req("/api/public/plan", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 3, plan: { comps: [], trainings: [], settings: {} } }),
    });
    assert.equal(res.status, 404, method);
  }
  assert.equal(await fs.readFile(DATA_FILE, "utf8"), before);
});

test("inloggad kan spara, och versionen räknas upp", async () => {
  const res = await req("/api/plan", {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 3, plan: { comps: [], trainings: [], settings: {} } }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).version, 4);
});

test("fel lösenord ger ingen cookie", async () => {
  const res = await req("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=admin&password=fel",
  });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/login?error=1");
  assert.equal(res.headers.get("set-cookie"), null);
});

/* ---------- den publika kalendern ---------- */

test("/api/public/plan visar alla tävlingar men inga pass, statusar, anteckningar eller inställningar", async () => {
  const res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const raw = await res.text();
  for (const secret of ["privat", "kanske", "ont i handleden", "Kom 12:a", "Cross", "Anmäld", "Genomförd", "Struken", "Privat", "weeklyGoal", "seriesId", "storage", DATA_DIR]) {
    assert.ok(!raw.includes(secret), `läcker ${secret}`);
  }
  const { version, plan } = JSON.parse(raw);
  assert.equal(version, 3);
  assert.deepEqual(plan.settings, {});
  // Den publika kalendern är en katalog: alla tävlingar, oavsett om jag deltar.
  assert.deepEqual(plan.comps.map((c) => c.id), ["c1", "c2", "c3", "c4", "c5"]);
  for (const c of plan.comps) assert.deepEqual(Object.keys(c).sort(), ["date", "end", "id", "name", "place", "type"]);
  assert.deepEqual(plan.trainings, []);
});

test("/api/public/plan klarar en tom plan", async () => {
  await fs.rm(DATA_FILE, { force: true });
  let res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { version: 0, updatedAt: null, plan: { comps: [], trainings: [], settings: {} } });

  await writePlan({ version: 2, updatedAt: null, plan: null });
  res = await req("/api/public/plan");
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).plan, { comps: [], trainings: [], settings: {} });
});

test("/api/public/plan tål trasiga poster utan att krascha", async () => {
  await writePlan({
    version: 1,
    plan: {
      comps: [null, "x", { id: "c1", name: { note: "smygläcka" }, status: "Planerad", date: "2027-01-01" }],
      trainings: [null, { id: "t1", date: "2027-01-02", type: "Gym", hours: "2", done: "true", note: "nej" }],
    },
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

/* ---------- sidor ---------- */

test("utloggad hamnar på den publika kalendern", async () => {
  for (const url of ["/", "/index.html"]) {
    const res = await req(url);
    assert.equal(res.status, 302, url);
    assert.equal(res.headers.get("location"), "/kalender");
  }
  const res = await req("/kalender");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
});

test("index.html går inte att nå förbi inloggningen via statiska filer", async () => {
  for (const url of ["/%69ndex.html", "/index.html/", "/login.html", "/img/../index.html", "/img/%2e%2e/index.html"]) {
    const res = await req(url);
    assert.ok(res.status === 302 || res.status === 404, `${url} gav ${res.status}`);
  }
  assert.equal((await req("/img/bg1.jpg")).status, 200);
});

test("svaren har grundläggande säkerhetshuvuden", async () => {
  const res = await req("/kalender");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-powered-by"), null);
});

test("the translations script is public, so the login page and public calendar can use it", async () => {
  const res = await req("/i18n.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  const body = await res.text();
  assert.match(body, /window\.I18N/);
  assert.match(body, /en:\s*\{/);
});
