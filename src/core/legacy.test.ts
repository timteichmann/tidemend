// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Each step of legacy.ts moves its old saves over. A step's test goes when the step does. */
import { describe, expect, it } from "vitest";
import { hint, newCargo, parseCargo, place } from "../trades/cargo/logic";
import { MIGRATIONS, migrate } from "./legacy";
import { SAVE_VERSION, newGameState, parseState } from "./state";

/** Rename keys of `o` (deeply) by `names`: today's cargo state written as the Stone Quay saved it. */
function renamed(o: unknown, names: Record<string, string>): unknown {
  if (Array.isArray(o)) return o.map((v) => renamed(v, names));
  if (typeof o !== "object" || o === null) return o;
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [names[k] ?? k, renamed(v, names)]));
}

describe("save versions", () => {
  it("are the newest step's, and every step moves one version on", () => {
    expect(SAVE_VERSION).toBe(MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1]!.to : SAVE_VERSION);
    MIGRATIONS.forEach((m, k) => k > 0 && expect(m.to).toBe(MIGRATIONS[k - 1]!.to + 1));
  });

  it("leave a current save alone", () => {
    const st = newGameState();
    st.restored.push("netloft");
    const raw = JSON.parse(JSON.stringify(st)) as Record<string, unknown>;
    migrate(raw);
    expect(raw).toEqual(JSON.parse(JSON.stringify(st)));
  });
});

describe("step 2: the net loft and the cargo dock", () => {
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
