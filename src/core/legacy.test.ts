// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Each step of legacy.ts moves its old saves over. A step's test goes when the step does. */
import { describe, expect, it } from "vitest";
import { hint, newCargo, parseCargo, place } from "../trades/cargo/logic";
import { parseHouse } from "../trades/tavern/house";
import { newTavern } from "../trades/tavern/logic";
import { COLS, ROWS, parseWorkshop } from "../trades/workshop/logic";
import { MIGRATIONS, migrate, migrateStats } from "./legacy";
import { parsePayouts, parseStats } from "./playstats";
import { SAVE_VERSION, newGameState, parseState } from "./state";

/** A save of version 1 with `parts` in it, as it comes out of storage. */
function oldSave(parts: Record<string, unknown>): unknown {
  return JSON.parse(JSON.stringify({ ...newGameState(), version: 1, ...parts }));
}

/** Rename keys of `o` (deeply) by `names`: today's cargo state written as the Stone Quay saved it. */
function renamed(o: unknown, names: Record<string, string>): unknown {
  if (Array.isArray(o)) return o.map((v) => renamed(v, names));
  if (typeof o !== "object" || o === null) return o;
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [names[k] ?? k, renamed(v, names)]));
}

describe("save versions", () => {
  it("are the newest step's, and the steps never go back a version", () => {
    if (MIGRATIONS.length) expect(SAVE_VERSION).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.to);
    MIGRATIONS.forEach((m, k) => k > 0 && expect(m.to).toBeGreaterThanOrEqual(MIGRATIONS[k - 1]!.to));
  });

  it("leave a current save alone", () => {
    const st = newGameState();
    st.restored.push("netloft");
    const raw = JSON.parse(JSON.stringify(st)) as Record<string, unknown>;
    migrate(raw);
    expect(raw).toEqual(JSON.parse(JSON.stringify(st)));
  });
});

