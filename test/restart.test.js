// Startar servern, sparar en plan via API:t, startar om servern mot samma
// DATA_DIR (som en Railway-volym) och kontrollerar att allt finns kvar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let port = 39000 + Math.floor(Math.random() * 1000);

async function startServer(env) {
  const p = port++;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, ...env, PORT: String(p) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  for (let i = 0; i < 100; i++) {
    if (output.includes("running at")) break;
    if (child.exitCode !== null) throw new Error(`Servern avslutades:\n${output}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  // Startloggen skrivs efter att planen lästs.
  await new Promise((r) => setTimeout(r, 200));
  return { url: `http://127.0.0.1:${p}`, output: () => output, stop: () => new Promise((r) => { child.on("exit", r); child.kill(); }) };
}

async function login(url) {
  const res = await fetch(`${url}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=admin&password=hemligt",
  });
  return res.headers.get("set-cookie").split(";")[0];
}

test("bokningar, pass och inställningar finns kvar efter omstart på volymen", async () => {
  const volume = await fs.mkdtemp(path.join(os.tmpdir(), "volume-"));
  const env = {
    ADMIN_USER: "admin",
    ADMIN_PASSWORD: "hemligt",
    SESSION_SECRET: "test-secret",
    RAILWAY_ENVIRONMENT: "production",
    RAILWAY_VOLUME_MOUNT_PATH: volume,
    DATA_DIR: "",
  };
  const plan = {
    comps: [{ id: "c1", name: "SM Enduro 1", type: "SM", status: "Anmäld", date: "2027-04-10", place: "Hedemora" }],
    trainings: [{ id: "t1", date: "2027-03-02", type: "Teknik", hours: 2, done: true, note: "" }],
    settings: { weeklyTarget: 8, types: ["Teknik"] },
  };

  const first = await startServer(env);
  try {
    assert.match(first.output(), new RegExp(`DATA_DIR ${volume}`));
    assert.doesNotMatch(first.output(), /VARNING/);
    const cookie = await login(first.url);
    const put = await fetch(`${first.url}/api/plan`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ version: "0.0", plan }),
    });
    assert.equal(put.status, 200);
    assert.equal((await put.json()).version, "1.1");
  } finally {
    await first.stop();
  }

  const second = await startServer(env);
  try {
    assert.match(second.output(), /Katalog laddad: version 1, 1 tävlingar\. 1 användare\./);
    const cookie = await login(second.url);
    const got = await (await fetch(`${second.url}/api/plan`, { headers: { cookie } })).json();
    assert.equal(got.version, "1.1");
    assert.deepEqual(got.plan, plan);
    assert.deepEqual(got.storage, { persistent: true, dataDir: volume });
  } finally {
    await second.stop();
  }
});

test("varnar när DATA_DIR inte ligger på volymen", async () => {
  const volume = await fs.mkdtemp(path.join(os.tmpdir(), "volume-"));
  const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), "volume-x-"));
  const server = await startServer({
    ADMIN_USER: "admin", ADMIN_PASSWORD: "hemligt", SESSION_SECRET: "s",
    RAILWAY_ENVIRONMENT: "production", RAILWAY_VOLUME_MOUNT_PATH: volume, DATA_DIR: elsewhere,
  });
  try {
    assert.match(server.output(), /VARNING/);
  } finally {
    await server.stop();
  }
});
