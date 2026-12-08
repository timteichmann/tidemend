// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { FILL, MAX_SIZE, STAGE_AT, cluesOf, flipRows, isLineSolvable, isSolved, newSailloft, paint, widthOf, type SailloftState } from "../../src/trades/sailloft/logic";
import { MOTIFS } from "../../src/trades/sailloft/motifs";
import { HEIRLOOMS } from "../../src/trades/heirlooms";
import { rampAt } from "../../src/trades/stage";
import { problems, sweep } from "./kit";

/** Every way to lay out the runs `clue` in a line of `n` squares, as bit masks. */
function lineFits(clue: readonly number[], n: number): number[] {
  const out: number[] = [];
  const rec = (j: number, pos: number, mask: number) => {
    if (j === clue.length) {
      out.push(mask);
      return;
    }
    const len = clue[j]!;
    for (let start = pos; start + len <= n; start++) {
      let m = mask;
      for (let i = start; i < start + len; i++) m |= 1 << i;
      rec(j + 1, start + len + 1, m);
    }
  };
  rec(0, 0, 0);
  return out;
}

/**
 * Count the pictures the clues allow (up to `limit`), by trying every row
 * that fits its clue, top to bottom, and dropping any choice a column's clue
 * already rules out. Independent of the game's line solver.
 */
export function countPictures(rows: readonly string[], limit = 2): number {
  const clues = cluesOf(rows);
  const h = clues.rows.length;
  const w = clues.cols.length;
  const fits = clues.rows.map((c) => lineFits(c, w));
  const grid: number[] = [];
  let found = 0;
  /** Is column c's clue still possible with rows 0..r filled? */
  const colOk = (c: number, r: number): boolean => {
    const clue = clues.cols[c]!;
    let k = 0;
    let run = 0;
    for (let y = 0; y <= r; y++) {
      if (grid[y]! & (1 << c)) run++;
      else if (run) {
        if (clue[k] !== run) return false;
        k++;
        run = 0;
      }
    }
    if (run && (k >= clue.length || run > clue[k]!)) return false;
    // What's left must still fit in the rows below.
    const rest = h - 1 - r;
    let need = 0;
    if (run) {
      need = clue[k]! - run;
      for (let j = k + 1; j < clue.length; j++) need += 1 + clue[j]!;
    } else {
      for (let j = k; j < clue.length; j++) need += (j > k ? 1 : 0) + clue[j]!;
    }
    if (r === h - 1) return run ? k === clue.length - 1 && clue[k] === run : k === clue.length;
    return need <= rest;
  };
  const rec = (r: number) => {
    if (found >= limit) return;
    if (r === h) {
      found++;
      return;
    }
    for (const m of fits[r]!) {
      grid[r] = m;
      let ok = true;
      for (let c = 0; c < w && ok; c++) ok = colOk(c, r);
      if (ok) rec(r + 1);
    }
  };
  rec(0);
  return found;
}

/** Stitch the picture through the game's own `paint`; returns whether the sail is then finished. */
function stitch(s: SailloftState): boolean {
  const work = { ...s, cells: [...s.cells], history: [] } as SailloftState;
  const w = widthOf(s.puzzle.rows);
  const on = s.puzzle.rows.flatMap((row, r) => [...row].flatMap((ch, c) => (ch !== "." ? [r * w + c] : [])));
  paint(work, on, FILL);
  return isSolved(work);
}

sweep<SailloftState>({
  id: "sailloft",
  rule: "The sail is square and has something to stitch in every row and column (or an empty one only where the picture is drawn so); its clues allow exactly one picture (counted independently by brute force) and line logic alone reaches it, so it never needs a guess; stitching it (through `paint`) finishes the sail; it is the size of its building stage (or two smaller, for a breather).",
  make: newSailloft,
  check: (s, stage) => {
    const rows = s.puzzle.rows;
    const size = rows.length;
    const want = Math.min(MAX_SIZE, [5, 5, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8, 8, 9, 9, 9, 9][rampAt(STAGE_AT, stage)] ?? MAX_SIZE);
    return problems(
      rows.some((r) => r.length !== size) && "the sail is not square",
      !rows.some((r) => /[^.]/.test(r)) && "nothing to stitch",
      countPictures(rows) !== 1 && "the clues allow more than one picture",
      !isLineSolvable(rows) && "line logic alone doesn't finish it",
      !stitch(s) && "stitching the picture doesn't finish the sail",
      size !== want && !(want >= 8 && size === want - 2) && `a ${size}x${size} sail at stage ${stage}`,
    );
  },
  stats: (s) => ({ size: s.puzzle.rows.length, heirloom: HEIRLOOMS.some((h) => h.id === s.puzzle.motif) ? 1 : 0 }),
  tide: { trade: "sailloft" },
});

describe.runIf(process.env.SWEEP)("sweep: every hand-drawn sail picture", () => {
  it("has exactly one picture for its clues, either way round, and line logic finds it", () => {
    const bad: string[] = [];
    let checked = 0;
    for (const m of [...MOTIFS, ...HEIRLOOMS]) {
      for (const rows of m.mirror === false ? [m.rows] : [m.rows, flipRows(m.rows)]) {
        checked++;
        const n = countPictures(rows, 3);
        if (n !== 1) bad.push(`${m.id}${rows === m.rows ? "" : " (mirrored)"}: ${n === 3 ? "3 or more" : n} pictures`);
        else if (!isLineSolvable(rows)) bad.push(`${m.id}${rows === m.rows ? "" : " (mirrored)"}: needs more than line logic`);
      }
    }
    console.log(`sail pictures: ${MOTIFS.length} motifs and ${HEIRLOOMS.length} heirlooms, ${checked} ways round checked, ${bad.length} bad`);
    expect(bad).toEqual([]);
  });
});
