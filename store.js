import fs from "fs/promises";
import { mkdirSync, accessSync, constants } from "fs";
import path from "path";

/* ---------- lagring: en JSON-fil, skrivs atomärt och i kö ----------
   Allt i planen (tävlingar, träningspass, inställningar) ligger i plan.json och
   skrivs bara via update(). Varje skrivning går till en temporär fil som
   fsync:as och sedan döps om, så att plan.json aldrig blir halvskriven. */

const EMPTY = { version: 0, updatedAt: null, plan: null };

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const handle = await fs.open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

// `name` picks the file: <name>.json with daily copies in backups/<name>-<day>.json.
export function createStore(dataDir, { log = console, name = "plan" } = {}) {
  const dataFile = path.join(dataDir, `${name}.json`);
  const backupDir = path.join(dataDir, "backups");
  const backupPattern = new RegExp(`^${name}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
  mkdirSync(backupDir, { recursive: true });
  accessSync(dataDir, constants.W_OK);

  async function latestBackup() {
    const files = (await fs.readdir(backupDir).catch(() => []))
      .filter((f) => backupPattern.test(f))
      .sort()
      .reverse();
    for (const f of files) {
      try {
        return { file: f, store: JSON.parse(await fs.readFile(path.join(backupDir, f), "utf8")) };
      } catch {}
    }
    return null;
  }

  async function read() {
    let text;
    try {
      text = await fs.readFile(dataFile, "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return { ...EMPTY };
      throw err;
    }
    try {
      return { ...EMPTY, ...JSON.parse(text) };
    } catch (err) {
      // Trasig plan.json: använd senaste läsbara dagskopian i stället för att
      // låta alla anrop misslyckas. Nästa sparning skriver en hel fil igen.
      const backup = await latestBackup();
      if (!backup) throw err;
      log.error(`${name}.json gick inte att läsa (${err.message}). Använder backups/${backup.file}.`);
      return { ...EMPTY, ...backup.store };
    }
  }

  async function write(store) {
    const json = JSON.stringify(store, null, 2);
    await writeAtomic(dataFile, json);
    // En kopia per dag, så att det går att gå tillbaka om något blir fel.
    const day = new Date().toISOString().slice(0, 10);
    await writeAtomic(path.join(backupDir, `${name}-${day}.json`), json);
  }

  let queue = Promise.resolve();

  // Läs, ändra och skriv i tur och ordning, så att två samtidiga sparningar
  // aldrig skriver över varandra.
  function update(mutator) {
    const run = queue.then(async () => {
      const store = await read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  // Applies a change to every daily copy too, e.g. to really delete something.
  function updateBackups(mutator) {
    const run = queue.then(async () => {
      for (const f of (await fs.readdir(backupDir)).filter((name) => backupPattern.test(name))) {
        const file = path.join(backupDir, f);
        let store;
        try {
          store = JSON.parse(await fs.readFile(file, "utf8"));
        } catch (err) {
          log.error(`backups/${f} gick inte att läsa (${err.message}) och ändrades inte.`);
          continue;
        }
        mutator(store);
        await writeAtomic(file, JSON.stringify(store, null, 2));
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  async function exists() {
    return fs.access(dataFile).then(() => true, () => false);
  }

  return { dataDir, dataFile, backupDir, read, update, updateBackups, exists };
}
