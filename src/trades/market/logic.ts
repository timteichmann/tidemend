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
 * filling the tray without a triple loses the round, which can simply be
 * tried again from the same layout.
 *
 * Every heap is solvable by construction: the generator first builds the
 * shape, then simulates a removal order in which each step takes a currently
 * free tile, and hands out kinds in triples along that order (at most two
 * triples interleaved). That order is a solution that never holds more than
 * five tiles in the tray, so it fits the tray exactly: the fifth tile always
 * completes a triple.
 *
 * Helpers are limited per order (UNDOS and SHUFFLES); a new order and "try
 * again" refill them:
 *  - UNDO puts the last tile placed since the latest clear back on the heap.
 *  - SHUFFLE re-deals the kinds of the tiles still on the heap and keeps the
 *    round solvable *including the tiles already in the tray*: the new deal
 *    first completes what is in the tray (most-filled kind first), then
 *    continues in triples. When the tray is too full for any deal to work
 *    (e.g. six different singles), shuffling is refused.
 *
 * Coordinates are in half tiles: a tile at (x, y) covers the cells x..x+1 and
 * y..y+1, so tiles in upper layers can sit across two tiles below them.
 */
import { RESOURCE_IDS, REWARD_SCALE, type Bundle, type ResourceId } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";

/** Heap grid size in half tiles (8 x 7 tiles). */
export const GW = 16;
export const GH = 14;
export const MAX_Z = 4;
export const TRAY_SLOTS = 5;
/** Undos and shuffles per order. */
export const UNDOS = 3;
export const SHUFFLES = 1;
export const MIN_TILES = 24;
export const MAX_TILES = 60;

export const GOODS = [
  "jam", "cheese", "bread", "shell", "candle", "teapot", "soap", "buttons", "ribbon", "ink",
  "rope", "lantern", "kipper", "pear", "posy", "cordial",
] as const;
export type GoodId = (typeof GOODS)[number];

export const GOOD_NAMES: Record<GoodId, string> = {
  jam: "Jam Jar", cheese: "Cheese", bread: "Loaf", shell: "Scallop", candle: "Candle", teapot: "Teapot",
  soap: "Soap", buttons: "Button Tin", ribbon: "Ribbon", ink: "Ink Pot",
  rope: "Rope", lantern: "Lantern", kipper: "Kipper", pear: "Pear", posy: "Posy", cordial: "Cordial",
};

export const PATRONS = ["Bram", "Nell", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth"] as const;

/** What the patron needs the stall stocked for (flavour on the order card). */
export const OCCASIONS = [
  "MARKET DAY", "THE TIDE FAIR", "A RAINY WEEK", "THE HARVEST", "VISITORS", "THE LIGHTHOUSE", "A WEDDING",
  "THE FERRY", "WINTER", "THE SCHOOL",
] as const;

/** Off-trade resources the market yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture"];

export type Place = "heap" | "tray" | "gone";

export interface Tile {
  x: number;
  y: number;
  z: number;
  /** Index into GOODS. */
  kind: number;
  at: Place;
}

