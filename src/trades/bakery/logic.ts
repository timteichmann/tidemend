// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bakery (polyomino packing) rules, free of any rendering so they can be tested.
 *
 * A batch is a baking tray of `cols` x `rows` cells, a few of them burnt and
 * unusable, and a counter full of pastries. Each pastry is a polyomino of 2 to
 * 5 cells. Pastries can be turned a quarter at a time and set anywhere on the
 * tray where they fit; the batch is done when the tray is filled exactly. Any
 * arrangement that fills it counts, not only the one it was cut from. There
 * are no timers or move limits; undo and restart are free.
 *
 * Batches are made by cutting the free cells of the tray into random pieces,
 * so every batch can be finished by construction; the solver double-checks it
 * and, further along, picks the cut with the fewest ways to finish.
 *
 * From the second stage on, some batches have a cherry tart among the
 * pastries and a warm spot on the tray, by the oven. Finish with the tart
 * over the warm spot and it bakes golden, for extra goods. It is a real
 * choice: the tray can be filled with the tart there, and also without.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { isInt } from "../saved";
import { payOf, scalePay } from "../pay";

export const MIN_SIZE = 2;
export const MAX_SIZE = 5;
const MAX_COLS = 7;
const MAX_ROWS = 6;
/** Pastry looks (see sprites.ts); one per piece, neighbours on the tray differ. */
export const KINDS = 8;
/** The cherry tart's look: one past the everyday ones, so it never turns up by chance. */
export const TART_KIND = KINDS;
/** Undo steps kept in saves. */
const MAX_MOVES = 200;

/** A cell as [x, y]. */
export type Cell = [x: number, y: number];
/** Where a piece is: quarter turns clockwise, and the tray cell of its top-left corner (x = -1 on the counter). */
export type Spot = [rot: number, x: number, y: number];
/** A move remembers the piece and where it was before, so undo puts it back. */
export type Move = [piece: number, rot: number, x: number, y: number];

export interface Piece {
  /** Cells in the orientation it was cut in (rot 0), normalised to start at 0,0. */
  cells: Cell[];
  /** Pastry look. */
  kind: number;
}

export interface Tier {
  cols: number;
  rows: number;
  blocked: number;
  min: number;
  max: number;
  /** Same-shaped pieces allowed. */
  twins: number;
  /** Cuts tried, keeping the one with the fewest solutions (1 = take the first). */
  tries: number;
}

/**
 * The difficulty curve, gentlest first: the tray grows, burnt spots appear,
 * pieces get bigger (and so more alike), and later cuts are picked for having
 * few solutions, so it takes real thought rather than luck.
 */
export const TIERS: readonly Tier[] = [
  { cols: 4, rows: 3, blocked: 0, min: 2, max: 4, twins: 2, tries: 1 },
  { cols: 4, rows: 4, blocked: 0, min: 2, max: 4, twins: 2, tries: 1 },
  { cols: 5, rows: 4, blocked: 0, min: 3, max: 4, twins: 2, tries: 3 },
  { cols: 5, rows: 4, blocked: 1, min: 3, max: 5, twins: 2, tries: 3 },
  { cols: 5, rows: 5, blocked: 1, min: 3, max: 5, twins: 2, tries: 4 },
  { cols: 6, rows: 5, blocked: 1, min: 4, max: 5, twins: 2, tries: 4 },
  { cols: 6, rows: 5, blocked: 2, min: 4, max: 5, twins: 2, tries: 5 },
  { cols: 6, rows: 6, blocked: 2, min: 4, max: 5, twins: 2, tries: 5 },
  { cols: 7, rows: 5, blocked: 1, min: 4, max: 5, twins: 3, tries: 6 },
  { cols: 7, rows: 6, blocked: 2, min: 4, max: 5, twins: 3, tries: 6 },
  { cols: 7, rows: 6, blocked: 3, min: 4, max: 5, twins: 3, tries: 6 },
];
export const MAX_TIER = TIERS.length - 1;

/** Townsfolk who come by for an order. */
export const PATRONS = ["Mara", "Jory", "Elsie", "Tamsin", "Hollis", "Wren", "Ned", "Ottilie", "Sol", "Bea"] as const;

export const ORDERS = [
  msg("the ferry crossing"), msg("the net-menders' lunch"), msg("a picnic on the dunes"), msg("the lighthouse tea"), msg("a wedding on the quay"),
  msg("the fleet's breakfast"), msg("a birthday by the cove"), msg("a rainy afternoon"), msg("the harbor fair"), msg("the school bake sale"),
  msg("the night watch"), msg("a walk to the point"), msg("the choir practice"), msg("a supper for two"),
] as const;

