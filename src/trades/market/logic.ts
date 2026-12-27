// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Market Stall (triple tile matching) rules, free of any rendering.
 *
 * Each round a townsfolk patron asks you to stock their stall: a heap of
 * square tiles in a few overlapping layers, each showing a market good. A
 * tile is free when no tile in a higher layer overlaps it and it is not
 * wedged between neighbours on both its left and right in the same layer
 * (one open side is enough). Tapping a free tile
 * moves it into a tray of five slots, next to identical tiles. Three
 * identical tiles in the tray clear. Clearing the whole heap fills the order;
 * filling the tray without a triple loses the round, which can simply be tried again from the same layout.
 *
 * Every heap is solvable by construction: the generator first builds the
 * shape, then simulates a removal order in which each step takes a currently
 * free tile, and hands out kinds in triples along that order (at most two
 * triples interleaved). That order is a solution that never holds more than
 * five tiles in the tray, so it fits the tray exactly: the fifth tile always
 * completes a triple.
 *
 * Crates: a few spots of the heap hold a crate of stock instead of a tile.
 * A crate covers and wedges tiles like any other, and is taken the same way
 * once free, but in the tray it doesn't match anything: it holds its slot
 * until 1-3 more sets have sold (one iron band each), then opens and leaves. A heap is
 * filled when its last tile is sold; crates still standing open on their own
 * then. The generator's solution takes crates too: it only takes one when no
 * set is half-gathered and at most one other crate is in the tray, and while
 * a crate is in the tray it deals one triple at a time, so a solution never
 * needs more than five slots.
 *
 * Helpers are limited per order (UNDOS and SHUFFLES; at the final building
 * stage only FINAL_UNDOS and no shuffle, see helpers); a new order and "try
 * again" refill them:
 *  - UNDO puts the last tile placed since the latest clear back on the heap.
 *  - SHUFFLE re-deals the kinds of the tiles still on the heap and keeps the
 *    round solvable *including the tiles already in the tray*: the new deal
 *    first completes what is in the tray (most-filled kind first), then
 *    continues in triples. When the tray is too full for any deal to work
 *    (e.g. six different singles), shuffling is refused.
 *
 * A tidy stall: from the second stage on, some orders ask for a tidy stall.
 * Fill it without the tray ever holding more than three tiles (crates don't
 * count) and the patron tips half the order's goods again. Those heaps are
 * dealt one set at a time along the generator's solution, so a tidy way
 * through always exists. Four tiles at once loses the tip for the order,
 * undo or not; "try again" gives it another go.
 *
 * Coordinates are in half tiles: a tile at (x, y) covers the cells x..x+1 and
 * y..y+1, so tiles in upper layers can sit across two tiles below them.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, shuffle as shuffleInPlace, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { STAGES, clampStage } from "../../core/stages";
import { isInt, savedState } from "../saved";
import { scalePay } from "../pay";

/** Heap grid size in half tiles (8 x 7 tiles). */
export const GW = 16;
export const GH = 14;
export const MAX_Z = 4;
export const TRAY_SLOTS = 5;
/** Undos and shuffles per order. */
export const UNDOS = 3;
export const SHUFFLES = 1;
/** Undos per order at the final building stage, which has no shuffle: its heaps are as big as they get, so it takes away the help instead. */
export const FINAL_UNDOS = 1;

/** Undos and shuffles per order at the market's stage. */
function helpers(stage: number | undefined): { undos: number; shuffles: number } {
  return clampStage(stage) === STAGES ? { undos: FINAL_UNDOS, shuffles: 0 } : { undos: UNDOS, shuffles: SHUFFLES };
}

/** Give the order its full helpers. */
function refill(s: MarketState): void {
  const h = helpers(s.stage);
  s.undosLeft = h.undos;
  s.shufflesLeft = h.shuffles;
}
export const MIN_TILES = 24;
export const MAX_TILES = 60;
export const MAX_CRATES = 9;
const MAX_HITS = 3;

export const GOODS = [
  "jam", "cheese", "bread", "shell", "candle", "teapot", "soap", "buttons", "ribbon", "ink",
  "rope", "lantern", "kipper", "pear", "posy", "cordial",
] as const;

export const PATRONS = ["Bram", "Nell", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth"] as const;

/** What the patron needs the stall stocked for (flavour on the order card). */
const OCCASIONS = [
  msg("market day"), msg("the tide fair"), msg("a rainy week"), msg("the harvest"), msg("visitors"), msg("the lighthouse"), msg("a wedding"),
  msg("the ferry"), msg("winter"), msg("the school"),
] as const;

/** Off-trade resources the market yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture"];

type Place = "heap" | "tray" | "gone";

export interface Tile {
  x: number;
  y: number;
  z: number;
  /** Index into GOODS. */
  kind: number;
  at: Place;
}

/** A crate of stock: taken from the heap like a tile, it sits in the tray until enough sets sell. */
export interface Crate {
  x: number;
  y: number;
  z: number;
  at: Place;
  /** Sets still to sell while it is in the tray before it opens (its iron bands). */
  hits: number;
  /** Lids as dealt, for "try again". */
  start: number;
}

