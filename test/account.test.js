import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const key of Object.keys(process.env)) if (/^(RAILWAY|GOOGLE|APPLE)_/.test(key)) delete process.env[key];
process.env.DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mx-account-import-"));
const { createApp } = await import("../server.js");
const { createAppleAuth } = await import("../apple.js");

const quiet = { log() {}, warn() {}, error() {} };
const developer = generateKeyPairSync("ec", { namedCurve: "P-256" });
const appleKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = developer.privateKey.export({ type: "pkcs8", format: "pem" });
const PLAN = { comps: [{ id: "c1", name: "SM 1", type: "SM", status: "Anmäld", date: "2027-04-10", end: "", place: "Ludvika" }], trainings: [], settings: {} };

const PEOPLE = {
  anna: { sub: "g-anna", email: "anna@example.com", emailVerified: true, name: "Anna" },
  owner: { sub: "g-owner", email: "owner@example.com", emailVerified: true, name: "Jonas" },
};
const fakeGoogle = {
  start: async () => ({ url: "https://google.test/", checks: { state: "s" } }),
  finish: async ({ callbackUrl }) => PEOPLE[callbackUrl.searchParams.get("code")],
};

let dir, server, base, claims, revoked, revokeFails, tokenForm;

// Apple's server: signs an ID token for `claims`.
async function appleFetch(url, options = {}) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const form = new URLSearchParams(options.body?.toString());
  switch (String(url)) {
    case "https://appleid.apple.com/auth/keys":
      return json({ keys: [{ ...appleKey.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
    case "https://appleid.apple.com/auth/token": {
      tokenForm = form;
      const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
      const now = Math.floor(Date.now() / 1000);
      const input = `${encode({ alg: "RS256", kid: "k1" })}.${encode({ iss: "https://appleid.apple.com", aud: "test.planner", iat: now, exp: now + 600, ...claims })}`;
      return json({ access_token: "a", token_type: "Bearer", expires_in: 3600, refresh_token: "refresh-1", id_token: `${input}.${sign("sha256", Buffer.from(input), appleKey.privateKey).toString("base64url")}` });
    }
    case "https://appleid.apple.com/auth/revoke":
      if (revokeFails) return json({ error: "invalid_client" }, 400);
      revoked.push(form.get("token"));
      return new Response(null, { status: 200 });
  }
  throw new Error(`Unexpected request: ${url}`);
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mx-account-"));
  [revoked, revokeFails] = [[], false];
  await fs.writeFile(path.join(dir, "plan.json"), JSON.stringify({ version: 1, updatedAt: null, plan: PLAN }));
  const app = createApp({
    dataDir: dir,
    persistent: true,
    log: quiet,
    google: fakeGoogle,
    apple: createAppleAuth({ clientId: "test.planner", teamId: "TEAM", keyId: "KEY", privateKey: PEM.replaceAll("\n", "\\n"), fetch: appleFetch }),
    env: { SESSION_SECRET: "secret", ADMIN_EMAIL: "owner@example.com" },
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

const req = (url, { cookie, ...opts } = {}) => fetch(base + url, { redirect: "manual", ...opts, headers: { ...opts.headers, ...(cookie ? { cookie } : {}) } });
const session = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => /^enduro_session=./.test(c));
const readJson = async (file) => JSON.parse(await fs.readFile(path.join(dir, file), "utf8"));
const post = (body) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });

async function google(code) {
  const pending = (await req("/auth/google")).headers.getSetCookie()[0].split(";")[0];
  return session(await req(`/auth/google/callback?code=${code}&state=s`, { cookie: pending }));
}

async function apple(person, { change = (x) => x, next = "/" } = {}) {
  const first = await req(`/auth/apple?next=${encodeURIComponent(next)}`);
  const url = new URL(first.headers.get("location"));
  const setCookie = first.headers.getSetCookie()[0];
  const answer = change({ code: "c", state: url.searchParams.get("state") });
  claims = { nonce: url.searchParams.get("nonce"), email_verified: "true", ...person };
  const res = await req("/auth/apple/callback", { ...post(answer), cookie: setCookie.split(";")[0] });
  return { res, url, setCookie, cookie: session(res) };
}

test("Apple login: a form post back to the site, a signed client secret and a new account", async () => {
  const { res, url, setCookie, cookie } = await apple({ sub: "a-1", email: "X1@privaterelay.appleid.com" }, { next: "/app/connect?x=1" });
  assert.equal(url.origin + url.pathname, "https://appleid.apple.com/auth/authorize");
  assert.equal(url.searchParams.get("response_mode"), "form_post");
  assert.equal(url.searchParams.get("client_id"), "test.planner");
  // Sent along with Apple's POST from another site.
  assert.match(setCookie, /SameSite=None; Max-Age=600; Secure$/);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/app/connect?x=1");
  assert.match(res.headers.getSetCookie().find((c) => c.startsWith("enduro_session=")), /SameSite=Lax/);

  const [head, body, signature] = tokenForm.get("client_secret").split(".");
  assert.ok(verify("sha256", Buffer.from(`${head}.${body}`), { key: createPublicKey(PEM), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  const secret = JSON.parse(Buffer.from(body, "base64url"));
  assert.deepEqual([secret.iss, secret.sub, secret.aud], ["TEAM", "test.planner", "https://appleid.apple.com"]);

  const { me } = await (await req("/api/plan", { cookie })).json();
  assert.equal(me.email, "x1@privaterelay.appleid.com");
  assert.equal(me.admin, false);
  const again = await apple({ sub: "a-1", email: "x1@privaterelay.appleid.com" });
  assert.equal((await (await req("/api/plan", { cookie: again.cookie })).json()).me.id, me.id);
});

test("Apple login is refused with a wrong state, nonce or audience, an unverified address, or no cookie", async () => {
  const person = { sub: "a-1", email: "x@example.com" };
  for (const { res, cookie } of [
    await apple(person, { change: (x) => ({ ...x, state: "wrong" }) }),
    await apple({ ...person, nonce: "wrong" }),
    await apple({ ...person, aud: "someone.else" }),
    await apple({ ...person, email_verified: false }),
  ]) {
    assert.equal(res.headers.get("location"), "/login?error=apple");
    assert.equal(cookie, undefined);
  }
  assert.equal((await req("/auth/apple/callback", post({ code: "c", state: "s" }))).headers.get("location"), "/login?error=apple");
  // A cookie from a Google login cannot be used.
  const pending = (await req("/auth/google")).headers.getSetCookie()[0].split(";")[0];
  assert.equal((await req("/auth/apple/callback", { ...post({ code: "c", state: "s" }), cookie: pending })).headers.get("location"), "/login?error=apple");
  const cancelled = await apple(person, { change: (x) => ({ state: x.state, error: "user_cancelled_authorize" }) });
  assert.equal(cancelled.res.headers.get("location"), "/login?next=%2F");
});

test("Google and Apple logins with the same address share an account, also the owner's", async () => {
  const id = async (cookie) => (await (await req("/api/plan", { cookie })).json()).me.id;
  const anna = await id(await google("anna"));
  assert.equal(await id((await apple({ sub: "a-anna", email: "anna@example.com" })).cookie), anna);
  // Later logins go by the subject, whatever the address is.
  assert.equal(await id((await apple({ sub: "a-anna", email: "relay@privaterelay.appleid.com" })).cookie), anna);
  assert.equal((await readJson("users.json")).users.find((u) => u.id === anna).email, "anna@example.com");
  assert.equal(await id((await apple({ sub: "a-owner", email: "owner@example.com" })).cookie), "owner");
  assert.equal(await id(await google("owner")), "owner");
  assert.notEqual(await id((await apple({ sub: "a-other", email: "other@example.com" })).cookie), anna);
});

const everything = async () => {
  let text = "";
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) if (entry.isFile()) text += await fs.readFile(path.join(entry.parentPath, entry.name), "utf8");
  return text;
};

test("deleting an account on the website removes all of it, logs out and revokes the Apple login", async () => {
  await google("anna");
  const { cookie } = await apple({ sub: "a-2", email: "bo@example.com" });
  const { version, plan, me } = await (await req("/api/plan", { cookie })).json();
  plan.trainings.push({ id: "t", date: "2027-01-01", type: "Teknik", hours: 1, note: "min hemlighet" });
  const save = () => req("/api/plan", { method: "PUT", cookie, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, plan }) });
  assert.equal((await save()).status, 200);
  assert.match(await everything(), /min hemlighet/);

  assert.equal((await req("/api/account", { method: "DELETE" })).status, 401);
  const res = await req("/api/account", { method: "DELETE", cookie });
  assert.equal(res.status, 204);
  assert.match(res.headers.getSetCookie()[0], /^enduro_session=; .*Max-Age=0/);
  assert.deepEqual(revoked, ["refresh-1"]);
  const left = await everything();
  assert.doesNotMatch(left, /min hemlighet|bo@example\.com|refresh-1/);
  assert.match(left, /anna@example\.com/);
  await assert.rejects(fs.access(path.join(dir, "users", me.id)));
  assert.equal((await save()).status, 401);
  await assert.rejects(fs.access(path.join(dir, "users", me.id)));
});

test("deleting works when Apple cannot be reached", async () => {
  revokeFails = true;
  const { cookie } = await apple({ sub: "a-3", email: "c@example.com" });
  assert.equal((await req("/api/account", { method: "DELETE", cookie })).status, 204);
  assert.doesNotMatch(await everything(), /c@example\.com/);
});

test("the owner account cannot be deleted", async () => {
  const cookie = await google("owner");
  assert.equal((await req("/api/account", { method: "DELETE", cookie })).status, 403);
  assert.equal((await (await req("/api/plan", { cookie })).json()).plan.comps[0].status, "Anmäld");
});

test("the app can delete the account it is connected to", async () => {
  const cookie = await google("anna");
  const verifier = "v".repeat(43);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const connect = async () => {
    const res = await req("/app/connect", { ...post({ challenge, state: "state-0123456789abcdef", action: "allow" }), cookie });
    const code = new URL(res.headers.get("location")).searchParams.get("code");
    return (await (await req("/api/app/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, verifier }) })).json()).token;
  };
  const [phone, other] = [await connect(), await connect()];
  const call = (token, method, url) => req(url, { method, headers: { authorization: `Bearer ${token}` } });
  assert.equal((await call("x".repeat(43), "DELETE", "/api/app/account")).status, 401);
  assert.equal((await call(phone, "DELETE", "/api/app/account")).status, 204);
  assert.equal((await call(phone, "GET", "/api/app/calendar")).status, 401);
  assert.equal((await call(other, "GET", "/api/app/calendar")).status, 401);
  assert.equal((await req("/", { cookie })).headers.get("location"), "/kalender");
  assert.doesNotMatch(await everything(), /anna@example\.com/);
});
