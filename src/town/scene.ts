// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town hub. Shows the map, which brightens from grey to colourful as
 * buildings are restored, the resource bar and building details. Restored
 * buildings are upgraded here too (core/stages.ts): a tap opens the trade,
 * or the building's sheet when an upgrade can be paid; a long press always
 * opens the sheet.
 */

/** Seconds a press on a restored building takes to open its sheet instead of the trade. */
const LONG_PRESS = 0.45;
import { lower, msg, t, tn } from "../engine/i18n";
import { Critters } from "../art/critters";
import { PORTRAIT_H, PORTRAIT_W, drawPortrait } from "../art/portraits";
import { getCharacter, keeperOf } from "../core/characters";
import { MAX_HEARTS, askText, canGive, giveFavour, offerFavour, type OpenTrade } from "../core/favours";
import { GIFT_IDEAS, giftOpen, useGift } from "../core/gift";
import { BUILDINGS, getBuilding, type BuildingDef } from "../core/buildings";
import { bundleText, canAfford, entries, spend } from "../core/economy";
import type { Game } from "../core/game";
import { RESOURCE_IDS, RESOURCES } from "../core/resources";
import { STAGES, levelOf, nextUpgrade, stageOf, upgrade } from "../core/stages";
import { collected, getKeepsake, pickUp, washUp } from "../core/beach";
import { decorOpen } from "../core/decor";
import { hasAnimal } from "../core/animals";
import { MASTERY_TIERS, masteryAt, tierOf } from "../core/mastery";
import { todayKey } from "../core/days";
import { tideOn, tideOpen } from "../core/tide";
import { seasonOf } from "../core/seasons";
import { snowCap } from "./seasonArt";
import { getSeasonChoice, getTimeChoice, getWeatherChoice, shownSeason, shownWeather } from "./look";
import { WeatherFx } from "./weather";
import { Harbour, traderCalls } from "./harbour";
import { cargoReady, cratesWaiting, hasWork, stillNeeded, takeCargo, today, worksUnlocked, type Finished } from "../core/works";
import { audio } from "../engine/audio";
import { LOGICAL_W, isLandscape, type Point } from "../engine/display";
import { LINE_H, shortCount, textWidth, upTo, wrapText } from "../engine/font";
import { CalmClock, chance, pickOne, rand } from "../engine/fx";
import { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import type { Scene } from "../engine/scene";
import { glow } from "../engine/shade";
import { Layer } from "../engine/layer";
import { Button, ButtonGroup, drawPaper, drawSunk } from "../engine/ui";
import { type DialogBox, dialogBox, dialogFoot, dialogLines, drawDialog, idleFace } from "../menu/dialog";
import { menuButton, drawBar, drawWell } from "../trades/topbar";
import { getTrade } from "../trades/registry";
import { PLACEMENTS, TOWN_NAME, TownFrame, footprint, maxCam, registerTownArt, townFrame, type Placement } from "./layout";
import { BoardSheet } from "./board";
import type { Ground } from "./animal";
import { decorBlock, decorBox, drawDecor, drawDecorLight, drawDecorShadow, getSpot, spotAt, spotFoot, standing, type Standing } from "./decor";
import { DecorSheet, HEADER_H } from "./decorSheet";
import { cardButton, drawFinds, drawKeepsakeCard, findAt, findBox, giftText } from "./beachFinds";
import { buildingSprite, glowsOf } from "./buildingArt";
import { depthOf } from "./depth";
import { STEM_W, pierTop, stemX } from "./dressing";
import { Pets } from "./pets";
import { Wildlife } from "./wildlife";
import { daylightAt, hourNow, type Daylight } from "./daylight";
import { heavensAt, type Heavens } from "./sky";
import { Scenery, SHORE_Y, TREES } from "./scenery";
import { BOARD, SHIP, WorksArt, workSpot, worksBlocks, type Prop } from "./works";

type Modal =
  | { kind: "none" }
  | { kind: "intro" }
  | { kind: "building"; id: string }
  | { kind: "board" }
  | { kind: "decor" }
  | { kind: "letter" }
  | { kind: "finished"; f: Finished }
  | { kind: "keepsake"; id: string; hint: string | null }
  | { kind: "story"; keeper: string; hearts: number; text: string };

/** Where a restored building's sheet starts its text, right of the keeper. */
const SHEET_TEXT_X = PORTRAIT_W + 12;
/** Height of the sheet a building opens at the bottom of the screen. */
const SHEET_H = 136;
/** Height a band on the sheet adds, for a keeper's favour or the tide puzzle. */
const BAND_H = 18;

/** The night laid over the town: a clear deep blue, so the dark keeps its colours. */
const NIGHT = "#141c48";

/** The buildings back to front, by the row their walls stand on. */
const BY_DEPTH = [...PLACEMENTS].sort((a, b) => a.y + a.art.h - (b.y + b.art.h));

const INTRO = msg("Welcome to {town}! Our old trades have gone quiet, but the cove still has a kind heart. Old Hobb's Workshop is open, and I've put a little aside to mend one more building: whichever you like. Tap one to see its puzzle. What you earn mends the rest. There is no rush.");

const LETTER = msg("The cove is waking up! The neighbours have pinned bigger plans to the notice board by the Workshop. Each one needs a bit of everything, so bring what you can, a little at a time. Short of something? Traders at the board swap goods, at a price.");

/**
 * How the town bar's counters are spaced, roomiest first: icon to number,
 * counter to counter, whether the digits are the compact ones, and 123K told as .1M. The bar
 * takes the first that fits all eight.
 */
const HEADER_LOOKS: readonly { icon: number; gap: number; small: boolean; tight?: boolean }[] = [
  { icon: 9, gap: 3, small: false },
  { icon: 8, gap: 2, small: false },
  { icon: 9, gap: 2, small: true },
  { icon: 8, gap: 1, small: true },
  { icon: 8, gap: 1, small: true, tight: true },
];

export class TownScene implements Scene {
  private ui = new ButtonGroup();
  private modal: Modal = { kind: "none" };
  private time = 0;
  /** Background animation (the bobbing signs) steps on the calm clock, see engine/fx.ts. Steady: the town keeps moving whatever the motion setting. */
  private calm = new CalmClock(true);
  /** Fits the 180x320 map to the screen; map coordinates go through `f.y` and `f.ox`. */
  private f: TownFrame;
  private scenery: Scenery;
  private downOn: string | null = null;
  /** Where the current press started, to tell a tap from a drag. */
  private downAt: Point | null = null;
  /** On a screen shorter than the town: the camera where the press started, and whether the press is scrolling it. */
  private camFrom = 0;
  private scrolling = false;
  /** How long the current press on a building has been held, for a long press. */
  private held = 0;
  /** The press opened a sheet by being held: its release must not close it again. */
  private longPressed = false;
  /** Animals that answer a tap on the scenery (art/critters.ts). */
  private critters = new Critters(() => ({ left: -this.f.ox, right: this.f.w - this.f.ox }));
  /** The dog and cats going about the town (pets.ts). */
  private pets = new Pets(() => ({ left: -this.f.ox, right: this.f.w - this.f.ox }), () => this.walkway());
  /** The wild animals that come and go (wildlife.ts). */
  private wildlife = new Wildlife(() => ({ left: -this.f.ox, right: this.f.w - this.f.ox }), () => this.walkway());
  /** The animals' ground, cached by the frame and what stands where (see walkway). */
  private walk: { key: string; ground: Ground } | null = null;
  /** Brief brightening of the screen when a building is restored. */
  private flash = 0;
  private unsubscribe: (() => void)[] = [];
  private works = new WorksArt();
  /** The works' still parts (breakwater, lamp posts, fountain basin). */
  private worksLayer = new Layer();
  private board: BoardSheet;
  /** Decorating the town: the spots and the tray of decorations (decorSheet.ts). */
  private decor: DecorSheet;
  /** Seconds until a queued modal (the works letter, a finished work) shows. */
  private queued: { modal: Modal; t: number } | null = null;
  /** Seconds of festival fireworks left. */
  private fireworks = 0;
  /** Time of day from the clock or the menu (daylight.ts), checked once a second. */
  private light: Daylight = daylightAt(hourNow());
  /** Where the sun and the moon are, and the moon's phase (sky.ts); checked with the light. */
  private heavens: Heavens = heavensAt(hourNow());
  private lightCheck = 1;
  /** Rain, fog and storms over the town (weather.ts), from the forecast or the menu. */
  private weather: WeatherFx;
  /** The fishing boats, the Saturday trader and the little sailboat (harbour.ts). */
  private harbour: Harbour;
  /** The menu's time and season choices (look.ts) as last seen: a change shows at once. */
  private look = "";

  constructor(private game: Game) {
    registerTownArt();
    const { w, h } = game.display;
    this.f = townFrame(w, h);
    this.centreCam();
    this.scenery = new Scenery(this.f);
    this.weather = new WeatherFx(this.f, (near) => audio.thunder(near));
    this.harbour = new Harbour(this.f);
    this.scenery.weather = this.weather;
    this.scenery.has = (id) => this.has(id);
    this.board = new BoardSheet(game, () => this.layout(), () => this.setModal({ kind: "none" }), (f) => this.finish(f));
    this.decor = new DecorSheet(game, () => this.layout(), () => this.setModal({ kind: "none" }), (spot) => this.decorPutUp(spot));
  }

  enter(): void {
    this.newDay();
    this.checkWeather(true);
    if (!this.game.state.seenIntro) this.modal = { kind: "intro" };
    else if (this.lettersDue()) this.modal = { kind: "letter" };
    this.layout();
    this.unsubscribe = [this.game.display.onResize(() => this.layout())];
  }

  exit(): void {
    // The trades are indoors: no rain on the roof in there.
    audio.setWeather(0, 0);
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
  }

  // ---- state helpers ----

  /** Bring in what a new day brings: the tide's finds. Checked on entering and once a second. */
  private newDay(): void {
    const day = todayKey();
    this.scenery.season = shownSeason(day);
    const d = this.game.state.daily;
    let changed = washUp(d.beach, day, seasonOf) > 0;
    const open = this.openTrades();
    if (offerFavour(d.favours, day, open)) changed = true;
    const trades = open.map((t) => getBuilding(t.building).unlocksTrade!);
    if (tideOn(d.tide, day, trades)) changed = true;
    if (changed) this.game.save();
  }

  /** The trades that can be played, as favours see them. */
  private openTrades(): OpenTrade[] {
    const out: OpenTrade[] = [];
    for (const b of BUILDINGS) {
      const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
      if (!trade || !this.isRestored(b.id)) continue;
      out.push({ building: b.id, produces: trade.produces, stage: stageOf(this.game.state, b.id) });
    }
    return out;
  }

  /** The keeper of building `id` has a favour open. */
  private favourAt(id: string): boolean {
    const f = this.game.state.daily.favours.open;
    return !!f && keeperOf(id)?.id === f.keeper && this.isRestored(id);
  }

  /** The favour open at building `id` can be done now. */
  private favourReady(id: string): boolean {
    return this.favourAt(id) && canGive(this.game.state.daily.favours, this.game.state.resources);
  }

  /** Today's tide puzzle is at building `id`, solved or not. */
  private tideAt(id: string): boolean {
    const t = this.game.state.daily.tide;
    return !!t.trade && t.day === todayKey() && getBuilding(id).unlocksTrade === t.trade && this.isRestored(id);
  }

  /** Today's tide puzzle at building `id` is still to be played. */
  private tideReady(id: string): boolean {
    return this.tideAt(id) && tideOpen(this.game.state.daily.tide, todayKey(), this.game.state.daily.tide.trade);
  }

  /** Bands the building's sheet shows over its upgrades: a favour, the tide puzzle, the trade's mastery. */
  private bands(id: string): ("favour" | "tide" | "mastery")[] {
    const out: ("favour" | "tide" | "mastery")[] = [];
    if (this.favourAt(id)) out.push("favour");
    if (this.tideAt(id)) out.push("tide");
    const trade = getBuilding(id).unlocksTrade;
    if (this.isRestored(id) && trade && getTrade(trade)) out.push("mastery");
    return out;
  }

  /** Something at the building wants a word: a tap opens its sheet rather than the trade. */
  private calls(id: string): boolean {
    return this.upgradable(id) || this.favourReady(id) || this.tideReady(id);
  }

  /** Animal `id` has come to the town (core/animals.ts). */
  private has(id: string): boolean {
    return hasAnimal(this.game.state, id);
  }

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

  private lettersDue(): boolean {
    return worksUnlocked(this.game.state) && !this.game.state.works.seenLetter;
  }

  private worksOpen(): boolean {
    return worksUnlocked(this.game.state);
  }

  /** The board wants attention: unread news, or the current project can be paid off now. */
  private boardCalls(): boolean {
    const st = this.game.state;
    if (!st.works.seenLetter) return true;
    return RESOURCE_IDS.every((id) => st.resources[id] >= stillNeeded(st.works, id));
  }

  /** The building can be mended now: paid for, or while Auntie Marrow's gift waits, one of those she points out. */
  private mendable(b: BuildingDef): boolean {
    if (giftOpen(this.game.state)) return GIFT_IDEAS.includes(b.id);
    return !this.isRestored(b.id) && b.recipes.some((r) => canAfford(this.game.state.resources, r));
  }

  /** The building is restored and its next upgrade can be paid now. */
  private upgradable(id: string): boolean {
    return nextUpgrade(this.game.state, id).some((r) => canAfford(this.game.state.resources, r));
  }

  /** The sprite a building is drawn with: its stage's, or derelict. */
  private sprite(id: string): string {
    return buildingSprite(id, stageOf(this.game.state, id));
  }

  // ---- layout & modals ----

  private setModal(m: Modal): void {
    const was = this.modal;
    this.modal = m;
    // A building's sheet opened on a screen shorter than the town: the camera finds the building.
    if (m.kind === "building" && (was.kind !== "building" || was.id !== m.id)) this.camOn(m.id);
    this.layout();
  }

  /** On a screen shorter than the town, scroll the building `id` into the middle of what the header leaves. */
  private camOn(id: string): void {
    const p = PLACEMENTS.find((q) => q.id === id);
    if (!p) return;
    const f = this.f;
    f.camY = this.clampCam(Math.round(f.y(p.y) + p.art.h / 2 - (HEADER_H + f.screenH) / 2));
  }

  private layout(): void {
    const { w, h } = this.game.display;
    if (w !== this.f.w || h !== this.f.screenH) {
      this.f = townFrame(w, h);
      this.centreCam();
      this.scenery.resize(this.f);
      this.weather.resize(this.f);
      this.harbour.resize(this.f);
    }
    this.ui.clear();
    const m = this.modal;
    // The resource row fills the header's width, so the button is a little shorter than in the trades.
    // Not over the board where it fills a screen on its side (its Close button is in its column),
    // nor under a building's panel over the header on the right (it has its own X).
    const covered = isLandscape(w, h) && (m.kind === "board" || (m.kind === "building" && this.sheetY() === 0 && this.sheetBox().x > 0));
    if (!covered) this.ui.add(menuButton(this.game, 1, 11));
    if (m.kind === "none" && decorOpen(this.game.state)) {
      const label = t("Decorate");
      const bw = textWidth(label) + 8;
      this.ui.add(new Button(w - 34 - bw, 1, bw, 11, label, () => {
        this.decor.open();
        this.setModal({ kind: "decor" });
      }, { style: "quiet" }));
    }
    if (m.kind === "intro") {
      this.ui.add(new Button(w / 2 - 32, dialogFoot(this.letterBox()), 64, 15, t("Let's begin"), () => {
        this.game.state.seenIntro = true;
        this.game.save();
        this.setModal({ kind: "none" });
      }, { style: "primary" }));
    } else if (m.kind === "building") {
      this.layoutBuilding(getBuilding(m.id));
    } else if (m.kind === "board") {
      this.board.layout(this.ui);
    } else if (m.kind === "decor") {
      this.decor.layout(this.ui, this.f);
    } else if (m.kind === "letter") {
      this.ui.add(new Button(w / 2 - 36, dialogFoot(this.letterBox()), 72, 15, t("To the board"), () => {
        this.game.state.works.seenLetter = true;
        this.game.save();
        this.board.tab = "works";
        this.setModal({ kind: "board" });
      }, { style: "primary" }));
    } else if (m.kind === "finished") {
      this.ui.add(new Button(w / 2 - 20, h / 2 + 34, 40, 13, t("Lovely"), () => this.setModal({ kind: "none" }), { style: "primary" }));
    } else if (m.kind === "story") {
      this.ui.add(new Button(w / 2 - 20, dialogFoot(this.storyBox(m.text)), 40, 15, t("Lovely"), () => this.setModal({ kind: "none" }), { style: "primary" }));
    } else if (m.kind === "keepsake") {
      const b = cardButton(w, h, getKeepsake(m.id)!, m.hint);
      this.ui.add(new Button(b.x, b.y, 40, 13, t("Lovely"), () => this.setModal({ kind: "none" }), { style: "primary" }));
    }
  }

  /** Auntie Marrow's letters, in the dialog box. */
  private letterText(): string {
    return this.modal.kind === "intro" ? t(INTRO, { town: TOWN_NAME }) : t(LETTER);
  }

  private storyBox(text: string): DialogBox {
    const { w, h } = this.game.display;
    return dialogBox(w, h, dialogLines(t(text), w, h).length);
  }

  private letterBox(): DialogBox {
    const { w, h } = this.game.display;
    return dialogBox(w, h, dialogLines(this.letterText(), w, h).length);
  }

  /** Height of the open building's sheet: taller by a band for a favour. */
  private sheetH(): number {
    const m = this.modal;
    return SHEET_H + (m.kind === "building" ? this.bands(m.id).length * BAND_H : 0);
  }

  private sheetY(): number {
    const { w, h } = this.game.display;
    // On its side: a panel down from the header, or where it needs the room from the top, over the header.
    if (isLandscape(w, h)) return h - this.sheetH() >= HEADER_H ? HEADER_H : 0;
    return h - this.sheetH();
  }

  /**
   * The building sheet's left edge and width: the screen's, upright; on a
   * screen on its side a panel as wide as the upright sheet, on the side
   * away from the building, so it shows beside it.
   */
  private sheetBox(): { x: number; w: number } {
    const { w, h } = this.game.display;
    const m = this.modal;
    if (!isLandscape(w, h) || m.kind !== "building") return { x: 0, w };
    const p = PLACEMENTS.find((q) => q.id === m.id);
    const right = p ? this.f.ox + p.x + p.art.w / 2 > w / 2 : false;
    return { x: right ? 0 : w - LOGICAL_W, w: LOGICAL_W };
  }

  /** Is the screen point `p` on the open building's sheet? */
  private onSheet(p: Point): boolean {
    const s = this.sheetBox();
    return p.y >= this.sheetY() && p.x >= s.x && p.x < s.x + s.w;
  }

  private layoutBuilding(b: BuildingDef): void {
    // Laid out across the sheet's box: its right edge where upright the screen's is.
    const s = this.sheetBox();
    const w = s.x + s.w;
    const y = this.sheetY();
    this.ui.add(new Button(w - 16, y + 4, 12, 11, "X", () => this.setModal({ kind: "none" }), { style: "plain" }));
    if (this.isRestored(b.id)) {
      const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
      if (trade) {
        // The stage pips are a button: which stage the puzzles are played at.
        this.ui.add(new Button(w - 55, y + 13, 37, 11, "", () => this.game.menu.openStage(trade.id), {
          icon: (g, x, iy) => this.drawStagePips(g, x - 10, iy + 1, stageOf(this.game.state, b.id), levelOf(this.game.state, b.id)),
        }));
        // Wide enough for the longest trade's name (German's "Gezeitenmühle öffnen").
        const label = t("Open {trade}", { trade: t(trade.name) });
        const bw = Math.max(90, textWidth(label) + 8);
        this.ui.add(new Button(Math.round(s.x + s.w / 2 - bw / 2), y + this.sheetH() - 23, bw, 15, label, () => this.game.openTrade(trade.id), { style: "primary" }));
      }
      const bands = this.bands(b.id);
      bands.forEach((band, i) => {
        const at = y + 54 + i * BAND_H;
        if (band === "favour") {
          this.ui.add(new Button(w - 46, at, 42, 13, t("Give"), () => this.giveFavour(b), { style: "primary", enabled: this.favourReady(b.id) }));
        } else if (band === "tide" && this.tideReady(b.id)) {
          this.ui.add(new Button(w - 46, at, 42, 13, t("Play"), () => this.game.openTrade(b.unlocksTrade!, true), { style: "primary" }));
        }
      });
      const by = y + bands.length * BAND_H;
      nextUpgrade(this.game.state, b.id).forEach((r, i) => {
        this.ui.add(new Button(w - 46, by + 69 + i * 17, 42, 13, t("Upgrade"), () => this.upgrade(b, i), { style: "primary", enabled: canAfford(this.game.state.resources, r) }));
      });
      return;
    }
    if (giftOpen(this.game.state)) {
      this.ui.add(new Button(w - 42, y + 61, 36, 13, t("Mend"), () => this.mendWithGift(b), { style: "primary" }));
      return;
    }
    b.recipes.forEach((r, i) => {
      this.ui.add(new Button(w - 42, y + 61 + i * 18, 36, 13, t("Mend"), () => this.restore(b, i), { style: "primary", enabled: canAfford(this.game.state.resources, r) }));
    });
  }

  // ---- actions ----

  private restore(b: BuildingDef, recipe: number): void {
    const cost = b.recipes[recipe];
    if (!cost || this.isRestored(b.id) || !spend(this.game.state.resources, cost)) return;
    this.game.state.restored.push(b.id);
    this.game.state.stages[b.id] = 1;
    this.mended(b);
  }

  /** Mend the first building with Auntie Marrow's gift. */
  private mendWithGift(b: BuildingDef): void {
    if (useGift(this.game.state, b.id)) this.mended(b);
  }

  /** Building `b` has just been mended: save, celebrate and tell what it opens. */
  private mended(b: BuildingDef): void {
    this.game.save();
    this.celebrate(b.id);
    audio.sfx("restore");
    this.game.toasts.show(t("{name} restored!", { name: t(b.name) }));
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (trade) this.game.toasts.show(t("New trade: {trade}", { trade: t(trade.name) }));
    this.setModal({ kind: "building", id: b.id });
    if (this.lettersDue()) this.queued = { modal: { kind: "letter" }, t: 2 };
  }

  private upgrade(b: BuildingDef, recipe: number): void {
    const stage = upgrade(this.game.state, b.id, recipe);
    if (!stage) return;
    this.game.save();
    this.celebrate(b.id);
    audio.sfx("restore");
    this.game.toasts.show(t("{name}: stage {stage}!", { name: t(b.name), stage }));
    // Not where the player has picked an easier stage: the puzzles stay as they were.
    if (levelOf(this.game.state, b.id) === stage) this.game.toasts.show(t("Harder puzzles, bigger pay"));
    this.setModal({ kind: "building", id: b.id });
  }

  /** What stands in town now, with the decoration being tried while decorating. */
  private standing(): Standing[] {
    return standing(this.game.state.decor.placed, this.modal.kind === "decor" ? this.decor.preview() : null);
  }

  /**
   * The ground the animals walk on: the frame's rows, with the decorations
   * put up (not one being tried) and the Cove Works on land to walk round, as
   * they do the buildings; what lies in the water to swim round, the same as
   * the boats steer round (harbour.ts); and the screen's edges to go round
   * out of sight.
   */
  private walkway(): Ground {
    const f = this.f;
    const placed = this.game.state.decor.placed;
    const works = this.game.state.works.done;
    const key = `${f.key} ${Object.entries(placed).join(" ")} ${works} ${this.harbour.stillVersion}`;
    if (this.walk?.key !== key) {
      const blocks = Object.entries(placed).flatMap(([spot, id]) => {
        const s = getSpot(spot);
        return s ? [decorBlock(s, id)] : [];
      });
      blocks.push(...worksBlocks(this.game.state.works).land);
      const water = this.harbour.stillBlocks();
      const edges = { left: -f.ox, right: f.w - f.ox };
      this.walk = { key, ground: { ground: (y) => f.ground(y), unground: (sy) => f.unground(sy), blocks, water, edges } };
    }
    return this.walk.ground;
  }

  /** A decoration was just put up in `spot`. */
  private decorPutUp(spot: string): void {
    const s = getSpot(spot);
    const id = this.game.state.decor.placed[spot];
    if (!s || !id) return;
    const b = decorBox(this.f, s, id);
    const fx = this.scenery.fx;
    fx.burst(b.x + b.w / 2, b.y + b.h / 2, 16, 45, { g: 60, drag: 0.15, life: 0.9 }, ["g", "k", "p", "6"]);
    fx.burst(b.x + b.w / 2, b.y + b.h / 2, 8, 30, { life: 0.7, twinkle: true, drag: 0.1 }, ["6", "f"]);
  }

  /** A tap on a decoration standing in `spot`: a little answer from it. */
  private tapDecor(spot: string): void {
    const s = getSpot(spot);
    const id = this.game.state.decor.placed[spot];
    if (!s || !id) return;
    const b = decorBox(this.f, s, id);
    if (id === "birdtable" && this.has("songbirds")) return this.critters.play("bird", b.x + b.w / 2, b.y + 7);
    if (id === "bellframe") audio.sfx("ping", 4);
    else audio.sfx("tick");
    this.scenery.fx.burst(b.x + b.w / 2, b.y + b.h / 3, 6, 25, { life: 0.6, twinkle: true, drag: 0.15 }, ["6", "f", "g"]);
  }

  /** A Cove Work or festival was just paid off. */
  private finish(f: Finished): void {
    this.setModal({ kind: "none" });
    audio.sfx("restore");
    this.flash = 0.25;
    const fx = this.scenery.fx;
    if (f.kind === "work") {
      this.game.toasts.show(t("{name} built!", { name: t(f.work.name) }));
      const p = workSpot(f.work.id);
      fx.burst(p.x, this.f.y(p.y), 28, 70, { g: 90, drag: 0.15, life: 1.4, size: 2 }, ["g", "k", "5", "p", "6", "h"]);
      fx.burst(p.x, this.f.y(p.y), 14, 40, { life: 0.9, twinkle: true, drag: 0.1 }, ["6", "f"]);
    } else {
      this.game.toasts.show(t("Cove Festival {n}!", { n: f.n }));
      this.fireworks = 5;
    }
    this.queued = { modal: { kind: "finished", f }, t: 1.6 };
  }

  private unloadCargo(): void {
    const n = cratesWaiting(this.game.state.works, today());
    const got = takeCargo(this.game.state, today());
    if (!got) {
      this.game.toasts.show(t("Next crate tomorrow"));
      return;
    }
    this.game.save();
    audio.sfx("reward");
    this.game.toasts.show(tn(n, "The Tidemend brought a crate!", "The Tidemend brought {n} crates!"));
    const x = SHIP.x + 21;
    const y = this.f.y(SHIP.y) - 4;
    this.scenery.fx.burst(x, y, 22, 60, { g: 90, drag: 0.15, life: 1.2, size: 2 }, ["g", "d", "6", "f"]);
  }

  /** Do the favour asked at building `b`. */
  private giveFavour(b: BuildingDef): void {
    const got = giveFavour(this.game.state.daily.favours, this.game.state.resources, todayKey());
    if (!got) return;
    this.game.save();
    audio.sfx("reward");
    const keeper = getCharacter(got.favour.keeper);
    this.game.toasts.show(t("{name}: Thank you!", { name: t(keeper.name) }));
    this.game.toasts.show(t("{pay}, and a heart", { pay: bundleText(got.favour.pay) }));
    const p = PLACEMENTS.find((p) => p.id === b.id);
    if (p) {
      const fx = this.scenery.fx;
      fx.burst(p.x + p.art.w / 2, this.f.y(p.y) + p.art.h / 2, 16, 40, { life: 1, twinkle: true, drag: 0.15 }, ["k", "i", "6"]);
    }
    if (got.story) this.setModal({ kind: "story", keeper: keeper.id, hearts: got.hearts, text: got.story });
    else this.setModal({ kind: "building", id: b.id });
  }

  /** Pick up the find at spot `x` from the sand. */
  private pickUpFind(x: number): void {
    const beach = this.game.state.daily.beach;
    const find = beach.finds.find((f) => f.x === x);
    const got = pickUp(beach, x);
    if (!find || !got) return;
    const k = got.keepsake;
    this.game.gift(k.gift);
    const b = findBox(this.f, find);
    const fx = this.scenery.fx;
    fx.burst(b.x + 3, b.y + 3, 8 + 6 * k.rarity, 30, { life: 0.8, twinkle: true, drag: 0.2 }, ["6", "f", "g"]);
    if (got.first) {
      audio.sfx("reward");
      const hint = collected(beach) === 1 ? msg("The tide brings more every day.") : null;
      this.setModal({ kind: "keepsake", id: k.id, hint });
    } else {
      audio.sfx(k.rarity ? "ping" : "pick", k.rarity * 2);
    }
    this.game.toasts.show(giftText(k));
  }

  private celebrate(id: string): void {
    const p = PLACEMENTS.find((p) => p.id === id);
    if (!p) return;
    const cx = p.x + p.art.w / 2;
    const cy = this.f.y(p.y) + p.art.h / 2;
    const fx = this.scenery.fx;
    fx.burst(cx, cy, 28, 70, { g: 90, drag: 0.15, life: 1.4, size: 2 }, ["g", "k", "5", "p", "6", "h"]);
    fx.burst(cx, cy, 14, 40, { life: 0.9, twinkle: true, drag: 0.1 }, ["6", "f"]);
    this.flash = 0.25;
  }

  // ---- input ----

  private onBoard(p: Point): boolean {
    const y = this.f.y(BOARD.y);
    return this.worksOpen() && p.x >= BOARD.x - 2 && p.x < BOARD.x + BOARD.w + 2 && p.y >= y - 4 && p.y < y + BOARD.h + 2;
  }

  private onShip(p: Point): boolean {
    const y = this.f.y(SHIP.y);
    return hasWork(this.game.state.works, "ship") && p.x >= SHIP.x && p.x < SHIP.x + SHIP.w && p.y >= y - 10 && p.y < y + SHIP.h;
  }

  private placementAt(p: Point): Placement | null {
    for (let i = PLACEMENTS.length - 1; i >= 0; i--) {
      const pl = PLACEMENTS[i]!;
      const dy = this.f.y(pl.y) - pl.y;
      for (const r of footprint(pl)) if (p.x >= r.x - 2 && p.x < r.x + r.w + 2 && p.y >= r.y + dy - 2 && p.y < r.y + dy + r.h + 2) return pl;
    }
    return null;
  }

  /** The spot of the decoration standing under map point `m`, or null. */
  private decorAt(m: Point): string | null {
    const s = spotAt(this.f, m.x, m.y);
    return s && this.game.state.decor.placed[s.id] ? s.id : null;
  }

  /** A screen point in map coordinates. */
  private onMap(p: Point): Point {
    return { x: p.x - this.f.ox, y: p.y + this.f.camY };
  }

  /**
   * On a screen shorter than the town: the camera on the town's middle, the
   * middle row of buildings halfway down what the header leaves.
   */
  private centreCam(): void {
    const f = this.f;
    f.camY = this.clampCam(Math.round(f.y(140) - (HEADER_H + f.screenH) / 2));
  }

  private clampCam(y: number): number {
    return Math.max(0, Math.min(maxCam(this.f), y));
  }

  /** Can a drag or the wheel scroll the town now: it doesn't fit, and nothing but the decorating tray is open. */
  private canScroll(p: Point): boolean {
    const m = this.modal.kind;
    return maxCam(this.f) > 0 && (m === "none" || (m === "decor" && !this.decor.covers(this.f, p)));
  }

  pointerDown(p: Point): void {
    this.downAt = null;
    this.downOn = null;
    if (this.modal.kind === "board") this.board.pointerDown(p);
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.camFrom = this.f.camY;
    this.scrolling = false;
    this.held = 0;
    this.longPressed = false;
    const m = this.onMap(p);
    const find = findAt(this.f, this.game.state.daily.beach.finds, m);
    this.downOn = this.modal.kind !== "none" ? null
      : find ? `@find:${find.x}`
      : this.onBoard(m) ? "@board"
      : this.onShip(m) ? "@ship"
      : this.decorAt(m) ? `@decor:${this.decorAt(m)}`
      : this.pets.at(m.x, m.y, this.f) ? "@pet"
      : this.wildlife.at(m.x, m.y, this.f) ? "@wild"
      : this.placementAt(m)?.id ?? null;
  }

  pointerMove(p: Point): void {
    // Dragging the logbook scrolls it, and taps nothing.
    if (this.modal.kind === "board" && this.board.pointerMove(p)) return this.ui.cancel();
    this.ui.move(p);
    // A drag is no long press.
    const d = this.downAt;
    if (d && (Math.abs(p.x - d.x) > 6 || Math.abs(p.y - d.y) > 6)) this.held = -Infinity;
    // Dragging up or down scrolls a town taller than the screen.
    if (d && (this.scrolling || Math.abs(p.y - d.y) > 6) && this.canScroll(d)) {
      if (!this.scrolling) this.ui.cancel();
      this.scrolling = true;
      this.f.camY = this.clampCam(Math.round(this.camFrom - (p.y - d.y)));
    }
  }

  pointerUp(p: Point): void {
    // The press ends here: a building left in downOn would go on counting towards a long press.
    const downOn = this.downOn;
    this.downOn = null;
    if (this.longPressed || this.scrolling) {
      this.longPressed = false;
      this.scrolling = false;
      this.ui.cancel();
      return;
    }
    if (this.modal.kind === "board" && this.board.pointerUp()) return this.ui.cancel();
    if (this.ui.up(p)) return;
    const m = this.modal;
    if (m.kind === "decor") {
      if (this.decor.covers(this.f, p) || p.y < 26) return;
      const at = this.onMap(p);
      return this.decor.tapMap(spotAt(this.f, at.x, at.y)?.id ?? null);
    }
    if ((m.kind === "building" && !this.onSheet(p)) || (m.kind === "board" && this.board.outside(p))) {
      this.setModal({ kind: "none" });
      return;
    }
    if (m.kind !== "none") return;
    p = this.onMap(p);
    if (downOn === "@board" && this.onBoard(p)) {
      // The logbook is the board's first page, unless the current work can be paid off now.
      this.board.tab = this.boardCalls() ? "works" : "logbook";
      if (this.lettersDue()) return this.setModal({ kind: "letter" });
      return this.setModal({ kind: "board" });
    }
    if (downOn === "@ship" && this.onShip(p)) return this.unloadCargo();
    if (downOn?.startsWith("@decor:")) {
      const spot = downOn.slice(7);
      if (this.decorAt(p) === spot) this.tapDecor(spot);
      return;
    }
    if (downOn?.startsWith("@find:")) {
      const x = Number(downOn.slice(6));
      if (findAt(this.f, this.game.state.daily.beach.finds, p)?.x === x) this.pickUpFind(x);
      return;
    }
    if (downOn === "@pet") {
      this.pets.tap(p.x, p.y, this.f);
      return;
    }
    if (downOn === "@wild") {
      this.wildlife.tap(p.x, p.y, this.f);
      return;
    }
    const pl = this.placementAt(p);
    if (!pl && downOn === null) return this.tapScenery(p);
    if (!pl || pl.id !== downOn) return;
    const b = getBuilding(pl.id);
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (this.isRestored(b.id) && trade && !this.calls(b.id)) this.game.openTrade(trade.id);
    else this.setModal({ kind: "building", id: b.id });
  }

  wheel(p: Point, dy: number): void {
    if (this.modal.kind === "board" && p.y >= this.board.top()) this.board.wheel(dy);
    else if (this.canScroll(p)) this.f.camY = this.clampCam(Math.round(this.f.camY + dy));
  }

  pointerCancel(): void {
    this.board.pointerUp();
    this.ui.cancel();
    this.longPressed = false;
    this.scrolling = false;
    this.downOn = null;
    this.downAt = null;
  }

  /** A tap on open scenery (map point `m`): something lives there, once it has come (core/animals.ts). */
  private tapScenery(m: Point): void {
    const d = this.downAt;
    if (!d || Math.abs(d.x - this.f.ox - m.x) > 6 || Math.abs(d.y + this.f.camY - m.y) > 6) return;
    const f = this.f;
    const shore = f.y(SHORE_Y);
    const c = this.critters;
    if (m.y < 27) return;
    if (m.y >= shore + 3) {
      // Fish dart about the shallows; out in the bay a dolphin leaps.
      const kind = m.y < shore + 16 ? "shoal" : "dolphin";
      return this.has(kind) ? c.play(kind === "shoal" ? "fish" : "dolphin", m.x, m.y) : this.stir(m, ["5", "6"]);
    }
    if (m.y >= shore - 10) return this.has("crabs") ? c.play("crab", m.x, Math.min(m.y, shore - 3)) : this.stir(m, ["e", "d"]);
    if (m.y < f.y(46)) return this.has("gulls") ? c.play("gull", m.x, m.y) : undefined;
    for (const t of TREES) {
      if (Math.abs(m.x - t.x) <= t.r + 3 && m.y >= f.y(t.y) - t.r - 3 && m.y <= f.y(t.y) + t.r + 4) {
        return this.has("songbirds") ? c.play("bird", t.x, f.y(t.y) - 1) : this.stir(m, ["o", "p"]);
      }
    }
    if (this.isRestored("croft") && this.has("sheep") && this.scenery.flock.tap(m.x, m.y, f)) return;
    // The meadow: a hare, or in the lively town now and then a butterfly.
    const hares = this.has("hares");
    if (this.has("butterflies") && (!hares || (this.stage() >= 1 && chance(0.25)))) return c.play("butterfly", m.x, m.y);
    if (hares) return c.play("hare", m.x, m.y);
    this.stir(m, ["o", "p"]);
  }

  /** Nothing has come to live there yet: the grass, sand or water just stirs. */
  private stir(m: Point, colors: PaletteKey[]): void {
    this.scenery.fx.burst(m.x, m.y, 4, 14, { g: 30, drag: 0.3, life: 0.4 }, colors);
  }

  /** Follow the forecast (or the menu's pick) for the hour, and let the rain and wind be heard. */
  private checkWeather(now: boolean): void {
    const season = this.scenery.season;
    this.weather.set(shownWeather(todayKey(), hourNow(), season), season, now);
    audio.setWeather(this.weather.rain, this.weather.wind);
  }

  // ---- frame ----

  update(dt: number): void {
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    this.flash = Math.max(0, this.flash - dt);
    const look = `${getTimeChoice()}:${getSeasonChoice()}:${getWeatherChoice()}`;
    const changed = look !== this.look;
    if (changed) {
      this.look = look;
      this.lightCheck = 0;
    }
    if ((this.lightCheck -= dt) <= 0) {
      this.lightCheck = 1;
      this.light = daylightAt(hourNow());
      this.heavens = heavensAt(hourNow());
      // The season shows behind the menu too, while newDay waits for the modal.
      this.scenery.season = shownSeason(todayKey());
      // A weather picked in the menu shows at once; the forecast's comes on slowly.
      this.checkWeather(changed);
      if (this.modal.kind === "none") this.newDay();
    }
    this.weather.step(dt);
    // The sheep walk round the decorations and the works too.
    this.scenery.flock.blocks = this.walkway().blocks ?? [];
    this.scenery.update(dt, this.stage(), (id) => this.isRestored(id));
    this.critters.update(dt);
    // A long press on a restored building opens its sheet, with the stages and upgrades.
    const on = this.downOn;
    if (on && !on.startsWith("@") && this.modal.kind === "none" && this.isRestored(on) && (this.held += dt) >= LONG_PRESS) {
      this.downOn = null;
      this.longPressed = true;
      audio.sfx("tick");
      this.setModal({ kind: "building", id: on });
    }
    if (calmStep > 0) this.works.step(calmStep, this.time);
    if (calmStep > 0) this.pets.step(calmStep, {
      restored: (id) => this.isRestored(id), stage: this.stage(), night: this.light.night, wet: this.weather.sheltering,
      flock: this.isRestored("croft") && this.has("sheep") ? this.scenery.flock : undefined, has: (id) => this.has(id),
    });
    this.pets.update(dt);
    if (calmStep > 0) {
      this.harbour.step(calmStep, {
        hour: hourNow(), pier: this.isRestored("harbor"), stage: this.stage(), storm: this.weather.weather === "storm",
        market: traderCalls(todayKey(), this.game.state.works.festivals), water: worksBlocks(this.game.state.works).water,
      });
    }
    if (calmStep > 0) this.wildlife.step(calmStep, { stage: this.stage(), night: this.light.night, season: this.scenery.season, wet: this.weather.sheltering, has: (id) => this.has(id) });
    this.wildlife.update(dt);
    if (this.queued && (this.queued.t -= dt) <= 0) {
      const busy = this.modal.kind !== "none" && this.modal.kind !== "building";
      if (!busy) this.setModal(this.queued.modal);
      if (!busy) this.queued = null;
    }
    if (this.fireworks > 0) {
      this.fireworks -= dt;
      if (chance(dt * 3)) {
        const x = rand(20, this.f.w - 20) - this.f.ox;
        const y = this.f.y(rand(20, 70));
        const k = pickOne<["g", "k", "5"] | ["q", "l", "6"] | ["h", "f", "p"]>([["g", "k", "5"], ["q", "l", "6"], ["h", "f", "p"]]);
        this.scenery.fx.burst(x, y, 24, 50, { g: 30, drag: 0.4, life: 1.2, twinkle: true }, [...k, "6"]);
        audio.sfx("ping", Math.floor(rand(0, 5)));
      }
    }
  }

  draw(screen: Gfx): void {
    const stage = this.stage();
    const f = this.f;
    const w = this.game.state.works;
    // The town draws on its map, which on a short screen is taller than it and scrolled by the camera.
    const g = f.h === screen.h ? screen : new Gfx(screen.ctx, screen.w, f.h);
    if (g !== screen) {
      screen.ctx.save();
      screen.ctx.translate(0, -f.camY);
    }
    g.content(f.ox, () => {
      this.scenery.drawBack(g, stage, (id) => this.isRestored(id), this.light.sky, this.heavens, this.light.night);
      this.worksLayer.draw(g, `${f.key}:${w.done}`, (lg) => this.works.paintStatic(lg, f, w));
      this.works.drawBack(g, f, this.time, w);
      drawFinds(g, f, this.game.state.daily.beach.finds, this.time);
      const front = this.drawBuildings(g);
      this.harbour.drawRows(g, front, Infinity);
      this.scenery.drawFront(g);
      this.works.drawFront(g, f, this.time, w);
      // Critters in front of every building; the rest went in between them.
      this.pets.drawRows(g, f, front, Infinity);
      this.wildlife.drawRows(g, f, front, Infinity);
      this.critters.drawRows(g, front, Infinity);
      this.pets.fx.draw(g);
      this.wildlife.fx.draw(g);
      this.critters.fx.draw(g);
      this.weather.drawAir(g);
    });
    this.drawNight(g);
    if (this.modal.kind === "decor") g.content(f.ox, () => this.decor.drawSpots(g, f, this.time));
    if (g !== screen) screen.ctx.restore();
    this.drawOnScreen(screen);
  }

  /** What stays put on the screen over the town: the weather's flash, the vignette, the header and any sheet. */
  private drawOnScreen(g: Gfx): void {
    this.weather.drawFlash(g);
    this.scenery.drawVignette(g);
    if (this.flash > 0) g.rectA(0, 0, g.w, g.h, "6", this.flash);
    this.drawHeader(g);
    this.drawModal(g);
    this.ui.draw(g);
  }

  /**
   * Evening and night: a warm wash at sunrise and sunset, a deep blue shade
   * after dark, and then everything that shines through it: windows and door
   * lamps of restored buildings, street lamps, the moon and the lighthouse.
   */
  private drawNight(g: Gfx): void {
    const { night, warm } = this.light;
    if (warm > 0) g.rectA(0, 0, g.w, g.h, "h", 0.12 * warm);
    if (night > 0) g.fill(0, 0, g.w, g.h, NIGHT, 0.52 * night);
    const f = this.f;
    g.content(f.ox, () => {
      if (night > 0) {
        for (const p of PLACEMENTS) {
          const name = this.sprite(p.id);
          const glows = this.isRestored(p.id) ? glowsOf(name) : undefined;
          if (!glows) continue;
          const y = f.y(p.y) - depthOf(p.art).y;
          for (const r of glows) {
            glow(g, p.x + r.x + r.w / 2, y + r.y + r.h / 2, r.w / 2 + 7, r.h / 2 + 6, "g", 0.5 * night);
          }
          // The light falls out of the door onto the ground before it.
          if (p.art.style === "house" || p.art.style === "forge") glow(g, p.x + p.art.w / 2, this.f.y(p.y) + p.art.h, 12, 4, "g", 0.75 * night);
          g.sprite(`${name}_lit`, p.x, y, { alpha: night });
        }
      }
      this.works.drawLights(g, f, this.time, this.game.state.works, night);
      for (const d of this.standing()) drawDecorLight(g, f, d, night);
      this.scenery.drawLights(g, night, (id) => this.isRestored(id), (x, y) => this.works.covers(f, this.game.state.works, x, y));
      this.wildlife.drawNight(g, f, night);
      this.harbour.drawLights(g, night);
      this.drawSigns(g);
    });
  }

  private drawBoard(g: Gfx): void {
    if (!this.worksOpen()) return;
    const y = this.f.y(BOARD.y);
    g.rectA(BOARD.x + 3, y + BOARD.h, BOARD.w - 2, 1, "0", 0.25);
    g.rectA(BOARD.x + BOARD.w, y + 2, 1, 8, "0", 0.2);
  }

  /** The critters whose feet stand on screen rows `from` <= y < `to`, and the boats whose keels lie there. */
  private critterRows(g: Gfx, from: number, to: number): void {
    this.harbour.drawRows(g, from, to);
    this.pets.drawRows(g, this.f, from, to);
    this.wildlife.drawRows(g, this.f, from, to);
    this.critters.drawRows(g, from, to);
  }

  /**
   * Draws the buildings back to front, each critter standing behind one drawn
   * just before it, so a hare hopping past a house goes behind it, and a boat
   * sailing past the sandbar behind that. Returns the row from which on
   * critters and boats are in front of them all.
   */
  private drawBuildings(g: Gfx): number {
    this.drawBoard(g);
    // Shadows first, so none falls across a neighbour's wall.
    for (const p of PLACEMENTS) {
      const y = this.f.y(p.y);
      const name = this.sprite(p.id);
      if (p.art.style === "pier") {
        // The pier shades the water under its deck.
        g.sprite(name, p.x + 1, y + 4, { variant: "shadow", alpha: 0.3 });
        continue;
      }
      if (p.art.style === "flats" || p.art.style === "mill" || p.art.style === "moorings" || p.art.style === "cargo") {
        // Out in the bay: the sandbar, the mill on its stilts, the pontoon or the cargo dock darkens the water round its foot.
        g.sprite(name, p.x + 2, y + 2, { variant: "shadow", alpha: 0.25 });
        continue;
      }
      g.sprite(`${name}_shadow`, p.x, y - depthOf(p.art).y, { alpha: 0.4 });
      g.rectA(p.x + 1, y + p.art.h, p.art.w - 1, 1, "0", 0.2);
    }
    const decor = this.standing();
    for (const d of decor) drawDecorShadow(g, this.f, d);
    let row = -Infinity;
    // The board, the decorations, the ship and the lamps stand among them too, so a critter or a boat behind one goes behind it.
    const boardY = this.f.y(BOARD.y);
    const w = this.game.state.works;
    const props: Prop[] = this.works.props(g, this.f, this.time, w, cargoReady(w, today()));
    if (this.worksOpen()) props.push({ base: boardY + BOARD.h, draw: () => g.sprite("cw_board", BOARD.x, boardY) });
    const winter = this.scenery.season === "winter";
    for (const d of decor) props.push({ base: spotFoot(this.f, d.spot) + 1, draw: () => drawDecor(g, this.f, d, winter) });
    props.sort((a, b) => a.base - b.base);
    let next = 0;
    /** Draw the props standing before row `base`, each after the critters behind it. */
    const propsBefore = (base: number) => {
      for (; next < props.length && props[next]!.base < base; next++) {
        const pr = props[next]!;
        this.critterRows(g, row, pr.base);
        row = Math.max(row, pr.base);
        pr.draw();
      }
    };
    for (const p of BY_DEPTH) {
      const y = this.f.y(p.y);
      const base = y + p.art.h;
      propsBefore(base);
      this.critterRows(g, row, base);
      row = Math.max(row, base);
      const restored = this.isRestored(p.id);
      g.sprite(this.sprite(p.id), p.x, y - depthOf(p.art).y);
      if (this.scenery.season === "winter" && p.art.style !== "flats") g.sprite(snowCap(this.sprite(p.id)), p.x, y - depthOf(p.art).y);
      if (p.art.style === "pier" && restored) {
        const bob = Math.round(Math.sin(this.time * 1.6));
        // The dinghy tied at the end of the stem, or else off the end of the deck.
        if (p.art.style === "pier" && p.art.stem) g.sprite("town_dinghy", p.x + stemX(p.art) + STEM_W + 1, y + p.art.h - 15 + bob, { center: false });
        else g.sprite("town_dinghy", p.x + p.art.w + 4, y + pierTop(p.art) + 2 + bob, { center: false });
      }
    }
    propsBefore(Infinity);
    return row;
  }

  /** Signs over the buildings: "!" when one can be mended, the trade's icon once it is. Over the night shade, so they stay readable. */
  private drawSigns(g: Gfx): void {
    if (this.worksOpen() && this.boardCalls()) {
      const y = this.f.y(BOARD.y);
      const bob = Math.round(Math.sin(this.time * 1.6));
      const bx = BOARD.x + BOARD.w / 2;
      g.rectA(bx - 2, y - 2 + bob, 8, 1, "0", 0.25);
      g.panel(bx - 4, y - 12 + bob, 9, 10, "g", "a", "f");
      g.text("!", bx - 1, y - 10 + bob, "a");
    }
    for (const p of BY_DEPTH) {
      const y = this.f.y(p.y);
      const restored = this.isRestored(p.id);
      const b = getBuilding(p.id);
      // Signs bob slowly, a pixel at most.
      const bob = Math.round(Math.sin(this.time * 1.6));
      const bx = p.x + p.art.w / 2;
      if (this.mendable(b)) {
        g.rectA(bx - 2, y - 2 + bob, 8, 1, "0", 0.25);
        g.panel(bx - 4, y - 12 + bob, 9, 10, "g", "a", "f");
        g.text("!", bx - 1, y - 10 + bob, "a");
      } else if (restored && b.unlocksTrade && getTrade(b.unlocksTrade)) {
        g.rectA(bx - 4, y - 2 + bob, 12, 1, "0", 0.25);
        g.panel(bx - 6, y - 14 + bob, 13, 12, "f", "a");
        g.sprite(getTrade(b.unlocksTrade)!.icon, bx, y - 8 + bob, { center: true, scale: 1 });
        // A gold ribbon pinned to the sign of a trade mastered.
        if (tierOf(this.game.state, b.unlocksTrade) >= MASTERY_TIERS) g.sprite("ribbon", bx + 5, y - 7 + bob);
        if (this.upgradable(b.id)) this.drawUpgradeBadge(g, bx + 4, y - 18 + bob);
        if (this.favourAt(b.id)) this.drawFavourBadge(g, bx - 12, y - 18 + bob, this.favourReady(b.id));
        if (this.tideReady(b.id)) this.drawTideBadge(g, bx - (this.favourAt(b.id) ? 22 : 12), y - 18 + bob);
      }
    }
  }

  /** A small green badge with an up arrow: this building can be upgraded now. */
  private drawUpgradeBadge(g: Gfx, x: number, y: number): void {
    g.panel(x, y, 8, 8, "o", "0", "p");
    g.rect(x + 3, y + 2, 2, 5, "6");
    g.rect(x + 2, y + 3, 4, 1, "6");
    g.rect(x + 1, y + 4, 1, 1, "6");
    g.rect(x + 6, y + 4, 1, 1, "6");
  }

  /** A small wave: today's tide puzzle waits here. */
  private drawTideBadge(g: Gfx, x: number, y: number): void {
    g.panel(x, y, 10, 8, "5", "0", "6");
    g.sprite("tide_wave", x + 2, y + 2);
  }

  /** A small heart: the keeper asks a favour; bright once it can be done. */
  private drawFavourBadge(g: Gfx, x: number, y: number, ready: boolean): void {
    g.panel(x, y, 9, 8, ready ? "f" : "s", "0", ready ? "6" : undefined);
    g.sprite(ready ? "heart" : "heart_empty", x + 2, y + 2);
  }

  /** The trade's mastery on its building's sheet: a ribbon per milestone, and the puzzles to the next. */
  private drawMasteryBand(g: Gfx, trade: string, y: number): void {
    const done = this.game.state.mastery[trade] ?? 0;
    const tier = tierOf(this.game.state, trade);
    drawSunk(g, 4, y, g.w - 8, 13);
    const label = t("Mastery");
    g.text(label, 7, y + 3, "b");
    const rx = 7 + textWidth(label) + 4;
    for (let i = 0; i < MASTERY_TIERS; i++) g.sprite(i < tier ? "ribbon" : "ribbon_empty", rx + i * 7, y + 3);
    const at = masteryAt(trade);
    const text = tier >= MASTERY_TIERS ? t("Mastered") : t("{done} of {need} puzzles", { done, need: at[tier]! });
    g.text(text, g.w - 8, y + 3, tier >= MASTERY_TIERS ? "n" : "a", { align: "right" });
  }

  /** Stage pips: filled up to the building's stage, hollow above the one its puzzles are played at. */
  private drawStagePips(g: Gfx, x: number, y: number, stage: number, level: number): void {
    for (let i = 0; i < STAGES; i++) {
      g.rect(x + i * 6, y, 5, 5, "a");
      g.rect(x + i * 6 + 1, y + 1, 3, 3, i < stage ? "g" : "d");
      if (i < stage) g.rect(x + i * 6 + 1, y + 1, 1, 1, "f");
      if (i < stage && i >= level) g.rect(x + i * 6 + 1, y + 1, 3, 3, "6");
    }
  }

  private drawHeader(g: Gfx): void {
    drawBar(g, HEADER_H);
    drawWell(g, 1, 13, g.w - 2, 11);
    g.text(TOWN_NAME, 4, 3, "g");
    // Spread over the whole width: 22 px apart on the 180 px design. A long
    // count pushes the counters after it along, and if that runs off the
    // right edge they close up from there, so icons and numbers never touch.
    // When eight counts can't all fit (three digits each on a phone already),
    // the counters close up a pixel, then print their digits in the compact numerals, then shorten them further.
    const textsOf = (tight?: boolean) => RESOURCE_IDS.map((id) => shortCount(this.game.state.resources[id], tight));
    const look = HEADER_LOOKS.find((l) => textsOf(l.tight).reduce((s, x) => s + l.icon + textWidth(x, l.small) + l.gap, -l.gap) <= g.w - 5)
      ?? HEADER_LOOKS[HEADER_LOOKS.length - 1]!;
    const texts = textsOf(look.tight);
    const step = Math.floor((g.w - 4) / RESOURCE_IDS.length);
    const widths = texts.map((x) => look.icon + textWidth(x, look.small));
    const xs = RESOURCE_IDS.map((_, i) => 3 + i * step);
    for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i]!, xs[i - 1]! + widths[i - 1]! + look.gap);
    const last = xs.length - 1;
    xs[last] = Math.min(xs[last]!, g.w - 2 - widths[last]!);
    for (let i = last - 1; i >= 0; i--) xs[i] = Math.min(xs[i]!, xs[i + 1]! - widths[i]! - look.gap);
    RESOURCE_IDS.forEach((id, i) => {
      g.sprite(RESOURCES[id].icon, xs[i]!, 15);
      // The compact numerals are two rows shorter: a row lower, they sit in the middle of the icon.
      g.text(texts[i]!, xs[i]! + look.icon, look.small ? 16 : 15, "6", { small: look.small });
    });
  }

  private drawModal(g: Gfx): void {
    const m = this.modal;
    if (m.kind === "none") return;
    if (m.kind === "building") {
      const s = this.sheetBox();
      if (s.w === g.w) return this.drawBuildingSheet(g, getBuilding(m.id));
      // A panel: the sheet drawn as on a screen its own width, its shadow falling on the town.
      g.rectA(s.x ? s.x - 3 : s.w, this.sheetY(), 3, g.h, "0", 0.25);
      return g.clip(s.x, 0, s.w, g.h, () => {
        g.ctx.save();
        g.ctx.translate(s.x, 0);
        this.drawBuildingSheet(new Gfx(g.ctx, s.w, g.h), getBuilding(m.id));
        g.ctx.restore();
      });
    }
    if (m.kind === "board") return this.board.draw(g);
    if (m.kind === "decor") return this.decor.draw(g, this.f);
    if (m.kind === "keepsake") return drawKeepsakeCard(g, getKeepsake(m.id)!, m.hint);
    if (m.kind === "story") {
      g.dim(0.5);
      const c = getCharacter(m.keeper);
      const box = this.storyBox(m.text);
      drawDialog(g, box, { id: c.id, frame: idleFace(this.time), title: t(c.name), sub: t(c.role) }, dialogLines(t(m.text), g.w, this.game.display.h));
      drawHearts(g, box.x + box.w - 7 - MAX_HEARTS * 7, box.y + 39, m.hearts);
      return;
    }
    g.dim(0.5);
    if (m.kind === "intro" || m.kind === "letter") {
      const who = { id: "marrow", frame: idleFace(this.time), title: t("A letter"), sub: t("from Auntie Marrow") };
      drawDialog(g, this.letterBox(), who, dialogLines(this.letterText(), g.w, this.game.display.h));
    } else if (m.kind === "finished") {
      const f = m.f;
      const title = f.kind === "work" ? t("{name} built!", { name: t(f.work.name) }) : t("Cove Festival {n}!", { n: f.n });
      const body = f.kind === "work"
        ? t("Perk: {perk}", { perk: t(f.work.perk) })
        : t("The whole cove danced on the lanes until late. The next festival will be grander still.");
      const lines = wrapText(body, 132);
      const ph = lines.length * LINE_H + 44;
      const py = Math.floor(g.h / 2 + 46 - ph);
      const px = Math.floor(g.w / 2) - 74;
      drawPaper(g, px, py, 148, ph);
      g.text(title, g.w / 2, py + 6, "b", { align: "center" });
      lines.forEach((l, i) => g.text(l, px + 8, py + 20 + i * LINE_H, "a"));
    }
  }

  private drawBuildingSheet(g: Gfx, b: BuildingDef): void {
    const y = this.sheetY();
    g.rect(0, y - 1, g.w, 1, "0");
    g.panel(0, y, g.w, g.h - y + 2, "f", "a");
    const restored = this.isRestored(b.id);
    g.text(t(b.name), restored && keeperOf(b.id) ? SHEET_TEXT_X : 6, y + 5, "b");
    if (restored) return this.drawStageSheet(g, b, y);
    g.text(t("Needs mending"), 6, y + 15, "8");
    upTo(wrapText(t(b.blurb), g.w - 12), 2).forEach((l, i) => g.text(l, 6, y + 27 + i * LINE_H, "a"));
    const gift = giftOpen(this.game.state);
    g.text(gift ? t("Auntie Marrow's gift:") : t("Mend with any one of:"), 6, y + 50, "b");
    if (gift) {
      drawSunk(g, 4, y + 61, g.w - 50, 13);
      g.text(t("Your first mend is free"), 7, y + 64, "n");
      upTo(wrapText(t("Pick the puzzle you like best. The others can follow later."), g.w - 12), 2).forEach((l, i) => g.text(l, 6, y + 80 + i * LINE_H, "a"));
    } else b.recipes.forEach((r, i) => {
      let x = 6;
      const ry = y + 64 + i * 18;
      drawSunk(g, 4, ry - 3, g.w - 50, 13);
      for (const [id, n] of entries(r)) {
        const have = this.game.state.resources[id];
        g.sprite(RESOURCES[id].icon, x, ry);
        const s = `${Math.min(have, 99)}/${n}`;
        g.text(s, x + 9, ry, have >= n ? "n" : "i");
        x += 9 + (textWidth(s) + 1) + 5;
      }
    });
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    if (trade) g.text(t("Opens: {trade} ({kind})", { trade: t(trade.name), kind: t(trade.kind) }), 6, g.h - 13, "3");
  }

  /** A restored building: its stage, and the ways to pay for the next one. */
  private drawStageSheet(g: Gfx, b: BuildingDef, y: number): void {
    const stage = stageOf(this.game.state, b.id);
    // The keeper looks out of the sheet's corner, and has a word about the place.
    const keeper = keeperOf(b.id);
    const tx = keeper ? SHEET_TEXT_X : 6;
    if (keeper) {
      g.shadow(5, y + 4, PORTRAIT_W + 2, PORTRAIT_H + 2, 0.2);
      drawPortrait(g, keeper.id, 6, y + 5);
    }
    g.text(t("Stage {stage} of {stages}", { stage, stages: STAGES }), tx, y + 15, "o");
    const favour = this.favourAt(b.id) ? this.game.state.daily.favours.open : null;
    const words = keeper ? `${t(keeper.name)}: ${favour ? askText(favour) : t(b.restoredText)}` : t(b.restoredText);
    // Hearts of friendship, once there is any to show, left of the close button.
    const hearts = keeper ? this.game.state.daily.favours.hearts[keeper.id] ?? 0 : 0;
    if (hearts > 0 || favour) drawHearts(g, g.w - 19 - MAX_HEARTS * 7, y + 6, hearts);
    // A row higher than the stage line's descenders reach, so a third line's stay off the band under it.
    upTo(wrapText(words, g.w - tx - 6), 3).forEach((l, i) => g.text(l, tx, y + 25 + i * LINE_H, "a"));
    const masteryRow = this.bands(b.id).indexOf("mastery");
    if (masteryRow >= 0) this.drawMasteryBand(g, b.unlocksTrade!, y + 54 + masteryRow * BAND_H);
    const tideRow = this.bands(b.id).indexOf("tide");
    if (tideRow >= 0) {
      const ty = y + 54 + tideRow * BAND_H;
      const solved = !this.tideReady(b.id);
      drawSunk(g, 4, ty, solved ? g.w - 8 : g.w - 54, 13, "5");
      g.sprite("tide_wave", 7, ty + 5);
      g.text(solved ? t("Tide puzzle solved. More tomorrow.") : t("Tide puzzle: pays double"), 16, ty + 3, solved ? "3" : "1");
    }
    if (favour) {
      const wallet = this.game.state.resources;
      let x = 6;
      g.sprite(RESOURCES[favour.want].icon, x, y + 57);
      const want = shortCount(favour.n);
      g.text(want, x + 9, y + 57, wallet[favour.want] >= favour.n ? "n" : "i");
      x += 9 + textWidth(want) + 5;
      g.text(">", x, y + 57, "b");
      x += 8;
      for (const [id, n] of entries(favour.pay)) {
        g.sprite(RESOURCES[id].icon, x, y + 57);
        g.text(shortCount(n), x + 9, y + 57, "a");
        x += 9 + textWidth(shortCount(n)) + 5;
      }
      g.sprite("heart", x, y + 58);
    }
    y += this.bands(b.id).length * BAND_H;
    const trade = b.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    const next = nextUpgrade(this.game.state, b.id);
    if (!next.length) {
      g.text(t("Fully upgraded"), g.w / 2, y + 62, "o", { align: "center" });
      if (trade) g.text(t("The hardest {kind} puzzles", { kind: lower(trade.kind) }), g.w / 2, y + 75, "b", { align: "center" });
      g.text(t("and the best pay in the cove"), g.w / 2, y + 85, "b", { align: "center" });
      return;
    }
    g.text(t("Upgrade: harder puzzles, more pay"), 6, y + 58, "b");
    next.forEach((r, i) => {
      let x = 6;
      const ry = y + 72 + i * 17;
      drawSunk(g, 4, ry - 3, g.w - 54, 13);
      for (const [id, n] of entries(r)) {
        const s = shortCount(n);
        g.sprite(RESOURCES[id].icon, x, ry);
        g.text(s, x + 9, ry, this.game.state.resources[id] >= n ? "n" : "i");
        x += 9 + (textWidth(s) + 1) + 5;
      }
    });
  }
}

/** `n` hearts of friendship out of MAX_HEARTS, from (x, y), 7 px apart. */
function drawHearts(g: Gfx, x: number, y: number, n: number): void {
  for (let i = 0; i < MAX_HEARTS; i++) g.sprite(i < n ? "heart" : "heart_empty", x + i * 7, y);
}
