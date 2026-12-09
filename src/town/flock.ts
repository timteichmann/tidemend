// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The wool croft's sheep, grazing on the grass around it once it is restored.
 * Each one grazes, looks up now and then and ambles a few steps within its
 * patch; a lamb keeps close to its mother. A tap makes one hop and bleat.
 * Now and then the dog herds them (pets.ts): they trot together into a
 * bunch away from it, then amble back to their own patches.
 *
 * Ambient motion steps on the town's calm clock (see "Motion" in
 * docs/art-style.md); the hop answers the player at the full frame rate.
 * Purely visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { chance, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { defineSprite } from "../engine/sprites";
import type { Block } from "./animal";
import type { TownFrame } from "./layout";

// Facing right; flipped for left. Wool in cloth tones, face and legs in wet stone.
defineSprite("sheep_stand", [
  ".........000..",
  "..00.00009990.",
  ".066666669900.",
  "0666666669990.",
  "0sssssssss000.",
  "0rsssssssr0...",
  ".0rrrrrrrr0...",
  "..9.9...9.9...",
  "..0.0...0.0...",
]);
defineSprite("sheep_walk", [
  ".........000..",
  "..00.00009990.",
  ".066666669900.",
  "0666666669990.",
  "0sssssssss000.",
  "0rsssssssr0...",
  ".0rrrrrrrr0...",
  "...99...99....",
  "..0..0.0..0...",
]);
defineSprite("sheep_graze", [
  "..............",
  "..00.0000.....",
  ".066666660....",
  "06666666660...",
  "0sssssssss000.",
  "0rsssssssr9990",
  ".0rrrrrrrr9900",
  "..9.9...9.0990",
  "..0.0...0..00.",
]);
defineSprite("lamb_stand", [
  "......000.",
  "..00009990",
  ".066669900",
  "0ssssss000",
  ".0rrrrr0..",
  "..9..9.9..",
  "..0..0.0..",
]);
defineSprite("lamb_walk", [
  "......000.",
  "..00009990",
  ".066669900",
  "0ssssss000",
  ".0rrrrr0..",
  "...9.9....",
  "..0.0..0..",
]);
defineSprite("lamb_graze", [
  "..........",
  "..0000....",
  ".066660...",
  "0ssssss000",
  ".0rrrrr990",
  "..9..9.900",
  "..0..0.00.",
]);

/** A patch of grass, as the range of sprite left edges and feet rows in the base frame. */
interface Patch {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Either side of the croft's sign, above its roof, and further out on the
 * left for screens wider than the design. All within the middle row (base y >= 110),
 * which moves with TownFrame.upperGap.
 */
const PATCHES: Patch[] = [
  { x0: 0, x1: 4, y0: 110, y1: 115 },
  // The lamb's, just in front of its mother's.
  { x0: 0, x1: 8, y0: 119, y1: 124 },
  { x0: 30, x1: 34, y0: 110, y1: 118 },
  { x0: -30, x1: -18, y0: 112, y1: 158 },
];

type Mode = "graze" | "look" | "walk" | "trot";

interface Sheep {
  x: number;
  y: number;
  dir: 1 | -1;
  lamb: boolean;
  patch: Patch;
  /** The ewe a lamb keeps close to. */
  mother?: Sheep;
  mode: Mode;
  /** Calm time left in this mode. */
  left: number;
  tx: number;
  ty: number;
  /** Calm time until the next step while walking. */
  stepT: number;
  steps: number;
  /** Seconds into a hop from a tap, or -1. */
  hop: number;
}

const W = { sheep: 14, lamb: 10 };
const H = { sheep: 9, lamb: 7 };
const HOP = 0.4;

function ewe(patch: Patch): Sheep {
  return {
    x: Math.round(rand(patch.x0, patch.x1)), y: Math.round(rand(patch.y0, patch.y1)), dir: chance(0.5) ? 1 : -1, lamb: false, patch,
    mode: "graze", left: rand(1, 6), tx: 0, ty: 0, stepT: 0, steps: 0, hop: -1,
  };
}

/** Whether a sheep with its left edge at `x` and feet on row `y` stands on block `b`. */
function on(s: Sheep, x: number, y: number, b: Block): boolean {
  return x + (s.lamb ? W.lamb : W.sheep) - 1 >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
}

export class Flock {
  private sheep: Sheep[] = [];
  /** Ground to walk round, like the animals (animal.ts): the decorations. Set by the town. */
  blocks: readonly Block[] = [];

  constructor() {
    const [a, nursery, b, far] = PATCHES as [Patch, Patch, Patch, Patch];
    const mother = ewe(a);
    const lamb: Sheep = { ...ewe(nursery), lamb: true, mother };
    this.sheep.push(mother, lamb, ewe(b), ewe(far), ewe(far));
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number): void {
    for (const s of this.sheep) {
      s.left -= dt;
      if (s.mode === "walk" || s.mode === "trot") {
        s.stepT -= dt;
        if (s.stepT <= 0) {
          s.stepT = s.mode === "trot" ? 0.09 : s.lamb ? 0.25 : 0.4;
          // Across, then up or down; up or down first if across would walk onto a block.
          const across = s.x !== s.tx && !this.blocks.some((b) => on(s, s.x + Math.sign(s.tx - s.x), s.y, b));
          if (across) s.x += Math.sign(s.tx - s.x);
          else if (s.y !== s.ty) s.y += Math.sign(s.ty - s.y);
          else if (s.x !== s.tx) s.x += Math.sign(s.tx - s.x);
          s.steps++;
          if (s.x === s.tx && s.y === s.ty) this.settle(s, "graze");
        }
      } else if (s.left <= 0) {
        if (s.mode === "graze") this.settle(s, chance(0.55) ? "look" : "walk");
        else this.settle(s, chance(0.5) ? "graze" : "walk");
      }
    }
  }

  /** Hops from taps, at the full frame rate. */
  update(dt: number): void {
    for (const s of this.sheep) if (s.hop >= 0 && (s.hop += dt) >= HOP) s.hop = -1;
  }

  private settle(s: Sheep, mode: Mode): void {
    s.mode = mode;
    if (mode === "graze") s.left = rand(3, 9);
    else if (mode === "look") {
      s.left = rand(1.2, 3);
      if (chance(0.4)) s.dir = s.dir > 0 ? -1 : 1;
    } else {
      const p = s.patch;
      const m = s.mother;
      // A lamb stays within a few steps of its mother; the ewes amble about their patch.
      const cx = m ? m.x + rand(-9, 9) : s.x + rand(-6, 6);
      const cy = m ? m.y + rand(2, 7) : s.y + rand(-3, 3);
      s.tx = Math.round(Math.max(p.x0, Math.min(p.x1, cx)));
      s.ty = Math.round(Math.max(p.y0, Math.min(p.y1, cy)));
      this.clear(s);
      if (s.tx === s.x && s.ty === s.y) return this.settle(s, "graze");
      if (s.tx !== s.x) s.dir = s.tx > s.x ? 1 : -1;
      s.stepT = 0;
      s.steps = 0;
    }
  }

  /** Moves a sheep's target off any block: to the row behind it, or in front if nearer. */
  private clear(s: Sheep): void {
    const b = this.blocks.find((b) => on(s, s.tx, s.ty, b));
    if (b) s.ty = s.ty - (b.y0 - 1) <= b.y1 + 1 - s.ty ? b.y0 - 1 : b.y1 + 1;
  }

  /**
   * The dog runs at them from (x, y): the sheep within reach start, and trot
   * into a bunch on the far side of their field. Whether any did.
   */
  herd(x: number, y: number): boolean {
    const near = this.sheep.filter((s) => Math.abs(s.x + 7 - x) < 40 && Math.abs(s.y - y) < 20);
    if (!near.length) return false;
    const [a, , b] = PATCHES as [Patch, Patch, Patch];
    // The far side of the croft's field from the dog.
    const to = x < (a.x0 + b.x1) / 2 ? { x: b.x1 - 4, y: 114 } : { x: a.x0 + 4, y: 114 };
    for (const s of near) {
      s.mode = "trot";
      s.hop = 0;
      s.tx = Math.round(to.x + (s.lamb ? rand(-3, 3) : rand(-7, 7)));
      s.ty = Math.round(to.y + (s.lamb ? rand(3, 6) : rand(-3, 3)));
      this.clear(s);
      if (s.tx !== s.x) s.dir = s.tx > s.x ? 1 : -1;
      s.stepT = rand(0, 0.15);
      s.steps = 0;
    }
    return true;
  }

  /** The sheep under map point (x, y), told to hop and bleat. Whether there was one. */
  tap(x: number, y: number, f: TownFrame): boolean {
    // Nearest first, so a tap on the lamb in front of its mother reaches the lamb.
    const hit = this.sheep
      .filter((s) => {
        const w = s.lamb ? W.lamb : W.sheep;
        const top = f.y(s.y) - (s.lamb ? H.lamb : H.sheep);
        return x >= s.x - 2 && x <= s.x + w + 1 && y >= top - 2 && y <= f.y(s.y) + 2;
      })
      .sort((a, b) => b.y - a.y)[0];
    if (!hit) return false;
    hit.hop = 0;
    // It looks up, startled, before settling back to graze.
    hit.mode = "look";
    hit.left = rand(1.5, 2.5);
    audio.sfx("bleat", hit.lamb ? 4 : 0);
    return true;
  }

  draw(g: Gfx, f: TownFrame): void {
    const order = [...this.sheep].sort((a, b) => a.y - b.y);
    for (const s of order) {
      const kind = s.lamb ? "lamb" : "sheep";
      const w = W[kind];
      const h = H[kind];
      const feet = f.y(s.y);
      const lift = s.hop >= 0 ? Math.round(Math.sin((s.hop / HOP) * Math.PI) * 3) : 0;
      // A soft shadow back and to the right, and a darker one where the feet touch the grass.
      g.ellipse(s.x + w / 2 + 1, feet, w / 2 + 1, 1, "0", 0.2);
      if (!lift) g.rectA(s.x + 2, feet - 1, w - 5, 1, "0", 0.15);
      const frame = lift ? "stand" : s.mode === "graze" ? "graze" : (s.mode === "walk" || s.mode === "trot") && s.steps % 2 ? "walk" : "stand";
      g.sprite(`${kind}_${frame}`, s.x, feet - h - lift, { flipX: s.dir < 0 });
    }
  }
}
