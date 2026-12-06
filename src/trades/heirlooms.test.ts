// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { isPaletteKey } from "../engine/palette";
import { newGameState, parseState } from "../core/state";
import { HEIRLOOMS, HEIRLOOM_STAGE, heirloomPay, isHeirloom, maybeHeirloom, takeHeirloom } from "./heirlooms";
import { cluesOf, isLineSolvable, newSailloft, makePuzzle as makeSail } from "./sailloft/logic";
import { MOTIFS } from "./sailloft/motifs";
import { newCroft } from "./croft/logic";
import type { Game } from "../core/game";

describe("heirlooms", () => {
  it("are square, drawn in palette keys, solvable by line logic, with no empty lines", () => {
    for (const h of HEIRLOOMS) {
      const n = h.rows.length;
      expect(h.rows.every((r) => r.length === n), h.id).toBe(true);
      expect(h.rows.every((r) => [...r].every((ch) => ch === "." || isPaletteKey(ch))), h.id).toBe(true);
      expect(isLineSolvable(h.rows), h.id).toBe(true);
      const cl = cluesOf(h.rows);
      expect([...cl.rows, ...cl.cols].every((c) => c.length > 0), h.id).toBe(true);
    }
  });

  it("have unique ids that fit a save, apart from the motifs, and come in every size from 6 to 10", () => {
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

  it("turn up now and then from the second stage on, and never touch the dice at the first", () => {
    const rng = { rngState: 9 };
    expect(maybeHeirloom(rng, 1, 8)).toBeNull();
    expect(rng.rngState).toBe(9);
    let seen = 0;
    for (let k = 0; k < 400; k++) {
      const h = maybeHeirloom(rng, HEIRLOOM_STAGE, 8);
      if (h) {
        seen++;
        expect(h.rows).toHaveLength(8);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(seen).toBeLessThan(120);
    expect(maybeHeirloom(rng, 3, 5)).toBeNull();
    expect(heirloomPay(5).cloth!).toBeGreaterThan(heirloomPay(2).cloth!);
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
    expect(takeHeirloom(game, "anchor", 3)).toBeNull();
    expect(takeHeirloom(game, HEIRLOOMS[0]!.id, 3)).toEqual({ first: true, pay: heirloomPay(3) });
    expect(takeHeirloom(game, HEIRLOOMS[0]!.id, 3)).toEqual({ first: false, pay: heirloomPay(3) });
    expect(game.state.heirlooms[HEIRLOOMS[0]!.id]).toBe(2);
    const back = parseState(JSON.parse(JSON.stringify(game.state)));
    expect(back.heirlooms).toEqual({ [HEIRLOOMS[0]!.id]: 2 });
    expect(parseState({ ...game.state, heirlooms: { a: -1, b: "x", c: 2.5 } }).heirlooms).toEqual({ c: 2 });
  });
});
