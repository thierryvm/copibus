/**
 * Where this phone keeps its backup key (ADR 0018): IndexedDB, as a non-extractable CryptoKey, so even
 * a script running in the page cannot read the key back out. Tied to one account: another account
 * signing in on this phone does not inherit it. Reinstalling the app wipes it, and that is the point:
 * getting the backup back then takes the vault passphrase (or recovery code).
 */
const DB = "copibus-backup";
const STORE = "keys";
const ID = "backup";

interface Held {
  userId: string;
  key: CryptoKey;
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb"));
  });
}

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = f(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("indexeddb"));
    });
  } finally {
    d.close();
  }
}

/** The backup key of this account on this phone, or null (none, other account, storage blocked). */
export async function loadBackupKey(userId: string): Promise<CryptoKey | null> {
  try {
    const held = (await run("readonly", (s) => s.get(ID))) as Held | undefined;
    return held && held.userId === userId ? held.key : null;
  } catch {
    return null;
  }
}

export async function saveBackupKey(userId: string, key: CryptoKey): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put({ userId, key } satisfies Held, ID));
    return true;
  } catch {
    return false;
  }
}

export async function forgetBackupKey(): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(ID));
  } catch {
    // Nothing kept, nothing to forget.
  }
}
