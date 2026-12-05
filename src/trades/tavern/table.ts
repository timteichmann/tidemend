// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What every Tavern table's screen shares: the room (room.ts), the top bar
 * with the tincture counter, the signs to switch tables, the critters on
 * the wall and the baize, the status line, and saving the house (house.ts).
 * Each table (Tideturn, Pyramid, Poker Squares) is its own scene on top of
 * this; switching tables swaps the scene.
 */
import type { Game } from "../../core/game";
import type { ResourceId } from "../../core/resources";
import { tideSeed } from "../../core/tide";
import { Critters, isTap } from "../../art/critters";
import type { Point } from "../../engine/display";
import { Particles, rand, pickOne } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import { textWidth } from "../../engine/font";
import { audio } from "../../engine/audio";
import { Rewards } from "../rewards";
import { loadTrade, storeTrade } from "../stage";
import * as topBar from "../topbar";
import { TABLES, TABLE_INFO, newHouse, openTable, parseHouse, tideTable, type HouseState, type TableId } from "./house";
import { Room, SIGN_H, SIGN_Y, WALL_TOP, signXs } from "./room";

export const TOP_RESOURCES: ResourceId[] = ["tincture"];

const SIGN_NAMES = TABLES.map((id) => TABLE_INFO[id].name);
const SIGN_W = Math.max(...SIGN_NAMES.map((n) => textWidth(n))) + 6;

/** Makes the scene of the house's table on show; set by index.ts (the scenes import this module). */
let makeScene: ((game: Game, house: HouseState) => Scene) | null = null;

export function setTableScenes(make: (game: Game, house: HouseState) => Scene): void {
  makeScene = make;
}

export abstract class TableScene implements Scene {
  protected ui = new ButtonGroup();
  protected room = new Room();
  protected fx = new Particles();
  /** A spider on the wall, a coin flipped on the baize, when tapped (art/critters.ts). */
  protected critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  protected rewards: Rewards;
  protected downAt: Point | null = null;
  /** Top of the cards along the bottom of the table (stock, pile, hand). */
  protected deckY = 0;
  protected note = "";
  protected noteT = 10;
  /** Seconds since the order card came in. */
  protected cardT = 10;
  protected shake = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(protected game: Game, protected house: HouseState, readonly table: TableId) {
    this.rewards = new Rewards(game, "tavern", TOP_RESOURCES);
    // Each table tells its own introduction (Tideturn's is the trade's).
    game.tradeTopic = table === "tideturn" ? null : table;
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.entered();
  }

  exit(): void {
    this.unsubscribe?.();
  }

  abstract update(dt: number): void;
  abstract draw(g: Gfx): void;

  /** Something is playing out (a finished deal's thanks) and taps wait. */
  protected busy(): boolean {
    return false;
  }

  /** The signs to switch tables show: not while today's tide puzzle is played, which has one table. */
  protected get signs(): boolean {
    return this.game.tideTrade !== "tavern";
  }

  /** Move to another table. Its deal is kept, and so is this one's. */
  protected switchTo(table: TableId): void {
    if (table === this.table || this.busy() || !makeScene) return;
    audio.sfx("card");
    this.house.table = table;
    this.persist();
    this.game.scenes.go(makeScene(this.game, this.house));
    this.game.guide.openFirstTime("tavern");
  }

  /** Draw the signs over the table, on the wall. */
  protected drawSigns(g: Gfx): void {
    if (this.signs) this.room.drawSigns(g, SIGN_NAMES, TABLES.indexOf(this.table), SIGN_W, null);
  }

  /** Called once the scene is on screen and laid out: deal the cards in. */
  protected abstract entered(): void;

  /** Height of the tallest thing the table puts on the cloth, above the deck row. */
  protected abstract tableHeight(): number;

  /** Lay the screen out for the display's size. */
  protected abstract layout(): void;

  protected persist(): void {
    storeTrade(this.game, "tavern", this.house);
    this.game.save();
  }

  protected say(text: string): void {
    this.note = text;
    this.noteT = 0;
  }

  protected get chalk() {
    return TABLE_INFO[this.table].chalk;
  }

  /** The room's part of the layout: the cloth's top, the top bar's buttons. Call first from `layout`. */
  protected layoutRoom(): void {
    const { h } = this.game.display;
    this.deckY = h - 54;
    // On tall screens the table grows upward rather than leaving a bare wall.
    this.room.feltTop = Math.min(this.deckY - 16 - this.tableHeight() - 8, WALL_TOP + 140);
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, "tavern");
    if (this.signs) {
      signXs(this.game.display.w, TABLES.length, SIGN_W).forEach((x, k) => {
        this.ui.add(new Button(x, SIGN_Y, SIGN_W, SIGN_H, "", () => this.switchTo(TABLES[k]!), { style: "bare" }));
      });
    }
  }

  /** The bare wall or the baize away from the cards. */
  protected tapBackdrop(p: Point): void {
    // The order card ends at y 58; the shelf sits just above the table.
    if (p.y > (this.signs ? SIGN_Y + SIGN_H + 3 : 62) && p.y < this.room.feltTop - 12) {
      return this.critters.play("spider", p.x, p.y, { top: Math.max(this.signs ? SIGN_Y + SIGN_H + 2 : 59, p.y - 34) });
    }
    if (p.y > this.room.feltTop + 8 && p.y < this.deckY - 6 && p.x > 6 && p.x < this.game.display.w - 6) this.critters.play("coin", p.x, p.y);
  }

  /** A tap that landed on nothing of the table's: the backdrop's critters. */
  protected isBackdropTap(p: Point): boolean {
    return isTap(this.downAt, p);
  }

  protected puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

  /** Confetti from the top for a finished deal. */
  protected confetti(): void {
    const w = this.game.display.w;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 30 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
  }

  /** The shared per-frame bookkeeping; returns the calm clock's step for `endUpdate`. */
  protected beginUpdate(dt: number): number {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.room.tick(dt);
    this.cardT += dt;
    this.noteT += dt;
    this.shake = Math.max(0, this.shake - dt);
    return calmStep;
  }

  protected endUpdate(dt: number, calmStep: number): void {
    this.rewards.update(dt);
    this.fx.update(dt, this.room.time);
    this.critters.update(dt);
    this.room.flicker(calmStep);
  }
}

/** A fresh seed for a table opened for the first time: from the day for the tide puzzle, else at random. */
export function tableSeed(game: Game): number {
  return game.tideTrade === "tavern" ? tideSeed(game.state.daily.tide) : freshSeed();
}

/** The state of one of the house's tables, made if it has none yet. */
export function tableState<S>(game: Game, house: HouseState, table: TableId): S {
  return openTable(house, table, () => tableSeed(game)) as S;
}

/** The Tavern's saved house at the building's stage (the tide puzzle's own, while that is played). */
export function loadHouse(game: Game): HouseState {
  return loadTrade(game, "tavern", parseHouse, (seed, stage) => newHouse(seed, stage, game.tideTrade === "tavern" ? tideTable(seed) : "tideturn"));
}
