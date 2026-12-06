// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {
  CLEAN_STAGE, MAX_TIER, TIERS, allPeals, cleanPay, cleanPossible, parOf, takeClean, candidates, clearDraft, clearSlot, finishPuzzle, goodsFor, hint, isSolved, newBellTower,
  parseBellTower, place, ring, score, useHint, type BellState,
} from "./logic";
import { belltower } from "./index";

/** A state with a chosen peal. */
function withPeal(peal: number[], bells: number, repeats = false): BellState {
  const s = newBellTower(1);
  s.puzzle = { ...s.puzzle, slots: peal.length, bells, repeats, peal };
  s.tries = [];
  s.draft = peal.map(() => -1);
  s.known = peal.map(() => -1);
  s.ruled = [];
  return s;
}

function tryPeal(s: BellState, peal: number[]): void {
  s.draft = [...peal];
  expect(ring(s)).toBe("ok");
}

describe("bell tower scoring", () => {
  it("counts right places and right bells in wrong places", () => {
    expect(score([0, 1, 2], [0, 1, 2])).toEqual({ exact: 3, near: 0 });
    expect(score([0, 1, 2], [2, 0, 1])).toEqual({ exact: 0, near: 3 });
    expect(score([0, 1, 2], [0, 2, 3])).toEqual({ exact: 1, near: 1 });
    expect(score([0, 1, 2], [3, 4, 5])).toEqual({ exact: 0, near: 0 });
  });

  it("counts a repeated bell only as often as the peal rings it", () => {
    expect(score([1, 1, 2, 3], [1, 2, 1, 1])).toEqual({ exact: 1, near: 2 });
    expect(score([0, 1, 2, 3], [1, 1, 1, 1])).toEqual({ exact: 1, near: 0 });
  });
});

describe("bell tower play", () => {
  it("fills places in order and refuses a bell twice without repeats", () => {
    const s = withPeal([0, 1, 2], 4);
    expect(place(s, 3)).toBe("ok");
    expect(place(s, 3)).toBe("twice");
    expect(place(s, 1)).toBe("ok");
    expect(place(s, 0)).toBe("ok");
    expect(place(s, 2)).toBe("full");
    expect(s.draft).toEqual([3, 1, 0]);
    expect(clearSlot(s, 1)).toBe(true);
    expect(clearSlot(s, 1)).toBe(false);
    expect(place(s, 2)).toBe("ok");
    expect(s.draft).toEqual([3, 2, 0]);
    clearDraft(s);
    expect(s.draft).toEqual([-1, -1, -1]);
  });

  it("lets a bell ring twice when the peal allows repeats", () => {
    const s = withPeal([1, 1, 2], 4, true);
    expect(place(s, 1)).toBe("ok");
    expect(place(s, 1)).toBe("ok");
  });

  it("rings only finished peals, each once, and is solved by the right one", () => {
    const s = withPeal([0, 1, 2], 4);
    place(s, 0);
    expect(ring(s)).toBe("unfinished");
    tryPeal(s, [0, 2, 1]);
    expect(ring(s)).toBe("again");
    expect(isSolved(s)).toBe(false);
    tryPeal(s, [0, 1, 2]);
    expect(isSolved(s)).toBe(true);
    expect(s.tries).toHaveLength(2);
  });
});

describe("bell tower reasoning", () => {
  it("lists every possible peal", () => {
    expect(allPeals({ slots: 3, bells: 4, repeats: false })).toHaveLength(24);
    expect(allPeals({ slots: 3, bells: 4, repeats: true })).toHaveLength(64);
  });

  it("keeps only peals that fit every answer, always including the real one", () => {
    const s = withPeal([2, 0, 3], 5);
    expect(candidates(s.puzzle, [])).toHaveLength(60);
    tryPeal(s, [0, 1, 2]);
    tryPeal(s, [3, 4, 0]);
    const left = candidates(s.puzzle, s.tries);
    expect(left.length).toBeLessThan(60);
    expect(left).toContainEqual([2, 0, 3]);
  });

  it("hints a proved place, then a ruled-out bell, else a peal that fits", () => {
    const s = withPeal([0, 1, 2], 4);
    // With nothing rung yet, nothing is proved: a hint suggests a fitting peal.
    expect(hint(s)?.kind).toBe("try");
    // Bell 3 rung everywhere scores nothing, so it is not in the peal.
    s.puzzle.repeats = true;
    tryPeal(s, [3, 3, 3]);
    expect(hint(s)).toEqual({ kind: "absent", bell: 3 });
    useHint(s, hint(s)!);
    expect(s.ruled).toEqual([3]);
    tryPeal(s, [0, 3, 3]);
    expect(hint(s)).toEqual({ kind: "place", slot: 0, bell: 0 });
    useHint(s, hint(s)!);
    expect(s.known).toEqual([0, -1, -1]);
    expect(s.draft[0]).toBe(0);
  });

  it("solves any peal by following hints alone", () => {
    for (let stage = 1; stage <= 5; stage++) {
      const start = performance.now();
      for (let seed = 1; seed <= 3; seed++) {
        const s = newBellTower(seed * 31 + stage);
        s.stage = stage;
        finishPuzzleFor(s);
        for (let k = 0; k < 60 && !isSolved(s); k++) {
          const h = hint(s)!;
          expect(h).not.toBeNull();
          useHint(s, h);
          if (h.kind === "try" || !s.draft.includes(-1)) {
            if (ring(s) === "again") continue;
          }
          // Every proved place really is in the peal.
          s.known.forEach((b, i) => b >= 0 && expect(b).toBe(s.puzzle.peal[i]));
          for (const b of s.ruled) expect(s.puzzle.peal).not.toContain(b);
        }
        expect(isSolved(s)).toBe(true);
      }
      warnIfSlow(`bell tower stage ${stage} (3 peals by hints)`, performance.now() - start, 1500);
    }
  });
});

