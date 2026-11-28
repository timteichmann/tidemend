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
 */
import { addBundle } from "../../core/economy";
import { RESOURCE_IDS, type Bundle, type ResourceId } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";

export const COLS = 7;
export const ROWS = 8;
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
export const xy = (i: number) => ({ x: i % COLS, y: Math.floor(i / COLS) });

export function newWorkshop(seed: number): WorkshopState {
  const s: WorkshopState = { cells: new Array<Cell>(COLS * ROWS).fill(null), orders: [], nextOrderId: 1, delivered: 0, rngState: seed };
  s.cells[idx(1, ROWS - 1)] = { kind: "gen", chain: "wood" };
  s.cells[idx(3, ROWS - 1)] = { kind: "gen", chain: "iron" };
  s.cells[idx(5, ROWS - 1)] = { kind: "gen", chain: "cloth" };
  // A gentle head start: a ready pair to merge right away.
  s.cells[idx(2, 4)] = { kind: "item", chain: "wood", level: 1 };
  s.cells[idx(4, 4)] = { kind: "item", chain: "wood", level: 1 };
  while (s.orders.length < ORDER_SLOTS) s.orders.push(makeOrder(s));
  return s;
}

/** Nearest empty cell to `from` (by distance, then reading order), or null if the board is full. */
export function nearestEmpty(s: WorkshopState, from: number): number | null {
  const o = xy(from);
  let best: number | null = null;
  let bestD = Infinity;
  s.cells.forEach((c, i) => {
    if (c) return;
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
  if (from === to) return "none";
  const a = s.cells[from] ?? null;
  const b = s.cells[to] ?? null;
  if (!a) return "none";
  if (canMerge(a, b)) {
    s.cells[to] = { kind: "item", chain: a.chain, level: (a as Item).level + 1 };
    s.cells[from] = null;
    return "merge";
  }
  s.cells[to] = a;
  s.cells[from] = b;
  return b ? "swap" : "move";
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
  const top = Math.min(MAX_LEVEL, 2 + Math.floor(s.delivered / 3));
  const low = Math.max(2, top - 2);
  const count = s.delivered >= 2 && nextRandom(s) < 0.35 ? 2 : 1;
  const wants: Want[] = [];
  for (let n = 0; n < count; n++) wants.push({ chain: pick(s, CHAINS), level: randInt(s, low, top) });

  const reward: Bundle = {};
  let best = 0;
  for (const w of wants) {
    addBundle(reward, { [CHAIN_DEFS[w.chain].resource]: itemValue(w.level) });
    best = Math.max(best, w.level);
  }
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
  if (!Array.isArray(r.cells) || r.cells.length !== COLS * ROWS || !Array.isArray(r.orders)) return null;
  const s: WorkshopState = {
    cells: r.cells.map(parseCell),
    orders: [],
    nextOrderId: typeof r.nextOrderId === "number" ? r.nextOrderId : 1,
    delivered: typeof r.delivered === "number" ? r.delivered : 0,
    rngState: typeof r.rngState === "number" ? r.rngState | 0 : 1,
  };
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
