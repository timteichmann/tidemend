// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Workshop (Merge 2) rules, free of any rendering so they can be tested.
 *
 * The board holds items from several chains and one generator per chain.
 * Three generators (wood, iron, cloth) are there from the start; three more
 * (carving, brass, rope) join once enough orders have been delivered. Tapping a
 * generator drops a starter item into the nearest free cell, and now and then
 * a rare beach find instead. Dropping an item onto an identical one merges
 * them into the next level. Townsfolk post requests for specific items;
 * delivering them pays out resources. Beach finds are never ordered: packing
 * them into the crate pays a haul that more than doubles with every level.
 * There are no timers or energy: free board space is the only constraint, and
 * the crate lets you clear items at any time.
 *
 * A new board starts partly under dust sheets. Nothing can be put on a dusty
 * cell; merging next to one pulls the sheet off (sometimes revealing a small
 * find), so space is earned as you play.
 *
 * After the first few orders the tide starts washing flotsam crates onto the
 * board: now and then a generator tap brings one to a random free cell. A
 * crate can't be moved, merged or packed; merging next to it knocks it open.
 * Later crates come iron-banded and take two knocks. Most hold salvage: a
 * chain of its own that only crates give (banded ones always, and better).
 * Now and then an order asks for a piece of salvage, so it is worth keeping.
 *
 * Later still, barnacles crust onto small items now and then. A barnacled
 * item is stuck: it can't be moved, delivered or packed until a twin is
 * dropped onto it, and the merge scrapes it clean.
 */
