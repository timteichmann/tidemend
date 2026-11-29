// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Orchard (Match 3) rules, free of any rendering so they can be tested.
 *
 * The board is full of produce. Swapping two neighbours is kept only if it
 * lines up three or more of a kind; those clear, everything above falls and
 * new produce drops in from the top, which may chain into cascades. A line of
 * four leaves a bee that clears its row or column when it goes; a line of five
 * or an L/T shape leaves a sunbeam that, swapped with a neighbour, clears every
 * tile of that kind. Townsfolk hang up baskets asking for produce; cleared
 * tiles fill them (the basket the player tapped first), and full baskets are
 * delivered for fruit and herbs. No moves limit, no timers: if no move is
 * left the board is reshuffled.
 */
import { addBundle } from "../../core/economy";
import { RESOURCE_IDS, type Bundle, type ResourceId } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";

export const COLS = 7;
export const ROWS = 8;
export const BASKET_SLOTS = 3;

export const KINDS = ["apple", "pear", "plum", "mint", "chamomile", "lavender"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_DEFS: Record<Kind, { name: string; resource: "fruit" | "herbs" }> = {
  apple: { name: "Apple", resource: "fruit" },
  pear: { name: "Pear", resource: "fruit" },
  plum: { name: "Plum", resource: "fruit" },
  mint: { name: "Mint", resource: "herbs" },
  chamomile: { name: "Chamomile", resource: "herbs" },
  lavender: { name: "Lavender", resource: "herbs" },
};

/** "row"/"col": a bee that clears its row or column. "sun": a sunbeam that clears one kind. */
export type Special = "row" | "col" | "sun";

export interface Tile {
  kind: Kind;
  special?: Special;
}

export const PATRONS = ["Hazel", "Fern", "Basil", "Juniper", "Rowan", "Ivy", "Clem", "Otto", "Maple", "Sorrel"] as const;

/** Off-trade resources the orchard yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "tincture", "goods"];

export interface Want {
  kind: Kind;
  n: number;
  have: number;
}

export interface Basket {
  id: number;
  patron: string;
  wants: Want[];
  reward: Bundle;
}

export interface OrchardState extends RngState {
  tiles: Tile[];
  baskets: Basket[];
  nextBasketId: number;
  delivered: number;
  /** The basket slot the player picked: cleared produce fills it first. */
  focus: number;
}

/** What a special did when it went off. */
export type Effect =
  | { type: "row" | "col"; at: number }
  | { type: "sun"; at: number; target: Kind | "all"; cells: number[] };

/** One round of clearing and refilling. A move has one step per cascade level. */
export interface Step {
  /** Removed tiles, and the basket slot each one counts toward (-1 for none). */
  cleared: { i: number; tile: Tile; basket: number }[];
  effects: Effect[];
  /** Specials made by this round's matches. */
  created: { i: number; tile: Tile }[];
  /** Tiles that moved down or dropped in; `from` is the source row (negative = above the board). */
  falls: { i: number; from: number; tile: Tile }[];
}

export interface Delivery {
  slot: number;
  basket: Basket;
  reward: Bundle;
}

export interface MoveResult {
  steps: Step[];
  deliveries: Delivery[];
  /** Set if the board had to be reshuffled: `shuffle[newIndex] = oldIndex`. */
  shuffle: number[] | null;
}

export const idx = (x: number, y: number) => y * COLS + x;
export const xy = (i: number) => ({ x: i % COLS, y: Math.floor(i / COLS) });

export function spriteFor(t: Tile): string {
  return t.special === "sun" ? "or_sun" : `or_${t.kind}`;
}

export function adjacent(a: number, b: number): boolean {
  const p = xy(a);
  const q = xy(b);
  return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === 1;
}

const matchable = (t: Tile | null | undefined): t is Tile => !!t && t.special !== "sun";

// ---- Matching ----

export interface Run {
  dir: "h" | "v";
  cells: number[];
}

/** All horizontal and vertical lines of 3+ tiles of one kind. */
export function findRuns(tiles: readonly (Tile | null)[]): Run[] {
  const runs: Run[] = [];
  const scan = (dir: "h" | "v", outer: number, inner: number, at: (o: number, k: number) => number) => {
    for (let o = 0; o < outer; o++) {
      let start = 0;
      for (let k = 1; k <= inner; k++) {
        const a = tiles[at(o, start)];
        const b = k < inner ? tiles[at(o, k)] : null;
        if (k < inner && matchable(a) && matchable(b) && a.kind === b.kind) continue;
        if (k - start >= 3 && matchable(a)) runs.push({ dir, cells: Array.from({ length: k - start }, (_, n) => at(o, start + n)) });
        start = k;
      }
    }
  };
  scan("h", ROWS, COLS, (y, x) => idx(x, y));
  scan("v", COLS, ROWS, (x, y) => idx(x, y));
  return runs;
}

