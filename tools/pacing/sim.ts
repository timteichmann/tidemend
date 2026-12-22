// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The pacing simulator: plays Tidemend's economy from a fresh save until
 * every building is restored and at the last stage, a minute of play at a
 * time, and notes when each building got there, where the player stood with
 * nothing new to buy for a long while (a wall), and what was left over.
 *
 * Everything that costs or pays comes from the game's own modules: the
 * buildings and their recipes, the upgrade scaling, the exchange, beach
 * finds, favours, tide puzzles and mastery gifts. What a trade pays per
 * payout comes from its real deals (model.ts). The one invented number is
 * how fast a player earns: TARGET_PER_MINUTE (pay.ts), times `speed`.
 *
 * See tools/pacing/README.md (or the report) for each assumption.
 */
import { BUILDINGS, type BuildingDef } from "../../src/core/buildings";
import { dayFromNumber, dayNumber } from "../../src/core/days";
import { addBundle, bundleSize, canAfford, grant, spend } from "../../src/core/economy";
import { giveFavour, offerFavour, type OpenTrade } from "../../src/core/favours";
import { pickUp, washUp } from "../../src/core/beach";
import { getKeepsake } from "../../src/core/beach";
import { useGift } from "../../src/core/gift";
import { MASTERY_TIERS, masteryAt, masteryGift } from "../../src/core/mastery";
import { RESOURCE_IDS, emptyWallet, type Bundle, type ResourceId, type Wallet } from "../../src/core/resources";
import { seasonOf } from "../../src/core/seasons";
import { STAGES, nextUpgrade, savedFor, stageOf, upgrade } from "../../src/core/stages";
import { newGameState, type GameState } from "../../src/core/state";
import { tideOn } from "../../src/core/tide";
import { WORKS, contributeAll, exchange, exchangeRate, finishProject, stillNeeded, takeCargo, withPerks, worksUnlocked } from "../../src/core/works";
import { TARGET_PER_MINUTE } from "../../src/trades/pay";
import type { TradeModel } from "./model";

export type Profile =
  | { kind: "balanced" }
  | { kind: "greedy" }
  | { kind: "avoider"; avoid: string }
  | { kind: "pair"; pair: readonly [string, string] };

export function profileName(p: Profile): string {
  switch (p.kind) {
    case "balanced": return "balanced";
    case "greedy": return "greedy";
    case "avoider": return `avoids ${p.avoid}`;
    case "pair": return `only ${p.pair[0]}+${p.pair[1]}`;
  }
}

export interface SimOptions {
  profile: Profile;
  /** How fast the player earns, as a multiple of TARGET_PER_MINUTE. */
  speed: number;
  models: Map<string, TradeModel>;
  /** Minutes of play a day: when the beach, favours and the tide puzzle come round. */
  minutesPerDay?: number;
  /** The first day of play (YYYY-MM-DD), for the beach's dates. */
  startDay?: string;
  /** Stop after this much play, finished or not. */
  capMinutes?: number;
  /** Let a trade's rate grow with its payout size from stage to stage, instead of staying at the target. */
  stagePay?: boolean;
  /** A stretch with nothing new affordable longer than this is a wall. */
  wallMinutes?: number;
  /** Once the town is finished, go on to pay for the Cove Works ladder (perks and the ship's crates included). */
  works?: boolean;
  /** The building Auntie Marrow's gift mends at the start (core/gift.ts); without it, the gift is never used. The little extra that follows it (giftHelp) is left out. */
  gift?: string;
  /** Payout size per finished puzzle to count mastery with, where the dealt one is not typical (see pacing.test.ts). */
  puzzleSize?: Record<string, number>;
}

export interface Wall {
  /** Minute of play the stretch began. */
  start: number;
  minutes: number;
  /** What the player was saving for, and the resource that held it up most. */
  target: string;
  blocking: ResourceId;
  /** How it ended: something got affordable, a swap at the exchange made it so, or the run ended. */
  ended: "earned" | "exchange" | "cap";
}

export interface Swap {
  t: number;
  from: ResourceId;
  to: ResourceId;
  /** Bought, and paid at `rate` each. */
  n: number;
  rate: number;
  /** Made while paying for the works, after the town was finished. */
  works?: boolean;
}

