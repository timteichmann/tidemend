// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Where the parts of a trade's screen go, upright or on its side.
 *
 * Upright (portrait) every trade stacks the same way: the top bar, the order
 * card under it, the puzzle, and a foot strip with the hint line and the
 * buttons. On its side (landscape) there is no height to spare for that, so
 * the card, the hint and the buttons move into a column down the left, below
 * the top bar, and the puzzle gets everything right of it, top to bottom.
 *
 * Each trade still draws its own room; it takes the card's box, the puzzle's
 * area and the hint's place from here instead of fixed numbers. Portrait
 * values are exactly the numbers the trades always used.
 */
import { contentX, isLandscape, type Point } from "../engine/display";
import { LINE_H, textWidth, upTo, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import { t } from "../engine/i18n";
import type { PaletteKey } from "../engine/palette";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The top bar's height (see topbar.ts); its shadow reaches two rows further. */
export const BAR_H = 17;

/** Side column: about a third of the screen, within these widths. */
const SIDE_MIN = 112;
const SIDE_MAX = 148;
/** The order card in the side column: tall enough for the name, three lines of ask and the payment. */
export const SIDE_CARD_H = 62;
/** Buttons stacked at the side column's foot. */
const SIDE_BTN_H = 14;
const SIDE_BTN_STEP = 17;

export interface TradeFrame {
  landscape: boolean;
  /** The screen's size. */
  w: number;
  h: number;
  /** The order card's box (where it rests, before any drop or hop). */
  card: Rect;
  /** Where the puzzle may go: from `top` to `foot`, `x` to `x + w`. Portrait: below the card, above the foot strip. */
  play: Rect;
  /** Top and bottom of the puzzle's area, and its horizontal middle. */
  top: number;
  foot: number;
  cx: number;
  /** The side column (landscape only). */
  side: Rect | null;
}

/**
 * The frame for a screen `w` x `h`. The portrait numbers are the trade's own:
 * its card's top and height, and its foot strip's height.
 */
export function tradeFrame(w: number, h: number, cardY = 22, cardH = 32, foot = 38): TradeFrame {
  if (!isLandscape(w, h)) {
    const top = cardY + cardH;
    return {
      landscape: false, w, h,
      card: { x: 4, y: cardY, w: w - 8, h: cardH },
      play: { x: 0, y: top, w, h: h - foot - top },
      top, foot: h - foot, cx: w / 2,
      side: null,
    };
  }
  const sw = sideWidth(w);
  const top = BAR_H + 1;
  return {
    landscape: true, w, h,
    card: { x: 4, y: BAR_H + 4, w: sw - 8, h: SIDE_CARD_H },
    play: { x: sw, y: top, w: w - sw, h: h - top },
    top, foot: h, cx: sw + (w - sw) / 2,
    side: { x: 0, y: top, w: sw, h: h - top },
  };
}

export function sideWidth(w: number): number {
  return Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.round(w * 0.3)));
}

/** The width a button needs for `label`: a little room either side, and an icon's (see Button) if it has one. */
export function buttonNeeds(label: string, icon: boolean): number {
  return textWidth(label) + (icon ? 12 : 8);
}

/** The widths of the foot buttons most trades have (see TradeScene.addPlayButtons): Undo with its icon, Restart, Hint. */
export function footLabels(): number[] {
  return [buttonNeeds(t("Undo"), true), buttonNeeds(t("Restart"), false), buttonNeeds(t("Hint"), false)];
}

/**
 * Boxes for a trade's `n` foot buttons, the same in every trade: upright in
 * a row along the foot, on its side at the side column's foot (see
 * sideButtons). The last is the main one (Hint, mostly): at the right
 * upright, across the bottom on its side.
 *
 * Upright three are 52 px each, spread along the foot; two share the row
 * in halves across the same span; four are the sail loft's and the
 * garden's row, a switch second.
 */
export function footButtons(f: TradeFrame, n: number, labels: readonly (string | number)[] = []): Rect[] {
  if (f.side) return sideButtons(f, n, labels);
  const y = f.h - 19;
  if (n === 4) {
    const ox = contentX(f.w);
    return [[3, 38], [44, 54], [101, 38], [142, 35]].map(([x, w]) => ({ x: ox + x!, y, w: w!, h: 14 }));
  }
  const bw = n === 3 ? 52 : Math.floor((168 - 6 * (n - 1)) / n);
  const gap = Math.floor((f.w - n * bw) / (n + 1));
  return Array.from({ length: n }, (_, k) => ({ x: gap * (k + 1) + bw * k, y, w: bw, h: 14 }));
}

