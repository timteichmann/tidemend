// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Kitchen Garden art. The plot, beds and soil are drawn in code (see
 * scene.ts); the nine plants and the sign are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material. Every plant has its own colour and shape, so
 * they tell apart at a glance and without colour too.
 */
import { defineSprite } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";

export interface Herb {
  name: string;
  sprite: string;
  /** Main colour, for seed markers and sparks. */
  color: PaletteKey;
  /** A lighter and darker tone of it. */
  light: PaletteKey;
  dark: PaletteKey;
}

/** The herbs in order: herb v in the rules is HERBS[v - 1]. Small plots use the first four or six, so those differ most. */
export const HERBS: readonly Herb[] = [
  { name: "MINT", sprite: "gd_mint", color: "o", light: "p", dark: "n" },
  { name: "LAVENDER", sprite: "gd_lavender", color: "l", light: "k", dark: "m" },
  { name: "MARIGOLD", sprite: "gd_marigold", color: "h", light: "g", dark: "i" },
  { name: "CHAMOMILE", sprite: "gd_chamomile", color: "6", light: "6", dark: "7" },
  { name: "BORAGE", sprite: "gd_borage", color: "4", light: "5", dark: "3" },
  { name: "RADISH", sprite: "gd_radish", color: "i", light: "k", dark: "j" },
  { name: "SAGE", sprite: "gd_sage", color: "u", light: "v", dark: "t" },
  { name: "CHIVES", sprite: "gd_chives", color: "k", light: "6", dark: "l" },
  { name: "DILL", sprite: "gd_dill", color: "q", light: "6", dark: "g" },
];

// All plants are 12x12 and stand on the bottom row.

defineSprite("gd_mint", [
  ".....00.....",
  "....0pp0....",
  "....0po0....",
  "..00.00.00..",
  ".0pp0nn0po0.",
  ".0poo00oon0.",
  "..00on0n00..",
  ".00.0nn0.00.",
  "0pp00nn00po0",
  "0pooo00oonn0",
  ".00on0n0n00.",
  "...0000000..",
]);

defineSprite("gd_lavender", [
  "..0....0....",
  ".0k0..0k0.0.",
  ".0l0..0l00k0",
  "0kl0.0kl00l0",
  "0lm0.0lm0kl0",
  ".0l0.0lm0lm0",
  ".0o0..0o0.0.",
  "..0o0.0o00..",
  "..0o0.0o0o0.",
  "...0o00o0o0.",
  "...0nooon00.",
  "....00000...",
]);

defineSprite("gd_marigold", [
  "...00.00....",
  "..0gh0hg0...",
  ".0hgghggh0..",
  ".0ghiiihg0..",
  "0hgiaaaigh0.",
  "0hhiaaaihh0.",
  ".0hgiiihh0..",
  ".0hhhhhhi0..",
  "..0ii0ii00..",
  ".0pp00o0po0.",
  ".0poo0o0on0.",
  "..0000000...",
]);

defineSprite("gd_chamomile", [
  "...0.0.0....",
  "..0606060...",
  ".066666660..",
  "..06ggg60...",
  ".066ghg660..",
  "..06ggh60...",
  ".067666760..",
  "..0707070...",
  "....0o0.....",
  "..00po000...",
  ".0ppo0onn0..",
  "..0000000...",
]);

defineSprite("gd_borage", [
  ".....0......",
  "....050.....",
  "..0.040.0...",
  ".050444050..",
  "..04414400..",
  "...04440....",
  "..0430340...",
  "..030.030...",
  "....0o0.....",
  "..00po000...",
  ".0ppo0onn0..",
  "..0000000...",
]);

defineSprite("gd_radish", [
  "..00...00...",
  ".0pp0.0po0..",
  ".0poo00on0..",
  "..0on0on0...",
  "...00n00....",
  "....0n0.....",
  "...0kiii0...",
  "..0kkiiij0..",
  "..0kiiiij0..",
  "..0iiiijj0..",
  "...0ijjj0...",
  "....0000....",
]);

defineSprite("gd_sage", [
  ".....00.....",
  "....0770....",
  "....07780...",
  ".00.07880.0.",
  "0770.0890070",
  "07780080.780",
  ".07890809880",
  "..0890o00980",
  "...00oo0.00.",
  "..0..0o0....",
  ".070.0n0....",
  "..000000....",
]);

defineSprite("gd_chives", [
  "...00..00...",
  "..0k60060k0.",
  "..0kk00kkl0.",
  "...0l00ll0..",
  "...0o0.0o0..",
  "..0po0.0o0..",
  "..0po00po0..",
  "..0po0po0...",
  "...0popo0...",
  "...0poon0...",
  "...0pon0....",
  "...00000....",
]);

defineSprite("gd_dill", [
  ".000...000..",
  "0qgq0.0qgq0.",
  "0gqg000gqg0.",
  ".00o00o0o0..",
  "...0o0o00...",
  "...00qq0....",
  "..0qgqgq0...",
  "..0gqgqg0...",
  "...00o00....",
  "...0po0.....",
  "...0pon0....",
  "...00000....",
]);

// ---- Sign icon: a watering can over a sprig of mint ----
defineSprite("gd_sign", [
  "................",
  ".....0000.......",
  "....0u..u0......",
  "....0u..u0...0v0",
  "..00000000000u0.",
  ".0vvvvvvvvu0u0..",
  ".0vuuuuuuuuu0...",
  ".0uuuuuuuutt0...",
  ".0utttttttt0....",
  "..0000000000....",
  "...00....00.....",
  "..0pp0..0po0....",
  "..0poo00on0.....",
  "...00on0n00.....",
  ".....0nn0.......",
  "......00........",
]);
