// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cider Press art. The cellar floor, its walls and the press beds are drawn
 * in code (see scene.ts); the crates, the casks standing about, the
 * hedgehog and the sign are sprites. Style (see docs/art-style.md): ink ("0")
 * outline, light from the top left, three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSpriteFromGrid } from "../../engine/sprites";

/** Square sizes the cellar can be drawn at; crates and casks come in each. Biggest that fits wins. */
export const CELLS = [24, 20, 16] as const;
export type CellSize = (typeof CELLS)[number];

type K = PaletteKey | null;

function grid(w: number, h: number, paint: (set: (x: number, y: number, k: K) => void) => void): K[] {
  const px: K[] = new Array<K>(w * h).fill(null);
  paint((x, y, k) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = k;
  });
  return px;
}

/** Russet apples: rough golden-brown skins, freckled. */
const RUSSET = { lit: "g", dark: "b", freckle: "c" } as const;

/** A red apple, lit at the top left, with a stem (and a leaf if asked); a russet if `russet`. */
function apple(set: (x: number, y: number, k: K) => void, cx: number, cy: number, r: number, base: PaletteKey = "i", leaf = false, russet = false) {
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const d = Math.hypot(x, y);
      if (d > r + 0.5) continue;
      const lit = -x - y;
      if (d > r - 0.5) set(cx + x, cy + y, "0");
      else if (russet) set(cx + x, cy + y, lit > r * 0.7 ? RUSSET.lit : lit < -r * 0.5 ? RUSSET.dark : (x * 3 + y * 5 + 16) % 4 === 0 ? RUSSET.freckle : base);
      else set(cx + x, cy + y, lit > r * 0.7 ? "k" : lit < -r * 0.5 ? "j" : base);
    }
  }
  if (r >= 3) set(cx - 1, cy - 1, "6");
  set(cx, cy - r - 1, "a");
  if (leaf) {
    set(cx + 1, cy - r - 1, "o");
    set(cx + 2, cy - r - 2, "p");
  }
}

/**
 * A crate of apples, S px square: apples heaped in a box of three lit planks
 * between dark corner posts, a nail in each post per plank. The bottom row
 * stays empty for the contact shadow.
 */
function crate(S: number, russet = false): K[] {
  return grid(S, S, (set) => {
    const r = S >= 20 ? 3 : 2;
    const top = Math.round(S * 0.4);
    const bot = S - 2;
    // Apples heaped above the rim: the back row first.
    const back = S >= 20 ? [0.36, 0.64] : [0.5];
    const front = S >= 20 ? [0.22, 0.5, 0.78] : [0.3, 0.7];
    if (russet) {
      back.forEach((f) => apple(set, Math.round(S * f), top - r, r, "h", false, true));
      front.forEach((f, k) => apple(set, Math.round(S * f), top - 1, r, k === 1 ? "d" : "h", k === 1, true));
    } else {
      back.forEach((f, k) => apple(set, Math.round(S * f), top - r, r, k % 2 ? "i" : "h"));
      front.forEach((f, k) => apple(set, Math.round(S * f), top - 1, r, k === 1 ? "h" : "i", k === 1));
    }
    // The box.
    const l = 1;
    const rr = S - 2;
    const pw = S >= 20 ? 2 : 1;
    const plank = Math.max(3, Math.floor((bot - top - 1) / 3));
    for (let y = top; y <= bot; y++) {
      for (let x = l; x <= rr; x++) {
        if (x === l || x === rr || y === top || y === bot) {
          set(x, y, "0");
          continue;
        }
        const post = x <= l + pw || x >= rr - pw;
        if (post) {
          set(x, y, x <= l + pw ? (x === l + 1 ? "c" : "b") : x === rr - 1 ? "a" : "b");
          continue;
        }
        const py = (y - top - 1) % plank;
        set(x, y, y === top + 1 ? "e" : py === plank - 1 ? "b" : py === 0 ? "e" : "d");
      }
    }
    // Nails, and a knot in the middle plank.
    for (let y = top + 2; y < bot - 1; y += plank) {
      set(l + 1, y, "u");
      set(rr - pw, y, "t");
    }
    set(Math.round(S * 0.6), top + 1 + plank + 1, "c");
    if (russet) {
      // A paper tag tied to the front: these are the russets, set aside.
      const tw = S >= 20 ? 6 : 4;
      const tx = Math.round(S / 2 - tw / 2);
      const ty = top + 2;
      for (let y = ty; y < ty + 4; y++) for (let x = tx; x < tx + tw; x++) set(x, y, y === ty || y === ty + 3 || x === tx || x === tx + tw - 1 ? "0" : "f");
      for (let x = tx + 1; x < tx + tw - 1; x += 2) set(x, ty + 2, "c");
      set(tx - 1, ty, "a");
    }
  });
}

