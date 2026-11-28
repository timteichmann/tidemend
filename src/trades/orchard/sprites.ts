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
  "................",
  ".......00.......",
  "......0qq0......",
  ".....0qqpp0.....",
  ".....0qpop0.....",
  ".000.0qpop0.000.",
  "0qqp00qpop00ppo0",
  "0qppp0qpop0ppoo0",
  ".0qpoo0pop0poo0.",
  "..0poo0pop0oo0..",
  "...0oo0oo0oo0...",
  "....000o0000....",
  "......0n0.......",
  "......0n0.......",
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
  ".......00.......",
  "......0kl0......",
  "......0lk0......",
  "..00..0kl0..00..",
  ".0kl0.0lm0.0kl0.",
  ".0lk0.0kl0.0lm0.",
  ".0kl0.0lm0.0kl0.",
  ".0lm0.0kl0.0lm0.",
  "..00o0.0o0.0o00.",
  "....0o00o00n0...",
  "....0o00o00n0...",
  "....0ffffff0....",
  "....0eeeeed0....",
  ".....0onon0.....",
  ".....0nono0.....",
  "......0000......",
]);

// ---- Sunbeam (two frames: rays pulse) ----
defineSprite("or_sun", [
  ".......00.......",
  "......0gg0......",
  "..00..0gh0..00..",
  ".0gg00000000gh0.",
  ".0gh0ffffgg0gh0.",
  "..00fffffggg00..",
  "000fffggggghh000",
  "0ggfffaggahhhhh0",
  "0hhfggggghhhhhh0",
  "000ggkgghhkhh000",
  "...0hgghhhhh0...",
  ".0gh0hhhhhh0gh0.",
  ".0hh00000000hh0.",
  "..00..0hh0..00..",
  "......0hh0......",
  ".......00.......",
]);
defineSprite("or_sun_2", [
  ".......00.......",
  "......0ff0......",
  "..00..0fg0..00..",
  ".0ff00000000fg0.",
  ".0fg0ffffgg0fg0.",
  "..00fffffggg00..",
  "000fffggggghg000",
  "0fffffaggahhhgg0",
  "0ggfggggghhhhgg0",
  "000fgkgghhkhg000",
  "...0hgghhhhh0...",
  ".0fg0hhhhhh0fg0.",
  ".0gg00000000gg0.",
  "..00..0gg0..00..",
  "......0gg0......",
  ".......00.......",
]);

/** The bee that rides on a special tile and zips along its row or column. */
defineSprite("or_bee", [
  "...00.00...",
  "..0660660..",
  "..0650650..",
  ".000000000.",
  "0aafafgagg0",
  "0a6gaggagh0",
  "0aagaghahh0",
  ".0hhahhah0.",
  "..0000000..",
]);
