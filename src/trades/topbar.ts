// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The bar at the top of every trade: "< Town" on the left, Menu on the right
 * with "?" (how to play) just left of it, the trade's resource counters left
 * of "?" and the title centred in the gap. "?" is in the same spot on every
 * trade, so it is always found where it was last time.
 *
 * Under the title, a pip per building stage (core/stages.ts): the stages
 * reached in gold (hollow above the one the puzzles are played at, if an easier
 * one was picked), and the next one filling up as its upgrade is saved for,
 * blinking green once it can be paid. Tapping the title spells that out, and
 * lets the player pick the stage (menu/menu.ts).
 */
import { t } from "../engine/i18n";
import type { Game } from "../core/game";
import { shortCount, textWidth } from "../engine/font";
import { RESOURCES, type ResourceId } from "../core/resources";
import { STAGES } from "../core/stages";
import type { Point } from "../engine/display";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { Button, type ButtonGroup } from "../engine/ui";

const TOWN_RIGHT = 37;
/** Where it ends as just "<", when the title needs the room. */
const TOWN_RIGHT_SMALL = 16;
/** Where the counters end: left of the "?" button. */
const COUNTERS_RIGHT_GAP = 50;

export interface Counter {
  id: ResourceId;
  amount: number;
  /** Lifts the counter a pixel and lights it up, when a reward lands. */
  bump?: boolean;
}

/** The trade's building stage, as the bar shows it. */
export interface StageBadge {
  /** 1..STAGES. */
  stage: number;
  /** The stage the puzzles are played at, at most `stage`. */
  level: number;
  /** How much of the next upgrade is saved up, 0 to 1 (see savedFor). */
  saved: number;
  /** The blink of a payable upgrade's pip: lit or not, now. */
  lit: boolean;
}

/** The MENU button for a scene's top bar. Its right edge lines up on every screen. */
export function menuButton(game: Game, y: number, h: number): Button {
  return new Button(game.display.w - 31, y, 28, h, t("Menu"), () => game.menu.open(), { style: "quiet" });
}

/** The bar's buttons that make room for the title (see fitButtons). */
export interface BarButtons {
  title: Button;
  town: Button;
}

export function addButtons(ui: ButtonGroup, game: Game, tradeId: string): BarButtons {
  // Added first, so the buttons on either side win where their slack overlaps it.
  const title = ui.add(new Button(TOWN_RIGHT + 3, 1, game.display.w - COUNTERS_RIGHT_GAP - TOWN_RIGHT - 6, 15, "", () => game.menu.openStage(tradeId), { style: "bare" }));
  const town = ui.add(new Button(3, 2, TOWN_RIGHT - 3, 13, t("< Town"), () => game.goTown(), { style: "quiet" }));
  ui.add(menuButton(game, 2, 13));
  if (game.guide.has(tradeId)) ui.add(new Button(game.display.w - 46, 2, 13, 13, "?", () => game.guide.open(tradeId), { style: "quiet" }));
  return { title, town };
}

/** Set "< Town" as wide as the bar was drawn with it (see draw), and the title's tap area beside it. */
export function fitButtons(b: BarButtons, townRight: number): void {
  if (b.town.x + b.town.w === townRight) return;
  b.town.w = townRight - b.town.x;
  b.town.label = townRight === TOWN_RIGHT ? t("< Town") : "<";
  const end = b.title.x + b.title.w;
  b.title.x = townRight + 3;
  b.title.w = end - b.title.x;
}

/**
 * How the counters are set, roomiest first: icon to number, counter to
 * counter, the compact numerals, and every count of a thousand or more
 * shortened (10,000 and up always are), then kept to three characters. The
 * bar takes the first that leaves the title room between "< Town" and the
 * counters, or if none does, the first that does once "< Town" is just "<".
 */
const LOOKS: readonly { icon: number; gap: number; small: boolean; short: boolean; tight?: boolean; right: number }[] = [
  { icon: 9, gap: 4, small: false, short: false, right: COUNTERS_RIGHT_GAP },
  { icon: 8, gap: 2, small: false, short: false, right: COUNTERS_RIGHT_GAP },
  { icon: 8, gap: 2, small: true, short: false, right: COUNTERS_RIGHT_GAP - 2 },
  { icon: 8, gap: 2, small: true, short: true, right: COUNTERS_RIGHT_GAP - 2 },
  { icon: 8, gap: 2, small: true, short: true, tight: true, right: COUNTERS_RIGHT_GAP - 2 },
];

interface Layout {
  look: (typeof LOOKS)[number];
  /** The counts as shown. */
  texts: string[];
  /** Left edges of the counters' icons, in the order given. */
  xs: number[];
  /** Right edge of the "< Town" button. */
  townRight: number;
}

function layOut(w: number, counters: readonly Counter[], look: Layout["look"], townRight = TOWN_RIGHT): Layout {
  const texts = counters.map((c) => (look.short || c.amount >= 10000 ? shortCount(c.amount, look.tight) : String(c.amount)));
  const xs: number[] = [];
  let x = w - look.right;
  for (let i = counters.length - 1; i >= 0; i--) {
    x -= textWidth(texts[i]!, look.small) + look.icon;
    xs[i] = x;
    x -= look.gap;
  }
  return { look, texts, xs, townRight };
}

