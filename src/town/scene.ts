// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town hub. Shows the map, which brightens from grey to colourful as
 * buildings are restored, the resource bar, building details and the menu.
 */
import { BUILDINGS, getBuilding, type BuildingDef } from "../core/buildings";
import { canAfford, entries, spend } from "../core/economy";
import { downloadText, pickTextFile } from "../core/files";
import type { Game } from "../core/game";
import { RESOURCE_IDS, RESOURCES } from "../core/resources";
import { ABOUT_TEXT, COPYRIGHT, SOURCE_URL } from "../core/about";
import { exportSave, importSave } from "../core/saves";
import { newGameState } from "../core/state";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { wrapText } from "../engine/font";
import { CalmClock } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { canFullscreen, isFullscreen, onFullscreenChange, toggleFullscreenOnClick } from "../engine/fullscreen";
import type { Scene } from "../engine/scene";
import { Button, ButtonGroup } from "../engine/ui";
import { getTrade } from "../trades/registry";
import { PLACEMENTS, TOWN_NAME, registerTownArt, type Placement } from "./layout";
import { Scenery } from "./scenery";

type Modal =
  | { kind: "none" }
  | { kind: "intro" }
  | { kind: "building"; id: string }
  | { kind: "menu" }
  | { kind: "confirmReset" }
  | { kind: "about" };

const INTRO =
  "Welcome to " + TOWN_NAME + "! Our old trades have gone quiet, but the cove still has a kind heart. " +
  "Start at the Workshop: fill the neighbours' requests, then spend what you earn to mend the town, one building at a time. " +
  "There is no rush. - Auntie Marrow, harbor keeper";

export class TownScene implements Scene {
  private ui = new ButtonGroup();
  private modal: Modal = { kind: "none" };
  private time = 0;
  /** Background animation (the bobbing signs) steps on the calm clock, see engine/fx.ts. */
  private calm = new CalmClock();
  private oy = 0;
  private scenery: Scenery;
  private downOn: string | null = null;
  /** Brief brightening of the screen when a building is restored. */
  private flash = 0;
  private unsubscribe: (() => void)[] = [];

  constructor(private game: Game) {
    registerTownArt();
    const { w, h } = game.display;
    this.scenery = new Scenery(w, h, Math.floor((h - 320) / 3));
  }

  enter(): void {
    if (!this.game.state.seenIntro) this.modal = { kind: "intro" };
    this.layout();
    this.unsubscribe = [
      this.game.display.onResize(() => this.layout()),
      // Refresh the menu label when fullscreen is left with the back gesture or Esc.
      onFullscreenChange(() => this.layout()),
    ];
  }

  exit(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
  }

  // ---- state helpers ----

  private isRestored(id: string): boolean {
    return this.game.state.restored.includes(id);
  }

  /** 0 = derelict, 1 = waking up, 2 = lively. */
  private stage(): number {
    const restorable = BUILDINGS.filter((b) => !b.startsRestored);
    const done = restorable.filter((b) => this.isRestored(b.id)).length;
    const life = done / restorable.length;
    return life >= 0.6 ? 2 : life >= 0.2 ? 1 : 0;
  }

  private affordable(b: BuildingDef): boolean {
    return !this.isRestored(b.id) && b.recipes.some((r) => canAfford(this.game.state.resources, r));
  }

  // ---- layout & modals ----

