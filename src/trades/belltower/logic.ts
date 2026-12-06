// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bell Tower (code breaking) rules, free of any rendering so they can be
 * tested.
 *
 * The old peal has been forgotten: a hidden row of bells, each place rung by
 * one of the tower's numbered bells (a higher number rings higher). The
 * ringers try a peal; every try is answered with how many bells are right
 * and in the right place, and how many more are right but in the wrong
 * place. Later peals may ring a bell more than once. An order is done when a
 * try matches the peal.
 *
 * There are no limits on tries and no timers. Hints only ever tell what the
 * answers so far already prove (see `hint`).
 *
 * From the second stage on, a peal found in no more tries than its par
 * (what a careful ringer manages three times in four), without a hint, is
 * a clean peal and pays extra goods.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderTier, tierPay } from "../orders";
import { countOf, isInt } from "../saved";

export interface Puzzle {
  /** Places in the peal. */
  slots: number;
  /** Bells to choose from, numbered 0 to bells - 1. */
  bells: number;
  /** Whether a bell may ring in more than one place. */
  repeats: boolean;
  /** The hidden peal. */
  peal: number[];
  /** Difficulty step this peal was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
}

export interface Score {
  /** Right bell in the right place. */
  exact: number;
  /** Right bell in the wrong place. */
  near: number;
}

export interface BellState extends RngState {
  puzzle: Puzzle;
  /** Peals tried so far, in order. */
  tries: number[][];
  /** The peal being set up: a bell per place, or -1 while empty. */
  draft: number[];
  /** Places a hint has proved, as the bell there (-1 if not proved). */
  known: number[];
  /** Bells a hint has proved are not in the peal. */
  ruled: number[];
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** A hint was used on this peal: it can't be a clean peal any more. */
  hinted?: true;
  /** Clean peals rung so far. */
  cleans?: number;
}

export const ASKS = [
  msg("wants the wedding peal"), msg("asks for the harvest peal"), msg("wants the boat-launching peal"), msg("asks for the fog peal"),
  msg("wants the peal for the fleet coming home"), msg("asks for the midsummer peal"), msg("wants the christening peal"),
  msg("asks for the Sunday peal"), msg("wants the peal for the fair"), msg("asks for the old new-year peal"),
] as const;

/** Off-trade resources the bell tower yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "fish"];

// ---- scoring ----

/** How a try compares with the peal. */
export function score(peal: readonly number[], guess: readonly number[]): Score {
  let exact = 0;
  const left = new Map<number, number>();
  const want = new Map<number, number>();
  for (let i = 0; i < peal.length; i++) {
    if (peal[i] === guess[i]) exact++;
    else {
      left.set(guess[i]!, (left.get(guess[i]!) ?? 0) + 1);
      want.set(peal[i]!, (want.get(peal[i]!) ?? 0) + 1);
    }
  }
  let near = 0;
  for (const [b, n] of left) near += Math.min(n, want.get(b) ?? 0);
  return { exact, near };
}

export function isSolved(s: BellState): boolean {
  const last = s.tries[s.tries.length - 1];
  return !!last && score(s.puzzle.peal, last).exact === s.puzzle.slots;
}

// ---- reasoning ----

/** Every peal the puzzle allows, in order. */
export function allPeals(p: Pick<Puzzle, "slots" | "bells" | "repeats">): number[][] {
  const out: number[][] = [];
  const cur = new Array<number>(p.slots).fill(0);
  const used = new Array<boolean>(p.bells).fill(false);
  const walk = (i: number): void => {
    if (i === p.slots) {
      out.push([...cur]);
      return;
    }
    for (let b = 0; b < p.bells; b++) {
      if (!p.repeats && used[b]) continue;
      cur[i] = b;
      used[b] = true;
      walk(i + 1);
      used[b] = false;
    }
  };
  walk(0);
  return out;
}

/** The peals that would have answered every try so far exactly as the tower did. */
export function candidates(p: Puzzle, tries: readonly (readonly number[])[]): number[][] {
  const answers = tries.map((t) => score(p.peal, t));
  return allPeals(p).filter((c) => tries.every((t, k) => {
    const a = score(c, t);
    return a.exact === answers[k]!.exact && a.near === answers[k]!.near;
  }));
}

