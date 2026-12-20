// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Moving old saves over: temporary, every step here is meant to go again.
 *
 * Each step brings raw save data older than its version up to it, moving
 * over what was renamed or reshaped. They run on the raw JSON, before
 * parseState (state.ts) checks anything, so the rest of the game only ever
 * knows the current format, and they never use the game's types, so no
 * later change has to keep them compiling.
 *
 * Several steps may make the same version; they run in order. To phase a
 * step out, delete it and its test (legacy.test.ts). Saves older than the
 * steps left still load: parseState drops what it doesn't know, as it
 * always does, so such a save just loses what that step would have carried
 * over. SAVE_VERSION stays the newest step's `to`.
 *
 * Steps never import the trades: what they need of them (a table, a board
 * size) is copied in, as it was when the format changed.
 */

type Raw = Record<string, unknown>;

export interface Migration {
  /** The save version this step makes. */
  to: number;
  /** When the format changed, to tell how old the saves it moves over are. */
  added: string;
  /** What it moves over, and why. */
  what: string;
  /** Change raw save data older than `to` in place. */
  up(raw: Raw): void;
}

const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Rename key `from` of object `o` to `to`, unless `to` is taken. */
function renameKey(o: unknown, from: string, to: string): void {
  if (!isObj(o) || !(from in o)) return;
  if (!(to in o)) o[to] = o[from];
  delete o[from];
}

