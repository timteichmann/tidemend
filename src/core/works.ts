// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cove Works: the meta progression after the first few buildings.
 *
 * A ladder of big town projects, built one after another, each needing every
 * resource. The player pays in bits, any amount at any time. Each finished
 * work changes the map and grants a small perk. After the ladder, the cove
 * holds festivals with rising costs, so resources never pile up uselessly.
 *
 * The works are the long game: each one takes many hours of play, and the
 * festivals after them more still.
 *
 * Players who skip a trade can still finish everything through the exchange,
 * which swaps resources at a steep loss at first (10 for 1). Every finished
 * work brings more boats and better prices, down to 2 for 1.
 *
 * Everything here is plain logic on the saved state; the town draws it.
 */
import { msg } from "../engine/i18n";
import { BUILDINGS } from "./buildings";
import { dayNumber, isDayKey, todayKey } from "./days";
import { addBundle, bundleSize, entries, grant } from "./economy";
import { RESOURCE_IDS, emptyWallet, type Bundle, type ResourceId, type Wallet } from "./resources";

interface WorkDef {
  id: string;
  name: string;
  /** Shown while it is being built. */
  blurb: string;
  /** What the perk does, shown before and after. */
  perk: string;
  /** How many of a resource buy one of another at the exchange once this work stands. */
  swap: number;
  cost: Wallet;
}

/** Costs are written in hundreds: the works are meant to take a long while. */
const COST_SCALE = 100;
const cost = (c: Wallet): Wallet =>
  Object.fromEntries(RESOURCE_IDS.map((id) => [id, c[id] * COST_SCALE])) as Wallet;

export const WORKS: WorkDef[] = [
  {
    id: "breakwater",
    name: msg("Breakwater"),
    blurb: msg("A stone arm against the swell, so trading boats dare to call again."),
    perk: msg("Trading boats call again, with far better prices."),
    swap: 6,
    cost: cost({ timber: 6, iron: 8, cloth: 3, fruit: 3, herbs: 3, tincture: 3, goods: 5, fish: 5 }),
  },
  {
    id: "lamps",
    name: msg("Lamplit Lanes"),
    blurb: msg("Lanterns along the paths, so folks can work and stroll after dusk."),
    perk: msg("Every payout brings 1 more of its main resource."),
    swap: 5,
    cost: cost({ timber: 6, iron: 10, cloth: 4, fruit: 4, herbs: 4, tincture: 8, goods: 6, fish: 4 }),
  },
  {
    id: "fountain",
    name: msg("Wishing Fountain"),
    blurb: msg("A fountain on the upper path. Neighbours toss in what they can spare."),
    perk: msg("Every 5th payout brings 2 of your scarcest resource."),
    swap: 4,
    cost: cost({ timber: 6, iron: 8, cloth: 5, fruit: 6, herbs: 8, tincture: 6, goods: 10, fish: 5 }),
  },
  {
    id: "windmill",
    name: msg("Hill Windmill"),
    blurb: msg("Sails on the hill to grind grain and pump water for the whole cove."),
    perk: msg("Every payout brings 1 of another resource, each in turn."),
    swap: 3,
    cost: cost({ timber: 14, iron: 8, cloth: 12, fruit: 8, herbs: 6, tincture: 6, goods: 8, fish: 6 }),
  },
  {
    id: "ship",
    name: msg("The Tidemend"),
    blurb: msg("The cove's old trading ship, rebuilt plank by plank."),
    perk: msg("Once a day the ship brings a crate: 30 of everything. Crates wait up to 3 days."),
    swap: 2,
    cost: cost({ timber: 18, iron: 12, cloth: 16, fruit: 8, herbs: 8, tincture: 8, goods: 10, fish: 12 }),
  },
];

/** The exchange rate before any work stands. */
export const FIRST_SWAP = 10;
/** Restored buildings (beyond the Workshop) needed before the works open. */
export const UNLOCK_AFTER = 3;
/** Payouts between two gifts from the fountain. */
export const FOUNTAIN_EVERY = 5;
export const CARGO_EACH = 30;
/** Crates the ship keeps for a player who stays away: one a day, this many at most. */
export const MAX_CRATES = 3;

export function festivalCost(n: number): Wallet {
  const each = (8 + 3 * n) * COST_SCALE;
  return Object.fromEntries(RESOURCE_IDS.map((id) => [id, each])) as Wallet;
}

export interface WorksState {
  /** Works of the ladder finished, in order. */
  done: number;
  /** Paid towards the current project. */
  given: Wallet;
  festivals: number;
  /** Payouts seen, for the fountain. */
  payouts: number;
  /** Where the windmill's rotation through the resources stands. */
  turn: number;
  /** The day (local YYYY-MM-DD) the ship's crate was last taken. */
  cargoDay: string;
  seenLetter: boolean;
}

export function newWorksState(): WorksState {
  return { done: 0, given: emptyWallet(), festivals: 0, payouts: 0, turn: 0, cargoDay: "", seenLetter: false };
}

const count = (v: unknown, max = 1e9): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : 0;

export function parseWorks(raw: unknown): WorksState {
  const s = newWorksState();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return s;
  const r = raw as Record<string, unknown>;
  s.done = count(r.done, WORKS.length);
  s.festivals = count(r.festivals);
  s.payouts = count(r.payouts);
  s.turn = count(r.turn);
  s.cargoDay = typeof r.cargoDay === "string" ? r.cargoDay.slice(0, 10) : "";
  s.seenLetter = r.seenLetter === true;
  if (typeof r.given === "object" && r.given !== null) {
    const g = r.given as Record<string, unknown>;
    const want = projectCost(s);
    for (const id of RESOURCE_IDS) s.given[id] = Math.min(want[id], count(g[id]));
  }
  return s;
}