export interface MarketState extends RngState {
  /** Orders filled so far; drives the heap size. */
  stocked: number;
  /** Rounds started; used as an id so the scene can tell rounds apart. */
  roundId: number;
  patron: string;
  occasion: string;
  reward: Bundle;
  tiles: Tile[];
  /** Kinds as originally dealt, for "try again". */
  startKinds: number[];
  /** Tile indices in the tray, left to right. */
  tray: number[];
  /** Tiles placed since the latest clear, most recent last. */
  undo: number[];
  lost: boolean;
  undosLeft: number;
  shufflesLeft: number;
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
export function freeAmong(t: Spot, others: readonly Spot[]): boolean {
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

/** A heap tile is free when nothing above covers it and it has an open side. */
export function isFree(s: MarketState, i: number): boolean {
  const t = s.tiles[i];
  if (!t || t.at !== "heap") return false;
  return freeAmong(t, s.tiles.filter((o) => o.at === "heap"));
}

export function freeTiles(s: MarketState): number[] {
  return s.tiles.flatMap((t, i) => (t.at === "heap" && isFree(s, i) ? [i] : []));
}

export function heapCount(s: MarketState): number {
  return s.tiles.filter((t) => t.at === "heap").length;
}

// ---- round size and reward ----

export function roundSize(stocked: number, s: RngState): number {
  // 24 tiles at first, then 6 more per order, so heaps reach the maximum by the seventh order.
  const base = MIN_TILES + 6 * stocked + (stocked > 0 ? 3 * randInt(s, 0, 1) : 0);
  return Math.min(MAX_TILES, base);
}

/**
 * Kinds of goods in a heap: more kinds mean fewer twins to find. One more per
 * order, from 4 at first to 10 by the time heaps reach full size (seventh
 * order), then on to all 16 by the thirteenth: past full size, the heap stops
 * growing but keeps getting harder.
 */
export function kindCount(stocked: number): number {
  return Math.min(GOODS.length, 4 + stocked);
}

/** Twice the base pay of the other trades: the market is the hardest stall to stock. */
export const PAY = 2;

/** Goods paid for a heap of `n` tiles: 30 for the smallest, 80 for the biggest. */
export function goodsFor(n: number): number {
  return Math.max(3, Math.min(8, 3 + Math.round(((n - MIN_TILES) * 5) / (MAX_TILES - MIN_TILES)))) * REWARD_SCALE * PAY;
}

function makeReward(s: RngState, n: number): Bundle {
  const r: Bundle = { goods: goodsFor(n) };
  if (nextRandom(s) < 0.35) r[pick(s, TRICKLE)] = (n >= 42 && nextRandom(s) < 0.5 ? 2 : 1) * REWARD_SCALE * PAY;
  return r;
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

function shuffleInPlace<T>(s: RngState, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(s) * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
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

function supported(below: Spot[], x: number, y: number): boolean {
  for (const [cx, cy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const) {
    if (!below.some((b) => cx >= b.x && cx < b.x + 2 && cy >= b.y && cy < b.y + 2)) return false;
  }
  return true;
}

function upperLayer(s: RngState, below: Spot[], z: number, want: number): Spot[] {
  // Each layer either stacks squarely on the one below or bridges across it.
  const bridge = nextRandom(s) < 0.7;
  const cands: { x: number; y: number; key: number }[] = [];
  for (let y = 0; y <= GH - 2; y++) {
    for (let x = 0; x <= GW / 2 - 1; x++) {
      if (!supported(below, x, y)) continue;
      const square = below.some((b) => b.x === x && b.y === y);
      const d = Math.abs(x + 1 - GW / 2) + Math.abs(y + 1 - GH / 2) * 0.8;
      cands.push({ x, y, key: (square === bridge ? 6 : 0) + d + nextRandom(s) * 3 });
    }
  }
  cands.sort((a, b) => a.key - b.key);
  const out: Spot[] = [];
  const fits = (p: Spot) => p.x >= 0 && p.x <= GW - 2 && supported(below, p.x, p.y) && !out.some((o) => overlaps(o, p));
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
export function removalOrder(s: RngState, spots: Spot[]): number[] {
  const left = new Set(spots.map((_, i) => i));
  const order: number[] = [];
  while (left.size) {
    const rest = [...left].map((j) => spots[j]!);
    const free = [...left].filter((i) => freeAmong(spots[i]!, rest));
    const i = pick(s, free);
    left.delete(i);
    order.push(i);
  }
  return order;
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
 */
export function dealAlong(s: RngState, triples: number[]): number[] {
  const out: number[] = [];
  const open: { kind: number; left: number }[] = [];
  let next = 0;
  while (out.length < triples.length * 3) {
    const canOpen = next < triples.length && open.length < 2 && !open.some((o) => o.kind === triples[next]);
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

/** Deal a fresh heap for the next order. Returns the solution used to deal it (tile indices). */
export function startRound(s: MarketState): number[] {
  const n = roundSize(s.stocked, s);
  const spots = makeLayout(s, n);
  const order = removalOrder(s, spots);
  const seq = dealAlong(s, tripleKinds(s, n / 3, kindCount(s.stocked)));
  const kinds = new Array<number>(n).fill(0);
  order.forEach((i, k) => (kinds[i] = seq[k]!));
  s.tiles = spots.map((p, i) => ({ x: p.x, y: p.y, z: p.z, kind: kinds[i]!, at: "heap" }));
  s.startKinds = kinds;
  s.tray = [];
  s.undo = [];
  s.lost = false;
  s.undosLeft = UNDOS;
  s.shufflesLeft = SHUFFLES;
  s.roundId++;
  const last = s.patron;
  const others = PATRONS.filter((p) => p !== last);
  s.patron = pick(s, others);
  s.occasion = pick(s, OCCASIONS);
  s.reward = makeReward(s, n);
  return order;
}

export function newMarket(seed: number): MarketState {
  const s: MarketState = {
    rngState: seed, stocked: 0, roundId: 0, patron: "", occasion: "", reward: {}, tiles: [], startKinds: [], tray: [], undo: [], lost: false,
    undosLeft: UNDOS, shufflesLeft: SHUFFLES,
  };
  startRound(s);
  return s;
}

export interface TakeResult {
  tile: number;
  /** Where the tile went in the tray, before any clear. */
  slot: number;
  /** The three tiles that cleared, if any. */
  cleared: number[] | null;
  /** Reward for a finished order; the state already holds the next round. */
  won: Bundle | null;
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

/** Tap a heap tile. Returns null if it can't be taken (blocked, gone, or the round is lost). */
export function take(s: MarketState, i: number): TakeResult | null {
  if (s.lost || !isFree(s, i)) return null;
  const t = s.tiles[i]!;
  const slot = insertIndex(s, t.kind);
  s.tray.splice(slot, 0, i);
  t.at = "tray";
  s.undo.push(i);
  let cleared: number[] | null = null;
  const same = s.tray.filter((id) => s.tiles[id]!.kind === t.kind);
  if (same.length >= 3) {
    cleared = same.slice(0, 3);
    for (const id of cleared) s.tiles[id]!.at = "gone";
    s.tray = s.tray.filter((id) => !cleared!.includes(id));
    s.undo = [];
  }
  if (s.tiles.every((x) => x.at === "gone")) {
    const won = s.reward;
    s.stocked++;
    startRound(s);
    return { tile: i, slot, cleared, won, lost: false };
  }
  s.lost = s.tray.length >= TRAY_SLOTS;
  return { tile: i, slot, cleared, won: null, lost: s.lost };
}

/** Put the last placed tile back on the heap. Returns its index, or null if there is nothing to undo or no undos left. */
export function undo(s: MarketState): number | null {
  if (s.undosLeft <= 0) return null;
  const i = s.undo.pop();
  if (i === undefined) return null;
  s.undosLeft--;
  s.tray = s.tray.filter((id) => id !== i);
  s.tiles[i]!.at = "heap";
  s.lost = false;
  return i;
}

/** Start the current heap over with its original deal ("try again"). */
export function restart(s: MarketState): void {
  s.tiles.forEach((t, i) => {
    t.at = "heap";
    t.kind = s.startKinds[i]!;
  });
  s.tray = [];
  s.undo = [];
  s.lost = false;
  s.undosLeft = UNDOS;
  s.shufflesLeft = SHUFFLES;
}

/**
 * Re-deal the kinds of the heap tiles so the round stays solvable with the
 * current tray. Returns the solution order used (heap tile indices), or null
 * when no shuffles are left or the tray is too full for any deal to work.
 */
export function shuffle(s: MarketState): number[] | null {
  if (s.lost || s.shufflesLeft <= 0) return null;
  const heap = s.tiles.flatMap((t, i) => (t.at === "heap" ? [i] : []));
  if (heap.length === 0) return null;
  const inTray = new Map<number, number>();
  for (const id of s.tray) inTray.set(s.tiles[id]!.kind, (inTray.get(s.tiles[id]!.kind) ?? 0) + 1);
  const pending = [...inTray.entries()].sort((a, b) => b[1] - a[1]);
  // Taking the most-filled kind first keeps the tray smallest; it peaks right at that first triple.
  if (pending.length && s.tray.length + 3 - pending[0]![1] > TRAY_SLOTS) return null;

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

  const spots = heap.map((i) => s.tiles[i]!);
  const order = removalOrder(s, spots).map((k) => heap[k]!);
  order.forEach((i, k) => (s.tiles[i]!.kind = seq[k]!));
  s.undo = [];
  s.shufflesLeft--;
  return order;
}

// ---- validation of saved data ----

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

function parseReward(v: unknown): Bundle {
  const out: Bundle = {};
  if (typeof v !== "object" || v === null) return out;
  for (const id of RESOURCE_IDS) {
    const n = (v as Record<string, unknown>)[id];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) out[id] = Math.min(99, Math.floor(n));
  }
  return out;
}

function parseTile(v: unknown): Tile | null {
  if (typeof v !== "object" || v === null) return null;
  const t = v as Record<string, unknown>;
  if (!isInt(t.x, 0, GW - 2) || !isInt(t.y, 0, GH - 2) || !isInt(t.z, 0, MAX_Z) || !isInt(t.kind, 0, GOODS.length - 1)) return null;
  if (t.at !== "heap" && t.at !== "tray" && t.at !== "gone") return null;
  return { x: t.x, y: t.y, z: t.z, kind: t.kind, at: t.at };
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
  if (s.tray.length > TRAY_SLOTS || new Set(s.tray).size !== s.tray.length) return false;
  if (s.tiles.filter((t) => t.at === "tray").length !== s.tray.length) return false;
  if (!s.tray.every((id) => s.tiles[id]?.at === "tray")) return false;
  const inTray = new Map<number, number>();
  for (const id of s.tray) inTray.set(s.tiles[id]!.kind, (inTray.get(s.tiles[id]!.kind) ?? 0) + 1);
  if ([...inTray.values()].some((c) => c >= 3)) return false;
  if (!s.tiles.some((t) => t.at !== "gone")) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) if (s.tiles[i]!.z === s.tiles[j]!.z && overlaps(s.tiles[i]!, s.tiles[j]!)) return false;
  }
  return true;
}

/**
 * Restore saved market state, or null if it is unusable. A damaged round is
 * replaced with a fresh heap but keeps the player's progress.
 */
export function parseMarket(raw: unknown): MarketState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const s: MarketState = {
    rngState: r.rngState | 0,
    stocked: isInt(r.stocked, 0, 1e6) ? r.stocked : 0,
    roundId: isInt(r.roundId, 0, 1e9) ? r.roundId : 0,
    patron: typeof r.patron === "string" && r.patron ? r.patron.slice(0, 12) : PATRONS[0],
    occasion: typeof r.occasion === "string" && r.occasion ? r.occasion.slice(0, 20) : OCCASIONS[0],
    reward: parseReward(r.reward),
    tiles: [],
    startKinds: [],
    tray: [],
    undo: [],
    lost: false,
    undosLeft: isInt(r.undosLeft, 0, UNDOS) ? r.undosLeft : UNDOS,
    shufflesLeft: isInt(r.shufflesLeft, 0, SHUFFLES) ? r.shufflesLeft : SHUFFLES,
  };
  const tiles = Array.isArray(r.tiles) ? r.tiles.map(parseTile) : [];
  const ok = tiles.length > 0 && tiles.every((t) => t !== null) && tiles.length <= 2 * MAX_TILES &&
    Array.isArray(r.startKinds) && r.startKinds.every((k) => isInt(k, 0, GOODS.length - 1)) &&
    Array.isArray(r.tray) && r.tray.every((k) => isInt(k, 0, tiles.length - 1)) &&
    Array.isArray(r.undo) && r.undo.every((k) => isInt(k, 0, tiles.length - 1));
  if (ok) {
    s.tiles = tiles as Tile[];
    s.startKinds = r.startKinds as number[];
    s.tray = r.tray as number[];
    s.undo = (r.undo as number[]).filter((id, k, a) => s.tray.includes(id) && a.indexOf(id) === k);
    s.lost = s.tray.length >= TRAY_SLOTS;
  }
  if (!ok || !roundOk(s) || !s.reward.goods) startRound(s);
  return s;
}
