// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A trade's introduction, told by the keeper of its building
 * (core/characters.ts) in a dialog box (menu/dialog.ts). It plays the first
 * time a trade is opened and can be heard again from the "?" in the top bar (trades/topbar.ts).
 *
 * Like the menu, the guide is drawn over whatever scene is showing and takes
 * all input while open; the scene underneath keeps running. Text types out
 * while the keeper talks; a tap on the box shows the rest of the page at
 * once, or turns to the next. With motion off, pages show whole and the
 * keeper keeps still.
 *
 * A trade with a lesson (trades/lesson.ts) is taught live instead: see
 * menu/lessons.ts, which sits between the guide and the scenes.
 *
 * Keepers also have a word now and then outside the introductions (a
 * trade's mastery, see core/mastery.ts): `tell` queues it, to be told a
 * moment later over whatever is showing then.
 */
import { t } from "../engine/i18n";
import { hostOf, type Character } from "../core/characters";
import type { Game } from "../core/game";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { CalmClock } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PointerHandler } from "../engine/input";
import { getMotion } from "../engine/motion";
import { Button, ButtonGroup } from "../engine/ui";
import { getTrade } from "../trades/registry";
import { Lessons } from "./lessons";
import { PAD, dialogBox, dialogFoot, dialogFootMid, dialogLines, drawDialog, idleFace } from "./dialog";

/** Letters typed per second. */
const TYPE_RATE = 55;
/** Mouth movements per second while typing. */
const TALK_RATE = 7;

/** A word from a keeper, waiting its turn (see Guide.tell). */
interface Note {
  host: Character;
  pages: readonly string[];
  /** Seconds left before it is told. */
  wait: number;
}

/** The key a note is told under: never counted as an introduction heard. */
const NOTE = "@note";

export class Guide implements PointerHandler {
  /** The key of the introduction being told (see `story`), or null while closed. */
  private trade: string | null = null;
  private host: Character | null = null;
  private pages: readonly string[] = [];
  private page = 0;
  /** Letters of the page typed so far. */
  private typed = 0;
  private talk = 0;
  private calm = new CalmClock();
  private ui = new ButtonGroup();
  private unsubscribe: (() => void)[] = [];
  /** A press on the box (not a button) turns the page when it is let go. */
  private pressedBox = false;
  /** Words from keepers still to be told, first first. */
  private notes: Note[] = [];

  /** The trades' live tutorials, under the guide's dialog. */
  readonly lessons: Lessons;
  /** Gets the input while the guide is closed: the lesson, if one runs, and then the scenes. */
  private scenes: PointerHandler;

  constructor(private game: Game, scenes: PointerHandler) {
    this.lessons = new Lessons(game, scenes);
    this.scenes = this.lessons;
  }

  get isOpen(): boolean {
    return this.trade !== null;
  }

  /**
   * The pages to tell for a trade, and the key they count as heard under:
   * the intro of the part on show (see TradeDef.topics, Game.tradeTopic) or
   * else the trade's own.
   */
  private story(tradeId: string): { key: string; pages: readonly string[] } | null {
    const trade = getTrade(tradeId);
    const topic = this.game.trade === tradeId ? this.game.tradeTopic : null;
    const part = topic ? trade?.topics?.[topic] : undefined;
    if (part?.length) return { key: `${tradeId}:${topic}`, pages: part };
    return trade?.intro?.length ? { key: tradeId, pages: trade.intro } : null;
  }

  /** The lesson of the trade (of the part on show), if it has one. */
  private lesson(tradeId: string) {
    return Lessons.of(tradeId, this.game.trade === tradeId ? this.game.tradeTopic : null);
  }

  /** The trade has an introduction to tell. */
  has(tradeId: string): boolean {
    return (!!this.story(tradeId) || !!this.lesson(tradeId)) && !!hostOf(tradeId);
  }

  /** Teach the trade (the part on show, if it has its own): live, if it has a lesson, else told in pages. */
  open(tradeId: string): void {
    const lesson = this.lesson(tradeId);
    if (lesson) {
      const topic = this.game.trade === tradeId ? this.game.tradeTopic : null;
      this.close(false);
      this.lessons.start(tradeId, topic ? `${tradeId}:${topic}` : tradeId, lesson);
      return;
    }
    const story = this.story(tradeId);
    const host = hostOf(tradeId);
    if (!story || !host) return;
    this.scenes.pointerCancel();
    this.trade = story.key;
    this.host = host;
    this.pages = story.pages.map((p) => t(p));
    this.unsubscribe = [this.game.display.onResize(() => this.layout())];
    this.turnTo(0);
  }

  /** Play the introduction once, the first time the trade (or the part of it on show) is opened. */
  openFirstTime(tradeId: string): void {
    const topic = this.game.trade === tradeId ? this.game.tradeTopic : null;
    const key = this.lesson(tradeId) ? (topic ? `${tradeId}:${topic}` : tradeId) : this.story(tradeId)?.key;
    if (key && !this.game.state.seenGuides.includes(key)) this.open(tradeId);
  }

