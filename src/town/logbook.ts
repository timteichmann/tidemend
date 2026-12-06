// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The logbook, a tab of the notice board's sheet (board.ts): the keepsakes found on the beach
 * (core/beach.ts) and the keepers befriended through favours
 * (core/favours.ts), with the stories they have told so far, and the tide
 * puzzles solved (core/tide.ts). It keeps the height of the board's other tabs:
 * what does not fit (the list of friends, say) scrolls under its tabs, by
 * dragging or with the mouse wheel.
 */
import { SEASON_NAMES, type Season } from "../core/seasons";
import { lower, msg, t, tn } from "../engine/i18n";
import "../art/keepsakes";
import { keepsakeSprite } from "../art/keepsakes";
import { KEEPSAKES, RARITY_NAMES, collected } from "../core/beach";
import { CHARACTERS, getCharacter } from "../core/characters";
import { MAX_HEARTS, storiesOf } from "../core/favours";
import type { Game } from "../core/game";
import { LINE_H, textWidth, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { Button, drawRule, drawSunk, type ButtonGroup } from "../engine/ui";
import { drawPortrait } from "../art/portraits";
import { springTide, todayKey } from "../core/days";
import { TRADES } from "../trades/registry";
import { HEIRLOOMS } from "../trades/heirlooms";
import { buildingOf } from "../trades/stage";

type LogTab = "keepsakes" | "friends" | "tides" | "finds";

/** The heirloom grid on the finds page: columns, and the size of a cell. */
const H_COLS = 4;
const H_CELL = 38;

/** What the trades count of their rare finds (see each trade's logic), as [trade, counter in its state, label]. */
const TRADE_FINDS: readonly [string, string, string][] = [
  ["orchard", "golden", msg("Golden apples picked: {n}")],
  ["apothecary", "moons", msg("Drops of moonwater bottled: {n}")],
  ["cider", "russets", msg("Crates of russets sent down: {n}")],
  ["clams", "pearls", msg("Pearls found: {n}")],
  ["belltower", "cleans", msg("Clean peals rung: {n}")],
];

const COLS = 8;
const CELL = 18;
const RARITY_COLOR: readonly PaletteKey[] = ["8", "3", "h"];
/** Where the scrolling part starts, below the tabs and their rule. */
const VIEW_TOP = 36;
/** How far a press moves before it scrolls instead of tapping. */
const DRAG_SLOP = 4;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Logbook {
  tab: LogTab = "keepsakes";
  /** The keepsake whose line shows under the grid. */
  private picked: string | null = null;
  /** The heirloom whose line shows under its grid, on the finds page. */
  private pickedHeirloom: string | null = null;
  /** The keeper whose stories are open, on the friends tab. */
  private friend: string | null = null;
  /** How far the view is scrolled down, in pixels. */
  private scroll = 0;
  /** How tall the current page was when last drawn, to know where scrolling ends. */
  private contentH = 0;
  /** The press that may scroll the view: where it started, and whether it has moved enough to. */
  private drag: { y: number; scroll: number; moved: boolean } | null = null;

  constructor(private game: Game) {}

  /** The scrolling part of `r`: under the tabs, and above the Back button when it shows. */
  private view(r: Rect): { top: number; bottom: number } {
    return { top: r.y + VIEW_TOP, bottom: r.y + r.h - (this.friend ? 22 : 3) };
  }

  private maxScroll(r: Rect): number {
    const v = this.view(r);
    return Math.max(0, this.contentH - (v.bottom - v.top));
  }

  /** Scroll to `to` (clamped); true if the view moved, so the buttons must follow. */
  private scrollTo(to: number, r: Rect): boolean {
    const next = Math.round(Math.max(0, Math.min(this.maxScroll(r), to)));
    if (next === this.scroll) return false;
    this.scroll = next;
    return true;
  }

  /** Back to the top of a page, when another one opens. */
  private reset(): void {
    this.scroll = 0;
    this.contentH = 0;
    this.drag = null;
  }

  /** A press at `p`: if it is in the view, moving it scrolls. */
  press(p: { x: number; y: number }, r: Rect): void {
    const v = this.view(r);
    const inside = p.x >= r.x && p.x < r.x + r.w && p.y >= v.top && p.y < v.bottom;
    this.drag = inside ? { y: p.y, scroll: this.scroll, moved: false } : null;
  }

  /**
   * The press moved to `p`. Once it has moved past the slop it scrolls, and
   * returns true: the press is a drag now, not a tap.
   */
  dragTo(p: { y: number }, r: Rect, relayout: () => void): boolean {
    const d = this.drag;
    if (!d) return false;
    if (!d.moved && (Math.abs(p.y - d.y) < DRAG_SLOP || this.maxScroll(r) === 0)) return false;
    d.moved = true;
    if (this.scrollTo(d.scroll - (p.y - d.y), r)) relayout();
    return true;
  }

  /** The press ended; true if it was a drag, so it taps nothing. */
  release(): boolean {
    const moved = this.drag?.moved ?? false;
    this.drag = null;
    return moved;
  }

  /** The mouse wheel turned by `dy` pixels. */
  wheel(dy: number, r: Rect, relayout: () => void): void {
    if (this.scrollTo(this.scroll + dy, r)) relayout();
  }

  /** Keepers whose building is mended: the ones the player has met. */
  private met(): string[] {
    const st = this.game.state;
    return CHARACTERS.filter((c) => !c.home || st.restored.includes(c.home)).map((c) => c.id);
  }

  private gridX(r: Rect): number {
    return r.x + Math.floor((r.w - COLS * CELL) / 2);
  }

  /** The logbook's buttons, inside `r` (its tabs on the first row). */
  layout(ui: ButtonGroup, r: Rect, relayout: () => void): void {
    const tab = (x: number, w: number, label: string, t: LogTab) =>
      ui.add(new Button(x, r.y + 18, w, 13, label, () => {
        this.tab = t;
        this.friend = null;
        this.reset();
        relayout();
      }, { style: this.tab === t ? "primary" : "plain" }));
    // The tabs as wide as their labels, spread over the row.
    const tabs: [string, LogTab][] = [[t("Keepsakes"), "keepsakes"], [t("Friends"), "friends"], [t("Tides"), "tides"], [t("Finds"), "finds"]];
    const widths = tabs.map(([label]) => textWidth(label) + 8);
    const gap = Math.max(1, Math.floor((r.w - 16 - widths.reduce((a, b) => a + b, 0)) / (tabs.length - 1)));
    let tx = r.x + 8;
    tabs.forEach(([label, id], k) => {
      tab(tx, widths[k]!, label, id);
      tx += widths[k]! + gap;
    });
    if (this.friend) {
      ui.add(new Button(r.x + r.w - 48, r.y + r.h - 19, 40, 13, t("Back"), () => {
        this.friend = null;
        this.reset();
        relayout();
      }, { style: "primary" }));
    }
    // Tap targets in the scrolled page, cut to the part of them in view.
    const v = this.view(r);
    const s = { ...r, y: r.y - this.scroll };
    const target = (x: number, y: number, w: number, h: number, onTap: () => void) => {
      const top = Math.max(y, v.top);
      const bottom = Math.min(y + h, v.bottom);
      if (bottom - top >= 4) ui.add(new Button(x, top, w, bottom - top, "", onTap, { style: "bare" }));
    };
    if (this.tab === "keepsakes") {
      KEEPSAKES.forEach((k, i) => {
        const x = this.gridX(s) + (i % COLS) * CELL;
        const y = s.y + 48 + Math.floor(i / COLS) * CELL;
        target(x, y, CELL - 1, CELL - 1, () => {
          this.picked = k.id;
          relayout();
        });
      });
    } else if (this.tab === "finds") {
      HEIRLOOMS.forEach((h, i) => {
        const x = this.heirloomX(s) + (i % H_COLS) * H_CELL;
        const y = s.y + 48 + Math.floor(i / H_COLS) * H_CELL;
        target(x, y, H_CELL - 2, H_CELL - 2, () => {
          this.pickedHeirloom = h.id;
          relayout();
        });
      });
    } else if (this.tab === "friends" && !this.friend) {
      this.met().forEach((id, i) => {
        const stories = storiesOf(this.game.state.daily.favours, id).length;
        if (!stories) return;
        target(s.x + 6, s.y + 50 + i * 12, s.w - 12, 11, () => {
          this.friend = id;
          this.reset();
          relayout();
        });
      });
    }
  }

  draw(g: Gfx, r: Rect): void {
    drawRule(g, r.x + 8, r.y + 34, r.w - 16);
    const v = this.view(r);
    // The page is drawn scrolled up, and only shows inside the view.
    const s = { ...r, y: r.y - this.scroll };
    let bottom = 0;
    g.clip(r.x, v.top, r.w, v.bottom - v.top, () => {
      if (this.tab === "keepsakes") bottom = this.drawKeepsakes(g, s);
      else if (this.tab === "tides") bottom = this.drawTides(g, s);
      else if (this.tab === "finds") bottom = this.drawFinds(g, s);
      else if (this.friend) bottom = this.drawStories(g, s, this.friend);
      else bottom = this.drawFriends(g, s);
    });
    this.contentH = bottom - (s.y + VIEW_TOP);
    const max = this.maxScroll(r);
    if (max > 0) {
      // A thin bar at the right edge: how much of the page shows, and where.
      const vh = v.bottom - v.top;
      const th = Math.max(8, Math.round((vh * vh) / (vh + max)));
      const ty = v.top + Math.round(((vh - th) * Math.min(this.scroll, max)) / max);
      g.rect(r.x + r.w - 3, v.top, 2, vh, "e");
      g.rect(r.x + r.w - 3, ty, 2, th, "8");
    }
  }

  /** The keepsakes page; returns how far down it reaches. */
  private drawKeepsakes(g: Gfx, r: Rect): number {
    const beach = this.game.state.daily.beach;
    g.text(t("Found {n} of {all}", { n: collected(beach), all: KEEPSAKES.length }), r.x + 8, r.y + 38, "3");
    const gx = this.gridX(r);
    KEEPSAKES.forEach((k, i) => {
      const x = gx + (i % COLS) * CELL;
      const y = r.y + 48 + Math.floor(i / COLS) * CELL;
      drawSunk(g, x, y, CELL - 1, CELL - 1, this.picked === k.id ? "f" : "e");
      g.sprite(beach.found[k.id] ? keepsakeSprite(k.id) : "ks_unknown", x + 1, y + 1, { scale: 2, alpha: beach.found[k.id] ? 1 : 0.6 });
    });
    const rows = Math.ceil(KEEPSAKES.length / COLS);
    let y = r.y + 52 + rows * CELL;
    const k = KEEPSAKES.find((k) => k.id === this.picked);
    if (!k) {
      const lines = wrapText(t("The tide leaves new finds on the beach every day. Tap one to pick it up."), r.w - 16);
      lines.forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, "a"));
      return y + lines.length * LINE_H;
    }
    const n = beach.found[k.id] ?? 0;
    g.text(n ? t(k.name) : t("Not found yet"), r.x + 8, y, "b");
    g.text(t(RARITY_NAMES[k.rarity]), r.x + r.w - 8, y, RARITY_COLOR[k.rarity]!, { align: "right" });
    y += LINE_H + 2;
    if (!n) {
      if (!k.season) return y;
      g.text(t("Washes up in {season}", { season: lower(SEASON_NAMES[k.season as Season]) }), r.x + 8, y, "8");
      return y + LINE_H;
    }
    wrapText(t(k.about), r.w - 16).forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, "a"));
    y += 3 * LINE_H + 2;
    g.text(tn(n, "Found once", "Found {n} times"), r.x + 8, y, "8");
    return y + LINE_H;
  }

  private heirloomX(r: Rect): number {
    return r.x + Math.floor((r.w - H_COLS * H_CELL) / 2);
  }

  /** The finds page: heirlooms from the Sail Loft and Wool Croft, then what the trades have counted. */
  private drawFinds(g: Gfx, r: Rect): number {
    const found = this.game.state.heirlooms;
    const have = HEIRLOOMS.filter((h) => found[h.id]).length;
    g.text(t("Heirlooms: {n} of {all}", { n: have, all: HEIRLOOMS.length }), r.x + 8, r.y + 38, "3");
    const gx = this.heirloomX(r);
    HEIRLOOMS.forEach((h, i) => {
      const x = gx + (i % H_COLS) * H_CELL;
      const y = r.y + 48 + Math.floor(i / H_COLS) * H_CELL;
      const w = H_CELL - 2;
      drawSunk(g, x, y, w, w, this.pickedHeirloom === h.id ? "f" : "e");
      if (!found[h.id]) {
        g.sprite("ks_unknown", x + w / 2, y + w / 2, { center: true, scale: 2, alpha: 0.6 });
        return;
      }
      // The picture, as large as fits, square for square.
      const n = h.rows.length;
      const px = Math.floor((w - 4) / n);
      const ox = x + Math.floor((w - px * n) / 2);
      const oy = y + Math.floor((w - px * n) / 2);
      h.rows.forEach((row, rr) => [...row].forEach((ch, c) => ch !== "." && g.rect(ox + c * px, oy + rr * px, px, px, ch as PaletteKey)));
    });
    let y = r.y + 52 + Math.ceil(HEIRLOOMS.length / H_COLS) * H_CELL;
    const h = HEIRLOOMS.find((k) => k.id === this.pickedHeirloom);
    const say = (text: string, color: PaletteKey) => {
      const lines = wrapText(text, r.w - 16);
      lines.forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, color));
      y += lines.length * LINE_H;
    };
    if (!h) say(t("Old emblems of the cove's guilds turn up now and then in the Sail Loft and the Wool Croft. Tap one to see it."), "a");
    else if (!found[h.id]) say(t("Not found yet"), "b");
    else {
      const name = t(h.name);
      say(name.charAt(0).toUpperCase() + name.slice(1), "b");
      say(tn(found[h.id]!, "Found once", "Found {n} times"), "8");
    }
    // What the trades have counted, for the trades that are open.
    const open = TRADE_FINDS.filter(([id]) => this.game.state.restored.includes(buildingOf(id)));
    if (!open.length) return y;
    y += 8;
    g.text(t("From the trades"), r.x + 8, y, "3");
    y += LINE_H + 3;
    for (const [id, key, label] of open) {
      const raw = (this.game.state.trades[id] ?? {}) as Record<string, unknown>;
      const n = typeof raw[key] === "number" && Number.isFinite(raw[key]) ? Math.max(0, Math.floor(raw[key] as number)) : 0;
      const def = TRADES.find((d) => d.id === id);
      if (def) g.sprite(def.icon, r.x + 8, y - 1);
      g.text(t(label, { n }), r.x + 20, y, n ? "a" : "8");
      y += 12;
    }
    return y - 3;
  }

  /** The list of friends; returns how far down it reaches. */
  private drawFriends(g: Gfx, r: Rect): number {
    const met = this.met();
    const hearts = this.game.state.daily.favours.hearts;
    g.text(t("Hearts of friendship, from favours"), r.x + 8, r.y + 38, "3");
    met.forEach((id, i) => {
      const y = r.y + 51 + i * 12;
      const c = getCharacter(id);
      const told = storiesOf(this.game.state.daily.favours, id).length;
      g.text(t(c.name), r.x + 8, y, told ? "a" : "b");
      for (let h = 0; h < MAX_HEARTS; h++) g.sprite(h < (hearts[id] ?? 0) ? "heart" : "heart_empty", r.x + r.w - 44 + h * 7, y + 1);
      if (told) g.text(">", r.x + r.w - 9, y, "8");
    });
    const y = r.y + 54 + met.length * 12;
    if (met.length >= CHARACTERS.length) return y - 3;
    g.text(t("{n} more to meet", { n: CHARACTERS.length - met.length }), r.x + 8, y, "8");
    return y + LINE_H;
  }

  /** The tides page; returns how far down it reaches. */
  private drawTides(g: Gfx, r: Rect): number {
    const tide = this.game.state.daily.tide;
    const day = todayKey();
    const x = r.x + 8;
    let y = r.y + 40;
    g.text(springTide(day) ? t("Today: spring tide") : t("Today: neap tide"), x, y, "b");
    y += LINE_H + 2;
    const about = springTide(day)
      ? t("Around new and full moon the sea goes out furthest. The beach has more finds, and rarer ones.")
      : t("The tide turns gently today. Spring tides come around new and full moon.");
    const lines = wrapText(about, r.w - 16);
    lines.forEach((l, i) => g.text(l, x, y + i * LINE_H, "a"));
    y += lines.length * LINE_H + 8;
    g.text(t("Tide puzzle"), x, y, "b");
    y += LINE_H + 2;
    const trade = tide.day === day && tide.trade ? TRADES.find((d) => d.id === tide.trade) : undefined;
    const now = !trade ? t("The tide puzzle comes once a second trade is open.")
      : tide.solved ? t("Solved today, at the {trade}. The next comes tomorrow.", { trade: t(trade.name) })
      : t("Today at the {trade}. Look for the wave over its sign: it pays double.", { trade: t(trade.name) });
    const nl = wrapText(now, r.w - 16);
    nl.forEach((l, i) => g.text(l, x, y + i * LINE_H, "a"));
    y += nl.length * LINE_H + 8;
    g.text(t("Stamps: {n}", { n: tide.stamps }), x, y, "b");
    y += LINE_H + 2;
    // A stamp for every tide puzzle solved, up to a page full.
    const shown = Math.min(tide.stamps, 40);
    for (let i = 0; i < shown; i++) {
      const sx = x + (i % 10) * 15;
      const sy = y + Math.floor(i / 10) * 13;
      drawSunk(g, sx, sy, 13, 11, "5");
      g.sprite("tide_wave", sx + 4, sy + 4);
    }
    return y + Math.ceil(shown / 10) * 13;
  }

  /** A friend's stories; returns how far down they reach. */
  private drawStories(g: Gfx, r: Rect, id: string): number {
    const c = getCharacter(id);
    drawPortrait(g, id, r.x + 8, r.y + 39);
    g.text(c.name, r.x + 38, r.y + 42, "a");
    g.text(c.role, r.x + 38, r.y + 52, "8");
    const hearts = this.game.state.daily.favours.hearts[id] ?? 0;
    for (let h = 0; h < MAX_HEARTS; h++) g.sprite(h < hearts ? "heart" : "heart_empty", r.x + 38 + h * 7, r.y + 63);
    let y = r.y + 76;
    for (const story of storiesOf(this.game.state.daily.favours, id)) {
      const lines = wrapText(story, r.w - 16);
      lines.forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, "a"));
      y += lines.length * LINE_H + 5;
    }
    return y - 5;
  }
}