/** Runs that share cells (L, T and + shapes) belong to one group. */
export interface Group {
  kind: Kind;
  cells: number[];
  runs: Run[];
}

export function findGroups(tiles: readonly (Tile | null)[]): Group[] {
  const runs = findRuns(tiles);
  const groups: Group[] = [];
  for (const run of runs) {
    const touching = groups.filter((g) => run.cells.some((c) => g.cells.includes(c)));
    const merged: Group = { kind: tiles[run.cells[0]!]!.kind, cells: [...run.cells], runs: [run] };
    for (const g of touching) {
      groups.splice(groups.indexOf(g), 1);
      merged.runs.push(...g.runs);
      for (const c of g.cells) if (!merged.cells.includes(c)) merged.cells.push(c);
    }
    groups.push(merged);
  }
  return groups;
}

/** The special a group leaves behind, if any, and where. `prefer` are the swapped cells. */
export function specialFor(g: Group, prefer: readonly number[] = []): { i: number; special: Special } | null {
  const long = g.runs.find((r) => r.cells.length >= 5);
  const hasH = g.runs.some((r) => r.dir === "h");
  const hasV = g.runs.some((r) => r.dir === "v");
  let special: Special;
  let pool: number[];
  if (long || (hasH && hasV)) {
    special = "sun";
    if (long) pool = long.cells;
    else {
      // The corner or crossing of an L/T shape.
      const h = g.runs.filter((r) => r.dir === "h").flatMap((r) => r.cells);
      pool = g.runs.filter((r) => r.dir === "v").flatMap((r) => r.cells).filter((c) => h.includes(c));
    }
  } else {
    const four = g.runs.find((r) => r.cells.length === 4);
    if (!four) return null;
    special = four.dir === "h" ? "row" : "col";
    pool = four.cells;
  }
  const preferred = prefer.find((c) => g.cells.includes(c));
  const i = preferred ?? pool[Math.floor((pool.length - 1) / 2)] ?? g.cells[0]!;
  return { i, special };
}

// ---- Board setup and moves ----

/** Kinds join the board in this order: two fruits and two herbs at first. */
const KIND_ORDER: readonly Kind[] = ["apple", "mint", "pear", "chamomile", "plum", "lavender"];

/**
 * Kinds in play after `delivered` baskets: 4 at first (lots of easy matches
 * and cascades), 5 from the third basket, all 6 from the sixth.
 */
export function kindsInPlay(delivered: number): readonly Kind[] {
  return KIND_ORDER.slice(0, delivered < 2 ? 4 : delivered < 5 ? 5 : 6);
}

function randomKind(s: OrchardState): Kind {
  return pick(s, kindsInPlay(s.delivered));
}

/** A fresh board with no ready-made lines and at least one move. */
export function newBoard(s: OrchardState): Tile[] {
  for (;;) {
    const tiles: Tile[] = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      const { x, y } = xy(i);
      const banned = new Set<Kind>();
      if (x >= 2 && tiles[i - 1]!.kind === tiles[i - 2]!.kind) banned.add(tiles[i - 1]!.kind);
      if (y >= 2 && tiles[i - COLS]!.kind === tiles[i - 2 * COLS]!.kind) banned.add(tiles[i - COLS]!.kind);
      tiles.push({ kind: pick(s, kindsInPlay(s.delivered).filter((k) => !banned.has(k))) });
    }
    if (findMove(tiles)) return tiles;
  }
}

/** Would a line through `i` exist? (Only looks at the cell's own row and column.) */
function linesAt(tiles: readonly Tile[], i: number): boolean {
  const t = tiles[i];
  if (!matchable(t)) return false;
  const { x, y } = xy(i);
  const same = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < COLS && yy < ROWS && matchable(tiles[idx(xx, yy)]) && tiles[idx(xx, yy)]!.kind === t.kind;
  let h = 1;
  for (let k = x - 1; same(k, y); k--) h++;
  for (let k = x + 1; same(k, y); k++) h++;
  let v = 1;
  for (let k = y - 1; same(x, k); k--) v++;
  for (let k = y + 1; same(x, k); k++) v++;
  return h >= 3 || v >= 3;
}

