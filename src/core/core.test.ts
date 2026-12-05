// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { canAfford, grant, spend } from "./economy";
import { emptyWallet } from "./resources";
import { SaveManager, exportSave, importSave } from "./saves";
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
  it("exports and imports", () => {
    const s = newGameState(5);
    s.resources.goods = 7;
    expect(importSave(exportSave(s)).resources.goods).toBe(7);
  });

  it("rejects foreign files with a readable message", () => {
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
  });
});
