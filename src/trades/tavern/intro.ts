// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Barnaby, the innkeeper (see menu/guide.ts): Klondike, then a story for each other table. */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Pull up a chair! Barnaby's the name. Fancy a hand of Klondike? The patience everyone knows."),
  msg("Build the columns down, one rank lower each time, warm on cool and cool on warm: shells and lanterns are warm, anchors and fish cool."),
  msg("Tap a card to send it where it fits, or drag it. A run moves with the card it starts on, and only a King goes in an empty column."),
  msg("Bring every suit home, Ace to King, to win the deal. Stuck? Tap the stock to turn a card. A lucky coin on a card? Get it home before the stock turns over."),
  msg("Three more tables, Tideturn, Pyramid and Poker Squares: tap their signs under the order to sit down. Every table keeps its own deal."),
];

/** Told the first time the player sits down at each of the other tables. */
export const TOPICS = {
  tideturn: [
    msg("Tideturn, is it? The house's own game, nice and easy."),
    msg("Tap a card one higher or one lower than the top of the pile below. King and Ace count as neighbours too."),
    msg("Only cards with nothing on top can be taken. Nothing fits? Tap the stock to turn a new card."),
    msg("Clear the table to win the deal. Out of stock, what you cleared still pays a little. A lucky coin on a card? Play it before the stock, once it's free."),
  ],
  pyramid: [
    msg("Pyramid, is it? Same deck, but here the cards go in pairs."),
    msg("Tap two uncovered cards that add up to 13 and both come off. Jacks count 11, Queens 12. A King is 13 on his own: one tap."),
    msg("Tap the stock to turn a card. The top turned card pairs with the table too, and the ones under it come back as you use it."),
    msg("Clear the pyramid to win the deal. Out of cards, what you cleared still pays a little. Undo, Restart and Hint are free."),
    msg("A lucky coin on a card? Pair that card with a turned card from the stock and the coin is yours."),
  ],
  squares: [
    msg("Poker Squares! The old pub game: twenty-five cards and a five by five grid."),
    msg("Cards come one at a time. Tap an empty square to put the card there. It stays put, so think where it fits best."),
    msg("Every row and every column is a poker hand. A pair scores 2, a straight 15, a flush 20, a full house 25. Hands lists them all."),
    msg("Reach the patron's target score and they pay in full. Fall short and a share is yours, or try the same cards again."),
    msg("A lucky coin on a card? Get that card scoring twice, in its row and in its column, and the coin is yours."),
  ],
} as const;
