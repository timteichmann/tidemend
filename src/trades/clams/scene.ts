// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Clam Flats screen: the order on a card at the top, against the edge of the
 * sea, then the flat of sand squares, with the dig / mark switch and HINT
 * below.
 *
 * Tap sand to dig (or, with the flag picked, to mark a clam); hold a square to
 * do the other one. Tapping a number whose clams are all marked digs the rest
 * around it. Holes open in a ripple out from the tap. A clam dug by mistake
 * squirts and is gone, leaving its empty shell.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done its clams pop out of the sand,
 * then the tide washes in over the flat and draws back from a fresh one.
 * Resource counters lag behind until the reward icons arrive.
 */
import { msg, t } from "../../engine/i18n";
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { textWidth, upTo } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInOut, easeInQuad, easeOutBack, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer, Stamps } from "../../engine/layer";
import { boardShadow, falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { PALETTE, tone, type PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import { drifts, face, toneMap } from "../../engine/shade";
import { Button } from "../../engine/ui";
import {
  clamsLeft, counts, dig, digAround, finishPuzzle, hint, isSolved, newClams, parseClams, payFor, pearlWaiting, takePearl, toggleMark,
  type ClamState, type DigResult, type Hint, type Puzzle,
} from "./logic";
import { NUMBER_INK, STAKE_H, STAKE_POLE, STAKE_S_H } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, askLines, cardAsk, isTallCard } from "../card";
import { drawInfo, drawSide, footButtons, payFrom, type Rect } from "../frame";
import { half } from "../lesson";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";

const TOP_RESOURCES: ResourceId[] = ["fish"];
const CARD_Y = 22;
const CARD_H = 32;
/** Clams popping out of the sand and the thank-you on the card. */
const THANKS = 1.7;
/** Seconds into the thanks when the pearl comes out of its clam. */
const PEARL_AT = 0.6;
/** The tide washing in over a finished flat, then drawing back from the next. */
const TIDE_IN = 0.7;
const TIDE_OUT = 0.8;
/** Holding a square this long does the other tool's job. */
const HOLD = 0.4;
/** Between rings of holes opening out from a dig. */
const RIPPLE = 0.035;
/** Dry sand along the foot, under the status line and the buttons. */
const FOOT = 38;
/** Room round the flat for the rope and its posts. */
const ROPE = 5;
/** On its side: the strip of sea along the top, and of dark wet sand along the foot. */
const SIDE_SEA = 12;
const SIDE_FOOT = 8;
/** A cell's size: as big as fits, within these. */
const MIN_CELL = 10;
const MAX_CELL = 30;

type Tool = "dig" | "mark";

/** What the flat shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  dug: number[];
  marks: number[];
  escaped: number[];
}

/** A finished flat on its way out. `t` counts from the last hole opening. */
interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
  /** The tide has turned: the next flat shows under the water. */
  turned: boolean;
  /** The pearl found on this flat: its clam, what it paid (granted already), and whether it has come out yet. */
  pearl?: { cell: number; got: Bundle; out: boolean };
}

interface Geo {
  x0: number;
  y0: number;
  cs: number;
  cols: number;
  rows: number;
}

export class ClamsScene extends TradeScene<ClamState> {
  private time = 0;
  private calm = new CalmClock();
  private tool: Tool = "dig";

  // ---- input ----
  private downAt: Point | null = null;
  private downCell: number | null = null;
  private heldT = 0;
  /** The hold already did its job; the release does nothing more. */
  private held = false;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Crabs on the sand and fish in the sea, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  /** Holes still to open on screen, with the time until they do (negative = waiting). */
  private reveals = new Map<number, number>();
  /** Marks just set or taken off, and clams just got away, with time since. */
  private pops = new Map<number, number>();
  private party: Celebration | null = null;
  /** The finished view waiting for its holes to open before the party starts. */
  private pendingParty: Celebration | null = null;
  /** Time since the tide turned, while it draws back off a fresh flat. */
  private ebbT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private findLabel = new FindLabel();
  private shownHint: Hint | null = null;
  private sandLayer = new Layer();
  /** Covered squares, holes and the rope, each look painted once: up to 120 squares a flat, two looks each. */
  private stamps = new Stamps(1024);

