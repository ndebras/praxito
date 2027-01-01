import type { Me } from "../api/client";
import type { components } from "../api/schema";

type FilterGroup = components["schemas"]["FilterGroup"];

/** The copy kept on the device, in IndexedDB. Without it (private browsing), it lives in memory only. */
export const KINDS = ["project", "section", "label", "filter", "task", "comment"] as const;
export type Kind = (typeof KINDS)[number];

const NAME = "praxito";
const VERSION = 2;
const META = "meta";
/** The last results of the saved filters, which only the server can run. */
const RESULTS = "result";
const STORES = [...KINDS, META, RESULTS];

let opening: Promise<IDBDatabase | null> | null = null;

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("The device refused to keep the copy"));
  });

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The device refused to read the copy"));
  });

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(NAME, VERSION);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      const missing = (name: string) => !db.objectStoreNames.contains(name);
      for (const kind of KINDS) if (missing(kind)) db.createObjectStore(kind, { keyPath: "id" });
      for (const name of [META, RESULTS]) if (missing(name)) db.createObjectStore(name);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab runs a newer version of the app: let it change the database.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => resolve(null);
  });
  return opening;
}

/** What goes with the objects: who they belong to and how fresh they are. */
export type Meta = {
  userId: string;
  /** To ask for the changes since then. */
  cursor: string;
  /** When everything was last read again, and when the server last answered (milliseconds). */
  fullAt: number;
  syncedAt: number;
};

/** What a saved filter found, and when (milliseconds). */
export type FilterResult = { query: string; at: number; groups: FilterGroup[] };

export type Stored = { meta: Meta; me: Me | undefined; objects: Record<Kind, { id: string }[]>; results: FilterResult[] };

export async function readCopy(): Promise<Stored | null> {
  const db = await open();
  if (!db) return null;
  const tx = db.transaction(STORES);
  const meta = result<Meta | undefined>(tx.objectStore(META).get("sync"));
  const me = result<Me | undefined>(tx.objectStore(META).get("me"));
  const results = result<FilterResult[]>(tx.objectStore(RESULTS).getAll());
  const lists = KINDS.map((kind) => result<{ id: string }[]>(tx.objectStore(kind).getAll()));
  const [found, ...objects] = [await meta, ...(await Promise.all(lists))];
  if (!found) return null;
  return { meta: found, me: await me, results: await results, objects: Object.fromEntries(KINDS.map((kind, i) => [kind, objects[i]])) as Stored["objects"] };
}

export type Changes = { replace: boolean; put: [Kind, { id: string }][]; remove: [Kind, string][] };

/** Saves changes, unless another tab already saved a later state. */
export async function writeCopy(meta: Meta, { replace, put, remove }: Changes): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction([...KINDS, META], "readwrite");
  const finished = done(tx);
  const before = await result<Meta | undefined>(tx.objectStore(META).get("sync"));
  if (!before || before.userId !== meta.userId || before.cursor <= meta.cursor) {
    if (replace) for (const kind of KINDS) tx.objectStore(kind).clear();
    for (const [kind, id] of remove) tx.objectStore(kind).delete(id);
    for (const [kind, object] of put) tx.objectStore(kind).put(object);
    tx.objectStore(META).put(meta, "sync");
  }
  await finished;
}

/** Keeps who is signed in, to open the app without the network. */
export async function writeMe(me: Me): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(META, "readwrite");
  const finished = done(tx);
  tx.objectStore(META).put(me, "me");
  await finished;
}

/** Keeps the result of a filter, and forgets those of filters that are gone. */
export async function writeResult(found: FilterResult, gone: string[]): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(RESULTS, "readwrite");
  const finished = done(tx);
  for (const query of gone) tx.objectStore(RESULTS).delete(query);
  tx.objectStore(RESULTS).put(found, found.query);
  await finished;
}

/** Forgets everything: nothing of the tasks stays on the device. */
export async function clearDevice(): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(STORES, "readwrite");
  const finished = done(tx);
  for (const store of STORES) tx.objectStore(store).clear();
  await finished;
}