export interface MarketState extends RngState {
  /** Orders filled so far. */
  stocked: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** Rounds started; used as an id so the scene can tell rounds apart. */
  roundId: number;
  patron: string;
  occasion: string;
  reward: Bundle;
  tiles: Tile[];
  crates: Crate[];
  /** Kinds as originally dealt, for "try again". */
  startKinds: number[];
  /** Tile indices in the tray, left to right. */
  tray: number[];
  /** Tiles placed since the latest clear, most recent last. */
  undo: number[];
  lost: boolean;
  undosLeft: number;
  shufflesLeft: number;
  /** This order asks for a tidy stall (see above). */
  tidy?: true;
  /** The tray has held more than TIDY tiles in this go at the order. */
  messy?: true;
}

export interface Spot {
  x: number;
  y: number;
  z: number;
}

// ---- geometry ----

export function overlaps(a: Spot, b: Spot): boolean {
  return Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2;
}

/** `o` sits directly beside `t` in the same layer, touching it on the `side` (-1 left, +1 right). */
function besideOf(o: Spot, t: Spot, side: -1 | 1): boolean {
  return o.z === t.z && o.x === t.x + side * 2 && Math.abs(o.y - t.y) < 2;
}

/**
 * Tile `t` is free among the tiles `others` still in play: nothing in a higher
 * layer overlaps it, and at least one of its sides (left or right) is open.
 */
function freeAmong(t: Spot, others: readonly Spot[]): boolean {
  let left = false;
  let right = false;
  for (const o of others) {
    if (o === t) continue;
    if (o.z > t.z && overlaps(o, t)) return false;
    if (besideOf(o, t, -1)) left = true;
    if (besideOf(o, t, 1)) right = true;
  }
  return !(left && right);
}

/**
 * The spots of a heap being taken apart, and which of them are free (as
 * freeAmong has it). Who covers and wedges whom is worked out once and then
 * counted down: planning a way through a big heap asks after every take, and
 * comparing all spots with each other each time held up the winning tap.
 */
class Pile {
  private left: boolean[];
  /** How many spots still there cover each, and sit at its left and at its right. */
  private over: number[];
  private west: number[];
  private east: number[];
  /** What each spot covers, and its neighbours to the left and to the right. */
  private under: number[][];
  private toWest: number[][];
  private toEast: number[][];

  constructor(spots: readonly Spot[]) {
    const none = () => spots.map(() => 0);
    const lists = () => spots.map((): number[] => []);
    this.left = spots.map(() => true);
    [this.over, this.west, this.east] = [none(), none(), none()];
    [this.under, this.toWest, this.toEast] = [lists(), lists(), lists()];
    spots.forEach((t, i) => spots.forEach((o, j) => {
      if (o.z > t.z && overlaps(o, t)) {
        this.over[i]!++;
        this.under[j]!.push(i);
      }
      if (besideOf(o, t, -1)) {
        this.west[i]!++;
        this.toEast[j]!.push(i);
      }
      if (besideOf(o, t, 1)) {
        this.east[i]!++;
        this.toWest[j]!.push(i);
      }
    }));
  }

  /** The free spots, in the order of the list. */
  free(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.left.length; i++) {
      if (this.left[i] && !this.over[i] && !(this.west[i] && this.east[i])) out.push(i);
    }
    return out;
  }

  take(i: number): void {
    this.left[i] = false;
    for (const k of this.under[i]!) this.over[k]!--;
    for (const k of this.toEast[i]!) this.west[k]!--;
    for (const k of this.toWest[i]!) this.east[k]!--;
  }
}

/** Everything still on the heap: tiles and crates. */
function heapSpots(s: MarketState): Spot[] {
  const out: Spot[] = s.tiles.filter((o) => o.at === "heap");
  for (const c of s.crates) if (c.at === "heap") out.push(c);
  return out;
}

/** A heap tile is free when nothing above covers it and it has an open side. */
export function isFree(s: MarketState, i: number): boolean {
  const t = s.tiles[i];
  if (!t || t.at !== "heap") return false;
  return freeAmong(t, heapSpots(s));
}

/** A crate on the heap is free on the same terms as a tile. */
function crateFree(s: MarketState, k: number): boolean {
  const c = s.crates[k];
  return !!c && c.at === "heap" && freeAmong(c, heapSpots(s));
}

export function freeTiles(s: MarketState): number[] {
  return s.tiles.flatMap((t, i) => (t.at === "heap" && isFree(s, i) ? [i] : []));
}

export function freeCrates(s: MarketState): number[] {
  return s.crates.flatMap((_, k) => (crateFree(s, k) ? [k] : []));
}

/** Slots taken in the tray: tiles and crates. */
export function trayCount(s: MarketState): number {
  return s.tray.length + s.crates.filter((c) => c.at === "tray").length;
}

/** The round is lost when the tray is full after a take (and any clear). */
function isLost(s: MarketState): boolean {
  return trayCount(s) >= TRAY_SLOTS;
}

export function heapCount(s: MarketState): number {
  return s.tiles.filter((t) => t.at === "heap").length;
}

