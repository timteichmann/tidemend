// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Orchard produce and special-tile sprites. Space or "." = transparent; keys
 * from engine/palette.ts. Style (see docs/art-style.md): 16x16 tiles, ink
 * ("0") outline, light from the top left, three tones per material, resting
 * on the bottom rows so a ground shadow fits underneath.
 */
import { defineSprite } from "../../engine/sprites";

// ---- Fruit: apple, pear, plum ----
defineSprite("or_apple", [
  "................",
  ".......0..000...",
  "......0b00ppo0..",
  "......0b0poon0..",
  "...0000b00000...",
  "..0kkkk0iiiii0..",
  ".0kk6kkkiiiiij0.",
  ".0k6kkkiiiiiij0.",
  ".0kkkiiiiiiijj0.",
  ".0kkiiiiiiiijj0.",
  ".0kiiiiiiiijjj0.",
  ".0iiiiiiiijjjj0.",
  "..0iiiiiijjjj0..",
  "..0jjiijjjjjj0..",
  "...00jjjjjj00...",
  ".....000000.....",
]);
defineSprite("or_pear", [
  "........0..00...",
  ".......0c00po0..",
  ".......0b0on0...",
  "......00b00.....",
  ".....0fffg0.....",
  "....0fffggg0....",
  "....0f6gggh0....",
  "....0fggggh0....",
  "...0fggggghh0...",
  "..0fgggggghhh0..",
  "..0fggggghhhh0..",
  "..0gggggghhhh0..",
  "..0ggggghhhhh0..",
  "...0hggghhhh0...",
  "....0hhhhhh0....",
  ".....000000.....",
]);
defineSprite("or_plum", [
  "................",
  "................",
  ".......0........",
  "......0c0.......",
  "......0b00......",
  "....00kkkl00....",
  "...0kkkkmlll0...",
  "..0kk6kllmlll0..",
  "..0kkklllmllm0..",
  "..0kkllllllmm0..",
  "..0kllllllmmm0..",
  "..0llllllmmmm0..",
  "..0mllllmmmmm0..",
  "...0mllmmmmm0...",
  "....0mmmmmm0....",
  ".....000000.....",
]);

// ---- Herbs: mint, chamomile, lavender ----
defineSprite("or_mint", [
  ".......00.......",
  "......0qp0......",
  "......0pp0......",
  ".....0oooo0.....",
  "...00ppooqq00...",
  "..0qppooqqppo0..",
  "..0ppooo0opoo0..",
  "..0ooo0o00ooo0..",
  "..00pppo0qqp00..",
  ".0qpppooqqpppp0.",
  "0qpppoooqppppoo0",
  "0oppoooo0oopooo0",
  ".0ooo00n000ooo0.",
  "..000.0n0..000..",
  "......0n0.......",
  ".......0........",
]);
defineSprite("or_chamomile", [
  ".......0........",
  "....0.060.00....",
  "...06006s0ss0...",
  "...0666sssss0...",
  "...066srrsss0...",
  "..006srggrssr0..",
  ".066sshghhsrrr0.",
  "..0rssshhsrr00..",
  "...0sssssrrr0...",
  "...0ssrrrrrr0...",
  "...0rr0or00r0...",
  "....000or0oon0..",
  "......0o0oon0...",
  "......0onnn0....",
  "......0n000.....",
  ".......0........",
]);
defineSprite("or_lavender", [
  "......0550......",
  "...0005544000...",
  "..055054440540..",
  "..055444445440..",
  "..054444434440..",
  "..044444334440..",
  "..034443344430..",
  "...0433334430...",
  "...03330o3330...",
  "....0o00o0o0....",
  "....0o00o0o0....",
  ".....0o0oo0.....",
  ".....0o0no0.....",
  "......0no0......",
  "......0nn0......",
  ".......00.......",
]);

// ---- Sunbeam (two frames: rays pulse) ----
defineSprite("or_sun", [
  "......0gg0......",
  "......0gg0......",
  "....0.0gg0.0....",
  "...0g00hh00g0...",
  "..0hh0fffg0hh0..",
  "...00fffggg00...",
  "0000fffggggh0000",
  "ggggffaggahhghhh",
  "hhhhfgggghhhhhhh",
  "0000hkghhhkh0000",
  "...00hghhhh00...",
  "..0hg0hhhh0hh0..",
  "...0h00gh00h0...",
  "....0.0hh0.0....",
  "......0hh0......",
  "......0hh0......",
]);
defineSprite("or_sun_2", [
  "................",
  "...0...00...0...",
  "..0g0.0gg0.0g0..",
  ".0hgg00hh00ggh0.",
  "..0hh0fffg0hh0..",
  "...00fffggg00...",
  "..00fffggggh00..",
  ".0ggffaggahhhh0.",
  ".0hhfgggghhhhh0.",
  "..00hkghhhkh00..",
  "...00hghhhh00...",
  "..0gg0hhhh0hh0..",
  ".0hgh00hh00hhh0.",
  "..0h0.0hh0.0h0..",
  "...0...00...0...",
  "................",
]);

/** The bee that rides on a special tile and zips along its row or column. */
defineSprite("or_bee", [
  "...00.00..",
  "..0660660.",
  "..0655650.",
  ".000000000",
  "0agaagaag0",
  "0ahahhahh0",
  ".00000000.",
]);
