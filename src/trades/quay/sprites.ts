// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Stone Quay art. The yard, the frame and the stones are drawn in code
 * (see scene.ts); the sign is a sprite. Style (see docs/art-style.md): ink
 * ("0") outline, light from the top left, three tones per material.
 */
import { defineSprite } from "../../engine/sprites";

// ---- Sign icon: a mason's chisel over dressed blocks of granite ----
defineSprite("qs_sign", [
  "..........000...",
  ".........0vu0...",
  "........0vu0....",
  ".......0ut0.....",
  "......0dc0......",
  ".....0dc0.......",
  "..000000000.....",
  "..077777780.....",
  "..078888890.....",
  "..088888990.....",
  "000000000000000.",
  "0777777807777780",
  "0788888907888890",
  "0788888907888890",
  "0889999908899990",
  "0000000000000000",
]);
