// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Barnaby, the innkeeper (see menu/guide.ts): Tideturn, then a story for each other table. */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Pull up a chair! Barnaby's the name. Fancy a hand of Tideturn? House rules, nice and easy."),
  msg("Tap a card one higher or one lower than the top of the pile below. King and Ace count as neighbours too."),
  msg("Only cards with nothing on top can be taken. Nothing fits? Tap the stock to turn a new card."),
  msg("Clear the table to win the deal. Run out of stock and what you cleared still pays a little. Deals pay in tinctures."),
  msg("Two more tables, Pyramid and Poker Squares: tap their signs under the order to sit down. Every table keeps its own deal."),
];

/** Told the first time the player sits down at each of the other tables. */
export const TOPICS = {
  pyramid: [
    msg("Pyramid, is it? Same deck, but here the cards go in pairs."),
    msg("Tap two uncovered cards that add up to 13 and both come off. Jacks count 11, Queens 12. A King is 13 on his own: one tap."),
    msg("Tap the stock to turn a card. The top turned card pairs with the table too, and the ones under it come back as you use it."),
    msg("Clear the pyramid to win the deal. Out of cards, what you cleared still pays a little. Undo, Restart and Hint are free."),
  ],
  squares: [
    msg("Poker Squares! The old pub game: twenty-five cards and a five by five grid."),
    msg("Cards come one at a time. Tap an empty square to put the card there. It stays put, so think where it fits best."),
    msg("Every row and every column is a poker hand. A pair scores 2, a straight 15, a flush 20, a full house 25. Hands lists them all."),
    msg("Reach the patron's target score and they pay in full. Fall short and a share is yours, or try the same cards again."),
  ],
} as const;
