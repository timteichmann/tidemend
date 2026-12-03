// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Smithy art. The plate, the chains and the forge are drawn in code (see
 * scene.ts); the rivets and the sign are sprites. Style (see
 * docs/art-style.md): ink ("0") outline, light from the top left, three tones
 * per material. Rivets glow hot while they still need links and cool to
 * steel once they hold their number.
 */
import { defineSprite, defineSpriteFromGrid } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";

// ---- Sign icon: an anvil with a glowing bar on it ----
defineSprite("sm_sign", [
  "................",
  "................",
  "......0000......",
  ".....0fggh0.....",
  "...0000000000...",
  "..0vvvvvvvvvvu0.",
  "00uuuuuuuuuuut0.",
  "0uuuuuuuuuuutt0.",
  ".00uuuuuuuuut00.",
  "...000uuuut00...",
  ".....0uuut0.....",
  ".....0uutt0.....",
  "....0uuuutt0....",
  "...0vuuuuttt0...",
  "...0tttttttt0...",
  "...0000000000...",
]);

/** Rivet heads: a round stud with a rim lit from the top left and a flat face for the number. */
export const RIVET = 13;

function disc(name: string, size: number, face: PaletteKey, lit: PaletteKey, shade: PaletteKey): void {
  const c = (size - 1) / 2;
  const px: (PaletteKey | null)[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      if (d > c + 0.45) px.push(null);
      else if (d > c - 0.6) px.push("0");
      else if (d > c - 1.7) px.push(x + y < 2 * c ? lit : shade);
      else px.push(face);
    }
  }
  defineSpriteFromGrid(name, size, size, px);
}

disc("sm_rivet_hot", RIVET, "g", "f", "h");
disc("sm_rivet_cool", RIVET, "u", "v", "t");
disc("sm_rivet_over", RIVET, "i", "k", "j");

/** A thin ring around a picked rivet. */
function ring(name: string, size: number, k: PaletteKey): void {
  const c = (size - 1) / 2;
  const px: (PaletteKey | null)[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      px.push(d <= c + 0.45 && d > c - 0.75 ? k : null);
    }
  }
  defineSpriteFromGrid(name, size, size, px);
}

ring("sm_pick", RIVET + 4, "6");
ring("sm_pick_dark", RIVET + 6, "0");

// ---- Tongs and hammer hanging on the wall ----
defineSprite("sm_hammer", [
  "..00000.",
  ".0vuuut0",
  ".0uuutt0",
  "..000000",
  "....0d0.",
  "....0d0.",
  "....0c0.",
  "....0c0.",
  "....0c0.",
  "....0b0.",
  "....000.",
]);

defineSprite("sm_tongs", [
  "..000...",
  ".0uu0...",
  ".0u0.000",
  "..0u0uu0",
  "...0tu0.",
  "...0t0..",
  "..0t0t0.",
  "..0t00t0",
  ".0t0.0t0",
  ".0t0..0t",
  ".000..00",
]);

// ---- A water bucket for quenching ----
defineSprite("sm_bucket", [
  "..00000000..",
  ".0b......b0.",
  "0c00000000c0",
  "0d44444443c0",
  "0dc5444433c0",
  ".0dcccccbb0.",
  ".0tttttttt0.",
  ".0dccccccb0.",
  ".0dccccccb0.",
  ".0tttttttt0.",
  "..00000000..",
]);
