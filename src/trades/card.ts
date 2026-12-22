// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The order card at the top of a trade: how it drops in for a new order,
 * hops when thanked and slides away, its panel, the thanks and the payment
 * column. Each trade lays out the order itself.
 */
import { entries } from "../core/economy";
import { RESOURCES, type Bundle, type ResourceId } from "../core/resources";
import { LINE_H, textWidth, upTo, wrapText } from "../engine/font";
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

/**
 * A card in the landscape side column (see frame.ts): narrow and tall, so
 * the ask runs under the name and the payment along the foot.
 */
export function isTallCard(h: number): boolean {
  return h >= 50;
}

/** Where a trade's sign sits on the card: `portraitY` below the top as the trade has it, or the top-left corner of a tall card. */
export function signY(y: number, h: number, portraitY: number): number {
  return y + (isTallCard(h) ? 4 : portraitY);
}

/**
 * Who says thanks and what, on two lines from `y`. On a tall card `w` wide
 * the thanks may wrap, a line further down for each.
 */
export function cardThanks(g: Gfx, x: number, y: number, who: string, text: string, w = 0, h = 0): void {
  if (isTallCard(h)) {
    g.text(`${who}:`, x + 6, y + 4, "n");
    upTo(wrapText(text, w - 12), 3).forEach((l, k) => g.text(l, x + 6, y + 16 + k * LINE_H, "n"));
    return;
  }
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
  if (isTallCard(h)) {
    // The name beside the sign, the ask under both across the card. A
    // name too long for one line there takes two, a line apart as on the
    // short card, clear of the ask.
    const names = textWidth(who) <= w - 26 ? [who] : upTo(wrapText(who, w - 26), 2);
    if (names.length === 1) g.text(who, x + 22, y + 8, "a");
    else names.forEach((l, k) => g.text(l, x + 22, y + 3 + k * 9, "a"));
    upTo(wrapText(ask, w - 10), 3).forEach((l, k) => g.text(l, x + 5, y + 22 + k * 9, "c"));
    return;
  }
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
  w = 0,
): void {
  const items = entries(pay);
  if (isTallCard(h)) {
    // Along the foot of a tall card `w` wide, behind a rule, centred.
    const left = right - w;
    g.rect(left + 4, y + h - 15, w - 8, 1, "e");
    const widths = items.map(([, n]) => 10 + textWidth(String(n)));
    const all = widths.reduce((a, b) => a + b, 0) + (items.length - 1) * 6;
    let ix = left + Math.round((w - all) / 2);
    items.forEach(([id, n], k) => {
      g.sprite(RESOURCES[id].icon, ix, y + h - 11);
      g.text(String(n), ix + 10, y + h - 11, color(id));
      ix += widths[k]! + 6;
    });
    return;
  }
  g.rect(right - 34, y + 4, 1, h - 8, "e");
  items.forEach(([id, n], k) => {
    const ry = y + rowY(items.length, k);
    g.sprite(RESOURCES[id].icon, right - 28, ry);
    g.text(String(n), right - 18, ry, color(id));
  });
}

/** How a row of pay is spaced, roomiest first: icon to number, item to item, compact numerals. */
const PAY_LOOKS: readonly { icon: number; gap: number; small: boolean }[] = [
  { icon: 9, gap: 4, small: false },
  { icon: 8, gap: 2, small: false },
  { icon: 8, gap: 2, small: true },
];

/** A payment in one row in the roomiest look that fits `room`: how wide it is (with the blank column after the last digit), and drawing it from (x, y). */
export function payRow(pay: Bundle, room: number): { w: number; draw: (g: Gfx, x: number, y: number) => void } {
  const items = entries(pay);
  const width = (l: (typeof PAY_LOOKS)[number]) => items.reduce((s, [, m]) => s + l.icon + textWidth(String(m), l.small) + l.gap, 1 - l.gap);
  const look = PAY_LOOKS.find((l) => width(l) <= room) ?? PAY_LOOKS[PAY_LOOKS.length - 1]!;
  return {
    w: width(look),
    draw: (g, x, y) => {
      for (const [id, m] of items) {
        g.sprite(RESOURCES[id].icon, x, y);
        g.text(String(m), x + look.icon, y + (look.small ? 1 : 0), "a", { small: look.small });
        x += look.icon + textWidth(String(m), look.small) + look.gap;
      }
    },
  };
}

/** Where things sit on an order slip (see sideSlips in frame.ts): what is wanted starts `SLIP_WANTS` below its top. */
export const SLIP_WANTS = 12;

/** The top row of an order slip `w` wide in the side column: who asks at the left, the pay at the right. */
export function slipHead(g: Gfx, x: number, y: number, w: number, who: string, pay: Bundle): void {
  g.text(who, x + 5, y + 2, "a");
  const row = payRow(pay, w - 5 - textWidth(who) - 4 - 4);
  row.draw(g, x + w - 4 - row.w, y + 2);
}

/** A slip's thanks, with a bobbing heart. */
export function slipThanks(g: Gfx, x: number, y: number, w: number, who: string, thanks: string, time: number): void {
  g.text(who, x + 5, y + 2, "a");
  g.text(thanks, x + 5, y + 17, "n");
  cardHeart(g, x + w - 14, y + 20, time);
}

/**
 * How far a slip is moved left, `t` seconds after its order was met: the
 * old one goes off the screen's edge, the next comes in from there. (Upright
 * the cards go up and down; stacked, they would cross each other.)
 */
export function slipSlide(t: number, w: number): number {
  const away = w + 8;
  if (t < 0.45) return 0;
  if (t < 0.6) return Math.round(easeInQuad((t - 0.45) / 0.15) * away);
  return Math.round((1 - easeOutBack(clamp01((t - 0.6) / 0.5))) * away);
}
