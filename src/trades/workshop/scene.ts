// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Workshop screen: order cards on top, the merge board in the middle, crate and item info below. */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import type { Gfx } from "../../engine/gfx";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  CHAIN_DEFS, COLS, MAX_LEVEL, ORDER_SLOTS, ROWS, canMerge, deliver, drop, findOrderItems, itemName,
  newWorkshop, packItem, parseWorkshop, spawnFrom, spriteFor, type Order, type WorkshopState,
} from "./logic";
import "./sprites";

const CELL = 22;
const DRAG_START = 3;

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
}

export function loadWorkshop(game: Game): WorkshopState {
  const s = parseWorkshop(game.state.trades.workshop) ?? newWorkshop(freshSeed());
  game.state.trades.workshop = s;
  return s;
}

export class WorkshopScene implements Scene {
  private ws: WorkshopState;
  private ui = new ButtonGroup();
  private time = 0;
  private bx = 0;
  private by = 0;
  private crate = { x: 0, y: 0, w: 30, h: 28 };

  private downAt: Point | null = null;
  private downCell: number | null = null;
  private downOrder: number | null = null;
  private dragging = false;
  private dragPos: Point = { x: 0, y: 0 };
  private selected: number | null = null;
  private pops = new Map<number, number>();
  private floaters: Floater[] = [];
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.ws = loadWorkshop(game);
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    const extra = h - 320;
    this.bx = Math.floor((w - COLS * CELL) / 2);
    this.by = 76 + Math.floor(extra / 2);
    this.crate.x = this.bx;
    this.crate.y = this.by + ROWS * CELL + 6;
    this.ui.clear();
    this.ui.add(new Button(3, 3, 34, 11, "< TOWN", () => this.game.goTown(), { style: "quiet" }));
  }

  private persist(): void {
    this.game.state.trades.workshop = this.ws;
    this.game.save();
  }

  // ---- geometry ----

  private cellAt(p: Point): number | null {
    const x = Math.floor((p.x - this.bx) / CELL);
    const y = Math.floor((p.y - this.by) / CELL);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return y * COLS + x;
  }

  private cellPos(i: number): Point {
    return { x: this.bx + (i % COLS) * CELL, y: this.by + Math.floor(i / COLS) * CELL };
  }

  private orderRect(slot: number) {
    return { x: 4 + slot * 58, y: 19, w: 56, h: 52 };
  }

  private orderAt(p: Point): number | null {
    for (let i = 0; i < ORDER_SLOTS; i++) {
      const r = this.orderRect(i);
      if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return i;
    }
    return null;
  }

  private inCrate(p: Point): boolean {
    const c = this.crate;
    return p.x >= c.x - 2 && p.x < c.x + c.w + 2 && p.y >= c.y - 2 && p.y < c.y + c.h + 2;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.dragPos = p;
    this.dragging = false;
    const i = this.cellAt(p);
    this.downCell = i !== null && this.ws.cells[i] ? i : null;
    this.downOrder = this.orderAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    if (!this.downAt) return;
    this.dragPos = p;
    if (!this.dragging && this.downCell !== null && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > DRAG_START) {
      this.dragging = true;
      this.selected = this.downCell;
    }
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const from = this.downCell;
    if (this.dragging && from !== null) this.finishDrag(from, p);
    else if (from !== null && this.cellAt(p) === from) this.tapCell(from);
    else if (this.downOrder !== null && this.orderAt(p) === this.downOrder) this.tapOrder(this.downOrder);
    this.pointerCancel();
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
    this.downOrder = null;
    this.dragging = false;
  }

  private finishDrag(from: number, p: Point): void {
    if (this.inCrate(p)) {
      const c = this.ws.cells[from];
      const refund = packItem(this.ws, from);
      if (refund === null) {
        this.game.toasts.show(c?.kind === "gen" ? "GENERATORS STAY ON THE BOARD" : "NOTHING TO PACK");
        return;
      }
      this.reward(refund, this.crate.x + 15, this.crate.y);
      this.selected = null;
      this.persist();
      return;
    }
    const to = this.cellAt(p);
    if (to === null) return;
    const r = drop(this.ws, from, to);
    if (r === "none") return;
    this.selected = to;
    if (r === "merge") this.pops.set(to, 0);
    this.persist();
  }

  private tapCell(i: number): void {
    const c = this.ws.cells[i];
    if (!c) return;
    if (c.kind === "gen") {
      const at = spawnFrom(this.ws, i);
      if (at === null) {
        this.game.toasts.show("BOARD FULL - MERGE OR PACK ITEMS");
        return;
      }
      this.pops.set(at, 0);
      this.pops.set(i, 0);
      this.persist();
    }
    this.selected = i;
  }

  private tapOrder(slot: number): void {
    const order = this.ws.orders[slot];
    if (!order) return;
    if (!findOrderItems(this.ws, order)) {
      this.game.toasts.show(`${order.patron.toUpperCase()} IS STILL WAITING`);
      return;
    }
    const reward = deliver(this.ws, slot)!;
    const r = this.orderRect(slot);
    this.reward(reward, r.x + r.w / 2, r.y + 20);
    this.selected = null;
    this.game.toasts.show(`THANK YOU! - ${order.patron.toUpperCase()}`);
    this.persist();
  }

  private reward(b: Bundle, x: number, y: number): void {
    this.game.grant(b);
    entries(b).forEach(([id, n], k) => this.floaters.push({ text: `+${n}`, icon: RESOURCES[id].icon, x, y: y - k * 9, t: 0 }));
  }

  // ---- frame ----

  update(dt: number): void {
    this.time += dt;
    for (const [k, t] of this.pops) {
      if (t > 0.25) this.pops.delete(k);
      else this.pops.set(k, t + dt);
    }
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 1.2);
  }

  draw(g: Gfx): void {
    g.clear("b");
    // Wood-grain backdrop.
    for (let y = 0; y < g.h; y += 6) g.rect(0, y, g.w, 1, "a");

    this.drawTopBar(g);
    for (let i = 0; i < ORDER_SLOTS; i++) this.drawOrder(g, i);
    this.drawBoard(g);
    this.drawBottom(g);
    this.drawDragged(g);

    for (const f of this.floaters) {
      const y = f.y - f.t * 18;
      if (f.icon) g.sprite(f.icon, f.x - 9, y - 1);
      g.text(f.text, f.x, y, "f", { shadow: "0" });
    }
    this.ui.draw(g);
  }

  private drawTopBar(g: Gfx): void {
    g.rect(0, 0, g.w, 17, "1");
    g.rect(0, 17, g.w, 1, "0");
    g.text("WORKSHOP", 74, 6, "g", { align: "center" });
    const ids: ResourceId[] = ["timber", "iron", "cloth"];
    let x = g.w - 3;
    for (const id of [...ids].reverse()) {
      const s = String(this.game.state.resources[id]);
      g.text(s, x, 6, "6", { align: "right" });
      x -= s.length * 4 + 8;
      g.sprite(RESOURCES[id].icon, x, 5);
      x -= 4;
    }
  }

  private drawOrder(g: Gfx, slot: number): void {
    const order = this.ws.orders[slot];
    const r = this.orderRect(slot);
    if (!order) return;
    const ready = findOrderItems(this.ws, order) !== null;
    const pressed = this.downOrder === slot && !this.dragging;
    const off = pressed ? 1 : 0;
    g.rect(r.x + 1, r.y + r.h, r.w - 2, 1, "0");
    g.panel(r.x, r.y + off, r.w, r.h, ready ? "q" : "f", ready ? "n" : "a");
    g.text(order.patron, r.x + r.w / 2, r.y + 3 + off, "a", { align: "center" });
    this.drawWants(g, order, r.x, r.y + 10 + off, r.w);
    // Reward row.
    const items = entries(order.reward);
    const totalW = items.reduce((s, [, n]) => s + 9 + String(n).length * 4 + 3, -3);
    let x = r.x + Math.floor((r.w - totalW) / 2);
    for (const [id, n] of items) {
      g.sprite(RESOURCES[id].icon, x, r.y + 30 + off);
      g.text(String(n), x + 9, r.y + 31 + off, "a");
      x += 9 + String(n).length * 4 + 3;
    }
    if (ready) {
      const pulse = Math.floor(this.time * 3) % 2 === 0;
      g.panel(r.x + 10, r.y + 39 + off, r.w - 20, 10, pulse ? "g" : "h", "a", null);
      g.text("GIVE", r.x + r.w / 2, r.y + 41 + off, "a", { align: "center" });
    } else {
      g.text("WANTS", r.x + r.w / 2, r.y + 42 + off, "8", { align: "center" });
    }
  }

  private drawWants(g: Gfx, order: Order, x: number, y: number, w: number): void {
    const have = new Set<number>();
    const n = order.wants.length;
    order.wants.forEach((want, k) => {
      const cx = x + (w * (k + 1)) / (n + 1);
      g.rect(cx - 9, y, 18, 18, "e");
      g.sprite(spriteFor({ kind: "item", ...want }), cx, y + 9, { center: true });
      const i = this.ws.cells.findIndex((c, i) => !have.has(i) && c?.kind === "item" && c.chain === want.chain && c.level === want.level);
      if (i >= 0) {
        have.add(i);
        g.sprite("ui_check", cx + 4, y + 13);
      }
    });
  }

  private drawBoard(g: Gfx): void {
    const bw = COLS * CELL;
    const bh = ROWS * CELL;
    g.rect(this.bx - 3, this.by - 3, bw + 6, bh + 6, "0");
    g.rect(this.bx - 2, this.by - 2, bw + 4, bh + 4, "c");
    const dragged = this.dragging ? this.downCell : null;
    const draggedCell = dragged !== null ? this.ws.cells[dragged] ?? null : null;
    const hover = this.dragging ? this.cellAt(this.dragPos) : null;

    for (let i = 0; i < COLS * ROWS; i++) {
      const p = this.cellPos(i);
      const light = ((i % COLS) + Math.floor(i / COLS)) % 2 === 0;
      g.rect(p.x, p.y, CELL, CELL, light ? "f" : "e");
      const c = this.ws.cells[i];
      if (dragged !== null && i !== dragged && canMerge(draggedCell, c ?? null)) {
        const on = Math.floor(this.time * 4) % 2 === 0;
        g.frame(p.x, p.y, CELL, CELL, on ? "g" : "h");
      }
      if (i === hover && i !== dragged) g.frame(p.x + 1, p.y + 1, CELL - 2, CELL - 2, "a");
      if (i === this.selected && !this.dragging) g.frame(p.x, p.y, CELL, CELL, "3");
      if (!c || i === dragged) continue;
      const pop = this.pops.get(i);
      const bounce = pop !== undefined ? Math.round(Math.sin((pop / 0.25) * Math.PI) * -3) : 0;
      if (c.kind === "gen") {
        g.rect(p.x + 2, p.y + CELL - 4, CELL - 4, 2, "d");
        if (Math.floor(this.time * 1.5 + i) % 3 === 0) g.sprite("ui_spark", p.x + CELL - 6, p.y + 1);
      } else if (c.level === MAX_LEVEL) {
        g.frame(p.x + 1, p.y + 1, CELL - 2, CELL - 2, "g");
      }
      g.sprite(spriteFor(c), p.x + CELL / 2, p.y + CELL / 2 + bounce, { center: true });
    }
  }

  private drawBottom(g: Gfx): void {
    const c = this.crate;
    const hot = this.dragging && this.inCrate(this.dragPos);
    g.panel(c.x, c.y, c.w, c.h, hot ? "g" : "d", "a");
    g.sprite("res_goods", c.x + c.w / 2, c.y + 11, { center: true, scale: 2 });
    g.text("CRATE", c.x + c.w / 2, c.y + c.h + 2, "f", { align: "center" });

    const tx = c.x + c.w + 6;
    const tw = this.bx + COLS * CELL - tx;
    const sel = this.selected !== null ? this.ws.cells[this.selected] : null;
    let lines: string[];
    if (sel?.kind === "item") {
      const next = sel.level < MAX_LEVEL ? `MERGE TWO FOR: ${itemName(sel.chain, sel.level + 1)}` : "FINEST OF ITS KIND!";
      lines = [`${itemName(sel.chain, sel.level)}`, `${CHAIN_DEFS[sel.chain].name} ${sel.level}/${MAX_LEVEL}`, ...wrapText(next, tw)];
    } else if (sel?.kind === "gen") {
      lines = [CHAIN_DEFS[sel.chain].generator, ...wrapText(`TAP FOR ${CHAIN_DEFS[sel.chain].items[0]}`, tw)];
    } else {
      lines = wrapText("TAP A PILE OR BASKET FOR ITEMS. DRAG TWIN ITEMS TOGETHER TO MERGE.", tw);
    }
    lines.slice(0, 5).forEach((l, k) => g.text(l, tx, c.y + 1 + k * 7, k === 0 && sel ? "g" : "f"));
  }

  private drawDragged(g: Gfx): void {
    if (!this.dragging || this.downCell === null) return;
    const c = this.ws.cells[this.downCell];
    if (!c) return;
    g.sprite(spriteFor(c), this.dragPos.x + 1, this.dragPos.y - 5, { center: true, variant: "shadow", alpha: 0.4 });
    g.sprite(spriteFor(c), this.dragPos.x, this.dragPos.y - 8, { center: true });
  }
}