/** A swap that is valid right now (for hints and the stuck check), or null. */
export function findMove(tiles: readonly Tile[]): [number, number] | null {
  const t = [...tiles];
  for (let i = 0; i < t.length; i++) {
    const { x, y } = xy(i);
    for (const j of [x < COLS - 1 ? i + 1 : -1, y < ROWS - 1 ? i + COLS : -1]) {
      if (j < 0) continue;
      if (t[i]!.special === "sun" || t[j]!.special === "sun") return [i, j];
      if (t[i]!.kind === t[j]!.kind) continue;
      [t[i], t[j]] = [t[j]!, t[i]!];
      const ok = linesAt(t, i) || linesAt(t, j);
      [t[i], t[j]] = [t[j]!, t[i]!];
      if (ok) return [i, j];
    }
  }
  return null;
}

export function newOrchard(seed: number): OrchardState {
  const s: OrchardState = { tiles: [], baskets: [], nextBasketId: 1, delivered: 0, focus: 0, rngState: seed };
  s.tiles = newBoard(s);
  while (s.baskets.length < BASKET_SLOTS) s.baskets.push(makeBasket(s));
  return s;
}

/** The most common matchable kind on the board, ignoring `skip` cells (what a stray sunbeam hits). */
function commonKind(tiles: readonly (Tile | null)[], skip: Set<number>): Kind {
  const count = new Map<Kind, number>();
  tiles.forEach((t, i) => {
    if (matchable(t) && !skip.has(i)) count.set(t.kind, (count.get(t.kind) ?? 0) + 1);
  });
  let best: Kind = KINDS[0];
  let n = -1;
  for (const k of KINDS) {
    if ((count.get(k) ?? 0) > n) {
      n = count.get(k) ?? 0;
      best = k;
    }
  }
  return best;
}

/**
 * Clears `seeds` and everything the specials among them set off. Specials in
 * `fired` have already gone off (a swapped sunbeam). Returns removed cells.
 */
function blast(tiles: (Tile | null)[], seeds: number[], fired: Set<number>, effects: Effect[]): Map<number, Tile> {
  const cleared = new Map<number, Tile>();
  const queue = [...seeds];
  while (queue.length) {
    const i = queue.shift()!;
    const t = tiles[i];
    if (!t || cleared.has(i)) continue;
    cleared.set(i, t);
    if (fired.has(i) || !t.special) continue;
    fired.add(i);
    const { x, y } = xy(i);
    if (t.special === "row") {
      effects.push({ type: "row", at: i });
      for (let k = 0; k < COLS; k++) queue.push(idx(k, y));
    } else if (t.special === "col") {
      effects.push({ type: "col", at: i });
      for (let k = 0; k < ROWS; k++) queue.push(idx(x, k));
    } else {
      const target = commonKind(tiles, new Set(cleared.keys()));
      const cells = tiles.flatMap((u, j) => (matchable(u) && u.kind === target && !cleared.has(j) ? [j] : []));
      effects.push({ type: "sun", at: i, target, cells });
      queue.push(...cells);
    }
  }
  return cleared;
}

/** Let tiles fall and fill the gaps from the top. */
function gravity(s: OrchardState, tiles: (Tile | null)[]): Step["falls"] {
  const falls: Step["falls"] = [];
  for (let x = 0; x < COLS; x++) {
    let write = ROWS - 1;
    for (let y = ROWS - 1; y >= 0; y--) {
      const t = tiles[idx(x, y)];
      if (!t) continue;
      if (write !== y) {
        tiles[idx(x, write)] = t;
        tiles[idx(x, y)] = null;
        falls.push({ i: idx(x, write), from: y, tile: t });
      }
      write--;
    }
    for (let y = write, n = 1; y >= 0; y--, n++) {
      const t: Tile = { kind: randomKind(s) };
      tiles[idx(x, y)] = t;
      falls.push({ i: idx(x, y), from: -n, tile: t });
    }
  }
  return falls;
}

/** Basket slots in the order they are filled: the focused one first, then left to right. */
export function fillOrder(s: OrchardState): number[] {
  const order = s.baskets.map((_, slot) => slot);
  const f = order.indexOf(s.focus);
  if (f > 0) order.unshift(...order.splice(f, 1));
  return order;
}

/** Credit a cleared tile to the first basket (focused one first) still wanting its kind. */
function collect(s: OrchardState, kind: Kind): number {
  for (const slot of fillOrder(s)) {
    const w = s.baskets[slot]!.wants.find((w) => w.kind === kind && w.have < w.n);
    if (w) {
      w.have++;
      return slot;
    }
  }
  return -1;
}

export function basketFull(b: Basket): boolean {
  return b.wants.every((w) => w.have >= w.n);
}

