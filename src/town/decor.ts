// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The decorations standing in town (core/decor.ts): where each one's sprite
 * goes, its shadow, snow in winter and its light at night. The town scene
 * draws them among the buildings, back to front, so the animals walk behind
 * and in front of them (see TownScene.drawBuildings).
 */
import { DECOR_H, DECOR_SPOTS, DECOR_W, type DecorSpot } from "../core/decor";
import type { Gfx } from "../engine/gfx";
import type { Block } from "./animal";
import { getSprite } from "../engine/sprites";
import { DECOR_GLOW } from "./decorArt";
import type { TownFrame } from "./layout";
import { snowCap } from "./seasonArt";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A decoration standing in a spot, as the town draws it. */
export interface Standing {
  spot: DecorSpot;
  id: string;
  /** Drawn see-through: a preview of one not bought yet. */
  ghost: boolean;
}

export function decorSprite(id: string): string {
  return `decor_${id}`;
}

export function getSpot(id: string): DecorSpot | undefined {
  return DECOR_SPOTS.find((s) => s.id === id);
}

/** Screen row of a spot's foot (map coordinates). */
export function spotFoot(f: TownFrame, spot: DecorSpot): number {
  return f.y(spot.y);
}

/** Where decoration `id`'s sprite goes in `spot`: centred on it, standing on its foot row. */
export function decorBox(f: TownFrame, spot: DecorSpot, id: string): Rect {
  const d = getSprite(decorSprite(id));
  return { x: spot.x - Math.floor(d.w / 2), y: spotFoot(f, spot) + 1 - d.h, w: d.w, h: d.h };
}

/** Rows of ground a decoration stands on, back from its foot: about its shadow's depth. */
const DECOR_DEPTH = 4;

/**
 * The ground decoration `id` stands on in `spot` (base frame), which the
 * animals walk round: its columns, and its shadow's rows from just behind it
 * to its foot's contact line.
 */
export function decorBlock(spot: DecorSpot, id: string): Block {
  const w = getSprite(decorSprite(id)).w;
  const x0 = spot.x - Math.floor(w / 2);
  return { x0, x1: x0 + w - 1, y0: spot.y - DECOR_DEPTH, y1: spot.y + 1 };
}

/** The room a spot has: the most any decoration takes up there. */
export function spotBox(f: TownFrame, spot: DecorSpot): Rect {
  return { x: spot.x - Math.floor(DECOR_W / 2), y: spotFoot(f, spot) + 1 - DECOR_H, w: DECOR_W, h: DECOR_H };
}

/** The spot under map point (x, y), a little generous for fingers; null if none. */
export function spotAt(f: TownFrame, x: number, y: number): DecorSpot | null {
  for (const s of DECOR_SPOTS) {
    const b = spotBox(f, s);
    if (x >= b.x - 2 && x < b.x + b.w + 2 && y >= b.y - 2 && y < b.y + b.h + 3) return s;
  }
  return null;
}

/** What stands in town: `placed` by spot, with a `preview` of one decoration in one spot over it. */
export function standing(placed: Readonly<Record<string, string>>, preview: { spot: string; id: string; ghost: boolean } | null): Standing[] {
  const out: Standing[] = [];
  for (const spot of DECOR_SPOTS) {
    if (preview?.spot === spot.id) {
      out.push({ spot, id: preview.id, ghost: preview.ghost });
      continue;
    }
    const id = placed[spot.id];
    // A decoration being tried elsewhere has left its own spot.
    if (id && !(preview && preview.id === id)) out.push({ spot, id, ghost: false });
  }
  return out.sort((a, b) => a.spot.y - b.spot.y || a.spot.x - b.spot.x);
}

/** Its shadow on the ground: a squat ellipse shifted right, and a contact line under its foot. */
export function drawDecorShadow(g: Gfx, f: TownFrame, s: Standing): void {
  const b = decorBox(f, s.spot, s.id);
  const foot = b.y + b.h;
  const a = s.ghost ? 0.5 : 1;
  g.ellipse(b.x + b.w / 2 + 2, foot - 1, b.w / 2 + 1, 2, "0", 0.18 * a);
  g.rectA(b.x + 1, foot, b.w - 1, 1, "0", 0.2 * a);
}

export function drawDecor(g: Gfx, f: TownFrame, s: Standing, winter: boolean): void {
  const b = decorBox(f, s.spot, s.id);
  const name = decorSprite(s.id);
  g.sprite(name, b.x, b.y, s.ghost ? { alpha: 0.55 } : undefined);
  if (winter && !s.ghost) g.sprite(snowCap(name), b.x, b.y);
}

/** Its light after dark (`night` from 0 to 1): a warm pool and the lit panes, over the night's shade. */
export function drawDecorLight(g: Gfx, f: TownFrame, s: Standing, night: number): void {
  const at = DECOR_GLOW[s.id];
  if (!at || s.ghost || night <= 0) return;
  const b = decorBox(f, s.spot, s.id);
  g.ellipse(b.x + at.x, b.y + at.y, 7, 6, "g", 0.12 * night);
  g.ellipse(b.x + at.x, b.y + at.y, 4, 3, "g", 0.12 * night);
  g.sprite(`${decorSprite(s.id)}_lit`, b.x, b.y, { alpha: night });
}
