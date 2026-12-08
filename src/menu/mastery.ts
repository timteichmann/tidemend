// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A trade's mastery milestone reached (core/mastery.ts): its gift is paid
 * and its decoration given at once, then its keeper says thanks in the
 * guide's dialog box, a moment later so the puzzle's own celebration plays first.
 */
import { lower, msg, t } from "../engine/i18n";
import { audio } from "../engine/audio";
import { hostOf } from "../core/characters";
import { decorOfTrade, giveDecor } from "../core/decor";
import { entries } from "../core/economy";
import type { Game } from "../core/game";
import { MASTERY_TIERS, masteryGift } from "../core/mastery";
import { RESOURCES, type Bundle } from "../core/resources";
import { getTrade } from "../trades/registry";

/** Seconds after the payout the keeper starts talking. */
const NOTE_WAIT = 2.2;

const THANKS: readonly (readonly string[])[] = [
  [msg("You've got the knack of it now, I can tell! Here's a little something from me, to say thank you.")],
  [
    msg("Look at you, a real hand at it! I've made you something for the town: {item}."),
    msg("Tap Decorate in town and put it up wherever you like. And here's a bit extra to go with it."),
  ],
  [
    msg("There's nothing left I could teach you. A gold ribbon for the sign, so the whole cove knows!"),
    msg("And this, from the bottom of my heart. The cove is lucky to have you."),
  ],
];

/** Pay out and announce milestone `tier` of `tradeId`. */
export function celebrateMastery(game: Game, tradeId: string, tier: number): void {
  const trade = getTrade(tradeId);
  if (!trade) return;
  const gift = masteryGift(tier, trade.produces);
  game.gift(gift);
  const item = tier === 2 ? decorOfTrade(tradeId) : undefined;
  if (item) giveDecor(game.state, item.id);
  game.save();
  audio.sfx("reward");
  game.toasts.show(t("{trade}: mastery {n} of {tiers}!", { trade: t(trade.name), n: tier, tiers: MASTERY_TIERS }));
  game.toasts.show(giftText(gift));
  const host = hostOf(tradeId);
  if (host) game.guide.tell(host, (THANKS[tier - 1] ?? []).map((p) => t(p, { item: item ? t(item.name) : "" })), NOTE_WAIT);
}

/** "+50 timber, +50 ironwork". */
function giftText(b: Bundle): string {
  return entries(b).map(([id, n]) => `+${n} ${lower(RESOURCES[id].name)}`).join(", ");
}
