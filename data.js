import path from "path";
import { randomBytes } from "crypto";
import { createStore } from "./store.js";

/* ---------- data model ----------
   DATA_DIR/
     catalogue.json            shared competitions catalogue (public calendar)
     users.json                user accounts
     users/<id>/plan.json      one user's private data: participation per
                               catalogue competition (status, race hours, note),
                               private competitions, practices and settings
     plan.json                 the old single-user plan. Read once to migrate
                               it to the owner account, then left untouched.

   The client still works with one merged plan ({comps, trainings, settings}).
   mergedPlan() builds it and savePlan() splits it up again. */

export const OWNER_ID = "owner";
// Fields that belong to the shared catalogue. Everything else on a competition
// (status, hours, note, ...) is personal and stored per user.
const CATALOGUE_FIELDS = ["id", "name", "type", "date", "end", "place"];
const DEFAULT_STATUS = "Idé";

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const validId = (id) => typeof id === "string" && /^[a-z0-9-]{1,64}$/.test(id);

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (k in obj) out[k] = obj[k];
  return out;
}

function personal(comp) {
  const out = {};
  for (const [k, v] of Object.entries(comp)) if (!CATALOGUE_FIELDS.includes(k) && k !== "private") out[k] = v;
  return out;
}

function compId(comp) {
  return isObject(comp) && (typeof comp.id === "string" || typeof comp.id === "number") ? String(comp.id) : "";
}

export function conflictError(payload) {
  const error = new Error("conflict");
  error.payload = payload;
  return error;
}