/** Clear matches (and `seeds`) until the board settles, then deliver and unstick. */
function resolve(s: OrchardState, seeds: number[], fired: Set<number>, prefer: number[], firstEffects: Effect[] = []): MoveResult {
  const steps: Step[] = [];
  const tiles: (Tile | null)[] = s.tiles;
  for (let round = 0; round < 100; round++) {
    const groups = findGroups(tiles);
    if (!groups.length && !seeds.length) break;
    const created: Step["created"] = [];
    const all = [...seeds];
    for (const g of groups) {
      all.push(...g.cells);
      const sp = specialFor(g, prefer);
      if (sp) created.push({ i: sp.i, tile: { kind: g.kind, special: sp.special } });
    }
    const effects: Effect[] = round === 0 ? [...firstEffects] : [];
    const removed = blast(tiles, all, fired, effects);
    for (const i of removed.keys()) tiles[i] = null;
    for (const c of created) tiles[c.i] = c.tile;
    const cleared = [...removed].map(([i, tile]) => ({ i, tile, basket: tile.special === "sun" ? -1 : collect(s, tile.kind) }));
    steps.push({ cleared, effects, created, falls: gravity(s, tiles) });
    seeds = [];
    prefer = [];
    fired = new Set();
  }

  const deliveries: Delivery[] = [];
  s.baskets.forEach((b, slot) => {
    if (!basketFull(b)) return;
    s.delivered++;
    deliveries.push({ slot, basket: b, reward: b.reward });
    s.baskets[slot] = makeBasket(s);
  });
  return { steps, deliveries, shuffle: findMove(s.tiles) ? null : reshuffle(s) };
}

/**
 * Swap tiles `a` and `b`. Returns null (and changes nothing) if the swap is
 * not allowed; otherwise everything that happened, already applied.
 */
export function trySwap(s: OrchardState, a: number, b: number): MoveResult | null {
  if (!adjacent(a, b) || a < 0 || b < 0 || a >= s.tiles.length || b >= s.tiles.length) return null;
  const t = s.tiles;
  const ta = t[a]!;
  const tb = t[b]!;
  [t[a], t[b]] = [tb, ta];
  if (ta.special === "sun" || tb.special === "sun") {
    // Sunbeam: clears every tile of the other tile's kind (or everything, for two suns).
    const sunAt = ta.special === "sun" ? b : a;
    const other = ta.special === "sun" ? tb : ta;
    const both = other.special === "sun";
    const target: Kind | "all" = both ? "all" : other.kind;
    const cells = t.flatMap((u, j) => (j !== sunAt && (both || (matchable(u) && u.kind === target)) ? [j] : []));
    const fired = new Set([sunAt]);
    if (both) fired.add(sunAt === a ? b : a);
    return resolve(s, [sunAt, ...cells], fired, [], [{ type: "sun", at: sunAt, target, cells }]);
  }
  if (!linesAt(t, a) && !linesAt(t, b)) {
    [t[a], t[b]] = [ta, tb];
    return null;
  }
  return resolve(s, [], new Set(), [b, a]);
}

/** Shuffle until the board has no lines but a move. Returns `perm[newIndex] = oldIndex`. */
export function reshuffle(s: OrchardState): number[] {
  const old = [...s.tiles];
  for (let attempt = 0; attempt < 200; attempt++) {
    const perm = old.map((_, i) => i);
    for (let i = perm.length - 1; i > 0; i--) {
      const j = randInt(s, 0, i);
      [perm[i], perm[j]] = [perm[j]!, perm[i]!];
    }
    const tiles = perm.map((p) => old[p]!);
    if (findRuns(tiles).length === 0 && findMove(tiles)) {
      s.tiles = tiles;
      return perm;
    }
  }
  // Hopeless mix (very unlikely): start over with fresh produce.
  s.tiles = newBoard(s);
  return old.map((_, i) => i);
}

// ---- Baskets ----

/**
 * Total produce a new basket asks for: starts small and grows quickly with
 * baskets delivered (10, 14, 18, ... up to 48 by the tenth basket).
 * A move clears about 4.3 tiles, so each kind comes in at about 0.7 per move:
 * a basket stays up for roughly 15-30 moves while the others fill alongside.
 */
export function basketSize(delivered: number): number {
  return 10 + Math.min(38, delivered * 4);
}

/** Fruit/herbs paid for a basket of `total` produce: 3 to 12. */
export function basketValue(total: number): number {
  return Math.max(3, Math.min(12, Math.round(total / 4)));
}

