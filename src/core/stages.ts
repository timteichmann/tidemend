// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Building stages: every restored building can be upgraded, step by step, up
 * to the same last stage. A stage sets how demanding its trade's puzzles are
 * and so how much they pay, and each one dresses the building up a little
 * more on the map (see town/buildingArt.ts).
 *
 * Restoring a building puts it at stage 1. Each upgrade is paid with resources:
 * any one of the building's mending recipes (or, for buildings that start
 * restored, its `upgrades`), scaled up for the stage. So the soft
 * interdependence of the mending recipes carries over: a player who skips any
 * one trade can still upgrade everything.
 *
 * A trade plays at its building's stage unless the player picks a lower one
 * (see levelOf), so an upgrade never takes the easier puzzles away. The menu
 * can also unlock every building and stage at once (see unlockAll).
 */
import { BUILDINGS, getBuilding, type BuildingDef } from "./buildings";
import { spend } from "./economy";
import { RESOURCE_IDS, type Bundle, type Wallet } from "./resources";

/** Stages per building: 1 when restored, then STAGES - 1 upgrades. The same for every building. */
export const STAGES = 5;

/** How many times its base recipe the upgrade to stage 2, 3, 4 and 5 costs. */
const UPGRADE_SCALE: readonly number[] = [5, 10, 20, 35];

/** The state stages live in: which buildings are restored and their stages. */
export interface StageHost {
  resources: Wallet;
  restored: string[];
  /**
   * Stage of each restored building (1..STAGES). Saves from before stages
   * lack entries; a trade fills its building's in from its old progress the
   * first time it opens (see trades/stage.ts). Until then it counts as 1.
   */
  stages: Record<string, number>;
  /** The stage each building's puzzles are played at, where the player has picked one (see levelOf). */
  levels: Record<string, number>;
}

export const clampStage = (n: unknown): number =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(1, Math.min(STAGES, Math.floor(n))) : 1;

/** A building's stage: 0 while derelict, else 1..STAGES. */
export function stageOf(h: Pick<StageHost, "restored" | "stages">, id: string): number {
  if (!h.restored.includes(id)) return 0;
  return clampStage(h.stages[id]);
}

/** The stage a building's puzzles are played at: the one picked, never past its own; its own if none is. 0 while derelict. */
export function levelOf(h: Pick<StageHost, "restored" | "stages" | "levels">, id: string): number {
  const s = stageOf(h, id);
  const picked = h.levels[id];
  return picked === undefined ? s : Math.min(s, clampStage(picked));
}

/** Play building `id`'s puzzles at `level`, any stage it has reached. Returns whether that changed anything. */
export function setLevel(h: Pick<StageHost, "restored" | "stages" | "levels">, id: string, level: number): boolean {
  if (!Number.isInteger(level) || level < 1 || level > stageOf(h, id) || level === levelOf(h, id)) return false;
  h.levels[id] = level;
  return true;
}

/** Every building is mended and at the last stage. */
export function allUnlocked(h: Pick<StageHost, "restored" | "stages">): boolean {
  return BUILDINGS.every((b) => stageOf(h, b.id) === STAGES);
}

/**
 * Mend every building and raise it to the last stage, for nothing. Puzzles
 * stay at the stage they were played at (the first, in trades just opened):
 * the harder ones are there to be picked.
 */
export function unlockAll(h: Pick<StageHost, "restored" | "stages" | "levels">): void {
  for (const { id } of BUILDINGS) {
    h.levels[id] = Math.max(1, levelOf(h, id));
    if (!h.restored.includes(id)) h.restored.push(id);
    h.stages[id] = STAGES;
  }
}

/** The recipes an upgrade is scaled from. */
function baseRecipes(b: BuildingDef): Bundle[] {
  return b.upgrades ?? b.recipes;
}

/** Ways to pay for the upgrade to `stage` (2..STAGES); any one will do. */
export function upgradeRecipes(b: BuildingDef, stage: number): Bundle[] {
  const k = UPGRADE_SCALE[stage - 2];
  if (k === undefined) return [];
  // The town asks for these for every building on every frame: worked out once, and frozen,
  // as every caller shares them.
  let byStage = upgradeCache.get(b);
  if (!byStage) upgradeCache.set(b, (byStage = new Map()));
  let recipes = byStage.get(stage);
  if (!recipes) {
    recipes = Object.freeze(baseRecipes(b).map((r) => Object.freeze(Object.fromEntries(Object.entries(r).map(([id, n]) => [id, n * k])) as Bundle))) as Bundle[];
    byStage.set(stage, recipes);
  }
  return recipes;
}

const upgradeCache = new WeakMap<BuildingDef, Map<number, Bundle[]>>();

/** Recipes for the building's next stage, or [] when it is derelict or at the last stage. */
export function nextUpgrade(h: Pick<StageHost, "restored" | "stages">, id: string): Bundle[] {
  const s = stageOf(h, id);
  return s === 0 ? [] : upgradeRecipes(getBuilding(id), s + 1);
}

/**
 * How much of an upgrade is saved up, 0 to 1: the share of the closest
 * recipe's cost the wallet covers (counting no more of a resource than the
 * recipe asks). 1 exactly when some recipe can be paid; 0 when there is none.
 */
export function savedFor(wallet: Wallet, recipes: readonly Bundle[]): number {
  let best = 0;
  for (const r of recipes) {
    let have = 0;
    let need = 0;
    // Walks RESOURCE_IDS rather than entries(): trades call this every frame.
    for (const id of RESOURCE_IDS) {
      const n = r[id] ?? 0;
      if (n <= 0) continue;
      have += Math.min(wallet[id], n);
      need += n;
    }
    if (need > 0) best = Math.max(best, have / need);
  }
  return best;
}

/**
 * Pay recipe `recipe` and raise the building a stage. Its puzzles go along,
 * unless the player has picked an easier stage than it had. Returns the new stage, or 0 if that failed.
 */
export function upgrade(h: StageHost, id: string, recipe: number): number {
  const cost = nextUpgrade(h, id)[recipe];
  if (!cost || !spend(h.resources, cost)) return 0;
  if (levelOf(h, id) === stageOf(h, id)) delete h.levels[id];
  const s = stageOf(h, id) + 1;
  h.stages[id] = s;
  return s;
}

/** Validated stages (or levels) from untrusted save data. */
export function parseStages(raw: unknown, known: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [id, n] of Object.entries(raw)) if (known.has(id) && typeof n === "number") out[id] = clampStage(n);
  return out;
}
