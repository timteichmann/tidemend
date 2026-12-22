// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Auntie Marrow's gift: the first building is mended for free, whichever the
 * player likes. The Workshop is the only trade open at the start and mending
 * costs resources, so without it nobody could get past the Workshop but by
 * playing it.
 *
 * It waits until it is used, and it is always the first building mended (its
 * sheet asks for no resources until then). So the save needs no note of it:
 * it is open as long as only the buildings that start restored are.
 *
 * Most trades make one resource and every recipe asks for two or more, so a
 * player who only plays the building the gift mended would wait on luck for
 * the rest (and at the Wool Croft for good: no recipe is met by what it
 * pays). So until a second building is mended, that trade's puzzles bring a
 * little of what the closest recipe lacks (see giftHelp).
 */
import { BUILDINGS, getBuilding } from "./buildings";
import { addBundle, bundleSize, canAfford } from "./economy";
import { RESOURCE_IDS, REWARD_SCALE, type Bundle, type Wallet } from "./resources";
import { savedFor } from "./stages";
import type { StageHost } from "./stages";

/** Buildings a sign points out while the gift waits: three very different puzzles. */
export const GIFT_IDEAS: readonly string[] = ["orchard", "garden", "tavern"];

const mended = (h: Pick<StageHost, "restored">) => BUILDINGS.filter((b) => !b.startsRestored && h.restored.includes(b.id));

/** The gift is still to be used: nothing has been mended yet. */
export function giftOpen(h: Pick<StageHost, "restored">): boolean {
  return mended(h).length === 0;
}

/** Mend building `id` with the gift. Returns false if it is used up or the building needs no mending. */
export function useGift(h: Pick<StageHost, "restored" | "stages">, id: string): boolean {
  if (!giftOpen(h) || getBuilding(id).startsRestored) return false;
  h.restored.push(id);
  h.stages[id] = 1;
  return true;
}

/**
 * What Auntie Marrow adds to `pay`, just earned by finishing a puzzle of
 * `trade`: some of what the closest mending recipe lacks most. Nothing once
 * a second building is mended or can be paid for, nor in the Workshop, whose
 * orders cover recipes by themselves.
 */
export function giftHelp(h: Pick<StageHost, "restored" | "resources">, trade: string, pay: Bundle): Bundle {
  const done = mended(h);
  if (done.length !== 1 || done[0]!.unlocksTrade !== trade || bundleSize(pay) === 0) return {};
  const wallet = addBundle({ ...h.resources }, pay) as Wallet;
  let closest: Bundle = {};
  let saved = -1;
  for (const b of BUILDINGS) {
    if (h.restored.includes(b.id)) continue;
    for (const r of b.recipes) {
      if (canAfford(wallet, r)) return {};
      const s = savedFor(wallet, [r]);
      if (s > saved) {
        saved = s;
        closest = r;
      }
    }
  }
  const short = (id: (typeof RESOURCE_IDS)[number]) => (closest[id] ?? 0) - wallet[id];
  const most = RESOURCE_IDS.reduce((a, b) => (short(b) > short(a) ? b : a));
  return short(most) > 0 ? { [most]: REWARD_SCALE } : {};
}