  private setModal(m: Modal): void {
    this.modal = m;
    this.layout();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.oy = Math.floor((h - 320) / 3);
    this.scenery.resize(w, h, this.oy);
    this.ui.clear();
    const m = this.modal;
    if (m.kind === "none") {
      this.ui.add(new Button(w - 31, 3, 28, 9, "MENU", () => this.setModal({ kind: "menu" }), { style: "quiet" }));
    } else if (m.kind === "intro") {
      this.ui.add(new Button(w / 2 - 30, h / 2 + 52, 60, 13, "LET'S BEGIN", () => {
        this.game.state.seenIntro = true;
        this.game.save();
        this.setModal({ kind: "none" });
      }, { style: "primary" }));
    } else if (m.kind === "building") {
      this.layoutBuilding(getBuilding(m.id));
    } else if (m.kind === "menu") {
      const x = w / 2 - 45;
      let y = this.menuRect().y + 14;
      const add = (label: string, fn: () => void, style: "plain" | "primary" | "danger" = "plain") => {
        this.ui.add(new Button(x, y, 90, 13, label, fn, { style }));
        y += 17;
      };
      if (canFullscreen()) {
        add(isFullscreen() ? "EXIT FULLSCREEN" : "FULLSCREEN", toggleFullscreenOnClick);
      }
      add(audio.settings.music ? "MUSIC: ON" : "MUSIC: OFF", () => {
        audio.setMusic(!audio.settings.music);
        this.layout();
      });
      add(audio.settings.sounds ? "SOUNDS: ON" : "SOUNDS: OFF", () => {
        audio.setSounds(!audio.settings.sounds);
        this.layout();
      });
      add("EXPORT SAVE", () => this.exportSave());
      add("IMPORT SAVE", () => void this.importSave());
      add("ABOUT", () => this.setModal({ kind: "about" }));
      add("START OVER", () => this.setModal({ kind: "confirmReset" }), "danger");
      add("CLOSE", () => this.setModal({ kind: "none" }), "primary");
    } else if (m.kind === "confirmReset") {
      this.ui.add(new Button(w / 2 - 62, h / 2 + 10, 60, 13, "KEEP TOWN", () => this.setModal({ kind: "menu" }), { style: "primary" }));
      this.ui.add(new Button(w / 2 + 2, h / 2 + 10, 60, 13, "ERASE", () => void this.reset(), { style: "danger" }));
    } else if (m.kind === "about") {
      const r = this.aboutRect();
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 10, by, 66, 13, "SOURCE CODE", () => void window.open(SOURCE_URL, "_blank", "noopener")));
      this.ui.add(new Button(r.x + r.w - 60, by, 50, 13, "BACK", () => this.setModal({ kind: "menu" }), { style: "primary" }));
    }
  }

  private menuRect() {
    const items = canFullscreen() ? 8 : 7;
    const h = items * 17 + 19;
    return { x: this.game.display.w / 2 - 55, y: Math.floor(this.game.display.h / 2 - 58 - (h - 104) / 2), w: 110, h };
  }

  private aboutLines(): string[] {
    return wrapText(ABOUT_TEXT, 144);
  }

  private aboutRect() {
    const h = this.aboutLines().length * 7 + 46;
    return { x: 10, y: Math.floor(this.game.display.h / 2 - h / 2), w: 160, h };
  }

  private sheetY(): number {
    return this.game.display.h - 124;
  }

  private layoutBuilding(b: BuildingDef): void {
    const { w } = this.game.display;
    const y = this.sheetY();
    this.ui.add(new Button(w - 16, y + 4, 12, 11, "X", () => this.setModal({ kind: "none" }), { style: "plain" }));
    if (this.isRestored(b.id)) {
      const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
      if (trade) {
        const playable = !!trade.createScene;
        this.ui.add(new Button(w / 2 - 45, y + 96, 90, 15, playable ? `OPEN ${trade.name}` : "COMING SOON", () => this.game.openTrade(trade.id), { style: "primary", enabled: playable }));
      }
      return;
    }
    b.recipes.forEach((r, i) => {
      this.ui.add(new Button(w - 42, y + 50 + i * 18, 36, 13, "MEND", () => this.restore(b, i), { style: "primary", enabled: canAfford(this.game.state.resources, r) }));
    });
  }

  // ---- actions ----

  private restore(b: BuildingDef, recipe: number): void {
    const cost = b.recipes[recipe];
    if (!cost || this.isRestored(b.id) || !spend(this.game.state.resources, cost)) return;
    this.game.state.restored.push(b.id);
    this.game.save();
    this.celebrate(b.id);
    audio.sfx("restore");
    this.game.toasts.show(`${b.name} RESTORED!`);
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (trade) this.game.toasts.show(trade.createScene ? `NEW TRADE: ${trade.name}` : `${trade.name}: COMING IN AN UPDATE`);
    this.setModal({ kind: "building", id: b.id });
  }

  private celebrate(id: string): void {
    const p = PLACEMENTS.find((p) => p.id === id);
    if (!p) return;
    const cx = p.x + p.art.w / 2;
    const cy = p.y + this.oy + p.art.h / 2;
    const fx = this.scenery.fx;
    fx.burst(cx, cy, 28, 70, { g: 90, drag: 0.15, life: 1.4, size: 2 }, ["g", "k", "5", "p", "6", "h"]);
    fx.burst(cx, cy, 14, 40, { life: 0.9, twinkle: true, drag: 0.1 }, ["6", "f"]);
    this.flash = 0.25;
  }

  private exportSave(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-save-${date}.json`, exportSave(this.game.state));
    this.game.toasts.show("SAVE EXPORTED");
  }

  private async importSave(): Promise<void> {
    const text = await pickTextFile();
    if (text === null) return;
    try {
      const s = importSave(text);
      await this.game.replaceState(s);
      this.game.toasts.show("SAVE IMPORTED");
    } catch (e) {
      this.game.toasts.show((e instanceof Error ? e.message : "IMPORT FAILED").toUpperCase());
    }
  }

  private async reset(): Promise<void> {
    const s = newGameState();
    await this.game.replaceState(s);
    this.game.toasts.show("A FRESH START");
  }

  // ---- input ----

  private placementAt(p: Point): Placement | null {
    for (let i = PLACEMENTS.length - 1; i >= 0; i--) {
      const pl = PLACEMENTS[i]!;
      const y = pl.y + this.oy;
      if (p.x >= pl.x - 2 && p.x < pl.x + pl.art.w + 2 && p.y >= y - 2 && p.y < y + pl.art.h + 2) return pl;
    }
    return null;
  }

  pointerDown(p: Point): void {
    if (this.ui.down(p)) return;
    this.downOn = this.modal.kind === "none" ? this.placementAt(p)?.id ?? null : null;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const m = this.modal;
    if (m.kind === "building" && p.y < this.sheetY()) {
      this.setModal({ kind: "none" });
      return;
    }
    if (m.kind !== "none") return;
    const pl = this.placementAt(p);
    if (!pl || pl.id !== this.downOn) return;
    const b = getBuilding(pl.id);
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (this.isRestored(b.id) && trade?.createScene) this.game.openTrade(trade.id);
    else this.setModal({ kind: "building", id: b.id });
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downOn = null;
  }

  // ---- frame ----

  update(dt: number): void {
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.flash = Math.max(0, this.flash - dt);
    this.scenery.update(dt, this.stage(), (id) => this.isRestored(id));
  }

  draw(g: Gfx): void {
    const stage = this.stage();
    this.scenery.drawBack(g, stage);
    this.drawBuildings(g);
    this.scenery.drawFront(g, (id) => this.isRestored(id));
    if (this.flash > 0) g.rectA(0, 0, g.w, g.h, "6", this.flash);
    this.drawHeader(g);
    this.drawModal(g);
    this.ui.draw(g);
  }

  private drawBuildings(g: Gfx): void {
    for (const p of PLACEMENTS) {
      const y = p.y + this.oy;
      const restored = this.isRestored(p.id);
      if (p.id !== "boardwalk") g.ellipse(p.x + p.art.w / 2 + 2, y + p.art.h, p.art.w / 2 + 2, 3, "0", 0.22);
      g.sprite(restored ? `bld_${p.id}` : `bld_${p.id}_ruin`, p.x, y);
      const b = getBuilding(p.id);
      // Signs bob slowly, a pixel at most.
      const bob = Math.round(Math.sin(this.time * 1.6));
      const bx = p.x + p.art.w / 2;
      if (p.id === "boardwalk" && restored) {
        g.sprite("ws_wood_6", p.x + p.art.w + 4, y + 2 + bob, { center: false });
      }
      if (this.affordable(b)) {
        g.panel(bx - 4, y - 12 + bob, 9, 10, "g", "a", "f");
        g.text("!", bx - 1, y - 10 + bob, "a");
      } else if (restored && b.unlocksTrade && getTrade(b.unlocksTrade)?.createScene) {
        g.panel(bx - 6, y - 14 + bob, 13, 12, "f", "a");
        g.sprite(getTrade(b.unlocksTrade)!.icon, bx, y - 8 + bob, { center: true, scale: 1 });
      }
    }
  }

  private drawHeader(g: Gfx): void {
    g.rect(0, 0, g.w, 24, "1");
    g.rect(0, 24, g.w, 1, "0");
    g.text(TOWN_NAME, 4, 4, "g");
    let x = 3;
    for (const id of RESOURCE_IDS) {
      g.sprite(RESOURCES[id].icon, x, 14);
      g.text(String(this.game.state.resources[id]), x + 9, 15, "6");
      x += 22;
    }
  }

  private drawModal(g: Gfx): void {
    const m = this.modal;
    if (m.kind === "none") return;
    if (m.kind === "building") return this.drawBuildingSheet(g, getBuilding(m.id));
    g.dim(0.5);
    if (m.kind === "intro") {
      const lines = wrapText(INTRO, 132);
      const ph = lines.length * 7 + 46;
      const py = Math.floor(g.h / 2 - ph / 2 + 10);
      g.panel(16, py, 148, ph, "f", "a");
      g.text("A LETTER FOR YOU", g.w / 2, py + 6, "b", { align: "center" });
      lines.forEach((l, i) => g.text(l, 24, py + 17 + i * 7, "a"));
    } else if (m.kind === "menu") {
      const r = this.menuRect();
      g.panel(r.x, r.y, r.w, r.h, "f", "a");
      g.text("MENU", g.w / 2, r.y + 5, "b", { align: "center" });
    } else if (m.kind === "confirmReset") {
      g.panel(14, g.h / 2 - 30, 152, 60, "f", "a");
      wrapText("START OVER? THIS ERASES YOUR WHOLE TOWN. EXPORT A SAVE FIRST IF YOU MAY WANT IT BACK.", 136).forEach((l, i) =>
        g.text(l, g.w / 2, g.h / 2 - 22 + i * 7, "a", { align: "center" }));
    } else if (m.kind === "about") {
      const r = this.aboutRect();
      g.panel(r.x, r.y, r.w, r.h, "f", "a");
      g.text(`TIDEMEND ${__APP_VERSION__}`, g.w / 2, r.y + 6, "b", { align: "center" });
      g.text(COPYRIGHT, g.w / 2, r.y + 14, "b", { align: "center" });
      const url = SOURCE_URL.replace("https://", "").toUpperCase();
      this.aboutLines().forEach((l, i) => g.text(l, r.x + 8, r.y + 24 + i * 7, l.toUpperCase() === url ? "3" : "a"));
    }
  }

  private drawBuildingSheet(g: Gfx, b: BuildingDef): void {
    const y = this.sheetY();
    g.rect(0, y - 1, g.w, 1, "0");
    g.panel(0, y, g.w, g.h - y + 2, "f", "a");
    const restored = this.isRestored(b.id);
    g.text(b.name, 6, y + 6, "b");
    g.text(restored ? "RESTORED" : "NEEDS MENDING", 6, y + 14, restored ? "o" : "8");
    const text = restored ? b.restoredText : b.blurb;
    wrapText(text, g.w - 12).slice(0, 3).forEach((l, i) => g.text(l, 6, y + 24 + i * 7, "a"));
    if (restored) {
      const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
      if (trade) g.text(`${trade.kind} PUZZLES`, g.w / 2, y + 86, "b", { align: "center" });
      return;
    }
    g.text("MEND WITH ANY ONE OF:", 6, y + 44, "b");
    b.recipes.forEach((r, i) => {
      let x = 6;
      const ry = y + 53 + i * 18;
      g.rect(4, ry - 3, g.w - 50, 13, i % 2 ? "f" : "e");
      for (const [id, n] of entries(r)) {
        const have = this.game.state.resources[id];
        g.sprite(RESOURCES[id].icon, x, ry);
        const s = `${Math.min(have, 99)}/${n}`;
        g.text(s, x + 9, ry + 1, have >= n ? "n" : "i");
        x += 9 + s.length * 4 + 5;
      }
    });
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (trade) g.text(`OPENS: ${trade.name} (${trade.kind})`, 6, g.h - 10, "3");
  }
}
