// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The logbook, a page of the menu: the keepsakes found on the beach
 * (core/beach.ts) and the keepers befriended through favours
 * (core/favours.ts), with the stories they have told so far, and the tide
 * puzzles solved (core/tide.ts).
 */
import "../art/keepsakes";
import { keepsakeSprite } from "../art/keepsakes";
import { KEEPSAKES, RARITY_NAMES, collected } from "../core/beach";
import { CHARACTERS, getCharacter } from "../core/characters";
import { MAX_HEARTS, storiesOf } from "../core/favours";
import type { Game } from "../core/game";
import { LINE_H, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { Button, drawPaper, drawRule, drawSunk, type ButtonGroup } from "../engine/ui";
import { drawPortrait } from "../art/portraits";
import { springTide, todayKey } from "../core/days";
import { TRADES } from "../trades/registry";

export type LogTab = "keepsakes" | "friends" | "tides";

const COLS = 8;
const CELL = 18;
const RARITY_COLOR: readonly PaletteKey[] = ["8", "3", "h"];

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Logbook {
  tab: LogTab = "keepsakes";
  /** The keepsake whose line shows under the grid. */
  private picked: string | null = null;
  /** The keeper whose stories are open, on the friends tab. */
  private friend: string | null = null;

  constructor(private game: Game) {}

  rect(): Rect {
    const { w, h } = this.game.display;
    const bw = Math.min(172, w - 8);
    const bh = Math.min(h - 40, 270);
    return { x: Math.floor((w - bw) / 2), y: Math.floor((h - bh) / 2), w: bw, h: bh };
  }

  /** Keepers whose building is mended: the ones the player has met. */
  private met(): string[] {
    const st = this.game.state;
    return CHARACTERS.filter((c) => !c.home || st.restored.includes(c.home)).map((c) => c.id);
  }

  private gridX(r: Rect): number {
    return r.x + Math.floor((r.w - COLS * CELL) / 2);
  }

  layout(ui: ButtonGroup, relayout: () => void, back: () => void): void {
    const r = this.rect();
    const tab = (x: number, w: number, label: string, t: LogTab) =>
      ui.add(new Button(x, r.y + 18, w, 13, label, () => {
        this.tab = t;
        this.friend = null;
        relayout();
      }, { style: this.tab === t ? "primary" : "plain" }));
    tab(r.x + 8, 52, "Keepsakes", "keepsakes");
    tab(r.x + 64, 42, "Friends", "friends");
    tab(r.x + 110, 34, "Tides", "tides");
    ui.add(new Button(r.x + r.w - 48, r.y + r.h - 19, 40, 13, "Back", () => {
      if (this.friend) {
        this.friend = null;
        relayout();
      } else back();
    }, { style: "primary" }));
    if (this.tab === "keepsakes") {
      KEEPSAKES.forEach((k, i) => {
        const x = this.gridX(r) + (i % COLS) * CELL;
        const y = r.y + 48 + Math.floor(i / COLS) * CELL;
        ui.add(new Button(x, y, CELL - 1, CELL - 1, "", () => {
          this.picked = k.id;
          relayout();
        }, { style: "bare" }));
      });
    } else if (!this.friend) {
      this.met().forEach((id, i) => {
        const stories = storiesOf(this.game.state.daily.favours, id).length;
        if (!stories) return;
        ui.add(new Button(r.x + 6, r.y + 50 + i * 12, r.w - 12, 11, "", () => {
          this.friend = id;
          relayout();
        }, { style: "bare" }));
      });
    }
  }

  draw(g: Gfx): void {
    const r = this.rect();
    drawPaper(g, r.x, r.y, r.w, r.h);
    g.text("Logbook", r.x + r.w / 2, r.y + 5, "b", { align: "center" });
    drawRule(g, r.x + 8, r.y + 34, r.w - 16);
    if (this.tab === "keepsakes") this.drawKeepsakes(g, r);
    else if (this.tab === "tides") this.drawTides(g, r);
    else if (this.friend) this.drawStories(g, r, this.friend);
    else this.drawFriends(g, r);
  }

  private drawKeepsakes(g: Gfx, r: Rect): void {
    const beach = this.game.state.daily.beach;
    g.text(`Found ${collected(beach)} of ${KEEPSAKES.length}`, r.x + 8, r.y + 38, "3");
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
      wrapText("The tide leaves new finds on the beach every day. Tap one to pick it up.", r.w - 16)
        .forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, "a"));
      return;
    }
    const n = beach.found[k.id] ?? 0;
    g.text(n ? k.name : "Not found yet", r.x + 8, y, "b");
    g.text(RARITY_NAMES[k.rarity], r.x + r.w - 8, y, RARITY_COLOR[k.rarity]!, { align: "right" });
    y += LINE_H + 2;
    if (!n) {
      if (k.season) g.text(`Washes up in ${k.season}`, r.x + 8, y, "8");
      return;
    }
    wrapText(k.about, r.w - 16).forEach((l, i) => g.text(l, r.x + 8, y + i * LINE_H, "a"));
    y += 3 * LINE_H + 2;
    g.text(n === 1 ? "Found once" : `Found ${n} times`, r.x + 8, y, "8");
  }

  private drawFriends(g: Gfx, r: Rect): void {
    const met = this.met();
    const hearts = this.game.state.daily.favours.hearts;
    g.text("Hearts of friendship, from favours", r.x + 8, r.y + 38, "3");
    met.forEach((id, i) => {
      const y = r.y + 51 + i * 12;
      const c = getCharacter(id);
      const told = storiesOf(this.game.state.daily.favours, id).length;
      g.text(c.name, r.x + 8, y, told ? "a" : "b");
      for (let h = 0; h < MAX_HEARTS; h++) g.sprite(h < (hearts[id] ?? 0) ? "heart" : "heart_empty", r.x + r.w - 44 + h * 7, y + 1);
      if (told) g.text(">", r.x + r.w - 9, y, "8");
    });
    const y = r.y + 54 + met.length * 12;
    if (met.length < CHARACTERS.length) g.text(`${CHARACTERS.length - met.length} more to meet`, r.x + 8, y, "8");
  }

  private drawTides(g: Gfx, r: Rect): void {
    const tide = this.game.state.daily.tide;
    const day = todayKey();
    const x = r.x + 8;
    let y = r.y + 40;
    g.text(springTide(day) ? "Today: spring tide" : "Today: neap tide", x, y, "b");
    y += LINE_H + 2;
    const about = springTide(day)
      ? "Around new and full moon the sea goes out furthest. The beach has more finds, and rarer ones."
      : "The tide turns gently today. Spring tides come around new and full moon.";
    const lines = wrapText(about, r.w - 16);
    lines.forEach((l, i) => g.text(l, x, y + i * LINE_H, "a"));
    y += lines.length * LINE_H + 8;
    g.text("Tide puzzle", x, y, "b");
    y += LINE_H + 2;
    const trade = tide.day === day && tide.trade ? TRADES.find((t) => t.id === tide.trade) : undefined;
    const now = !trade ? "The tide puzzle comes once a second trade is open."
      : tide.solved ? `Solved today, at the ${trade.name}. The next comes tomorrow.`
      : `Today at the ${trade.name}. Look for the wave over its sign: it pays double.`;
    const nl = wrapText(now, r.w - 16);
    nl.forEach((l, i) => g.text(l, x, y + i * LINE_H, "a"));
    y += nl.length * LINE_H + 8;
    g.text(`Stamps: ${tide.stamps}`, x, y, "b");
    y += LINE_H + 2;
    // A stamp for every tide puzzle solved, up to a page full.
    const shown = Math.min(tide.stamps, 40);
    for (let i = 0; i < shown; i++) {
      const sx = x + (i % 10) * 15;
      const sy = y + Math.floor(i / 10) * 13;
      drawSunk(g, sx, sy, 13, 11, "5");
      g.sprite("tide_wave", sx + 4, sy + 4);
    }
  }

  private drawStories(g: Gfx, r: Rect, id: string): void {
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
  }
}
