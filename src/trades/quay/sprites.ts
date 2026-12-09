// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cargo Dock art. The yard, the frame and the crates are drawn in code
 * (see scene.ts); the sign is a sprite. Style (see docs/art-style.md): ink
 * ("0") outline, light from the top left, three tones per material.
 */
import { defineSprite } from "../../engine/sprites";

// ---- Sign icon: a crate swinging from the crane's hook ----
defineSprite("qs_sign", [
  "......0s0.......",
  "......0s0.......",
  ".....0utu0......",
  "......0t0.......",
  ".....0s0s0......",
  "....0s0.0s0.....",
  "...0s0...0s0....",
  "..00000000000...",
  "..0eeeeeeeec0...",
  "..0eddddddec0...",
  "..0ebbbbbebc0...",
  "..0eddddeddc0...",
  "..0edddedddc0...",
  "..0ebbebbbbc0...",
  "..0ccccccccc0...",
  "..00000000000...",
]);
