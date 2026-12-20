// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the pacing simulator (sim.ts) knows of each trade, taken from the
 * game's own code: what a payout is made of at every building stage, from
 * the puzzles the trade really deals (its `new...(seed, stage)`), and how big
 * a payout is, for counting finished puzzles.
 *
 * How fast a player earns is the one thing the code can't say. The model
 * uses pay.ts's TARGET_PER_MINUTE, the rate every trade is balanced to, for
 * every trade and stage (see sim.ts for the variant where pay grows with the
 * stage).
 */
import { RESOURCE_IDS, isResourceId, type Bundle, type ResourceId } from "../../src/core/resources";
import { STAGES } from "../../src/core/stages";
import { hash2 } from "../../src/engine/rng";
import { TRADES } from "../../src/trades/registry";
import { newApothecary } from "../../src/trades/apothecary/logic";
import { newBakery } from "../../src/trades/bakery/logic";
import { newBellTower } from "../../src/trades/belltower/logic";
import { newCider } from "../../src/trades/cider/logic";
import { newClams } from "../../src/trades/clams/logic";
import { newCroft } from "../../src/trades/croft/logic";
import { newGarden } from "../../src/trades/garden/logic";
import { newHarbor } from "../../src/trades/harbor/logic";
import { newLighthouse } from "../../src/trades/lighthouse/logic";
import { newMarket } from "../../src/trades/market/logic";
import { newNets } from "../../src/trades/nets/logic";
import { newOrchard } from "../../src/trades/orchard/logic";
import { newSailloft } from "../../src/trades/sailloft/logic";
import { newSmithy } from "../../src/trades/smithy/logic";
import { newKlondike } from "../../src/trades/tavern/klondike";
import { newTavern } from "../../src/trades/tavern/logic";
import { newPyramid } from "../../src/trades/tavern/pyramid";
import { newSquares } from "../../src/trades/tavern/squares";
import { newTideMill } from "../../src/trades/tidemill/logic";
import { newMoorings } from "../../src/trades/moorings/logic";
import { newCargo } from "../../src/trades/cargo/logic";
import { newWorkshop } from "../../src/trades/workshop/logic";

type Maker = (seed: number, stage: number) => unknown;

/** The deals of each trade; the Tavern deals at all three of its tables. */
export const MAKERS: Record<string, Maker[]> = {
  workshop: [newWorkshop],
  orchard: [newOrchard],
  apothecary: [newApothecary],
  market: [newMarket],
  nets: [newNets],
  bakery: [newBakery],
  sailloft: [newSailloft],
  croft: [newCroft],
  harbor: [newHarbor],
  garden: [newGarden],
  tavern: [newKlondike, newTavern, newPyramid, newSquares],
  lighthouse: [newLighthouse],
  smithy: [newSmithy],
  belltower: [newBellTower],
  clams: [newClams],
  cider: [newCider],
  tidemill: [newTideMill],
  moorings: [newMoorings],
  cargo: [newCargo],
};

/** Every trade's id, in the registry's order. */
export const TRADE_IDS: readonly string[] = TRADES.map((t) => t.id);

/** What a trade mainly produces, from its TradeDef. */
export function producesOf(trade: string): readonly ResourceId[] {
  return TRADES.find((t) => t.id === trade)?.produces ?? [];
}

/** Every bundle in a dealt state under a key named `reward` (orders, baskets, charters, the puzzle). */
function rewards(o: unknown, out: Bundle[] = [], depth = 0): Bundle[] {
  if (depth > 5 || typeof o !== "object" || o === null) return out;
  for (const [k, v] of Object.entries(o)) {
    if (k === "reward" && typeof v === "object" && v !== null && Object.keys(v).every(isResourceId)) out.push(v as Bundle);
    else rewards(v, out, depth + 1);
  }
  return out;
}

export interface StageModel {
  /** Mean payout of a finished puzzle (or order), per resource. */
  mean: Record<ResourceId, number>;
  /** Its size: the sum of `mean`. */
  size: number;
  /** Share of each resource in a payout; sums to 1. */
  share: Record<ResourceId, number>;
}

export interface TradeModel {
  id: string;
  produces: readonly ResourceId[];
  /** By stage, 1..STAGES at index 0..STAGES-1. */
  stages: StageModel[];
}

/** Sample `seeds` deals of `trade` at every stage. Throws if a trade's deal holds no reward. */
export function modelTrade(trade: string, seeds: number): TradeModel {
  const makers = MAKERS[trade];
  if (!makers) throw new Error(`No deal for trade ${trade}`);
  const stages: StageModel[] = [];
  for (let stage = 1; stage <= STAGES; stage++) {
    const sum = Object.fromEntries(RESOURCE_IDS.map((id) => [id, 0])) as Record<ResourceId, number>;
    let n = 0;
    for (const make of makers) {
      for (let i = 0; i < seeds; i++) {
        for (const b of rewards(make(hash2(i, 0x9ace + stage) | 0, stage))) {
          for (const id of RESOURCE_IDS) sum[id] += b[id] ?? 0;
          n++;
        }
      }
    }
    if (!n) throw new Error(`${trade} dealt no reward at stage ${stage}`);
    const mean = Object.fromEntries(RESOURCE_IDS.map((id) => [id, sum[id] / n])) as Record<ResourceId, number>;
    const size = RESOURCE_IDS.reduce((s, id) => s + mean[id], 0);
    const share = Object.fromEntries(RESOURCE_IDS.map((id) => [id, mean[id] / size])) as Record<ResourceId, number>;
    stages.push({ mean, size, share });
  }
  return { id: trade, produces: producesOf(trade), stages };
}

const cache = new Map<string, TradeModel>();

/** Models of every trade, sampled once per seed count. */
export function models(seeds = 60): Map<string, TradeModel> {
  const out = new Map<string, TradeModel>();
  for (const id of TRADE_IDS) {
    const key = `${id}@${seeds}`;
    let m = cache.get(key);
    if (!m) cache.set(key, (m = modelTrade(id, seeds)));
    out.set(id, m);
  }
  return out;
}
