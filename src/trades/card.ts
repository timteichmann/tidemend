// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The order card at the top of a trade: how it drops in for a new order,
 * hops when thanked and slides away, its panel, the thanks and the payment
 * column. Each trade lays out the order itself.
 */
import { entries } from "../core/economy";
import { RESOURCES, type Bundle, type ResourceId } from "../core/resources";
import { LINE_H, upTo, wrapText } from "../engine/font";
import { clamp01, easeInQuad, easeOutBack } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";

/** How far above its place a new card still is, `t` seconds after it came in: it drops in and overshoots a little. */
export function cardDrop(t: number): number {
  return t < 0.5 ? Math.round((1 - easeOutBack(clamp01(t / 0.5))) * 60) : 0;
}

/** How far a thanked card has risen `k` seconds after the thanks: a small happy hop. */
export function cardHop(k: number): number {
  return k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
}

/** How far a card has gone up and away, `k` seconds into a slide of `dur` (nothing before it starts). */
export function cardAway(k: number, dur: number): number {
  return Math.round(easeInQuad(clamp01(k / dur)) * 70);
}

/** The card's panel with its shadow: paper, or green once thanked. */
export function cardPanel(g: Gfx, x: number, y: number, w: number, h: number, thanks: boolean): void {
  g.shadow(x, y, w, h);
  g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
}

/** Who says thanks and what, on two lines from `y`. */
export function cardThanks(g: Gfx, x: number, y: number, who: string, text: string): void {
  g.text(`${who}:`, x + 8, y, "n");
  g.text(text, x + 8, y + 12, "n");
}

/** A heart bobbing round (x, y) on a thanked card. */
export function cardHeart(g: Gfx, x: number, y: number, time: number): void {
  g.sprite("ui_heart", x, y + Math.round(Math.sin(time * 4)), { center: true });
}

/**
 * An order's ask wrapped into `room` px left of the payment's divider: 3 px
 * clear of it, unless only touching it keeps the ask on two lines.
 */
export function askLines(ask: string, room: number): readonly string[] {
  const clear = wrapText(ask, room - 3);
  return clear.length <= 2 ? clear : wrapText(ask, room);
}

/**
 * Who is asking and what for, left of the payment and right of the trade's
 * sign: the name, then the ask wrapped onto two lines at most. A card `h`
 * of 36 or more spaces the lines by LINE_H; a 32 px card steps 9 so the
 * second line's descenders stay off the border. `payW` is the width of the
 * payment column.
 */
export function cardAsk(g: Gfx, x: number, y: number, w: number, who: string, ask: string, h = 32, payW = 34): void {
  const tx = x + 22;
  const roomy = h >= 36;
  g.text(who, tx, y + (roomy ? 4 : 3), "a");
  const lines = askLines(ask, w - 22 - payW);
  upTo(lines, 2).forEach((l, k) => g.text(l, tx, y + (roomy ? 14 + k * LINE_H : 12 + k * 9), "c"));
}

/**
 * The payment down the card's right edge (`right`), behind a divider: an
 * icon and amount per resource, the `k`th of `n` at `rowY(n, k)` below `y`.
 */
export function cardPay(
  g: Gfx, right: number, y: number, h: number, pay: Bundle,
  rowY: (n: number, k: number) => number, color: (id: ResourceId) => PaletteKey = () => "a",
): void {
  g.rect(right - 34, y + 4, 1, h - 8, "e");
  const items = entries(pay);
  items.forEach(([id, n], k) => {
    const ry = y + rowY(items.length, k);
    g.sprite(RESOURCES[id].icon, right - 28, ry);
    g.text(String(n), right - 18, ry, color(id));
  });
}