  constructor(game: Game) {
    super(game, "clams", loadTrade(game, "clams", parseClams, newClams), TOP_RESOURCES);
    // A flat saved in its finished state is handed in right away.
    if (isSolved(this.s)) {
      // Finished but not handed in (saved just then): pay it, and the pearl, without the show.
      const { reward, pearl } = this.collect();
      if (pearl) this.game.grant(pearl.pay, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.ebbT = 0;
    this.cardT = 0;
    if (this.s.marks.length === 0) this.pearlNote();
  }

  /**
   * Zoomed where the flat fits with its cells half their biggest, so they
   * come out at least as big as they ever grow unzoomed.
   */
  protected boardSize(): { w: number; h: number } {
    const { cols, rows } = this.view().puzzle;
    const cs = Math.ceil(MAX_CELL / 2);
    return { w: cols * cs + 6 + 2 * ROPE, h: rows * cs + SIDE_SEA + 6 + 2 * ROPE + 4 + SIDE_FOOT };
  }

  /**
   * The side column's buttons, for its layout (see sideButtons): the dig /
   * mark switch by the width its halves need to show their words (see drawToggle).
   */
  private buttonLabels(): (string | number)[] {
    return [2 * (Math.max(textWidth(t("Dig")), textWidth(t("Mark"))) + 15) + 2, t("Hint")];
  }

  /** Where the sea meets the sand. */
  private seaEdge(): number {
    return this.frame.landscape ? this.board.top + SIDE_SEA : CARD_Y + CARD_H + 2;
  }

  /** The dark wet sand along the foot: its height. */
  private footH(): number {
    return this.frame.landscape ? SIDE_FOOT : FOOT;
  }

  protected layout(): void {
    this.resetButtons();
    const F = this.frame;
    const [tr, hr] = footButtons(F, 2, this.buttonLabels());
    const tb = this.ui.add(new Button(tr!.x, tr!.y, tr!.w, tr!.h, "", () => this.toggleTool()));
    tb.icon = (g) => this.drawToggle(g, tb);
    this.ui.add(new Button(hr!.x, hr!.y, hr!.w, hr!.h, t("Hint"), () => this.doHint(), { style: "primary" }));
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party ?? this.pendingParty;
    if (p && !p.turned) return p.view;
    return this.s;
  }

  private geo(v = this.view()): Geo {
    const { h, play } = this.board;
    const { cols, rows } = v.puzzle;
    const top = this.seaEdge() + 6 + ROPE;
    const bottom = h - this.footH() - 4 - ROPE;
    const cs = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((play.w - 6 - 2 * ROPE) / cols), Math.floor((bottom - top) / rows)));
    const x0 = play.x + Math.floor((play.w - cs * cols) / 2);
    const y0 = top + Math.max(0, Math.floor((bottom - top - cs * rows) / 2));
    return { x0, y0, cs, cols, rows };
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Square `i` on the screen. */
  lessonCell(i: number): Rect {
    const g = this.geo();
    return this.screenRect({ x: g.x0 + (i % g.cols) * g.cs, y: g.y0 + Math.floor(i / g.cols) * g.cs, w: g.cs, h: g.cs });
  }

  /** The digging or the marking half of the switch on the screen. */
  lessonToggle(to: "dig" | "mark"): Rect | null {
    const b = this.ui.buttons.find((k) => k.label === "" && k.style !== "bare");
    return b ? half(b, to === "dig" ? 0 : 1) : null;
  }

  /** Marking (the flag) rather than digging. */
  get lessonMarking(): boolean {
    return this.tool === "mark";
  }

  private cellAt(p: Point): number | null {
    const g = this.geo();
    const c = Math.floor((p.x - g.x0) / g.cs);
    const r = Math.floor((p.y - g.y0) / g.cs);
    if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return null;
    return r * g.cols + c;
  }

  private cellCentre(i: number, g = this.geo()): Point {
    return { x: g.x0 + (i % g.cols) * g.cs + g.cs / 2, y: g.y0 + Math.floor(i / g.cols) * g.cs + g.cs / 2 };
  }

  private busy(): boolean {
    return this.party !== null || this.pendingParty !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.downCell = null;
    this.held = false;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.downCell = this.cellAt(p);
    this.heldT = 0;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    if (this.downAt && !isTap(this.downAt, p)) this.downCell = null;
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const at = this.downAt;
    const cell = this.downCell;
    this.downAt = null;
    this.downCell = null;
    if (this.held || !at || !isTap(at, p)) return;
    if (cell !== null && this.cellAt(p) === cell) return this.tapCell(cell, this.tool);
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
  }

  private toggleTool(): void {
    this.tool = this.tool === "dig" ? "mark" : "dig";
    audio.sfx("tap");
    this.note = { text: this.tool === "dig" ? t("Tap sand to dig") : t("Tap sand to mark a clam"), t: 0, warn: false };
  }

  /** Dig or mark a covered square; on an open number, dig round it. */
  private tapCell(i: number, tool: Tool): void {
    if (this.busy()) return;
    const s = this.s;
    if (s.dug[i]) return this.chord(i);
    if (s.escaped.includes(i)) return;
    if (tool === "mark") {
      if (!toggleMark(s, i)) return;
      this.shownHint = null;
      this.pops.set(i, 0);
      audio.sfx(s.marks.includes(i) ? "pick" : "drop");
      this.persist();
      return;
    }
    if (s.marks.includes(i)) return this.warn(t("Take the mark off first"));
    this.applyDigs([dig(s, i)], i);
  }

  /** Dig round an open number whose clams are all marked. */
  private chord(i: number): void {
    const s = this.s;
    const n = counts(s.puzzle)[i]!;
    if (n === 0) return;
    const results = digAround(s, i);
    if (results.length === 0) return;
    this.applyDigs(results, i);
  }

  private applyDigs(results: DigResult[], from: number): void {
    const s = this.s;
    let opened = 0;
    for (const r of results) {
      if (r.kind === "opened") {
        opened += r.cells.length;
        this.queueReveals(r.cells, from);
      } else if (r.kind === "escaped") {
        this.escape(r.cell);
      }
    }
    if (!opened && !results.some((r) => r.kind === "escaped")) return;
    if (this.shownHint && (s.dug[this.shownHint.cell] || s.escaped.includes(this.shownHint.cell))) this.shownHint = null;
    if (opened) {
      audio.sfx("slide");
      this.note = null;
    }
    if (isSolved(s)) this.finish();
    this.persist();
  }

  /** Newly dug holes open in rings out from where the digging started. */
  private queueReveals(cells: number[], from: number): void {
    const cols = this.s.puzzle.cols;
    const fr = Math.floor(from / cols);
    const fc = from % cols;
    for (const k of cells) {
      const d = Math.max(Math.abs(Math.floor(k / cols) - fr), Math.abs((k % cols) - fc));
      this.reveals.set(k, -Math.min(d, 12) * RIPPLE);
    }
  }

  /** A clam dug into: it squirts and burrows away, and the order pays a little less. */
  private escape(i: number): void {
    this.pops.set(i, 0);
    audio.sfx("splash");
    const { x, y } = this.cellCentre(i);
    for (let k = 0; k < 7; k++) {
      this.fx.add({ x, y: y - 2, vx: rand(-12, 12), vy: rand(-70, -40), g: 160, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["5", "6", "4"]) });
    }
    const lost = this.s.puzzle.pearl !== undefined && this.s.escaped.length === 1;
    this.note = { text: lost ? t("A clam got away, and the pearl with it") : t("A clam got away!"), t: 0, warn: true };
  }

