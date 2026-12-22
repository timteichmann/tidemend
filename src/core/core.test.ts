// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { canAfford, grant, spend } from "./economy";
import { emptyWallet } from "./resources";
import { SaveManager, exportSave, exportUnreadable, importSave } from "./saves";
import { newGameState, parseState, SAVE_VERSION } from "./state";
import { MemoryStore } from "./storage";

describe("economy", () => {
  it("spends only when affordable", () => {
    const w = emptyWallet();
    grant(w, { timber: 5, iron: 1 });
    expect(canAfford(w, { timber: 5 })).toBe(true);
    expect(spend(w, { timber: 5, iron: 2 })).toBe(false);
    expect(w.timber).toBe(5);
    expect(spend(w, { timber: 3, iron: 1 })).toBe(true);
    expect(w).toMatchObject({ timber: 2, iron: 0 });
  });
});

describe("state parsing", () => {
  it("round-trips a fresh state", () => {
    const s = newGameState(1000);
    expect(parseState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("repairs bad fields and drops unknown buildings", () => {
    const s = parseState({ version: 1, resources: { timber: -3, iron: 2.7, bogus: 9 }, restored: ["nope", "bakery"] });
    expect(s.resources.timber).toBe(0);
    expect(s.resources.iron).toBe(2);
    expect(s.restored).toContain("bakery");
    expect(s.restored).toContain("workshop");
    expect(s.restored).not.toContain("nope");
  });

  it("keeps the seen trade intros it knows, once each", () => {
    expect(parseState({ version: 1 }).seenGuides).toEqual([]);
    expect(parseState({ version: 1, seenGuides: ["bakery", "nope", 3, "bakery", "nets"] }).seenGuides).toEqual(["bakery", "nets"]);
    expect(parseState({ version: 1, seenGuides: ["tavern:pyramid", "nope:x", "tavern:Bad", "tavern:a:b", "tavern:pyramid"] }).seenGuides).toEqual(["tavern:pyramid"]);
  });

  it("rejects non-saves and newer versions", () => {
    expect(() => parseState(null)).toThrow();
    expect(() => parseState({})).toThrow();
    expect(() => parseState({ version: SAVE_VERSION + 1 })).toThrow(/newer/);
  });
});

describe("save files", () => {
  it("exports and imports, and rejects foreign files with a readable message", () => {
    const s = newGameState(5);
    s.resources.goods = 7;
    expect(importSave(exportSave(s)).resources.goods).toBe(7);
    expect(() => importSave("not json")).toThrow(/save file/);
    expect(() => importSave('{"hello":1}')).toThrow(/Tidemend/);
  });

  it("persists through the store and keeps unreadable saves", async () => {
    const store = new MemoryStore();
    const m = new SaveManager(store, 0);
    const s = newGameState();
    s.resources.herbs = 4;
    m.queue(s);
    await m.flush();
    expect((await m.load()).resources.herbs).toBe(4);

    await store.set("save", "{broken");
    const fresh = await m.load();
    expect(fresh.resources.herbs).toBe(0);
    expect([...store.data.keys()].some((k) => k.startsWith("save-unreadable-"))).toBe(true);
    expect(m.unreadable).toBe("{broken");
  });

  it("exports an unreadable save as a file a version that knows it can import", () => {
    expect(exportUnreadable("{broken")).toBe("{broken");
    const newer = JSON.stringify({ ...newGameState(), version: SAVE_VERSION + 1 });
    expect(() => importSave(exportUnreadable(newer))).toThrow(/newer/);
    expect(importSave(exportUnreadable(JSON.stringify(newGameState(5)))).createdAt).toBe(5);
  });

  it("tries a failed save again, and says so once", async () => {
    const store = new MemoryStore();
    const write = store.set.bind(store);
    store.set = () => Promise.reject(new Error("full"));
    const m = new SaveManager(store, 0, 1e9);
    let told = 0;
    m.onProblem = () => told++;
    const s = newGameState();
    s.resources.herbs = 4;
    m.queue(s);
    await m.flush();
    await m.flush();
    expect(told).toBe(1);
    expect(store.data.size).toBe(0);
    store.set = write;
    await m.flush();
    expect((await m.load()).resources.herbs).toBe(4);
  });

  it("never lets a late failure bring the replaced town back", async () => {
    const store = new MemoryStore();
    const write = store.set.bind(store);
    let fail = (_: Error) => {};
    store.set = () => new Promise((_, reject) => (fail = reject));
    const m = new SaveManager(store, 0, 1e9);
    m.queue(newGameState());
    const first = m.flush();
    store.set = write;
    const other = newGameState();
    other.resources.herbs = 9;
    await m.replace(other);
    fail(new Error("full"));
    await first;
    await m.flush();
    expect((await m.load()).resources.herbs).toBe(9);
  });
});
