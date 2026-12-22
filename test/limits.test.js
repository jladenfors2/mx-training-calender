import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const key of Object.keys(process.env)) if (/^(RAILWAY|GOOGLE|APPLE)_/.test(key)) delete process.env[key];
process.env.DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mx-limits-import-"));
const { createApp } = await import("../server.js");
const { createLoginLimit } = await import("../login-limit.js");

const quiet = { log() {}, warn() {}, error() {} };
const PLAN = { comps: [], trainings: [{ id: "t1", date: "2027-01-05", type: "Teknik", hours: 1, done: false }], settings: {} };
let dir, server, base, data;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mx-limits-"));
  await fs.writeFile(path.join(dir, "plan.json"), JSON.stringify({ version: 1, updatedAt: null, plan: PLAN }));
  const app = createApp({ dataDir: dir, persistent: true, log: quiet, env: { ADMIN_USER: "admin", ADMIN_PASSWORD: "hemligt", SESSION_SECRET: "s" } });
  data = app.locals.data;
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

const req = (url, opts = {}) => fetch(base + url, { redirect: "manual", ...opts });
const login = (password, address = "10.0.0.1") =>
  req("/login", { method: "POST", headers: { "X-Forwarded-For": address }, body: new URLSearchParams({ username: "admin", password }) });
const cookieOf = (res) => res.headers.getSetCookie()[0]?.split(";")[0];
const put = (cookie, body) => req("/api/plan", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const phones = async (cookie) => (await (await req("/api/account/phones", { headers: { cookie } })).json()).phones;
const hash = (token) => createHash("sha256").update(token).digest("base64url");

test("ten wrong passwords stop the password login for that address only", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login("fel")).headers.get("location"), "/login?error=1");
  const blocked = await login("hemligt");
  assert.equal(blocked.headers.get("location"), "/login?error=wait");
  assert.equal(cookieOf(blocked), undefined);
  assert.equal((await login("hemligt", "10.0.0.2")).headers.get("location"), "/");
});

test("a correct password starts the count over", async () => {
  for (let i = 0; i < 9; i++) await login("fel");
  assert.equal((await login("hemligt")).headers.get("location"), "/");
  assert.equal((await login("fel")).headers.get("location"), "/login?error=1");
  assert.equal((await login("hemligt")).headers.get("location"), "/");
});

test("the limit covers many addresses together and ends after the window", () => {
  let time = 0;
  const limit = createLoginLimit({ windowMs: 1000, perAddress: 3, total: 5, now: () => time });
  for (let i = 0; i < 5; i++) limit.failed(`a${i}`);
  assert.equal(limit.blocked("new"), true);
  time = 1001;
  assert.equal(limit.blocked("new"), false);
});

test("all phones can be disconnected from the website, and only the user's own", async () => {
  const cookie = cookieOf(await login("hemligt"));
  assert.deepEqual(await phones(cookie), []);
  const other = await data.userForGoogle({ sub: "g1", email: "anna@example.com", name: "Anna" });
  const [mine, hers] = ["m".repeat(43), "h".repeat(43)];
  await data.addAppToken("owner", hash(mine));
  await data.addAppToken(other.id, hash(hers));
  const calendar = async (token) => (await req("/api/app/calendar", { headers: { authorization: `Bearer ${token}` } })).status;
  assert.equal(await calendar(mine), 200);

  const list = await phones(cookie);
  assert.deepEqual(list.map((x) => Object.keys(x)), [["connectedAt"]]);
  assert.equal((await req("/api/account/phones", { method: "DELETE" })).status, 401);
  assert.equal((await req("/api/account/phones", { method: "DELETE", headers: { cookie } })).status, 204);
  assert.deepEqual(await phones(cookie), []);
  assert.equal(await calendar(mine), 401);
  assert.equal(await calendar(hers), 200);
});

test("a plan over 1 MB is refused and the saved one is kept", async () => {
  const cookie = cookieOf(await login("hemligt"));
  const { version } = await (await req("/api/plan", { headers: { cookie } })).json();
  const big = { ...PLAN, trainings: [{ ...PLAN.trainings[0], note: "x".repeat(1024 * 1024) }] };
  assert.equal((await put(cookie, { version, plan: big })).status, 413);
  assert.deepEqual((await (await req("/api/plan", { headers: { cookie } })).json()).plan.trainings, PLAN.trainings);
  assert.equal((await put(cookie, { version, plan: PLAN })).status, 200);
});

test("a plan that was already too large can be saved smaller, but not larger", async () => {
  const cookie = cookieOf(await login("hemligt"));
  const withNote = (n) => ({ ...PLAN, trainings: [{ ...PLAN.trainings[0], note: "x".repeat(n) }] });
  await data.userStore("owner").update((store) => { store.plan = { entries: {}, ...withNote(1_200_000) }; });
  const { version } = await (await req("/api/plan", { headers: { cookie } })).json();
  assert.equal((await put(cookie, { version, plan: withNote(1_200_001) })).status, 413);
  const session = { session: "s".repeat(10), date: "2027-01-06", type: "Teknik", hours: 1, note: "" };
  await assert.rejects(data.addAppSession("owner", session), /too large/);
  assert.equal((await put(cookie, { version, plan: withNote(1_100_000) })).status, 200);
});