/** A count kept in saved data: a positive whole number, else 0 (as trades/saved.ts reads them). */
function countOf(o: unknown, key: string): number {
  const n = isObj(o) ? o[key] : undefined;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Replace `from` by `to` in the array at key `key` of `o`, once. */
function renameIn(o: Raw, key: string, from: string, to: string): void {
  const a = o[key];
  if (!Array.isArray(a)) return;
  o[key] = [...new Set(a.map((v) => (v === from ? to : v)))];
}

/**
 * Where each building's stage began on its trade's old progress ramp (the
 * trades' STAGE_AT when stages came in), the trade it houses and the count
 * of that trade's progress: [building, trade, count, ramp]. Buildings not
 * here start at stage 1.
 */
const STAGE_RAMPS: readonly (readonly [string, string, string, readonly number[]])[] = [
  ["workshop", "workshop", "delivered", [2, 5, 12, 20, 24]],
  ["boardwalk", "nets", "mended", [0, 3, 6, 9, 12]],
  ["orchard", "orchard", "delivered", [0, 3, 6, 10, 14]],
  ["apothecary", "apothecary", "brewed", [0, 2, 4, 6, 8]],
  ["market", "market", "stocked", [0, 2, 4, 7, 12]],
  ["bakery", "bakery", "baked", [0, 3, 6, 10, 16]],
  ["sailloft", "sailloft", "solved", [0, 5, 9, 13, 17]],
  ["croft", "croft", "solved", [0, 3, 6, 10, 17]],
  ["garden", "garden", "solved", [0, 2, 5, 9, 16]],
  ["harbor", "harbor", "solved", [0, 4, 8, 13, 19]],
  ["tavern", "tavern", "solved", [0, 2, 4, 9, 13]],
  ["lighthouse", "lighthouse", "solved", [0, 2, 5, 9, 14]],
  ["smithy", "smithy", "solved", [0, 2, 5, 9, 14]],
  ["belltower", "belltower", "solved", [0, 2, 5, 9, 14]],
];

/** The workshop's board before it shrank to 6x7, and where the generators stand on the new one (wood, iron, cloth). */
const OLD_BOARD = 7 * 8;
const BOARD = 6 * 7;
const GENERATORS: readonly (readonly [string, number])[] = [["wood", 37], ["iron", 39], ["cloth", 41]];

/** The apothecary's pay before recipes, as trades/pay.ts scaled it: colours 3 to 7, its pay factor, the reward scale. */
const APOTHECARY = { minColors: 3, maxColors: 7, payFactor: 2.2, rewardScale: 5 } as const;

export const MIGRATIONS: readonly Migration[] = [
  {
    to: 2,
    added: "2026-11-28",
    what: "The workshop's board shrank from 7x8 to 6x7: the generators go to their spots, then the items, highest level first, fill the free cells; the lowest levels that don't fit are dropped, and the dust sheets go.",
    up(raw) {
      const w = isObj(raw.trades) ? raw.trades.workshop : undefined;
      if (!isObj(w) || !Array.isArray(w.cells) || w.cells.length !== OLD_BOARD) return;
      const cells: unknown[] = new Array<unknown>(BOARD).fill(null);
      for (const [chain, i] of GENERATORS) cells[i] = { kind: "gen", chain };
      const items = w.cells.filter((c): c is Raw => isObj(c) && c.kind === "item" && typeof c.level === "number");
      items.sort((a, b) => (b.level as number) - (a.level as number));
      let k = 0;
      for (let i = 0; i < BOARD && k < items.length; i++) if (cells[i] === null) cells[i] = items[k++];
      w.cells = cells;
      delete w.dust;
    },
  },
  {
    to: 2,
    added: "2026-12-03",
    what: "Brews set out before the apothecary's recipes saved no pay: it was 15 tinctures for 3 colours up to 40 for 7, scaled by the apothecary's pay factor.",
    up(raw) {
      const a = isObj(raw.trades) ? raw.trades.apothecary : undefined;
      const brew = isObj(a) ? a.brew : undefined;
      if (!isObj(brew) || typeof brew.colors !== "number") return;
      const reward = isObj(brew.reward) ? brew.reward : (brew.reward = {});
      if (typeof reward.tincture === "number" && reward.tincture > 0) return;
      const { minColors, maxColors, payFactor, rewardScale } = APOTHECARY;
      const colors = Math.min(maxColors, Math.max(minColors, Math.floor(brew.colors)));
      const base = Math.round(3 + ((colors - minColors) * 5) / (maxColors - minColors)) * rewardScale;
      reward.tincture = Math.max(1, Math.round((base * payFactor) / rewardScale)) * rewardScale;
    },
  },
  {
    to: 2,
    added: "2026-12-05",
    what: "The tavern saved Tideturn's state on its own before it had more tables: it becomes the house with only Tideturn in it.",
    up(raw) {
      const t = isObj(raw.trades) ? raw.trades.tavern : undefined;
      if (isObj(t) && ("deal" in t || "rngState" in t)) (raw.trades as Raw).tavern = { table: "tideturn", tideturn: t };
    },
  },
  {
    to: 2,
    added: "2026-12-03",
    what: "Saves from before building stages: every restored building gets the highest stage its trade's progress had reached on the old ramp. Runs after the tavern's step, which moves Tideturn's count into the house.",
    up(raw) {
      if (!Array.isArray(raw.restored)) return;
      const stages = isObj(raw.stages) ? raw.stages : (raw.stages = {});
      const trades = isObj(raw.trades) ? raw.trades : {};
      for (const id of raw.restored) {
        if (typeof id !== "string" || stages[id] !== undefined) continue;
        const ramp = STAGE_RAMPS.find(([b]) => b === id);
        let stage = 1;
        if (ramp) {
          const [, trade, count, at] = ramp;
          const state = trade === "tavern" && isObj(trades.tavern) ? trades.tavern.tideturn : trades[trade];
          const n = countOf(state, count);
          at.forEach((need, k) => n >= need && (stage = k + 1));
        }
        stages[id] = stage;
      }
    },
  },
  {
    to: 2,
    added: "2026-12-09",
    what: "The net mender's building boardwalk became netloft, when it moved into the old harbor house. The Stone Quay became the Cargo Dock (quay to cargo), stones and all: its finds, its decoration spot's name and its decoration too.",
    up(raw) {
      for (const [from, to] of [["boardwalk", "netloft"], ["quay", "cargo"]] as const) {
        renameIn(raw, "restored", from, to);
        renameKey(raw.stages, from, to);
      }
      renameIn(raw, "seenGuides", "quay", "cargo");
      renameKey(raw.mastery, "quay", "cargo");
      renameKey(raw.finds, "carving", "sealed");
      if (isObj(raw.decor)) {
        renameKey(raw.decor.placed, "quay", "market");
        renameIn(raw.decor, "owned", "birdbath", "crates");
        const placed = raw.decor.placed;
        if (isObj(placed)) for (const [spot, id] of Object.entries(placed)) if (id === "birdbath") placed[spot] = "crates";
      }
      // The order on the frame: the same numbers under the crates' names.
      renameKey(raw.trades, "quay", "cargo");
      const s = isObj(raw.trades) ? raw.trades.cargo : undefined;
      if (!isObj(s)) return;
      const crates = (cart: unknown) => {
        if (Array.isArray(cart)) for (const c of cart) renameKey(c, "carved", "sealed");
      };
      const position = (p: unknown) => {
        if (!isObj(p)) return;
        renameKey(p, "barrow", "cart");
        renameKey(p, "courses", "loads");
        renameKey(p, "carvedSet", "sealedSet");
        crates(p.cart);
      };
      position(s);
      if (Array.isArray(s.history)) s.history.forEach(position);
      if (isObj(s.puzzle)) {
        renameKey(s.puzzle, "startBarrow", "startCart");
        renameKey(s.puzzle, "carveAt", "sealAt");
        crates(s.puzzle.startCart);
      }
    },
  },
  {
    to: 3,
    added: "2026-12-20",
    what: "Barnaby's introduction to the Tavern told Tideturn until Klondike became the Tavern's first table; Tideturn's became its own table's. A save that heard it has heard Tideturn's, and Klondike's is still to be told.",
    up(raw) {
      if (Array.isArray(raw.seenGuides)) renameIn(raw, "seenGuides", "tavern", "tavern:tideturn");
    },
  },
];

/**
 * The play stats (playstats.ts) are kept apart from the save and have no
 * version, so their steps run on every load and must do nothing once done.
 * `totals` is the raw per-trade totals, `log` the raw payout log.
 */
export interface StatsMigration {
  added: string;
  what: string;
  up(totals: Raw, log: unknown[]): void;
}

/** Add the numbers of `from` into `into`, deeply: play stats totals and their bundles. */
function addInto(into: Raw, from: Raw): void {
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === "number" && Number.isFinite(v)) into[k] = (typeof into[k] === "number" ? (into[k] as number) : 0) + v;
    else if (isObj(v)) addInto(isObj(into[k]) ? (into[k] as Raw) : (into[k] = {}), v);
  }
}

