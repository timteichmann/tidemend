// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The game menu (settings, saves, about), drawn over whatever scene is
 * showing. Scenes only place a MENU button (see `menuButton`); while the menu
 * is open it takes all input and the scene underneath keeps running.
 */
import { ABOUT_TEXT, COPYRIGHT, SOURCE_URL } from "../core/about";
import { addBundle } from "../core/economy";
import { downloadText, pickTextFile } from "../core/files";
import type { Game } from "../core/game";
import { perMinute, type TradeTotals } from "../core/playstats";
import { exportSave, importSave } from "../core/saves";
import { newGameState } from "../core/state";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { LINE_H, wrapText } from "../engine/font";
import { canFullscreen, isFullscreen, onFullscreenChange, toggleFullscreenOnClick } from "../engine/fullscreen";
import type { Gfx } from "../engine/gfx";
import type { PointerHandler } from "../engine/input";
import { getMotion, nextMotion, setMotion } from "../engine/motion";
import { Button, ButtonGroup, drawPaper, drawRule } from "../engine/ui";
import {
  SEASON_CHOICES, TIME_CHOICES, getSeasonChoice, getTimeChoice, nextChoice, seasonLabel, setSeasonChoice, setTimeChoice,
  timeLabel,
} from "../town/look";
import { TRADES } from "../trades/registry";

type Page = "closed" | "menu" | "confirmReset" | "about" | "stats";

/** The MENU button for a scene's top bar. Its right edge lines up on every screen. */
export function menuButton(game: Game, y: number, h: number): Button {
  return new Button(game.display.w - 31, y, 28, h, "Menu", () => game.menu.open(), { style: "quiet" });
}

export class Menu implements PointerHandler {
  private page: Page = "closed";
  private ui = new ButtonGroup();
  private unsubscribe: (() => void)[] = [];
  /** CLEAR on the stats page asks once more before it erases. */
  private clearArmed = false;

  /** `scenes` gets the input while the menu is closed. */
  constructor(private game: Game, private scenes: PointerHandler) {}

  get isOpen(): boolean {
    return this.page !== "closed";
  }

  open(): void {
    if (this.isOpen) return;
    this.scenes.pointerCancel();
    this.unsubscribe = [
      this.game.display.onResize(() => this.layout()),
      // Refresh the fullscreen label when it is left with the back gesture or Esc.
      onFullscreenChange(() => this.layout()),
    ];
    this.show("menu");
  }

  close(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.show("closed");
  }

  private show(page: Page): void {
    this.page = page;
    this.clearArmed = false;
    this.layout();
  }

  // ---- layout ----