/** A cask standing in the way, S px square: bulging staves, iron hoops, its lid seen from just above. */
function cask(S: number): K[] {
  return grid(S, S, (set) => {
    const t = 1;
    const b = S - 2;
    const lid = Math.max(3, Math.round(S * 0.2));
    const half = (y: number) => {
      const u = (y - t) / (b - t);
      return Math.round(S * 0.34 + S * 0.08 * Math.sin(Math.PI * u));
    };
    const mid = S / 2;
    const hoops = [t + lid + 1, t + lid + 2, b - 3, b - 2].filter((v, i, a) => a.indexOf(v) === i);
    for (let y = t; y <= b; y++) {
      const hw = half(y);
      const x0 = Math.round(mid - hw);
      const x1 = Math.round(mid + hw) - 1;
      for (let x = x0; x <= x1; x++) {
        const edge = x === x0 || x === x1 || y === b;
        const rel = (x - x0) / Math.max(1, x1 - x0);
        if (edge) {
          set(x, y, "0");
          continue;
        }
        if (y < t + lid) continue;
        let k: PaletteKey = rel < 0.25 ? "d" : rel > 0.72 ? "b" : "c";
        // Stave joints, darker by a step.
        if ((x - x0) % 4 === 0 && rel > 0.1 && rel < 0.9) k = k === "d" ? "c" : k === "c" ? "b" : "a";
        if (hoops.includes(y)) k = rel < 0.3 ? "v" : rel < 0.55 ? "u" : "t";
        set(x, y, k);
      }
    }
    // The lid: an oval of end-grain under the top rim.
    const hw = half(t);
    for (let y = t; y < t + lid + 1; y++) {
      for (let x = Math.round(mid - hw); x <= Math.round(mid + hw) - 1; x++) {
        const dx = (x + 0.5 - mid) / hw;
        const dy = (y + 0.5 - (t + lid / 2)) / (lid / 2 + 0.5);
        const d = dx * dx + dy * dy;
        if (d > 1.05) continue;
        set(x, y, d > 0.65 ? "0" : dy < -0.1 && dx < 0.2 ? "e" : "d");
      }
    }
    // The bung hole on the bulge.
    set(Math.round(mid) - 1, Math.round((t + b) / 2) + 1, "a");
  });
}

for (const S of CELLS) {
  defineSpriteFromGrid(`cp_crate_${S}`, S, S, crate(S));
  defineSpriteFromGrid(`cp_russet_${S}`, S, S, crate(S, true));
  defineSpriteFromGrid(`cp_cask_${S}`, S, S, cask(S));
}

// ---- The hedgehog who pushes the crates, facing right ----
export const HOG_W = 20;
export const HOG_H = 17;
/**
 * Poses: standing, a four-beat trot (legs splayed, then gathered under a
 * body lifted a pixel, near legs leading and then the far ones), head down
 * shoving a crate, and a blink while it waits.
 */
export type HogPose = "stand" | "walk0" | "walk1" | "walk2" | "walk3" | "push" | "blink";
const HOG_POSES: readonly HogPose[] = ["stand", "walk0", "walk1", "walk2", "walk3", "push", "blink"];
/** Legs as [x at the body, x at the foot, shade]: near legs lighter ("b") than far ones ("a"). */
type Leg = [top: number, foot: number, k: PaletteKey];
const STAND: Leg[] = [[4, 4, "b"], [6, 6, "a"], [11, 11, "a"], [13, 13, "b"]];
const HOG_LEGS: Record<HogPose, { lift: number; legs: Leg[] }> = {
  stand: { lift: 0, legs: STAND },
  blink: { lift: 0, legs: STAND },
  walk0: { lift: 0, legs: [[3, 2, "b"], [6, 7, "a"], [11, 10, "a"], [13, 14, "b"]] },
  walk1: { lift: 1, legs: [[4, 4, "a"], [6, 6, "b"], [11, 11, "b"], [13, 13, "a"]] },
  walk2: { lift: 0, legs: [[3, 2, "a"], [6, 7, "b"], [11, 10, "b"], [13, 14, "a"]] },
  walk3: { lift: 1, legs: STAND },
  push: { lift: 0, legs: [[3, 2, "b"], [5, 4, "a"], [12, 12, "a"], [14, 14, "b"]] },
};

/** Quill tips beyond the dome: up and leaning back over the top, out and down round the back. */
const SPIKES: [number, number][] = [
  [5, 3], [6, 3], [5, 2],
  [8, 3], [9, 3], [8, 2],
  [11, 3], [11, 2], [12, 4],
  [3, 4], [3, 3],
  [2, 5], [1, 5],
  [1, 7], [0, 7], [0, 8],
];