/** Set out a fresh peal for the state's stage, keeping its progress. */
function finishPuzzleFor(s: BellState): void {
  s.tries = [[...s.puzzle.peal]];
  const solved = s.solved;
  finishPuzzle(s);
  s.solved = solved;
}

describe("bell tower orders", () => {
  it("grows harder, and pays more goods", () => {
    expect(TIERS[0]).toMatchObject({ slots: 3, bells: 4, repeats: false });
    expect(TIERS[MAX_TIER]!.repeats).toBe(true);
    expect(goodsFor(0)).toBe(15);
    expect(goodsFor(MAX_TIER)).toBe(40);
  });

  it("makes peals that follow the tier's rules", () => {
    for (let seed = 1; seed < 40; seed++) {
      const s = newBellTower(seed);
      s.stage = 1 + (seed % 5);
      finishPuzzleFor(s);
      const p = s.puzzle;
      expect(p.peal).toHaveLength(p.slots);
      for (const b of p.peal) expect(b).toBeLessThan(p.bells);
      if (!p.repeats) expect(new Set(p.peal).size).toBe(p.slots);
    }
  });

  it("hands in a finished order and sets out the next", () => {
    const s = newBellTower(4);
    expect(finishPuzzle(s)).toBeNull();
    const before = s.puzzle;
    tryPeal(s, before.peal);
    expect(finishPuzzle(s)).toEqual(before.reward);
    expect(s.solved).toBe(1);
    expect(s.tries).toEqual([]);
    expect(s.draft.every((b) => b === -1)).toBe(true);
  });
});

describe("bell tower clean peal", () => {
  /** A tier-0 peal (par 4) at a stage where clean peals pay. */
  const fresh = () => {
    const s = withPeal([0, 1, 2], 4);
    s.puzzle.tier = 0;
    s.stage = CLEAN_STAGE;
    return s;
  };

  it("pays a peal found within par and without a hint, once", () => {
    const s = fresh();
    expect(parOf(s.puzzle)).toBe(4);
    expect(cleanPossible(s)).toBe(true);
    tryPeal(s, [3, 2, 1]);
    tryPeal(s, [1, 2, 0]);
    tryPeal(s, [0, 2, 1]);
    expect(cleanPossible(s)).toBe(true);
    expect(takeClean(s)).toBeNull();
    tryPeal(s, [0, 1, 2]);
    expect(takeClean(s)).toEqual(cleanPay(0));
    expect(s.cleans).toBe(1);
    expect(takeClean(s)).toBeNull();
    // The next peal starts clean again.
    finishPuzzle(s);
    expect(s.hinted).toBeUndefined();
  });

  it("is lost past par, or with a hint, and doesn't pay at the first stage", () => {
    const late = fresh();
    for (const p of [[3, 2, 1], [1, 2, 0], [0, 2, 1], [2, 0, 1]]) tryPeal(late, p);
    expect(cleanPossible(late)).toBe(false);
    tryPeal(late, [0, 1, 2]);
    expect(takeClean(late)).toBeNull();

    const hinted = fresh();
    useHint(hinted, hint(hinted)!);
    expect(cleanPossible(hinted)).toBe(false);
    tryPeal(hinted, [0, 1, 2]);
    expect(takeClean(hinted)).toBeNull();

    const first = fresh();
    first.stage = 1;
    expect(cleanPossible(first)).toBe(false);
    tryPeal(first, [0, 1, 2]);
    expect(takeClean(first)).toBeNull();
  });

  it("has a par for every tier, never easier as tiers rise, and pays more later", () => {
    for (let k = 1; k < TIERS.length; k++) expect(TIERS[k]!.par).toBeGreaterThanOrEqual(TIERS[k - 1]!.par);
    expect(cleanPay(MAX_TIER).goods!).toBeGreaterThan(cleanPay(0).goods!);
  });

  it("saves a used hint", () => {
    const s = fresh();
    useHint(s, hint(s)!);
    s.cleans = 2;
    const back = parseBellTower(JSON.parse(JSON.stringify(s)))!;
    expect(back.hinted).toBe(true);
    expect(back.cleans).toBe(2);
  });
});

describe("bell tower saves", () => {
  it("round-trips through JSON", () => {
    const s = newBellTower(8);
    place(s, 0);
    s.draft = s.draft.map((b, i) => (b >= 0 ? b : (i + 1) % s.puzzle.bells));
    if (ring(s) === "ok") useHint(s, hint(s)!);
    const back = parseBellTower(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
  });

  it("drops broken parts and keeps the progress", () => {
    const s = newBellTower(9);
    s.solved = 5;
    const raw = JSON.parse(JSON.stringify(s));
    raw.tries = [[0], "x"];
    raw.known = raw.puzzle.peal.map((b: number) => (b + 1) % raw.puzzle.bells);
    raw.ruled = [raw.puzzle.peal[0], 99];
    const back = parseBellTower(raw)!;
    expect(back.tries).toEqual([]);
    expect(back.known.every((b) => b === -1)).toBe(true);
    expect(back.ruled).toEqual([]);
    raw.puzzle.peal = [9, 9, 9];
    const fresh = parseBellTower(raw)!;
    expect(fresh.solved).toBe(5);
    expect(fresh.puzzle.peal.every((b) => b < fresh.puzzle.bells)).toBe(true);
    expect(parseBellTower(null)).toBeNull();
    expect(parseBellTower({ solved: 1 })).toBeNull();
  });
});

describe("bell tower trade", () => {
  it("mainly produces goods", () => {
    expect(belltower.produces).toEqual(["goods"]);
    expect(belltower.createScene).toBeDefined();
  });
});
