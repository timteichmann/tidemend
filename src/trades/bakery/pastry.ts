// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pastry pieces as pixel art, built from their cells at any cell size.
 *
 * The cells of a piece are merged into one silhouette first, so neighbouring
 * cells join without seams; then the outline, rounded corners, top-left light
 * and bottom-right shade are found from the silhouette, and each look adds its
 * own surface (seeds, ridges, scores, filling...). Patterns that should run
 * across cells use piece coordinates; per-cell details use cell coordinates.
 * The result is registered as a sprite, so it is drawn (and flashed white or
 * cast as a shadow) like any other.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSpriteFromGrid, hasSprite } from "../../engine/sprites";
import type { Cell } from "./logic";
import { CRUST, PASTRIES } from "./sprites";

/** Small deterministic hash for scattering dots, so the same piece always looks the same. */
function hash(x: number, y: number, k: number): number {
  let h = (x * 374761393 + y * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Sprite name for `cells` (normalised, in the orientation to show) of pastry
 * `kind` at `s` pixels per cell; built on first use.
 */
export function pastrySprite(cells: readonly Cell[], kind: number, s: number): string {
  const name = `bk_p${kind}_${s}_${cells.map((c) => c.join("")).join(".")}`;
  if (!hasSprite(name)) build(name, cells, kind, s);
  return name;
}

function build(name: string, cells: readonly Cell[], kind: number, s: number): void {
  const look = PASTRIES[kind % PASTRIES.length]!;
  const cw = Math.max(...cells.map((c) => c[0])) + 1;
  const ch = Math.max(...cells.map((c) => c[1])) + 1;
  const W = cw * s;
  const H = ch * s;
  const has = new Set(cells.map((c) => c.join(",")));
  const inCell = (cx: number, cy: number) => has.has(`${cx},${cy}`);
  // 1. Silhouette, with the outer corners rounded off.
  const inside = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) inside[y * W + x] = inCell(Math.floor(x / s), Math.floor(y / s)) ? 1 : 0;
  const r = s >= 12 ? 2 : 1;
  for (const [cx, cy] of cells) {
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      // A convex corner: no neighbour on either side (diagonal doesn't matter).
      if (inCell(cx + dx, cy) || inCell(cx, cy + dy)) continue;
      const ox = dx < 0 ? cx * s : cx * s + s - 1;
      const oy = dy < 0 ? cy * s : cy * s + s - 1;
      for (let i = 0; i < r; i++) for (let j = 0; i + j < r; j++) inside[(oy - dy * j) * W + ox - dx * i] = 0;
    }
  }
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? inside[y * W + x]! : 0);
  // 2. Depth: 0 outside, 1 for the ink outline, then counting inward.
  const depth = new Uint8Array(W * H);
  const queue: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!at(x, y)) continue;
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (!at(x + dx, y + dy)) edge = true;
      if (edge) {
        depth[y * W + x] = 1;
        queue.push(y * W + x);
      }
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % W;
    const y = (i - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = (y + dy) * W + x + dx;
      if (at(x + dx, y + dy) && depth[n] === 0) {
        depth[n] = depth[i]! + 1;
        queue.push(n);
      }
    }
  }
  const d = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? depth[y * W + x]! : 0);
  /** Light from the top left: near an edge above/left is lit, below/right is shaded. */
  const lit = (x: number, y: number, n: number) => {
    for (let k = 1; k <= n; k++) if (d(x - k, y) === 1 || d(x, y - k) === 1 || d(x - k, y - k) === 1) return true;
    return false;
  };
  const shaded = (x: number, y: number, n: number) => {
    for (let k = 1; k <= n; k++) if (d(x + k, y) === 1 || d(x, y + k) === 1 || d(x + k, y + k) === 1) return true;
    return false;
  };
  const big = s >= 12;
  const px: (PaletteKey | null)[] = new Array(W * H).fill(null);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dep = depth[y * W + x]!;
      if (!dep) continue;
      if (dep === 1) {
        px[y * W + x] = "0";
        continue;
      }
      const cx = Math.floor(x / s);
      const cy = Math.floor(y / s);
      const lx = x - cx * s;
      const ly = y - cy * s;
      px[y * W + x] = shade(look, x, y, lx, ly, cx, cy, s, dep, big, lit, shaded, inCell, kind);
    }
  }
  defineSpriteFromGrid(name, W, H, px);
}

type Probe = (x: number, y: number, n: number) => boolean;

