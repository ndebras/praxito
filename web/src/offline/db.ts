import type { Me } from "../api/client";
import type { components } from "../api/schema";
import type { News, Queued } from "./queue";

type FilterGroup = components["schemas"]["FilterGroup"];

/** The copy kept on the device, in IndexedDB. Without it (private browsing), it lives in memory only. */
export const KINDS = ["project", "section", "label", "filter", "task", "comment"] as const;
export type Kind = (typeof KINDS)[number];

const NAME = "praxito";
const VERSION = 3;
const META = "meta";
/** The last results of the saved filters, which only the server can run. */
const RESULTS = "result";
/** The changes the server does not have yet, in order, and what it said of those it got. */
const QUEUE = "queue";
const NEWS = "news";
const STORES = [...KINDS, META, RESULTS, QUEUE, NEWS];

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
      if (missing(QUEUE)) db.createObjectStore(QUEUE, { keyPath: "seq", autoIncrement: true });
      if (missing(NEWS)) db.createObjectStore(NEWS, { keyPath: "id" });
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

/** The changes to send and the news to show, as every tab sees them; null without a database. */
export async function readQueue(): Promise<{ items: Queued[]; news: News[] } | null> {
  const db = await open();
  if (!db) return null;
  const tx = db.transaction([QUEUE, NEWS]);
  const items = result<Queued[]>(tx.objectStore(QUEUE).getAll());
  const news = result<News[]>(tx.objectStore(NEWS).getAll());
  return { items: await items, news: await news };
}

/** Keeps a change to send and returns its rank; null without a database. */
export async function addToQueue(item: Omit<Queued, "seq">): Promise<number | null> {
  const db = await open();
  if (!db) return null;
  const tx = db.transaction(QUEUE, "readwrite");
  const finished = done(tx);
  const seq = await result(tx.objectStore(QUEUE).add(item));
  await finished;
  return seq as number;
}

/** Removes changes that were sent or taken back, changes those of `put` and keeps the news, all at once. */
export async function changeQueue({ remove = [], put = [], news = [] }: { remove?: number[]; put?: Queued[]; news?: News[] }): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction([QUEUE, NEWS], "readwrite");
  const finished = done(tx);
  for (const seq of remove) tx.objectStore(QUEUE).delete(seq);
  for (const item of put) tx.objectStore(QUEUE).put(item);
  for (const item of news) tx.objectStore(NEWS).put(item);
  await finished;
}

export async function removeNews(ids: string[]): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(NEWS, "readwrite");
  const finished = done(tx);
  for (const id of ids) tx.objectStore(NEWS).delete(id);
  await finished;
}

/** The name this device gives itself: the server tells its changes from those of others. */
export async function deviceId(): Promise<string> {
  const made = crypto.randomUUID();
  const db = await open();
  if (!db) return made;
  const tx = db.transaction(META, "readwrite");
  const finished = done(tx);
  const known = await result<string | undefined>(tx.objectStore(META).get("device"));
  if (!known) tx.objectStore(META).put(made, "device");
  await finished;
  return known ?? made;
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