/**
 * Boxes for `n` buttons at the foot of the side column, top to bottom:
 * three as two in a row over one across (the first two `labels` fitting
 * half the column), four two to a row if their `labels` fit, others
 * stacked across, two in the same rows as three. A number in place of a
 * label is the width that button needs.
 */
export function sideButtons(f: TradeFrame, n: number, labels: readonly (string | number)[] = []): Rect[] {
  const s = f.side!;
  const bw = Math.floor((s.w - 20) / 2);
  // Labels too long for half the column (an icon's worth spare, unless given as a width) stack the buttons instead.
  const fits = (l: string | number) => (typeof l === "number" ? l : textWidth(l) + 12) <= bw;
  const fit = labels.every(fits);
  if (n === 3 && labels.length === 3 && labels.slice(0, 2).every(fits)) {
    const y = f.h - 5 - SIDE_BTN_H - SIDE_BTN_STEP;
    return [
      { x: s.x + 6, y, w: bw, h: SIDE_BTN_H },
      { x: s.x + s.w - 8 - bw, y, w: bw, h: SIDE_BTN_H },
      { x: s.x + 6, y: f.h - 5 - SIDE_BTN_H, w: s.w - 14, h: SIDE_BTN_H },
    ];
  }
  if (n === 4 && fit) {
    // Two to a row.
    const rows = n / 2;
    return Array.from({ length: n }, (_, k) => {
      const y = f.h - 5 - SIDE_BTN_H - (rows - 1 - Math.floor(k / 2)) * SIDE_BTN_STEP;
      return { x: k % 2 ? s.x + s.w - 8 - bw : s.x + 6, y, w: bw, h: SIDE_BTN_H };
    });
  }
  // Across the column, as wide as the bottom one of three.
  const y0 = f.h - 5 - (n - 1) * SIDE_BTN_STEP - SIDE_BTN_H;
  return Array.from({ length: n }, (_, k) => ({ x: s.x + 6, y: y0 + k * SIDE_BTN_STEP, w: s.w - 14, h: SIDE_BTN_H }));
}

/** An order slip's height in the side column, and from one to the next. */
const SLIP_H = 34;
const SLIP_STEP = 36;

/** Boxes for `n` order slips stacked down the side column from its top, for the trades with several orders at once (see slipHead in card.ts). */
export function sideSlips(f: TradeFrame, n: number): Rect[] {
  const c = f.card;
  return Array.from({ length: n }, (_, k) => ({ x: c.x, y: c.y + k * SLIP_STEP, w: c.w, h: SLIP_H }));
}

/** The top of `buttons` buttons in the side column (see sideButtons); three are the usual foot buttons. */
export function sideTop(f: TradeFrame, buttons = 3): number {
  return sideButtons(f, buttons, buttons === 3 ? footLabels() : [])[0]!.y;
}

/** The room in the side column between the card and the buttons, for the hint line. */
function sideInfo(f: TradeFrame, buttons: number | readonly (string | number)[]): { top: number; bottom: number } {
  const top = f.card.y + f.card.h + 4;
  const n = typeof buttons === "number" ? buttons : buttons.length;
  const bottom = n ? sideButtons(f, n, typeof buttons !== "number" ? buttons : n === 3 ? footLabels() : [])[0]!.y - 4 : f.h - 4;
  return { top, bottom };
}

/**
 * The side column: night-blue like the top bar, which it hangs from, with
 * an ink edge and a soft shadow falling on the room to its right.
 */
export function drawSide(g: Gfx, f: TradeFrame): void {
  if (f.side) drawSideColumn(g, f.side);
}

/** A side column in `s`: for the town's board, which has one of its own. */
export function drawSideColumn(g: Gfx, s: Rect): void {
  const r = s.x + s.w;
  g.rect(s.x, s.y, s.w - 1, s.h, "1");
  g.rect(r - 2, s.y, 1, s.h, "2");
  g.rect(r - 1, s.y, 1, s.h, "0");
  g.rectA(r, s.y, 2, s.h, "0", 0.22);
}

/**
 * The hint line: in portrait centred at (`cx`, `y`) as the trade always had
 * it; in landscape wrapped into the side column, centred in the room
 * between the card (or `below`) and the buttons (their count, or their labels: see sideButtons).
 */