/** Colour of one pixel of a pastry. */
function shade(
  look: (typeof PASTRIES)[number], x: number, y: number, lx: number, ly: number, cx: number, cy: number, s: number,
  dep: number, big: boolean, lit: Probe, shaded: Probe, inCell: (cx: number, cy: number) => boolean, kind: number,
): PaletteKey {
  const { hi, base, shadow } = look;
  const rim = (fallback: PaletteKey): PaletteKey => (shaded(x, y, big ? 2 : 1) ? shadow : lit(x, y, 1) ? hi : fallback);
  const mid = s / 2 - 0.5;
  switch (look.style) {
    case "bun": {
      // Pull-apart rolls: a soft seam between cells and a glossy dome on each.
      const seamX = (lx === 0 && inCell(cx - 1, cy)) || (lx === s - 1 && inCell(cx + 1, cy));
      const seamY = (ly === 0 && inCell(cx, cy - 1)) || (ly === s - 1 && inCell(cx, cy + 1));
      if ((seamX || seamY) && dep > 2) return lx === 0 || ly === 0 ? hi : shadow;
      const r2 = (lx - mid) ** 2 + (ly - mid) ** 2;
      if (r2 > (s * 0.42) ** 2 && lx + ly > s) return shadow;
      if (big && Math.abs(lx - s * 0.3) + Math.abs(ly - s * 0.28) < 1.5) return "6";
      if (lx + ly < s * 0.55 && dep > 2) return hi;
      if (dep > 2 && hash(x, y, kind) < 0.06) return look.dots[0]!;
      return rim(base);
    }
    case "croissant": {
      // Rolled layers: diagonal ridges running across the whole piece.
      const p = big ? 5 : 4;
      const k = (((x + y) % p) + p) % p;
      if (dep > 2 && k === 0) return shadow;
      if (dep > 2 && k === 1) return hi;
      return rim(base);
    }
    case "loaf": {
      // A scored rye: one light slash per cell, dusted with flour.
      if (dep > 2) {
        const t = lx + ly - (s - 1);
        const along = lx - ly;
        if (Math.abs(along) <= s * 0.3) {
          if (t === 0 || (big && t === -1)) return look.dots[0]!;
          if (t === 1) return shadow;
        }
        if (hash(x, y, 9) < 0.04) return "d";
      }
      return rim(base);
    }
    case "tart": {
      // A pastry crust around the whole piece, filled with fruit.
      const crust = big ? 4 : 3;
      if (dep <= crust) return shaded(x, y, 1) ? CRUST[2] : lit(x, y, 2) ? CRUST[0] : dep === crust ? CRUST[2] : CRUST[1];
      // A berry in the middle of each cell.
      const r2 = (lx - mid) ** 2 + (ly - mid) ** 2;
      const br = big ? 2.2 : 1.2;
      if (r2 <= br * br) return lx < mid && ly < mid ? look.dots[1]! : hi;
      if (r2 <= (br + 1) ** 2 && lx >= mid && ly >= mid) return shadow;
      if (dep === crust + 1 && shaded(x, y, crust + 1)) return shadow;
      return base;
    }
    case "lattice": {
      // A crust rim, and strips of crust woven both ways across the cherries, running over the whole piece.
      const crust = big ? 3 : 2;
      if (dep <= crust) return shaded(x, y, 1) ? CRUST[2] : lit(x, y, 2) ? CRUST[0] : CRUST[1];
      const p = big ? 6 : 5;
      const a = (((x + y) % p) + p) % p;
      const b = (((x - y) % p) + p) % p;
      if (a === 0 || b === 0) return a === 0 && b === 0 ? CRUST[0] : (x + y) % 2 ? CRUST[1] : CRUST[0];
      if (a === 1 || b === 1) return CRUST[2];
      // Glossy cherries showing between the strips.
      if (a === 2 && b === 2) return hi;
      return dep === crust + 1 && shaded(x, y, crust + 1) ? shadow : base;
    }
    case "iced": {
      // White icing on a golden bun: the dough shows along the bottom edge, with drips of icing.
      const band = big ? 3 : 2;
      const drip = hash(x, 0, 5) < 0.3 ? 1 : 0;
      if (shaded(x, y, band - drip) && !lit(x, y, 1)) return shaded(x, y, 1) ? "c" : "d";
      if (shaded(x, y, band - drip + 1) && !lit(x, y, 1)) return shadow;
      if (lit(x, y, 1)) return hi;
      if (dep > 2 && hash(x, y, kind) < (big ? 0.07 : 0.09)) return look.dots[Math.floor(hash(y, x, 3) * look.dots.length)]!;
      return base;
    }
    case "swirl": {
      // A spiral of cinnamon in each cell.
      const dx = lx - mid;
      const dy = ly - mid;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const p = big ? 3 : 2.5;
      const turn = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1;
      if (dep > 2 && dist < s * 0.45) {
        const t = (dist - turn * p + p * 10) % p;
        if (t < 0.9) return dist < 1.2 ? look.dots[0]! : shadow;
      }
      return rim(base);
    }
    case "shortbread": {
      // Docking holes in a neat grid, and sugar on top.
      const q = Math.round(s / 3);
      const hx = lx === q || lx === s - 1 - q;
      const hy = ly === q || ly === s - 1 - q;
      if (dep > 2 && hx && hy) return look.dots[0]!;
      if (dep > 2 && hash(x, y, 7) < 0.05) return "6";
      return rim(base);
    }
  }
}
