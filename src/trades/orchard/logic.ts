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
 *
 * As more baskets go out, obstacles grow in: a bramble wraps a tile so it
 * can't be swapped or fall until a line through it (or a bee or sunbeam) cuts
 * it free; a stone fills a cell, never matches, and cracks then breaks from
 * matches next to it or a bee flying over. Falling produce slips past both.
 * Later baskets may also ask for a task instead of some produce: bees or
 * sunbeams set off, brambles cut or stones broken.
 *
 * From the second stage on, a delivered basket now and then shakes a golden
 * apple loose from the treetops. It drops in with the next produce, never
 * matches, and bees and sunbeams pass over it; it falls and swaps like any
 * other tile. Once nothing but brambles or stones lies below it, it is picked
 * and pays well. Only one hangs on the board at a time.
 */
import { msg } from "../../engine/i18n";
import { addBundle } from "../../core/economy";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { countOf } from "../saved";

export const COLS = 7;
export const ROWS = 8;
export const BASKET_SLOTS = 3;

export const KINDS = ["apple", "pear", "plum", "mint", "chamomile", "lavender"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_DEFS: Record<Kind, { name: string; resource: "fruit" | "herbs" }> = {
  apple: { name: msg("Apple"), resource: "fruit" },
  pear: { name: msg("Pear"), resource: "fruit" },
  plum: { name: msg("Plum"), resource: "fruit" },
  mint: { name: msg("Mint"), resource: "herbs" },
  chamomile: { name: msg("Chamomile"), resource: "herbs" },
  lavender: { name: msg("Lavender"), resource: "herbs" },
};

/** "row"/"col": a bee that clears its row or column. "sun": a sunbeam that clears one kind. */
type Special = "row" | "col" | "sun";

export interface Tile {
  /** For a stone the kind means nothing (it never matches). */
  kind: Kind;
  special?: Special;
  /** Wrapped in brambles: stays put until cut free. Only on plain produce. */
  bramble?: true;
  /** A stone instead of produce, with this many hits left (2 whole, 1 cracked). */
  stone?: number;
  /** The golden apple instead of produce (the kind means nothing): picked at the bottom. */
  golden?: true;
}

export const PATRONS = ["Hazel", "Fern", "Basil", "Juniper", "Rowan", "Ivy", "Clem", "Otto", "Maple", "Sorrel"] as const;

/** Off-trade resources the orchard yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "tincture", "goods"];

/** Things a basket can ask for besides produce. */
const TASKS = ["bee", "sun", "bramble", "stone"] as const;
export type Task = (typeof TASKS)[number];
/** What a basket wants: produce of a kind, or a task. */
export type Goal = Kind | Task;

/** `worth`: produce a task stands in for, both in basket size and in reward. */
export const TASK_DEFS: Record<Task, { name: string; worth: number; sprite: string }> = {
  bee: { name: msg("Bees"), worth: 6, sprite: "or_bee" },
  sun: { name: msg("Sunbeams"), worth: 10, sprite: "or_sun" },
  bramble: { name: msg("Brambles"), worth: 3, sprite: "or_bramble" },
  stone: { name: msg("Stones"), worth: 5, sprite: "or_stone" },
};

export const isTask = (g: Goal): g is Task => (TASKS as readonly string[]).includes(g);

export function goalSprite(g: Goal): string {
  return isTask(g) ? TASK_DEFS[g].sprite : `or_${g}`;
}

export interface Want {
  kind: Goal;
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
  /** Baskets delivered so far. */
  delivered: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** The basket slot the player picked: cleared produce fills it first. */
  focus: number;
  /** A golden apple has been shaken loose and drops in with the next produce. */
  goldenDue?: true;
  /** Golden apples picked so far. */
  golden?: number;
}

/** What a special did when it went off. */
type Effect =
  | { type: "row" | "col"; at: number }
  | { type: "sun"; at: number; target: Kind | "all"; cells: number[] };

/** One round of clearing and refilling. A move has one step per cascade level. */
export interface Step {
  /** Removed tiles, and the basket slot each one counts toward (-1 for none). */
  cleared: { i: number; tile: Tile; basket: number }[];
  effects: Effect[];
  /** Specials made by this round's matches. */
  created: { i: number; tile: Tile }[];
  /** Brambles cut: the tile stays where it is, unwrapped. */
  cut: { i: number; tile: Tile }[];
  /** Stones hit: now cracked, or null once broken (then something falls in). */
  chipped: { i: number; tile: Tile | null }[];
  /** Tasks done (bees and sunbeams set off, brambles cut, stones broken), and the basket slot each counts toward (-1 for none). */
  tasks: { i: number; task: Task; basket: number }[];
  /** Golden apples picked at the bottom of the board (taken off before the fall). */
  picked: { i: number; tile: Tile }[];
  /** Tiles that moved down or dropped in; `from` is the source row (negative = above the board). */
  falls: { i: number; from: number; tile: Tile }[];
}

interface Delivery {
  slot: number;
  basket: Basket;
  reward: Bundle;
}

export interface MoveResult {
  steps: Step[];
  deliveries: Delivery[];
  /** Cells where brambles grew or stones were set after a delivery. */
  sprouted: number[];
  /** Set if the board had to be reshuffled: `shuffle[newIndex] = oldIndex`. */
  shuffle: number[] | null;
  /** What the golden apples picked in this move pay, or null if none was. */
  golden: Bundle | null;
}

export const idx = (x: number, y: number) => y * COLS + x;
export const xy = (i: number) => ({ x: i % COLS, y: Math.floor(i / COLS) });

export function spriteFor(t: Tile): string {
  if (t.stone) return t.stone > 1 ? "or_stone" : "or_stone_cracked";
  if (t.golden) return "or_golden";
  return t.special === "sun" ? "or_sun" : `or_${t.kind}`;
}

/** Brambled tiles and stones stay put: they can't be swapped and don't fall. */
export const fixed = (t: Tile | null | undefined): boolean => !!t && (!!t.bramble || !!t.stone);

export function adjacent(a: number, b: number): boolean {
  const p = xy(a);
  const q = xy(b);
  return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === 1;
}

const matchable = (t: Tile | null | undefined): t is Tile => !!t && t.special !== "sun" && !t.stone && !t.golden;

// ---- The golden apple ----

/** Ramp point (baskets delivered on the old ramp) from which golden apples come: the second stage. */
export const GOLDEN_AT = 3;
/** Chance that a delivered basket shakes a golden apple loose (when none is on the board or due). */
export const GOLDEN_CHANCE = 0.35;

/** What a picked golden apple pays: a good basket's worth of fruit, more at later stages. */
export function goldenPay(s: OrchardState): Bundle {
  return { fruit: Math.round(6 + rampOf(s) / 2) * REWARD_SCALE };
}

/** A sunbeam can't be swapped with the golden apple: there is no kind to clear. */
const sunOnGolden = (a: Tile, b: Tile): boolean => (a.special === "sun" && !!b.golden) || (b.special === "sun" && !!a.golden);

/** Is the golden apple at `i` down? Only brambles and stones (or nothing) lie below it. */
export function goldenDown(tiles: readonly (Tile | null)[], i: number): boolean {
  if (!tiles[i]?.golden) return false;
  const { x, y } = xy(i);
  for (let k = y + 1; k < ROWS; k++) if (!fixed(tiles[idx(x, k)])) return false;
  return true;
}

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

/**
 * The special a group leaves behind, if any, and where. `prefer` are the
 * swapped cells; `avoid` rules out cells (brambled tiles stay, so no special fits there).
 */
export function specialFor(g: Group, prefer: readonly number[] = [], avoid: (i: number) => boolean = () => false): { i: number; special: Special } | null {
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
  const preferred = prefer.find((c) => g.cells.includes(c) && !avoid(c));
  const choices = pool.filter((c) => !avoid(c));
  const i = preferred ?? choices[Math.floor((choices.length - 1) / 2)] ?? g.cells.find((c) => !avoid(c));
  return i === undefined ? null : { i, special };
}

// ---- Board setup and moves ----

/** Kinds join the board in this order: two fruits and two herbs at first. */
const KIND_ORDER: readonly Kind[] = ["apple", "mint", "pear", "chamomile", "plum", "lavender"];

/**
 * Where on the old progress ramp (baskets delivered) each building stage
 * plays: more kinds of produce, then brambles, stones, bigger baskets and tasks.
 */
export const STAGE_AT: readonly number[] = [0, 3, 6, 10, 14];

/** The ramp point the orchard plays at now: its building's stage. */
export const rampOf = (s: OrchardState): number => rampAt(STAGE_AT, s.stage);

/**
 * Kinds in play after `delivered` baskets: 4 at first (lots of easy matches
 * and cascades), 5 from the third basket, all 6 from the sixth.
 */
export function kindsInPlay(delivered: number): readonly Kind[] {
  return KIND_ORDER.slice(0, delivered < 2 ? 4 : delivered < 5 ? 5 : 6);
}

function randomKind(s: OrchardState): Kind {
  return pick(s, kindsInPlay(rampOf(s)));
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
      tiles.push({ kind: pick(s, kindsInPlay(rampOf(s)).filter((k) => !banned.has(k))) });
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
      if (j < 0 || fixed(t[i]) || fixed(t[j]) || sunOnGolden(t[i]!, t[j]!)) continue;
      if (t[i]!.special === "sun" || t[j]!.special === "sun") return [i, j];
      if (t[i]!.kind === t[j]!.kind && matchable(t[i]) && matchable(t[j])) continue;
      [t[i], t[j]] = [t[j]!, t[i]!];
      const ok = linesAt(t, i) || linesAt(t, j);
      [t[i], t[j]] = [t[j]!, t[i]!];
      if (ok) return [i, j];
    }
  }
  return null;
}

