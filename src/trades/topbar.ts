// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The bar at the top of every trade: "< TOWN" on the left, MENU on the right,
 * the trade's resource counters left of MENU and the title centred in the gap.
 */
import type { Game } from "../core/game";
import { RESOURCES, type ResourceId } from "../core/resources";
import type { Point } from "../engine/display";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { Button, type ButtonGroup } from "../engine/ui";
import { menuButton } from "../menu/menu";

const TOWN_RIGHT = 37;
/** Where the counters end: left of the MENU button. */
const COUNTERS_RIGHT_GAP = 35;

export interface Counter {
  id: ResourceId;
  amount: number;
  /** Lifts the counter a pixel and lights it up, when a reward lands. */
  bump?: boolean;
}

export function addButtons(ui: ButtonGroup, game: Game): void {
  ui.add(new Button(3, 3, 34, 11, "< TOWN", () => game.goTown(), { style: "quiet" }));
  ui.add(menuButton(game, 3, 11));
}

/** Left edges of the counters' icons, in the order given. */
function counterXs(w: number, counters: readonly Counter[]): number[] {
  const xs: number[] = [];
  let x = w - COUNTERS_RIGHT_GAP;
  for (let i = counters.length - 1; i >= 0; i--) {
    x -= String(counters[i]!.amount).length * 4 + 8;
    xs[i] = x;
    x -= 4;
  }
  return xs;
}

/** The title's centre: midway between "< TOWN" and the counters. */
function titleX(w: number, counters: readonly Counter[]): number {
  const left = counterXs(w, counters)[0] ?? w - COUNTERS_RIGHT_GAP;
  return Math.round((TOWN_RIGHT + left) / 2);
}

export function draw(g: Gfx, title: string, color: PaletteKey, counters: readonly Counter[]): void {
  g.rect(0, 0, g.w, 17, "1");
  g.rect(0, 17, g.w, 1, "0");
  g.rect(0, 16, g.w, 1, "2");
  g.rectA(0, 18, g.w, 2, "0", 0.18);
  g.text(title, titleX(g.w, counters), 6, color, { align: "center", shadow: "0" });
  const xs = counterXs(g.w, counters);
  counters.forEach((c, i) => {
    const x = xs[i]!;
    const bump = c.bump ? -1 : 0;
    g.sprite(RESOURCES[c.id].icon, x, 5 + bump);
    g.text(String(c.amount), x + 9, 6 + bump, bump ? "g" : "6");
  });
}

/** Where a reward flying to the bar should land: its counter, or the title for other resources. */
export function counterPos(w: number, counters: readonly Counter[], id: ResourceId): Point {
  const i = counters.findIndex((c) => c.id === id);
  if (i < 0) return { x: titleX(w, counters), y: 8 };
  return { x: counterXs(w, counters)[i]! + 3, y: 8 };
}
