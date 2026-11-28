// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Workshop (Merge 2) rules, free of any rendering so they can be tested.
 *
 * The board holds items from three chains (wood, iron, cloth) and one
 * generator per chain. Tapping a generator drops a starter item into the
 * nearest free cell. Dropping an item onto an identical one merges them into
 * the next level. Townsfolk post requests for specific items; delivering them
 * pays out resources. There are no timers or energy: free board space is the
 * only constraint, and the crate lets you clear items at any time.
 *
 * A new board starts partly under dust sheets. Nothing can be put on a dusty
 * cell; merging next to one pulls the sheet off (sometimes revealing a small
 * find), so space is earned as you play.
 */
import { addBundle } from "../../core/economy";
import { RESOURCE_IDS, type Bundle, type ResourceId } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";

export const COLS = 6;
export const ROWS = 7;
/** Board size before the board shrank; old saves are moved over. */
const OLD_COLS = 7;
const OLD_ROWS = 8;
/** Chance that pulling off a dust sheet reveals an item. */
export const FIND_CHANCE = 0.3;
export const MAX_LEVEL = 6;
export const ORDER_SLOTS = 3;

export const CHAINS = ["wood", "iron", "cloth"] as const;
export type ChainId = (typeof CHAINS)[number];

export interface ChainDef {
  name: string;
  resource: ResourceId;
  generator: string;
  items: readonly string[];
}

export const CHAIN_DEFS: Record<ChainId, ChainDef> = {
  wood: { name: "Wood", resource: "timber", generator: "Woodpile", items: ["Twig", "Driftwood", "Plank", "Plank Stack", "Oar", "Dinghy"] },
  iron: { name: "Iron", resource: "iron", generator: "Scrap Bucket", items: ["Scrap", "Nail", "Hinge", "Hook", "Lantern", "Ship Bell"] },
  cloth: { name: "Cloth", resource: "cloth", generator: "Mending Basket", items: ["Wool Tuft", "Yarn", "Swatch", "Canvas Roll", "Pennant", "Sail"] },
};

/** Townsfolk who post requests. */
export const PATRONS = ["Bram", "Nell", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth"] as const;

/** Off-trade resources that the workshop yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["fruit", "herbs", "tincture", "goods"];

export interface Item {
  kind: "item";
  chain: ChainId;
  level: number;
}
export interface Generator {
  kind: "gen";
  chain: ChainId;
}
export type Cell = Item | Generator | null;

export interface Want {
  chain: ChainId;
  level: number;
}

export interface Order {
  id: number;
  patron: string;
  wants: Want[];
  reward: Bundle;
}

export interface WorkshopState extends RngState {
  cells: Cell[];
  /** Cells still under a dust sheet. */
  dust: boolean[];
  orders: Order[];
  nextOrderId: number;
  delivered: number;
}

export function itemName(chain: ChainId, level: number): string {
  return CHAIN_DEFS[chain].items[level - 1] ?? "?";
}

export function spriteFor(c: Item | Generator): string {
  return c.kind === "gen" ? `ws_gen_${c.chain}` : `ws_${c.chain}_${c.level}`;
}

/** Resource value of a finished item; grows roughly like merge cost (2^level). */
export function itemValue(level: number): number {
  return [0, 0, 1, 2, 4, 7, 12][level] ?? 0;
}

export const idx = (x: number, y: number) => y * COLS + x;
/** Where the Woodpile, Scrap Bucket and Mending Basket stand. */
const GEN_SPOTS: [number, number][] = [[1, ROWS - 1], [3, ROWS - 1], [5, ROWS - 1]];
export const xy = (i: number) => ({ x: i % COLS, y: Math.floor(i / COLS) });

export function newWorkshop(seed: number): WorkshopState {
  const s: WorkshopState = {
    cells: new Array<Cell>(COLS * ROWS).fill(null),
    dust: new Array<boolean>(COLS * ROWS).fill(false),
    orders: [], nextOrderId: 1, delivered: 0, rngState: seed,
  };
  GEN_SPOTS.forEach(([x, y], k) => (s.cells[idx(x, y)] = { kind: "gen", chain: CHAINS[k]! }));
  // The top three rows and the outer cells below them start dusty.
  for (let i = 0; i < COLS * ROWS; i++) {
    const { x, y } = xy(i);
    s.dust[i] = y < 3 || (y === 3 && (x === 0 || x === COLS - 1));
  }
  // A ready pair right under the dust: merging it shows how sheets come off.
  s.cells[idx(2, 3)] = { kind: "item", chain: "wood", level: 1 };
  s.cells[idx(3, 3)] = { kind: "item", chain: "wood", level: 1 };
  while (s.orders.length < ORDER_SLOTS) s.orders.push(makeOrder(s));
  return s;
}