describe("the workshop's 7x8 board", () => {
  it("moves onto the 6x7 board, keeping the best items and progress", () => {
    const cells: unknown[] = new Array(56).fill(null);
    cells[50] = { kind: "gen", chain: "wood" };
    for (let i = 0; i < 50; i++) cells[i] = { kind: "item", chain: "cloth", level: 1 + (i % 6) };
    const got = parseState(oldSave({ trades: { workshop: { cells, dust: new Array(56).fill(true), orders: [], nextOrderId: 9, delivered: 12, rngState: 5 } } }));
    const s = parseWorkshop(got.trades.workshop, 3)!;
    expect(s.cells).toHaveLength(COLS * ROWS);
    expect(s.dust.every((d) => !d)).toBe(true);
    expect(s.delivered).toBe(12);
    // The board is full, so the two newer generators wait for space.
    expect(s.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    const levels = s.cells.flatMap((c) => (c?.kind === "item" ? [c.level] : []));
    expect(levels).toHaveLength(COLS * ROWS - 3);
    expect(levels.filter((l) => l === 6)).toHaveLength(8); // all 8 level-6 items survived
  });
});

describe("brews from before recipes", () => {
  it("get the pay they had: 15 tinctures for 3 colours up to 40 for 7, at the apothecary's pay factor", () => {
    const pay = (colors: number, reward?: unknown) => {
      const got = parseState(oldSave({ trades: { apothecary: { brew: { colors, ...(reward ? { reward } : {}) } } } }));
      return ((got.trades.apothecary as { brew: { reward: { tincture: number } } }).brew.reward).tincture;
    };
    expect([pay(3), pay(5), pay(7)]).toEqual([35, 65, 90]);
    expect(pay(5, { tincture: 40 })).toBe(40); // a brew that saved its pay keeps it
  });
});

describe("the tavern's lone Tideturn", () => {
  it("becomes the house at Tideturn", () => {
    const old = newTavern(4);
    old.solved = 7;
    const got = parseState(oldSave({ trades: { tavern: old } }));
    const h = parseHouse(got.trades.tavern, 3)!;
    expect(h.table).toBe("tideturn");
    expect(h.tideturn!.solved).toBe(7);
    expect(h.tideturn!.deal).toEqual(old.deal);
    expect(h.pyramid).toBeUndefined();
  });
});

describe("saves from before stages", () => {
  it("give every restored building the stage its trade had reached, under its building's name of today", () => {
    const got = parseState(oldSave({
      restored: ["workshop", "garden", "bakery", "tavern", "boardwalk", "clams"],
      stages: undefined,
      trades: { garden: { rngState: 3, solved: 40 }, bakery: { rngState: 3, baked: 4 }, tavern: { ...newTavern(2), solved: 9 }, nets: { mended: 6 } },
    }));
    expect(got.stages).toEqual({ workshop: 1, garden: 5, bakery: 2, tavern: 4, netloft: 3, clams: 1 });
  });

  it("leave stages a save already has alone", () => {
    const got = parseState(oldSave({ restored: ["workshop", "garden"], stages: { workshop: 2, garden: 1 }, trades: { garden: { solved: 40 } } }));
    expect(got.stages).toEqual({ workshop: 2, garden: 1 });
  });
});

describe("the net loft and the cargo dock", () => {
  it("keeps the net loft's and the cargo dock's progress, decorations, finds and the order on the frame", () => {
    // A cargo order part-way through, at stage 2 with a sealed crate coming, and a move to undo.
    const s = newCargo(7, 2);
    s.puzzle.sealAt = 0;
    s.cart[0] = { ...s.cart[0]!, sealed: 0 };
    s.puzzle.startCart = s.cart.map((c) => c && { ...c });
    const h = hint(s)!;
    expect(place(s, h.slot, h.at)).not.toBeNull();
    s.solved = 12;
    const old = renamed(JSON.parse(JSON.stringify(s)), {
      cart: "barrow", loads: "courses", sealedSet: "carvedSet", sealed: "carved", startCart: "startBarrow", sealAt: "carveAt",
    });

    const st = newGameState() as unknown as Record<string, unknown>;
    Object.assign(st, {
      version: 1,
      restored: ["workshop", "boardwalk", "quay"],
      stages: { workshop: 1, boardwalk: 3, quay: 2 },
      seenGuides: ["workshop", "nets", "quay"],
      trades: { quay: old },
      mastery: { quay: 30, nets: 9 },
      finds: { carving: 2, pearl: 1 },
      decor: { owned: ["birdbath", "bench"], placed: { quay: "bench", gate: "birdbath" } },
    });
    const got = parseState(JSON.parse(JSON.stringify(st)));

    expect(got.version).toBe(SAVE_VERSION);
    expect(got.restored).toEqual(expect.arrayContaining(["workshop", "netloft", "cargo"]));
    expect(got.restored).not.toContain("boardwalk");
    expect(got.stages).toMatchObject({ netloft: 3, cargo: 2 });
    expect(got.seenGuides).toEqual(["workshop", "nets", "cargo"]);
    expect(got.mastery).toEqual({ cargo: 30, nets: 9 });
    expect(got.finds).toEqual({ sealed: 2, pearl: 1 });
    expect(got.decor).toEqual({ owned: ["crates", "bench"], placed: { market: "bench", gate: "crates" } });
    // The very same order, not a fresh one: its frame, its cart, its sealed crate and its undo.
    expect(got.trades.quay).toBeUndefined();
    const back = parseCargo(got.trades.cargo, 2)!;
    expect(back.solved).toBe(12);
    expect(back.grid).toEqual(s.grid);
    expect(back.cart).toEqual(s.cart);
    expect(back.loads).toBe(s.loads);
    expect(back.puzzle).toEqual(s.puzzle);
    expect(back.history).toEqual(s.history);
  });
});

describe("the Tavern's first table", () => {
  it("counts Barnaby's old introduction as Tideturn's, so Klondike's is told", () => {
    const st = parseState(oldSave({ version: 2, seenGuides: ["workshop", "tavern", "tavern:pyramid"] }));
    expect(st.seenGuides).toEqual(["workshop", "tavern:tideturn", "tavern:pyramid"]);
    expect(parseState(oldSave({ version: 2, seenGuides: ["workshop"] })).seenGuides).toEqual(["workshop"]);
  });
});

describe("the Stone Quay's play stats", () => {
  it("join the Cargo Dock's, and its payouts are logged under it", () => {
    const totals = {
      since: 5,
      trades: {
        quay: { ms: 60_000, openMs: 1000, payouts: 2, base: { goods: 10 }, got: { goods: 12 } },
        cargo: { ms: 30_000, openMs: 0, payouts: 1, base: { goods: 5, fish: 2 }, got: { goods: 5 } },
        nets: { ms: 10, openMs: 0, payouts: 0, base: {}, got: {} },
      },
    };
    const log = [{ trade: "quay", n: 1 }, { trade: "nets", n: 1 }];
    migrateStats(totals, log);
    const got = parseStats(totals);
    expect(Object.keys(got.trades).sort()).toEqual(["cargo", "nets"]);
    expect(got.trades.cargo).toEqual({ ms: 90_000, openMs: 1000, payouts: 3, base: { goods: 15, fish: 2 }, got: { goods: 17 } });
    expect(parsePayouts(log).map((p) => p.trade)).toEqual(["cargo", "nets"]);
    // Done once: running again changes nothing, and stats without the quay are left alone.
    const again = JSON.parse(JSON.stringify(totals));
    migrateStats(again, []);
    expect(again).toEqual(totals);
    migrateStats(null, null);
  });

  it("move over on their own when the Cargo Dock has none yet", () => {
    const totals = { trades: { quay: { ms: 5, openMs: 0, payouts: 1, base: {}, got: { goods: 3 } } } };
    migrateStats(totals, []);
    expect(totals.trades).toEqual({ cargo: { ms: 5, openMs: 0, payouts: 1, base: {}, got: { goods: 3 } } });
  });
});
