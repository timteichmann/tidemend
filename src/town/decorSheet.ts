// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Decorating the town (core/decor.ts). The map stays in view with its spots
 * marked; a tap on one opens a tray of every decoration under or over it
 * (whichever leaves the spot showing). Picking one tries it in the spot at
 * once, see-through until it is bought; then it can be put up there, bought
 * and put up, or the spot cleared. A decoration a keeper makes shows dark
 * until their trade's mastery brings it, with how far there is still to go.
 */
import { t } from "../engine/i18n";
import { hostOf } from "../core/characters";
import { canAfford, entries } from "../core/economy";
import { DECOR, DECOR_SPOTS, buyDecor, getDecor, owns, placeDecor, spotOf, takeDown, type DecorDef } from "../core/decor";
import type { Game } from "../core/game";
import { masteryAt } from "../core/mastery";
import { RESOURCES } from "../core/resources";
import { audio } from "../engine/audio";
import { LOGICAL_W, contentX, isLandscape, type Point } from "../engine/display";
import { LINE_H, shortCount, textWidth, upTo, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import { getSprite } from "../engine/sprites";
import { Button, drawSunk, type ButtonGroup } from "../engine/ui";
import { getTrade } from "../trades/registry";
import { decorSprite, getSpot, spotBox, spotFoot } from "./decor";
import type { TownFrame } from "./layout";

/** Height of the strip that asks for a spot, at the foot of the screen. */
const HINT_H = 30;
/** Height of the tray of decorations. */
const TRAY_H = 140;
/** The town's header (its name and the resource row, drawn by scene.ts): a tray docked at the top goes under it. */
export const HEADER_H = 26;
const COLS = 8;
const CELL_W = 20;
const CELL_H = 19;
const GRID_Y = 17;

export class DecorSheet {
  /** The spot being decorated, or null while one is to be chosen. */
  spot: string | null = null;
  /** The decoration being tried in it. */
  pick: string | null = null;

  constructor(
    private game: Game,
    /** Re-run the scene's layout (buttons change with the state). */
    private relayout: () => void,
    private close: () => void,
    /** A decoration was put up in a spot: celebrate it there. */
    private placed: (spot: string) => void,
  ) {}

  /** Start afresh, with no spot chosen. */
  open(): void {
    this.spot = null;
    this.pick = null;
  }

  /** What to draw in the spot instead of what stands there: the decoration being tried. */
  preview(): { spot: string; id: string; ghost: boolean } | null {
    if (!this.spot || !this.pick) return null;
    return { spot: this.spot, id: this.pick, ghost: !owns(this.game.state, this.pick) };
  }

  /** Where the tray's contents start across: its 180 px design centred in its box. */
  private ox(r: { x: number; w: number }): number {
    return r.x + contentX(r.w);
  }

  /**
   * The tray's box: the hint along the foot while no spot is chosen; then
   * the tray under the spot, or over it when the spot is low on the screen.
   * On a screen on its side the tray is a panel as wide as upright, down
   * the side away from the spot, from the header to the foot.
   */
  rect(f: TownFrame): { x: number; y: number; w: number; h: number } {
    const { w, h } = this.game.display;
    if (!this.spot) return { x: 0, y: h - HINT_H, w, h: HINT_H };
    const spot = getSpot(this.spot)!;
    if (isLandscape(w, h)) return { x: f.ox + spot.x > w / 2 ? 0 : w - LOGICAL_W, y: HEADER_H, w: LOGICAL_W, h: h - HEADER_H };
    // On the screen: the map scrolled by the camera.
    const bottom = spotFoot(f, spot) + 4 - f.camY;
    return bottom > h - TRAY_H ? { x: 0, y: HEADER_H, w, h: TRAY_H } : { x: 0, y: h - TRAY_H, w, h: TRAY_H };
  }

  /** The press at `p` is on the tray or strip (not the map). */
  covers(f: TownFrame, p: Point): boolean {
    const r = this.rect(f);
    return p.y >= r.y && p.y < r.y + r.h && p.x >= r.x && p.x < r.x + r.w;
  }

  /** A tap on the map at map point `m`: choose the spot there, or let go of the one chosen. */
  tapMap(spot: string | null): void {
    if (spot === this.spot) return;
    audio.sfx(spot ? "tap" : "tick");
    this.spot = spot;
    this.pick = spot ? (this.game.state.decor.placed[spot] ?? null) : null;
    this.relayout();
  }

  layout(ui: ButtonGroup, f: TownFrame): void {
    const r = this.rect(f);
    const w = r.x + r.w;
    const ox = this.ox(r);
    if (!this.spot) {
      ui.add(new Button(w - 46, r.y + 8, 40, 15, t("Done"), this.close, { style: "primary" }));
      return;
    }
    ui.add(new Button(w - 16, r.y + 4, 12, 11, "X", () => this.tapMap(null), { style: "plain" }));
    DECOR.forEach((d, i) => {
      const c = this.cell(i, r.y);
      ui.add(new Button(ox + c.x, c.y, CELL_W, CELL_H, "", () => {
        audio.sfx("tap");
        this.pick = d.id;
        this.relayout();
      }, { style: "bare" }));
    });
    const st = this.game.state;
    const by = r.y + r.h - 20;
    if (st.decor.placed[this.spot]) {
      ui.add(new Button(ox + 6, by, 56, 14, t("Take down"), () => {
        takeDown(st, this.spot!);
        this.pick = null;
        audio.sfx("drop");
        this.game.save();
        this.relayout();
      }));
    }
    const d = this.pick ? getDecor(this.pick) : undefined;
    if (!d || st.decor.placed[this.spot] === d.id) return;
    if (owns(st, d.id)) {
      ui.add(new Button(ox + LOGICAL_W - 62, by, 56, 14, t("Put up"), () => this.putUp(d), { style: "primary" }));
    } else if (d.cost) {
      ui.add(new Button(ox + LOGICAL_W - 62, by, 56, 14, t("Buy"), () => {
        if (!buyDecor(st, d.id)) return;
        audio.sfx("reward");
        this.game.toasts.show(t("{name} bought!", { name: t(d.name) }));
        this.putUp(d);
      }, { style: "primary", enabled: canAfford(st.resources, d.cost) }));
    }
  }

  private putUp(d: DecorDef): void {
    const spot = this.spot!;
    if (!placeDecor(this.game.state, d.id, spot)) return;
    this.game.save();
    audio.sfx("restore");
    this.placed(spot);
    this.relayout();
  }

  /** The `i`th decoration's cell, in the sheet's content coordinates (y on the screen). */
  private cell(i: number, top: number): { x: number; y: number } {
    const gap = Math.floor((LOGICAL_W - 8 - COLS * CELL_W) / (COLS - 1));
    return { x: 4 + (i % COLS) * (CELL_W + gap), y: top + GRID_Y + Math.floor(i / COLS) * (CELL_H + 1) };
  }

  /** The spots on the map: dashed corners round each, the chosen one lit. Draw inside the map's content. */
  drawSpots(g: Gfx, f: TownFrame, time: number): void {
    const blink = Math.floor(time * 2) % 2 === 0;
    for (const s of DECOR_SPOTS) {
      const b = spotBox(f, s);
      const on = s.id === this.spot;
      if (!on && this.spot) continue;
      const c = on ? "g" : blink ? "6" : "f";
      // A soft patch of light, so the spots are seen at a glance on any ground.
      g.rectA(b.x + 1, b.y + 1, b.w - 2, b.h - 2, on ? "g" : "6", on ? 0.2 : blink ? 0.28 : 0.18);
      g.rectA(b.x, b.y + b.h, b.w, 1, "0", 0.25);
      for (const [cx, cy, dx, dy] of [[b.x, b.y, 1, 1], [b.x + b.w - 1, b.y, -1, 1], [b.x, b.y + b.h - 1, 1, -1], [b.x + b.w - 1, b.y + b.h - 1, -1, -1]] as const) {
        g.rect(Math.min(cx, cx + dx * 2), cy, 3, 1, c);
        g.rect(cx, Math.min(cy, cy + dy * 2), 1, 3, c);
      }
    }
  }

  draw(g: Gfx, f: TownFrame): void {
    const r = this.rect(f);
    const ox = this.ox(r);
    if (r.w < g.w) g.rectA(r.x ? r.x - 3 : r.w, r.y, 3, r.h, "0", 0.25);
    g.rect(r.x, r.y - 1, r.w, 1, "0");
    g.rect(r.x, r.y + r.h, r.w, 1, "0");
    g.panel(r.x, r.y, r.w, r.h, "f", "a");
    g.content(ox, () => {
      if (!this.spot) {
        const title = t("Decorate");
        g.text(title, 6, r.y + 5, "b");
        // Left of the Done button. A hint too long for its line starts on the title's, after it.
        const room = r.x + r.w - 46 - ox - 3 - 6;
        const hint = t("Tap a spot to decorate it.");
        if (textWidth(hint) <= room) {
          g.text(hint, 6, r.y + 16, "a");
          return;
        }
        const words = hint.split(" ");
        const after = 6 + textWidth(title) + 4;
        let k = 0;
        while (k < words.length && after + textWidth(words.slice(0, k + 1).join(" ")) <= 6 + room) k++;
        if (k > 0) g.text(words.slice(0, k).join(" "), after, r.y + 5, "a");
        upTo(wrapText(words.slice(k).join(" "), room), 1).forEach((l) => g.text(l, 6, r.y + 16, "a"));
        return;
      }
      this.drawTray(g, r.y);
    });
  }

  private drawTray(g: Gfx, top: number): void {
    const st = this.game.state;
    const d = this.pick ? getDecor(this.pick) : undefined;
    g.text(d ? t(d.name) : t("Choose a decoration"), 6, top + 5, "b");
    DECOR.forEach((item, i) => {
      const c = this.cell(i, top);
      const picked = item.id === this.pick;
      if (picked) g.panel(c.x, c.y, CELL_W, CELL_H, "g", "a", "f");
      else drawSunk(g, c.x, c.y, CELL_W, CELL_H);
      const sp = getSprite(decorSprite(item.id));
      const x = c.x + Math.floor((CELL_W - sp.w) / 2);
      const y = c.y + CELL_H - 2 - sp.h;
      const have = owns(st, item.id);
      if (have || item.cost) g.sprite(decorSprite(item.id), x, y);
      else g.sprite(decorSprite(item.id), x, y, { variant: "shadow", alpha: 0.3 });
      // A pin on those standing in town.
      if (spotOf(st, item.id)) {
        g.rect(c.x + CELL_W - 5, c.y + 2, 3, 3, "a");
        g.pixel(c.x + CELL_W - 4, c.y + 3, "p");
      }
    });
    const rows = Math.ceil(DECOR.length / COLS);
    const ty = top + GRID_Y + rows * (CELL_H + 1) + 3;
    this.drawDetail(g, ty, d);
  }

  /** What the picked decoration is: where it stands, what it costs, or who makes it. */
  private drawDetail(g: Gfx, y: number, d: DecorDef | undefined): void {
    const st = this.game.state;
    const line = (s: string, i = 0, c: "a" | "3" | "n" = "a") => g.text(s, 6, y + i * LINE_H, c);
    if (!d) return line(t("Tap one to try it here."), 0, "3");
    if (owns(st, d.id)) {
      const at = spotOf(st, d.id);
      if (at === this.spot) return line(t("It stands here."), 0, "n");
      return line(at ? t("It stands elsewhere and moves here.") : t("Yours, ready to put up."), 0, "3");
    }
    if (d.cost) {
      let x = 6;
      for (const [id, n] of entries(d.cost)) {
        const s = shortCount(n);
        g.sprite(RESOURCES[id].icon, x, y);
        g.text(s, x + 9, y, st.resources[id] >= n ? "n" : "i");
        x += 9 + textWidth(s) + 6;
      }
      return;
    }
    const trade = d.trade ? getTrade(d.trade) : undefined;
    const keeper = d.trade ? hostOf(d.trade) : undefined;
    if (!trade || !keeper) return;
    const need = masteryAt(trade.id)[1];
    const done = Math.min(need, st.mastery[trade.id] ?? 0);
    const text = t("{keeper} makes it at {trade} mastery 2: {done} of {need} puzzles done.", { keeper: t(keeper.name), trade: t(trade.name), done, need });
    // A third line where no Take down button sits under it (nothing else can be bought or put up here).
    upTo(wrapText(text, LOGICAL_W - 12), st.decor.placed[this.spot ?? ""] ? 2 : 3).forEach((l, i) => line(l, i, "3"));
  }
}
