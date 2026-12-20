// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Heirlooms: the old emblems and patterns of the cove's guilds. From the
 * second stage on, now and then one turns up in the Sail Loft as a sail to
 * stitch or in the Wool Croft as a picture to unpick. Finishing one pays
 * extra cloth, and the first of each kind goes into the logbook (the
 * notice board's Finds tab), counted in `GameState.heirlooms`.
 *
 * They are drawn like the motifs (sailloft/motifs.ts): a palette key per
 * square, "." for plain canvas, every one solvable by line logic alone
 * (heirlooms.test.ts checks). There are some of every size the two trades
 * use from the second stage on, 6 to 10 squares across.
 */
import { msg } from "../engine/i18n";
import type { Game } from "../core/game";
import { REWARD_SCALE, type Bundle } from "../core/resources";
import { nextRandom, pick, type RngState } from "../engine/rng";
import type { Motif } from "./sailloft/motifs";
import { scalePay } from "./pay";

export const HEIRLOOMS: readonly Motif[] = [
  { id: "heirloom_lantern", name: msg("the lamplighters' lantern"), mirror: false, rows: [
    "..tt..",
    ".t..t.",
    "tttttt",
    ".tggt.",
    ".tggt.",
    "tttttt",
  ] },
  { id: "heirloom_barrel", name: msg("the coopers' barrel"), mirror: false, rows: [
    ".ccccc.",
    "ttttttt",
    "cdcdcdc",
    "ttttttt",
    "cdcdcdc",
    "ttttttt",
    ".ccccc.",
  ] },
  { id: "heirloom_bell", name: msg("the ringers' bell"), mirror: false, rows: [
    "...h...",
    "..ggg..",
    ".ggggg.",
    ".ggggg.",
    ".gfggg.",
    "hhhhhhh",
    "...h...",
  ] },
  { id: "heirloom_knot", name: msg("the weavers' cross"), mirror: false, rows: [
    ".dddddd.",
    "dd.dd.dd",
    "d..dd..d",
    "dddddddd",
    "dddddddd",
    "d..dd..d",
    "dd.dd.dd",
    ".dddddd.",
  ] },
  { id: "heirloom_fish", name: msg("the net menders' fish"), mirror: false, rows: [
    "...44..4",
    ".44444.4",
    "4604444.",
    "4444444.",
    "4444444.",
    ".44444.4",
    "...44..4",
    "..444...",
  ] },
  { id: "heirloom_compass", name: msg("the shipwrights' compass rose"), mirror: false, rows: [
    "....i....",
    "...iii...",
    "...iii...",
    ".3..6..3.",
    "i666g666i",
    ".3..6..3.",
    "...iii...",
    "...iii...",
    "....i....",
  ] },
  { id: "heirloom_seal", name: msg("the old harbour seal"), mirror: false, rows: [
    "..33333..",
    ".3..t..3.",
    "3.ttttt.3",
    "3...t...3",
    "3...t...3",
    "3t..t..t3",
    "3tt.t.tt3",
    ".3ttttt3.",
    "..33333..",
  ] },
  { id: "heirloom_crest", name: msg("the cove's crest"), mirror: false, rows: [
    "iiiiiiiiii",
    "i....6...i",
    "i...66...i",
    "i..666...i",
    "i.6666...i",
    "i....c...i",
    "icccccccci",
    "i.cccccc.i",
    ".i333333i.",
    "..iiiiii..",
  ] },
  { id: "heirloom_lighthouse", name: msg("the first lighthouse"), mirror: false, rows: [
    "....gg....",
    "...0000...",
    "...6ii6...",
    "...i66i...",
    "...6ii6...",
    "...i66i...",
    "..6ii6i6..",
    "..i66i66..",
    ".88888888.",
    "3333333333",
  ] },
];

/** Building stage from which heirlooms turn up. */
export const HEIRLOOM_STAGE = 2;
/** Chance that a picture is an heirloom, when one of its size is still to be found. */
export const HEIRLOOM_CHANCE = 0.15;
/**
 * Of those, the share that may still be one when every heirloom of the size is
 * already in the logbook: found ones come back now and then, about as often as
 * any one picture, not every few sails.
 */
export const FOUND_HEIRLOOM_SHARE = 0.2;

export const isHeirloom = (id: string): boolean => HEIRLOOMS.some((h) => h.id === id);

/**
 * Now and then, from the second stage on, an heirloom `size` squares across
 * instead of the usual motif; null otherwise. One not yet in the logbook
 * (`found`, ids) comes first; none shown lately (`recent`) comes again.
 * Draws from `rng` only past the first stage, so first-stage pictures stay
 * as they were.
 */
export function maybeHeirloom(rng: RngState, stage: number | undefined, size: number, found: readonly string[] = [], recent: readonly string[] = []): Motif | null {
  if ((stage ?? 1) < HEIRLOOM_STAGE) return null;
  const sized = HEIRLOOMS.filter((h) => h.rows.length === size && !recent.includes(h.id));
  if (!sized.length || nextRandom(rng) >= HEIRLOOM_CHANCE) return null;
  const fresh = sized.filter((h) => !found.includes(h.id));
  if (fresh.length) return pick(rng, fresh);
  return nextRandom(rng) < FOUND_HEIRLOOM_SHARE ? pick(rng, sized) : null;
}

/** The heirlooms in the logbook, as `maybeHeirloom` takes them. */
export const foundHeirlooms = (game: Pick<Game, "state">): string[] => Object.keys(game.state.heirlooms).filter((id) => game.state.heirlooms[id]! > 0);

/** What finishing an heirloom in `trade` pays: more at later stages. */
export function heirloomPay(trade: string, stage: number | undefined): Bundle {
  return scalePay(trade, { cloth: (2 + Math.max(1, Math.min(5, stage ?? 1))) * REWARD_SCALE });
}

/**
 * A picture `id` finished in `trade` at `stage`: if it is an heirloom, note it in the
 * logbook and return what it pays (not granted yet) and whether it is the
 * first of its kind; null otherwise.
 */
export function takeHeirloom(game: Pick<Game, "state">, trade: string, id: string, stage: number | undefined): { first: boolean; pay: Bundle } | null {
  if (!isHeirloom(id)) return null;
  const found = game.state.heirlooms;
  found[id] = (found[id] ?? 0) + 1;
  return { first: found[id] === 1, pay: heirloomPay(trade, stage) };
}
