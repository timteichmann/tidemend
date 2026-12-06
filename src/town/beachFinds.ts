// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The tide's finds (core/beach.ts) lying on the sand below the town: each
 * casts a little shadow and now and then catches the light, so they are
 * noticed without anything calling for attention. And the card shown when a
 * find is new to the collection.
 */
import { lower, t } from "../engine/i18n";
import "../art/keepsakes";
import { keepsakeSprite } from "../art/keepsakes";
import { RARITY_NAMES, type Find, type Keepsake } from "../core/beach";
import { entries } from "../core/economy";
import { RESOURCES } from "../core/resources";
import type { Point } from "../engine/display";
import { LINE_H, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { drawPaper, drawRule } from "../engine/ui";
import type { TownFrame } from "./layout";
import { SHORE_Y } from "./scenery";

/** Base-frame row of a find's top: on the dry sand, clear of the wet edge. */
const TOP = SHORE_Y - 9;
/** Seconds between two glints of the same find. */
const GLINT_EVERY = 4.5;

/** Where a find's 7x7 sprite goes, in the map's coordinates. */
export function findBox(f: TownFrame, find: Find): { x: number; y: number } {
  return { x: find.x - 3, y: f.y(TOP + find.y) };
}

/** The find under map point `m`, a little generous for fingers. */
export function findAt(f: TownFrame, finds: readonly Find[], m: Point): Find | null {
  let best: Find | null = null;
  let bestD = Infinity;
  for (const find of finds) {
    const b = findBox(f, find);
    const dx = m.x - (b.x + 3);
    const dy = m.y - (b.y + 3);
    if (Math.abs(dx) > 6 || dy < -7 || dy > 6) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      best = find;
      bestD = d;
    }
  }
  return best;
}

export function drawFinds(g: Gfx, f: TownFrame, finds: readonly Find[], t: number): void {
  for (const find of finds) {
    const { x, y } = findBox(f, find);
    g.rectA(x + 1, y + 6, 6, 1, "0", 0.18);
    g.sprite(keepsakeSprite(find.id), x, y);
    // A brief glint, each find on its own beat.
    const beat = (t + find.x * 0.37) % GLINT_EVERY;
    if (beat < 0.3) {
      const k: PaletteKey = beat < 0.15 ? "6" : "f";
      g.pixel(x + 5, y, k);
      if (beat < 0.15) {
        g.pixel(x + 4, y, "f");
        g.pixel(x + 6, y, "f");
        g.pixel(x + 5, y - 1, "f");
        g.pixel(x + 5, y + 1, "f");
      }
    }
  }
}

/** Colour of a rarity's name. */
const RARITY_COLOR: readonly PaletteKey[] = ["8", "3", "h"];

const CARD_W = 148;

/** The card's height for `k`, with a line of `hint` or not. */
function cardH(k: Keepsake, hint: string | null): number {
  return 74 + (wrapText(t(k.about), CARD_W - 16).length + (hint ? 1 : 0)) * LINE_H + 22;
}

/** The card of a new keepsake, centred on the screen; returns where its button goes (40x13). */
export function cardButton(w: number, h: number, k: Keepsake, hint: string | null): { x: number; y: number } {
  const ch = cardH(k, hint);
  return { x: Math.floor(w / 2) - 20, y: Math.floor(h / 2 - ch / 2) + ch - 19 };
}

/** The card of a keepsake just found for the first time. `hint` adds a line under it. */
export function drawKeepsakeCard(g: Gfx, k: Keepsake, hint: string | null): void {
  g.dim(0.5);
  const ch = cardH(k, hint);
  const x = Math.floor(g.w / 2 - CARD_W / 2);
  const y = Math.floor(g.h / 2 - ch / 2);
  drawPaper(g, x, y, CARD_W, ch);
  const cx = Math.floor(g.w / 2);
  g.text(t("New keepsake!"), cx, y + 6, "b", { align: "center" });
  drawRule(g, x + 8, y + 16, CARD_W - 16);
  g.ellipse(cx, y + 36, 15, 12, "e", 1);
  g.sprite(keepsakeSprite(k.id), cx - 10, y + 24, { scale: 3 });
  g.text(t(k.name), cx, y + 52, "a", { align: "center" });
  g.text(t(RARITY_NAMES[k.rarity]), cx, y + 62, RARITY_COLOR[k.rarity]!, { align: "center" });
  const lines = wrapText(t(k.about), CARD_W - 16);
  lines.forEach((l, i) => g.text(l, x + 8, y + 74 + i * LINE_H, "a"));
  if (hint) g.text(t(hint), cx, y + 74 + lines.length * LINE_H + 1, "3", { align: "center" });
}

/** "Cockle shell: +5 fish", for the toast of a pick-up. */
export function giftText(k: Keepsake): string {
  const parts = entries(k.gift);
  if (parts.length > 2) return t("{name}: +{n} of everything", { name: t(k.name), n: parts[0]![1] });
  return `${t(k.name)}: ` + parts.map(([id, n]) => `+${n} ${lower(RESOURCES[id].name)}`).join(", ");
}
