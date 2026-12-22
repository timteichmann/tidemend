// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The game menu (settings, saves, about), drawn over whatever scene is
 * showing. Scenes only place a MENU button (see `menuButton`); while the menu
 * is open it takes all input and the scene underneath keeps running.
 */
import { COPYRIGHT, SOURCE_URL, aboutText } from "../core/about";
import { backupLabel, forgetBackup, noteBackup } from "../core/backup";
import { addBundle } from "../core/economy";
import { downloadText, pickTextFile } from "../core/files";
import { dayKey } from "../core/days";
import type { Game } from "../core/game";
import { MASTERY_TIERS, masteryAt, tierOf } from "../core/mastery";
import { perMinute, type TradeTotals } from "../core/playstats";
import { exportSave, exportUnreadable, importSave } from "../core/saves";
import { STAGES, allUnlocked, levelOf, nextUpgrade, savedFor, setLevel, stageOf } from "../core/stages";
import { newGameState, type GameState } from "../core/state";
import { VOLUME_STEPS, audio, nextVolume } from "../engine/audio";
import { isLandscape, type Point } from "../engine/display";
import { LINE_H, textWidth, wrapText } from "../engine/font";
import { canFullscreen, isFullscreen, onFullscreenChange, toggleFullscreenOnClick } from "../engine/fullscreen";
import type { Gfx } from "../engine/gfx";
import type { PointerHandler } from "../engine/input";
import { canVibrate, hapticsOn, setHaptics } from "../engine/haptics";
import { colourBlindOn, setColourBlind } from "../engine/colourblind";
import { LANGUAGE_NAMES, language, nextLanguage, setLanguage, t } from "../engine/i18n";
import { MOTION_NAMES, getMotion, nextMotion, setMotion } from "../engine/motion";
import { batterySaverOn, setBatterySaver } from "../engine/battery";
import { UI_SIZES, UI_SIZE_NAMES, setUiSize, uiSize } from "../engine/uisize";
import { VIEWS, VIEW_NAMES, canTurnView, setViewChoice, viewChoice } from "../engine/view";
import { Button, ButtonGroup, drawPaper, drawRule } from "../engine/ui";
import {
  SEASON_CHOICES, TIME_CHOICES, WEATHER_CHOICES, getSeasonChoice, getTimeChoice, getWeatherChoice, nextChoice, seasonLabel,
  setSeasonChoice, setTimeChoice, setWeatherChoice, timeLabel, weatherLabel,
} from "../town/look";
import { TRADES } from "../trades/registry";
import { buildingOf } from "../trades/stage";

type Page = "closed" | "menu" | "settings" | "confirmReset" | "elsewhere" | "unreadable" | "confirmImport" | "confirmUnlock" | "stage" | "about" | "stats";

interface ListItem {
  label: string;
  fn: () => void;
  style?: "plain" | "primary" | "danger";
}

/** A short message in a box of its own, with one button or two. */
interface Notice {
  text: string;
  buttons: ListItem[];
}

export class Menu implements PointerHandler {
  private page: Page = "closed";
  private ui = new ButtonGroup();
  private unsubscribe: (() => void)[] = [];
  /** CLEAR on the stats page asks once more before it erases. */
  private clearArmed = false;
  /** Another tab plays now: the notice stays until the page is loaded again. */
  private locked = false;
  /** The save picked for import, until the player has said yes. */
  private picked: GameState | null = null;

  /** The trade the stage page is about, and the stage picked on it but not set yet. */
  private stageTrade = TRADES[0]!.id;
  private stagePick = 1;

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

  /** How far trade `tradeId` has come, and the stage its puzzles are played at, to pick another. */
  openStage(tradeId: string): void {
    this.stageTrade = tradeId;
    this.stagePick = this.playedStage();
    this.open();
    this.show("stage");
  }

  /** Another tab has taken the game over (see core/tabs.ts): say so, and take all input for good. */
  lock(): void {
    this.open();
    this.show("elsewhere");
    this.locked = true;
  }