  private layout(): void {
    const { w, h } = this.game.display;
    this.ui.clear();
    if (this.page === "menu") {
      const x = w / 2 - 45;
      let y = this.menuRect().y + 14;
      const add = (label: string, fn: () => void, style: "plain" | "primary" | "danger" = "plain") => {
        this.ui.add(new Button(x, y, 90, 13, label, fn, { style }));
        y += 17;
      };
      const trade = this.game.trade;
      if (trade && this.game.guide.has(trade)) {
        add("How to play", () => {
          this.close();
          this.game.guide.open(trade);
        });
      }
      if (canFullscreen()) {
        add(isFullscreen() ? "Exit fullscreen" : "Fullscreen", toggleFullscreenOnClick);
      }
      add(audio.settings.music ? "Music: on" : "Music: off", () => {
        audio.setMusic(!audio.settings.music);
        this.layout();
      });
      add(audio.settings.sounds ? "Sounds: on" : "Sounds: off", () => {
        audio.setSounds(!audio.settings.sounds);
        this.layout();
      });
      // Idle animation can make some players motion sick: Normal > Reduced > Off.
      add(`Motion: ${getMotion()}`, () => {
        setMotion(nextMotion(getMotion()));
        this.layout();
      });
      // The town's look: follow the clock and calendar, or keep a time of day and a season.
      add(`Time: ${timeLabel(getTimeChoice())}`, () => {
        setTimeChoice(nextChoice(TIME_CHOICES, getTimeChoice()));
        this.layout();
      });
      add(`Season: ${seasonLabel(getSeasonChoice())}`, () => {
        setSeasonChoice(nextChoice(SEASON_CHOICES, getSeasonChoice()));
        this.layout();
      });
      add("Export save", () => this.exportSave());
      add("Import save", () => void this.importSave());
      add("Play stats", () => this.show("stats"));
      add("About", () => this.show("about"));
      add("Start over", () => this.show("confirmReset"), "danger");
      add("Close", () => this.close(), "primary");
    } else if (this.page === "confirmReset") {
      this.ui.add(new Button(w / 2 - 62, h / 2 + 10, 60, 13, "Keep town", () => this.show("menu"), { style: "primary" }));
      this.ui.add(new Button(w / 2 + 2, h / 2 + 10, 60, 13, "Erase", () => void this.reset(), { style: "danger" }));
    } else if (this.page === "about") {
      const r = this.aboutRect();
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 10, by, 66, 13, "Source code", () => void window.open(SOURCE_URL, "_blank", "noopener")));
      this.ui.add(new Button(r.x + r.w - 60, by, 50, 13, "Back", () => this.show("menu"), { style: "primary" }));
    } else if (this.page === "stats") {
      const r = this.statsRect();
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 8, by, 52, 13, "Export CSV", () => this.exportStats()));
      this.ui.add(new Button(r.x + 64, by, 44, 13, this.clearArmed ? "Sure?" : "Clear", () => void this.clearStats(), { style: "danger" }));
      this.ui.add(new Button(r.x + r.w - 48, by, 40, 13, "Back", () => this.show("menu"), { style: "primary" }));
    }
  }

  private menuRect() {
    const trade = this.game.trade;
    const items = 11 + (canFullscreen() ? 1 : 0) + (trade && this.game.guide.has(trade) ? 1 : 0);
    const h = items * 17 + 19;
    return { x: this.game.display.w / 2 - 55, y: Math.floor(this.game.display.h / 2 - 58 - (h - 104) / 2), w: 110, h };
  }

  private aboutLines(): string[] {
    return wrapText(ABOUT_TEXT, 144);
  }

  private aboutRect() {
    const h = this.aboutLines().length * LINE_H + 60;
    return { x: Math.floor(this.game.display.w / 2) - 80, y: Math.floor(this.game.display.h / 2 - h / 2), w: 160, h };
  }

  /** Trades with recorded play, most played first. */
  private statsRows(): { name: string; t: TradeTotals }[] {
    const name = (id: string) => (TRADES.find((d) => d.id === id)?.name ?? id);
    return Object.entries(this.game.stats.data.trades)
      .filter(([, t]) => t.ms >= 1000 || t.payouts > 0)
      .map(([id, t]) => ({ name: name(id), t }))
      .sort((a, b) => b.t.ms - a.t.ms);
  }

  private statsRect() {
    const rows = Math.max(1, this.statsRows().length);
    const h = rows * LINE_H + 98;
    return { x: Math.floor(this.game.display.w / 2) - 80, y: Math.floor(this.game.display.h / 2 - h / 2), w: 160, h };
  }

  // ---- actions ----

  private exportSave(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-save-${date}.json`, exportSave(this.game.state));
    this.game.toasts.show("Save exported");
  }

  private exportStats(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-stats-${date}.csv`, this.game.stats.toCsv(), "text/csv");
    this.game.toasts.show("Stats exported");
  }

  private async clearStats(): Promise<void> {
    if (!this.clearArmed) {
      this.clearArmed = true;
      this.layout();
      return;
    }
    await this.game.stats.clear();
    this.show("stats");
    this.game.toasts.show("Stats cleared");
  }

  private async importSave(): Promise<void> {
    const text = await pickTextFile();
    if (text === null) return;
    try {
      const s = importSave(text);
      this.close();
      await this.game.replaceState(s);
      this.game.toasts.show("Save imported");
    } catch (e) {
      this.game.toasts.show(e instanceof Error ? e.message : "Import failed");
    }
  }

  private async reset(): Promise<void> {
    this.close();
    await this.game.replaceState(newGameState());
    this.game.toasts.show("A fresh start");
  }

  // ---- input: the open menu takes everything, otherwise the scene gets it ----

  pointerDown(p: Point): void {
    if (this.isOpen) this.ui.down(p);
    else this.scenes.pointerDown(p);
  }

  pointerMove(p: Point): void {
    if (this.isOpen) this.ui.move(p);
    else this.scenes.pointerMove(p);
  }

  pointerUp(p: Point): void {
    if (this.isOpen) this.ui.up(p);
    else this.scenes.pointerUp(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.scenes.pointerCancel();
  }

  wheel(p: Point, dy: number): void {
    if (!this.isOpen) this.scenes.wheel?.(p, dy);
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    if (!this.isOpen) return;
    g.dim(0.5);
    if (this.page === "menu") {
      const r = this.menuRect();
      drawPaper(g, r.x, r.y, r.w, r.h);
      g.text("Menu", g.w / 2, r.y + 4, "b", { align: "center" });
      const cx = Math.floor(g.w / 2);
      drawRule(g, r.x + 10, r.y + 7, cx - r.x - 22);
      drawRule(g, cx + 12, r.y + 7, r.x + r.w - cx - 22);
    } else if (this.page === "confirmReset") {
      drawPaper(g, Math.floor(g.w / 2) - 76, g.h / 2 - 30, 152, 60);
      wrapText("Start over? This erases your whole town. Export a save first if you may want it back.", 136).forEach((l, i) =>
        g.text(l, g.w / 2, g.h / 2 - 24 + i * LINE_H, "a", { align: "center" }));
    } else if (this.page === "about") {
      const r = this.aboutRect();
      drawPaper(g, r.x, r.y, r.w, r.h);
      g.text(`Tidemend ${__APP_VERSION__}`, g.w / 2, r.y + 6, "b", { align: "center" });
      g.text(COPYRIGHT, g.w / 2, r.y + 16, "b", { align: "center" });
      g.text(__APP_BUILD__, g.w / 2, r.y + 26, "8", { align: "center" });
      const url = SOURCE_URL.replace("https://", "");
      this.aboutLines().forEach((l, i) => g.text(l, r.x + 8, r.y + 38 + i * LINE_H, l === url ? "3" : "a"));
    } else if (this.page === "stats") {
      this.drawStats(g);
    }
    this.ui.draw(g);
  }

  private drawStats(g: Gfx): void {
    const r = this.statsRect();
    drawPaper(g, r.x, r.y, r.w, r.h);
    g.text("Play stats", g.w / 2, r.y + 6, "b", { align: "center" });
    const since = new Date(this.game.stats.data.since).toISOString().slice(0, 10);
    g.text(`Since ${since}`, g.w / 2, r.y + 16, "8", { align: "center" });
    const left = r.x + 8;
    const timeX = r.x + r.w - 40;
    const rateX = r.x + r.w - 8;
    let y = r.y + 29;
    g.text("Trade", left, y, "8");
    g.text("Active", timeX, y, "8", { align: "right" });
    g.text("/min", rateX, y, "8", { align: "right" });
    y += 11;
    const rows = this.statsRows();
    if (rows.length === 0) g.text("Nothing played yet", left, y, "a");
    const all: TradeTotals = { ms: 0, openMs: 0, payouts: 0, base: {}, got: {} };
    for (const { name, t } of rows) {
      g.text(name, left, y, "a");
      g.text(playTime(t.ms), timeX, y, "a", { align: "right" });
      g.text(rate(perMinute(t)), rateX, y, "b", { align: "right" });
      all.ms += t.ms;
      addBundle(all.got, t.got);
      y += LINE_H;
    }
    y = r.y + 29 + 11 + Math.max(1, rows.length) * LINE_H + 1;
    g.rect(left, y, r.w - 16, 1, "8");
    y += 3;
    g.text("All", left, y, "a");
    g.text(playTime(all.ms), timeX, y, "a", { align: "right" });
    g.text(rate(perMinute(all)), rateX, y, "b", { align: "right" });
    wrapText("/min: resources earned per minute of active play.", r.w - 16).forEach((l, i) =>
      g.text(l, left, y + 12 + i * LINE_H, "8"));
  }
}

/** Active time for the stats page: <1m, 12m, 3h05. */
function playTime(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

function rate(n: number): string {
  return n >= 100 ? String(Math.round(n)) : n.toFixed(1);
}