// ---- the ladder ----

/** The state a few functions need: the wallet, restored buildings and the works. */
interface WorksHost {
  resources: Wallet;
  restored: string[];
  works: WorksState;
}

export function worksUnlocked(h: Pick<WorksHost, "restored">): boolean {
  const mended = BUILDINGS.filter((b) => !b.startsRestored && h.restored.includes(b.id)).length;
  return mended >= UNLOCK_AFTER;
}

/** The work being built, or null once the ladder is done and festivals are held. */
export function currentWork(w: WorksState): WorkDef | null {
  return WORKS[w.done] ?? null;
}

export function projectCost(w: WorksState): Wallet {
  return currentWork(w)?.cost ?? festivalCost(w.festivals);
}

export function stillNeeded(w: WorksState, id: ResourceId): number {
  return Math.max(0, projectCost(w)[id] - w.given[id]);
}

export function isFunded(w: WorksState): boolean {
  return RESOURCE_IDS.every((id) => stillNeeded(w, id) === 0);
}

/** Pay as much of `id` as is still needed and the wallet holds. Returns the amount paid. */
export function contribute(h: WorksHost, id: ResourceId): number {
  const n = Math.min(h.resources[id], stillNeeded(h.works, id));
  h.resources[id] -= n;
  h.works.given[id] += n;
  return n;
}

/** Pay everything possible towards the current project. Returns what was paid. */
export function contributeAll(h: WorksHost): Bundle {
  const paid: Bundle = {};
  for (const id of RESOURCE_IDS) {
    const n = contribute(h, id);
    if (n > 0) paid[id] = n;
  }
  return paid;
}

export type Finished = { kind: "work"; work: WorkDef } | { kind: "festival"; n: number };

/** Complete the current project if it is fully paid, and move on to the next. */
export function finishProject(w: WorksState): Finished | null {
  if (!isFunded(w)) return null;
  const work = currentWork(w);
  w.given = emptyWallet();
  if (work) {
    w.done++;
    return { kind: "work", work };
  }
  w.festivals++;
  return { kind: "festival", n: w.festivals };
}

export function hasWork(w: WorksState, id: string): boolean {
  const i = WORKS.findIndex((d) => d.id === id);
  return i >= 0 && w.done > i;
}

// ---- the exchange ----

/** How many of a resource buy one of another: better with every finished work. */
export function exchangeRate(w: WorksState): number {
  return WORKS.slice(0, w.done).reduce((r, d) => Math.min(r, d.swap), FIRST_SWAP);
}

/** Swap `exchangeRate` of `from` for one `to`, `times` times. Returns how many were bought. */
export function exchange(h: WorksHost, from: ResourceId, to: ResourceId, times = 1): number {
  if (from === to) return 0;
  const rate = exchangeRate(h.works);
  const n = Math.max(0, Math.min(times, Math.floor(h.resources[from] / rate)));
  h.resources[from] -= n * rate;
  h.resources[to] += n;
  return n;
}

// ---- perks ----

/** The resource a payout is mostly made of (the first one on ties). */
function mainOf(b: Bundle): ResourceId | null {
  let best: ResourceId | null = null;
  for (const [id, n] of entries(b)) if (!best || n > b[best]!) best = id;
  return best;
}

function scarcest(wallet: Wallet): ResourceId {
  let best: ResourceId = RESOURCE_IDS[0];
  for (const id of RESOURCE_IDS) if (wallet[id] < wallet[best]) best = id;
  return best;
}

/**
 * A trade's payout with the perks of finished works added. Advances the
 * fountain's and windmill's counters, so call it once per payout. Does not
 * touch the wallet. Empty payouts get nothing.
 */
export function withPerks(h: WorksHost, b: Bundle): Bundle {
  if (bundleSize(b) === 0) return b;
  const w = h.works;
  const out = addBundle({}, b);
  w.payouts++;
  if (hasWork(w, "lamps")) {
    const main = mainOf(b)!;
    out[main] = (out[main] ?? 0) + 1;
  }
  if (hasWork(w, "windmill")) {
    for (let k = 0; k < RESOURCE_IDS.length; k++) {
      const id = RESOURCE_IDS[w.turn++ % RESOURCE_IDS.length]!;
      if (b[id]) continue;
      out[id] = (out[id] ?? 0) + 1;
      break;
    }
    w.turn %= RESOURCE_IDS.length;
  }
  if (hasWork(w, "fountain") && w.payouts % FOUNTAIN_EVERY === 0) {
    const id = scarcest(h.resources);
    out[id] = (out[id] ?? 0) + 2;
  }
  return out;
}

/** Today's date on the player's clock, as the ship's crate counts days (see days.ts). */
export const today = todayKey;

/** Crates waiting on `day`: one for each day since the last were unloaded, at most MAX_CRATES. */
export function cratesWaiting(w: WorksState, day: string): number {
  if (!hasWork(w, "ship") || w.cargoDay === day) return 0;
  if (!isDayKey(w.cargoDay) || !isDayKey(day)) return 1;
  return Math.max(0, Math.min(MAX_CRATES, dayNumber(day) - dayNumber(w.cargoDay)));
}

export function cargoReady(w: WorksState, day: string): boolean {
  return cratesWaiting(w, day) > 0;
}

/** Unload the crates waiting on `day`, if there are any. */
export function takeCargo(h: WorksHost, day: string): Bundle | null {
  const n = cratesWaiting(h.works, day);
  if (n === 0) return null;
  h.works.cargoDay = day;
  const b = Object.fromEntries(RESOURCE_IDS.map((id) => [id, CARGO_EACH * n])) as Bundle;
  grant(h.resources, b);
  return b;
}