  /** The stored save could not be read and a new town was started: say so, and offer the old save as a file. */
  tellUnreadable(): void {
    this.open();
    this.show("unreadable");
  }

  close(): void {
    if (this.locked) return;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.show("closed");
  }

  private show(page: Page): void {
    if (this.locked) return;
    this.page = page;
    this.clearArmed = false;
    if (page !== "confirmImport") this.picked = null;
    this.layout();
  }

  // ---- layout ----

  private layout(): void {
    const { w } = this.game.display;
    this.ui.clear();
    if (this.page === "menu" || this.page === "settings") {
      const r = this.listRect();
      const items = this.listItems();
      if (this.wide()) {
        // Two columns, top to bottom then across, the last (Back, Close) centred across the foot.
        const rows = this.listRows(items.length);
        items.forEach((it, i) => {
          const last = i === items.length - 1;
          const x = last ? r.x + r.w / 2 - 45 : r.x + 10 + Math.floor(i / rows) * (90 + LIST_GAP);
          const y = r.y + 14 + (last ? rows : i % rows) * 17;
          this.ui.add(new Button(x, y, 90, 13, it.label, it.fn, { style: it.style ?? "plain" }));
        });
        return;
      }
      const x = w / 2 - 45;
      items.forEach((it, i) =>
        this.ui.add(new Button(x, r.y + 14 + i * 17, 90, 13, it.label, it.fn, { style: it.style ?? "plain" })));
      return;
    }
    const notice = this.notice();
    if (notice) {
      const r = this.noticeBox(notice);
      const left = w / 2 - (notice.buttons.length * 64 - 4) / 2;
      notice.buttons.forEach((b, i) =>
        this.ui.add(new Button(left + i * 64, r.y + r.h - 20, 60, 13, b.label, b.fn, { style: b.style ?? "plain" })));
    } else if (this.page === "stage") {
      const r = this.stageRect();
      const open = Math.max(1, stageOf(this.game.state, buildingOf(this.stageTrade)));
      const y = r.y + STAGE_PICK_Y + this.stageLines().length * LINE_H;
      for (let s = 1; s <= STAGES; s++) {
        this.ui.add(new Button(r.x + 14 + (s - 1) * 26, y, 22, 13, String(s), () => {
          this.stagePick = s;
          this.layout();
        }, { style: s === this.stagePick ? "primary" : "plain", enabled: s <= open }));
      }
      const by = r.y + r.h - 20;
      this.ui.add(new Button(r.x + 14, by, 60, 13, t("Close"), () => this.close()));
      this.ui.add(new Button(r.x + 78, by, 60, 13, t("New puzzle"), () => this.setStage(), { style: "primary", enabled: this.stagePick !== this.playedStage() }));
    } else if (this.page === "about") {
      const r = this.aboutRect();
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 10, by, 66, 13, t("Source code"), () => void window.open(SOURCE_URL, "_blank", "noopener")));
      this.ui.add(new Button(r.x + r.w - 60, by, 50, 13, t("Back"), () => this.show("menu"), { style: "primary" }));
    } else if (this.page === "stats") {
      const r = this.statsRect();
      if (this.wide()) {
        // In the title's row, right of it: the page is as short as it can be.
        const by = r.y + 4;
        this.ui.add(new Button(r.x + r.w - 152, by, 52, 13, t("Export CSV"), () => this.exportStats()));
        this.ui.add(new Button(r.x + r.w - 96, by, 44, 13, this.clearArmed ? t("Sure?") : t("Clear"), () => void this.clearStats(), { style: "danger" }));
        this.ui.add(new Button(r.x + r.w - 48, by, 40, 13, t("Back"), () => this.show("menu"), { style: "primary" }));
        return;
      }
      const by = r.y + r.h - 19;
      this.ui.add(new Button(r.x + 8, by, 52, 13, t("Export CSV"), () => this.exportStats()));
      this.ui.add(new Button(r.x + 64, by, 44, 13, this.clearArmed ? t("Sure?") : t("Clear"), () => void this.clearStats(), { style: "danger" }));
      this.ui.add(new Button(r.x + r.w - 48, by, 40, 13, t("Back"), () => this.show("menu"), { style: "primary" }));
    }
  }

  /** The buttons of the menu or settings page, top to bottom. */
  private listItems(): ListItem[] {
    const items: ListItem[] = [];
    const add = (label: string, fn: () => void, style?: ListItem["style"]) => items.push({ label, fn, style });
    // A setting button changes the setting and relabels itself.
    const setting = (label: string, fn: () => void) => add(label, () => {
      fn();
      this.layout();
    });
    if (this.page === "settings") {
      setting(t("Music: {v}", { v: t(VOLUME_STEPS[audio.settings.music]!) }), () => audio.setMusic(nextVolume(audio.settings.music)));
      setting(t("Sounds: {v}", { v: t(VOLUME_STEPS[audio.settings.sounds]!) }), () => audio.setSounds(nextVolume(audio.settings.sounds)));
      if (canVibrate()) setting(hapticsOn() ? t("Haptics: on") : t("Haptics: off"), () => setHaptics(!hapticsOn()));
      // Symbols on pieces that differ only by colour (the croft's wools).
      setting(colourBlindOn() ? t("Colour-blind: on") : t("Colour-blind: off"), () => setColourBlind(!colourBlindOn()));
      // Idle animation can make some players motion sick: Normal > Reduced > Off.
      setting(t("Motion: {v}", { v: t(MOTION_NAMES[getMotion()]) }), () => setMotion(nextMotion(getMotion())));
      // At most 60 frames a second, and the screen may dim when idle: off unless chosen.
      setting(batterySaverOn() ? t("Battery saver: on") : t("Battery saver: off"), () => setBatterySaver(!batterySaverOn()));
      // Follow the device as it turns, or keep the game upright or on its side: only where a screen turns.
      if (canTurnView()) setting(t("View: {v}", { v: t(VIEW_NAMES[viewChoice()]) }), () => setViewChoice(VIEWS[(VIEWS.indexOf(viewChoice()) + 1) % VIEWS.length]!));
      // How big the pixels get on tablets and desktops; phones never reach the cap, so they don't get asked.
      if (this.game.display.sizeMatters) {
        setting(t("Size: {v}", { v: t(UI_SIZE_NAMES[uiSize()]) }), () => setUiSize(UI_SIZES[(UI_SIZES.indexOf(uiSize()) + 1) % UI_SIZES.length]!));
      }
      // The town's look: follow the clock and calendar, or keep a time of day and a season.
      setting(t("Time: {v}", { v: timeLabel(getTimeChoice()) }), () => setTimeChoice(nextChoice(TIME_CHOICES, getTimeChoice())));
      setting(t("Season: {v}", { v: seasonLabel(getSeasonChoice()) }), () => setSeasonChoice(nextChoice(SEASON_CHOICES, getSeasonChoice())));
      setting(t("Weather: {v}", { v: weatherLabel(getWeatherChoice()) }), () => setWeatherChoice(nextChoice(WEATHER_CHOICES, getWeatherChoice())));
      // The language, each named in itself so anyone can find their own.
      setting(LANGUAGE_NAMES[language()], () => {
        setLanguage(nextLanguage(language()));
        // Everything laid out in words lays itself out again.
        (this.game.display as { resize?: () => void }).resize?.();
      });
      add(t("Back"), () => this.show("menu"), "primary");
      return items;
    }
    if (canFullscreen()) add(isFullscreen() ? t("Exit fullscreen") : t("Fullscreen"), toggleFullscreenOnClick);
    add(t("Settings"), () => this.show("settings"));
    add(t("Export save"), () => this.exportSave());
    add(t("Import save"), () => void this.importSave());
    add(t("Play stats"), () => this.show("stats"));
    add(t("About"), () => this.show("about"));
    if (!allUnlocked(this.game.state)) add(t("Unlock all"), () => this.show("confirmUnlock"));
    add(t("Start over"), () => this.show("confirmReset"), "danger");
    add(t("Close"), () => this.close(), "primary");
    return items;
  }

  /**
   * On a screen on its side there is no height for the pages as they stand
   * upright: the lists go into two columns, the about text wider, the
   * stats' trades side by side.
   */
  private wide(): boolean {
    const { w, h } = this.game.display;
    return isLandscape(w, h);
  }

  /** Rows of each of the two columns, on its side; the last item has a row of its own below. */
  private listRows(n: number): number {
    return Math.ceil((n - 1) / 2);
  }

  private listRect() {
    const { w: sw, h: sh } = this.game.display;
    const n = this.listItems().length;
    if (this.wide()) {
      const w = 2 * 90 + LIST_GAP + 20;
      const h = (this.listRows(n) + 1) * 17 + 19 + this.listFoot();
      return { x: Math.floor(sw / 2 - w / 2), y: Math.floor(sh / 2 - h / 2), w, h };
    }
    const h = n * 17 + 19 + this.listFoot();
    return { x: sw / 2 - 55, y: Math.floor(sh / 2 - 58 - (h - 104) / 2), w: 110, h };
  }

  /** Room under the menu's buttons for the line on the last backup. */
  private listFoot(): number {
    return this.page === "menu" ? LINE_H : 0;
  }

  /** What the page says and asks, if it is a notice. */
  private notice(): Notice | null {
    switch (this.page) {
      case "confirmReset":
        return {
          text: t("Start over? This erases your whole town. Export a save first if you may want it back."),
          buttons: [
            { label: t("Keep town"), fn: () => this.show("menu"), style: "primary" },
            { label: t("Erase"), fn: () => void this.reset(), style: "danger" },
          ],
        };
      case "confirmUnlock":
        return {
          text: t("Unlock everything? Every building is mended and fully upgraded for free. Your save will note it, and there is no way back. Puzzles stay as hard as they are: tap a trade's title to pick a harder stage."),
          buttons: [
            { label: t("Not now"), fn: () => this.show("menu"), style: "primary" },
            { label: t("Unlock"), fn: () => this.unlockAll(), style: "danger" },
          ],
        };
      case "confirmImport":
        return {
          text: t("Load the save of {date}? It replaces the town you have now. Export that first if you may want it back.", {
            date: dayKey(new Date(this.picked?.updatedAt ?? Date.now())),
          }),
          buttons: [
            { label: t("Keep town"), fn: () => this.show("menu"), style: "primary" },
            { label: t("Replace"), fn: () => void this.loadPicked(), style: "danger" },
          ],
        };
      case "elsewhere":
        return {
          text: t("Tidemend is open in another tab or window. Your town is saved and goes on there."),
          buttons: [{ label: t("Play here"), fn: () => location.reload(), style: "primary" }],
        };
      case "unreadable":
        return {
          text: t("Your saved town could not be read, so this is a new one. Export the old save to keep it: a newer version may be able to read it."),
          buttons: [
            { label: t("Export old"), fn: () => this.exportOld(), style: "primary" },
            { label: t("Go on"), fn: () => this.close() },
          ],
        };
      default:
        return null;
    }
  }

  private noticeLines(n: Notice): string[] {
    return wrapText(n.text, 136);
  }

  /** A notice's box: three lines fit the 60 px it always had; a longer text makes it taller. */
  private noticeBox(n: Notice): { y: number; h: number } {
    const extra = Math.max(0, this.noticeLines(n).length - 3) * LINE_H;
    const h = this.game.display.h;
    return { y: h / 2 - 30 - Math.floor(extra / 2), h: 60 + extra };
  }

  /** The stage the stage page's trade is played at now. */
  private playedStage(): number {
    return Math.max(1, levelOf(this.game.state, buildingOf(this.stageTrade)));
  }

  /** The stage page's trade: its building's stage, its mastery and how near the next upgrade is. */
  private stageLines(): string[] {
    const st = this.game.state;
    const id = buildingOf(this.stageTrade);
    const tier = tierOf(st, this.stageTrade);
    const next = nextUpgrade(st, id);
    const saved = savedFor(st.resources, next);
    return [
      t("Stage {stage} of {stages}", { stage: Math.max(1, stageOf(st, id)), stages: STAGES }),
      tier >= MASTERY_TIERS
        ? t("Mastered")
        : t("Mastery {n} of {tiers}: {done} of {need} puzzles", {
          n: tier, tiers: MASTERY_TIERS, done: st.mastery[this.stageTrade] ?? 0, need: masteryAt(this.stageTrade)[tier]!,
        }),
      // Rounded down: 100% only once it can be paid.
      !next.length ? t("Fully upgraded") : saved >= 1 ? t("Ready to upgrade in town") : t("Next upgrade: {pct}% saved", { pct: Math.floor(saved * 100) }),
    ].flatMap((l) => wrapText(l, 140));
  }

  private stageNote(): string[] {
    return wrapText(t("Easier puzzles pay less. Another stage sets out a new puzzle in place of the one you're on."), 140);
  }

  private stageRect() {
    const h = STAGE_PICK_Y + (this.stageLines().length + this.stageNote().length) * LINE_H + 42;
    return { x: Math.floor(this.game.display.w / 2) - 76, y: Math.floor(this.game.display.h / 2 - h / 2), w: 152, h };
  }

  /** The about page's width: wider on its side, where the height is short. */
  private aboutW(): number {
    return this.wide() ? Math.min(this.game.display.w - 8, 300) : 160;
  }

  private aboutLines(): string[] {
    return wrapText(aboutText(), this.aboutW() - 16);
  }

  private aboutRect() {
    const w = this.aboutW();
    const h = this.aboutLines().length * LINE_H + 60;
    return { x: Math.floor(this.game.display.w / 2) - w / 2, y: Math.floor(this.game.display.h / 2 - h / 2), w, h };
  }

  /** Trades with recorded play, most played first. */
  private statsRows(): { name: string; tot: TradeTotals }[] {
    const name = (id: string) => (TRADES.find((d) => d.id === id)?.name ?? id);
    return Object.entries(this.game.stats.data.trades)
      .filter(([, tot]) => tot.ms >= 1000 || tot.payouts > 0)
      .map(([id, tot]) => ({ name: name(id), tot }))
      .sort((a, b) => b.tot.ms - a.tot.ms);
  }

  /** On its side: the width of each of the stats' two columns, and the note's lines, which stand in the right one. */
  private statsCol(): number {
    return Math.floor((this.statsRect().w - 16 - STATS_GAP) / 2);
  }

  private statsNote(width: number): string[] {
    return wrapText(t("/min: resources earned per minute of active play."), width);
  }

  private statsRect() {
    const rows = Math.max(1, this.statsRows().length);
    if (this.wide()) {
      const w = Math.min(this.game.display.w - 4, 316);
      const col = Math.floor((w - 16 - STATS_GAP) / 2);
      const h = STATS_TOP + Math.ceil(rows / 2) * LINE_H + 4 + Math.max(1, this.statsNote(col).length) * LINE_H + 3;
      return { x: Math.floor(this.game.display.w / 2 - w / 2), y: Math.floor(this.game.display.h / 2 - h / 2), w, h };
    }
    const h = rows * LINE_H + 98;
    return { x: Math.floor(this.game.display.w / 2) - 80, y: Math.floor(this.game.display.h / 2 - h / 2), w: 160, h };
  }

  // ---- actions ----

  private exportSave(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-save-${date}.json`, exportSave(this.game.state));
    noteBackup();
    this.game.toasts.show(t("Save exported"));
  }

  private exportOld(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-old-save-${date}.json`, exportUnreadable(this.game.saves.unreadable ?? ""));
    this.close();
    this.game.toasts.show(t("Save exported"));
  }

  private exportStats(): void {
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`tidemend-stats-${date}.csv`, this.game.stats.toCsv(), "text/csv");
    this.game.toasts.show(t("Stats exported"));
  }

  private async clearStats(): Promise<void> {
    if (!this.clearArmed) {
      this.clearArmed = true;
      this.layout();
      return;
    }
    await this.game.stats.clear();
    this.show("stats");
    this.game.toasts.show(t("Stats cleared"));
  }

  private async importSave(): Promise<void> {
    const text = await pickTextFile();
    if (text === null) return;
    try {
      const s = importSave(text);
      this.open();
      this.picked = s;
      this.show("confirmImport");
    } catch (e) {
      this.game.toasts.show(e instanceof Error ? t(e.message) : t("Import failed"));
    }
  }

  private async loadPicked(): Promise<void> {
    const s = this.picked;
    if (!s) return;
    this.close();
    await this.game.replaceState(s);
    noteBackup();
    this.game.toasts.show(t("Save imported"));
  }

  private unlockAll(): void {
    this.close();
    this.game.unlockAll();
    this.game.toasts.show(t("Everything is unlocked"));
  }

  /** Play the trade at the stage picked: at once if it is open, else from the next visit on. */
  private setStage(): void {
    const id = this.stageTrade;
    const stage = this.stagePick;
    this.close();
    if (!setLevel(this.game.state, buildingOf(id), stage)) return;
    this.game.save();
    if (this.game.trade === id) this.game.openTrade(id, this.game.tideTrade === id);
    this.game.toasts.show(t("Puzzles at stage {stage} now", { stage }));
  }

  private async reset(): Promise<void> {
    this.close();
    await this.game.replaceState(newGameState());
    forgetBackup();
    this.game.toasts.show(t("A fresh start"));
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
    const notice = this.notice();
    if (this.page === "menu" || this.page === "settings") {
      const r = this.listRect();
      drawPaper(g, r.x, r.y, r.w, r.h);
      const title = this.page === "menu" ? t("Menu") : t("Settings");
      g.text(title, g.w / 2, r.y + 4, "b", { align: "center" });
      // Rules either side of the title, leaving it a little room.
      const cx = Math.floor(g.w / 2);
      const gap = Math.max(12, Math.ceil(textWidth(title) / 2) + 4);
      drawRule(g, r.x + 10, r.y + 7, cx - gap - r.x - 10);
      drawRule(g, cx + gap, r.y + 7, r.x + r.w - cx - gap - 10);
      if (this.page === "menu") g.text(backupLabel(), cx, r.y + r.h - LINE_H - 3, "8", { align: "center" });
    } else if (notice) {
      const r = this.noticeBox(notice);
      drawPaper(g, Math.floor(g.w / 2) - 76, r.y, 152, r.h);
      this.noticeLines(notice).forEach((l, i) => g.text(l, g.w / 2, r.y + 6 + i * LINE_H, "a", { align: "center" }));
    } else if (this.page === "stage") {
      const r = this.stageRect();
      drawPaper(g, r.x, r.y, r.w, r.h);
      const cx = Math.floor(g.w / 2);
      g.text(t(TRADES.find((d) => d.id === this.stageTrade)?.name ?? this.stageTrade), cx, r.y + 6, "b", { align: "center" });
      const lines = this.stageLines();
      lines.forEach((l, i) => g.text(l, cx, r.y + 18 + i * LINE_H, "a", { align: "center" }));
      const y = r.y + STAGE_PICK_Y + lines.length * LINE_H;
      g.text(t("Play puzzles of stage:"), cx, y - 12, "b", { align: "center" });
      this.stageNote().forEach((l, i) => g.text(l, cx, y + 18 + i * LINE_H, "8", { align: "center" }));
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
    if (this.wide()) return this.drawStatsWide(g);
    const r = this.statsRect();
    drawPaper(g, r.x, r.y, r.w, r.h);
    g.text(t("Play stats"), g.w / 2, r.y + 6, "b", { align: "center" });
    const since = new Date(this.game.stats.data.since).toISOString().slice(0, 10);
    g.text(t("Since {date}", { date: since }), g.w / 2, r.y + 16, "8", { align: "center" });
    const left = r.x + 8;
    const timeX = r.x + r.w - 40;
    const rateX = r.x + r.w - 8;
    let y = r.y + 29;
    g.text(t("Trade"), left, y, "8");
    g.text(t("Active"), timeX, y, "8", { align: "right" });
    g.text("/min", rateX, y, "8", { align: "right" });
    y += 11;
    const rows = this.statsRows();
    if (rows.length === 0) g.text(t("Nothing played yet"), left, y, "a");
    const all: TradeTotals = { ms: 0, openMs: 0, payouts: 0, base: {}, got: {} };
    for (const { name, tot } of rows) {
      g.text(t(name), left, y, "a");
      g.text(playTime(tot.ms), timeX, y, "a", { align: "right" });
      g.text(rate(perMinute(tot)), rateX, y, "b", { align: "right" });
      all.ms += tot.ms;
      addBundle(all.got, tot.got);
      y += LINE_H;
    }
    y = r.y + 29 + 11 + Math.max(1, rows.length) * LINE_H + 1;
    g.rect(left, y, r.w - 16, 1, "8");
    y += 3;
    g.text(t("All"), left, y, "a");
    g.text(playTime(all.ms), timeX, y, "a", { align: "right" });
    g.text(rate(perMinute(all)), rateX, y, "b", { align: "right" });
    wrapText(t("/min: resources earned per minute of active play."), r.w - 16).forEach((l, i) =>
      g.text(l, left, y + 12 + i * LINE_H, "8"));
  }

  /** The stats on a screen on its side: the title and buttons in a row, the trades in two columns, the note beside the total. */
  private drawStatsWide(g: Gfx): void {
    const r = this.statsRect();
    drawPaper(g, r.x, r.y, r.w, r.h);
    const left = r.x + 8;
    const title = t("Play stats");
    g.text(title, left, r.y + 6, "b");
    const since = new Date(this.game.stats.data.since).toISOString().slice(0, 10);
    g.text(t("Since {date}", { date: since }), left + textWidth(title) + 6, r.y + 6, "8");
    const col = this.statsCol();
    const rows = this.statsRows();
    const per = Math.max(1, Math.ceil(rows.length / 2));
    // A trade's line in the column `c`, `y` down.
    const line = (c: number, y: number, name: string, time: string, rateText: string, color: "a" | "8" = "a") => {
      const x = left + c * (col + STATS_GAP);
      g.text(name, x, y, color);
      g.text(time, x + col - 32, y, color, { align: "right" });
      g.text(rateText, x + col, y, color === "a" ? "b" : color, { align: "right" });
    };
    for (let c = 0; c < (rows.length > per ? 2 : 1); c++) line(c, r.y + 22, t("Trade"), t("Active"), "/min", "8");
    if (rows.length === 0) g.text(t("Nothing played yet"), left, r.y + STATS_TOP, "a");
    const all: TradeTotals = { ms: 0, openMs: 0, payouts: 0, base: {}, got: {} };
    rows.forEach(({ name, tot }, i) => {
      line(Math.floor(i / per), r.y + STATS_TOP + (i % per) * LINE_H, t(name), playTime(tot.ms), rate(perMinute(tot)));
      all.ms += tot.ms;
      addBundle(all.got, tot.got);
    });
    const y = r.y + STATS_TOP + per * LINE_H + 1;
    g.rect(left, y, r.w - 16, 1, "8");
    line(0, y + 3, t("All"), playTime(all.ms), rate(perMinute(all)));
    this.statsNote(col).forEach((l, i) => g.text(l, left + col + STATS_GAP, y + 3 + i * LINE_H, "8"));
  }
}

/** The gap between the two columns of the menu's list, and of the stats, on a screen on its side. */
const LIST_GAP = 6;
const STATS_GAP = 12;
/** On its side, where the stats' first trade stands below the page's top. */
const STATS_TOP = 33;

/** The stage page's row of stages, below its top and its lines. */
const STAGE_PICK_Y = 34;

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