// ---- round size and reward ----

/**
 * Where on the old progress ramp (orders filled) each building stage plays:
 * bigger heaps with more crates first, then more kinds of goods to tell apart.
 */
export const STAGE_AT: readonly number[] = [0, 2, 4, 7, 12];

function roundSize(stocked: number, s: RngState): number {
  // 24 tiles at first, then 6 more per order, so heaps reach the maximum by the seventh order.
  const base = MIN_TILES + 6 * stocked + (stocked > 0 ? 3 * randInt(s, 0, 1) : 0);
  return Math.min(MAX_TILES, base);
}

/** Crates in a heap: one at first, one more every second order, up to MAX_CRATES. */
function crateCount(stocked: number): number {
  return Math.min(MAX_CRATES, 2 + Math.floor(stocked / 2));
}

/** Most hits a crate may need: one for the first three orders, then two, then three from the seventh on. */
function maxHits(stocked: number): number {
  return stocked < 2 ? 1 : stocked < 4 ? 2 : MAX_HITS;
}

/**
 * Kinds of goods in a heap: more kinds mean fewer twins to find. One more per
 * order, from 4 at first to 10 by the time heaps reach full size (seventh
 * order), then on to all 16 by the thirteenth: past full size, the heap stops
 * growing but keeps getting harder.
 */
function kindCount(stocked: number): number {
  return Math.min(GOODS.length, 4 + stocked);
}

/** Building stage from which orders may ask for a tidy stall. */
export const TIDY_STAGE = 2;
/** Chance that an order does. */
const TIDY_CHANCE = 0.4;
/** Most tiles a tidy tray holds at once. */
export const TIDY = 3;

/** The tip for a tidy stall of `n` tiles: half the order's goods. */
export function tidyPay(n: number): Bundle {
  return scalePay("market", { goods: Math.round(goodsFor(n) / (2 * REWARD_SCALE)) * REWARD_SCALE });
}

/** Can this go at the order still be a tidy stall? */
export const tidyPossible = (s: MarketState): boolean => !!s.tidy && !s.messy;

/** Goods paid for a heap of `n` tiles, before PAY_FACTOR: 15 for the smallest, 40 for the biggest. */
export function goodsFor(n: number): number {
  return Math.max(3, Math.min(8, 3 + Math.round(((n - MIN_TILES) * 5) / (MAX_TILES - MIN_TILES)))) * REWARD_SCALE;
}

function makeReward(s: RngState, n: number): Bundle {
  const r: Bundle = { goods: goodsFor(n) };
  if (nextRandom(s) < 0.35) r[pick(s, TRICKLE)] = (n >= 42 && nextRandom(s) < 0.5 ? 2 : 1) * REWARD_SCALE;
  return scalePay("market", r);
}

// ---- layout generation ----

const PROFILES = ["diamond", "rect", "hourglass", "brick", "towers", "arch"] as const;

/** Relative row widths (0..1) for a base layer of `rows` rows. */
function profile(kind: (typeof PROFILES)[number], r: number, rows: number): number {
  const m = rows > 1 ? r / (rows - 1) : 0.5; // 0 top, 1 bottom
  const mid = 1 - Math.abs(m - 0.5) * 2; // 0 at the ends, 1 in the middle
  switch (kind) {
    case "diamond": return 0.35 + 0.65 * mid;
    case "rect": return 1;
    case "hourglass": return 1 - 0.5 * mid;
    case "brick": return r % 2 === 0 ? 1 : 0.86;
    case "towers": return 1;
    case "arch": return 0.55 + 0.45 * m;
  }
}

function baseLayer(s: RngState, target: number): Spot[] {
  const kind = pick(s, PROFILES);
  const rows = Math.max(3, Math.min(GH / 2, Math.round(Math.sqrt(target * 0.9))));
  const raw = Array.from({ length: rows }, (_, r) => profile(kind, r, rows));
  const sum = raw.reduce((a, b) => a + b, 0);
  const top = Math.floor((GH - rows * 2) / 2);
  const out: Spot[] = [];
  raw.forEach((v, r) => {
    let w = Math.max(1, Math.min(GW / 2, Math.round((v * target) / sum)));
    if (kind === "brick") w = Math.min(GW / 2 - (r % 2), w);
    const x0 = GW / 2 - w;
    // Towers and arches leave a gap in the middle of some rows.
    const gap = (kind === "towers" && w >= 4 && r % 3 !== 2) || (kind === "arch" && r >= rows / 2 && w >= 4);
    for (let i = 0; i < w; i++) {
      const x = x0 + 2 * i;
      if (gap && Math.abs(x + 1 - GW / 2) < 2) continue;
      out.push({ x, y: top + 2 * r, z: 0 });
    }
  });
  return out;
}

/** Whether a layer holds up all four cells of a tile at (x, y). */
function supportBy(below: readonly Spot[]): (x: number, y: number) => boolean {
  const cells = new Set<number>();
  const id = (x: number, y: number) => y * (GW + 2) + x;
  for (const b of below) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) cells.add(id(b.x + dx, b.y + dy));
  return (x, y) => cells.has(id(x, y)) && cells.has(id(x + 1, y)) && cells.has(id(x, y + 1)) && cells.has(id(x + 1, y + 1));
}

