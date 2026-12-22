// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** The whole persistent game state, plus validation and migration of loaded data. */
import { msg } from "../engine/i18n";
import { parseAnimals } from "./animals";
import { BUILDINGS } from "./buildings";
import { migrate } from "./legacy";
import { newDaily, parseDaily, type DailyState } from "./daily";
import { newDecorState, parseDecor, type DecorState } from "./decor";
import { parseStages } from "./stages";
import { RESOURCE_IDS, emptyWallet, type Wallet } from "./resources";
import { newWorksState, parseWorks, type WorksState } from "./works";

/** The save format's version: the newest step's in legacy.ts, which moves older saves over. */
export const SAVE_VERSION = 3;

export interface GameState {
  version: number;
  createdAt: number;
  updatedAt: number;
  resources: Wallet;
  restored: string[];
  /** Stage of each restored building, see stages.ts. */
  stages: Record<string, number>;
  /** The stage each building's puzzles are played at, where one was picked, see stages.ts. */
  levels: Record<string, number>;
  /** When the menu's "Unlock all" was used (ms since 1970), or 0 if it never was. */
  unlockedAll: number;
  seenIntro: boolean;
  /** Trades whose keeper has introduced them (see menu/guide.ts). */
  seenGuides: string[];
  /** Per-trade state, owned and validated by each trade. */
  trades: Record<string, unknown>;
  /** Cove Works, see works.ts. */
  works: WorksState;
  /** What comes once a day: beach finds, favours (see daily.ts). */
  daily: DailyState;
  /** Heirlooms finished in the Sail Loft and Wool Croft, by id: how often (see trades/heirlooms.ts). */
  heirlooms: Record<string, number>;
  /** The trades' rare finds, by kind: how many (see trades/finds.ts). */
  finds: Record<string, number>;
  /** The Net Mender's catch log, by kind: how many (see trades/nets/catches.ts). */
  catches: Record<string, number>;
  /** Puzzles finished in each trade, for its mastery (see mastery.ts). */
  mastery: Record<string, number>;
  /** Decorations owned and where they stand in town (see decor.ts). */
  decor: DecorState;
  /** Animals bought at the board, by id (see animals.ts). */
  animals: string[];
}

export function newGameState(now = Date.now()): GameState {
  return {
    version: SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    resources: emptyWallet(),
    restored: BUILDINGS.filter((b) => b.startsRestored).map((b) => b.id),
    stages: Object.fromEntries(BUILDINGS.filter((b) => b.startsRestored).map((b) => [b.id, 1])),
    levels: {},
    unlockedAll: 0,
    seenIntro: false,
    seenGuides: [],
    trades: {},
    works: newWorksState(),
    daily: newDaily(),
    heirlooms: {},
    finds: {},
    catches: {},
    mastery: {},
    decor: newDecorState(),
    animals: [],
  };
}

/** Introductions heard: trade ids, and "trade:topic" for a part of a trade (see TradeDef.lessons). */
function parseSeenGuides(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const trades = new Set(BUILDINGS.map((b) => b.unlocksTrade));
  const known = (id: string) => {
    const [trade, topic, ...rest] = id.split(":");
    return trades.has(trade) && rest.length === 0 && (topic === undefined || /^[a-z]{1,16}$/.test(topic));
  };
  return [...new Set(raw.filter((id): id is string => typeof id === "string" && known(id)))];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Turns untrusted JSON (from storage or an imported file) into a valid state.
 * Throws if the data is not a Tidemend save at all; repairs minor problems.
 */
export function parseState(raw: unknown): GameState {
  if (!isObj(raw)) throw new Error(msg("Save data is not an object"));
  const version = raw.version;
  if (typeof version !== "number" || version < 1) throw new Error(msg("Save data has no valid version"));
  if (version > SAVE_VERSION) throw new Error(msg("This save was made by a newer version of Tidemend"));
  migrate(raw);

  const base = newGameState();
  const resources = emptyWallet();
  if (isObj(raw.resources)) {
    for (const id of RESOURCE_IDS) {
      const n = raw.resources[id];
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) resources[id] = Math.floor(n);
    }
  }
  const known = new Set(BUILDINGS.map((b) => b.id));
  const restored = new Set(base.restored);
  if (Array.isArray(raw.restored)) {
    for (const id of raw.restored) if (typeof id === "string" && known.has(id)) restored.add(id);
  }
  return {
    version: SAVE_VERSION,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : base.createdAt,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : base.updatedAt,
    resources,
    restored: [...restored],
    stages: parseStages(raw.stages, known),
    levels: parseStages(raw.levels, known),
    unlockedAll: typeof raw.unlockedAll === "number" && Number.isFinite(raw.unlockedAll) && raw.unlockedAll > 0 ? raw.unlockedAll : 0,
    seenIntro: raw.seenIntro === true,
    seenGuides: parseSeenGuides(raw.seenGuides),
    trades: isObj(raw.trades) ? { ...raw.trades } : {},
    works: parseWorks(raw.works),
    daily: parseDaily(raw.daily),
    heirlooms: parseCounts(raw.heirlooms),
    finds: parseCounts(raw.finds),
    catches: parseCounts(raw.catches),
    mastery: parseCounts(raw.mastery),
    decor: parseDecor(raw.decor),
    animals: parseAnimals(raw.animals),
  };
}

/** Counts by short id: positive whole numbers only. */
function parseCounts(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(raw)) return out;
  for (const [id, n] of Object.entries(raw)) {
    if (id.length <= 32 && typeof n === "number" && Number.isFinite(n) && n >= 1) out[id] = Math.floor(n);
  }
  return out;
}
