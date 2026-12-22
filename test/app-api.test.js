import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const key of ["RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID", "RAILWAY_VOLUME_MOUNT_PATH", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) delete process.env[key];
process.env.DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mx-app-import-"));
const { createApp } = await import("../server.js");

const quiet = { log() {}, warn() {}, error() {} };
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const STATE = "state-0123456789abcdef";
const SESSION = "7f3b2c1a-1111-4222-8333-444455556666";
const CONNECT = `/app/connect?challenge=${CHALLENGE}&state=${STATE}&lang=en`;

const PLAN = {
  comps: [
    { id: "c1", name: "SM Enduro 1", type: "SM", status: "Anmäld", date: "2027-04-10", end: "2027-04-11", place: "Ludvika", hours: 3.5, note: "Startnummer 42" },
    { id: "c2", name: "Bara en idé", type: "Lokal", status: "Idé", date: "2027-05-01", end: "", place: "", hours: "", note: "" },
    { id: "c3", name: "Struken", type: "Lokal", status: "Struken", date: "2027-06-01", end: "", place: "", hours: "", note: "" },
  ],
  trainings: [
    { id: "t1", seriesId: "s1", date: "2027-01-05", type: "Teknik", hours: 1.5, done: false, note: "ta med verktyg" },
    { id: "t2", date: "2027-01-07", type: "Styrka", hours: 1, done: true, note: "" },
  ],
  settings: { weeklyTarget: 8, types: ["Teknik", "Bana/MX"] },
};

let dir, server, base;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mx-app-test-"));
  await fs.writeFile(path.join(dir, "plan.json"), JSON.stringify({ version: 3, updatedAt: "2026-12-01T10:00:00.000Z", plan: PLAN }));
  await listen();
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

async function listen() {
  const app = createApp({ dataDir: dir, persistent: true, log: quiet, env: { ADMIN_USER: "admin", ADMIN_PASSWORD: "hemligt", SESSION_SECRET: "test-secret" } });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}