export function makeBasket(s: OrchardState): Basket {
  const d = s.delivered;
  const total = basketSize(d) + randInt(s, -1, 2);
  let count = 1;
  if (d >= 1 && nextRandom(s) < 0.7) count = 2;
  if (d >= 3 && nextRandom(s) < 0.4) count = 3;
  const kinds: Kind[] = [];
  while (kinds.length < count) {
    const k = randomKind(s);
    if (!kinds.includes(k)) kinds.push(k);
  }
  const wants: Want[] = [];
  let left = total;
  kinds.forEach((kind, k) => {
    const share = k === count - 1 ? left : Math.max(4, Math.round((left / (count - k)) * (0.8 + nextRandom(s) * 0.4)));
    wants.push({ kind, n: Math.max(4, share), have: 0 });
    left -= share;
  });

  const sum = wants.reduce((a, w) => a + w.n, 0);
  const fruitN = wants.filter((w) => KIND_DEFS[w.kind].resource === "fruit").reduce((a, w) => a + w.n, 0);
  const value = basketValue(sum);
  const fruit = Math.round((value * fruitN) / sum);
  const reward: Bundle = {};
  addBundle(reward, { fruit, herbs: value - fruit });
  if (nextRandom(s) < 0.35) addBundle(reward, { [pick(s, TRICKLE)]: sum >= 24 ? 2 : 1 });

  const busy = new Set(s.baskets.map((b) => b.patron));
  const free = PATRONS.filter((p) => !busy.has(p));
  return { id: s.nextBasketId++, patron: pick(s, free.length ? free : PATRONS), wants, reward };
}

// ---- Validation of saved data ----

function isKind(v: unknown): v is Kind {
  return typeof v === "string" && (KINDS as readonly string[]).includes(v);
}

function parseTile(v: unknown): Tile | null {
  if (typeof v !== "object" || v === null) return null;
  const t = v as Record<string, unknown>;
  if (!isKind(t.kind)) return null;
  if (t.special === "row" || t.special === "col" || t.special === "sun") return { kind: t.kind, special: t.special };
  return { kind: t.kind };
}

function parseReward(v: object): Bundle {
  const out: Bundle = {};
  for (const id of RESOURCE_IDS) {
    const n = (v as Record<string, unknown>)[id];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) out[id] = Math.min(99, Math.floor(n));
  }
  return out;
}

function parseBasket(v: unknown): Basket | null {
  if (typeof v !== "object" || v === null) return null;
  const b = v as Record<string, unknown>;
  if (typeof b.id !== "number" || typeof b.patron !== "string" || !Array.isArray(b.wants) || b.wants.length < 1 || b.wants.length > 3) return null;
  if (typeof b.reward !== "object" || b.reward === null) return null;
  const wants: Want[] = [];
  for (const w of b.wants as unknown[]) {
    const r = w as Record<string, unknown> | null;
    if (!r || !isKind(r.kind) || typeof r.n !== "number" || !Number.isFinite(r.n) || r.n < 1 || r.n > 99) return null;
    const n = Math.floor(r.n);
    const have = typeof r.have === "number" && Number.isFinite(r.have) ? Math.max(0, Math.min(n, Math.floor(r.have))) : 0;
    wants.push({ kind: r.kind, n, have });
  }
  return { id: b.id, patron: b.patron.slice(0, 12), wants, reward: parseReward(b.reward) };
}

/** Restore saved orchard state, or null if it is unusable. A board that is stuck or has lines is reshuffled. */
export function parseOrchard(raw: unknown): OrchardState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.tiles) || r.tiles.length !== COLS * ROWS || !Array.isArray(r.baskets)) return null;
  const tiles = r.tiles.map(parseTile);
  if (tiles.some((t) => t === null)) return null;
  const s: OrchardState = {
    tiles: tiles as Tile[],
    baskets: [],
    nextBasketId: typeof r.nextBasketId === "number" && Number.isFinite(r.nextBasketId) ? r.nextBasketId : 1,
    delivered: typeof r.delivered === "number" && Number.isFinite(r.delivered) && r.delivered >= 0 ? Math.floor(r.delivered) : 0,
    focus: typeof r.focus === "number" && r.focus >= 0 && r.focus < BASKET_SLOTS ? Math.floor(r.focus) : 0,
    rngState: typeof r.rngState === "number" ? r.rngState | 0 : 1,
  };
  for (const b of r.baskets.slice(0, BASKET_SLOTS)) {
    const basket = parseBasket(b);
    if (basket && !basketFull(basket)) s.baskets.push(basket);
  }
  while (s.baskets.length < BASKET_SLOTS) s.baskets.push(makeBasket(s));
  if (findRuns(s.tiles).length > 0 || !findMove(s.tiles)) reshuffle(s);
  return s;
}