/**
 * What a hint tells, in this order: a place every peal still possible agrees
 * on, a bell none of them rings, or else a whole peal that fits every answer
 * so far. Places and bells already proved are not told twice.
 */
export type Hint =
  | { kind: "place"; slot: number; bell: number }
  | { kind: "absent"; bell: number }
  | { kind: "try"; peal: number[] };

export function hint(s: BellState): Hint | null {
  if (isSolved(s)) return null;
  const left = candidates(s.puzzle, s.tries);
  if (left.length === 0) return null;
  for (let i = 0; i < s.puzzle.slots; i++) {
    if (s.known[i]! >= 0) continue;
    const b = left[0]![i]!;
    if (left.every((c) => c[i] === b)) return { kind: "place", slot: i, bell: b };
  }
  for (let b = 0; b < s.puzzle.bells; b++) {
    if (s.ruled.includes(b)) continue;
    if (left.every((c) => !c.includes(b))) return { kind: "absent", bell: b };
  }
  // A peal that fits, and differs from the draft if it can.
  const draft = s.draft.join();
  const fit = left.find((c) => c.join() !== draft && s.known.every((k, i) => k < 0 || c[i] === k)) ?? left[0]!;
  return { kind: "try", peal: [...fit] };
}

/** Apply a hint to the state: proved places go into the draft, ruled-out bells are noted. */
export function useHint(s: BellState, h: Hint): void {
  s.hinted = true;
  if (h.kind === "place") {
    s.known[h.slot] = h.bell;
    s.draft[h.slot] = h.bell;
    // Without repeats the bell can't stay anywhere else in the draft.
    if (!s.puzzle.repeats) s.draft.forEach((b, i) => i !== h.slot && b === h.bell && (s.draft[i] = -1));
  } else if (h.kind === "absent") {
    s.ruled.push(h.bell);
    s.ruled.sort((a, b) => a - b);
    s.draft = s.draft.map((b) => (b === h.bell ? -1 : b));
  } else {
    s.draft = [...h.peal];
  }
}

// ---- play ----

type PlaceResult = "ok" | "full" | "twice";

/** Put a bell in the first empty place of the draft. */
export function place(s: BellState, bell: number): PlaceResult {
  if (bell < 0 || bell >= s.puzzle.bells) return "full";
  if (!s.puzzle.repeats && s.draft.includes(bell)) return "twice";
  const i = s.draft.indexOf(-1);
  if (i < 0) return "full";
  s.draft[i] = bell;
  return "ok";
}

/** Empty one place of the draft. Returns false if it was empty already. */
export function clearSlot(s: BellState, i: number): boolean {
  if (s.draft[i] === undefined || s.draft[i]! < 0) return false;
  s.draft[i] = -1;
  return true;
}

export function clearDraft(s: BellState): void {
  s.draft = s.draft.map(() => -1);
}

type RingResult = "ok" | "unfinished" | "again";

/** Ring the draft as a try. Its answer is `score(peal, try)`. The draft stays, for the next try. */
export function ring(s: BellState): RingResult {
  if (s.draft.includes(-1)) return "unfinished";
  const key = s.draft.join();
  if (s.tries.some((t) => t.join() === key)) return "again";
  s.tries.push([...s.draft]);
  return "ok";
}

// ---- difficulty ----

export interface Tier {
  slots: number;
  bells: number;
  repeats: boolean;
  /**
   * Most tries for a clean peal: what a ringer who only ever tries peals
   * that fit every answer so far needs three times in four (simulated).
   */
  par: number;
}

const T = (slots: number, bells: number, repeats: boolean, par: number): Tier => ({ slots, bells, repeats, par });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(3, 4, false, 4),
  T(3, 5, false, 4),
  T(4, 5, false, 5),
  T(4, 6, false, 5),
  T(4, 5, true, 5),
  T(5, 6, false, 5),
  T(4, 6, true, 5),
  T(5, 7, false, 6),
  T(5, 6, true, 6),
  T(5, 7, true, 6),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the old progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: BellState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Goods paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function goodsFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- the clean peal ----

