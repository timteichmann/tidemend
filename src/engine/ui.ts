// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Minimal immediate-ish UI: buttons, button groups and toasts drawn with the pixel font. */
import { audio } from "./audio";
import type { Point } from "./display";
import { easeOutBack } from "./fx";
import { CAP_H, LINE_H, textWidth, wrapText } from "./font";
import type { Gfx } from "./gfx";
import { DARK, type PaletteKey } from "./palette";

/** "bare" draws nothing: a tap target over something the scene draws itself. */
type ButtonStyle = "primary" | "plain" | "quiet" | "danger" | "bare";

const STYLES: Record<Exclude<ButtonStyle, "bare">, { fill: PaletteKey; text: PaletteKey; border: PaletteKey; hi: PaletteKey; press: PaletteKey }> = {
  primary: { fill: "g", text: "a", border: "a", hi: "f", press: "h" },
  plain: { fill: "f", text: "a", border: "a", hi: "6", press: "e" },
  quiet: { fill: "2", text: "6", border: "0", hi: "3", press: "1" },
  danger: { fill: "i", text: "6", border: "a", hi: "k", press: "j" },
};

export interface ButtonOpts {
  style?: ButtonStyle;
  enabled?: boolean;
  icon?: (g: Gfx, x: number, y: number) => void;
}

/** Labels drawn wider than their button, for the tests to catch (text in a longer language, say). */
export const overflowing = new Set<string>();

export class Button {
  style: ButtonStyle;
  enabled: boolean;
  icon?: ButtonOpts["icon"];

  constructor(
    public x: number,
    public y: number,
    public w: number,
    public h: number,
    public label: string,
    public onTap: () => void,
    o: ButtonOpts = {},
  ) {
    this.style = o.style ?? "plain";
    this.enabled = o.enabled ?? true;
    this.icon = o.icon;
  }

  contains(p: Point): boolean {
    // A little slack around small targets helps on touch screens.
    const pad = 2;
    return p.x >= this.x - pad && p.x < this.x + this.w + pad && p.y >= this.y - pad && p.y < this.y + this.h + pad;
  }

  draw(g: Gfx, pressed: boolean): void {
    if (this.style === "bare") return;
    const s = STYLES[this.style];
    const off = pressed ? 1 : 0;
    if (!pressed) {
      g.shadow(this.x, this.y, this.w, this.h, 0.2);
      g.rect(this.x + 1, this.y + this.h, this.w - 2, 1, "0");
    }
    g.panel(this.x, this.y + off, this.w, this.h, this.enabled ? (pressed ? s.press : s.fill) : "7", s.border, this.enabled && !pressed ? s.hi : null);
    const textC = this.enabled ? s.text : "8";
    const iconW = this.icon ? 9 : 0;
    // A label too long for its button beside an icon (a longer language, say): the icon says it alone.
    const iconOnly = !!this.icon && this.label !== "" && textWidth(this.label) + iconW > this.w - 2;
    const label = iconOnly ? "" : this.label;
    const tw = iconOnly ? iconW - 2 : textWidth(label) + iconW;
    if (tw > this.w - 2) overflowing.add(`${label} (${tw} > ${this.w - 2})`);
    const tx = this.x + Math.floor((this.w - tw) / 2);
    const ty = this.y + off + Math.floor((this.h - CAP_H) / 2);
    this.icon?.(g, tx, ty);
    if (label) g.text(label, tx + iconW, ty, textC);
  }
}

/** Handles press/release for a set of buttons. A tap fires only if released over the same button. */
export class ButtonGroup {
  buttons: Button[] = [];
  private pressed: Button | null = null;

  add(b: Button): Button {
    this.buttons.push(b);
    return b;
  }

  clear(): void {
    this.buttons = [];
    this.pressed = null;
  }

  down(p: Point): boolean {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i]!;
      if (b.contains(p)) {
        if (b.enabled) this.pressed = b;
        return true;
      }
    }
    return false;
  }

  move(p: Point): void {
    if (this.pressed && !this.pressed.contains(p)) this.pressed = null;
  }

  up(p: Point): boolean {
    const b = this.pressed;
    this.pressed = null;
    if (b && b.contains(p)) {
      audio.sfx("tap");
      b.onTap();
      return true;
    }
    return false;
  }

  cancel(): void {
    this.pressed = null;
  }

  draw(g: Gfx): void {
    for (const b of this.buttons) b.draw(g, b === this.pressed);
  }
}

interface Toast {
  text: string;
  t: number;
}

/** Seconds a toast takes to drop in. */
const POP = 0.2;

export class Toasts {
  private items: Toast[] = [];

