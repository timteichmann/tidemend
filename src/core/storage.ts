// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Tiny key-value storage: IndexedDB in the browser, with localStorage and in-memory fallbacks. */
export interface KeyValueStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

const DB_NAME = "tidemend";
const STORE = "kv";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IdbStore implements KeyValueStore {
  private constructor(private db: IDBDatabase) {}

  static async open(): Promise<IdbStore> {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
    };
    return new IdbStore(await req(r));
  }

  private tx(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE);
  }

  async get(key: string): Promise<string | undefined> {
    const v = await req(this.tx("readonly").get(key));
    return typeof v === "string" ? v : undefined;
  }

  async set(key: string, value: string): Promise<void> {
    await req(this.tx("readwrite").put(value, key));
  }

  async delete(key: string): Promise<void> {
    await req(this.tx("readwrite").delete(key));
  }
}

export class LocalStore implements KeyValueStore {
  async get(key: string) {
    return localStorage.getItem(`${DB_NAME}:${key}`) ?? undefined;
  }
  async set(key: string, value: string) {
    localStorage.setItem(`${DB_NAME}:${key}`, value);
  }
  async delete(key: string) {
    localStorage.removeItem(`${DB_NAME}:${key}`);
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
  async delete(key: string) {
    this.data.delete(key);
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