/** Building stage from which a clean peal pays. */
export const CLEAN_STAGE = 2;

/** Most tries for a clean peal of a puzzle. */
export const parOf = (p: Pick<Puzzle, "tier">): number => TIERS[p.tier]!.par;

/** What a clean peal pays: half an order's goods or so, more for harder peals. */
export function cleanPay(tier: number): Bundle {
  return { goods: (2 + Math.ceil(tier / 2)) * REWARD_SCALE };
}

/** Can this peal still be a clean one: past the first stage, no hint, tries to spare? */
export function cleanPossible(s: BellState): boolean {
  return (s.stage ?? 1) >= CLEAN_STAGE && !s.hinted && s.tries.length < parOf(s.puzzle);
}

/**
 * Take the clean peal's pay from a peal just found in par or better without a
 * hint: returns it (once), or null. Call before `finishPuzzle`.
 */
export function takeClean(s: BellState): Bundle | null {
  if (!isSolved(s) || s.hinted || (s.stage ?? 1) < CLEAN_STAGE || s.tries.length > parOf(s.puzzle)) return null;
  s.hinted = true;
  s.cleans = (s.cleans ?? 0) + 1;
  return cleanPay(s.puzzle.tier);
}

// ---- generation ----

function makePeal(rng: RngState, t: Tier): number[] {
  const out: number[] = [];
  while (out.length < t.slots) {
    const b = randInt(rng, 0, t.bells - 1);
    if (!t.repeats && out.includes(b)) continue;
    out.push(b);
  }
  return out;
}

export function makePuzzle(s: BellState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward: Bundle = { goods: goodsFor(tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, tier >= 5 ? 2 : 1) * REWARD_SCALE;
  const last = s.puzzle?.who;
  const who = pick(s, FOLK.filter((f) => f !== last));
  const ask = pick(s, ASKS);
  s.puzzle = { slots: t.slots, bells: t.bells, repeats: t.repeats, peal: makePeal(s, t), tier, who, ask, reward };
  s.tries = [];
  s.draft = new Array<number>(t.slots).fill(-1);
  s.known = new Array<number>(t.slots).fill(-1);
  s.ruled = [];
  delete s.hinted;
}

export function newBellTower(seed: number, stage = 1): BellState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as BellState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next one, or null if not done yet. */
export function finishPuzzle(s: BellState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----


/**
 * Restore saved bell tower state, or null if it is unusable. A broken peal is
 * replaced by a fresh one, keeping the player's progress; broken tries, draft
 * or hints are dropped.
 */
export function parseBellTower(raw: unknown, stage = 1): BellState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number") return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as BellState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const { slots, bells, repeats, peal } = p;
  const bell = (b: unknown): b is number => isInt(b, 0, (bells as number) - 1);
  const ok = isInt(slots, 2, 6) && isInt(bells, 2, 8) && typeof repeats === "boolean" && Array.isArray(peal) && peal.length === slots &&
    peal.every(bell) && (repeats || new Set(peal).size === slots);
  if (!ok) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    slots, bells, repeats, peal: [...(peal as number[])], tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.goods) s.puzzle.reward.goods = goodsFor(tier);
  const row = (v: unknown, empty: boolean): v is number[] =>
    Array.isArray(v) && v.length === slots && v.every((b) => bell(b) || (empty && b === -1));
  s.tries = Array.isArray(r.tries) && r.tries.length <= 200 ? (r.tries as unknown[]).filter((t) => row(t, false)).map((t) => [...t]) : [];
  s.draft = row(r.draft, true) ? [...r.draft] : new Array<number>(slots).fill(-1);
  // Hints must still agree with the peal.
  s.known = row(r.known, true) && r.known.every((b, i) => b < 0 || b === peal[i]) ? [...r.known] : new Array<number>(slots).fill(-1);
  if (r.hinted === true) s.hinted = true;
  if (countOf(r, "cleans") > 0) s.cleans = countOf(r, "cleans");
  s.ruled = Array.isArray(r.ruled) ? [...new Set((r.ruled as unknown[]).filter((b): b is number => bell(b) && !(peal as number[]).includes(b)))].sort((a, b) => a - b) : [];
  return s;
}