export function newOrchard(seed: number, stage = 1): OrchardState {
  const s: OrchardState = { tiles: [], baskets: [], nextBasketId: 1, delivered: 0, stage, focus: 0, rngState: seed };
  s.tiles = newBoard(s);
  sprout(s);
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
 * `fired` have already gone off (a swapped sunbeam). Brambles hit are cut
 * (into `cut`) and stones hit are chipped (into `chip`) instead of cleared.
 * Returns removed cells.
 */
function blast(tiles: (Tile | null)[], seeds: number[], fired: Set<number>, effects: Effect[], cut: Set<number>, chip: Set<number>): Map<number, Tile> {
  const cleared = new Map<number, Tile>();
  const queue = [...seeds];
  while (queue.length) {
    const i = queue.shift()!;
    const t = tiles[i];
    if (!t || cleared.has(i)) continue;
    if (t.bramble) {
      cut.add(i);
      continue;
    }
    if (t.stone) {
      chip.add(i);
      continue;
    }
    // Bees and sunbeams pass over the golden apple.
    if (t.golden) continue;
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

/** Let tiles fall and fill the gaps from the top. Falling tiles slip past brambled tiles and stones. */
function gravity(s: OrchardState, tiles: (Tile | null)[]): Step["falls"] {
  const falls: Step["falls"] = [];
  for (let x = 0; x < COLS; x++) {
    // Cells open to falling tiles, and the tiles that can move, both bottom first.
    const slots: number[] = [];
    const movers: { y: number; t: Tile }[] = [];
    for (let y = ROWS - 1; y >= 0; y--) {
      const t = tiles[idx(x, y)];
      if (fixed(t)) continue;
      slots.push(y);
      if (t) movers.push({ y, t });
    }
    slots.forEach((y, k) => {
      const m = movers[k];
      if (m) {
        if (m.y === y) return;
        tiles[idx(x, y)] = m.t;
        falls.push({ i: idx(x, y), from: m.y, tile: m.t });
      } else {
        // A golden apple that is due drops in with the first new produce (never straight to the bottom).
        const golden = s.goldenDue && k > 0;
        if (golden) delete s.goldenDue;
        const t: Tile = golden ? { kind: "apple", golden: true } : { kind: randomKind(s) };
        tiles[idx(x, y)] = t;
        falls.push({ i: idx(x, y), from: -(k - movers.length + 1), tile: t });
      }
    });
  }
  return falls;
}

const neighbours = (i: number): number[] => {
  const { x, y } = xy(i);
  return [x > 0 ? i - 1 : -1, x < COLS - 1 ? i + 1 : -1, y > 0 ? i - COLS : -1, y < ROWS - 1 ? i + COLS : -1].filter((j) => j >= 0);
};

/** Basket slots in the order they are filled: the focused one first, then left to right. */
export function fillOrder(s: OrchardState): number[] {
  const order = s.baskets.map((_, slot) => slot);
  const f = order.indexOf(s.focus);
  if (f > 0) order.unshift(...order.splice(f, 1));
  return order;
}

/** Credit a cleared tile or a task to the first basket (focused one first) still wanting it. */
function collect(s: OrchardState, kind: Goal): number {
  for (const slot of fillOrder(s)) {
    const w = s.baskets[slot]!.wants.find((w) => w.kind === kind && w.have < w.n);
    if (w) {
      w.have++;
      return slot;
    }
  }
  return -1;
}

function basketFull(b: Basket): boolean {
  return b.wants.every((w) => w.have >= w.n);
}

/** Clear matches (and `seeds`) until the board settles, then deliver and unstick. */
function resolve(s: OrchardState, seeds: number[], fired: Set<number>, prefer: number[], firstEffects: Effect[] = []): MoveResult {
  const steps: Step[] = [];
  const tiles: (Tile | null)[] = s.tiles;
  let golden: Bundle | null = null;
  for (let round = 0; round < 100; round++) {
    const groups = findGroups(tiles);
    const down = tiles.flatMap((_, i) => (goldenDown(tiles, i) ? [i] : []));
    if (!groups.length && !seeds.length && !down.length) break;
    const created: Step["created"] = [];
    const all = [...seeds];
    const cutSet = new Set<number>();
    const chipSet = new Set<number>();
    for (const g of groups) {
      all.push(...g.cells);
      const sp = specialFor(g, prefer, (c) => !!tiles[c]?.bramble);
      if (sp) created.push({ i: sp.i, tile: { kind: g.kind, special: sp.special } });
      // A match knocks on the stones beside it.
      for (const c of g.cells) for (const n of neighbours(c)) if (tiles[n]?.stone) chipSet.add(n);
    }
    const effects: Effect[] = round === 0 ? [...firstEffects] : [];
    const removed = blast(tiles, all, fired, effects, cutSet, chipSet);
    for (const i of removed.keys()) tiles[i] = null;
    const cut = [...cutSet].map((i) => {
      const tile: Tile = { kind: tiles[i]!.kind };
      tiles[i] = tile;
      return { i, tile };
    });
    const chipped = [...chipSet].map((i) => {
      const left = tiles[i]!.stone! - 1;
      const tile: Tile | null = left > 0 ? { kind: tiles[i]!.kind, stone: left } : null;
      tiles[i] = tile;
      return { i, tile };
    });
    for (const c of created) tiles[c.i] = c.tile;
    const picked = down.map((i) => ({ i, tile: tiles[i]! }));
    for (const p of picked) {
      tiles[p.i] = null;
      s.golden = (s.golden ?? 0) + 1;
      addBundle((golden ??= {}), goldenPay(s));
    }
    const cleared = [...removed].map(([i, tile]) => ({ i, tile, basket: tile.special === "sun" ? -1 : collect(s, tile.kind) }));
    const done: { i: number; task: Task }[] = [
      ...effects.map((e) => ({ i: e.at, task: e.type === "sun" ? ("sun" as const) : ("bee" as const) })),
      ...cut.map((c) => ({ i: c.i, task: "bramble" as const })),
      ...chipped.filter((c) => !c.tile).map((c) => ({ i: c.i, task: "stone" as const })),
    ];
    const tasks = done.map((d) => ({ ...d, basket: collect(s, d.task) }));
    steps.push({ cleared, effects, created, cut, chipped, tasks, picked, falls: gravity(s, tiles) });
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
  // A delivery may shake a golden apple loose from the treetops.
  if (deliveries.length && rampOf(s) >= GOLDEN_AT && !s.goldenDue && !s.tiles.some((t) => t.golden) && nextRandom(s) < GOLDEN_CHANCE) s.goldenDue = true;
  // Obstacles grow back after a delivery, and while a basket still asks for them.
  const wanted = s.baskets.some((b) => b.wants.some((w) => (w.kind === "bramble" || w.kind === "stone") && w.have < w.n));
  // Unstick first: sprouting never takes away the last move, so it needs one to keep.
  const shuffle = findMove(s.tiles) ? null : reshuffle(s);
  const sprouted = deliveries.length || wanted ? sprout(s) : [];
  return { steps, deliveries, sprouted, shuffle, golden };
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
  if (fixed(ta) || fixed(tb) || sunOnGolden(ta, tb)) return null;
  [t[a], t[b]] = [tb, ta];
  if (ta.special === "sun" || tb.special === "sun") {
    // Sunbeam: clears every tile of the other tile's kind (or everything, for two suns).
    const sunAt = ta.special === "sun" ? b : a;
    const other = ta.special === "sun" ? tb : ta;
    const both = other.special === "sun";
    const target: Kind | "all" = both ? "all" : other.kind;
    const cells = t.flatMap((u, j) => (j !== sunAt && (both ? !u.golden : matchable(u) && u.kind === target) ? [j] : []));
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

/**
 * Shuffle until the board has no lines but a move. Brambled tiles, stones and
 * the golden apple stay where they are. Returns `perm[newIndex] = oldIndex`.
 */
export function reshuffle(s: OrchardState): number[] {
  const old = [...s.tiles];
  const free = old.flatMap((t, i) => (fixed(t) || t.golden ? [] : [i]));
  for (let attempt = 0; attempt < 200; attempt++) {
    const perm = old.map((_, i) => i);
    const mixed = [...free];
    for (let k = mixed.length - 1; k > 0; k--) {
      const j = randInt(s, 0, k);
      [mixed[k], mixed[j]] = [mixed[j]!, mixed[k]!];
    }
    free.forEach((i, k) => (perm[i] = mixed[k]!));
    const tiles = perm.map((p) => old[p]!);
    if (findRuns(tiles).length === 0 && findMove(tiles)) {
      s.tiles = tiles;
      return perm;
    }
  }
  // Hopeless mix (very unlikely): fresh produce around the same obstacles, or without them if even that is stuck.
  const fresh = newBoard(s);
  const kept = fresh.map((t, i) => (old[i]!.stone || old[i]!.golden ? old[i]! : old[i]!.bramble ? { ...t, bramble: true as const } : t));
  s.tiles = findMove(kept) ? kept : fresh;
  return old.map((_, i) => i);
}

// ---- Obstacles ----

/** Brambles and stones the board keeps topped up to, by baskets delivered. */
export function obstaclesFor(delivered: number): { brambles: number; stones: number } {
  if (delivered < 4) return { brambles: 0, stones: 0 };
  if (delivered < 5) return { brambles: 2, stones: 0 };
  if (delivered < 7) return { brambles: 3, stones: 0 };
  if (delivered < 10) return { brambles: 4, stones: 2 };
  if (delivered < 14) return { brambles: 5, stones: 3 };
  return { brambles: 6, stones: 4 };
}

/** Is `i` below the golden apple in its column? */
function belowGolden(tiles: readonly Tile[], i: number): boolean {
  const { x, y } = xy(i);
  for (let k = 0; k < y; k++) if (tiles[idx(x, k)]!.golden) return true;
  return false;
}

/**
 * Grow brambles over plain produce and set stones in place of it until the
 * board has as many as `obstaclesFor` asks, never taking away the last move
 * and never below the golden apple.
 * Returns the cells that changed.
 */
export function sprout(s: OrchardState): number[] {
  const want = obstaclesFor(rampOf(s));
  let brambles = want.brambles - s.tiles.filter((t) => t.bramble).length;
  let stones = want.stones - s.tiles.filter((t) => t.stone).length;
  const out: number[] = [];
  for (let tries = 0; tries < 60 && (brambles > 0 || stones > 0); tries++) {
    const i = randInt(s, 0, s.tiles.length - 1);
    const t = s.tiles[i]!;
    if (t.special || t.golden || fixed(t)) continue;
    // Nothing grows under the golden apple: it would be picked without a move.
    if (belowGolden(s.tiles, i)) continue;
    const stone = stones > 0 && (brambles <= 0 || nextRandom(s) < 0.5);
    s.tiles[i] = stone ? { kind: t.kind, stone: 2 } : { kind: t.kind, bramble: true };
    if (!findMove(s.tiles)) {
      s.tiles[i] = t;
      continue;
    }
    out.push(i);
    if (stone) stones--;
    else brambles--;
  }
  return out;
}

// ---- Baskets ----

/**
 * Total produce a new basket asks for: starts small and grows quickly with
 * baskets delivered (10, 14, 18, ... up to 48 by the tenth basket).
 * A move clears about 4.3 tiles, so each kind comes in at about 0.7 per move:
 * a basket stays up for roughly 15-30 moves while the others fill alongside.
 */
function basketSize(delivered: number): number {
  return 10 + Math.min(38, delivered * 4);
}

/** Fruit/herbs paid for a basket of `total` produce: 15 to 60. */
function basketValue(total: number): number {
  return Math.max(3, Math.min(12, Math.round(total / 4))) * REWARD_SCALE;
}

/** A task a basket might ask for at the orchard's stage, or null. Obstacle tasks never ask for more than the board holds. */
function pickTask(s: OrchardState): Want | null {
  const d = rampOf(s);
  if (d < 3 || nextRandom(s) >= 0.5) return null;
  const obs = obstaclesFor(d);
  const options: Task[] = ["bee"];
  if (d >= 6) options.push("sun");
  if (obs.brambles >= 2) options.push("bramble");
  if (obs.stones >= 1) options.push("stone");
  const task = pick(s, options);
  const n = task === "bee" ? randInt(s, 1, d >= 10 ? 3 : 2)
    : task === "sun" ? randInt(s, 1, d >= 12 ? 2 : 1)
    : task === "bramble" ? randInt(s, 2, obs.brambles)
    : randInt(s, 1, obs.stones);
  return { kind: task, n, have: 0 };
}

export function makeBasket(s: OrchardState): Basket {
  const d = rampOf(s);
  let total = basketSize(d) + randInt(s, -1, 2);
  let count = 1;
  if (d >= 1 && nextRandom(s) < 0.7) count = 2;
  if (d >= 3 && nextRandom(s) < 0.4) count = 3;
  // A task takes the place of some produce (and of one kind, if there were three).
  const task = pickTask(s);
  if (task) {
    total = Math.max(4, total - task.n * TASK_DEFS[task.kind as Task].worth);
    count = Math.max(1, Math.min(count, 2, Math.floor(total / 4)));
  }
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

  if (task) wants.push(task);

  // Tasks count at their worth and pay half fruit, half herbs.
  const worth = (w: Want) => (isTask(w.kind) ? TASK_DEFS[w.kind].worth * w.n : w.n);
  const sum = wants.reduce((a, w) => a + worth(w), 0);
  const fruitN = wants.reduce((a, w) => a + (isTask(w.kind) ? worth(w) / 2 : KIND_DEFS[w.kind].resource === "fruit" ? w.n : 0), 0);
  const value = basketValue(sum);
  const fruit = Math.round((value * fruitN) / sum);
  const reward: Bundle = {};
  addBundle(reward, { fruit, herbs: value - fruit });
  if (nextRandom(s) < 0.35) addBundle(reward, { [pick(s, TRICKLE)]: (sum >= 24 ? 2 : 1) * REWARD_SCALE });

  const busy = new Set(s.baskets.map((b) => b.patron));
  const free = PATRONS.filter((p) => !busy.has(p));
  return { id: s.nextBasketId++, patron: pick(s, free.length ? free : PATRONS), wants, reward };
}

// ---- Validation of saved data ----

function isKind(v: unknown): v is Kind {
  return typeof v === "string" && (KINDS as readonly string[]).includes(v);
}

function isGoal(v: unknown): v is Goal {
  return isKind(v) || (typeof v === "string" && (TASKS as readonly string[]).includes(v));
}

function parseTile(v: unknown): Tile | null {
  if (typeof v !== "object" || v === null) return null;
  const t = v as Record<string, unknown>;
  if (!isKind(t.kind)) return null;
  if (t.stone === 1 || t.stone === 2) return { kind: t.kind, stone: t.stone };
  if (t.golden === true) return { kind: t.kind, golden: true };
  if (t.special === "row" || t.special === "col" || t.special === "sun") return { kind: t.kind, special: t.special };
  return t.bramble === true ? { kind: t.kind, bramble: true } : { kind: t.kind };
}

function parseBasket(v: unknown): Basket | null {
  if (typeof v !== "object" || v === null) return null;
  const b = v as Record<string, unknown>;
  if (typeof b.id !== "number" || typeof b.patron !== "string" || !Array.isArray(b.wants) || b.wants.length < 1 || b.wants.length > 3) return null;
  if (typeof b.reward !== "object" || b.reward === null) return null;
  const wants: Want[] = [];
  for (const w of b.wants as unknown[]) {
    const r = w as Record<string, unknown> | null;
    if (!r || !isGoal(r.kind) || typeof r.n !== "number" || !Number.isFinite(r.n) || r.n < 1 || r.n > 99) return null;
    const n = Math.floor(r.n);
    const have = typeof r.have === "number" && Number.isFinite(r.have) ? Math.max(0, Math.min(n, Math.floor(r.have))) : 0;
    wants.push({ kind: r.kind, n, have });
  }
  return { id: b.id, patron: b.patron.slice(0, 12), wants, reward: parseBundle(b.reward) };
}

/**
 * Restore saved orchard state, or null if it is unusable. A board that is
 * stuck or has lines is reshuffled; baskets that have to be filled up again
 * are made for `stage`.
 */
export function parseOrchard(raw: unknown, stage = 1): OrchardState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.tiles) || r.tiles.length !== COLS * ROWS || !Array.isArray(r.baskets)) return null;
  const tiles = r.tiles.map(parseTile);
  if (tiles.some((t) => t === null)) return null;
  const s: OrchardState = {
    tiles: tiles as Tile[],
    baskets: [],
    nextBasketId: typeof r.nextBasketId === "number" && Number.isFinite(r.nextBasketId) ? r.nextBasketId : 1,
    delivered: countOf(r, "delivered"),
    stage,
    focus: typeof r.focus === "number" && r.focus >= 0 && r.focus < BASKET_SLOTS ? Math.floor(r.focus) : 0,
    rngState: typeof r.rngState === "number" ? r.rngState | 0 : 1,
  };
  if (r.goldenDue === true) s.goldenDue = true;
  if (countOf(r, "golden") > 0) s.golden = countOf(r, "golden");
  // Only one golden apple at a time (an edited save might hold more).
  let seen = false;
  s.tiles = s.tiles.map((t) => (t.golden ? (seen ? { kind: t.kind } : ((seen = true), t)) : t));
  for (const b of r.baskets.slice(0, BASKET_SLOTS)) {
    const basket = parseBasket(b);
    if (basket && !basketFull(basket)) s.baskets.push(basket);
  }
  while (s.baskets.length < BASKET_SLOTS) s.baskets.push(makeBasket(s));
  if (findRuns(s.tiles).length > 0 || !findMove(s.tiles)) reshuffle(s);
  return s;
}