export function createData(dataDir, { log = console } = {}) {
  const catalogue = createStore(dataDir, { log, name: "catalogue" });
  const accounts = createStore(dataDir, { log, name: "users" });
  const legacy = createStore(dataDir, { log, name: "plan" });
  const plans = new Map();

  function userStore(id) {
    if (!validId(id)) throw new Error(`Invalid user id: ${id}`);
    if (!plans.has(id)) plans.set(id, createStore(path.join(dataDir, "users", id), { log }));
    return plans.get(id);
  }

  // One lock for everything that touches more than one file (saving a plan,
  // creating users, the migration), so the files never disagree.
  let lock = Promise.resolve();
  function serial(fn) {
    const run = lock.then(fn);
    lock = run.catch(() => {});
    return run;
  }

  /* ---------- migration from the single-user plan.json ---------- */

  let ready = null;
  function migrate() {
    ready ??= serial(async () => {
      if (await catalogue.exists()) return;
      const old = await legacy.read();
      const plan = isObject(old.plan) ? old.plan : null;
      if (plan) {
        const comps = (Array.isArray(plan.comps) ? plan.comps : []).filter((c) => compId(c));
        const entries = {};
        for (const c of comps) entries[compId(c)] = personal(c);
        await userStore(OWNER_ID).update((store) => {
          store.version = Number(old.version) || 0;
          store.updatedAt = old.updatedAt || null;
          store.plan = {
            entries,
            comps: [],
            trainings: Array.isArray(plan.trainings) ? plan.trainings : [],
            settings: isObject(plan.settings) ? plan.settings : {},
          };
        });
        await ensureOwner();
        log.log(`Migrated plan.json to catalogue.json and users/${OWNER_ID}/plan.json (${comps.length} competitions). plan.json is kept as it was.`);
        // Written last, so a crash half-way simply runs the migration again.
        await catalogue.update((store) => {
          store.version = Number(old.version) || 0;
          store.updatedAt = old.updatedAt || null;
          store.plan = { comps: comps.map((c) => ({ ...pick(c, CATALOGUE_FIELDS), id: compId(c) })) };
        });
      } else {
        await catalogue.update((store) => {
          store.plan = { comps: [] };
        });
      }
    }).catch((err) => {
      ready = null;
      throw err;
    });
    return ready;
  }

  /* ---------- accounts ---------- */

  async function listUsers() {
    const store = await accounts.read();
    return Array.isArray(store.users) ? store.users : [];
  }

  async function getUser(id) {
    return (await listUsers()).find((u) => u.id === id) || null;
  }

  function ensureOwner() {
    return accounts.update((store) => {
      store.users = Array.isArray(store.users) ? store.users : [];
      let owner = store.users.find((u) => u.id === OWNER_ID);
      if (!owner) {
        owner = { id: OWNER_ID, sub: null, email: null, name: "", createdAt: new Date().toISOString() };
        store.users.push(owner);
        store.version += 1;
      }
      return owner;
    });
  }

  /* Finds or creates the account for a Google login.
     - The owner account (the migrated single-user plan) is claimed by the first
       login with a verified email that `claimsOwner(email)` accepts (ADMIN_EMAIL).
     - Otherwise the Google subject id identifies the account, and a new account
       is created on the first login. */
  async function userForGoogle({ sub, email, name }, { claimsOwner = () => false } = {}) {
    await migrate();
    return serial(() =>
      accounts.update((store) => {
        store.users = Array.isArray(store.users) ? store.users : [];
        const now = new Date().toISOString();
        let owner = store.users.find((u) => u.id === OWNER_ID);
        let user = null;
        if (email && claimsOwner(email) && !owner?.sub) {
          if (!owner) {
            owner = { id: OWNER_ID, sub: null, email: null, name: "", createdAt: now };
            store.users.push(owner);
          }
          // An account made with this Google login before ADMIN_EMAIL was set
          // loses the login; the owner account (with the old plan) gets it.
          for (const u of store.users) if (u.sub === sub) u.sub = null;
          owner.sub = sub;
          user = owner;
        } else {
          user = store.users.find((u) => u.sub === sub);
        }
        if (!user) {
          user = { id: randomBytes(8).toString("hex"), sub, createdAt: now };
          store.users.push(user);
        }
        Object.assign(user, { email: email || user.email || null, name: name || user.name || "", lastLogin: now });
        store.version += 1;
        return { ...user };
      }),
    );
  }

  async function userForPassword() {
    await migrate();
    return serial(() => ensureOwner());
  }

  /* ---------- plans ---------- */

  async function readPublic() {
    await migrate();
    return catalogue.read();
  }

  function view(cat, own) {
    const comps = (isObject(cat.plan) && Array.isArray(cat.plan.comps) ? cat.plan.comps : []).filter(isObject);
    const mine = isObject(own.plan) ? own.plan : {};
    const entries = isObject(mine.entries) ? mine.entries : {};
    const merged = comps.map((c) => {
      const entry = isObject(entries[c.id]) ? entries[c.id] : { status: DEFAULT_STATUS };
      return { ...c, ...entry };
    });
    const privateComps = (Array.isArray(mine.comps) ? mine.comps : []).filter(isObject).map((c) => ({ ...c, private: true }));
    const updated = [cat.updatedAt, own.updatedAt].filter(Boolean).sort().at(-1) || null;
    return {
      version: `${Number(cat.version) || 0}.${Number(own.version) || 0}`,
      updatedAt: updated,
      plan: {
        comps: [...merged, ...privateComps],
        trainings: Array.isArray(mine.trainings) ? mine.trainings : [],
        settings: isObject(mine.settings) ? mine.settings : {},
      },
    };
  }

  async function mergedPlan(userId) {
    await migrate();
    return view(await catalogue.read(), await userStore(userId).read());
  }

  /* Saves a merged plan for one user.
     - Status, race hours and notes on catalogue competitions go to the user's
       own file. So do practices, settings and competitions that only exist
       for this user (`private`).
     - Only admins change the catalogue: their new competitions are added to
       it, and edits and deletes apply to everyone. A non-admin's new
       competitions must be marked private (the client does that), and
       catalogue fields they send are ignored.
     `baseVersion` is the "catalogue.user" version the client started from.
     The user's own part must be current. The catalogue part only has to be
     current when this save changes the catalogue, so a catalogue edit by an
     admin does not block everyone else's saves. */
  async function savePlan(user, plan, baseVersion, { admin = false } = {}) {
    await migrate();
    return serial(async () => {
      const [baseCat, baseOwn] = String(baseVersion ?? "").split(".").map((n) => (n === "" ? NaN : Number(n)));
      const cat = await catalogue.read();
      const own = await userStore(user.id).read();
      const current = view(cat, own);
      if (baseOwn !== (Number(own.version) || 0)) throw conflictError(current);

      const catComps = (isObject(cat.plan) && Array.isArray(cat.plan.comps) ? cat.plan.comps : []).filter(isObject);
      const catIds = new Set(catComps.map((c) => c.id));
      const oldOwn = isObject(own.plan) ? own.plan : {};
      const oldEntries = isObject(oldOwn.entries) ? oldOwn.entries : {};

      const entries = {};
      const privateComps = [];
      const nextCatalogue = [];
      const seen = new Set();
      for (const c of plan.comps) {
        const id = compId(c);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const inCatalogue = catIds.has(id);
        if (!inCatalogue && c.private) {
          privateComps.push({ ...personal(c), ...pick(c, CATALOGUE_FIELDS), id });
          continue;
        }
        // Not private and not in the catalogue: from a non-admin it is a shared
        // competition an admin has removed since, so it is dropped. From an
        // admin it is new (or the catalogue check below reports a conflict).
        if (!inCatalogue && !admin) continue;
        entries[id] = personal(c);
        if (admin) nextCatalogue.push({ ...pick(c, CATALOGUE_FIELDS), id });
      }
      // A non-admin cannot remove catalogue competitions, and may not have
      // seen the newest ones yet: keep their earlier entries for those.
      if (!admin) {
        for (const id of catIds) if (!(id in entries) && isObject(oldEntries[id])) entries[id] = oldEntries[id];
      }

      const catalogueChanged = admin && JSON.stringify(nextCatalogue) !== JSON.stringify(catComps);
      if (catalogueChanged && baseCat !== (Number(cat.version) || 0)) throw conflictError(current);

      const now = new Date().toISOString();
      if (catalogueChanged) {
        await catalogue.update((store) => {
          store.plan = { comps: nextCatalogue };
          store.version = (Number(store.version) || 0) + 1;
          store.updatedAt = now;
        });
      }
      await userStore(user.id).update((store) => {
        store.plan = { entries, comps: privateComps, trainings: plan.trainings, settings: plan.settings };
        store.version = (Number(store.version) || 0) + 1;
        store.updatedAt = now;
      });
      const saved = await mergedPlan(user.id);
      // The client keeps its copy unless the catalogue moved under it.
      const catNow = saved.version.split(".")[0];
      const expectedCat = String(catalogueChanged ? baseCat + 1 : baseCat);
      return catNow === expectedCat ? { version: saved.version, updatedAt: saved.updatedAt } : saved;
    });
  }

  return { migrate, readPublic, mergedPlan, savePlan, getUser, listUsers, userForGoogle, userForPassword, catalogue, legacy, userStore };
}
