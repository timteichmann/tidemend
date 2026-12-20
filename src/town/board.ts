// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The notice board's sheet: the logbook (logbook.ts) first, then the current
 * Cove Work (or festival) with a bar per resource to pay into, and the
 * exchange, where traders swap resources at a loss. Lives at the bottom of the town screen
 * like the building sheet, the same height on every tab; the logbook scrolls what does not fit.
 */
import { t } from "../engine/i18n";
import type { Game } from "../core/game";
import type { Point } from "../engine/display";
import { RESOURCE_IDS, RESOURCES, type ResourceId } from "../core/resources";
import {
  WORKS, contribute, contributeAll, currentWork, exchange, exchangeRate, finishProject, isFunded, projectCost,
  stillNeeded, type Finished,
} from "../core/works";
import { audio } from "../engine/audio";
import { LOGICAL_W, contentX, isLandscape } from "../engine/display";
import { drawSideColumn, sideWidth } from "../trades/frame";
import { LINE_H, shortCount, textWidth, upTo, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import { Button, drawSunk, type ButtonGroup } from "../engine/ui";
import { AnimalsTab } from "./animalsTab";
import { Logbook, type Rect } from "./logbook";

type BoardTab = "logbook" | "works" | "exchange" | "animals";

export const BOARD_SHEET_H = 190;
/** The tabs' row at the sheet's top; on a screen on its side they stand in a side column instead and the pages move up by it. */
const TABS_H = 17;
/** The tallest page's height below the tabs (the works', the animals'). */
const PAGE_H = BOARD_SHEET_H - TABS_H;

const CELL_W = 84;
const ROW_H = 19;

export class BoardSheet {
  tab: BoardTab = "logbook";
  private from: ResourceId = "timber";
  private to: ResourceId = "fish";
  readonly logbook: Logbook;
  readonly animals: AnimalsTab;

  constructor(
    private game: Game,
    /** Re-run the scene's layout (buttons change with the state). */
    private relayout: () => void,
    private close: () => void,
    private finished: (f: Finished) => void,
  ) {
    this.logbook = new Logbook(game);
    this.animals = new AnimalsTab(game, relayout);
  }

  /**
   * The sheet's top, where its tabs' row starts. On a screen on its side
   * the board fills the screen, its tabs down a side column: the pages
   * keep their places below this top, which lies a tab row above the
   * page, centred in the height.
   */
  top(): number {
    const { h } = this.game.display;
    const b = this.box();
    if (!b) return h - BOARD_SHEET_H;
    return b.y - TABS_H + Math.max(0, Math.floor((b.h - PAGE_H) / 2));
  }

  /** Is the screen point `p` off the board (a tap there closes it)? */
  outside(p: Point): boolean {
    const b = this.box();
    if (!b) return p.y < this.top();
    return p.x < b.x || p.x >= b.x + b.w || p.y < b.y || p.y >= b.y + b.h;
  }

  /** On a screen on its side, the width of the column of tabs; upright null. */
  private side(): number | null {
    const { w, h } = this.game.display;
    return isLandscape(w, h) ? sideWidth(w) : null;
  }

  /**
   * On a screen on its side, the board's window: the tabs' column and the
   * page beside it, centred over the town; as big as the screen where that
   * is no bigger. Upright null.
   */
  private box(): { x: number; y: number; w: number; h: number } | null {
    const sw = this.side();
    if (sw === null) return null;
    const { w, h } = this.game.display;
    const bw = Math.min(w, sw + LOGICAL_W + 24);
    const bh = Math.min(h, PAGE_H + 16);
    return { x: Math.floor((w - bw) / 2), y: Math.floor((h - bh) / 2), w: bw, h: bh };
  }

  /** The middle of the page across (upright, the screen's). */
  private cx(): number {
    return this.side() ? this.ox() + LOGICAL_W / 2 : this.game.display.w / 2;
  }

  /** A press on the sheet: on the logbook it may become a drag that scrolls. */
  pointerDown(p: Point): void {
    if (this.tab === "logbook") this.logbook.press(p, this.logRect());
  }

  /** True while the press scrolls the logbook: it is no tap then. */
  pointerMove(p: Point): boolean {
    return this.tab === "logbook" && this.logbook.dragTo(p, this.logRect(), this.relayout);
  }

  /** True if the press was a drag, so it taps nothing. */
  pointerUp(): boolean {
    return this.logbook.release();
  }

  wheel(dy: number): void {
    if (this.tab === "logbook") this.logbook.wheel(dy, this.logRect(), this.relayout);
  }

  /** The logbook's area: below the board's tabs, as wide as the old menu page, down to the sheet's foot (upright the screen's). */
  private logRect(): Rect {
    const y = this.top() + 3;
    return { x: this.ox() + 4, y, w: LOGICAL_W - 8, h: this.top() + BOARD_SHEET_H - y };
  }

  /** The sheet spans the screen; its contents are laid out 180 px wide, centred from here (right of the tabs' column on its side). */
  private ox(): number {
    const sw = this.side();
    const b = this.box();
    if (sw === null || !b) return contentX(this.game.display.w);
    return b.x + sw + Math.max(0, Math.floor((b.w - sw - LOGICAL_W) / 2));
  }

  /** A resource's cell, in the sheet's content coordinates. */
  private cellPos(i: number): { x: number; y: number } {
    return { x: 4 + (i % 2) * (CELL_W + 4), y: this.top() + 89 + Math.floor(i / 2) * ROW_H };
  }

  layout(ui: ButtonGroup): void {
    const { w } = this.game.display;
    const y = this.top();
    const sw = this.side();
    const b = this.box();
    let k = 0;
    // Upright in a row along the top; on its side down the column, a tab to a row, with Close at its foot.
    const tab = (x: number, bw: number, label: string, t: BoardTab, icon?: (g: Gfx, x: number, y: number) => void) => {
      const at = sw === null || !b ? { x, y: y + 4, w: bw } : { x: b.x + 6, y: b.y + 6 + 17 * k++, w: sw - 14 };
      ui.add(new Button(at.x, at.y, at.w, sw === null ? 13 : 14, label, () => {
        this.tab = t;
        this.relayout();
      }, { style: this.tab === t ? "primary" : "plain", icon }));
    };
    tab(this.ox() + 4, 46, t("Logbook"), "logbook");
    tab(this.ox() + 53, 36, t("Works"), "works");
    tab(this.ox() + 92, 48, t("Exchange"), "exchange");
    // The animals' tab is a paw print: there is no room left for a word, but in the column.
    tab(this.ox() + 143, 17, sw === null ? "" : t("Animals"), "animals", (g, x, iy) => g.sprite("paw", x + 1, iy));
    if (sw === null || !b) ui.add(new Button(w - 16, y + 4, 12, 11, "X", this.close, { style: "plain" }));
    else ui.add(new Button(b.x + 6, b.y + b.h - 19, sw - 14, 14, t("Close"), this.close));
    if (this.tab === "works") this.layoutWorks(ui);
    else if (this.tab === "exchange") this.layoutExchange(ui);
    else if (this.tab === "animals") this.animals.layout(ui, this.ox(), y);
    else this.logbook.layout(ui, this.logRect(), this.relayout);
  }

  private layoutWorks(ui: ButtonGroup): void {
    const st = this.game.state;
    RESOURCE_IDS.forEach((id, i) => {
      const need = stillNeeded(st.works, id);
      if (need === 0) return;
      const p = this.cellPos(i);
      ui.add(new Button(this.ox() + p.x + CELL_W - 25, p.y + 2, 23, 13, t("board::Give"), () => {
        if (contribute(st, id) > 0) this.paid();
      }, { enabled: st.resources[id] > 0 }));
    });
    const any = RESOURCE_IDS.some((id) => stillNeeded(st.works, id) > 0 && st.resources[id] > 0);
    ui.add(new Button(this.cx() - 30, this.top() + 170, 60, 14, t("Give all"), () => {
      contributeAll(st);
      this.paid();
    }, { style: "primary", enabled: any }));
  }

  private paid(): void {
    audio.sfx("tick", 2);
    const f = finishProject(this.game.state.works);
    this.game.save();
    if (f) this.finished(f);
    else this.relayout();
  }

  private layoutExchange(ui: ButtonGroup): void {
    const st = this.game.state;
    const y = this.top();
    const row = (ry: number, pick: () => ResourceId, set: (id: ResourceId) => void) => {
      RESOURCE_IDS.forEach((id, i) => {
        ui.add(new Button(this.ox() + 6 + i * 21, ry, 20, 14, "", () => {
          set(id);
          this.relayout();
        }, { style: pick() === id ? "primary" : "plain", icon: (g, x, iy) => g.sprite(RESOURCES[id].icon, x - 1, iy) }));
      });
    };
    row(y + 68, () => this.from, (id) => {
      this.from = id;
      if (this.to === id) this.to = RESOURCE_IDS[(RESOURCE_IDS.indexOf(id) + 1) % RESOURCE_IDS.length]!;
    });
    row(y + 108, () => this.to, (id) => {
      this.to = id;
      if (this.from === id) this.from = RESOURCE_IDS[(RESOURCE_IDS.indexOf(id) + 1) % RESOURCE_IDS.length]!;
    });
    const rate = exchangeRate(st.works);
    const swap = (times: number) => () => {
      if (exchange(st, this.from, this.to, times) > 0) {
        audio.sfx("tick", 3);
        this.game.save();
      }
      this.relayout();
    };
    const can = st.resources[this.from] >= rate;
    const cx = this.cx();
    ui.add(new Button(cx - 66, y + 156, 42, 14, t("Swap"), swap(1), { style: "primary", enabled: can }));
    ui.add(new Button(cx - 21, y + 156, 42, 14, "x10", swap(10), { enabled: can }));
    ui.add(new Button(cx + 24, y + 156, 42, 14, "x100", swap(100), { enabled: can }));
  }

  draw(g: Gfx): void {
    const y = this.top();
    const sw = this.side();
    const b = this.box();
    if (sw === null || !b) {
      g.rect(0, y - 1, g.w, 1, "0");
      g.panel(0, y, g.w, g.h - y + 2, "f", "a");
    } else {
      // The window: the page, and the column of tabs down its left, over the town dimmed where it shows.
      if (b.w < g.w || b.h < g.h) {
        g.dim(0.5);
        g.shadow(b.x - 1, b.y - 1, b.w + 2, b.h + 2, 0.3);
      }
      // Full screen, the page's border tucks past the screen's edges.
      const m = b.w < g.w || b.h < g.h ? 0 : 2;
      g.panel(b.x + sw - 2, b.y - m, b.w - sw + 2 + m, b.h + 2 * m, "f", "a");
      drawSideColumn(g, { x: b.x, y: b.y, w: sw, h: b.h });
    }
    if (this.tab === "logbook") return this.logbook.draw(g, this.logRect());
    g.content(this.ox(), () => {
      if (this.tab === "works") this.drawWorks(g, y);
      else if (this.tab === "animals") this.animals.draw(g, y);
      else this.drawExchange(g, y);
    });
  }

  private drawWorks(g: Gfx, y: number): void {
    const w = this.game.state.works;
    const work = currentWork(w);
    const cost = projectCost(w);
    g.text(work ? t(work.name) : t("Cove Festival {n}", { n: w.festivals + 1 }), 6, y + 23, "b");
    g.text(work ? `${w.done + 1}/${WORKS.length}`   : t("Festivals"), LOGICAL_W - 6, y + 23, "3", { align: "right" });
    const blurb = work ? t(work.blurb) : t("Lanterns, music and dancing on the lanes. Each festival is grander than the last.");
    const perk = work ? t("Perk: {perk} Exchange {n} for 1.", { perk: t(work.perk), n: work.swap }) : t("Held so far: {n}", { n: w.festivals });
    // Five lines between them: the blurb takes a third one when the perk leaves it room.
    const perkLines = upTo(wrapText(perk, LOGICAL_W - 12), 3);
    const blurbLines = upTo(wrapText(blurb, LOGICAL_W - 12), Math.max(2, 5 - perkLines.length));
    blurbLines.forEach((l, i) => g.text(l, 6, y + 34 + i * LINE_H, "a"));
    const py = y + 56 + Math.max(0, blurbLines.length - 2) * LINE_H;
    perkLines.forEach((l, i) => g.text(l, 6, py + i * LINE_H, "n"));
    RESOURCE_IDS.forEach((id, i) => {
      const p = this.cellPos(i);
      const given = w.given[id];
      const want = cost[id];
      drawSunk(g, p.x, p.y, CELL_W, ROW_H - 2);
      g.sprite(RESOURCES[id].icon, p.x + 2, p.y + 2);
      g.text(`${given}/${want}`, p.x + 11, p.y + 3, given >= want ? "o" : "a");
      const bw = CELL_W - 39;
      g.rect(p.x + 2, p.y + 12, bw + 9, 3, "0");
      g.rect(p.x + 3, p.y + 13, bw + 7, 1, "d");
      g.rect(p.x + 3, p.y + 13, Math.round(((bw + 7) * given) / want), 1, given >= want ? "p" : "g");
      if (given >= want) g.text("OK", p.x + CELL_W - 14, p.y + 5, "o", { align: "center" });
    });
    if (isFunded(w)) g.text(t("Ready!"), LOGICAL_W / 2, y + 168, "o", { align: "center" });
  }

  private drawExchange(g: Gfx, y: number): void {
    const rate = exchangeRate(this.game.state.works);
    g.text(t("Traders swap {n} for 1", { n: rate }), 6, y + 23, "b");
    const hint = rate > 2 ? t("Every Cove Work brings more boats and better prices.") : t("The boats behind the breakwater trade fairly.");
    upTo(wrapText(hint, LOGICAL_W - 12), 2).forEach((l, i) => g.text(l, 6, y + 34 + i * LINE_H, "a"));
    g.text(t("Give"), 6, y + 57, "3");
    g.text(t("Get"), 6, y + 97, "3");
    const res = this.game.state.resources;
    RESOURCE_IDS.forEach((id, i) => {
      g.text(shortCount(res[id]), 16 + i * 21, y + 85, "a", { align: "center" });
    });
    // "3 [icon] > 1 [icon]", centred.
    const cy = y + 136;
    const rw = textWidth(String(rate)) + 1;
    const x = Math.round(LOGICAL_W / 2 - (rw + 30) / 2);
    g.text(String(rate), x, cy, "a");
    g.sprite(RESOURCES[this.from].icon, x + rw, cy - 1);
    g.text(">", x + rw + 11, cy, "b");
    g.text("1", x + rw + 18, cy, "a");
    g.sprite(RESOURCES[this.to].icon, x + rw + 23, cy - 1);
  }
}