  /**
   * Have keeper `host` tell `pages` (already translated) in `wait` seconds,
   * once nothing else is open; notes queued together are told one after another.
   */
  tell(host: Character, pages: readonly string[], wait = 0): void {
    this.notes.push({ host, pages, wait });
  }

  /** Something is still to be typed out or told: keep the frame loop awake for it. */
  get animating(): boolean {
    return this.notes.length > 0 || (this.isOpen && !this.done) || this.lessons.animating;
  }

  private tellNext(): void {
    const n = this.notes.shift()!;
    this.scenes.pointerCancel();
    this.trade = NOTE;
    this.host = n.host;
    this.pages = n.pages;
    this.unsubscribe = [this.game.display.onResize(() => this.layout())];
    this.turnTo(0);
  }

  /** Put the guide away; `seen` counts the introduction as heard. */
  close(seen = true): void {
    if (!this.trade) return;
    if (seen && this.trade !== NOTE && !this.game.state.seenGuides.includes(this.trade)) {
      this.game.state.seenGuides.push(this.trade);
      this.game.save();
    }
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.trade = null;
    this.host = null;
    this.ui.clear();
  }

  private turnTo(page: number): void {
    this.page = page;
    this.typed = getMotion() === "off" ? Infinity : 0;
    this.talk = 0;
    this.layout();
  }

  private next(): void {
    audio.sfx("tap");
    if (this.page + 1 < this.pages.length) this.turnTo(this.page + 1);
    else this.close();
  }

  private back(): void {
    audio.sfx("tap");
    if (this.page > 0) this.turnTo(this.page - 1);
  }

  /** The current page is typed out in full. */
  private get done(): boolean {
    return this.typed >= (this.pages[this.page]?.length ?? 0);
  }

  // ---- layout ----

  private box() {
    const { w, h } = this.game.display;
    return dialogBox(w, h, Math.max(...this.pages.map((p) => dialogLines(p, w, h).length)));
  }

  private layout(): void {
    this.ui.clear();
    if (!this.isOpen) return;
    const r = this.box();
    const by = dialogFoot(r);
    const last = this.page + 1 >= this.pages.length;
    this.ui.add(new Button(r.x + r.w - 19, r.y + 6, 13, 13, "X", () => this.close()));
    if (this.page > 0) this.ui.add(new Button(r.x + PAD, by, 44, 15, t("Back"), () => this.back()));
    this.ui.add(new Button(r.x + r.w - PAD - 56, by, 56, 15, last ? (this.trade === NOTE ? t("Lovely") : t("Let's go")) : t("Next"), () => this.next(), { style: "primary" }));
  }

  // ---- input: the open guide takes everything, otherwise the scene gets it ----

  pointerDown(p: Point): void {
    if (!this.isOpen) return this.scenes.pointerDown(p);
    const r = this.box();
    this.pressedBox = !this.ui.down(p) && p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
  }

  pointerMove(p: Point): void {
    if (this.isOpen) this.ui.move(p);
    else this.scenes.pointerMove(p);
  }

  pointerUp(p: Point): void {
    if (!this.isOpen) return this.scenes.pointerUp(p);
    if (!this.pressedBox) {
      this.ui.up(p);
      return;
    }
    this.pressedBox = false;
    if (!this.done) this.typed = Infinity;
    else this.next();
  }

  wheel(p: Point, dy: number): void {
    if (!this.isOpen) this.scenes.wheel?.(p, dy);
  }

  pointerCancel(): void {
    this.pressedBox = false;
    this.ui.cancel();
    this.scenes.pointerCancel();
  }

  // ---- animation and drawing ----

  update(dt: number): void {
    this.lessons.update(dt);
    const note = this.notes[0];
    if (note && !this.isOpen && !this.lessons.active && (note.wait -= dt) <= 0 && !this.game.menu.isOpen) this.tellNext();
    if (!this.isOpen) return;
    this.calm.tick(dt);
    if (this.done) return;
    this.typed += dt * TYPE_RATE;
    this.talk += dt;
  }

  private face(): "open" | "blink" | "talk" {
    if (!this.done && Math.floor(this.talk * TALK_RATE) % 2 === 1) return "talk";
    return idleFace(this.calm.t);
  }

  draw(g: Gfx): void {
    this.lessons.draw(g);
    if (!this.isOpen || !this.host) return;
    g.dim(0.35);
    const r = this.box();
    const host = this.host;
    const lines = dialogLines(this.pages[this.page] ?? "", this.game.display.w, this.game.display.h);
    drawDialog(g, r, { id: host.id, frame: this.face(), title: t(host.name), sub: t(host.role) }, lines, this.typed);

    // A dot per page, the current one lit.
    const n = this.pages.length;
    const dx = r.x + Math.floor(r.w / 2) - Math.floor((n * 5 - 2) / 2);
    const dy = dialogFootMid(r);
    for (let i = 0; i < n; i++) g.rect(dx + i * 5, dy, 3, 3, i === this.page ? "h" : "e");
    this.ui.draw(g);
  }
}