/** Off-trade resources the bakery yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "fish"];

export interface Batch {
  patron: string;
  order: string;
  tier: number;
  cols: number;
  rows: number;
  /** Burnt cells, as y * cols + x. */
  blocked: number[];
  pieces: Piece[];
  reward: Bundle;
  /** How each piece lies on the counter when the batch is set out. */
  startRot: number[];
  /** The cherry tart (a piece index, of look TART_KIND), if this batch has one. */
  tart?: number;
  /** The warm spot by the oven (y * cols + x), with the tart. */
  warm?: number;
}

export interface BakeryState extends RngState {
  batch: Batch;
  /** Where every piece is now. */
  spots: Spot[];
  /** Moves made in this batch, for undo. */
  moves: Move[];
  /** Batches finished so far. */
  baked: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

// ---- shapes ----

/** Shift cells so the smallest x and y are 0, sorted top to bottom, left to right. */
export function normalise(cells: readonly Cell[]): Cell[] {
  const mx = Math.min(...cells.map((c) => c[0]));
  const my = Math.min(...cells.map((c) => c[1]));
  return cells.map(([x, y]) => [x - mx, y - my] as Cell).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** The cells turned `rot` quarter turns clockwise (on screen, y pointing down). */
export function rotated(cells: readonly Cell[], rot: number): Cell[] {
  let out = cells.map(([x, y]) => [x, y] as Cell);
  for (let k = 0; k < (((rot % 4) + 4) % 4); k++) out = out.map(([x, y]) => [-y, x] as Cell);
  return normalise(out);
}

const keyOfCells = (cells: readonly Cell[]) => cells.map((c) => c.join(",")).join(";");

/** Same key for the same shape in any rotation (mirror images stay different: pieces can't be flipped). */
export function shapeKey(cells: readonly Cell[]): string {
  return [0, 1, 2, 3].map((r) => keyOfCells(rotated(cells, r))).sort()[0]!;
}

/** Width and height of the cells' bounding box. */
export function extent(cells: readonly Cell[]): [w: number, h: number] {
  return [Math.max(...cells.map((c) => c[0])) + 1, Math.max(...cells.map((c) => c[1])) + 1];
}

/** Distinct orientations of a shape, as rotation numbers. */
export function orientations(cells: readonly Cell[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  for (let r = 0; r < 4; r++) {
    const k = keyOfCells(rotated(cells, r));
    if (!seen.has(k)) {
      seen.add(k);
      out.push(r);
    }
  }
  return out;
}

export function isConnected(cells: readonly Cell[]): boolean {
  if (cells.length === 0) return false;
  const set = new Set(cells.map((c) => c.join(",")));
  const seen = new Set<string>([cells[0]!.join(",")]);
  const stack = [cells[0]!];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    for (const [dx, dy] of DIRS) {
      const k = `${x + dx},${y + dy}`;
      if (set.has(k) && !seen.has(k)) {
        seen.add(k);
        stack.push([x + dx, y + dy]);
      }
    }
  }
  return seen.size === set.size;
}

const DIRS: readonly Cell[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// ---- the tray ----

/** Tray cells covered by a piece at a spot (none while it is on the counter). */
export function cellsAt(piece: Piece, spot: Spot): Cell[] {
  if (spot[1] < 0) return [];
  return rotated(piece.cells, spot[0]).map(([x, y]) => [x + spot[1], y + spot[2]] as Cell);
}

/**
 * Owner of every tray cell: -2 burnt, -1 free, otherwise the piece index.
 * Pieces are laid in order; one that does not fit is left out (`skip`).
 */
export function occupancy(b: Batch, spots: readonly Spot[], skip = -1): number[] {
  const occ = new Array<number>(b.cols * b.rows).fill(-1);
  for (const i of b.blocked) occ[i] = -2;
  spots.forEach((s, i) => {
    if (i === skip) return;
    for (const [x, y] of cellsAt(b.pieces[i]!, s)) occ[y * b.cols + x] = i;
  });
  return occ;
}

/** Whether piece `i` fits at `spot` with all the other pieces where they are. */
export function fits(b: Batch, spots: readonly Spot[], i: number, spot: Spot): boolean {
  if (spot[1] < 0) return true;
  const occ = occupancy(b, spots, i);
  return cellsAt(b.pieces[i]!, spot).every(([x, y]) => x >= 0 && y >= 0 && x < b.cols && y < b.rows && occ[y * b.cols + x] === -1);
}

export const onTray = (s: Spot) => s[1] >= 0;

export function isSolved(s: BakeryState): boolean {
  return s.spots.every(onTray);
}

/**
 * Move piece `i` to `spot` (x = -1 puts it back on the counter, keeping the
 * turn). Returns false, changing nothing, if it doesn't fit or nothing changes.
 */
export function place(s: BakeryState, i: number, spot: Spot): boolean {
  const cur = s.spots[i];
  if (!cur) return false;
  const to: Spot = spot[1] < 0 ? [((spot[0] % 4) + 4) % 4, -1, -1] : [((spot[0] % 4) + 4) % 4, spot[1], spot[2]];
  if (to[0] === cur[0] && to[1] === cur[1] && to[2] === cur[2]) return false;
  if (!fits(s.batch, s.spots, i, to)) return false;
  s.moves.push([i, ...cur]);
  if (s.moves.length > MAX_MOVES) s.moves.shift();
  s.spots[i] = to;
  return true;
}

/** Turn a piece on the counter a quarter clockwise. */
export function turn(s: BakeryState, i: number): boolean {
  const cur = s.spots[i];
  if (!cur || onTray(cur)) return false;
  return place(s, i, [cur[0] + 1, -1, -1]);
}

/**
 * Turn a piece lying on the tray a quarter clockwise, about the cell `pivot`
 * (the one that was tapped) if it fits there, else about its own corner. Returns
 * the new spot, or null if it doesn't fit either way (the piece stays put).
 */
export function turnOnTray(s: BakeryState, i: number, pivot: Cell): Spot | null {
  const cur = s.spots[i];
  if (!cur || !onTray(cur)) return null;
  const piece = s.batch.pieces[i]!;
  const rot = (cur[0] + 1) % 4;
  // Where the pivot cell is within the piece now, and where it ends up after turning.
  const before = rotated(piece.cells, cur[0]);
  const after = rotated(piece.cells, rot);
  const [ow, oh] = extent(before);
  const px = pivot[0] - cur[1];
  const py = pivot[1] - cur[2];
  // Clockwise: (x, y) -> (h - 1 - y, x) within the bounding box.
  const nx = oh - 1 - py;
  const ny = px;
  const tries: Spot[] = [[rot, pivot[0] - nx, pivot[1] - ny], [rot, cur[1], cur[2]]];
  const [nw, nh] = extent(after);
  // Also keep it centred on where it was, for long pieces.
  tries.push([rot, cur[1] + Math.floor((ow - nw) / 2), cur[2] + Math.floor((oh - nh) / 2)]);
  for (const t of tries) if (t[1] >= 0 && t[2] >= 0 && place(s, i, t)) return t;
  return null;
}

/** Take back the last move. Returns the piece it moved, or null if there is nothing to undo. */
export function undo(s: BakeryState): number | null {
  const m = s.moves.pop();
  if (!m) return null;
  const [i, rot, x, y] = m;
  s.spots[i] = [rot, x, y];
  return i;
}

/** Clear the tray: every piece back on the counter as it was set out. */
export function restart(s: BakeryState): void {
  s.spots = s.batch.startRot.map((r) => [r, -1, -1] as Spot);
  s.moves = [];
}

// ---- solver ----

interface Prepared {
  /** Orientations per piece: rotation and cells. */
  orients: { rot: number; cells: Cell[] }[][];
  /** First piece with the same shape, so identical pieces are only tried once per cell. */
  twinOf: number[];
}

function prepare(pieces: readonly Piece[]): Prepared {
  const keys = pieces.map((p) => shapeKey(p.cells));
  return {
    orients: pieces.map((p) => orientations(p.cells).map((rot) => ({ rot, cells: rotated(p.cells, rot) }))),
    twinOf: keys.map((k) => keys.indexOf(k)),
  };
}

export interface SolveResult {
  /** Spots of the first solution found, or null. */
  first: Spot[] | null;
  /** Solutions counted (up to `max`); identical pieces swapped count once. */
  count: number;
  /** True if the search ran out of budget before it was done. */
  gaveUp: boolean;
}

/**
 * Exact-cover search: always fill the first empty cell (reading order) with
 * some unused piece, in any orientation. Pieces already on the tray in `fixed`
 * stay where they are. Stops after `max` solutions or `limit` steps.
 */
export function solve(b: Batch, fixed: readonly (Spot | null)[] = [], max = 1, limit = 200_000, each?: (spots: readonly Spot[]) => void): SolveResult {
  const { cols, rows, pieces } = b;
  const prep = prepare(pieces);
  // The hot loop of making and hinting trays: a typed array, and each orientation's cells as offsets
  // from its first cell, worked out before the search.
  const occ = new Int16Array(cols * rows).fill(-1);
  for (const i of b.blocked) occ[i] = -2;
  const offsets = prep.orients.map((os) => os.map((o) => {
    const [fx, fy] = o.cells[0]!;
    return { rot: o.rot, fx, fy, d: o.cells.flatMap(([x, y]) => [x - fx, y - fy]) };
  }));
  const used = pieces.map(() => false);
  const spots: Spot[] = pieces.map(() => [0, -1, -1]);
  fixed.forEach((s, i) => {
    if (!s || !onTray(s) || i >= pieces.length) return;
    used[i] = true;
    spots[i] = [s[0], s[1], s[2]];
    for (const [x, y] of cellsAt(pieces[i]!, s)) occ[y * cols + x] = i;
  });
  const res: SolveResult = { first: null, count: 0, gaveUp: false };
  let budget = limit;
  const dfs = (from: number): boolean => {
    let e = from;
    while (e < occ.length && occ[e] !== -1) e++;
    if (e === occ.length) {
      if (used.every(Boolean)) {
        res.count++;
        each?.(spots);
        if (!res.first) res.first = spots.map((s) => [...s] as Spot);
      }
      return res.count >= max;
    }
    if (--budget <= 0) {
      res.gaveUp = true;
      return true;
    }
    const ex = e % cols;
    const ey = Math.floor(e / cols);
    for (let i = 0; i < pieces.length; i++) {
      if (used[i]) continue;
      // Identical pieces are interchangeable: only try the first unused one.
      const t = prep.twinOf[i]!;
      let skip = false;
      for (let j = t; j < i; j++) if (!used[j] && prep.twinOf[j] === t) skip = true;
      if (skip) continue;
      for (const o of offsets[i]!) {
        // The first cell in reading order must land on the empty cell.
        const d = o.d;
        let ok = true;
        for (let k = 0; k < d.length; k += 2) {
          const cx = ex + d[k]!;
          const cy = ey + d[k + 1]!;
          if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || occ[cy * cols + cx] !== -1) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (let k = 0; k < d.length; k += 2) occ[(ey + d[k + 1]!) * cols + ex + d[k]!] = i;
        used[i] = true;
        spots[i] = [o.rot, ex - o.fx, ey - o.fy];
        const stop = dfs(e + 1);
        used[i] = false;
        spots[i] = [0, -1, -1];
        for (let k = 0; k < d.length; k += 2) occ[(ey + d[k + 1]!) * cols + ex + d[k]!] = -1;
        if (stop) return true;
      }
    }
    return false;
  };
  dfs(0);
  return res;
}

export type Hint =
  | { kind: "place"; piece: number; spot: Spot }
  | { kind: "lift"; pieces: number[] };

/**
 * A gentle nudge: the next piece to set (and where), keeping everything the
 * player has placed. If what is on the tray can't lead to a full tray, the
 * pieces to lift off instead (one if that is enough).
 */
export function hint(s: BakeryState): Hint | null {
  const b = s.batch;
  if (isSolved(s)) return null;
  const sol = solve(b, s.spots).first;
  if (sol) {
    // Prefer the piece that fills the top-left-most free cell: it reads naturally.
    const free = occupancy(b, s.spots).indexOf(-1);
    const fx = free % b.cols;
    const fy = Math.floor(free / b.cols);
    const order = sol.map((_, i) => i).filter((i) => !onTray(s.spots[i]!));
    const covers = order.find((i) => cellsAt(b.pieces[i]!, sol[i]!).some(([x, y]) => x === fx && y === fy));
    const i = covers ?? order[0]!;
    return { kind: "place", piece: i, spot: sol[i]! };
  }
  const placed = s.spots.map((_, i) => i).filter((i) => onTray(s.spots[i]!));
  for (const i of placed) {
    const without = s.spots.map((sp, j) => (j === i ? null : sp));
    if (solve(b, without).first) return { kind: "lift", pieces: [i] };
  }
  // Several are off: compare with a fresh solution and point out every piece that differs.
  const fresh = solve(b).first;
  if (!fresh) return null;
  const occFresh = occupancy(b, fresh);
  const wrong = placed.filter((i) => cellsAt(b.pieces[i]!, s.spots[i]!).some(([x, y]) => occFresh[y * b.cols + x] !== i));
  return { kind: "lift", pieces: wrong.length ? wrong : placed };
}

// ---- the cherry tart ----

/** Building stage from which batches may have a cherry tart. */
export const TART_STAGE = 2;
/** Chance that a batch has one. */
export const TART_CHANCE = 0.4;

/** What a tart baked golden pays: half a batch's goods or so, more for bigger trays. */
export function tartPay(tier: number): Bundle {
  return scalePay("bakery", { goods: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Is the tart over the warm spot right now? */
export function tartOnWarm(b: Batch, spots: readonly Spot[]): boolean {
  if (b.tart === undefined || b.warm === undefined) return false;
  const w = b.warm;
  return cellsAt(b.pieces[b.tart]!, spots[b.tart]!).some(([x, y]) => y * b.cols + x === w);
}

/**
 * Take the golden tart's pay from a filled tray with the tart over the warm
 * spot, or null. Call once, before `finishBatch`.
 */
export function takeTart(s: BakeryState): Bundle | null {
  return isSolved(s) && tartOnWarm(s.batch, s.spots) ? tartPay(s.batch.tier) : null;
}

/**
 * Make one piece of `b` a cherry tart and choose a warm spot, so that some
 * ways of filling the tray put the tart on it and some don't, the fewer the
 * better. Only a piece no other shares the shape of can be the tart (twins
 * are counted as one by the solver). Changes nothing if the tray has only one
 * way to be filled, or no such spot is found.
 */
export function addTart(rng: RngState, b: Batch): void {
  const sols: Spot[][] = [];
  solve(b, [], 40, 20_000, (spots) => sols.push(spots.map((sp) => [...sp] as Spot)));
  if (sols.length < 2) return;
  const keys = b.pieces.map((p) => shapeKey(p.cells));
  const lone = b.pieces.map((_, i) => i).filter((i) => keys.indexOf(keys[i]!) === keys.lastIndexOf(keys[i]!));
  for (let k = lone.length - 1; k > 0; k--) {
    const j = randInt(rng, 0, k);
    [lone[k], lone[j]] = [lone[j]!, lone[k]!];
  }
  for (const i of lone) {
    // How many ways to fill the tray put this piece over each cell.
    const cover = new Array<number>(b.cols * b.rows).fill(0);
    for (const sol of sols) for (const [x, y] of cellsAt(b.pieces[i]!, sol[i]!)) cover[y * b.cols + x]!++;
    const best = Math.min(...cover.filter((n) => n > 0 && n < sols.length));
    if (!Number.isFinite(best)) continue;
    const cells = cover.flatMap((n, c) => (n === best ? [c] : []));
    b.pieces[i]!.kind = TART_KIND;
    b.tart = i;
    b.warm = pick(rng, cells);
    return;
  }
}

// ---- generation ----

/** Where on the old progress ramp (batches baked) each building stage plays: tiers 0, 3, 5, 7 and the last. */
export const STAGE_AT: readonly number[] = [0, 3, 6, 10, 16];

/** Tier after `baked` batches on the old progress ramp: one step per batch for the first four, then one every two. */
export function tierFor(baked: number): number {
  return Math.min(MAX_TIER, baked < 4 ? baked : 4 + Math.floor((baked - 4) / 2));
}

/** Pick burnt cells so that none of them cut the tray into pieces. */
function pickBlocked(rng: RngState, cols: number, rows: number, n: number): number[] {
  const out: number[] = [];
  for (let tries = 0; out.length < n && tries < 100; tries++) {
    const i = randInt(rng, 0, cols * rows - 1);
    const x = i % cols;
    const y = Math.floor(i / cols);
    // Not touching another burnt spot (even diagonally), so they never wall off a corner.
    if (out.some((j) => Math.abs((j % cols) - x) <= 1 && Math.abs(Math.floor(j / cols) - y) <= 1)) continue;
    out.push(i);
  }
  return out.sort((a, b) => a - b);
}

/** Connected groups of free cells (-1) in `owner`. */
function freeRegions(owner: readonly number[], cols: number, rows: number): number[][] {
  const seen = new Uint8Array(owner.length);
  const out: number[][] = [];
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] !== -1 || seen[i]) continue;
    const region: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      region.push(c);
      for (const n of neighbours(c, cols, rows)) if (owner[n] === -1 && !seen[n]) (seen[n] = 1), stack.push(n);
    }
    out.push(region);
  }
  return out;
}

function neighbours(i: number, cols: number, rows: number): number[] {
  const x = i % cols;
  const y = Math.floor(i / cols);
  const out: number[] = [];
  if (x > 0) out.push(i - 1);
  if (x < cols - 1) out.push(i + 1);
  if (y > 0) out.push(i - cols);
  if (y < rows - 1) out.push(i + cols);
  return out;
}

/**
 * Cut the free cells into connected pieces of `min`..`max` cells, or null if
 * this attempt painted itself into a corner. Grows each piece from the
 * tightest free cell, preferring tight cells as it grows, so few gaps are left.
 */
export function cutTray(rng: RngState, cols: number, rows: number, blocked: readonly number[], min: number, max: number): Cell[][] | null {
  const owner = new Array<number>(cols * rows).fill(-1);
  for (const i of blocked) owner[i] = -2;
  const freeN = (c: number) => neighbours(c, cols, rows).filter((n) => owner[n] === -1).length;
  const pieces: number[][] = [];
  for (;;) {
    const free = owner.map((o, i) => (o === -1 ? i : -1)).filter((i) => i >= 0);
    if (free.length === 0) break;
    // Start where the free space is tightest, so corners and nooks are used first.
    const tight = Math.min(...free.map(freeN));
    const start = pick(rng, free.filter((c) => freeN(c) === tight));
    const target = Math.min(free.length, randInt(rng, min, max));
    const id = pieces.length;
    const cells = [start];
    owner[start] = id;
    while (cells.length < target) {
      const frontier = [...new Set(cells.flatMap((c) => neighbours(c, cols, rows)).filter((n) => owner[n] === -1))];
      if (frontier.length === 0) break;
      // Weighted toward cells that would otherwise be left with few free neighbours.
      const weights = frontier.map((c) => 1 / (1 + freeN(c)) ** 2);
      let r = nextRandom(rng) * weights.reduce((a, b) => a + b, 0);
      let k = 0;
      while (k < frontier.length - 1 && (r -= weights[k]!) > 0) k++;
      cells.push(frontier[k]!);
      owner[frontier[k]!] = id;
    }
    if (cells.length < min) return null;
    pieces.push(cells);
    // Any pocket too small for a piece means this cut can't be finished.
    if (freeRegions(owner, cols, rows).some((r) => r.length < min)) return null;
  }
  return pieces.map((p) => p.map((c) => [c % cols, Math.floor(c / cols)] as Cell));
}

/** Give each piece a pastry look so that pieces touching in the cut differ. */
function assignKinds(rng: RngState, cut: readonly Cell[][]): number[] {
  const owner = new Map<string, number>();
  cut.forEach((p, i) => p.forEach((c) => owner.set(c.join(","), i)));
  const kinds: number[] = [];
  const offset = randInt(rng, 0, KINDS - 1);
  cut.forEach((p, i) => {
    const near = new Set<number>();
    for (const [x, y] of p) for (const [dx, dy] of DIRS) {
      const j = owner.get(`${x + dx},${y + dy}`);
      if (j !== undefined && j < i) near.add(kinds[j]!);
    }
    // Spread the looks: least used first, from a random starting point.
    const counts = new Array<number>(KINDS).fill(0);
    for (const k of kinds) counts[k]!++;
    const options = [...Array(KINDS).keys()].map((k) => (k + offset) % KINDS).filter((k) => !near.has(k));
    options.sort((a, b) => counts[a]! - counts[b]!);
    kinds.push(options[0] ?? i % KINDS);
  });
  return kinds;
}

/** Too samey: too many identical shapes, or more than one long straight piece. */
function isDull(cut: readonly Cell[][], twins: number): boolean {
  const counts = new Map<string, number>();
  let straight = 0;
  for (const p of cut) {
    const k = shapeKey(normalise(p));
    counts.set(k, (counts.get(k) ?? 0) + 1);
    const [w, h] = extent(normalise(p));
    if (p.length >= 4 && (w === 1 || h === 1)) straight++;
  }
  return straight > 1 || [...counts.values()].some((n) => n > twins);
}

/** Lay out a solvable tray for `tier`. Returns the cut (as pieces in place) and the burnt cells. */
export function generateTray(rng: RngState, tier: Tier): { blocked: number[]; cut: Cell[][] } {
  let best: { blocked: number[]; cut: Cell[][]; count: number } | null = null;
  let found = 0;
  for (let tries = 0; found < tier.tries && (tries < 400 || !best); tries++) {
    const blocked = pickBlocked(rng, tier.cols, tier.rows, tier.blocked);
    const cut = cutTray(rng, tier.cols, tier.rows, blocked, tier.min, tier.max);
    if (!cut || (tries < 300 && isDull(cut, tier.twins))) continue;
    found++;
    if (tier.tries === 1) return { blocked, cut };
    const b = batchOf(tier, blocked, cut);
    // Fewer ways to finish means the pieces really have to be thought about.
    const r = solve(b, [], 12, 6_000);
    // A search that ran out of steps hasn't seen them all: rank it behind every finished count.
    const count = r.gaveUp ? 100 + r.count : r.count;
    if (!best || count < best.count) best = { blocked, cut, count };
    if (count <= 2) break;
  }
  return best!;
}

function batchOf(tier: Tier, blocked: number[], cut: readonly Cell[][]): Batch {
  return {
    patron: "", order: "", tier: 0, cols: tier.cols, rows: tier.rows, blocked, reward: {}, startRot: [],
    pieces: cut.map((p) => ({ cells: normalise(p), kind: 0 })),
  };
}

/** Goods paid for a batch of `tier`: 15 for the easiest, 40 for the hardest. */
export function goodsFor(tier: number): number {
  return Math.round(3 + (tier * 5) / MAX_TIER) * REWARD_SCALE;
}

export function makeBatch(s: BakeryState): void {
  let tier = tierFor(rampAt(STAGE_AT, s.stage));
  // Now and then an easier batch for a breather.
  if (tier >= 5 && nextRandom(s) < 0.15) tier -= 2;
  const reward: Bundle = { goods: goodsFor(tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, tier >= 5 ? 2 : 1) * REWARD_SCALE;
  scalePay("bakery", reward);
  const last = s.batch?.patron;
  const patron = pick(s, PATRONS.filter((p) => p !== last));
  const order = pick(s, ORDERS);
  const t = TIERS[tier]!;
  const { blocked, cut } = generateTray(s, t);
  const kinds = assignKinds(s, cut);
  // Shuffle the counter so the pieces don't sit in the order they were cut (top-left first).
  const order2 = cut.map((_, i) => i);
  for (let i = order2.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(s) * (i + 1));
    [order2[i], order2[j]] = [order2[j]!, order2[i]!];
  }
  const pieces = order2.map((i) => ({ cells: normalise(cut[i]!), kind: kinds[i]! }));
  // Each piece starts turned some random way, but never all of them the right way up.
  const startRot = pieces.map(() => randInt(s, 0, 3));
  if (startRot.every((r, i) => keyOfCells(rotated(pieces[i]!.cells, r)) === keyOfCells(pieces[i]!.cells))) {
    const i = pieces.findIndex((p) => orientations(p.cells).length > 1);
    if (i >= 0) startRot[i] = orientations(pieces[i]!.cells)[1]!;
  }
  s.batch = { patron, order, tier, cols: t.cols, rows: t.rows, blocked, pieces, reward, startRot };
  if ((s.stage ?? 1) >= TART_STAGE && nextRandom(s) < TART_CHANCE) addTart(s, s.batch);
  restart(s);
}

export function newBakery(seed: number, stage = 1): BakeryState {
  const s = { rngState: seed, stage, baked: 0, moves: [], spots: [] } as unknown as BakeryState;
  makeBatch(s);
  return s;
}

/** Hand in a filled tray: returns its reward and sets out the next batch, or null if not filled yet. */
export function finishBatch(s: BakeryState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.batch.reward;
  s.baked++;
  makeBatch(s);
  return reward;
}

// ---- Validation of saved data ----


function parsePiece(v: unknown): Piece | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  if (!Array.isArray(r.cells) || r.cells.length < MIN_SIZE || r.cells.length > MAX_SIZE) return null;
  const cells: Cell[] = [];
  for (const c of r.cells) {
    if (!Array.isArray(c) || c.length !== 2 || !isInt(c[0], 0, MAX_SIZE - 1) || !isInt(c[1], 0, MAX_SIZE - 1)) return null;
    cells.push([c[0], c[1]]);
  }
  const norm = normalise(cells);
  if (keyOfCells(norm) !== keyOfCells(cells) || new Set(cells.map((c) => c.join())).size !== cells.length || !isConnected(cells)) return null;
  return { cells: norm, kind: isInt(r.kind, 0, TART_KIND) ? r.kind : 0 };
}

function parseBatchShape(v: Record<string, unknown>): Pick<Batch, "tier" | "cols" | "rows" | "blocked" | "pieces" | "startRot"> | null {
  const { tier, cols, rows } = v;
  if (!isInt(tier, 0, MAX_TIER) || !isInt(cols, 2, MAX_COLS) || !isInt(rows, 2, MAX_ROWS)) return null;
  if (!Array.isArray(v.blocked) || !v.blocked.every((i) => isInt(i, 0, cols * rows - 1))) return null;
  const blocked = [...new Set(v.blocked as number[])].sort((a, b) => a - b);
  if (!Array.isArray(v.pieces) || v.pieces.length === 0 || v.pieces.length > 24) return null;
  const pieces: Piece[] = [];
  for (const p of v.pieces) {
    const piece = parsePiece(p);
    if (!piece) return null;
    pieces.push(piece);
  }
  if (pieces.reduce((n, p) => n + p.cells.length, 0) !== cols * rows - blocked.length) return null;
  const startRot = Array.isArray(v.startRot) && v.startRot.length === pieces.length && v.startRot.every((r) => isInt(r, 0, 3))
    ? (v.startRot as number[]).slice()
    : pieces.map(() => 0);
  return { tier, cols, rows, blocked, pieces, startRot };
}

const isSpot = (v: unknown): v is Spot =>
  Array.isArray(v) && v.length === 3 && isInt(v[0], 0, 3) && ((v[1] === -1 && v[2] === -1) || (isInt(v[1], 0, MAX_COLS) && isInt(v[2], 0, MAX_ROWS)));

/** All pieces lie on the tray without overlapping or poking out. */
function legal(b: Batch, spots: readonly Spot[]): boolean {
  const occ = occupancy(b, []);
  for (let i = 0; i < spots.length; i++) {
    for (const [x, y] of cellsAt(b.pieces[i]!, spots[i]!)) {
      if (x >= b.cols || y >= b.rows || occ[y * b.cols + x] !== -1) return false;
      occ[y * b.cols + x] = i;
    }
  }
  return true;
}

/**
 * Restore saved bakery state, or null if it is unusable. A damaged tray is
 * cleared (or a fresh batch is set out), keeping the player's progress in
 * `baked`. The undo history is kept only if every step back is legal.
 */
export function parseBakery(raw: unknown, stage = 1): BakeryState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const baked = typeof r.baked === "number" && Number.isFinite(r.baked) && r.baked >= 0 ? Math.min(1e6, Math.floor(r.baked)) : 0;
  const s = { rngState: r.rngState | 0, stage, baked, moves: [], spots: [] } as unknown as BakeryState;
  const b = (typeof r.batch === "object" && r.batch !== null ? r.batch : {}) as Record<string, unknown>;
  const shape = parseBatchShape(b);
  const candidate: Batch | null = shape
    ? {
      patron: typeof b.patron === "string" && b.patron.length <= 12 ? b.patron : pick(s, PATRONS),
      order: typeof b.order === "string" && b.order.length <= 30 ? b.order : pick(s, ORDERS),
      reward: parseBundle(b.reward),
      ...shape,
    }
    : null;
  if (!candidate || !solve(candidate).first) {
    makeBatch(s);
    return s;
  }
  s.batch = candidate;
  if (!s.batch.reward.goods) s.batch.reward.goods = payOf("bakery", goodsFor(s.batch.tier));
  // A tart needs its warm spot on free tray; only the tart wears its look.
  const free = (c: unknown): c is number => isInt(c, 0, candidate.cols * candidate.rows - 1) && !candidate.blocked.includes(c);
  if (isInt(b.tart, 0, candidate.pieces.length - 1) && candidate.pieces[b.tart]!.kind === TART_KIND && free(b.warm)) {
    candidate.tart = b.tart;
    candidate.warm = b.warm;
  }
  candidate.pieces.forEach((p, i) => i !== candidate.tart && p.kind === TART_KIND && (p.kind = 0));
  const n = candidate.pieces.length;
  if (!Array.isArray(r.spots) || r.spots.length !== n || !r.spots.every(isSpot) || !legal(candidate, r.spots as Spot[])) {
    restart(s);
    return s;
  }
  s.spots = (r.spots as Spot[]).map((sp) => [sp[0], sp[1], sp[2]] as Spot);
  // Walk the history backwards; every earlier position must be legal too.
  const moves: Move[] = [];
  if (Array.isArray(r.moves) && r.moves.length <= MAX_MOVES) {
    const work = s.spots.map((sp) => [...sp] as Spot);
    let ok = true;
    for (let k = r.moves.length - 1; k >= 0 && ok; k--) {
      const m = r.moves[k] as unknown;
      if (!Array.isArray(m) || m.length !== 4 || !isInt(m[0], 0, n - 1) || !isSpot(m.slice(1))) ok = false;
      else {
        work[m[0]] = [m[1], m[2], m[3]];
        ok = legal(candidate, work);
        moves.unshift([m[0], m[1], m[2], m[3]]);
      }
    }
    if (ok) s.moves = moves;
  }
  return s;
}