export interface SimResult {
  profile: string;
  speed: number;
  finished: boolean;
  /** Minutes of play until the last building reached the last stage (or the cap). */
  minutes: number;
  /** Minute each building was restored (index 0) and reached stages 2..STAGES (index 1..). */
  timeline: Record<string, number[]>;
  walls: Wall[];
  swaps: Swap[];
  /** Stalls that a swap ended before they became walls. */
  stallsSwapped: number;
  earned: Wallet;
  spent: Wallet;
  /** Lost at the exchange: paid out more than bought. */
  swapLoss: Wallet;
  /** Earned, spent and lost at the exchange until the town was finished. */
  atTown?: { earned: Wallet; spent: Wallet; swapLoss: Wallet };
  /** In the wallet when the town was finished (or at the cap). */
  left: Wallet;
  /** Minutes played in each trade. */
  played: Record<string, number>;
  /** What could not be reached by the cap. */
  unreached: string[];
  /** Mastery milestones reached, by trade. */
  mastery: Record<string, number>;
  /** Resources from outside the trades' own payouts. */
  extras: { beach: number; favours: number; tide: number; mastery: number; perks: number; cargo: number };
  /** With `works`: minute of play each work of the ladder was finished. */
  worksAt: number[];
}

interface Target {
  label: string;
  building: string;
  /** 1 for a restore, else the stage it raises to. */
  stage: number;
  recipes: readonly Bundle[];
}

const DEFAULTS = { minutesPerDay: 60, startDay: "2027-01-04", capMinutes: 400 * 60, wallMinutes: 20 };

/** The trade a building opens. */
const tradeOf = (b: BuildingDef) => b.unlocksTrade ?? "";

