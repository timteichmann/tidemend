// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The dialog box the townsfolk speak in: the trades' introductions
 * (menu/guide.ts) and Auntie Marrow's letters in town (town/scene.ts).
 * It sits in the middle of the screen with the speaker's large portrait at
 * its top, a title in large print and a line under it beside, then the text.
 * Buttons go in its foot, which callers lay out from `foot()`.
 */
import { BIG_PORTRAIT_H, BIG_PORTRAIT_W, drawBigPortrait } from "../art/bigPortraits";
import { isLandscape } from "../engine/display";
import { textWidth, upTo, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import { drawPaper, drawRule } from "../engine/ui";

/** The speaker's name is printed at twice the font's size. */
const TITLE_SCALE = 2;
const LINE_H = 11;
/** The box's widest, and its margin to the screen's edges. */
const MAX_W = 196;
/** On a screen on its side, wider: the text takes fewer lines of the short height. */
const MAX_W_SIDE = 280;
const MARGIN = 4;
export const PAD = 7;
const HEAD_H = BIG_PORTRAIT_H + 10;
const FOOT_H = 23;
/** Keeps the box below the screens' headers. */
const TOP = 26;

/** Seconds between blinks, and how long one lasts. */
const BLINK_EVERY = 3.4;
const BLINK_FOR = 0.15;

/** The speaker's face at time `t` while not talking: now and then a blink. */
export function idleFace(t: number): "open" | "blink" {
  return t % BLINK_EVERY < BLINK_FOR ? "blink" : "open";
}

export interface DialogBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The box's width on a screen `w` x `h`. */
function boxWidth(w: number, h: number): number {
  return Math.min(isLandscape(w, h) ? MAX_W_SIDE : MAX_W, w - 2 * MARGIN);
}

/** `text` broken into the lines of a box on a screen `w` x `h`. */
export function dialogLines(text: string, w: number, h: number): string[] {
  return wrapText(text, boxWidth(w, h) - 2 * PAD);
}

/** The box on a `w` x `h` screen, tall enough for `lines` lines of text. */
export function dialogBox(w: number, h: number, lines: number): DialogBox {
  const bw = boxWidth(w, h);
  const bh = HEAD_H + lines * LINE_H + 6 + FOOT_H;
  // Over the header only where the screen is too short for it below.
  const y = Math.min(Math.max(TOP, Math.floor((h - bh) / 2)), Math.max(0, h - bh));
  return { x: Math.floor((w - bw) / 2), y, w: bw, h: bh };
}

/** Top of the buttons in the box's foot; they are 15 tall. */
export function dialogFoot(r: DialogBox): number {
  return r.y + r.h - FOOT_H + 3;
}

/** Middle of the box's foot, for a row of page dots. */
export function dialogFootMid(r: DialogBox): number {
  return r.y + r.h - FOOT_H + 9;
}

/**
 * The box with its speaker at the top: portrait `who` in `frame`, `title`
 * in large print and `sub` under it. Then `lines`, the first `typed`
 * letters of them (all by default).
 */
export function drawDialog(
  g: Gfx,
  r: DialogBox,
  who: { id: string; frame: "open" | "blink" | "talk"; title: string; sub: string },
  lines: readonly string[],
  typed = Infinity,
): void {
  drawPaper(g, r.x, r.y, r.w, r.h);
  const px = r.x + PAD;
  const py = r.y + 6;
  g.shadow(px - 1, py - 1, BIG_PORTRAIT_W + 2, BIG_PORTRAIT_H + 2, 0.2);
  drawBigPortrait(g, who.id, px, py, who.frame);
  const nx = px + BIG_PORTRAIT_W + 6;
  // The title keeps clear of the close button in the top right corner. A
  // long one goes onto two lines, word by word, and the line under it moves
  // down to make room; a word too long even then prints at the normal size.
  const room = r.x + r.w - 21 - nx;
  const big = (s: string) => textWidth(s) * TITLE_SCALE <= room;
  if (big(who.title)) {
    g.text(who.title, nx, py + 11, "a", { scale: TITLE_SCALE, shadow: "e" });
    g.text(who.sub, nx, py + 32, "c");
  } else {
    const words = who.title.split(" ");
    const cut = words.findIndex((_, k) => k > 0 && !big(words.slice(0, k + 1).join(" ")));
    const first = words.slice(0, cut < 0 ? words.length : cut).join(" ");
    const rest = cut < 0 ? "" : words.slice(cut).join(" ");
    if (rest && big(first) && big(rest)) {
      g.text(first, nx, py + 1, "a", { scale: TITLE_SCALE, shadow: "e" });
      // A line apart by the first line's descenders too (the y of "Granny"), so they don't touch the second.
      g.text(rest, nx, py + 19, "a", { scale: TITLE_SCALE, shadow: "e" });
      g.text(who.sub, nx, py + 37, "c");
    } else {
      upTo(wrapText(who.title, room), 2).forEach((l, k) => g.text(l, nx, py + 11 + k * LINE_H, "a"));
      g.text(who.sub, nx, py + 32, "c");
    }
  }
  drawRule(g, r.x + PAD, r.y + HEAD_H, r.w - 2 * PAD);

  let left = Math.floor(typed);
  const ty = r.y + HEAD_H + 6;
  lines.forEach((line, i) => {
    if (left <= 0) return;
    g.text(line.slice(0, left), r.x + PAD, ty + i * LINE_H, "a");
    // The space the wrap dropped counts as typed too.
    left -= line.length + 1;
  });
}
