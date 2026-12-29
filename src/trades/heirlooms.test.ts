// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { isPaletteKey } from "../engine/palette";
import { newGameState, parseState } from "../core/state";
import { FOUND_HEIRLOOM_SHARE, HEIRLOOMS, HEIRLOOM_CHANCE, HEIRLOOM_STAGE, foundHeirlooms, heirloomPay, isHeirloom, maybeHeirloom, takeHeirloom } from "./heirlooms";
import { GRADES, cluesOf, isLineSolvable, newSailloft, readsOf, makePuzzle as makeSail } from "./sailloft/logic";
import { MOTIFS } from "./sailloft/motifs";
import { finishPuzzle as finishKnit, newCroft, nextInput } from "./croft/logic";
import type { Game } from "../core/game";

describe("heirlooms", () => {
  it("are square, drawn in palette keys, solvable by line logic, with no empty lines and unique ids that fit a save", () => {
    for (const h of HEIRLOOMS) {
      const n = h.rows.length;
      expect(h.rows.every((r) => r.length === n), h.id).toBe(true);
      expect(h.rows.every((r) => [...r].every((ch) => ch === "." || isPaletteKey(ch))), h.id).toBe(true);
      expect(isLineSolvable(h.rows), h.id).toBe(true);
      const cl = cluesOf(h.rows);
      expect([...cl.rows, ...cl.cols].every((c) => c.length > 0), h.id).toBe(true);
    }
    const ids = HEIRLOOMS.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id.length).toBeLessThanOrEqual(24);
      expect(MOTIFS.some((m) => m.id === id)).toBe(false);
      expect(isHeirloom(id)).toBe(true);
    }
    for (let n = 6; n <= 10; n++) expect(HEIRLOOMS.some((h) => h.rows.length === n), `size ${n}`).toBe(true);
    expect(isHeirloom("anchor")).toBe(false);
  });

  it("are no easier on the largest sails than the middling pictures there", () => {
    for (const h of HEIRLOOMS) if (h.rows.length === 10) expect(readsOf(h.rows), h.id).toBeGreaterThanOrEqual(GRADES[1].least);
  });

  it("turn up in the size asked for", () => {
    const rng = { rngState: 9 };
    let seen = 0;
    for (let k = 0; k < 400; k++) {
      const h = maybeHeirloom(rng, HEIRLOOM_STAGE, 8);
      if (h) {
        seen++;
        expect(h.rows).toHaveLength(8);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("come up unfound first, found ones rarely, and none shown lately", () => {
    const tens = HEIRLOOMS.filter((h) => h.rows.length === 10).map((h) => h.id);
    const draw = (found: string[], recent: string[]) => {
      const rng = { rngState: 4 };
      const count: Record<string, number> = {};
      const N = 20000;
      for (let k = 0; k < N; k++) {
        const h = maybeHeirloom(rng, 5, 10, found, recent);
        if (h) count[h.id] = (count[h.id] ?? 0) + 1;
      }
      return { count, share: Object.values(count).reduce((a, b) => a + b, 0) / N };
    };
    // None found: the usual chance, over both.
    expect(draw([], []).share).toBeCloseTo(HEIRLOOM_CHANCE, 1);
    // One found: only the other comes, as often as both did.
    const one = draw([tens[0]!], []);
    expect(Object.keys(one.count)).toEqual([tens[1]]);
    expect(one.share).toBeCloseTo(HEIRLOOM_CHANCE, 1);
    // All found: they still come, but rarely.
    const all = draw(tens, []);
    expect(Object.keys(all.count).sort()).toEqual([...tens].sort());
    expect(all.share).toBeCloseTo(HEIRLOOM_CHANCE * FOUND_HEIRLOOM_SHARE, 2);
    // One shown lately is left out, found or not.
    expect(Object.keys(draw([], [tens[0]!]).count)).toEqual([tens[1]]);
    expect(draw([], tens).share).toBe(0);
  });

  it("are listed found once in the logbook", () => {
    const game = { state: newGameState() } as unknown as Game;
    expect(foundHeirlooms(game)).toEqual([]);
    takeHeirloom(game, "sailloft", HEIRLOOMS[1]!.id, 3);
    expect(foundHeirlooms(game)).toEqual([HEIRLOOMS[1]!.id]);
  });

  it("let the Wool Croft make its next picture ahead, the logbook read before or after the heirloom is noted", () => {
    let seed = 1;
    while (!isHeirloom(newCroft(seed, 3).puzzle.motif)) seed++;
    const s = newCroft(seed, 3);
    const game = { state: newGameState() } as unknown as Game;
    const before = nextInput(s, foundHeirlooms(game));
    takeHeirloom(game, "croft", s.puzzle.motif, 3);
    expect(nextInput(s, foundHeirlooms(game))).toEqual(before);
    expect(before.found).toEqual([s.puzzle.motif]);
    s.moves = [...s.puzzle.solution];
    finishKnit(s, null, foundHeirlooms(game));
    expect(s.puzzle.motif === before.found[0]).toBe(false);
  });

  it("come up in the Sail Loft and the Wool Croft", () => {
    const sail = newSailloft(3, 4);
    let sails = 0;
    for (let k = 0; k < 80; k++) {
      makeSail(sail);
      if (isHeirloom(sail.puzzle.motif)) sails++;
    }
    expect(sails).toBeGreaterThan(0);
    let knits = 0;
    for (let seed = 1; seed < 40 && !knits; seed++) if (isHeirloom(newCroft(seed, 3).puzzle.motif)) knits++;
    expect(knits).toBeGreaterThan(0);
  });

  it("are counted in the game state, the first of each kind told apart, and saved", () => {
    const game = { state: newGameState() } as unknown as Game;
    expect(takeHeirloom(game, "croft", "anchor", 3)).toBeNull();
    expect(takeHeirloom(game, "croft", HEIRLOOMS[0]!.id, 3)).toEqual({ first: true, pay: heirloomPay("croft", 3) });
    expect(takeHeirloom(game, "croft", HEIRLOOMS[0]!.id, 3)).toEqual({ first: false, pay: heirloomPay("croft", 3) });
    expect(game.state.heirlooms[HEIRLOOMS[0]!.id]).toBe(2);
    const back = parseState(JSON.parse(JSON.stringify(game.state)));
    expect(back.heirlooms).toEqual({ [HEIRLOOMS[0]!.id]: 2 });
    expect(parseState({ ...game.state, heirlooms: { a: -1, b: "x", c: 2.5 } }).heirlooms).toEqual({ c: 2 });
  });
});
