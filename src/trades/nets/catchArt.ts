// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pictures for the catch log (catches.ts), 16 x 11, facing right, as
 * `catch_<id>`. The fish are painted from a body, a tail and an eye in their
 * own colours and markings; the odd shapes (flatfish, sunfish, sea horse,
 * cuttlefish, lobster) are drawn by hand. Each reads by its shape and
 * markings as well as its colour.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid } from "../../engine/sprites";

const W = 16;
const H = 11;
type K = PaletteKey | null;

interface FishLook {
  back: PaletteKey;
  side: PaletteKey;
  belly: PaletteKey;
  /** Half the body's height. */
  depth: number;
  /** Markings over the body: wavy stripes on the back, spots, or a big thumbprint spot. */
  marks: "stripes" | "spots" | "thumb" | "none";
  mark: PaletteKey;
  /** A spiny fin along the back. */
  spines?: boolean;
}

/** A fish facing right: tail at the left, then the body and an eye, outlined in ink. */
function fish(look: FishLook): K[] {
  const px: K[] = new Array<K>(W * H).fill(null);
  const set = (x: number, y: number, k: K) => x >= 0 && y >= 0 && x < W && y < H && (px[y * W + x] = k);
  const cy = 5;
  const cx = 9;
  const rx = 5.5;
  const ry = look.depth;
  for (let y = 0; y < H; y++) {
    for (let x = 3; x < W - 1; x++) {
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (d > 1) continue;
      set(x, y, y < cy - ry * 0.35 ? look.back : y > cy + ry * 0.4 ? look.belly : look.side);
    }
  }
  // The tail: a fork at the left.
  for (const [x, ys] of [[1, [cy - 2, cy + 2]], [2, [cy - 2, cy - 1, cy + 1, cy + 2]], [3, [cy - 1, cy, cy + 1]]] as const) {
    for (const y of ys) set(x, y, look.side);
  }
  if (look.spines) for (let x = 7; x <= 11; x += 2) set(x, Math.round(cy - ry) - 1, look.back);
  // Markings.
  for (let y = 0; y < H; y++) {
    for (let x = 4; x < W - 3; x++) {
      const k = px[y * W + x];
      if (!k) continue;
      if (look.marks === "stripes" && k === look.back && (x + (y % 2)) % 2 === 0) set(x, y, look.mark);
      if (look.marks === "spots" && k !== look.belly && (x * 7 + y * 5) % 9 === 0) set(x, y, look.mark);
    }
  }
  if (look.marks === "thumb") {
    set(cx - 1, cy, look.mark);
    set(cx, cy, look.mark);
    set(cx - 1, cy - 1, look.mark);
    set(cx, cy - 1, "6");
  }
  // The eye, near the front, with a glint.
  set(cx + 3, cy - 1, "0");
  set(cx + 4, cy - 1, "6");
  return outline(px);
}

/** Ink round every painted pixel, on the empty pixels beside it. */
function outline(px: K[]): K[] {
  const out = px.slice();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (px[y * W + x]) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx!;
        const ny = y + dy!;
        return nx >= 0 && ny >= 0 && nx < W && ny < H && !!px[ny * W + nx] && px[ny * W + nx] !== "0";
      });
      if (near) out[y * W + x] = "0";
    }
  }
  return out;
}

const FISH: Record<string, FishLook> = {
  mackerel: { back: "3", side: "4", belly: "6", depth: 2.2, marks: "stripes", mark: "1" },
  herring: { back: "2", side: "u", belly: "v", depth: 2.4, marks: "none", mark: "2" },
  pollack: { back: "n", side: "o", belly: "s", depth: 2.6, marks: "spots", mark: "q" },
  gurnard: { back: "i", side: "k", belly: "f", depth: 2.6, marks: "none", mark: "i", spines: true },
  bass: { back: "t", side: "u", belly: "6", depth: 3, marks: "spots", mark: "2", spines: true },
  mullet: { back: "i", side: "k", belly: "g", depth: 2.6, marks: "stripes", mark: "g" },
  dory: { back: "9", side: "8", belly: "7", depth: 4, marks: "thumb", mark: "0", spines: true },
};

for (const [id, look] of Object.entries(FISH)) defineSpriteFromGrid(`catch_${id}`, W, H, fish(look));

// ---- The odd shapes ----

/** A plaice: a flat diamond, freckled with orange. */
defineSprite("catch_plaice", [
  "................",
  ".......000......",
  ".....00ccc00....",
  "...00cchcccc00..",
  ".00ccccccchcc60.",
  "0dcchccccccccc0.",
  ".00ccccchccccc0.",
  "...00ccccchc00..",
  ".....00cccc0....",
  ".......000......",
  "................",
]);

/** A sunfish: a tall round disc with a fin above and below. */
defineSprite("catch_sunfish", [
  "......000.......",
  ".....0770.......",
  "....0077700.....",
  "...077777770....",
  "..07777777760...",
  "..0877777770....",
  "..0887777770....",
  "...08877770.....",
  "....0087700.....",
  ".....0880.......",
  "......000.......",
]);

/** A sea horse, upright, curled tail at the bottom. */
defineSprite("catch_seahorse", [
  "......000.......",
  ".....0gg60000...",
  ".....0ghhgggg0..",
  "......0hgg000...",
  ".....0ghh0......",
  "....0ghhg0......",
  "....0ghhh0......",
  ".....0ghh0......",
  "......0hg00.....",
  ".....00h0g0.....",
  ".....0000.......",
]);

/** A cuttlefish: a striped mantle with a frill, arms trailing at the front. */
defineSprite("catch_cuttle", [
  "................",
  "...0000000......",
  "..0sksksks000...",
  ".0kskskskskk60..",
  ".0sksksksksk00..",
  ".0kskskskskk0k0.",
  "..0sksksks000k0.",
  "...0000000.0k0..",
  "...........00...",
  "................",
  "................",
]);

/** A blue lobster, seen from above: a claw out on each side, the tail fanned behind. */
defineSprite("catch_lobster", [
  ".........0000...",
  "........044440..",
  ".......0440000..",
  ".00.00004000....",
  "03303444430000..",
  "0330344444430.0.",
  "03303444430000..",
  ".00.00004000....",
  ".......0440000..",
  "........044440..",
  ".........0000...",
]);