  show(text: string): void {
    // The same message again keeps the one already shown up longer instead of stacking.
    const same = this.items.find((it) => it.text === text);
    if (same) {
      same.t = Math.min(same.t, POP);
      return;
    }
    this.items.push({ text, t: 0 });
    if (this.items.length > 3) this.items.shift();
  }

  update(dt: number): void {
    for (const it of this.items) it.t += dt;
    this.items = this.items.filter((it) => it.t < 2.6);
  }

  draw(g: Gfx): void {
    let y = 24;
    for (const it of this.items) {
      // One line, or two for a message wider than the screen (German's longer ones).
      const lines = textWidth(it.text) + 10 <= g.w - 4 ? [it.text] : wrapText(it.text, g.w - 14);
      const w = Math.max(...lines.map((l) => textWidth(l))) + 10;
      const h = 4 + lines.length * LINE_H;
      const x = Math.round((g.w - w) / 2);
      // Drops in from above with a little spring.
      const slide = it.t < POP ? Math.round((1 - easeOutBack(it.t / POP)) * -8) : 0;
      g.shadow(x, y + slide, w, h, 0.3);
      g.panel(x, y + slide, w, h, "1", "0", "2");
      lines.forEach((l, k) => g.text(l, g.w / 2, y + slide + 3 + k * LINE_H, "f", { align: "center" }));
      y += h + 2;
    }
  }
}

/**
 * A sheet of paper for dialogs and menus: a bevelled cream panel casting its
 * shadow down and right, with a thin rule printed just inside its edge.
 */
export function drawPaper(g: Gfx, x: number, y: number, w: number, h: number): void {
  x = Math.round(x);
  y = Math.round(y);
  g.shadow(x, y, w, h, 0.3);
  g.panel(x, y, w, h, "f", "a");
  g.rect(x + 4, y + 3, w - 8, 1, "e");
  g.rect(x + 4, y + h - 4, w - 8, 1, "e");
  g.rect(x + 3, y + 4, 1, h - 8, "e");
  g.rect(x + w - 4, y + 4, 1, h - 8, "e");
}

/** A rule engraved across paper: a dark line over a lit one. */
export function drawRule(g: Gfx, x: number, y: number, w: number): void {
  g.rect(x, y, w, 1, "e");
  g.rect(x, y + 1, w, 1, "6");
}

/** A tray sunk into paper: shaded along its top and left walls, lit along the bottom and right. */
export function drawSunk(g: Gfx, x: number, y: number, w: number, h: number, fill: PaletteKey = "e"): void {
  g.rect(x, y, w, h, fill);
  g.rect(x, y, w, 1, DARK[fill]);
  g.rect(x, y + 1, 1, h - 1, DARK[fill]);
  g.rect(x + 1, y + h - 1, w - 1, 1, "6");
  g.rect(x + w - 1, y + 1, 1, h - 2, "6");
}

/** A small arrow pointing down at (x, y), for hints. */
export function drawHintArrow(g: Gfx, x: number, y: number, c: PaletteKey): void {
  g.rect(x - 3, y - 1, 7, 1, "0");
  g.rect(x - 4, y, 9, 1, "0");
  g.rect(x - 3, y, 7, 1, c);
  g.rect(x - 3, y + 1, 7, 1, "0");
  g.rect(x - 2, y + 1, 5, 1, c);
  g.rect(x - 2, y + 2, 5, 1, "0");
  g.rect(x - 1, y + 2, 3, 1, c);
  g.rect(x - 1, y + 3, 3, 1, "0");
  g.pixel(x, y + 3, c);
  g.pixel(x, y + 4, "0");
}

/** The hint arrow turned to point right at (x, y), for a target with text above it. */
export function drawHintArrowRight(g: Gfx, x: number, y: number, c: PaletteKey): void {
  g.rect(x - 1, y - 3, 1, 7, "0");
  g.rect(x, y - 4, 1, 9, "0");
  g.rect(x, y - 3, 1, 7, c);
  g.rect(x + 1, y - 3, 1, 7, "0");
  g.rect(x + 1, y - 2, 1, 5, c);
  g.rect(x + 2, y - 2, 1, 5, "0");
  g.rect(x + 2, y - 1, 1, 3, c);
  g.rect(x + 3, y - 1, 1, 3, "0");
  g.pixel(x + 3, y, c);
  g.pixel(x + 4, y, "0");
}

/** The curled-back arrow of Undo buttons: pass as a Button's `icon`. */
export function undoIcon(g: Gfx, x: number, y: number, color: PaletteKey = "a"): void {
  g.rect(x + 1, y + 2, 1, 3, color);
  g.rect(x + 2, y + 1, 1, 5, color);
  g.rect(x + 3, y + 3, 3, 1, color);
  g.rect(x + 5, y + 4, 1, 2, color);
}