export function drawInfo(g: Gfx, f: TradeFrame, text: string, y: number, buttons: number | readonly (string | number)[] = 3, below?: number, color: PaletteKey = "f"): void {
  if (!text) return;
  if (!f.side) {
    g.text(text, f.cx, y, color, { align: "center", shadow: "0" });
    return;
  }
  const room = sideInfo(f, buttons);
  // Below something else the trade keeps in the column, if any.
  const top = below ?? room.top;
  const bottom = room.bottom;
  const all = wrapText(text, f.side.w - 10);
  const cx = f.side.x + Math.floor(f.side.w / 2);
  const max = Math.max(1, Math.floor((bottom - top) / LINE_H));
  if (all.length > max) {
    // Short of room: the lines 9 px apart as on the short card (a line is 7 tall), as many as fit.
    const n = Math.max(1, Math.floor((bottom - top - 7) / (LINE_H - 1)) + 1);
    const lines = upTo(all, n);
    const y0 = Math.round(top + (bottom - top - ((lines.length - 1) * (LINE_H - 1) + 7)) / 2);
    lines.forEach((l, i) => g.text(l, cx, y0 + i * (LINE_H - 1), color, { align: "center", shadow: "0" }));
    return;
  }
  const lines = all;
  const y0 = Math.round(top + (bottom - top - lines.length * LINE_H) / 2);
  lines.forEach((l, i) => g.text(l, cx, y0 + i * LINE_H, color, { align: "center", shadow: "0" }));
}

/**
 * What the thing picked is, in the side column under the order slips: its
 * name, then what to know about it. Set as the hint line is (see drawInfo).
 * Returns the row under the last line.
 */
export function drawSideNote(g: Gfx, f: TradeFrame, lines: readonly string[], titled: boolean, below: number, room = 0): number {
  const s = f.side!;
  const all = lines.flatMap((l) => wrapText(l, s.w - 10));
  const bottom = f.h - 4 - room;
  // Short of room: 9 px apart, as many as fit.
  const step = all.length * LINE_H <= bottom - below ? LINE_H : LINE_H - 1;
  const shown = upTo(all, Math.max(1, Math.floor((bottom - below - 7) / step) + 1));
  const y0 = Math.round(below + (bottom - below - ((shown.length - 1) * step + 7)) / 2);
  const cx = s.x + Math.floor(s.w / 2);
  shown.forEach((l, i) => g.text(l, cx, y0 + i * step, titled && i === 0 ? "g" : "f", { align: "center", shadow: "0" }));
  return y0 + shown.length * step;
}

/** Where a payment flies from: the card's payment, `portraitY` down in portrait as the trade has it. */
export function payFrom(f: TradeFrame, portraitY: number): Point {
  if (!f.landscape) return { x: f.w - 30, y: portraitY };
  return { x: f.card.x + Math.floor(f.card.w / 2), y: f.card.y + f.card.h - 8 };
}

/** The most a trade's play area is ever zoomed (see TradeScene.boardSize). */
export const MAX_ZOOM = 3;

/**
 * The frame as seen from inside a play area zoomed `z` times: the screen's
 * coordinates divided by `z`, the play area rounded inwards to whole pixels.
 * Its side column is the room left of the play area there; the real side
 * column, card and buttons stay in the screen's own frame.
 */
export function zoomFrame(f: TradeFrame, z: number): TradeFrame {
  if (z === 1) return f;
  const x = Math.ceil(f.play.x / z);
  const y = Math.ceil(f.play.y / z);
  const w = Math.floor(f.w / z);
  const h = Math.floor(f.h / z);
  const c = f.card;
  return {
    landscape: f.landscape, w, h,
    card: { x: Math.floor(c.x / z), y: Math.floor(c.y / z), w: Math.floor(c.w / z), h: Math.floor(c.h / z) },
    play: { x, y, w: w - x, h: h - y },
    top: y, foot: h, cx: x + (w - x) / 2,
    side: { x: 0, y, w: x, h: h - y },
  };
}

/**
 * An upright frame as seen from inside a play area zoomed `z` times about
 * row `top` (see TradeScene.zoomSpan): as wide as the screen divided by `z`,
 * and as tall as leaves `foot` under it, so that everything placed from the
 * card down or from the foot up lands where it would on a small screen.
 */
export function zoomUpright(f: TradeFrame, z: number, top: number, foot: number): TradeFrame {
  if (z === 1) return f;
  const w = Math.ceil(f.w / z);
  // (A hair over, so a whole number of rows isn't floored to one less by rounding.)
  const h = top + Math.floor((f.h - top - foot) / z + 1e-9) + foot;
  const below = f.h - f.foot;
  return {
    landscape: false, w, h, card: f.card,
    play: { x: 0, y: f.top, w, h: h - below - f.top },
    top: f.top, foot: h - below, cx: w / 2,
    side: null,
  };
}

/** The play area on the smallest screen on its side (320 x 180), which every trade's landscape layout fits. */
export const MIN_PLAY: { w: number; h: number } = (() => {
  const f = tradeFrame(320, 180);
  return { w: f.play.w, h: f.play.h };
})();