export const STATS_MIGRATIONS: readonly StatsMigration[] = [
  {
    added: "2026-12-09",
    what: "The Stone Quay became the Cargo Dock (quay to cargo): its play time and pay join the Cargo Dock's, and its payouts are logged under it.",
    up(totals, log) {
      const trades = isObj(totals.trades) ? totals.trades : undefined;
      if (trades && isObj(trades.quay)) {
        if (isObj(trades.cargo)) addInto(trades.cargo, trades.quay);
        else trades.cargo = trades.quay;
      }
      if (trades) delete trades.quay;
      for (const p of log) if (isObj(p) && p.trade === "quay") p.trade = "cargo";
    },
  },
];

/** Bring raw play stats up to date, in place. */
export function migrateStats(totals: unknown, log: unknown): void {
  const t = isObj(totals) ? totals : {};
  const l = Array.isArray(log) ? log : [];
  for (const m of STATS_MIGRATIONS) m.up(t, l);
}

/** Bring raw save data of any older version up to date, in place. Call with a valid version only. */
export function migrate(raw: Raw): void {
  const from = typeof raw.version === "number" ? raw.version : 0;
  for (const m of MIGRATIONS) {
    if (m.to <= from) continue;
    m.up(raw);
    raw.version = m.to;
  }
}
