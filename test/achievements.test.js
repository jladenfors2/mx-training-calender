import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const read = (name) => fs.readFile(new URL(`../public/${name}`, import.meta.url), "utf8");
const window = {};
new Function("window", await read("achievements.js"))(window);
const A = window.ACHIEVEMENTS;

const session = (hours, done, date = "2027-02-01") => ({ date, hours, done });
const race = (status, type = "Lokal", date = "2027-05-01") => ({ date, status, type });
const plan = (trainings, { weeklyTarget = 0, comps = [] } = {}) => ({ trainings, comps, settings: { weeklyTarget } });
const run = (p, earned = {}) => A.sync(earned, A.progress(p, 2027), "2027-02-01");
const ids = (result) => Object.keys(result.earned);

test("training achievements unlock at their share of the season's hours", () => {
  const ten = (done) => plan(Array.from({ length: 10 }, (_, i) => session(1.1, i < done)));
  assert.deepEqual(ids(run(ten(0))), []);
  assert.deepEqual(ids(run(ten(1))), ["carlqvist", "tibblin", "roczen"]);
  assert.equal(ids(run(ten(10))).length, A.TRAINING.length);
});

test("ticking off a one-session plan does not unlock everything: the yearly goal counts", () => {
  assert.deepEqual(ids(run(plan([session(2, true)], { weeklyTarget: 6 }))), ["carlqvist"]);
});

test("sessions outside the season do not count", () => {
  assert.deepEqual(ids(run(plan([session(2, true, "2026-12-20")]))), []);
});

test("planning more keeps an earned achievement; unticking the session removes it", () => {
  const first = run(plan([session(1, true), session(9, false)]));
  assert.ok(first.earned.roczen);
  const more = run(plan([session(1, true), session(99, false)]), first.earned);
  assert.deepEqual(more.earned, first.earned);
  assert.equal(more.changed, false);
  const undone = run(plan([session(1, false), session(9, false)]), first.earned);
  assert.deepEqual(undone.earned, {});
  assert.equal(undone.changed, true);
});

test("only completed races count, not camps or planned races", () => {
  const comps = [race("Genomförd"), race("Genomförd", "Lager"), race("Anmäld"), race("Genomförd", "SM", "2026-05-01")];
  assert.deepEqual(ids(run(plan([], { comps }))), ["nilsson"]);
  assert.deepEqual(ids(run(plan([], { comps: [...comps, race("Genomförd", "SM")] }))), ["nilsson", "ullevalseter"]);
});

test("an earned achievement is only new once", () => {
  const p = plan([session(1, true)]);
  assert.equal(run(p, run(p).earned).fresh.length, 0);
});

test("every achievement text exists in both languages", async () => {
  const w = {};
  new Function("window", "localStorage", "document", await read("i18n.js"))(w, { getItem() {}, setItem() {} }, { documentElement: { dataset: {} }, querySelectorAll: () => [] });
  const page = await read("index.html");
  const keys = [...page.matchAll(/['"](ach\.\w+)['"]/g)].map((m) => m[1]);
  assert.ok(keys.length > 15);
  for (const a of A.LIST) keys.push(`ach.${a.id}.title`, `ach.${a.id}.fact`);
  assert.equal(new Set(A.LIST.map((a) => a.id)).size, A.LIST.length);
  for (const key of new Set(keys)) {
    w.I18N.setLang("sv");
    const sv = w.I18N.t(key);
    w.I18N.setLang("en");
    const en = w.I18N.t(key);
    assert.notEqual(sv, key, `sv ${key}`);
    assert.notEqual(en, sv, `${key} is not translated`);
  }
});
