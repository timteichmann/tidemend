// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The keepers as little figures walking about the town, 7 x 12 pixels, seen
 * from the side and facing right (flipped to walk left). Each is made from
 * the same look as their portrait (art/portraits.ts): skin, hair, clothes,
 * apron and hat, so Tilly is still the one in the chef's hat.
 *
 * Poses: stand, walk_a, walk_b and wave. Sprite names are `folk_<id>_<pose>`.
 */
import { LOOKS, type Look } from "../art/portraits";
import type { PaletteKey } from "../engine/palette";
import { defineSpriteFromGrid, hasSprite } from "../engine/sprites";

export const FOLK_W = 7;
export const FOLK_H = 12;
export const FOLK_POSES = ["stand", "walk_a", "walk_b", "wave"] as const;

/**
 * The body, row by row. H: top of the head (hat or hair), h: hair at the
 * back, s: skin, e: eye, c: clothes, C: their shade, a: the front (an apron
 * if they wear one), L: legs, F: feet. Rows 9-11 are the legs, set per pose.
 */
const BODY = [
  "..HHH..",
  ".HHHHH.",
  ".hhsss.",
  ".hsses.",
  "..sss..",
  ".cCcca.",
  ".cCcca.",
  ".sCcca.",
  "..cca..",
];
const LEGS: Record<(typeof FOLK_POSES)[number], string[]> = {
  stand: ["..L.L..", "..L.L..", "..F.FF."],
  walk_a: ["..L.L..", ".L...L.", ".F...FF"],
  walk_b: ["...L...", "...L...", "...FF.."],
  wave: ["..L.L..", "..L.L..", "..F.FF."],
};

/** The hat's or hair's outline on the top two rows, by style. */
function top(l: Look): [string, string] {
  const s = l.hat?.style;
  if (s === "straw" || s === "souwester") return ["..HHH..", "HHHHHHH"];
  if (s === "captain" || s === "cap") return ["..HHH..", ".HHHHHH"];
  if (s === "chef") return [".HHHH..", ".HHHHH."];
  if (l.style === "bald") return ["..sss..", ".hssss."];
  if (l.style === "bun") return [".hHH...", ".HHHHH."];
  if (l.style === "curly") return [".HHHH..", "HHHHHH."];
  return ["..HHH..", ".HHHHH."];
}

function grid(l: Look, pose: (typeof FOLK_POSES)[number]): (PaletteKey | null)[] {
  const rows = [...BODY, ...LEGS[pose]];
  [rows[0], rows[1]] = top(l);
  // Long hair falls down the back; a beard covers the chin.
  if (l.style === "long" || l.style === "pony") rows[4] = ".hsss..";
  if (l.beard === "full") rows[4] = "..hhh..";
  if (pose === "wave") {
    // The near arm up, the hand above the shoulder.
    rows[2] = rows[2]!.slice(0, 6) + "s";
    rows[3] = rows[3]!.slice(0, 6) + "s";
    rows[4] = rows[4]!.slice(0, 6) + "c";
    rows[7] = ".cCcca.";
  }
  const hat = l.hat?.ramp;
  const key = (ch: string): PaletteKey | null => {
    switch (ch) {
      case "H": return hat ? hat[1] : l.style === "bald" ? l.skin[1] : l.hair[1];
      case "h": return l.hair[2];
      case "s": return l.skin[1];
      case "e": return "0";
      case "c": return l.clothes[1];
      case "C": return l.clothes[2];
      case "a": return l.apron ? l.apron[1] : l.clothes[1];
      case "L": return "1";
      case "F": return "0";
      default: return null;
    }
  };
  const px: (PaletteKey | null)[] = [];
  for (const r of rows) for (let x = 0; x < FOLK_W; x++) px.push(key(r[x] ?? "."));
  // A hat band, if it has one, along its lower row.
  if (l.hat?.band) for (let x = 0; x < FOLK_W; x++) if (rows[1]![x] === "H" && x % 2 === 0) px[FOLK_W + x] = l.hat.band[1];
  return px;
}

/** Make the walking sprites of keeper `id`, the first time they are needed. */
export function registerFolk(id: string): void {
  const l = LOOKS[id];
  if (!l || hasSprite(`folk_${id}_stand`)) return;
  for (const pose of FOLK_POSES) defineSpriteFromGrid(`folk_${id}_${pose}`, FOLK_W, FOLK_H, grid(l, pose));
}
