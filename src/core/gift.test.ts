// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { TRADES } from "../trades/registry";
import { BUILDINGS } from "./buildings";
import { addBundle, canAfford, grant } from "./economy";
import { GIFT_IDEAS, giftHelp, giftOpen, useGift } from "./gift";
import type { Bundle } from "./resources";
import { newGameState } from "./state";

const restorable = BUILDINGS.filter((b) => !b.startsRestored);

describe("Auntie Marrow's gift", () => {
  it("mends one building of any kind, once", () => {
    for (const b of restorable) {
      const st = newGameState(0);
      expect(giftOpen(st)).toBe(true);
      expect(useGift(st, "workshop")).toBe(false);
      expect(useGift(st, b.id)).toBe(true);
      expect(st.restored).toEqual(["workshop", b.id]);
      expect(st.stages[b.id]).toBe(1);
      expect(giftOpen(st)).toBe(false);
      expect(useGift(st, restorable.find((x) => x !== b)!.id)).toBe(false);
    }
  });

  it("points out buildings it can mend", () => {
    for (const id of GIFT_IDEAS) expect(restorable.map((b) => b.id)).toContain(id);
  });

  it("leads from any first building to a second within four puzzles, even if its trade pays only its own resources", () => {
    for (const b of restorable) {
      const st = newGameState(0);
      useGift(st, b.id);
      const trade = TRADES.find((t) => t.id === b.unlocksTrade)!;
      const pay: Bundle = Object.fromEntries(trade.produces.map((id) => [id, 5]));
      const payable = () => restorable.some((x) => x !== b && x.recipes.some((r) => canAfford(st.resources, r)));
      let n = 0;
      for (; !payable() && n < 20; n++) grant(st.resources, addBundle({ ...pay }, giftHelp(st, trade.id, pay)));
      expect(n, b.id).toBeLessThanOrEqual(4);
      // Enough for a mend: nothing more is added.
      expect(giftHelp(st, trade.id, pay)).toEqual({});
    }
  });

  it("adds nothing in the Workshop, before the gift is used, or once two buildings are mended", () => {
    const st = newGameState(0);
    expect(giftHelp(st, "workshop", { timber: 2 })).toEqual({});
    useGift(st, "croft");
    expect(giftHelp(st, "workshop", { timber: 2 })).toEqual({});
    expect(giftHelp(st, "croft", {})).toEqual({});
    expect(giftHelp(st, "croft", { cloth: 5 })).not.toEqual({});
    st.restored.push("nets", "netloft");
    expect(giftHelp(st, "croft", { cloth: 5 })).toEqual({});
  });
});