  /** Say so when a flat with a pearl still to find comes up. */
  private pearlNote(): void {
    if (pearlWaiting(this.s)) this.note = { text: t("A pearl! Let no clam get away"), t: -0.6, warn: false };
  }

  /** Bare sand gets a crab, the sea a fish. */
  private tapScenery(p: Point): void {
    const { w, h, play } = this.board;
    if (p.x < play.x || p.y < (this.frame.landscape ? this.board.top : CARD_Y) || p.y > h - this.footH()) return;
    if (p.y < this.seaEdge() + 2) {
      // Upright the card covers the sea but for its edges; on its side the sea is open.
      if (this.frame.landscape || p.x < 6 || p.x > w - 6) this.critters.play("fish", p.x, p.y);
      return;
    }
    this.critters.play("crab", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    const text = h.kind === "wrong" ? t("That mark is on empty sand") : h.kind === "clam" ? t("Proved: a clam under there") : t("Proved: empty sand there");
    this.note = { text, t: 0, warn: false };
  }

  /**
   * Hand in the finished flat and set out the next: the order's pay, and the
   * pearl (its clam and pay) if one was found, counted but not granted yet.
   * Both ways of handing in go through here, so neither forgets the pearl.
   */
  private collect(): { reward: Bundle; pearl: { cell: number; pay: Bundle } | null } {
    const cell = this.s.puzzle.pearl;
    const pay = takePearl(this.s);
    if (pay) recordFind(this.game, "pearl");
    const reward = finishPuzzle(this.s)!;
    return { reward, pearl: pay && cell !== undefined ? { cell, pay } : null };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { puzzle: s.puzzle, dug: [...s.dug], marks: [...s.marks], escaped: [...s.escaped] };
    const who = s.puzzle.who;
    const { reward, pearl } = this.collect();
    this.pendingParty = { t: 0, view, who, burst: false, turned: false };
    if (pearl) {
      // Granted now, so it is kept even if the flats are left; it flies in when the pearl comes out.
      const got = this.game.grant(pearl.pay, false);
      this.rewards.hold(got);
      this.pendingParty.pearl = { cell: pearl.cell, got, out: false };
    }
    this.shownHint = null;
    // Pay now; the counters wait for the icons.
    const wait = Math.max(0, ...[...this.reveals.values()].map((t) => -t)) + 0.5;
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, wait);
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.cardT += dt;
    this.ebbT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.pops) (v + dt > 0.4 ? this.pops.delete(k) : this.pops.set(k, v + dt));

    // A hold on a covered square does the other tool's job.
    if (this.downAt && this.downCell !== null && !this.held) {
      this.heldT += dt;
      if (this.heldT >= HOLD) {
        this.held = true;
        const i = this.downCell;
        if (!this.s.dug[i]) this.tapCell(i, this.tool === "dig" ? "mark" : "dig");
      }
    }

    // Holes opening: a puff of sand as each one gives way.
    let ringSound = false;
    const g = this.geo(this.view());
    for (const [k, v] of this.reveals) {
      const t = v + dt;
      if (v < 0 && t >= 0) {
        const { x, y } = this.cellCentre(k, g);
        for (let n = 0; n < 2; n++) this.fx.add({ x: x + rand(-3, 3), y: y + rand(-2, 2), vx: rand(-14, 14), vy: rand(-30, -12), g: 90, life: rand(0.25, 0.45), color: pickOne<PaletteKey>(["e", "d", "f"]) });
        ringSound = true;
      }
      if (t > 0.2) this.reveals.delete(k);
      else this.reveals.set(k, t);
    }
    if (ringSound && this.reveals.size > 0) audio.sfx("tick", 1);