function upperLayer(s: RngState, below: Spot[], z: number, want: number): Spot[] {
  // Each layer either stacks squarely on the one below or bridges across it.
  const bridge = nextRandom(s) < 0.7;
  const supported = supportBy(below);
  const cands: { x: number; y: number; key: number }[] = [];
  for (let y = 0; y <= GH - 2; y++) {
    for (let x = 0; x <= GW / 2 - 1; x++) {
      if (!supported(x, y)) continue;
      const square = below.some((b) => b.x === x && b.y === y);
      const d = Math.abs(x + 1 - GW / 2) + Math.abs(y + 1 - GH / 2) * 0.8;
      cands.push({ x, y, key: (square === bridge ? 6 : 0) + d + nextRandom(s) * 3 });
    }
  }
  cands.sort((a, b) => a.key - b.key);
  const out: Spot[] = [];
  const fits = (p: Spot) => p.x >= 0 && p.x <= GW - 2 && supported(p.x, p.y) && !out.some((o) => overlaps(o, p));
  for (const c of cands) {
    if (out.length >= want) break;
    const a: Spot = { x: c.x, y: c.y, z };
    const m: Spot = { x: GW - 2 - c.x, y: c.y, z };
    if (!fits(a)) continue;
    if (m.x === a.x) out.push(a);
    else if (!overlaps(a, m) && fits(m)) out.push(a, m);
  }
  return out;
}

/** Remove free tiles from the top until exactly `n` remain, keeping the mirror symmetry where possible. */
function trim(spots: Spot[], n: number): void {
  while (spots.length > n) {
    const topZ = Math.max(...spots.map((p) => p.z));
    const top = spots.filter((p) => p.z === topZ);
    const diff = spots.length - n;
    const centre = top.find((p) => p.x === GW / 2 - 1);
    const pair = top.find((p) => p.x !== GW / 2 - 1 && top.some((q) => q.x === GW - 2 - p.x && q.y === p.y));
    let drop: Spot[];
    if (diff >= 2 && pair) drop = [pair, top.find((q) => q.x === GW - 2 - pair.x && q.y === pair.y)!];
    else drop = [centre ?? top[top.length - 1]!];
    for (const d of drop) spots.splice(spots.indexOf(d), 1);
  }
}

/** A heap shape of exactly `n` tiles (n a multiple of 3). */
export function makeLayout(s: RngState, n: number): Spot[] {
  for (let attempt = 0; attempt < 40; attempt++) {
    // Small heaps stay low and wide; big ones may climb to MAX_Z.
    const top = n < 33 ? 2 : n < 48 ? 3 : MAX_Z;
    const share = Math.min(0.9, 0.56 + nextRandom(s) * 0.12 + attempt * 0.02);
    const spots = baseLayer(s, Math.ceil(n * share));
    let layer = spots.slice();
    for (let z = 1; z <= top && spots.length < n; z++) {
      const want = Math.min(n - spots.length + 1, Math.max(1, Math.round(layer.length * (0.42 + nextRandom(s) * 0.2))));
      layer = upperLayer(s, layer, z, z === top ? n - spots.length + 1 : want);
      if (layer.length === 0) break;
      spots.push(...layer);
    }
    if (spots.length < n) continue;
    trim(spots, n);
    return spots;
  }
  // Fallback, never expected: a flat grid, row by row.
  return Array.from({ length: n }, (_, i) => ({ x: (i % 8) * 2, y: Math.floor(i / 8) * 2 % GH, z: Math.floor(i / 56) }));
}

// ---- dealing kinds ----

/**
 * A random order in which every tile in `spots` can be taken: each step picks
 * a tile that is free among the remaining ones. There is always one: the
 * leftmost tile of the highest layer has nothing above and nothing to its left.
 */
function removalOrder(s: RngState, spots: Spot[]): number[] {
  const pile = new Pile(spots);
  const order: number[] = [];
  while (order.length < spots.length) {
    const i = pick(s, pile.free());
    pile.take(i);
    order.push(i);
  }
  return order;
}

export interface Plan {
  /** Spots in the order taken, crates included. */
  order: number[];
  /** Tiles taken (crates not counted) when each crate went into the tray. */
  entries: number[];
  /** Per tile taken: whether a crate sat in the tray at the time. */
  squeezed: boolean[];
}

interface PlanRules {
  /** Lids of crates already in the tray. */
  inTray: number[];
  /** Whether a set clears once this many tiles are taken. */
  clearsAt: (taken: number) => boolean;
  /** Whether a crate may go into the tray now, with `crates` already there. */
  room: (taken: number, crates: number) => boolean;
  /** Whether the tray holds out after a tile is taken (and any clear). */
  fits?: (taken: number, crates: number) => boolean;
}

/**
 * Like removalOrder, with crates among the spots: `lids[k]` is a crate's
 * lids (0 for tiles). Crates are taken now and then when the rules leave
 * room for one, and always when nothing else is free. Returns null when the
 * plan got stuck.
 */
