// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Market Stall goods, drawn on the tile faces. Style (see docs/art-style.md):
 * 16x16, ink outline, light from the top left, three tones per material.
 * Each good has its own colour and silhouette so tiles read at a glance.
 */
import { defineSprite } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";
import { GOODS } from "./logic";

export const goodSprite = (kind: number) => `mk_${GOODS[kind] ?? GOODS[0]}`;

/** Particle colours per good, for bursts when a triple clears. */
export const GOOD_COLORS: Record<(typeof GOODS)[number], PaletteKey[]> = {
  jam: ["i", "k", "f"],
  cheese: ["q", "g", "h"],
  bread: ["e", "d", "c"],
  shell: ["k", "6", "i"],
  candle: ["6", "f", "g"],
  teapot: ["5", "4", "3"],
  soap: ["k", "l", "5"],
  buttons: ["v", "u", "i", "4"],
  ribbon: ["p", "o", "d"],
  ink: ["3", "2", "6"],
};

defineSprite("mk_jam", [
  "................",
  "....00000000....",
  "...06f6fif6f0...",
  "..0fiff6fffif0..",
  "..0eeeeeeeeee0..",
  "...0000000000...",
  "...0kiiiiiij0...",
  "..06iiiiiiiij0..",
  "..0kiffffffij0..",
  "..0kifjjjjfij0..",
  "..0kiffffffij0..",
  "..0kiiiiiiijj0..",
  "..0iiiiiiiijj0..",
  "...0jjjjjjjj0...",
  "....00000000....",
  "................",
]);

defineSprite("mk_cheese", [
  "................",
  "................",
  "................",
  "............00..",
  "..........00f60.",
  "........00ffgg0.",
  "......00ffgggg0.",
  "....00fffggggg0.",
  "..00ffffgggggg0.",
  ".0ggggggggggggh0",
  ".0gghggggghgghh0",
  ".0ghhgggghhgggh0",
  ".0gggggggghgghh0",
  ".0hhhhhhhhhhhhh0",
  "..00000000000000",
  "................",
]);

defineSprite("mk_bread", [
  "................",
  "................",
  "................",
  "................",
  ".....000000.....",
  "...00eeeeee00...",
  "..0eefeeeeeed0..",
  ".0eeeeceeceecd0.",
  ".0eeecdecdecdd0.",
  ".0deeddeddeddc0.",
  ".0dddddddddddc0.",
  ".0cddddddddccb0.",
  "..0cccccccccb0..",
  "...00000000000..",
  "................",
  "................",
]);

defineSprite("mk_shell", [
  "................",
  "................",
  "......0000......",
  "....00k66k00....",
  "...0k6ki6kik0...",
  "..0k6kik6kikk0..",
  ".0kk6kik6kikki0.",
  ".0k6kik6kikkii0.",
  ".0k6kik6kikkii0.",
  "..0kik6kikkii0..",
  "...0ikikikii0...",
  "...00kkiikk00...",
  "...0iii00iii0...",
  "....000..000....",
  "................",
  "................",
]);

defineSprite("mk_candle", [
  ".......00.......",
  "......0gg0......",
  ".....0gf6g0.....",
  ".....0hffh0.....",
  "......0hh0......",
  ".....00a000.....",
  ".....06ffe0.....",
  ".....06ffe0.....",
  ".....06ffe0.....",
  ".....0fffe0.....",
  ".....0ffee0.....",
  "..000000000000..",
  ".0ffgggggggghh0.",
  ".0hgggggggghhh0.",
  "..000000000000..",
  "................",
]);

defineSprite("mk_teapot", [
  "................",
  "................",
  ".......00.......",
  "......0540......",
  "....00000000....",
  "...0554444430...",
  "..000000000000..",
  "000555444444300.",
  "0540554444443030",
  ".0545444444443.0",
  "..05444444444300",
  "...0544444443300",
  "...0444444433300",
  "....033333333000",
  ".....00000000...",
  "................",
]);

defineSprite("mk_soap", [
  "................",
  "................",
  "...........00...",
  "..........0560..",
  "...00.....0550..",
  "..0560.....00...",
  "..0000000000....",
  ".0kkkkkkkkkl0...",
  "0kkkkkkkkkkll0..",
  "0llllllllllll0..",
  "0lfffffffflll0..",
  "0lflllllflllm0..",
  "0lffffffflmmm0..",
  "0mmmmmmmmmmmm0..",
  ".000000000000...",
  "................",
]);

defineSprite("mk_buttons", [
  "................",
  "................",
  "................",
  "....00000000....",
  "..00vvvvvvvv00..",
  ".0vvvv0000vvuu0.",
  ".0vvv0kkki0uuu0.",
  ".0vvv0jkji0uuu0.",
  ".0uuu0iiij0uut0.",
  ".0uuuu0000uuut0.",
  ".0tuuuuuuuuutt0.",
  ".00000000000000.",
  ".0vuuuuuuuuuut0.",
  ".0uuuuuuuuuttt0.",
  "..000000000000..",
  "................",
]);

defineSprite("mk_ribbon", [
  "................",
  "................",
  "...000000000....",
  "..0eddddddddc0..",
  "..0000000000000.",
  "...0pppppppo0.0.",
  "...0ppoppppo00p0",
  "...0popppppn0po0",
  "...0ppppppon0on0",
  "...0pppppoon0n0.",
  "...0ooooooon00..",
  "..0000000000000.",
  "..0eddddddddc0..",
  "...000000000....",
  "................",
  "................",
]);

defineSprite("mk_ink", [
  "..........00....",
  ".........0660...",
  "........06s0....",
  ".......06sr0....",
  "......06sr0.....",
  ".....0000.......",
  ".....0dd0.......",
  "....0cddc0......",
  "...00000000.....",
  "..0322222210....",
  ".03f6ff6ff210...",
  ".03ffffffff10...",
  ".0322222222110..",
  ".02222222211110.",
  "..00000000000...",
  "................",
]);

/** The trade's sign in town: a little stall with a striped awning. */
defineSprite("mk_sign", [
  "....00000000....",
  "...0iiffiiff0...",
  "..0iiffiiffii0..",
  ".0iffiiffiiffi0.",
  ".00000000000000.",
  "..0dc......0dc..",
  "..0dc.0000.0dc..",
  "..0dc0fff60dc...",
  "..0dc0fiif0dc...",
  "..0dc0ffff0dc...",
  ".000000000000000",
  "0eeeeeeeeeeeeed0",
  "0ddddddddddddcc0",
  ".0cccccccccccb0.",
  "..000000000000..",
  "................",
]);

/** Button icons, 7x7, in the button text colour. */
defineSprite("mk_icon_undo", [
  "..a....",
  ".aa....",
  "aaaaaa.",
  ".aa...a",
  "..a...a",
  "......a",
  "..aaaa.",
]);
defineSprite("mk_icon_shuffle", [
  "....a..",
  "aaaaaa.",
  "....a..",
  ".......",
  "..a....",
  ".aaaaaa",
  "..a....",
]);