function hedgehog(pose: HogPose): K[] {
  const W = HOG_W;
  const H = HOG_H;
  const fill: K[] = new Array<K>(W * H).fill(null);
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? fill[y * W + x] : null);
  // Drawn one pixel in from the left, so the ink fits round the tail spikes.
  const put = (x: number, y: number, k: K) => {
    x++;
    if (x >= 0 && y >= 0 && x < W && y < H) fill[y * W + x] = k;
  };
  const { lift, legs } = HOG_LEGS[pose];
  // The body is drawn a row down, to leave room above for lifting it as it trots.
  const dy = 1 - lift;
  const set = (x: number, y: number, k: K) => put(x, y + dy, k);
  const push = pose === "push";
  const lean = push ? 1 : 0;
  // Short legs from under the body (its last row is 12) down to the ground, the row above the ink.
  for (const [top, foot, k] of legs) {
    const y0 = 13 + dy;
    const y1 = H - 2;
    for (let y = y0; y <= y1; y++) put(y1 === y0 ? foot : Math.round(top + ((foot - top) * (y - y0)) / (y1 - y0)), y, k);
  }
  // The quills: a dome, its tips poking out round the back and leaning back.
  const cx = 8 + lean;
  const cy = 11.5;
  const lit = (x: number, y: number) => -(x + 0.5 - cx) / 7.6 * 0.9 - (y + 0.5 - cy) / 8 * 1.3;
  const tones = (x: number, y: number): [tip: PaletteKey, base: PaletteKey, lo: PaletteKey] => {
    const l = lit(x, y);
    return l > 1.0 ? ["e", "d", "c"] : l > 0.4 ? ["d", "c", "b"] : l > -0.2 ? ["c", "b", "a"] : ["b", "a", "a"];
  };
  for (let y = 2; y <= 12; y++) {
    for (let x = 0; x < W; x++) {
      if (Math.hypot((x + 0.5 - cx) / 7.6, (y + 0.5 - cy) / 8) > 1) continue;
      const [, base, lo] = tones(x, y);
      // Quills in short dashes slanting back.
      const quill = (x - y + 60) % 3 === 0 && (x + y) % 4 < 2;
      set(x, y, y === 12 ? "a" : quill ? lo : base);
    }
  }
  for (const [x, y] of SPIKES) set(x + lean, y, tones(x + lean, y)[0]);
  // The face: a cream wedge with a pointed snout, lower when shoving.
  const fy = push ? 1 : 0;
  const face: [number, number, number][] = [
    [6, 12, 13],
    [7, 11, 14],
    [8, 11, 15],
    [9, 11, 16],
    [10, 11, 17],
    [11, 12, 16],
  ];
  for (const [row, x0, x1] of face) {
    for (let x = x0; x <= x1; x++) {
      const k: PaletteKey = row <= 7 || (row === 8 && x >= 13) ? "f" : row === 11 || (row === 10 && x <= 12) ? "d" : "e";
      set(x + lean, row + fy, k);
    }
  }
  set(17 + lean, 10 + fy, "0"); // nose
  set(14 + lean, 8 + fy, pose === "blink" ? "d" : "0"); // eye
  if (pose !== "blink") set(14 + lean, 7 + fy, "6"); // its glint
  set(12 + lean, 6 + fy, "c"); // ear
  // An apple caught on the quills.
  apple(set, 6 + lean, 5, 2, "i", true);
  // Ink round everything.
  const out = [...fill];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y)) continue;
      if ([at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].some((k) => k && k !== "0")) out[y * W + x] = "0";
    }
  }
  return out;
}

for (const pose of HOG_POSES) defineSpriteFromGrid(`cp_hog_${pose}`, HOG_W, HOG_H, hedgehog(pose));

// ---- Sign icon: an apple over a little press ----
defineSpriteFromGrid("cp_sign", 16, 16, grid(16, 16, (set) => {
  // The press: a wooden frame with a screw down the middle.
  for (let x = 2; x < 14; x++) {
    set(x, 10, "0");
    set(x, 11, x < 4 ? "e" : "d");
    set(x, 12, "c");
    set(x, 13, "0");
  }
  for (const x of [2, 13]) for (let y = 1; y < 14; y++) set(x, y, "0");
  for (let y = 2; y < 10; y++) {
    set(3, y, "c");
    set(12, y, "b");
  }
  for (let x = 2; x < 14; x++) set(x, 1, "0");
  for (let x = 3; x < 13; x++) set(x, 2, "d");
  apple(set, 8, 6, 3);
  set(9, 2, "p");
  set(10, 2, "o");
  // Juice in a trough below.
  for (let x = 4; x < 12; x++) set(x, 14, x % 3 ? "g" : "h");
  for (let x = 3; x < 13; x++) set(x, 15, "0");
}));