function planOrder(s: RngState, spots: readonly Spot[], lids: readonly number[], rules: PlanRules): Plan | null {
  const pile = new Pile(spots);
  const tiles = spots.length - lids.filter((h) => h > 0).length;
  let inTray = rules.inTray.slice();
  const plan: Plan = { order: [], entries: [], squeezed: [] };
  let taken = 0;
  while (taken < tiles) {
    const free = pile.free();
    const freeT = free.filter((i) => !lids[i]);
    const freeC = rules.room(taken, inTray.length) ? free.filter((i) => lids[i]) : [];
    if (freeT.length === 0 && freeC.length === 0) return null;
    if (freeC.length && (freeT.length === 0 || nextRandom(s) < 0.2)) {
      const k = pick(s, freeC);
      pile.take(k);
      inTray.push(lids[k]!);
      plan.order.push(k);
      plan.entries.push(taken);
      continue;
    }
    const i = pick(s, freeT);
    pile.take(i);
    plan.order.push(i);
    plan.squeezed.push(inTray.length > 0);
    taken++;
    if (rules.clearsAt(taken)) inTray = inTray.map((h) => h - 1).filter((h) => h > 0);
    if (rules.fits && !rules.fits(taken, inTray.length)) return null;
  }
  return plan;
}

/** Kinds for `triples` triples using `kinds` different goods, each at least once. */
function tripleKinds(s: RngState, triples: number, kinds: number): number[] {
  const chosen = shuffleInPlace(s, GOODS.map((_, i) => i)).slice(0, Math.min(kinds, triples));
  const out = chosen.slice();
  while (out.length < triples) out.push(pick(s, chosen));
  return shuffleInPlace(s, out);
}

/**
 * Kinds in solution order for the given triples. Up to two triples are "open"
 * at a time, so twins aren't always dealt side by side; playing this order
 * never holds more than five tiles in the tray, so it stays a valid solution.
 * At each count in `closeAt` no triple is left open, and where `squeezed` is
 * set only one triple is open at a time (it holds two tiles at most).
 */
function dealAlong(s: RngState, triples: number[], closeAt: readonly number[] = [], squeezed: readonly boolean[] = []): number[] {
  const out: number[] = [];
  const open: { kind: number; left: number }[] = [];
  let next = 0;
  while (out.length < triples.length * 3) {
    // Every triple opened before a checkpoint in `closeAt` (multiples of 3) is complete by then.
    const cp = closeAt.find((c) => c > out.length) ?? Infinity;
    const openLeft = open.reduce((a, o) => a + o.left, 0);
    const canOpen = next < triples.length && open.length < (squeezed[out.length] ? 1 : 2) &&
      !open.some((o) => o.kind === triples[next]) && openLeft + 3 <= cp - out.length;
    if (canOpen && (open.length === 0 || nextRandom(s) < 0.45)) open.push({ kind: triples[next++]!, left: 3 });
    if (open.length === 0) open.push({ kind: triples[next++]!, left: 3 });
    const k = Math.floor(nextRandom(s) * open.length);
    const o = open[k]!;
    out.push(o.kind);
    if (--o.left === 0) open.splice(k, 1);
  }
  return out;
}

// ---- rounds ----

/**
 * Where crates go: spots that hold up the most, so they have to be taken. A
 * crate scores for each spot it overlaps in another layer and for each
 * neighbour it wedges beside it, plus a little noise for variety.
 */
function crateSpots(s: RngState, spots: readonly Spot[], c: number): number[] {
  const score = spots.map((p) => {
    let v = nextRandom(s) * 2;
    for (const q of spots) {
      if (q.z !== p.z && overlaps(p, q)) v += 2;
      if (q.z === p.z && Math.abs(q.x - p.x) === 2 && Math.abs(q.y - p.y) < 2) v += 1.5;
    }
    return v;
  });
  return spots.map((_, i) => i).sort((a, b) => score[b]! - score[a]!).slice(0, c);
}

/**
 * A heap of `n` tiles and up to `crates` crates, with a plan that takes each
 * crate when every set so far is complete and at most one other crate waits.
 */
function planHeap(s: RngState, n: number, crates: number, lidsUpTo: number): { spots: Spot[]; lids: number[]; plan: Plan } {
  for (let attempt = 0; attempt < 60; attempt++) {
    // Fewer crates when a layout keeps refusing them; the last tries go without.
    const c = attempt < 40 ? crates : attempt < 55 ? Math.floor(crates / 2) : 0;
    const spots = makeLayout(s, n + c);
    const lids = new Array<number>(spots.length).fill(0);
    for (const k of crateSpots(s, spots, c)) lids[k] = randInt(s, 1, lidsUpTo);
    const rules: PlanRules = { inTray: [], clearsAt: (taken) => taken % 3 === 0, room: (taken, inTray) => taken % 3 === 0 && inTray < 2 };
    for (let tries = 0; tries < 4; tries++) {
      const plan = planOrder(s, spots, lids, rules);
      if (plan) return { spots, lids, plan };
    }
  }
  const spots = makeLayout(s, n);
  const order = removalOrder(s, spots);
  return { spots, lids: new Array<number>(n).fill(0), plan: { order, entries: [], squeezed: order.map(() => false) } };
}