/** Nearest empty cell to `from` (by distance, then reading order), or null if the board is full. */
export function nearestEmpty(s: WorkshopState, from: number): number | null {
  const o = xy(from);
  let best: number | null = null;
  let bestD = Infinity;
  s.cells.forEach((c, i) => {
    if (c || s.dust[i]) return;
    const p = xy(i);
    const d = (p.x - o.x) ** 2 + (p.y - o.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Tap on a generator. Returns the index of the new item, or null if the board is full. */
export function spawnFrom(s: WorkshopState, genIdx: number): number | null {
  const g = s.cells[genIdx];
  if (!g || g.kind !== "gen") return null;
  const at = nearestEmpty(s, genIdx);
  if (at === null) return null;
  s.cells[at] = { kind: "item", chain: g.chain, level: nextRandom(s) < 0.15 ? 2 : 1 };
  return at;
}

export function canMerge(a: Cell, b: Cell): boolean {
  return !!a && !!b && a.kind === "item" && b.kind === "item" && a.chain === b.chain && a.level === b.level && a.level < MAX_LEVEL;
}

export type DropResult = "merge" | "move" | "swap" | "none";

/** Drag `from` onto `to`. */
export function drop(s: WorkshopState, from: number, to: number): DropResult {
  if (from === to || s.dust[to] || s.dust[from]) return "none";
  const a = s.cells[from] ?? null;
  const b = s.cells[to] ?? null;
  if (!a) return "none";
  if (canMerge(a, b)) {
    s.cells[to] = { kind: "item", chain: a.chain, level: (a as Item).level + 1 };
    s.cells[from] = null;
    uncoverAround(s, to);
    return "merge";
  }
  s.cells[to] = a;
  s.cells[from] = b;
  return b ? "swap" : "move";
}

/** Orthogonal neighbours of cell `i`. */
export function neighbours(i: number): number[] {
  const { x, y } = xy(i);
  return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([a, b]) => a! >= 0 && b! >= 0 && a! < COLS && b! < ROWS).map(([a, b]) => idx(a!, b!));
}

/** Pull the dust sheets off the cells next to `i`; returns the uncovered cells. Some hide a small find. */
export function uncoverAround(s: WorkshopState, i: number): number[] {
  const out: number[] = [];
  for (const n of neighbours(i)) {
    if (!s.dust[n]) continue;
    s.dust[n] = false;
    out.push(n);
    if (nextRandom(s) < FIND_CHANCE) s.cells[n] = { kind: "item", chain: pick(s, CHAINS), level: randInt(s, 1, 3) };
  }
  return out;
}

/** Two cells holding identical, mergeable items (for hints), or null. */
export function findMergePair(s: WorkshopState): [number, number] | null {
  const seen = new Map<string, number>();
  for (let i = 0; i < s.cells.length; i++) {
    const c = s.cells[i];
    if (!c || c.kind !== "item" || c.level >= MAX_LEVEL) continue;
    const key = `${c.chain}${c.level}`;
    const j = seen.get(key);
    if (j !== undefined) return [j, i];
    seen.set(key, i);
  }
  return null;
}

/** Board cells that would satisfy the order, or null if something is missing. */
export function findOrderItems(s: WorkshopState, order: Order): number[] | null {
  const used = new Set<number>();
  for (const w of order.wants) {
    const i = s.cells.findIndex((c, i) => !used.has(i) && c?.kind === "item" && c.chain === w.chain && c.level === w.level);
    if (i < 0) return null;
    used.add(i);
  }
  return [...used];
}

export function makeOrder(s: WorkshopState): Order {
  // Levels climb one step every two orders, starting at 3.
  const top = Math.min(MAX_LEVEL, 3 + Math.floor(s.delivered / 2));
  const low = Math.max(2, top - 2);
  const r = nextRandom(s);
  const count = s.delivered >= 4 && r < 0.25 ? 3 : s.delivered >= 1 && r < 0.55 ? 2 : 1;
  const wants: Want[] = [];
  for (let n = 0; n < count; n++) wants.push({ chain: pick(s, CHAINS), level: randInt(s, low, top) });
  wants.sort((a, b) => b.level - a.level);

  const reward: Bundle = {};
  let best = 0;
  for (const w of wants) {
    addBundle(reward, { [CHAIN_DEFS[w.chain].resource]: itemValue(w.level) });
    best = Math.max(best, w.level);
  }
  // Bigger orders pay a little extra on top of the items' value.
  if (count > 1) addBundle(reward, { [CHAIN_DEFS[wants[0]!.chain].resource]: count - 1 });
  if (nextRandom(s) < 0.35) addBundle(reward, { [pick(s, TRICKLE)]: best >= 5 ? 2 : 1 });

  const busy = new Set(s.orders.map((o) => o.patron));
  const free = PATRONS.filter((p) => !busy.has(p));
  return { id: s.nextOrderId++, patron: pick(s, free.length ? free : PATRONS), wants, reward };
}

/** Deliver order `slot`. Removes the items, replaces the order, and returns the reward. */
export function deliver(s: WorkshopState, slot: number): Bundle | null {
  const order = s.orders[slot];
  if (!order) return null;
  const cells = findOrderItems(s, order);
  if (!cells) return null;
  for (const i of cells) s.cells[i] = null;
  s.delivered++;
  s.orders[slot] = makeOrder(s);
  return order.reward;
}

/** Put an item in the crate: frees the cell and refunds half its value. */
export function packItem(s: WorkshopState, i: number): Bundle | null {
  const c = s.cells[i];
  if (!c || c.kind !== "item") return null;
  s.cells[i] = null;
  const n = Math.floor(itemValue(c.level) / 2);
  return n > 0 ? { [CHAIN_DEFS[c.chain].resource]: n } : {};
}

// ---- Validation of saved data ----

/**
 * Move a board from the old 7x8 layout onto the current one: generators go to
 * their spots, then items, highest level first, fill the free cells. Items
 * that don't fit are dropped (the lowest levels).
 */
function migrateBoard(old: Cell[]): Cell[] {
  const cells = new Array<Cell>(COLS * ROWS).fill(null);
  GEN_SPOTS.forEach(([x, y], k) => (cells[idx(x, y)] = { kind: "gen", chain: CHAINS[k]! }));
  const items = old.filter((c): c is Item => c?.kind === "item").sort((a, b) => b.level - a.level);
  let k = 0;
  for (let i = 0; i < cells.length && k < items.length; i++) if (!cells[i]) cells[i] = items[k++]!;
  return cells;
}

function isChain(v: unknown): v is ChainId {
  return typeof v === "string" && (CHAINS as readonly string[]).includes(v);
}

function parseCell(v: unknown): Cell {
  if (typeof v !== "object" || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!isChain(c.chain)) return null;
  if (c.kind === "gen") return { kind: "gen", chain: c.chain };
  if (c.kind === "item" && typeof c.level === "number" && c.level >= 1 && c.level <= MAX_LEVEL) {
    return { kind: "item", chain: c.chain, level: Math.floor(c.level) };
  }
  return null;
}

function parseReward(v: object): Bundle {
  const out: Bundle = {};
  for (const id of RESOURCE_IDS) {
    const n = (v as Record<string, unknown>)[id];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) out[id] = Math.min(99, Math.floor(n));
  }
  return out;
}

/** Restore saved workshop state, or null if it is unusable. Missing generators are put back. */
export function parseWorkshop(raw: unknown): WorkshopState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.cells) || !Array.isArray(r.orders)) return null;
  let cells: Cell[];
  let dust: boolean[];
  if (r.cells.length === COLS * ROWS) {
    cells = r.cells.map(parseCell);
    dust = Array.isArray(r.dust) && r.dust.length === COLS * ROWS ? r.dust.map((d) => d === true) : new Array<boolean>(COLS * ROWS).fill(false);
  } else if (r.cells.length === OLD_COLS * OLD_ROWS) {
    cells = migrateBoard(r.cells.map(parseCell));
    dust = new Array<boolean>(COLS * ROWS).fill(false);
  } else {
    return null;
  }
  const s: WorkshopState = {
    cells,
    dust,
    orders: [],
    nextOrderId: typeof r.nextOrderId === "number" ? r.nextOrderId : 1,
    delivered: typeof r.delivered === "number" ? r.delivered : 0,
    rngState: typeof r.rngState === "number" ? r.rngState | 0 : 1,
  };
  s.cells.forEach((c, i) => {
    if (c && s.dust[i]) s.dust[i] = false; // nothing may hide under dust
  });
  for (const chain of CHAINS) {
    if (!s.cells.some((c) => c?.kind === "gen" && c.chain === chain)) {
      const at = nearestEmpty(s, idx(3, ROWS - 1));
      if (at !== null) s.cells[at] = { kind: "gen", chain };
    }
  }
  for (const o of r.orders.slice(0, ORDER_SLOTS)) {
    const ord = o as Partial<Order>;
    if (typeof ord.id === "number" && typeof ord.patron === "string" && Array.isArray(ord.wants) && ord.wants.length > 0 &&
      ord.wants.every((w) => isChain(w?.chain) && typeof w.level === "number" && w.level >= 1 && w.level <= MAX_LEVEL) &&
      typeof ord.reward === "object" && ord.reward !== null) {
      s.orders.push({ id: ord.id, patron: ord.patron, wants: ord.wants.map((w) => ({ chain: w.chain, level: w.level })), reward: parseReward(ord.reward) });
    }
  }
  while (s.orders.length < ORDER_SLOTS) s.orders.push(makeOrder(s));
  return s;
}