const req = (url, opts = {}) => fetch(base + url, { redirect: "manual", ...opts });
const form = (body, cookie) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(body).toString() });
const json = (body, token) => ({ method: "POST", headers: { "Content-Type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const bearer = (token, method = "GET") => ({ method, headers: { authorization: `Bearer ${token}` } });

async function login() {
  const res = await req("/login", form({ username: "admin", password: "hemligt", next: CONNECT }));
  assert.equal(res.headers.get("location"), CONNECT);
  return res.headers.getSetCookie()[0].split(";")[0];
}

async function approve(cookie) {
  const res = await req("/app/connect", form({ challenge: CHALLENGE, state: STATE, action: "allow" }, cookie));
  assert.equal(res.status, 303);
  const url = new URL(res.headers.get("location"));
  assert.equal(`${url.protocol}//${url.host}`, "mxtraining://connected");
  assert.equal(url.searchParams.get("state"), STATE);
  return url.searchParams.get("code");
}

async function connect() {
  const code = await approve(await login());
  const res = await req("/api/app/token", json({ code, verifier: VERIFIER }));
  assert.equal(res.status, 200);
  return (await res.json()).token;
}

const calendar = async (token) => (await req("/api/app/calendar", bearer(token))).json();
const training = (over = {}) => ({ session: SESSION, date: "2027-01-05", type: "Bana/MX", hours: 2.5, note: "Från appen", ...over });

test("connecting goes through the login and an approval page", async () => {
  const anonymous = await req(CONNECT);
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.headers.get("location"), `/login?next=${encodeURIComponent(CONNECT)}`);

  const cookie = await login();
  const page = await req(CONNECT, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Connect MX Training/);

  // Posting the approval without a login leads to the login, not to a code.
  const forged = await req("/app/connect", form({ challenge: CHALLENGE, state: STATE, action: "allow" }));
  assert.match(forged.headers.get("location"), /^\/login\?next=/);
});

test("'Use another account' logs out and asks for a login again", async () => {
  const res = await req("/app/connect", form({ challenge: CHALLENGE, state: STATE, action: "other" }, await login()));
  assert.match(res.headers.get("location"), /^\/login\?next=/);
  assert.match(res.headers.getSetCookie()[0], /^enduro_session=;.*Max-Age=0/);
});

test("a malformed or hostile connect link is refused and not echoed", async () => {
  for (const query of ["", `challenge=short&state=${STATE}`, `challenge=${CHALLENGE}&state=${encodeURIComponent('"><script>alert(1)</script>')}`]) {
    const res = await req(`/app/connect?${query}`);
    assert.equal(res.status, 400);
    assert.ok(!(await res.text()).includes("<script"));
  }
});

test("a code works once and only with the right verifier", async () => {
  const cookie = await login();
  const stolen = await approve(cookie);
  assert.equal((await req("/api/app/token", json({ code: stolen, verifier: "x".repeat(43) }))).status, 400);
  assert.equal((await req("/api/app/token", json({ code: stolen, verifier: VERIFIER }))).status, 400);

  const code = await approve(cookie);
  assert.equal((await req("/api/app/token", json({ code, verifier: VERIFIER }))).status, 200);
  assert.equal((await req("/api/app/token", json({ code, verifier: VERIFIER }))).status, 400);
  assert.equal((await req("/api/app/token", json({}))).status, 400);
});

test("the app sees practices and the competitions the user takes part in, without notes", async () => {
  const got = await calendar(await connect());
  assert.deepEqual(got.competitions, [{ id: "c1", name: "SM Enduro 1", type: "SM", status: "Anmäld", date: "2027-04-10", end: "2027-04-11", place: "Ludvika" }]);
  assert.deepEqual(got.trainings, [
    { id: "t1", type: "Teknik", date: "2027-01-05", hours: 1.5, done: false, appSession: null },
    { id: "t2", type: "Styrka", date: "2027-01-07", hours: 1, done: true, appSession: null },
  ]);
  assert.deepEqual(got.trainingTypes, ["Teknik", "Bana/MX"]);
  const raw = JSON.stringify(got);
  for (const secret of ["Startnummer", "verktyg", "weeklyTarget"]) assert.ok(!raw.includes(secret));
});

test("the app API needs a token, and a login cookie is not one", async () => {
  const cookie = await login();
  assert.equal((await req("/api/app/calendar")).status, 401);
  assert.equal((await req("/api/app/calendar", { headers: { cookie } })).status, 401);
  assert.equal((await req("/api/app/calendar", bearer("y".repeat(43)))).status, 401);
  assert.equal((await req("/api/app/trainings", json(training()))).status, 401);
  // And the token does not open the website's API.
  assert.equal((await req("/api/plan", bearer(await connect()))).status, 401);
});

test("a session is added once and the rest of the plan is untouched", async () => {
  const token = await connect();
  for (let i = 0; i < 2; i++) assert.equal((await req("/api/app/trainings", json(training(), token))).status, 200);
  const cookie = await login();
  const { plan, version } = await (await req("/api/plan", { headers: { cookie } })).json();
  assert.equal(version, "3.4");
  assert.deepEqual(plan.comps, PLAN.comps);
  assert.deepEqual(plan.settings, PLAN.settings);
  assert.deepEqual(plan.trainings, [
    ...PLAN.trainings,
    { id: `app-${SESSION}`, date: "2027-01-05", type: "Bana/MX", hours: 2.5, done: true, note: "Från appen", appSession: SESSION },
  ]);
});

test("a session can tick off a planned practice instead", async () => {
  const token = await connect();
  assert.equal((await req("/api/app/trainings", json(training({ completes: "t1" }), token))).status, 200);
  const { plan } = await (await req("/api/plan", { headers: { cookie: await login() } })).json();
  assert.equal(plan.trainings.length, 2);
  assert.deepEqual(plan.trainings[0], { id: "t1", seriesId: "s1", date: "2027-01-05", type: "Bana/MX", hours: 2.5, done: true, note: "ta med verktyg\nFrån appen", appSession: SESSION });
  // Already done, or removed since the app last looked.
  for (const completes of ["t2", "gone"]) {
    assert.equal((await req("/api/app/trainings", json(training({ session: `${SESSION}-2`, completes }), token))).status, 404);
  }
});

test("invalid sessions are refused", async () => {
  const token = await connect();
  for (const over of [{ session: "" }, { date: "2027-02-30" }, { date: "igår" }, { type: " " }, { hours: 0 }, { hours: 25 }, { hours: "x" }]) {
    assert.equal((await req("/api/app/trainings", json(training(over), token))).status, 400);
  }
  assert.equal((await calendar(token)).trainings.length, 2);
});

test("a connection survives a restart and ends when the phone disconnects", async () => {
  const token = await connect();
  const users = await fs.readFile(path.join(dir, "users.json"), "utf8");
  assert.ok(!users.includes(token), "the token itself must not be stored");
  await new Promise((resolve) => server.close(resolve));
  await listen();
  assert.equal((await req("/api/app/calendar", bearer(token))).status, 200);
  assert.equal((await req("/api/app/token", bearer(token, "DELETE"))).status, 204);
  assert.equal((await req("/api/app/calendar", bearer(token))).status, 401);
});