/**
 * Deal a fresh heap for the next order. Returns the solution used to deal it:
 * tile indices, with crate k written as ~k (see take).
 */
export function startRound(s: MarketState): number[] {
  const at = rampAt(STAGE_AT, s.stage);
  const tidy = (s.stage ?? 1) >= TIDY_STAGE && nextRandom(s) < TIDY_CHANCE;
  const n = roundSize(at, s);
  const { spots, lids, plan } = planHeap(s, n, crateCount(at), maxHits(at));
  // Tiles come first in the state, crates after; renumber the plan to match.
  const ids = new Array<number>(spots.length).fill(0);
  let t = 0;
  let c = 0;
  spots.forEach((_, i) => (ids[i] = lids[i] ? ~c++ : t++));
  const order = plan.order.map((i) => ids[i]!);
  // A tidy stall is dealt one set at a time, so its solution never holds more than three tiles.
  const seq = dealAlong(s, tripleKinds(s, n / 3, kindCount(at)), plan.entries.filter((e) => e > 0), tidy ? plan.order.map(() => true) : plan.squeezed);
  const kinds = new Array<number>(n).fill(0);
  order.filter((i) => i >= 0).forEach((i, k) => (kinds[i] = seq[k]!));
  s.tiles = spots.flatMap((p, i) => (lids[i] ? [] : [{ x: p.x, y: p.y, z: p.z, kind: kinds[ids[i]!]!, at: "heap" as Place }]));
  s.crates = spots.flatMap((p, i) => (lids[i] ? [{ x: p.x, y: p.y, z: p.z, at: "heap" as Place, hits: lids[i]!, start: lids[i]! }] : []));
  s.startKinds = kinds;
  s.tray = [];
  s.undo = [];
  s.lost = false;
  refill(s);
  delete s.messy;
  if (tidy) s.tidy = true;
  else delete s.tidy;
  s.roundId++;
  const last = s.patron;
  const others = PATRONS.filter((p) => p !== last);
  s.patron = pick(s, others);
  s.occasion = pick(s, OCCASIONS);
  s.reward = makeReward(s, n);
  return order;
}

export function newMarket(seed: number, stage = 1): MarketState {
  const s: MarketState = {
    rngState: seed, stage, stocked: 0, roundId: 0, patron: "", occasion: "", reward: {}, tiles: [], crates: [], startKinds: [], tray: [], undo: [], lost: false,
    undosLeft: UNDOS, shufflesLeft: SHUFFLES,
  };
  startRound(s);
  return s;
}

interface TakeResult {
  /** The tile taken, or ~k for crate k. */
  tile: number;
  /** Where a tile went among the tray's tiles, before any clear. */
  slot: number;
  /** The three tiles that cleared, if any. */
  cleared: number[] | null;
  /** Crates in the tray that lost a lid to the clear. */
  lidded: number[];
  /** Those of them that opened and left the tray. */
  opened: number[];
  /** Reward for a finished order; the state already holds the next round. */
  won: Bundle | null;
  /** The patron's tip for a tidy stall, with `won`. */
  tidy: Bundle | null;
  lost: boolean;
}

/** Index at which a tile of `kind` joins the tray: right after its twins, else at the end. */
export function insertIndex(s: MarketState, kind: number): number {
  let at = s.tray.length;
  s.tray.forEach((id, k) => {
    if (s.tiles[id]!.kind === kind) at = k + 1;
  });
  return at;
}

/**
 * Tap a heap tile `i`, or crate k as `~k`. Returns null if it can't be taken
 * (blocked, gone, or the round is lost).
 */
export function take(s: MarketState, i: number): TakeResult | null {
  if (s.lost) return null;
  if (i < 0) {
    if (!crateFree(s, ~i)) return null;
    s.crates[~i]!.at = "tray";
    s.undo.push(i);
    s.lost = isLost(s);
    return { tile: i, slot: s.tray.length, cleared: null, lidded: [], opened: [], won: null, tidy: null, lost: s.lost };
  }
  if (!isFree(s, i)) return null;
  const t = s.tiles[i]!;
  const slot = insertIndex(s, t.kind);
  s.tray.splice(slot, 0, i);
  t.at = "tray";
  if (s.tray.length > TIDY) s.messy = true;
  s.undo.push(i);
  let cleared: number[] | null = null;
  const lidded: number[] = [];
  const opened: number[] = [];
  const same = s.tray.filter((id) => s.tiles[id]!.kind === t.kind);
  if (same.length >= 3) {
    cleared = same.slice(0, 3);
    for (const id of cleared) s.tiles[id]!.at = "gone";
    s.tray = s.tray.filter((id) => !cleared!.includes(id));
    s.undo = [];
    s.crates.forEach((c, k) => {
      if (c.at !== "tray") return;
      lidded.push(k);
      if (--c.hits > 0) return;
      c.at = "gone";
      opened.push(k);
    });
  }
  if (s.tiles.every((x) => x.at === "gone")) {
    const won = s.reward;
    const tidy = s.tidy && !s.messy ? tidyPay(s.tiles.length) : null;
    s.stocked++;
    startRound(s);
    return { tile: i, slot, cleared, lidded, opened, won, tidy, lost: false };
  }
  s.lost = isLost(s);
  return { tile: i, slot, cleared, lidded, opened, won: null, tidy: null, lost: s.lost };
}