export function simulate(o: SimOptions): SimResult {
  const opt = { ...DEFAULTS, ...o };
  const st: GameState = newGameState(0);
  const result: SimResult = {
    profile: profileName(opt.profile),
    speed: opt.speed,
    finished: false,
    minutes: 0,
    timeline: Object.fromEntries(BUILDINGS.map((b) => [b.id, b.startsRestored ? [0] : []])),
    walls: [],
    swaps: [],
    stallsSwapped: 0,
    earned: emptyWallet(),
    spent: emptyWallet(),
    swapLoss: emptyWallet(),
    left: emptyWallet(),
    played: {},
    unreached: [],
    mastery: {},
    extras: { beach: 0, favours: 0, tide: 0, mastery: 0, perks: 0, cargo: 0 },
    worksAt: [],
  };
  const puzzles: Record<string, number> = {};
  const payouts: Record<string, number> = {};
  let townDone = 0;
  let rr = 0;
  let lastBuy = 0;
  /** The wall being sat out, once a stall is longer than wallMinutes. */
  let wall: Wall | null = null;
  let swappedThisStall = false;

  const openTrades = () => BUILDINGS.filter((b) => b.unlocksTrade && st.restored.includes(b.id)).map(tradeOf);
  const allowed = (trade: string): boolean => {
    const p = opt.profile;
    if (p.kind === "avoider") return trade !== p.avoid;
    return true;
  };
  const stageOfTrade = (trade: string) => stageOf(st, BUILDINGS.find((b) => b.unlocksTrade === trade)!.id);
  const model = (trade: string) => {
    const m = opt.models.get(trade);
    if (!m) throw new Error(`no model for ${trade}`);
    return m;
  };
  /** Resources a minute of `trade` brings at its stage. */
  const perMinute = (trade: string): Record<ResourceId, number> => {
    const m = model(trade);
    const s = m.stages[stageOfTrade(trade) - 1]!;
    const rate = TARGET_PER_MINUTE * opt.speed * (opt.stagePay ? s.size / m.stages[0]!.size : 1);
    return Object.fromEntries(RESOURCE_IDS.map((id) => [id, rate * s.share[id]])) as Record<ResourceId, number>;
  };

  const targets = (): Target[] => {
    const out: Target[] = [];
    for (const b of BUILDINGS) {
      if (!st.restored.includes(b.id)) out.push({ label: `restore ${b.id}`, building: b.id, stage: 1, recipes: b.recipes });
      else {
        const s = stageOf(st, b.id);
        if (s < STAGES) out.push({ label: `${b.id} to stage ${s + 1}`, building: b.id, stage: s + 1, recipes: nextUpgrade(st, b.id) });
      }
    }
    return out;
  };

  /** The target the player is closest to paying for, and its closest recipe. */
  const closest = (ts: Target[]): { t: Target; recipe: Bundle } | null => {
    let best: { t: Target; recipe: Bundle; saved: number } | null = null;
    for (const t of ts) {
      for (const r of t.recipes) {
        const saved = savedFor(st.resources, [r]);
        if (!best || saved > best.saved) best = { t, recipe: r, saved };
      }
    }
    return best;
  };

  /** Favourite buildings of a pair player, restored first. */
  const favourite = (t: Target): boolean => {
    const p = opt.profile;
    if (p.kind !== "pair") return false;
    const b = BUILDINGS.find((x) => x.id === t.building)!;
    return p.pair.includes(tradeOf(b));
  };

  /** Order of buying: restores first (a pair player's favourites before all), then the lowest stages. */
  const priority = (t: Target) => (favourite(t) && t.stage === 1 ? 0 : t.stage === 1 ? 1 : 1 + t.stage);

  /** The affordable recipe that leans least on what the wallet holds little of. */
  const pickRecipe = (recipes: readonly Bundle[]): number => {
    let best = -1;
    let bestPressure = Infinity;
    recipes.forEach((r, i) => {
      if (!canAfford(st.resources, r)) return;
      let pressure = 0;
      for (const id of RESOURCE_IDS) if (r[id]) pressure += r[id]! / Math.max(1, st.resources[id]);
      if (pressure < bestPressure) {
        bestPressure = pressure;
        best = i;
      }
    });
    return best;
  };

  const buy = (t: number): boolean => {
    let bought = false;
    for (;;) {
      const ts = targets().sort((a, b) => priority(a) - priority(b));
      let done = false;
      for (const target of ts) {
        const i = pickRecipe(target.recipes);
        if (i < 0) continue;
        const cost = target.recipes[i]!;
        const before = { ...st.resources };
        if (target.stage === 1) {
          if (!spend(st.resources, cost)) continue;
          st.restored.push(target.building);
          st.stages[target.building] = 1;
        } else if (!upgrade(st, target.building, i)) continue;
        for (const id of RESOURCE_IDS) result.spent[id] += before[id] - st.resources[id];
        result.timeline[target.building]![target.stage - 1] = t;
        done = bought = true;
        break;
      }
      if (!done) return bought;
    }
  };

  /** Swap surplus at the exchange to pay the closest target, if that pays it in full. */
  const trySwap = (t: number): boolean => {
    if (!worksUnlocked(st)) return false;
    const c = closest(targets());
    if (!c) return false;
    const rate = exchangeRate(st.works);
    const need: [ResourceId, number][] = RESOURCE_IDS.filter((id) => (c.recipe[id] ?? 0) > st.resources[id]).map((id) => [id, c.recipe[id]! - st.resources[id]]);
    // What the recipe doesn't ask for can be swapped away.
    const spare = Object.fromEntries(RESOURCE_IDS.map((id) => [id, c.recipe[id] ? 0 : st.resources[id]])) as Wallet;
    const plan: Swap[] = [];
    for (const [to, n] of need) {
      let left = n;
      while (left > 0) {
        const from = RESOURCE_IDS.reduce((a, b) => (spare[b] > spare[a] ? b : a));
        const k = Math.min(left, Math.floor(spare[from] / rate));
        if (k <= 0) return false;
        spare[from] -= k * rate;
        left -= k;
        plan.push({ t, from, to, n: k, rate });
      }
    }
    for (const s of plan) {
      exchange(st, s.from, s.to, s.n);
      result.swapLoss[s.from] += s.n * s.rate;
      result.swapLoss[s.to] -= s.n;
      result.swaps.push(s);
    }
    return plan.length > 0;
  };

  /** The resource that keeps the closest target out of reach longest at the current income. */
  const blocking = (c: { recipe: Bundle }, income: Record<ResourceId, number>): ResourceId => {
    let worst: ResourceId = RESOURCE_IDS[0];
    let worstT = -1;
    for (const id of RESOURCE_IDS) {
      const short = (c.recipe[id] ?? 0) - st.resources[id];
      if (short <= 0) continue;
      const time = income[id] > 1e-9 ? short / income[id] : Infinity;
      if (time > worstT) {
        worstT = time;
        worst = id;
      }
    }
    return worst;
  };

  const chooseTrade = (): string | null => {
    const open = openTrades();
    let pool = open.filter(allowed);
    const p = opt.profile;
    let greedy = p.kind === "greedy";
    if (p.kind === "pair") {
      const fav = pool.filter((t) => p.pair.includes(t));
      // Until both favourites are open, play whatever gets them open soonest.
      if (fav.length === 2) pool = fav;
      else greedy = true;
    }
    if (!pool.length) return null;
    if (greedy) {
      const ts = targets();
      const c = closest(p.kind === "pair" && ts.some((t) => favourite(t) && t.stage === 1) ? ts.filter((t) => favourite(t) && t.stage === 1) : ts);
      if (c) {
        let best: string | null = null;
        let bestGain = 0;
        for (const trade of pool) {
          const e = perMinute(trade);
          let gain = 0;
          for (const id of RESOURCE_IDS) gain += Math.min(e[id], Math.max(0, (c.recipe[id] ?? 0) - st.resources[id]));
          if (gain > bestGain + 1e-9) {
            bestGain = gain;
            best = trade;
          }
        }
        if (best) return best;
      }
    }
    return pool[rr++ % pool.length]!;
  };

  const newDay = (dayIndex: number) => {
    const day = dayFromNumber(dayNumber(opt.startDay) + dayIndex);
    const b = st.daily.beach;
    washUp(b, day, seasonOf);
    for (const f of [...b.finds]) {
      const got = pickUp(b, f.x);
      if (!got) continue;
      const gift = getKeepsake(got.keepsake.id)!.gift;
      grant(st.resources, gift);
      for (const [id, n] of Object.entries(gift) as [ResourceId, number][]) result.earned[id] += n;
      result.extras.beach += bundleSize(gift);
    }
    const open: OpenTrade[] = BUILDINGS.filter((x) => x.unlocksTrade && st.restored.includes(x.id)).map((x) => ({
      building: x.id,
      produces: model(tradeOf(x)).produces,
      stage: stageOf(st, x.id),
    }));
    const fav = st.daily.favours;
    offerFavour(fav, day, open);
    const f = fav.open;
    const given = giveFavour(fav, st.resources, day);
    if (given && f) {
      result.spent[f.want] += f.n;
      for (const [id, n] of Object.entries(f.pay) as [ResourceId, number][]) result.earned[id] += n;
      result.extras.favours += bundleSize(f.pay) - f.n;
    }
    const cargo = takeCargo(st, day);
    if (cargo) {
      for (const [id, n] of Object.entries(cargo) as [ResourceId, number][]) result.earned[id] += n;
      result.extras.cargo += bundleSize(cargo);
    }
    const tide = st.daily.tide;
    tideOn(tide, day, openTrades());
    if (tide.trade && allowed(tide.trade)) {
      // A tide puzzle pays double: one more payout of the trade on top of its own.
      const s = model(tide.trade).stages[stageOfTrade(tide.trade) - 1]!;
      for (const id of RESOURCE_IDS) {
        st.resources[id] += s.mean[id];
        result.earned[id] += s.mean[id];
      }
      result.extras.tide += s.size;
    }
  };

  const remaining = () => targets().length;
  let day = 0;
  if (opt.gift) {
    if (!useGift(st, opt.gift)) throw new Error(`the gift can't mend ${opt.gift}`);
    result.timeline[opt.gift]![0] = 0;
  }
  newDay(0);
  for (let t = 1; t <= opt.capMinutes; t++) {
    const trade = chooseTrade();
    if (trade) {
      const e = perMinute(trade);
      for (const id of RESOURCE_IDS) {
        st.resources[id] += e[id];
        result.earned[id] += e[id];
      }
      result.played[trade] = (result.played[trade] ?? 0) + 1;
      const m = model(trade);
      const s = m.stages[stageOfTrade(trade) - 1]!;
      const size = opt.puzzleSize?.[trade] ?? s.size;
      // Perks of finished works come per payout: one call of the game's own withPerks for each whole payout.
      if (st.works.done > 0) {
        payouts[trade] = (payouts[trade] ?? 0) + (TARGET_PER_MINUTE * opt.speed * (opt.stagePay ? s.size / m.stages[0]!.size : 1)) / s.size;
        for (; payouts[trade]! >= 1; payouts[trade]!--) {
          const base = Object.fromEntries(RESOURCE_IDS.map((id) => [id, s.mean[id]])) as Bundle;
          const got = withPerks(st, base);
          for (const id of RESOURCE_IDS) {
            const extra = (got[id] ?? 0) - (base[id] ?? 0);
            st.resources[id] += extra;
            result.earned[id] += extra;
            result.extras.perks += extra;
          }
        }
      }
      const before = puzzles[trade] ?? 0;
      const after = before + (TARGET_PER_MINUTE * opt.speed * (opt.stagePay ? s.size / m.stages[0]!.size : 1)) / size;
      puzzles[trade] = after;
      const at = masteryAt(trade);
      for (let k = 0; k < MASTERY_TIERS; k++) {
        if (before < at[k]! && after >= at[k]!) {
          const gift = masteryGift(k + 1, m.produces);
          grant(st.resources, gift);
          for (const [id, n] of Object.entries(gift) as [ResourceId, number][]) result.earned[id] += n;
          result.extras.mastery += bundleSize(gift);
          result.mastery[trade] = k + 1;
        }
      }
    }
    if (Math.floor(t / opt.minutesPerDay) > day) newDay(++day);

    if (townDone) {
      let paid: Bundle = contributeAll(st);
      // Whatever the project no longer needs (all of it is paid) goes to the exchange for what it needs most.
      {
        const needed = RESOURCE_IDS.filter((id) => stillNeeded(st.works, id) > 0).sort((a, b) => stillNeeded(st.works, b) - stillNeeded(st.works, a));
        const rate = exchangeRate(st.works);
        for (const to of needed) {
          for (const from of RESOURCE_IDS) {
            if (stillNeeded(st.works, from) > 0 || st.resources[from] < rate) continue;
            const n = exchange(st, from, to, stillNeeded(st.works, to));
            if (n > 0) {
              result.swaps.push({ t, from, to, n, rate, works: true });
              result.swapLoss[from] += n * rate;
              result.swapLoss[to] -= n;
            }
          }
        }
        paid = addBundle(paid, contributeAll(st));
      }
      for (const [id, n] of Object.entries(paid) as [ResourceId, number][]) result.spent[id] += n;
      if (Object.keys(paid).length) lastBuy = t;
      if (finishProject(st.works)) result.worksAt.push(t);
      if (st.works.done >= WORKS.length) break;
      continue;
    }

    let bought = buy(t);
    const stall = t - lastBuy;
    if (!bought && stall >= opt.wallMinutes && !swappedThisStall) {
      swappedThisStall = true;
      if (trySwap(t) && buy(t)) {
        bought = true;
        if (wall) wall.ended = "exchange";
        else result.stallsSwapped++;
      }
    }
    if (!bought && stall > opt.wallMinutes && !wall) {
      const c = closest(targets());
      const income = trade ? perMinute(trade) : (emptyWallet() as Record<ResourceId, number>);
      wall = { start: lastBuy, minutes: 0, target: c?.t.label ?? "?", blocking: c ? blocking(c, income) : "timber", ended: "earned" };
    }
    if (bought) {
      if (wall) {
        wall.minutes = t - wall.start;
        result.walls.push(wall);
      }
      wall = null;
      lastBuy = t;
      swappedThisStall = false;
      // A swap can be tried again after another full stall.
    } else if (swappedThisStall && stall >= 2 * opt.wallMinutes && (stall - opt.wallMinutes) % opt.wallMinutes === 0) {
      swappedThisStall = false;
    }
    result.minutes = t;
    if (!remaining()) {
      result.finished = true;
      townDone = t;
      result.left = { ...st.resources };
      result.atTown = { earned: { ...result.earned }, spent: { ...result.spent }, swapLoss: { ...result.swapLoss } };
      if (wall) {
        wall.minutes = t - wall.start;
        result.walls.push(wall);
        wall = null;
      }
      if (!opt.works) break;
    }
  }
  if (wall) {
    wall.minutes = result.minutes - wall.start;
    wall.ended = "cap";
    result.walls.push(wall);
  }
  result.unreached = targets().map((t) => t.label);
  if (!result.finished) result.left = { ...st.resources };
  return result;
}