    if (this.pendingParty && ![...this.reveals.values()].some((t) => t < 0)) {
      this.party = this.pendingParty;
      this.pendingParty = null;
    }
    const p = this.party;
    if (p) {
      p.t += dt;
      if (!p.burst) {
        p.burst = true;
        this.celebrate(p);
      }
      if (p.pearl && !p.pearl.out && p.t >= PEARL_AT) {
        // The clam with the pearl opens: it rises out with a gleam.
        p.pearl.out = true;
        const { x, y } = this.cellCentre(p.pearl.cell, this.geo(p.view));
        audio.sfx("ping", 5);
        this.fx.burst(x, y - 6, 12, 35, { life: 0.7, twinkle: true, drag: 0.06 }, ["6", "v", "k"]);
        const label = this.toScreen({ x, y: y - 18 });
        const from = this.toScreen({ x, y: y - 8 });
        this.findLabel.say(t("A pearl!"), label.x, label.y, 0.1);
        this.rewards.fly(p.pearl.got, from.x, from.y, 0.3);
        audio.sfx("reward");
      }
      if (!p.turned && p.t >= THANKS + TIDE_IN) {
        // The tide turns over the next flat.
        p.turned = true;
        this.ebbT = 0;
        this.cardT = 0;
        this.reveals.clear();
        this.pops.clear();
        // The next flat may be another size, and zoom differently.
        this.relayout();
        this.pearlNote();
      }
      if (p.t >= THANKS + TIDE_IN + 0.05) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (let k = 0; k < 20; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "5", "6", "k"]), size: 2 });
    }
    const g = this.geo(p.view);
    p.view.puzzle.clams.forEach((c, k) => {
      if (p.view.escaped.includes(c)) return;
      const { x, y } = this.cellCentre(c, g);
      this.fx.add({ x, y, vx: rand(-6, 6), vy: -30, g: 60, life: 0.4, color: "e", size: 1 });
      this.pops.set(c, -k * 0.04);
    });
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const fg = this.geo();
    this.zoomed(g, (bg) => {
      this.sandLayer.draw(bg, `${fg.x0},${fg.y0},${fg.cs * fg.cols},${fg.cs * fg.rows}:${this.seaEdge()},${this.footH()}`, (lg) => this.paintFlats(lg, fg));
      this.drawSea(bg);
    });
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      this.drawFlat(bg);
      this.drawTide(bg);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Clam Flats"), "g");
    this.drawInfo(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  /** Wet sand in ripples down the screen, shells, weed and tide pools, dry sand along the foot. Painted once. */
  private paintFlats(g: Gfx, geo: Geo): void {
    const { w, h } = g;
    const footH = this.footH();
    const foot = h - footH;
    // The play area's left edge (the side column covers what is left of it, on its side).
    const px = this.board.play.x;
    // A little below where the sea washes up.
    const seaEdge = this.seaEdge() + 4;
    const fx = geo.x0 - ROPE;
    const fy = geo.y0 - ROPE;
    const fw = geo.cs * geo.cols + 2 * ROPE;
    const fh = geo.cs * geo.rows + 2 * ROPE;
    g.clear("d");
    // Sand in low swells, wetter in its hollows.
    toneMap(g, 0, 16, w, foot - 16, SAND, (x, y) => 2.6 + 2.2 * drifts(x, y * 1.7, 4), 1);
    // Ripples left by the tide: short wavy dashes in loose rows, lit on their crest.
    for (let y = 22, row = 0; y < foot; y += 7, row++) {
      for (let x = (row * 11) % 19 - 19; x < w; x += 19) {
        const len = 4 + ((x * 3 + row * 7) >>> 0) % 6;
        for (let k = 0; k < len; k++) {
          const yy = y + Math.round(Math.sin((x + k) / 4 + row) * 0.8);
          g.fill(x + k, yy, 1, 1, tone("d", "c", 0.55));
          if (k > 0 && k < len - 1) g.fill(x + k, yy - 1, 1, 1, tone("d", "e", 0.75));
        }
      }
    }
    // Tide pools: a rim of wet dark sand, water lit along the far edge.
    for (let k = 0; k < 3; k++) {
      const hsh = hash2(k, 91);
      const cx = k % 2 ? w - 10 - (hsh % 16) : px + 10 + (hsh % 16);
      const cy = seaEdge + 10 + k * Math.max(40, Math.floor((foot - seaEdge - 30) / 3)) + ((hsh >>> 6) % 20);
      const rx = 7 + (hsh >>> 11) % 5;
      g.ellipse(cx, cy, rx + 1, 4, "c");
      g.ellipse(cx, cy, rx, 3, "3");
      g.rect(cx - rx + 3, cy + 1, rx * 2 - 6, 1, "4");
      g.rect(cx - rx + 4, cy + 2, 3, 1, "5");
      g.pixel(cx + 2, cy - 1, "5");
    }
    // Strands of weed, cockles and whelks the tide left.
    for (let k = 0; k < 14; k++) {
      const hsh = hash2(k, 77);
      const x = px + 4 + (hsh % Math.max(1, w - px - 8));
      const y = seaEdge + 2 + ((hsh >>> 8) % Math.max(1, foot - seaEdge - 14));
      const kind = (hsh >>> 4) % 4;
      if (kind === 0) g.sprite("cf_cockle", x, y);
      else if (kind === 1) g.sprite("cf_whelk", x, y);
      else {
        // A wet strand of weed lying along the ripples.
        const len = 6 + (hsh >>> 13) % 6;
        for (let j = 0; j < len; j++) {
          const yy = y + Math.round(Math.sin(j / 2 + k) * 1.2);
          g.pixel(x + j, yy, j % 3 ? "n" : "o");
          if (j % 4 === 1) g.pixel(x + j, yy - 1, "o");
        }
      }
    }
    // A gull's tracks across the sand.
    for (let k = 0, x = px + 8, y = foot - 18; k < 9; k++, x += 9, y -= 2 + (k % 2)) {
      const sx = x + (k % 2) * 3;
      g.pixel(sx, y, "c");
      g.pixel(sx - 1, y - 1, "c");
      g.pixel(sx + 1, y - 1, "c");
      g.pixel(sx, y - 2, "c");
    }
    // Between the sea and the flat, and below it, where they leave room: a
    // beached dinghy, rocks with weed, a basket of clams and a rake, a log
    // of driftwood and boot prints coming up from the foot.
    const above = fy - 4 - seaEdge;
    const below = foot - 4 - (fy + fh);
    if (above >= 44) dinghy(g, w - 70, seaEdge + Math.round(above * 0.55));
    if (above >= 22) shoreRocks(g, px + 14, seaEdge + Math.round(above * 0.6));
    if (below >= 20) {
      clamBasket(g, px + 14, foot - 6);
      clamRake(g, px + 34, foot - 4);
      driftwood(g, w - 52, fy + fh + Math.round(below * 0.5) + 4);
    }
    if (below >= 34) {
      for (let k = 0, y = foot - 6; y > fy + fh + 6; k++, y -= 7) {
        const x = Math.round((px + w) / 2) + 10 + (k % 2 ? 4 : -2) + Math.round(Math.sin(k * 0.7) * 3);
        g.rect(x, y, 2, 3, "c");
        g.pixel(x, y - 1, "c");
        g.pixel(x + 1, y + 3, "e");
      }
    }
    // The light on the beach: wet and glistening by the sea, drying paler
    // towards the foot, puddled patches holding the sky.
    const wet = Array.from({ length: Math.round((w * foot) / 4000) }, (_, n) => {
      const hsh = hash2(n, 233);
      return { x: hsh % w, y: seaEdge + ((hsh >>> 8) % Math.max(1, foot - seaEdge)), r: 12 + ((hsh >>> 4) % 18) };
    });
    lightMap(g, 0, seaEdge - 6, w, foot - seaEdge + 6, BEACH_LIGHT, (x, y) => {
      let l = 0.6 + 3.6 * Math.min(1, (y - seaEdge + 6) / Math.max(60, (foot - seaEdge) * 0.9));
      for (const p of wet) l -= 1.1 * falloff(x, y, p.x, p.y, p.r, 0.45);
      return l;
    });
    // The flat's frame of pegs and rope casts its shadow on the sand.
    boardShadow(g, fx, fy, fw, fh, 3, 0.28);
    // Dark wet sand along the foot, where the status line and buttons sit, like every trade's dark foot.
    g.rect(0, foot, w, h - foot, "c");
    for (let x = 0; x < w; x++) {
      const bump = Math.round(Math.sin(x / 6) * 1 + Math.sin(x / 2.3) * 0.6);
      g.rect(x, foot - 1 + bump, 1, 4 - bump, "b");
      g.pixel(x, foot - 2 + bump, "d");
    }
    for (let k = 0; k < 40; k++) {
      const hsh = hash2(k, 55);
      g.pixel(hsh % w, foot + 4 + ((hsh >>> 8) % (footH - 5)), (hsh >>> 4) % 3 ? "b" : "d");
    }
  }

  /** The edge of the sea along the top, washing in and out a little. */
  private drawSea(g: Gfx): void {
    const t = this.time;
    const edge = this.seaEdge();
    const top = this.frame.landscape ? this.board.top - 2 : 16;
    g.rect(0, top, g.w, edge - top, "3");
    g.rect(0, edge - 10, g.w, 10, "4");
    for (let x = 0; x < g.w; x++) {
      const y = edge + Math.round(Math.sin(x / 8 + t * 0.9) * 1.2 + Math.sin(t * 0.6) * 1.5);
      if ((x + Math.floor(t * 2)) % 6 === 0) g.pixel(x, y + 2, "6");
      // Each column is drawn on its own, so neighbours at the same height merge into one run.
      let n = 1;
      while (x + n < g.w && edge + Math.round(Math.sin((x + n) / 8 + t * 0.9) * 1.2 + Math.sin(t * 0.6) * 1.5) === y && (x + n + Math.floor(t * 2)) % 6 !== 0) n++;
      g.rect(x, edge - 2, n, y - edge + 3, "4");
      g.rect(x, y + 1, n, 1, "5");
      x += n - 1;
    }
  }

  /** The flat: raised squares of sand still covered, holes with their numbers, marks and shells. */
  private drawFlat(g: Gfx): void {
    const v = this.view();
    const geo = this.geo(v);
    const { x0, y0, cs, cols, rows } = geo;
    const near = counts(v.puzzle);
    const party = this.party && !this.party.turned ? this.party : null;
    this.drawRope(g, geo);
    g.rectA(x0 + 2, y0 + 2, cols * cs, rows * cs, "0", 0.25);
    g.rect(x0 - 1, y0 - 1, cols * cs + 1, rows * cs + 1, "b");
    const big = cs >= 16;
    for (let i = 0; i < cols * rows; i++) {
      const x = x0 + (i % cols) * cs;
      const y = y0 + Math.floor(i / cols) * cs;
      const rev = this.reveals.get(i);
      const open = v.dug[i] && !(rev !== undefined && rev < 0);
      if (open) {
        const n = near[i]!;
        this.drawHole(g, x, y, cs, i, n === 0);
        if (n > 0) {
          const s = big ? 2 : 1;
          // The big numbers' two-row shadow would reach the grid line a row lower down.
          g.text(String(n), x + Math.floor(cs / 2), y + Math.floor((cs - 5 * s) / 2) + (big ? 0 : 1), NUMBER_INK[n - 1]!, { align: "center", shadow: "0", scale: s, small: true });
        }
        continue;
      }
      this.drawCovered(g, x, y, cs, i);
      if (v.escaped.includes(i)) {
        const k = this.pops.get(i);
        g.rect(x + 2, y + 2, cs - 5, cs - 5, "b");
        const lift = k !== undefined && k >= 0 ? Math.round(Math.sin(clamp01(k / 0.4) * Math.PI) * 3) : 0;
        g.sprite("cf_shell", x + Math.floor(cs / 2), y + Math.floor(cs / 2) - lift, { center: true });
        continue;
      }
      if (party && v.puzzle.clams.includes(i)) {
        // The clams come up out of the sand.
        const k = this.pops.get(i);
        const up = k === undefined ? 1 : k < 0 ? 0 : easeOutBack(clamp01(k / 0.4));
        if (up > 0) {
          g.rect(x + 2, y + 3, cs - 5, cs - 6, "c");
          g.sprite("cf_clam", x + Math.floor(cs / 2), y + Math.floor(cs / 2) + 1 - Math.round(up * 3), { center: true });
        }
        const pl = party.pearl;
        if (pl && pl.cell === i && party.t >= PEARL_AT) {
          // The pearl rises out of its clam and hangs there, gleaming.
          const k = easeOutBack(clamp01((party.t - PEARL_AT) / 0.4));
          const py = y + Math.floor(cs / 2) - 3 - Math.round(k * 6);
          g.rectA(x + Math.floor(cs / 2) - 5, py - 5, 11, 11, "6", 0.25 + Math.sin(this.time * 6) * 0.1);
          g.sprite("cf_pearl", x + Math.floor(cs / 2), py, { center: true });
        }
        continue;
      }
      if (v.marks.includes(i)) {
        const k = this.pops.get(i);
        const sy = k !== undefined && k >= 0 ? 1 + Math.sin(clamp01(k / 0.4) * Math.PI) * 0.25 : 1;
        // Centred on the square, the pole in the middle; its foot stands on its shadow.
        const cx = x + Math.floor(cs / 2);
        const cy = y + Math.floor(cs / 2);
        const tall = cs >= 18;
        const sh = tall ? STAKE_H : STAKE_S_H;
        g.ellipse(cx + 2, cy + Math.floor(sh / 2) - 1, tall ? 4 : 3, 1, "0", 0.3);
        g.sprite(tall ? "cf_stake" : "cf_stake_s", cx + (tall ? STAKE_POLE : 1), cy, { center: true, sy });
      }
    }
    // A hint: a blinking frame round the square it is about.
    const h = this.shownHint;
    if (h && !this.busy()) {
      const x = x0 + (h.cell % cols) * cs;
      const y = y0 + Math.floor(h.cell / cols) * cs;
      const on = Math.floor(this.time * 4) % 2 === 0;
      g.frame(x - 2, y - 2, cs + 3, cs + 3, on ? "6" : h.kind === "wrong" ? "i" : "g");
    }
  }

  /** A square of sand still covered: a mound with rounded corners, lit from the top left, a grain or a pebble on it. */
  private drawCovered(g: Gfx, x: number, y: number, cs: number, i: number): void {
    this.stamps.draw(g, `c${cs}:${i}`, x, y, cs, cs, (sg, sx, sy) => this.paintCovered(sg, sx, sy, cs, i));
  }

  private paintCovered(g: Gfx, x: number, y: number, cs: number, i: number): void {
    const s = cs - 1;
    g.rect(x + 1, y, s - 2, s, "e");
    g.rect(x, y + 1, s, s - 2, "e");
    // Lit top and left, shaded bottom and right.
    face(g, x + 1, y + 1, s - 2, s - 2, "e", "f", "d", 0.45);
    g.rect(x + 1, y, s - 2, 1, "f");
    g.rect(x, y + 1, 1, s - 3, "f");
    g.rect(x + 1, y + 1, 1, 1, "f");
    g.rect(x + 1, y + s - 2, s - 2, 1, "d");
    g.rect(x + 2, y + s - 1, s - 4, 1, "c");
    g.rect(x + s - 1, y + 2, 1, s - 4, "d");
    g.pixel(x + s - 2, y + s - 2, "c");
    // Grains, and now and then a pebble or a chip of shell.
    const hsh = hash2(i, 31);
    const span = Math.max(1, s - 8);
    for (let k = 0; k < 3; k++) {
      const v = hash2(i, 40 + k);
      g.pixel(x + 3 + (v % span), y + 3 + ((v >>> 7) % span), k === 2 ? "f" : "d");
    }
    if (cs >= 16) {
      const rx = 3 + (hsh % span);
      const ry = 4 + ((hsh >>> 5) % span);
      if (hsh % 5 === 0) {
        g.rect(x + rx, y + ry, 2, 1, "8");
        g.pixel(x + rx, y + ry, "7");
        g.pixel(x + rx, y + ry + 1, "d");
      } else if (hsh % 5 === 1) {
        g.pixel(x + rx, y + ry, "6");
        g.pixel(x + rx + 1, y + ry, "s");
      } else {
        g.rect(x + rx, y + ry, 3, 1, "d");
        g.pixel(x + rx + 1, y + ry - 1, "f");
      }
    }
  }

  /** A dug hole: walls in shade at the top and left, wet sand at the bottom, sometimes a puddle. */
  private drawHole(g: Gfx, x: number, y: number, cs: number, i: number, empty: boolean): void {
    this.stamps.draw(g, `h${cs}:${i}:${empty}`, x, y, cs, cs, (sg, sx, sy) => this.paintHole(sg, sx, sy, cs, i, empty));
  }

  private paintHole(g: Gfx, x: number, y: number, cs: number, i: number, empty: boolean): void {
    const s = cs - 1;
    face(g, x, y, s, s, "c", "b", "d", 0.4);
    g.rect(x, y, s, 3, "b");
    g.rect(x, y, 2, s, "b");
    g.rect(x, y, s, 1, "a");
    g.rect(x, y, 1, s, "a");
    g.rect(x + 2, y + s - 1, s - 2, 1, "d");
    g.rect(x + s - 1, y + 3, 1, s - 3, "d");
    const hsh = hash2(i, 5);
    g.pixel(x + 4 + (hsh % Math.max(1, s - 8)), y + s - 4, "b");
    if (empty && hsh % 3 === 0 && cs >= 14) {
      // A little seawater left in the hole, lit along its edge.
      const pw = Math.max(3, s - 9);
      g.rect(x + 4, y + s - 4, pw, 2, "3");
      g.rect(x + 5, y + s - 4, pw - 2, 1, "4");
      g.pixel(x + 5, y + s - 4, "5");
    }
  }

  /** A rope round the flat on four posts, a hand's width out from its edge. */
  private drawRope(g: Gfx, geo: Geo): void {
    const { x0, y0, cs, cols, rows } = geo;
    const l = x0 - ROPE;
    const t = y0 - ROPE;
    const r = x0 + cols * cs + ROPE - 2;
    const b = y0 + rows * cs + ROPE - 2;
    // Shadow, then the twisted strands.
    g.rectA(l + 1, t + 2, r - l + 1, 1, "0", 0.25);
    g.rectA(l + 1, b + 2, r - l + 1, 1, "0", 0.25);
    g.rectA(r + 2, t + 1, 1, b - t + 1, "0", 0.25);
    g.rectA(l + 2, t + 1, 1, b - t, "0", 0.15);
    // Two pixels thick, the twist showing as a dark stroke every third pixel.
    this.stamps.draw(g, `r${r - l}x${b - t}`, l, t, r - l + 2, b - t + 2, (sg, l, t) => {
      const r = l + (geo.x0 + cols * cs + ROPE - 2 - (geo.x0 - ROPE));
      const b = t + (geo.y0 + rows * cs + ROPE - 2 - (geo.y0 - ROPE));
      for (let x = l; x <= r + 1; x++) {
        const tw = (x - l) % 3;
        sg.pixel(x, t, tw === 2 ? "r" : "6");
        sg.pixel(x, t + 1, tw === 1 ? "r" : "s");
        sg.pixel(x, b, tw === 2 ? "r" : "6");
        sg.pixel(x, b + 1, tw === 1 ? "r" : "s");
      }
      for (let y = t; y <= b + 1; y++) {
        const tw = (y - t) % 3;
        sg.pixel(l, y, tw === 2 ? "r" : "6");
        sg.pixel(l + 1, y, tw === 1 ? "r" : "s");
        sg.pixel(r, y, tw === 2 ? "r" : "6");
        sg.pixel(r + 1, y, tw === 1 ? "r" : "s");
      }
    });
    for (const [px, py] of [[l, t], [r, t], [l, b], [r, b]] as const) {
      g.ellipse(px + 3, py + 5, 3, 1, "0", 0.3);
      g.sprite("cf_post", px - 1, py - 3);
    }
  }

  /** The tide over a finished flat: water rises from the top over it, then draws back from the next. */
  private drawTide(g: Gfx): void {
    const p = this.party;
    let cover = 0;
    if (p && !p.turned && p.t > THANKS) cover = easeInQuad(clamp01((p.t - THANKS) / TIDE_IN));
    else if (this.ebbT < TIDE_OUT) cover = 1 - easeInOut(clamp01(this.ebbT / TIDE_OUT));
    if (cover <= 0) return;
    const top = this.seaEdge() - 2;
    const bottom = g.h - this.footH();
    const edge = Math.round(top + (bottom - top) * cover);
    // Over the play area only: on its side the side column stays dry.
    const x0 = this.board.play.x;
    g.rectA(x0, top, g.w - x0, edge - top, "4", 0.85);
    for (let x = x0; x < g.w; x++) {
      const y = edge + Math.round(Math.sin(x / 7 + this.time * 2) * 1.5);
      g.rect(x, Math.max(top, y - 2), 1, 2, "5");
      g.pixel(x, y, "6");
    }
  }

  /** The stake / spade switch: two halves, the active one pressed in and lit. */
  private drawToggle(g: Gfx, b: Button): void {
    const half = Math.floor(b.w / 2);
    const y = b.y + 2;
    for (const m of ["dig", "mark"] as const) {
      const x = b.x + (m === "dig" ? 2 : half);
      const w = half - 2;
      const on = this.tool === m;
      if (on) {
        // Down to the button's foot, so the g of "Dig" stays on the light.
        g.rect(x, y, w, b.h - 3, "g");
        g.rect(x, y, w, 1, "h");
      }
      g.sprite(m === "dig" ? "cf_spade" : "cf_flag", x + 3, y + 1);
      // The word beside the icon, if it fits (some languages need more room than the half has).
      const label = m === "dig" ? t("Dig") : t("Mark");
      if (textWidth(label) <= w - 13) g.text(label, x + 11, y + 2, on ? "a" : "c");
    }
  }

  private drawCard(g: Gfx): void {
    const p = this.party ?? this.pendingParty;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let puzzle = this.s.puzzle;
    let escaped = this.s.escaped.length;
    let thanks = false;
    if (p && !p.turned) {
      puzzle = p.view.puzzle;
      escaped = p.view.escaped.length;
      if (this.party) {
        thanks = true;
        const k = this.party.t;
        y -= cardHop(k) + cardAway(k - THANKS, TIDE_IN);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 5, t(p!.who), t("A fine haul! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    const pay = payFor(puzzle, escaped);
    const payColor = (id: string): PaletteKey => (id === "fish" && escaped > 0 ? "i" : "a");
    if (isTallCard(h)) {
      // In the side column: the sign and name, the ask under them, the pearl in the corner, the pay along the foot.
      g.sprite("cf_sign", x + 3, y + 4);
      cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
      if (puzzle.pearl !== undefined && escaped === 0) {
        g.rectA(x + w - 15, y + 3, 11, 11, "6", 0.2 + Math.sin(this.time * 3) * 0.08);
        g.sprite("cf_pearl", x + w - 10, y + 8, { center: true });
      }
      cardPay(g, x + w, y, h, pay, () => 0, payColor, w);
      return;
    }
    g.sprite("cf_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(t(puzzle.who), tx, y + 3, "a");
    // A pearl on the card while it can still be found.
    if (puzzle.pearl !== undefined && escaped === 0) {
      g.rectA(x + w - 46, y + 2, 11, 11, "6", 0.2 + Math.sin(this.time * 3) * 0.08);
      g.sprite("cf_pearl", x + w - 41, y + 7, { center: true });
    }
    const lines = askLines(t(puzzle.ask), w - 22 - 34);
    upTo(lines, 2).forEach((l, k) => g.text(l, tx, y + 12 + k * 9, "c"));
    cardPay(g, x + w, y, h, pay, (n, k) => (n === 1 ? 13 : 8 + k * 11), payColor);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 6;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("The tide comes in");
    else if (this.pendingParty) text = "";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "i" : "f";
    } else if (s.solved < 1 && s.marks.length === 0 && s.escaped.length === 0) text = t("Tap sand to dig, hold to mark");
    else {
      text = t("Clams left {n}", { n: Math.max(0, clamsLeft(s)) });
      if (s.escaped.length) text += `   ${t("Got away {n}", { n: s.escaped.length })}`;
    }
    // Pale on the wet sand, with an ink shadow, like the other trades' status lines.
    if (text) drawInfo(g, this.frame, text, y, this.buttonLabels(), undefined, color);
  }
}

/** Light on the beach: wet sand by the sea holding the sky, drying paler up the beach. */
const BEACH_LIGHT: readonly Wash[] = [["3", 0.34], ["0", 0.26], ["0", 0.14], ["0", 0], ["f", 0.18], ["f", 0.32]];
/** Sand from damp to dry. */
const SAND = [tone("d", "c", 0.35), tone("d", "c", 0.16), PALETTE.d, tone("d", "e", 0.16), tone("d", "e", 0.34), tone("d", "e", 0.52)];

/** A dinghy hauled up on the sand, leaning a little, oars shipped and its painter trailing. */
function dinghy(g: Gfx, x: number, y: number): void {
  const len = 50;
  g.ellipse(x + 28, y + 2, 28, 3, "0", 0.3);
  for (let t = 0; t < len; t++) {
    // The hull's depth below the gunwale: full amidships, rising to bow and stern.
    const k = Math.sin((t / (len - 1)) * Math.PI);
    const depth = Math.round(8 * k ** 0.5);
    const sheer = Math.round((1 - k) * 3);
    const top = y - 10 - sheer;
    g.rect(x + t, top, 1, depth + 4 + sheer, "0");
    if (depth < 2) continue;
    // Inside: dark boards, a thwart across.
    g.rect(x + t, top + 1, 1, 2, t === 16 || t === 33 || t === 34 ? "d" : "b");
    // Outside: a blue strake under the gunwale, white paint below, lit top.
    // Lit towards the bow on the left, turning into shade towards the stern and under the bilge.
    const aft = t > len * 0.68;
    const side = depth + sheer - 2;
    g.pixel(x + t, top + 3, aft ? "3" : "4");
    g.rect(x + t, top + 4, 1, side, aft ? "7" : "6");
    if (side > 3) g.rect(x + t, top + 2 + side, 1, 2, aft ? "8" : "7");
    g.pixel(x + t, top + depth + sheer + 1, aft ? "9" : "8");
    g.pixel(x + t, top, t < len * 0.4 ? "d" : "c");
  }
  // Oars laid across the thwarts, blades over the side.
  g.rect(x + 6, y - 13, 40, 1, "d");
  g.rect(x + 44, y - 14, 6, 3, "0");
  g.rect(x + 45, y - 13, 4, 1, "e");
  // The painter rope trailing off the bow.
  for (let k = 0; k < 14; k++) g.pixel(x - 2 - k, y - 9 + Math.round(k * 0.5 + Math.sin(k / 2) * 1.2), "s");
}

/** A few rocks bedded in the sand, barnacled and draped with weed. */
function shoreRocks(g: Gfx, x: number, y: number): void {
  for (const [dx, dy, r] of [[0, 0, 6], [10, 2, 4], [-6, 3, 3]] as const) {
    g.ellipse(x + dx + 2, y + dy + 3, r + 2, 2, "0", 0.3);
    g.ellipse(x + dx, y + dy, r + 1, r, "0");
    g.ellipse(x + dx, y + dy, r, r - 1, "9");
    g.ellipse(x + dx - 1, y + dy - 1, r - 2, r - 2, "8");
    g.pixel(x + dx - 2, y + dy - r + 2, "7");
    g.rect(x + dx - r + 1, y + dy + r - 2, r * 2 - 2, 1, "n");
    g.pixel(x + dx + 1, y + dy - 1, "6");
  }
}

/** A wicker basket of clams on the dry sand. */
function clamBasket(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 7, base, 9, 0.3);
  g.rect(x, base - 8, 14, 8, "0");
  g.rect(x + 1, base - 7, 12, 6, "c");
  for (let k = 0; k < 12; k += 2) g.rect(x + 1 + k, base - 7 + (k % 4 ? 1 : 0), 1, 5, "d");
  g.rect(x + 1, base - 7, 12, 1, "e");
  for (const ax of [1, 4, 7, 10]) {
    g.rect(x + ax, base - 10, 3, 2, "0");
    g.rect(x + ax, base - 10, 3, 1, "r");
    g.pixel(x + ax + 1, base - 10, "6");
  }
}

/** A clam rake lying on the sand, its tines towards the sea. */
function clamRake(g: Gfx, x: number, base: number): void {
  g.rectA(x + 1, base + 1, 24, 1, "0", 0.25);
  g.rect(x, base, 22, 1, "d");
  g.rect(x + 22, base - 3, 2, 7, "t");
  for (let k = 0; k < 4; k++) g.pixel(x + 24, base - 3 + k * 2, "u");
}

/** A silvered log of driftwood half sunk in the sand. */
function driftwood(g: Gfx, x: number, y: number): void {
  g.ellipse(x + 18, y + 3, 20, 2, "0", 0.3);
  g.rect(x, y - 3, 36, 5, "0");
  g.rect(x + 1, y - 2, 34, 3, "r");
  g.rect(x + 1, y - 2, 34, 1, "s");
  g.rect(x + 1, y, 34, 1, "8");
  for (let k = 4; k < 32; k += 7) g.rect(x + k, y - 1, 4, 1, "8");
  // A stub of branch and a knot.
  g.rect(x + 26, y - 7, 2, 4, "0");
  g.pixel(x + 26, y - 6, "s");
  g.rect(x + 10, y - 1, 2, 1, "9");
}