/**
 * Put the last placed tile (or crate, as ~k) back on the heap. Returns it, or
 * null if there is nothing to undo or no undos left.
 */
export function undo(s: MarketState): number | null {
  if (s.undosLeft <= 0) return null;
  const i = s.undo.pop();
  if (i === undefined) return null;
  s.undosLeft--;
  if (i < 0) s.crates[~i]!.at = "heap";
  else {
    s.tray = s.tray.filter((id) => id !== i);
    s.tiles[i]!.at = "heap";
  }
  s.lost = isLost(s);
  return i;
}

/** Start the current heap over with its original deal ("try again"). */
export function restart(s: MarketState): void {
  s.tiles.forEach((t, i) => {
    t.at = "heap";
    t.kind = s.startKinds[i]!;
  });
  for (const c of s.crates) {
    c.at = "heap";
    c.hits = c.start;
  }
  s.tray = [];
  s.undo = [];
  s.lost = false;
  refill(s);
  delete s.messy;
}

/**
 * Re-deal the kinds of the heap tiles so the round stays solvable with the
 * current tray, crates included. Returns the solution order used (heap tile
 * indices, crates as ~k), or null when no shuffles are left or the tray is too
 * full for any deal to work.
 */
export function shuffle(s: MarketState): number[] | null {
  if (s.lost || s.shufflesLeft <= 0) return null;
  const heap = s.tiles.flatMap((t, i) => (t.at === "heap" ? [i] : []));
  if (heap.length === 0) return null;
  const inTray = new Map<number, number>();
  for (const id of s.tray) inTray.set(s.tiles[id]!.kind, (inTray.get(s.tiles[id]!.kind) ?? 0) + 1);
  // Completing the most-filled kind first keeps the tray smallest.
  const pending = [...inTray.entries()].sort((a, b) => b[1] - a[1]);

  // The heap's goods, minus what completes the tray, come in whole triples.
  const pool = new Map<number, number>();
  for (const i of heap) pool.set(s.tiles[i]!.kind, (pool.get(s.tiles[i]!.kind) ?? 0) + 1);
  const seq: number[] = [];
  for (const [kind, c] of pending) {
    for (let k = c; k < 3; k++) seq.push(kind);
    pool.set(kind, (pool.get(kind) ?? 0) - (3 - c));
  }
  const triples: number[] = [];
  for (const [kind, c] of pool) {
    if (c < 0 || c % 3 !== 0) return null; // inconsistent state; leave it alone
    for (let k = 0; k < c / 3; k++) triples.push(kind);
  }
  for (const kind of shuffleInPlace(s, triples)) seq.push(kind, kind, kind);

  // Tiles held in the tray after each take of the new deal, and where sets clear.
  const held = [s.tray.length];
  const clears = new Set<number>();
  const count = new Map(inTray);
  seq.forEach((kind, k) => {
    const c = (count.get(kind) ?? 0) + 1;
    count.set(kind, c % 3);
    if (c === 3) clears.add(k + 1);
    held.push(held[k]! + (c === 3 ? -2 : 1));
  });

  // Crates on the heap may need taking on the way; those in the tray hold slots until they open.
  const crateIdx = s.crates.flatMap((c, k) => (c.at === "heap" ? [k] : []));
  const spots: Spot[] = [...heap.map((i) => s.tiles[i]!), ...crateIdx.map((k) => s.crates[k]!)];
  const lids = [...heap.map(() => 0), ...crateIdx.map((k) => s.crates[k]!.hits)];
  const rules: PlanRules = {
    inTray: s.crates.filter((c) => c.at === "tray").map((c) => c.hits),
    clearsAt: (taken) => clears.has(taken),
    room: (taken, crates) => held[taken]! + crates + 1 < TRAY_SLOTS,
    fits: (taken, crates) => held[taken]! + crates < TRAY_SLOTS,
  };
  if (held[0]! + rules.inTray.length >= TRAY_SLOTS) return null;
  let plan: Plan | null = null;
  for (let tries = 0; tries < 12 && !plan; tries++) plan = planOrder(s, spots, lids, rules);
  if (!plan) return null;
  const order = plan.order.map((k) => (k < heap.length ? heap[k]! : ~crateIdx[k - heap.length]!));
  order.filter((i) => i >= 0).forEach((i, k) => (s.tiles[i]!.kind = seq[k]!));
  s.undo = [];
  s.shufflesLeft--;
  return order;
}

// ---- validation of saved data ----


function parseTile(v: unknown): Tile | null {
  if (typeof v !== "object" || v === null) return null;
  const t = v as Record<string, unknown>;
  if (!isInt(t.x, 0, GW - 2) || !isInt(t.y, 0, GH - 2) || !isInt(t.z, 0, MAX_Z) || !isInt(t.kind, 0, GOODS.length - 1)) return null;
  if (t.at !== "heap" && t.at !== "tray" && t.at !== "gone") return null;
  return { x: t.x, y: t.y, z: t.z, kind: t.kind, at: t.at };
}

