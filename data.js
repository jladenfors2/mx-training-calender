import fs from "fs/promises";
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
// Statuses that mean the user takes part (same as DELTAR in the client).
const TAKING_PART = new Set(["Planerad", "Anmäld", "Genomförd"]);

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

// Largest plan one user can save, as JSON. A season is far below this.
const MAX_PLAN_BYTES = 1024 * 1024;

// A plan that is already larger can still be saved as long as it does not grow.
function checkSize(plan, before) {
  const size = (value) => Buffer.byteLength(JSON.stringify(value ?? null));
  const bytes = size(plan);
  if (bytes > MAX_PLAN_BYTES && bytes > size(before)) throw new Error("too large");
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

  /* Finds or creates the account for a Google or Apple login. Each account keeps
     the provider's subject id: `sub` for Google and `appleSub` for Apple.
     - The owner account (the migrated single-user plan) is claimed by the first
       login with a verified email that `claimsOwner(email)` accepts (ADMIN_EMAIL).
     - Otherwise the subject id identifies the account.
     - A first login with one provider and the same verified email as an account
       from the other one opens that account instead of making a second one.
     - Otherwise a new account is created. */
  const userForGoogle = (claims, options) => userForLogin("google", claims, options);
  const userForApple = (claims, options) => userForLogin("apple", claims, options);

  async function userForLogin(provider, { sub, email, name, refreshToken }, { claimsOwner = () => false } = {}) {
    const [key, otherKey] = provider === "apple" ? ["appleSub", "sub"] : ["sub", "appleSub"];
    await migrate();
    return serial(() =>
      accounts.update((store) => {
        store.users = Array.isArray(store.users) ? store.users : [];
        const now = new Date().toISOString();
        let owner = store.users.find((u) => u.id === OWNER_ID);
        let user = null;
        if (email && claimsOwner(email) && !owner?.[key]) {
          if (!owner) {
            owner = { id: OWNER_ID, sub: null, email: null, name: "", createdAt: now };
            store.users.push(owner);
          }
          // An account made with this Google login before ADMIN_EMAIL was set
          // loses the login; the owner account (with the old plan) gets it.
          for (const u of store.users) if (u[key] === sub) u[key] = null;
          owner[key] = sub;
          user = owner;
        } else {
          user = store.users.find((u) => u[key] === sub);
          if (!user && email) {
            user = store.users.find((u) => u[otherKey] && !u[key] && u.email === email);
            if (user) user[key] = sub;
          }
        }
        if (!user) {
          user = { id: randomBytes(8).toString("hex"), [key]: sub, createdAt: now };
          store.users.push(user);
        }
        // With both logins the Google address stays, since Apple's may be a relay address.
        const newEmail = provider === "apple" && user.sub ? user.email || email : email || user.email;
        Object.assign(user, { email: newEmail || null, name: name || user.name || "" });
        // Needed to revoke the Apple login when the account is deleted.
        if (provider === "apple" && refreshToken) user.appleToken = refreshToken;
        recordLogin(user, provider, now);
        store.version += 1;
        return { ...user };
      }),
    );
  }

  async function userForPassword() {
    await migrate();
    return serial(async () => {
      await ensureOwner();
      return accounts.update((store) => {
        const owner = store.users.find((u) => u.id === OWNER_ID);
        recordLogin(owner, "password", new Date().toISOString());
        store.version += 1;
        return { ...owner };
      });
    });
  }

  /* Deletes an account and everything saved for it, including the daily copies.
     Returns the account as it was, or null if there is none. The owner account
     cannot be deleted: it holds the login that looks after the shared calendar. */
  async function deleteAccount(id) {
    await migrate();
    if (!validId(id) || id === OWNER_ID) return null;
    return serial(async () => {
      const user = await getUser(id);
      if (!user) return null;
      const without = (store) => {
        store.users = (Array.isArray(store.users) ? store.users : []).filter((u) => u?.id !== id);
      };
      // The plan first: if something fails, the account is still there to try again.
      await fs.rm(userStore(id).dataDir, { recursive: true, force: true });
      plans.delete(id);
      await accounts.updateBackups(without);
      await accounts.update((store) => {
        without(store);
        store.version += 1;
      });
      seenWritten.delete(id);
      return user;
    });
  }

  /* ---------- connected apps ----------
     A phone with MX Training has a random token. Only its hash is kept, on the
     account, so deleting the account also disconnects its phones. */

  const MAX_APP_TOKENS = 10;

  function addAppToken(userId, hash) {
    return serial(() =>
      accounts.update((store) => {
        const user = (Array.isArray(store.users) ? store.users : []).find((u) => u.id === userId);
        if (!user) return null;
        const tokens = Array.isArray(user.appTokens) ? user.appTokens : [];
        // The oldest is dropped when someone keeps reconnecting.
        user.appTokens = [...tokens, { hash, createdAt: new Date().toISOString() }].slice(-MAX_APP_TOKENS);
        return { ...user };
      }),
    );
  }

  async function userForAppToken(hash) {
    return (await listUsers()).find((u) => Array.isArray(u.appTokens) && u.appTokens.some((x) => x.hash === hash)) || null;
  }

  function removeAppToken(hash) {
    return serial(() =>
      accounts.update((store) => {
        for (const u of Array.isArray(store.users) ? store.users : []) {
          if (Array.isArray(u.appTokens)) u.appTokens = u.appTokens.filter((x) => x.hash !== hash);
        }
      }),
    );
  }

  // Disconnects all of the user's phones.
  function removeAppTokens(userId) {
    return serial(() =>
      accounts.update((store) => {
        for (const u of Array.isArray(store.users) ? store.users : []) if (u.id === userId) delete u.appTokens;
      }),
    );
  }

  /* ---------- login history (for the admin page) ----------
     lastLogin, lastLoginMethod and loginCount are kept on the account.
     Accounts from before login counting have no loginCount; their count
     starts at their next login, and `countedSince` says from when. lastSeen
     is the last request with a valid session, written at most once per
     SEEN_INTERVAL so that browsing does not write users.json all the time. */

  const SEEN_INTERVAL = 60 * 60 * 1000;
  const seenWritten = new Map();

  function recordLogin(user, method, now) {
    if (!Number.isInteger(user.loginCount)) {
      user.loginCount = 0;
      user.countedSince = now;
    }
    user.loginCount += 1;
    user.lastLogin = now;
    user.lastLoginMethod = method;
    user.lastSeen = now;
    seenWritten.set(user.id, Date.now());
  }

  async function touch(id) {
    const last = seenWritten.get(id) || 0;
    if (Date.now() - last < SEEN_INTERVAL) return;
    seenWritten.set(id, Date.now());
    await accounts.update((store) => {
      const user = (Array.isArray(store.users) ? store.users : []).find((u) => u.id === id);
      if (user) user.lastSeen = new Date().toISOString();
    });
  }

  /* A summary of every account and what it has saved, for admins. Read-only. */
  async function usersOverview() {
    await migrate();
    const cat = await catalogue.read();
    const catComps = (isObject(cat.plan) && Array.isArray(cat.plan.comps) ? cat.plan.comps : []).filter(isObject);
    const catIds = new Set(catComps.map((c) => c.id));
    const users = [];
    for (const u of await listUsers()) {
      if (!isObject(u) || !validId(u.id)) continue;
      const own = await userStore(u.id).read();
      const plan = isObject(own.plan) ? own.plan : {};
      const entries = isObject(plan.entries) ? plan.entries : {};
      const trainings = (Array.isArray(plan.trainings) ? plan.trainings : []).filter(isObject);
      const taking = Object.entries(entries).filter(([id, e]) => catIds.has(id) && isObject(e) && TAKING_PART.has(e.status));
      const privateComps = (Array.isArray(plan.comps) ? plan.comps : []).filter(isObject);
      users.push({
        id: u.id,
        name: u.name || "",
        email: u.email || "",
        google: Boolean(u.sub),
        apple: Boolean(u.appleSub),
        createdAt: u.createdAt || null,
        lastLogin: u.lastLogin || null,
        lastLoginMethod: u.lastLoginMethod || null,
        lastSeen: u.lastSeen || u.lastLogin || null,
        loginCount: Number.isInteger(u.loginCount) ? u.loginCount : null,
        countedSince: u.countedSince || null,
        data: {
          updatedAt: own.updatedAt || null,
          saves: Number(own.version) || 0,
          compsTakingPart: taking.length + privateComps.filter((c) => TAKING_PART.has(c.status)).length,
          privateComps: privateComps.length,
          trainings: trainings.length,
          trainingsDone: trainings.filter((t) => t.done).length,
          trainingHours: Math.round(trainings.reduce((sum, t) => sum + (Number(t.hours) || 0), 0) * 10) / 10,
        },
      });
    }
    return { catalogue: { comps: catComps.length, version: Number(cat.version) || 0, updatedAt: cat.updatedAt || null }, users };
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
      if (!(await getUser(user.id))) throw new Error("The account has been deleted.");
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

      const nextOwn = { entries, comps: privateComps, trainings: plan.trainings, settings: plan.settings };
      checkSize(nextOwn, own.plan);

      const now = new Date().toISOString();
      if (catalogueChanged) {
        await catalogue.update((store) => {
          store.plan = { comps: nextCatalogue };
          store.version = (Number(store.version) || 0) + 1;
          store.updatedAt = now;
        });
      }
      await userStore(user.id).update((store) => {
        store.plan = nextOwn;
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

  const takesPart = (comp) => TAKING_PART.has(comp.status);

  /* Adds a session from the app to the user's practices, or ticks off the
     planned practice `completes`. Returns false if that practice is gone.
     Nothing changes when the session is already there. */
  async function addAppSession(userId, { session, date, type, hours, note, completes }) {
    await migrate();
    return serial(async () => {
      if (!(await getUser(userId))) return false;
      const own = await userStore(userId).read();
      const plan = isObject(own.plan) ? own.plan : {};
      const trainings = Array.isArray(plan.trainings) ? plan.trainings : [];
      if (trainings.some((x) => isObject(x) && x.appSession === session)) return true;
      const planned = completes ? trainings.find((x) => isObject(x) && String(x.id) === completes && !x.done) : null;
      if (completes && !planned) return false;
      const next = planned
        ? trainings.map((x) => (x === planned ? { ...x, type, hours, done: true, note: [x.note, note].filter(Boolean).join("\n"), appSession: session } : x))
        : [...trainings, { id: `app-${session}`, date, type, hours, done: true, note, appSession: session }];
      const nextPlan = { entries: {}, comps: [], settings: {}, ...plan, trainings: next };
      checkSize(nextPlan, own.plan);
      await userStore(userId).update((store) => {
        store.plan = nextPlan;
        store.version = (Number(store.version) || 0) + 1;
        store.updatedAt = new Date().toISOString();
      });
      return true;
    });
  }

  return { takesPart, addAppToken, userForAppToken, removeAppToken, removeAppTokens, addAppSession, migrate, readPublic, mergedPlan, savePlan, getUser, listUsers, userForGoogle, userForApple, userForPassword, deleteAccount, touch, usersOverview, validId, catalogue, legacy, userStore };
}