/** The counters laid out so `title` fits beside them (any title, when none is given). */
function layout(w: number, counters: readonly Counter[], title?: string): Layout {
  let l = layOut(w, counters, LOOKS[0]!);
  if (title === undefined) return l;
  const need = textWidth(title) + 2;
  for (const townRight of [TOWN_RIGHT, TOWN_RIGHT_SMALL]) {
    for (const look of LOOKS) {
      l = layOut(w, counters, look, townRight);
      const left = counters.length ? l.xs[0]! - 3 : w - COUNTERS_RIGHT_GAP;
      if (left - townRight >= need) return l;
    }
  }
  return l;
}

/** The title's centre: midway between "< Town" and the counters' well. */
function titleX(w: number, l: Layout): number {
  const left = l.xs.length ? l.xs[0]! - 3 : w - COUNTERS_RIGHT_GAP;
  return Math.round((l.townRight + left) / 2);
}

const PIP_W = 5;
const PIP_H = 3;
const PIP_STEP = PIP_W + 1;

/** The stage pips, centred on `cx`. */
function drawPips(g: Gfx, cx: number, y: number, b: StageBadge): void {
  const x0 = cx - Math.floor((STAGES * PIP_STEP - 1) / 2);
  for (let i = 0; i < STAGES; i++) {
    const x = x0 + i * PIP_STEP;
    if (i < b.stage) {
      g.rect(x, y, PIP_W, PIP_H, "g");
      g.rect(x, y, 1, 1, "f");
      if (i >= b.level) g.rect(x + 1, y + 1, PIP_W - 2, 1, "0");
    } else if (i === b.stage && b.saved >= 1) {
      g.rect(x, y, PIP_W, PIP_H, b.lit ? "p" : "o");
    } else {
      g.rect(x, y, PIP_W, PIP_H, "2");
      // The next pip fills from the left as its upgrade is saved for; full only once it can be paid.
      if (i === b.stage) g.rect(x, y, Math.min(PIP_W - 1, Math.floor(b.saved * PIP_W)), PIP_H, "c");
    }
  }
}

/** Draws the bar. Returns where its "< Town" button has to end (see fitButtons). */
export function draw(g: Gfx, title: string, color: PaletteKey, counters: readonly Counter[], stage: StageBadge): number {
  drawBar(g, 17);
  const l = layout(g.w, counters, title);
  const tx = titleX(g.w, l);
  g.text(title, tx, 2, color, { align: "center", shadow: "0" });
  drawPips(g, tx, 12, stage);
  const { xs, texts, look } = l;
  // The well reaches past the last count's last column.
  if (counters.length) drawWell(g, xs[0]! - 3, 3, g.w - look.right - xs[0]! + 3, 11);
  counters.forEach((c, i) => {
    const x = xs[i]!;
    const bump = c.bump ? -1 : 0;
    const tw = textWidth(texts[i]!, look.small);
    // The counter a reward just landed on glows warm in its well.
    if (bump) g.rectA(x - 2, 4, tw + 1 + look.icon + 3, 9, "g", 0.3);
    g.sprite(RESOURCES[c.id].icon, x, 5 + bump);
    // The compact numerals are two rows shorter: a row lower, they sit in the middle of the icon.
    g.text(texts[i]!, x + look.icon, (look.small ? 6 : 5) + bump, bump ? "g" : "6", { small: look.small });
  });
  return l.townRight;
}

/**
 * The bar across the top of a screen, `h` tall: night-blue, lit along its
 * top edge, with an ink edge and a soft shadow below it.
 */
export function drawBar(g: Gfx, h: number): void {
  g.rect(0, 0, g.w, h, "1");
  g.rect(0, 0, g.w, 1, "2");
  g.rect(0, h - 1, g.w, 1, "2");
  g.rect(0, h, g.w, 1, "0");
  g.rectA(0, h + 1, g.w, 2, "0", 0.22);
}

/** A rounded hollow sunk into the bar, for counters: shaded at the top, lit along its lower lip. */
export function drawWell(g: Gfx, x: number, y: number, w: number, h: number): void {
  g.rect(x + 1, y, w - 2, h, "0");
  g.rect(x, y + 1, w, h - 2, "0");
  g.rect(x + 1, y + h, w - 2, 1, "2");
}

/** The middle of the pip of stage `stage + 1`: the next one, saved up for, under `title`. */
export function pipPos(w: number, counters: readonly Counter[], stage: number, title?: string): Point {
  const x0 = titleX(w, layout(w, counters, title)) - Math.floor((STAGES * PIP_STEP - 1) / 2);
  return { x: x0 + stage * PIP_STEP + 2, y: 13 };
}

/** Where a reward flying to the bar should land: its counter, or the title for other resources. */
export function counterPos(w: number, counters: readonly Counter[], id: ResourceId, title?: string): Point {
  const l = layout(w, counters, title);
  const i = counters.findIndex((c) => c.id === id);
  if (i < 0) return { x: titleX(w, l), y: 8 };
  return { x: l.xs[i]! + 3, y: 8 };
}
