// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Tiny key-value storage: IndexedDB in the browser, with localStorage and in-memory fallbacks. */
export interface KeyValueStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

const DB_NAME = "tidemend";
const STORE = "kv";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function openDb(): Promise<IDBDatabase> {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => {
    if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
  };
  return req(r);
}

class IdbStore implements KeyValueStore {
  private constructor(private db: IDBDatabase) {}

  static async open(): Promise<IdbStore> {
    return new IdbStore(await openDb());
  }

  private tx(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE);
  }

  /** Resolves once the value is really kept: a full disk may only show when the transaction ends. */
  private put(key: string, value: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const store = this.tx("readwrite");
      const tx = store.transaction;
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("The write was aborted"));
      store.put(value, key);
    });
  }

  async get(key: string): Promise<string | undefined> {
    const v = await req(this.tx("readonly").get(key));
    return typeof v === "string" ? v : undefined;
  }

  async set(key: string, value: string): Promise<void> {
    try {
      await this.put(key, value);
    } catch (e) {
      // Browsers may drop the connection of a page left in the background: once more on a new one.
      const old = this.db;
      this.db = await openDb().catch(() => {
        throw e;
      });
      old.close();
      await this.put(key, value);
    }
  }
}

class LocalStore implements KeyValueStore {
  async get(key: string) {
    return localStorage.getItem(`${DB_NAME}:${key}`) ?? undefined;
  }
  async set(key: string, value: string) {
    localStorage.setItem(`${DB_NAME}:${key}`, value);
  }
}

export class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  async get(key: string) {
    return this.data.get(key);
  }
  async set(key: string, value: string) {
    this.data.set(key, value);
  }
}

/** Best available store: IndexedDB, else localStorage, else memory (progress lost on reload). */
export async function openBestStore(): Promise<KeyValueStore> {
  try {
    if (typeof indexedDB !== "undefined") return await IdbStore.open();
  } catch {
    /* private mode or blocked: fall through */
  }
  try {
    localStorage.setItem(`${DB_NAME}:probe`, "1");
    localStorage.removeItem(`${DB_NAME}:probe`);
    return new LocalStore();
  } catch {
    return new MemoryStore();
  }
}