function parseCrate(v: unknown): Crate | null {
  if (typeof v !== "object" || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!isInt(c.x, 0, GW - 2) || !isInt(c.y, 0, GH - 2) || !isInt(c.z, 0, MAX_Z) || !isInt(c.start, 1, MAX_HITS) || !isInt(c.hits, 0, c.start)) return null;
  if ((c.at !== "heap" && c.at !== "tray" && c.at !== "gone") || (c.at !== "gone" && c.hits === 0)) return null;
  return { x: c.x, y: c.y, z: c.z, at: c.at, hits: c.hits, start: c.start };
}

/** The round part of a save is consistent: whole triples, a sane tray, valid undo. */
function roundOk(s: MarketState): boolean {
  const n = s.tiles.length;
  if (n === 0 || n % 3 !== 0 || s.startKinds.length !== n) return false;
  const start = new Map<number, number>();
  for (const k of s.startKinds) start.set(k, (start.get(k) ?? 0) + 1);
  if ([...start.values()].some((c) => c % 3 !== 0)) return false;
  const left = new Map<number, number>();
  for (const t of s.tiles) if (t.at !== "gone") left.set(t.kind, (left.get(t.kind) ?? 0) + 1);
  if ([...left.values()].some((c) => c % 3 !== 0)) return false;
  if (trayCount(s) > TRAY_SLOTS || new Set(s.tray).size !== s.tray.length) return false;
  if (s.tiles.filter((t) => t.at === "tray").length !== s.tray.length) return false;
  if (!s.tray.every((id) => s.tiles[id]?.at === "tray")) return false;
  const inTray = new Map<number, number>();
  for (const id of s.tray) inTray.set(s.tiles[id]!.kind, (inTray.get(s.tiles[id]!.kind) ?? 0) + 1);
  if ([...inTray.values()].some((c) => c >= 3)) return false;
  if (!s.tiles.some((t) => t.at !== "gone")) return false;
  const all: Spot[] = [...s.tiles, ...s.crates];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) if (all[i]!.z === all[j]!.z && overlaps(all[i]!, all[j]!)) return false;
  }
  return true;
}

/**
 * Restore saved market state, or null if it is unusable. A damaged round is
 * replaced with a fresh heap but keeps the player's progress.
 */
export function parseMarket(raw: unknown, stage = 1): MarketState | null {
  const r = savedState(raw);
  if (!r) return null;
  const s: MarketState = {
    rngState: r.rngState | 0, stage,
    stocked: isInt(r.stocked, 0, 1e6) ? r.stocked : 0,
    roundId: isInt(r.roundId, 0, 1e9) ? r.roundId : 0,
    patron: typeof r.patron === "string" && r.patron ? r.patron.slice(0, 12) : PATRONS[0],
    occasion: typeof r.occasion === "string" && r.occasion ? r.occasion.slice(0, 20).toLowerCase() : OCCASIONS[0],
    reward: parseBundle(r.reward, 99),
    tiles: [],
    crates: [],
    startKinds: [],
    tray: [],
    undo: [],
    lost: false,
    undosLeft: isInt(r.undosLeft, 0, helpers(stage).undos) ? r.undosLeft : helpers(stage).undos,
    shufflesLeft: isInt(r.shufflesLeft, 0, helpers(stage).shuffles) ? r.shufflesLeft : helpers(stage).shuffles,
  };
  const tiles = Array.isArray(r.tiles) ? r.tiles.map(parseTile) : [];
  // Saves from before crates have none; that heap simply plays without.
  const crates = r.crates === undefined ? [] : Array.isArray(r.crates) ? r.crates.map(parseCrate) : [null];
  const ok = crates.length <= MAX_CRATES && crates.every((c) => c !== null) && tiles.length > 0 && tiles.every((t) => t !== null) && tiles.length <= 2 * MAX_TILES &&
    Array.isArray(r.startKinds) && r.startKinds.every((k) => isInt(k, 0, GOODS.length - 1)) &&
    Array.isArray(r.tray) && r.tray.every((k) => isInt(k, 0, tiles.length - 1)) &&
    Array.isArray(r.undo) && r.undo.every((k) => isInt(k, -crates.length, tiles.length - 1));
  if (ok) {
    s.tiles = tiles as Tile[];
    s.startKinds = r.startKinds as number[];
    s.tray = r.tray as number[];
    s.crates = crates as Crate[];
    const placed = (id: number) => (id < 0 ? s.crates[~id]!.at === "tray" : s.tray.includes(id));
    s.undo = (r.undo as number[]).filter((id, k, a) => placed(id) && a.indexOf(id) === k);
    s.lost = isLost(s);
    if (r.tidy === true) s.tidy = true;
    if (r.messy === true) s.messy = true;
  }
  if (!ok || !roundOk(s) || !s.reward.goods) startRound(s);
  return s;
}
