// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The game menu (settings, saves, about), drawn over whatever scene is
 * showing. Scenes only place a MENU button (see `menuButton`); while the menu
 * is open it takes all input and the scene underneath keeps running.
 */
import { ABOUT_TEXT, COPYRIGHT, SOURCE_URL } from "../core/about";
import { downloadText, pickTextFile } from "../core/files";
import type { Game } from "../core/game";
import { exportSave, importSave } from "../core/saves";
import { newGameState } from "../core/state";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { wrapText } from "../engine/font";
import { canFullscreen, isFullscreen, onFullscreenChange, toggleFullscreenOnClick } from "../engine/fullscreen";
import type { Gfx } from "../engine/gfx";
import type { PointerHandler } from "../engine/input";
import { getMotion, nextMotion, setMotion } from "../engine/motion";
import { Button, ButtonGroup } from "../engine/ui";

type Page = "closed" | "menu" | "confirmReset" | "about";

/** The MENU button for a scene's top bar. Its right edge lines up on every screen. */
export function menuButton(game: Game, y: number, h: number): Button {
  return new Button(game.display.w - 31, y, 28, h, "MENU", () => game.menu.open(), { style: "quiet" });
}

export class Menu implements PointerHandler {
  private page: Page = "closed";
  private ui = new ButtonGroup();
  private unsubscribe: (() => void)[] = [];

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
      // Idle animation can make some players motion sick: Normal > Reduced > Off.
      add(`MOTION: ${getMotion().toUpperCase()}`, () => {
        setMotion(nextMotion(getMotion()));
        this.layout();
      });
      add("EXPORT SAVE", () => this.exportSave());
      add("IMPORT SAVE", () => void this.importSave());
      add("ABOUT", () => this.show("about"));
      add("START OVER", () => this.show("confirmReset"), "danger");
      add("CLOSE", () => this.close(), "primary");
    } else if (this.page === "confirmReset") {
      this.ui.add(new Button(w / 2 - 62, h / 2 + 10, 60, 13, "KEEP TOWN", () => this.show("menu"), { style: "primary" }));
      this.ui.add(new Button(w / 2 + 2, h / 2 + 10, 60, 13, "ERASE", () => void this.reset(), { style: "danger" }));
    } else if (this.page === "about") {
      const r = this.aboutRect();
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 10, by, 66, 13, "SOURCE CODE", () => void window.open(SOURCE_URL, "_blank", "noopener")));
      this.ui.add(new Button(r.x + r.w - 60, by, 50, 13, "BACK", () => this.show("menu"), { style: "primary" }));
    }
  }

  private menuRect() {
    const items = canFullscreen() ? 9 : 8;
    const h = items * 17 + 19;
    return { x: this.game.display.w / 2 - 55, y: Math.floor(this.game.display.h / 2 - 58 - (h - 104) / 2), w: 110, h };
  }

  private aboutLines(): string[] {
    return wrapText(ABOUT_TEXT, 144);
  }

  private aboutRect() {
    const h = this.aboutLines().length * 7 + 54;
    return { x: Math.floor(this.game.display.w / 2) - 80, y: Math.floor(this.game.display.h / 2 - h / 2), w: 160, h };
  }

  // ---- actions ----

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
      this.close();
      await this.game.replaceState(s);
      this.game.toasts.show("SAVE IMPORTED");
    } catch (e) {
      this.game.toasts.show((e instanceof Error ? e.message : "IMPORT FAILED").toUpperCase());
    }
  }

  private async reset(): Promise<void> {
    this.close();
    await this.game.replaceState(newGameState());
    this.game.toasts.show("A FRESH START");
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

  // ---- drawing ----

  draw(g: Gfx): void {
    if (!this.isOpen) return;
    g.dim(0.5);
    if (this.page === "menu") {
      const r = this.menuRect();
      g.panel(r.x, r.y, r.w, r.h, "f", "a");
      g.text("MENU", g.w / 2, r.y + 5, "b", { align: "center" });
    } else if (this.page === "confirmReset") {
      g.panel(Math.floor(g.w / 2) - 76, g.h / 2 - 30, 152, 60, "f", "a");
      wrapText("START OVER? THIS ERASES YOUR WHOLE TOWN. EXPORT A SAVE FIRST IF YOU MAY WANT IT BACK.", 136).forEach((l, i) =>
        g.text(l, g.w / 2, g.h / 2 - 22 + i * 7, "a", { align: "center" }));
    } else if (this.page === "about") {
      const r = this.aboutRect();
      g.panel(r.x, r.y, r.w, r.h, "f", "a");
      g.text(`TIDEMEND ${__APP_VERSION__}`, g.w / 2, r.y + 6, "b", { align: "center" });
      g.text(COPYRIGHT, g.w / 2, r.y + 14, "b", { align: "center" });
      g.text(`BUILD ${__APP_BUILD__}`, g.w / 2, r.y + 22, "8", { align: "center" });
      const url = SOURCE_URL.replace("https://", "").toUpperCase();
      this.aboutLines().forEach((l, i) => g.text(l, r.x + 8, r.y + 32 + i * 7, l.toUpperCase() === url ? "3" : "a"));
    }
    this.ui.draw(g);
  }
}