import { msg, t } from "../../engine/i18n";
import { addBundle } from "../../core/economy";
import { type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";

export const COLS = 6;
export const ROWS = 7;
/** Board size before the board shrank; old saves are moved over. */
const OLD_COLS = 7;
const OLD_ROWS = 8;
/** Chance that pulling off a dust sheet reveals an item. */
export const FIND_CHANCE = 0.3;
/** Chance that a generator drops a beach find instead of its own item (about one in twenty). */
export const RARE_CHANCE = 0.05;
/** Levels of the generator chains. */
export const MAX_LEVEL = 8;
export const ORDER_SLOTS = 3;

/** Chains with a generator, in the order they are unlocked. */
export const CHAINS = ["wood", "iron", "cloth", "carving", "brass", "rope"] as const;
type GenChainId = (typeof CHAINS)[number];
/** The rare chain: dropped now and then by any generator, never ordered. */
export const RARE = "beach";
/** The salvage chain: only found in broken crates; now and then ordered. */
export const SALVAGE = "salvage";
export type ChainId = GenChainId | typeof RARE | typeof SALVAGE;
export const ALL_CHAINS: readonly ChainId[] = [...CHAINS, RARE, SALVAGE];

interface ChainDef {
  name: string;
  /** What orders for this chain pay (generator chains only). */
  resource: ResourceId | null;
  generator: string | null;
  /** Orders delivered before the generator joins the board. */
  unlockAt: number;
  items: readonly string[];
}

export const CHAIN_DEFS: Record<ChainId, ChainDef> = {
  wood: { name: msg("Wood"), resource: "timber", generator: msg("Woodpile"), unlockAt: 0, items: [msg("Twig"), msg("Driftwood"), msg("Plank"), msg("Plank Stack"), msg("Stool"), msg("Barrel"), msg("Wheelbarrow"), msg("Sailboat")] },
  iron: { name: msg("Iron"), resource: "iron", generator: msg("Scrap Bucket"), unlockAt: 0, items: [msg("Scrap"), msg("Nail"), msg("Hinge"), msg("Hook"), msg("Lantern"), msg("Ship Bell"), msg("Anchor"), msg("Stove")] },
  cloth: { name: msg("Cloth"), resource: "cloth", generator: msg("Mending Basket"), unlockAt: 0, items: [msg("Wool Tuft"), msg("Yarn"), msg("Swatch"), msg("Canvas Roll"), msg("Pennant"), msg("Kite"), msg("Hammock"), msg("Quilt")] },
  carving: { name: msg("Carving"), resource: "timber", generator: msg("Whittling Stump"), unlockAt: 5, items: [msg("Wood Chip"), msg("Spinning Top"), msg("Spoon"), msg("Bowl"), msg("Duck Decoy"), msg("Carved Gull"), msg("Birdhouse"), msg("Ship's Wheel")] },
  brass: { name: msg("Brass"), resource: "iron", generator: msg("Tinker's Tray"), unlockAt: 12, items: [msg("Filings"), msg("Thimble"), msg("Button"), msg("Key"), msg("Pocket Watch"), msg("Bugle"), msg("Spyglass"), msg("Diving Helmet")] },
  rope: { name: msg("Rope"), resource: "cloth", generator: msg("Hemp Bale"), unlockAt: 20, items: [msg("Hemp Sheaf"), msg("Twine"), msg("Knot"), msg("Rope Coil"), msg("Fender"), msg("Life Ring"), msg("Plant Hanger"), msg("Rope Ladder")] },
  beach: { name: msg("Beach Find"), resource: null, generator: null, unlockAt: Infinity, items: [msg("Cockle"), msg("Conch"), msg("Amber"), msg("Pearl"), msg("Gold Coin"), msg("Treasure Chest")] },
  salvage: { name: msg("Salvage"), resource: null, generator: null, unlockAt: Infinity, items: [msg("Old Bottle"), msg("Message in a Bottle"), msg("Sea Chart"), msg("Compass"), msg("Ship in a Bottle"), msg("Figurehead")] },
};

/** Chains with a generator (the rest come from finds: beach finds and salvage). */
export function hasGenerator(chain: ChainId): chain is GenChainId {
  return CHAIN_DEFS[chain].generator !== null;
}

export function maxLevel(chain: ChainId): number {
  return CHAIN_DEFS[chain].items.length;
}

/** Townsfolk who post requests. */
export const PATRONS = ["Bram", "Nell", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth"] as const;

/** Off-trade resources that the workshop yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["fruit", "herbs", "tincture", "goods"];

interface Item {
  kind: "item";
  chain: ChainId;
  level: number;
  /** Crusted with barnacles: stuck until a twin is merged onto it. */
  stuck?: true;
}
export interface Generator {
  kind: "gen";
  chain: GenChainId;
}
/** A crate washed in by the tide; `hits` knocks are left before it breaks. */
export interface Flotsam {
  kind: "flotsam";
  hits: number;
  /** Was iron-banded (its bands are off now): it holds better salvage. */
  banded?: true;
}
export type Cell = Item | Generator | Flotsam | null;

/** Orders delivered before the tide starts bringing crates. */
export const FLOTSAM_AT = 3;
/** Orders delivered before iron-banded crates (two knocks) turn up. */
export const BANDED_AT = 10;
const BANDED_CHANCE = 0.35;
/** Most crates on the board at once. */
export const MAX_FLOTSAM = 4;
/** Chance that a broken plain crate holds salvage; a banded one always does. */
export const SALVAGE_CHANCE = 0.7;
/** Chance that a banded crate's salvage is a level 2 piece. */
const BANDED_LEVEL2 = 0.5;
/** Orders delivered before orders may ask for salvage. */
export const SALVAGE_ORDERS_AT = 6;
/** Chance that a new order also wants a piece of salvage (one such order at a time). */
export const SALVAGE_ORDER_CHANCE = 0.15;
/** What a piece of salvage pays in an order, by level; packed in the crate it pays SALVAGE_HAUL. */
export const SALVAGE_PAY = [0, 4, 9, 20, 42, 88, 180] as const;
export const SALVAGE_HAUL = [0, 1, 3, 7, 15, 32, 66] as const;
/** Chance that a salvage order at the last stage asks for the top piece, a figurehead. */
export const FIGUREHEAD_CHANCE = 0.2;

/** Orders delivered before barnacles start crusting onto items. */
export const BARNACLE_AT = 6;
/** Most barnacled items on the board at once. */
export const MAX_STUCK = 3;
/** Barnacles only take items up to this level, so freeing one stays cheap. */
export const BARNACLE_MAX_LEVEL = 4;

/** Chance per generator tap that barnacles crust onto an item: none at first, then up to one in ten. */
export function barnacleChance(delivered: number): number {
  if (delivered < BARNACLE_AT) return 0;
  return Math.min(0.1, 0.05 + (delivered - BARNACLE_AT) * 0.003);
}

/** Chance per generator tap that a crate washes in: none at first, then rising to one in 24. */
export function flotsamChance(delivered: number): number {
  if (delivered < FLOTSAM_AT) return 0;
  return Math.min(1 / 24, 0.015 + (delivered - FLOTSAM_AT) * 0.00125);
}

export interface Want {
  chain: GenChainId | typeof SALVAGE;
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
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export function itemName(chain: ChainId, level: number): string {
  const name = CHAIN_DEFS[chain].items[level - 1];
  return name ? t(name) : "?";
}

export function spriteFor(c: Item | Generator | Omit<Flotsam, "banded">): string {
  if (c.kind === "flotsam") return c.hits > 1 ? "ws_flotsam_banded" : "ws_flotsam";
  return c.kind === "gen" ? `ws_gen_${c.chain}` : `ws_${c.chain}_${c.level}`;
}

/** Resource value of a finished item; grows roughly like merge cost (2^level). */
function itemValue(level: number): number {
  return [0, 0, 1, 2, 4, 7, 12, 20, 34][level] ?? 0;
}

/** What a beach find of each level pays in the crate; always more than two of the level below. */
export const HAUL = [0, 2, 5, 11, 24, 50, 104] as const;

export const idx = (x: number, y: number) => y * COLS + x;
/** Where each generator stands: a shelf along the bottom row, related chains side by side. */
const GEN_SPOTS: Record<GenChainId, [number, number]> = {
  rope: [0, ROWS - 1], wood: [1, ROWS - 1], carving: [2, ROWS - 1], iron: [3, ROWS - 1], brass: [4, ROWS - 1], cloth: [5, ROWS - 1],
};
export const genSpot = (chain: GenChainId) => idx(...GEN_SPOTS[chain]);
export const xy = (i: number) => ({ x: i % COLS, y: Math.floor(i / COLS) });

export function newWorkshop(seed: number, stage = 1): WorkshopState {
  const s: WorkshopState = {
    cells: new Array<Cell>(COLS * ROWS).fill(null),
    dust: new Array<boolean>(COLS * ROWS).fill(false),
    orders: [], nextOrderId: 1, delivered: 0, stage, rngState: seed,
  };
  for (const chain of unlockedChains(s)) s.cells[genSpot(chain)] = { kind: "gen", chain };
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

/**
 * Where on the old progress ramp (orders delivered) each building stage
 * plays: bigger orders and the Whittling Stump, then the Tinker's Tray,
 * the Hemp Bale and level 8 items. Crates and barnacles come along the way.
 */
export const STAGE_AT: readonly number[] = [2, 5, 12, 20, 24];

/** The ramp point the workshop plays at: its stage's, except for the very first, gentler orders. */
export function rampOf(s: Pick<WorkshopState, "delivered" | "stage">): number {
  return s.delivered < STAGE_AT[0]! ? s.delivered : rampAt(STAGE_AT, s.stage);
}

/** Generator chains unlocked at the workshop's stage. */
export function unlockedChains(s: Pick<WorkshopState, "delivered" | "stage">): GenChainId[] {
  const at = rampOf(s);
  return CHAINS.filter((c) => at >= CHAIN_DEFS[c].unlockAt);
}

/** A generator put on the board; `moved` is where the item that stood on its spot went. */
interface Placed {
  at: number;
  chain: GenChainId;
  moved?: number;
}

/**
 * Put every unlocked generator that is missing onto the board, on its spot
 * on the shelf. An item standing there moves to the nearest free cell. If
 * the board is too full, the generator waits until a cell is free.
 */
export function placeGenerators(s: WorkshopState): Placed[] {
  const out: Placed[] = [];
  for (const chain of unlockedChains(s)) {
    if (s.cells.some((c) => c?.kind === "gen" && c.chain === chain)) continue;
    const spot = genSpot(chain);
    const there = s.cells[spot] ?? null;
    if (there?.kind === "gen" || s.dust[spot]) {
      const at = nearestEmpty(s, spot);
      if (at === null) continue;
      s.cells[at] = { kind: "gen", chain };
      out.push({ at, chain });
    } else if (there) {
      const to = nearestEmpty(s, spot);
      if (to === null) continue;
      s.cells[to] = there;
      s.cells[spot] = { kind: "gen", chain };
      out.push({ at: spot, chain, moved: to });
    } else {
      s.cells[spot] = { kind: "gen", chain };
      out.push({ at: spot, chain });
    }
  }
  return out;
}

/** Tap on a generator. Returns the index of the new item, or null if the board is full. */
export function spawnFrom(s: WorkshopState, genIdx: number): number | null {
  const g = s.cells[genIdx];
  if (!g || g.kind !== "gen") return null;
  const at = nearestEmpty(s, genIdx);
  if (at === null) return null;
  const r = nextRandom(s);
  s.cells[at] = r < RARE_CHANCE ? { kind: "item", chain: RARE, level: 1 } : { kind: "item", chain: g.chain, level: r < RARE_CHANCE + 0.15 ? 2 : 1 };
  return at;
}

/**
 * After a generator tap: maybe the tide washes a crate onto a random free
 * cell. It never takes the last free cell. Returns where it landed, or null.
 */
export function washIn(s: WorkshopState): number | null {
  const p = flotsamChance(rampOf(s));
  if (p <= 0 || nextRandom(s) >= p) return null;
  if (s.cells.filter((c) => c?.kind === "flotsam").length >= MAX_FLOTSAM) return null;
  const free = s.cells.flatMap((c, i) => (c || s.dust[i] ? [] : [i]));
  if (free.length < 2) return null;
  const at = pick(s, free);
  s.cells[at] = { kind: "flotsam", hits: rampOf(s) >= BANDED_AT && nextRandom(s) < BANDED_CHANCE ? 2 : 1 };
  return at;
}

/**
 * After a generator tap: maybe barnacles crust onto a random small item
 * (never a beach find or salvage, never `except`: the item that was just spawned).
 * Returns the item's cell, or null.
 */
export function encrust(s: WorkshopState, except: number | null = null): number | null {
  const p = barnacleChance(rampOf(s));
  if (p <= 0 || nextRandom(s) >= p) return null;
  if (s.cells.filter((c) => c?.kind === "item" && c.stuck).length >= MAX_STUCK) return null;
  const open = s.cells.flatMap((c, i) =>
    i !== except && c?.kind === "item" && !c.stuck && hasGenerator(c.chain) && c.level <= BARNACLE_MAX_LEVEL ? [i] : []);
  if (!open.length) return null;
  const at = pick(s, open);
  s.cells[at] = { ...(s.cells[at] as Item), stuck: true };
  return at;
}

/** Knock the crates next to `i`; returns the cells knocked. A crate that breaks may leave salvage. */
export function knockAround(s: WorkshopState, i: number): number[] {
  const out: number[] = [];
  for (const n of neighbours(i)) {
    const c = s.cells[n];
    if (c?.kind !== "flotsam") continue;
    out.push(n);
    if (c.hits > 1) {
      s.cells[n] = { kind: "flotsam", hits: c.hits - 1, banded: true };
      continue;
    }
    s.cells[n] = null;
    if (c.banded) s.cells[n] = { kind: "item", chain: SALVAGE, level: nextRandom(s) < BANDED_LEVEL2 ? 2 : 1 };
    else if (nextRandom(s) < SALVAGE_CHANCE) s.cells[n] = { kind: "item", chain: SALVAGE, level: 1 };
  }
  return out;
}

export function canMerge(a: Cell, b: Cell): boolean {
  return !!a && !!b && a.kind === "item" && b.kind === "item" && a.chain === b.chain && a.level === b.level && a.level < maxLevel(a.chain);
}

type DropResult = "merge" | "move" | "swap" | "none";

/** Drag `from` onto `to`. */
export function drop(s: WorkshopState, from: number, to: number): DropResult {
  if (from === to || s.dust[to] || s.dust[from]) return "none";
  const a = s.cells[from] ?? null;
  const b = s.cells[to] ?? null;
  if (!a || a.kind === "flotsam" || b?.kind === "flotsam") return "none";
  if (a.kind === "item" && a.stuck) return "none";
  if (canMerge(a, b)) {
    s.cells[to] = { kind: "item", chain: a.chain, level: (a as Item).level + 1 };
    s.cells[from] = null;
    uncoverAround(s, to);
    knockAround(s, to);
    return "merge";
  }
  if (b?.kind === "item" && b.stuck) return "none";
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
function uncoverAround(s: WorkshopState, i: number): number[] {
  const out: number[] = [];
  for (const n of neighbours(i)) {
    if (!s.dust[n]) continue;
    s.dust[n] = false;
    out.push(n);
    if (nextRandom(s) < FIND_CHANCE) s.cells[n] = { kind: "item", chain: pick(s, unlockedChains(s)), level: randInt(s, 1, 3) };
  }
  return out;
}

/** Two cells holding identical, mergeable items (for hints), or null. */
export function findMergePair(s: WorkshopState): [number, number] | null {
  // Two barnacled twins can't merge with each other: one of them has to move.
  const seen = new Map<string, number>();
  const seenStuck = new Map<string, number>();
  for (let i = 0; i < s.cells.length; i++) {
    const c = s.cells[i];
    if (!c || c.kind !== "item" || c.level >= maxLevel(c.chain)) continue;
    const key = `${c.chain}${c.level}`;
    const j = seen.get(key) ?? (c.stuck ? undefined : seenStuck.get(key));
    if (j !== undefined) return [j, i];
    const into = c.stuck ? seenStuck : seen;
    if (!into.has(key)) into.set(key, i);
  }
  return null;
}

/** Board cells that would satisfy the order, or null if something is missing. */
export function findOrderItems(s: WorkshopState, order: Order): number[] | null {
  const used = new Set<number>();
  for (const w of order.wants) {
    const i = s.cells.findIndex((c, i) => !used.has(i) && c?.kind === "item" && !c.stuck && c.chain === w.chain && c.level === w.level);
    if (i < 0) return null;
    used.add(i);
  }
  return [...used];
}

/** Orders delivered before orders may ask for level 7 and level 8 items. */
const LEVEL7_AT = 12;
const LEVEL8_AT = 24;

/** Highest level an order may ask for at point `delivered` of the old progress ramp. */
export function topLevel(delivered: number): number {
  // One step every two orders, starting at 3, up to 6; the last two take longer.
  if (delivered >= LEVEL8_AT) return 8;
  if (delivered >= LEVEL7_AT) return 7;
  return Math.min(6, 3 + Math.floor(delivered / 2));
}

/** Highest salvage level an order may ask for at point `at` of the progress ramp. */
export function salvageTop(at: number): number {
  return at >= STAGE_AT[4]! ? maxLevel(SALVAGE) : at >= STAGE_AT[3]! ? 4 : at >= BANDED_AT ? 3 : 2;
}

/** The salvage level a new order asks for: one of the top three, but the very top piece (a figurehead) only rarely. */
function salvageWant(s: WorkshopState, at: number): number {
  const top = salvageTop(at);
  if (top < maxLevel(SALVAGE)) return randInt(s, Math.max(1, top - 2), top);
  return nextRandom(s) < FIGUREHEAD_CHANCE ? top : randInt(s, top - 3, top - 1);
}

function makeOrder(s: WorkshopState): Order {
  const at = rampOf(s);
  const top = topLevel(at);
  const low = Math.max(2, Math.min(5, top - 2));
  const r = nextRandom(s);
  const count = at >= 4 && r < 0.25 ? 3 : at >= 1 && r < 0.55 ? 2 : 1;
  const chains = unlockedChains(s);
  const wants: Want[] = [];
  for (let n = 0; n < count; n++) {
    // At most one item above level 6 per order: those take a lot of merging.
    const cap = wants.some((w) => w.level > 6) ? Math.min(top, 6) : top;
    wants.push({ chain: pick(s, chains), level: randInt(s, Math.min(low, cap), cap) });
  }
  wants.sort((a, b) => b.level - a.level);

  const reward: Bundle = {};
  let best = 0;
  for (const w of wants) {
    addBundle(reward, { [CHAIN_DEFS[w.chain].resource!]: itemValue(w.level) });
    best = Math.max(best, w.level);
  }
  // Bigger orders pay a little extra on top of the items' value.
  if (count > 1) addBundle(reward, { [CHAIN_DEFS[wants[0]!.chain].resource!]: count - 1 });
  if (nextRandom(s) < 0.35) addBundle(reward, { [pick(s, TRICKLE)]: best >= 5 ? 2 : 1 });

  // Now and then a piece of salvage too, last on the card; it pays well.
  const salvageAsked = s.orders.some((o) => o.wants.some((w) => w.chain === SALVAGE));
  if (at >= SALVAGE_ORDERS_AT && count < 3 && !salvageAsked && nextRandom(s) < SALVAGE_ORDER_CHANCE) {
    const level = salvageWant(s, at);
    wants.push({ chain: SALVAGE, level });
    addBundle(reward, mixedHaul(s, SALVAGE_PAY[level]!));
  }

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

/**
 * Put an item in the crate: frees the cell and refunds half its value. A
 * beach find pays its whole haul instead, salvage a smaller one (see mixedHaul).
 */
export function packItem(s: WorkshopState, i: number): Bundle | null {
  const c = s.cells[i];
  if (!c || c.kind !== "item" || c.stuck) return null;
  s.cells[i] = null;
  if (c.chain === RARE) return mixedHaul(s, HAUL[c.level] ?? 0);
  if (c.chain === SALVAGE) return mixedHaul(s, SALVAGE_HAUL[c.level] ?? 0);
  const n = Math.floor(itemValue(c.level) / 2);
  return n > 0 ? { [CHAIN_DEFS[c.chain].resource!]: n } : {};
}

/** `total` resources: a quarter each in timber, ironwork and canvas, the rest in one resource from another trade. */
function mixedHaul(s: WorkshopState, total: number): Bundle {
  const quarter = Math.floor(total / 4);
  const out: Bundle = quarter > 0 ? { timber: quarter, iron: quarter, cloth: quarter } : {};
  addBundle(out, { [pick(s, TRICKLE)]: total - quarter * 3 });
  return out;
}

// ---- Validation of saved data ----

/**
 * Move a board from the old 7x8 layout onto the current one: generators go to
 * their spots, then items, highest level first, fill the free cells. Items
 * that don't fit are dropped (the lowest levels).
 */
function migrateBoard(old: Cell[]): Cell[] {
  const cells = new Array<Cell>(COLS * ROWS).fill(null);
  for (const chain of ["wood", "iron", "cloth"] as const) cells[genSpot(chain)] = { kind: "gen", chain };
  const items = old.filter((c): c is Item => c?.kind === "item").sort((a, b) => b.level - a.level);
  let k = 0;
  for (let i = 0; i < cells.length && k < items.length; i++) if (!cells[i]) cells[i] = items[k++]!;
  return cells;
}

function isChain(v: unknown): v is ChainId {
  return typeof v === "string" && (ALL_CHAINS as readonly string[]).includes(v);
}

function isGenChain(v: unknown): v is GenChainId {
  return typeof v === "string" && (CHAINS as readonly string[]).includes(v);
}

function parseCell(v: unknown): Cell {
  if (typeof v !== "object" || v === null) return null;
  const c = v as Record<string, unknown>;
  if (c.kind === "gen") return isGenChain(c.chain) ? { kind: "gen", chain: c.chain } : null;
  if (c.kind === "flotsam") return c.hits === 2 ? { kind: "flotsam", hits: 2 } : c.banded === true ? { kind: "flotsam", hits: 1, banded: true } : { kind: "flotsam", hits: 1 };
  if (!isChain(c.chain)) return null;
  if (c.kind === "item" && typeof c.level === "number" && c.level >= 1 && c.level <= maxLevel(c.chain)) {
    const level = Math.floor(c.level);
    // A barnacled item at the top level could never be freed.
    return c.stuck === true && level < maxLevel(c.chain) ? { kind: "item", chain: c.chain, level, stuck: true } : { kind: "item", chain: c.chain, level };
  }
  return null;
}

/**
 * Restore saved workshop state, or null if it is unusable. Missing
 * generators are put back; generators and orders are set out for `stage`.
 */
export function parseWorkshop(raw: unknown, stage = 1): WorkshopState | null {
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
    stage,
    rngState: typeof r.rngState === "number" ? r.rngState | 0 : 1,
  };
  s.cells.forEach((c, i) => {
    if (c && s.dust[i]) s.dust[i] = false; // nothing may hide under dust
  });
  // Keep one generator per chain, and only for chains already unlocked.
  const seen = new Set<GenChainId>();
  const unlocked = new Set(unlockedChains(s));
  s.cells.forEach((c, i) => {
    if (c?.kind !== "gen") return;
    if (seen.has(c.chain) || !unlocked.has(c.chain)) s.cells[i] = null;
    seen.add(c.chain);
  });
  placeGenerators(s);
  for (const o of r.orders.slice(0, ORDER_SLOTS)) {
    const ord = o as Partial<Order>;
    if (typeof ord.id === "number" && typeof ord.patron === "string" && Array.isArray(ord.wants) && ord.wants.length > 0 &&
      ord.wants.every((w) => (isGenChain(w?.chain) || w?.chain === SALVAGE) && typeof w.level === "number" && w.level >= 1 && w.level <= maxLevel(w.chain)) &&
      typeof ord.reward === "object" && ord.reward !== null) {
      s.orders.push({ id: ord.id, patron: ord.patron, wants: ord.wants.map((w) => ({ chain: w.chain, level: w.level })), reward: parseBundle(ord.reward, 99) });
    }
  }
  while (s.orders.length < ORDER_SLOTS) s.orders.push(makeOrder(s));
  return s;
}
