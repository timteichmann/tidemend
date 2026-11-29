// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The notice board's sheet: the current Cove Work (or festival) with a bar
 * per resource to pay into, and the exchange, where traders swap resources
 * at a loss. Lives at the bottom of the town screen like the building sheet.
 */
import type { Game } from "../core/game";
import { RESOURCE_IDS, RESOURCES, type ResourceId } from "../core/resources";
import {
  WORKS, contribute, contributeAll, currentWork, exchange, exchangeRate, finishProject, isFunded, projectCost,
  stillNeeded, type Finished,
} from "../core/works";
import { audio } from "../engine/audio";
import { LOGICAL_W, contentX } from "../engine/display";
import { shortCount, textWidth, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import { Button, type ButtonGroup } from "../engine/ui";

export type BoardTab = "works" | "exchange";

export const BOARD_SHEET_H = 168;

const CELL_W = 84;
const ROW_H = 17;

export class BoardSheet {
  tab: BoardTab = "works";
  private from: ResourceId = "timber";
  private to: ResourceId = "fish";

  constructor(
    private game: Game,
    /** Re-run the scene's layout (buttons change with the state). */
    private relayout: () => void,
    private close: () => void,
    private finished: (f: Finished) => void,
  ) {}

  top(): number {
    return this.game.display.h - BOARD_SHEET_H;
  }

  /** The sheet spans the screen; its contents are laid out 180 px wide, centred from here. */
  private ox(): number {
    return contentX(this.game.display.w);
  }

  /** A resource's cell, in the sheet's content coordinates. */
  private cellPos(i: number): { x: number; y: number } {
    return { x: 4 + (i % 2) * (CELL_W + 4), y: this.top() + 66 + Math.floor(i / 2) * ROW_H };
  }

  layout(ui: ButtonGroup): void {
    const { w } = this.game.display;
    const y = this.top();
    const tab = (x: number, bw: number, label: string, t: BoardTab) =>
      ui.add(new Button(x, y + 4, bw, 12, label, () => {
        this.tab = t;
        this.relayout();
      }, { style: this.tab === t ? "primary" : "plain" }));
    tab(this.ox() + 4, 36, "WORKS", "works");
    tab(this.ox() + 43, 48, "EXCHANGE", "exchange");
    ui.add(new Button(w - 16, y + 4, 12, 11, "X", this.close, { style: "plain" }));
    if (this.tab === "works") this.layoutWorks(ui);
    else this.layoutExchange(ui);
  }

  private layoutWorks(ui: ButtonGroup): void {
    const st = this.game.state;
    const { w } = this.game.display;
    RESOURCE_IDS.forEach((id, i) => {
      const need = stillNeeded(st.works, id);
      if (need === 0) return;
      const p = this.cellPos(i);
      ui.add(new Button(this.ox() + p.x + CELL_W - 25, p.y + 2, 23, 11, "GIVE", () => {
        if (contribute(st, id) > 0) this.paid();
      }, { enabled: st.resources[id] > 0 }));
    });
    const any = RESOURCE_IDS.some((id) => stillNeeded(st.works, id) > 0 && st.resources[id] > 0);
    ui.add(new Button(w / 2 - 30, this.top() + 140, 60, 14, "GIVE ALL", () => {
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
    const { w } = this.game.display;
    const y = this.top();
    const row = (ry: number, pick: () => ResourceId, set: (id: ResourceId) => void) => {
      RESOURCE_IDS.forEach((id, i) => {
        ui.add(new Button(this.ox() + 6 + i * 21, ry, 20, 14, "", () => {
          set(id);
          this.relayout();
        }, { style: pick() === id ? "primary" : "plain", icon: (g, x, iy) => g.sprite(RESOURCES[id].icon, x - 1, iy) }));
      });
    };
    row(y + 54, () => this.from, (id) => {
      this.from = id;
      if (this.to === id) this.to = RESOURCE_IDS[(RESOURCE_IDS.indexOf(id) + 1) % RESOURCE_IDS.length]!;
    });
    row(y + 90, () => this.to, (id) => {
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
    ui.add(new Button(w / 2 - 66, y + 136, 42, 14, "SWAP", swap(1), { style: "primary", enabled: can }));
    ui.add(new Button(w / 2 - 21, y + 136, 42, 14, "X10", swap(10), { enabled: can }));
    ui.add(new Button(w / 2 + 24, y + 136, 42, 14, "X100", swap(100), { enabled: can }));
  }

  draw(g: Gfx): void {
    const y = this.top();
    g.rect(0, y - 1, g.w, 1, "0");
    g.panel(0, y, g.w, g.h - y + 2, "f", "a");
    g.content(this.ox(), () => {
      if (this.tab === "works") this.drawWorks(g, y);
      else this.drawExchange(g, y);
    });
  }

  private drawWorks(g: Gfx, y: number): void {
    const w = this.game.state.works;
    const work = currentWork(w);
    const cost = projectCost(w);
    g.text(work ? work.name : `COVE FESTIVAL ${w.festivals + 1}`, 6, y + 22, "b");
    g.text(work ? `${w.done + 1}/${WORKS.length}` : "FESTIVALS", LOGICAL_W - 6, y + 22, "3", { align: "right" });
    const blurb = work ? work.blurb : "Lanterns, music and dancing on the lanes. Each festival is grander than the last.";
    wrapText(blurb, LOGICAL_W - 12).slice(0, 2).forEach((l, i) => g.text(l, 6, y + 31 + i * 7, "a"));
    const perk = work ? `PERK: ${work.perk} EXCHANGE ${work.swap} FOR 1.` : `HELD SO FAR: ${w.festivals}`;
    wrapText(perk, LOGICAL_W - 12).slice(0, 2).forEach((l, i) => g.text(l, 6, y + 48 + i * 7, "n"));
    RESOURCE_IDS.forEach((id, i) => {
      const p = this.cellPos(i);
      const given = w.given[id];
      const want = cost[id];
      g.rect(p.x, p.y, CELL_W, ROW_H - 2, Math.floor(i / 2) % 2 ? "f" : "e");
      g.sprite(RESOURCES[id].icon, p.x + 2, p.y + 2);
      g.text(`${given}/${want}`, p.x + 11, p.y + 3, given >= want ? "o" : "a");
      const bw = CELL_W - 39;
      g.rect(p.x + 2, p.y + 10, bw + 9, 3, "0");
      g.rect(p.x + 3, p.y + 11, bw + 7, 1, "d");
      g.rect(p.x + 3, p.y + 11, Math.round(((bw + 7) * given) / want), 1, given >= want ? "p" : "g");
      if (given >= want) g.text("OK", p.x + CELL_W - 14, p.y + 4, "o", { align: "center" });
    });
    if (isFunded(w)) g.text("READY!", LOGICAL_W / 2, y + 132, "o", { align: "center" });
  }

  private drawExchange(g: Gfx, y: number): void {
    const rate = exchangeRate(this.game.state.works);
    g.text(`TRADERS SWAP ${rate} FOR 1`, 6, y + 22, "b");
    const hint = rate > 2 ? "Every Cove Work brings more boats and better prices." : "The boats behind the breakwater trade fairly.";
    wrapText(hint, LOGICAL_W - 12).slice(0, 2).forEach((l, i) => g.text(l, 6, y + 30 + i * 7, "a"));
    g.text("GIVE", 6, y + 46, "3");
    g.text("GET", 6, y + 82, "3");
    const res = this.game.state.resources;
    RESOURCE_IDS.forEach((id, i) => {
      g.text(shortCount(res[id]), 16 + i * 21, y + 71, "a", { align: "center" });
    });
    // "3 [icon] > 1 [icon]", centred.
    const cy = y + 118;
    const rw = textWidth(String(rate)) + 1;
    const x = Math.round(LOGICAL_W / 2 - (rw + 30) / 2);
    g.text(String(rate), x, cy, "a");
    g.sprite(RESOURCES[this.from].icon, x + rw, cy - 1);
    g.text(">", x + rw + 11, cy, "b");
    g.text("1", x + rw + 18, cy, "a");
    g.sprite(RESOURCES[this.to].icon, x + rw + 23, cy - 1);
  }
}
