/** The copy kept on the device, in IndexedDB. Without it (private browsing), it lives in memory only. */
export const KINDS = ["project", "section", "label", "filter", "task", "comment"] as const;
export type Kind = (typeof KINDS)[number];

const NAME = "praxito";
const VERSION = 1;
const META = "meta";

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
      for (const kind of KINDS) request.result.createObjectStore(kind, { keyPath: "id" });
      request.result.createObjectStore(META);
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

export type Stored = { meta: Meta; objects: Record<Kind, { id: string }[]> };

export async function readCopy(): Promise<Stored | null> {
  const db = await open();
  if (!db) return null;
  const tx = db.transaction([...KINDS, META]);
  const meta = result<Meta | undefined>(tx.objectStore(META).get("sync"));
  const lists = KINDS.map((kind) => result<{ id: string }[]>(tx.objectStore(kind).getAll()));
  const [found, ...objects] = [await meta, ...(await Promise.all(lists))];
  if (!found) return null;
  return { meta: found, objects: Object.fromEntries(KINDS.map((kind, i) => [kind, objects[i]])) as Stored["objects"] };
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

/** Forgets everything: nothing of the tasks stays on the device. */
export async function clearDevice(): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction([...KINDS, META], "readwrite");
  const finished = done(tx);
  for (const store of [...KINDS, META]) tx.objectStore(store).clear();
  await finished;
}
