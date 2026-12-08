import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { createStore } from "../store.js";

const quiet = { error() {} };
const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), "plan-"));
const plan = (n) => ({ comps: [{ id: "c" + n, name: "Tävling " + n }], trainings: [{ id: "t" + n, hours: n }], settings: { weeklyTarget: n } });

function save(store, p) {
  return store.update((s) => {
    s.plan = p;
    s.version += 1;
    s.updatedAt = new Date().toISOString();
    return s.version;
  });
}

test("tom mapp ger tom plan och skapar backups/", async () => {
  const dir = await tmpDir();
  const store = createStore(path.join(dir, "nested"));
  assert.deepEqual(await store.read(), { version: 0, updatedAt: null, plan: null });
  assert.ok((await fs.stat(store.backupDir)).isDirectory());
});

test("sparad plan finns kvar efter omstart", async () => {
  const dir = await tmpDir();
  await save(createStore(dir), plan(1));
  const after = await createStore(dir).read();
  assert.equal(after.version, 1);
  assert.deepEqual(after.plan, plan(1));
  const day = new Date().toISOString().slice(0, 10);
  const backup = JSON.parse(await fs.readFile(path.join(dir, "backups", `plan-${day}.json`), "utf8"));
  assert.deepEqual(backup.plan, plan(1));
  // Inga temporära filer kvar.
  assert.deepEqual((await fs.readdir(dir)).sort(), ["backups", "plan.json"]);
  assert.deepEqual(await fs.readdir(path.join(dir, "backups")), [`plan-${day}.json`]);
});

test("samtidiga sparningar körs i tur och ordning", async () => {
  const dir = await tmpDir();
  const store = createStore(dir);
  const versions = await Promise.all([1, 2, 3, 4, 5].map((n) => save(store, plan(n))));
  assert.deepEqual(versions, [1, 2, 3, 4, 5]);
  const after = await createStore(dir).read();
  assert.equal(after.version, 5);
  assert.deepEqual(after.plan, plan(5));
});

test("en mutator som kastar skriver inget", async () => {
  const dir = await tmpDir();
  const store = createStore(dir);
  await save(store, plan(1));
  await assert.rejects(store.update(() => { throw new Error("conflict"); }), /conflict/);
  assert.equal((await store.read()).version, 1);
  await save(store, plan(2));
  assert.equal((await store.read()).version, 2);
});

test("trasig plan.json faller tillbaka på senaste dagskopian", async () => {
  const dir = await tmpDir();
  const store = createStore(dir, { log: quiet });
  await save(store, plan(1));
  await fs.writeFile(store.dataFile, '{"version": 2, "pla');
  const after = await store.read();
  assert.equal(after.version, 1);
  assert.deepEqual(after.plan, plan(1));
});
