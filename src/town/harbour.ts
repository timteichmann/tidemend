// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Life on the water once the harbor pier is mended. The fishing boats lie
 * east of the cargo dock at night, lanterns lit, put out at dawn down the
 * channel past the tide mill to fish in the bay all day, and come home at
 * dusk. They stay in when there is a storm.
 *
 * And once the cove has held a festival, a trading ship calls every
 * Saturday, its market day: it sails in from the west in the morning, lies
 * at the end of the pier's stem with its pennants flying, and sails off
 * before evening (after the fishing boats are out, before they come home).
 *
 * And once the town wakes, a little sailboat crosses the bay far out, beyond
 * the end of the pier, again and again.
 *
 * Where everything should be comes from the hour, so the boats are where
 * they belong whenever the town is opened; between those places they sail.
 * Positions are in the 180x320 base frame, like the rest of the town.
 *
 * Two rules keep the boats from cutting through what is in the water, the
 * same as the animals on land (animal.ts):
 * - Everything afloat is drawn by its keel row among the buildings
 *   (drawRows), so a boat behind the sandbar goes behind it and one in
 *   front of a fishing boat goes in front, floats and all.
 * - Whatever lies still in the water has a footprint (stillBlocks): the bay's
 *   buildings, the Cove Works' breakwater and ship (works.ts), and every boat
 *   at rest with its floats, or where it will lie once it gets there. The
 *   ducks and the seal swim round the same footprints (animal.ts Ground). The sailboat, which wanders, steers round them
 *   (detour), so it passes clearly behind or in front, never with its hull
 *   among them, and if one is marked out round it, it gets off. The fishing boats and the trader
 *   keep to their set courses, which are laid out clear of all of these.
 */
import { rand, sway } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { defineSprite } from "../engine/sprites";
import { detour, type Block, type Pt } from "./animal";
import { PLACEMENTS, footprint, type TownFrame } from "./layout";
import { SHORE_Y } from "./scenery";

defineSprite("harbour_boat", [
  "......0.......",
  "......00......",
  "......0h0.....",
  "......0hh0....",
  "......0hhi0...",
  "......0hhhi0..",
  "......0hhhii0.",
  "......0iiiiii0",
  "......0.......",
  ".000000000000.",
  "0ccccccccccc60",
  ".0bbbbbbbbbb0.",
  "..0000000000..",
]);
defineSprite("harbour_boat_furled", [
  "......0.......",
  "......0.......",
  "......0.......",
  "......0.......",
  "......0.......",
  "......0.......",
  "......0.......",
  "......0iihi0..",
  "......0.000...",
  ".000000000000.",
  "0ccccccccccc60",
  ".0bbbbbbbbbb0.",
  "..0000000000..",
]);
defineSprite("harbour_trader", [
  ".......0...........0........",
  ".....000000.....000000000...",
  ".....0fffs0.....0fffffffs0..",
  ".....0iiis0.....0iiiiiiis0..",
  ".....0fffs0.....0fffffffs0..",
  "....00000000...00000000000..",
  "....0ffffss0...0ffffffffs0..",
  "....0iiiiis0...0iiiiiiiis0..",
  "....0ffffss0...0ffffffffs0..",
  "....0sssss0.....0sssssss0...",
  ".....00000.......0000000....",
  ".......0...........0........",
  "0000000000000000000000000000",
  "0dbbbbbbbbbbbbbbbbbbbbbbbbd0",
  ".0gggggggggggggggggggggggg0.",
  ".0aa0aaaa0aaaa0aaaa0aaaaaa0.",
  "..0aaaaaaaaaaaaaaaaaaaaaa0..",
  "...0000000000000000000000...",
]);

// The town's own little sailboat; its keel is the bottom row of ink.
defineSprite("town_sailboat", [
  "......00........",
  "......0d0.......",
  "......0d60......",
  "......0d660.....",
  "......0d6s60....",
  "......0d66s60...",
  "......0d6s6660..",
  "......0d666s660.",
  "......0d6s66ss60",
  "......0drrrrrrr0",
  "......0d0000000.",
  "..000000000000..",
  ".0eiiiiiiiiiie0.",
  "..0dddddddddd0..",
  "...0000000000...",
  "................",
]);

const BOAT_W = 14;
const BOAT_H = 13;
const TRADER_W = 28;
const TRADER_H = 18;
/** Masts of the trader (sprite columns) and the sprite's top, where its pennants fly. */
const TRADER_MASTS = [7, 19];

/** Where each boat lies at night, east of the cargo dock, and fishes by day: the middle of its keel. */
const MOORINGS: Pt[] = [{ x: 139, y: SHORE_Y + 20 }, { x: 154, y: SHORE_Y + 21 }, { x: 169, y: SHORE_Y + 20 }];
const GROUNDS: Pt[] = [{ x: 68, y: SHORE_Y + 82 }, { x: 116, y: SHORE_Y + 80 }, { x: 160, y: SHORE_Y + 84 }];
/** Down the channel between the cargo dock and the tide mill, and back up it. */
const CHANNEL: Pt[] = [{ x: 136, y: SHORE_Y + 40 }, { x: 136, y: SHORE_Y + 72 }];
/** The trader's keel, alongside the end of the pier's stem. */
const BERTH: Pt = { x: 92, y: SHORE_Y + 76 };

const blockKey = (b: Block) => `${b.x0},${b.y0},${b.x1},${b.y1}`;

/** Hours the boats put out and come in, a little apart. */
export function boatHours(i: number): [number, number] {
  return [6 + i * 0.3, 19 + i * 0.3];
}
/** The trader's stay. */
export const TRADER_HOURS = [9, 18] as const;

/** Sailing speed, pixels a second. */
const SPEED = 9;

/** The sailboat's keel row when nothing is in its way, and how slowly it goes. */
const SAIL_LANE = SHORE_Y + 82;
const SAIL_SPEED = 2;
/** Its sprite's middle and keel (sprite columns and rows), and half its hull's width. */
const SAIL_MID = 8;
const SAIL_KEEL = 14;
const SAIL_HALF = 7;
/** How far past the screen's edges it sails before turning up on the far side again. */
const SAIL_OFF = 30;

/** Rows of water a hull covers back from its keel; its floats lie up to two rows in front. */
const HULL = 3;
const FLOATS = 2;

/**
 * What stands in the bay (base frame, inclusive): each building's ground
 * below the shore, from layout.ts's footprints, so the pier counts only its
 * stem. Nothing afloat sails with its keel inside one.
 */
const BAY: readonly Block[] = PLACEMENTS.flatMap(footprint)
  .filter((r) => r.y + r.h > SHORE_Y)
  .map((r) => ({ x0: r.x, x1: r.x + r.w - 1, y0: Math.max(r.y, SHORE_Y), y1: r.y + r.h - 1 }));

interface Vessel {
  x: number;
  y: number;
  dir: 1 | -1;
  /** Corners still to sail to. */
  path: Pt[];
  /** Where it is or is headed: home (moored / gone), or away (fishing / berthed). */
  away: boolean;
  /** Bobs out of step with the others. */
  phase: number;
}

export interface HarbourWorld {
  /** The hour shown (daylight.ts). */
  hour: number;
  /** The pier is mended: there are boats. */
  pier: boolean;
  /** Mended buildings, so how many boats: 1 to 3. */
  stage: number;
  /** A storm is blowing: the boats stay in. */
  storm: boolean;
  /** More that stands in the water: the Cove Works' (works.ts worksBlocks). */
  water?: readonly Block[];
  /** The trader calls today. */
  market: boolean;
}

/** Saturdays, once a festival has been held. */
export function traderCalls(day: string, festivals: number): boolean {
  return festivals > 0 && new Date(`${day}T12:00:00Z`).getUTCDay() === 6;
}

export class Harbour {
  private boats: Vessel[] = MOORINGS.map((m, i) => ({ x: m.x, y: m.y, dir: 1, path: [], away: false, phase: i * 2.1 }));
  private trader: Vessel = { x: -40, y: BERTH.y, dir: 1, path: [], away: false, phase: 0.7 };
  /** The little sailboat, and the still water it last steered round. */
  private yacht: Vessel = { x: 0, y: SAIL_LANE, dir: 1, path: [], away: false, phase: 0 };
  private yachtShown = false;
  private steered = "";
  /** What lies still in the water as of the last step, and a key that changes with it. */
  private still: Block[] = [...BAY];
  private stillKey = "";
  private started = false;
  private time = 0;
  private count = 0;

  constructor(private f: TownFrame) {}

  resize(f: TownFrame): void {
    this.f = f;
  }

  /** The trader is at the pier or on its way there or away. */
  get traderShown(): boolean {
    return this.trader.away || this.trader.path.length > 0;
  }

  step(dt: number, w: HarbourWorld): void {
    this.time += dt;
    this.count = w.pier ? (w.stage >= 2 ? 3 : w.stage >= 1 ? 2 : 1) : 0;
    const offLeft = -this.f.ox - TRADER_W;
    this.boats.forEach((b, i) => {
      const [out, home] = boatHours(i);
      const want = i < this.count && !w.storm && w.hour >= out && w.hour < home;
      if (!this.started) Object.assign(b, want ? GROUNDS[i]! : MOORINGS[i]!, { away: want, path: [] });
      else if (want !== b.away) {
        b.away = want;
        b.path = want ? [...CHANNEL, GROUNDS[i]!] : [...CHANNEL].reverse().concat(MOORINGS[i]!);
        // Caught on the way: start from the nearest corner of the course.
        if (!want && b.y < CHANNEL[0]!.y) b.path = [MOORINGS[i]!];
      }
      this.sail(b, dt);
    });
    const t = this.trader;
    const call = w.pier && w.market && w.hour >= TRADER_HOURS[0] && w.hour < TRADER_HOURS[1];
    if (!this.started) Object.assign(t, call ? BERTH : { x: offLeft, y: BERTH.y }, { away: call, path: [], dir: 1 });
    else if (call !== t.away) {
      t.away = call;
      // In from the west and back out the same way (or turned back, if it was still leaving).
      t.path = call ? [{ x: BERTH.x, y: BERTH.y }] : [{ x: offLeft, y: BERTH.y }];
    }
    this.sail(t, dt);
    this.still = this.lyingStill(w.water ?? []);
    this.stillKey = this.still.map(blockKey).join(" ");
    this.yachtShown = w.stage >= 1;
    if (!this.started) this.launch();
    else if (this.yachtShown) this.cruise(dt);
    this.started = true;
  }

  /** The screen's edges, in the design area's columns. */
  private get edges(): [number, number] {
    return [-this.f.ox, this.f.w - this.f.ox];
  }

  /** The sailboat, put somewhere along its way across the bay. */
  private launch(): void {
    const [left, right] = this.edges;
    const at = rand(left, right);
    this.restart();
    // Sail it there along its course, so it starts clear of what is in the water.
    for (let n = 0; n < 400 && this.yacht.x < at && this.yacht.path.length; n++) this.sail(this.yacht, 1 / SAIL_SPEED, SAIL_SPEED);
  }

  /** Back off the left edge, with a fresh course across. */
  private restart(): void {
    const y = this.yacht;
    y.x = this.edges[0] - SAIL_OFF;
    y.y = SAIL_LANE;
    this.steer();
  }

  /** A course for the sailboat to the right edge, round all the still water. */
  private steer(): void {
    const y = this.yacht;
    const still = this.still;
    this.steered = this.stillKey;
    // Widened by half the hull, and its depth in front, so all of the hull keeps off.
    const blocks = still.map((b) => ({ x0: b.x0 - SAIL_HALF, x1: b.x1 + SAIL_HALF, y0: b.y0, y1: b.y1 + HULL }));
    // Caught on one (a boat is coming to rest there): first straight off it, behind or in front, the nearer way.
    const on = blocks.find((b) => y.x >= b.x0 && y.x <= b.x1 && y.y >= b.y0 && y.y <= b.y1);
    const off = on ? [{ x: y.x, y: y.y - on.y0 < on.y1 - y.y ? on.y0 - 1 : on.y1 + 1 }] : [];
    y.path = [...off, ...detour(off[0] ?? y, [{ x: this.edges[1] + SAIL_OFF, y: SAIL_LANE }], blocks)];
  }

  private cruise(dt: number): void {
    const y = this.yacht;
    // Something came to rest or set off: steer afresh from here.
    if (this.stillKey !== this.steered) this.steer();
    this.sail(y, dt, SAIL_SPEED);
    if (!y.path.length) this.restart();
  }

  /**
   * The water a boat covers where it rests, or will once there: its hull's
   * rows back from the keel, and its floats while it fishes.
   */
  private restBlock(v: Vessel, w: number, floats: boolean): Block {
    const at = v.path[v.path.length - 1] ?? v;
    // It ends facing the way of its last leg.
    const prev = v.path[v.path.length - 2] ?? v;
    const dir = Math.abs(at.x - prev.x) > 0.5 ? Math.sign(at.x - prev.x) : v.dir;
    let x0 = Math.round(at.x - w / 2);
    let x1 = x0 + w - 1;
    // The floats lie out to 9 columns off the side it faces (see drawBoat).
    if (floats) [x0, x1] = dir > 0 ? [x0, x1 + 9] : [x0 - 9, x1];
    return { x0, x1, y0: Math.round(at.y) - HULL, y1: Math.round(at.y) + FLOATS };
  }

  /**
   * Everything lying still in the water, or about to, as of the last step,
   * which a wandering boat or a swimmer steers round (base frame); and a key
   * that changes whenever it does.
   */
  stillBlocks(): readonly Block[] {
    return this.still;
  }

  get stillVersion(): string {
    return this.stillKey;
  }

  private lyingStill(more: readonly Block[]): Block[] {
    const out = [...BAY, ...more];
    this.boats.forEach((b, i) => {
      if (i < this.count) out.push(this.restBlock(b, BOAT_W, b.away));
    });
    // The trader only rests at the pier; leaving, it sails off the screen.
    if (this.trader.away) out.push(this.restBlock(this.trader, TRADER_W, false));
    return out;
  }

  private sail(v: Vessel, dt: number, speed = SPEED): void {
    let move = speed * dt;
    while (move > 0 && v.path.length) {
      const p = v.path[0]!;
      const dx = p.x - v.x;
      const dy = p.y - v.y;
      const d = Math.hypot(dx, dy);
      if (Math.abs(dx) > 0.5) v.dir = dx > 0 ? 1 : -1;
      if (d <= move) {
        v.x = p.x;
        v.y = p.y;
        v.path.shift();
        move -= d;
      } else {
        v.x += (dx / d) * move;
        v.y += (dy / d) * move;
        move = 0;
      }
    }
    // Moored boats lie with their bows to the land's right; the trader faces the way it came in.
    if (!v.path.length && !v.away && v !== this.trader) v.dir = 1;
  }

  private bob(v: Vessel, rate = 1.4): number {
    return Math.round(Math.sin(this.time * rate + v.phase) * 0.8);
  }

  /**
   * Everything afloat whose keel is on screen rows `from` <= y < `to`, back to
   * front. The scene calls this between the buildings, like the critters, so
   * each boat goes behind what stands in front of it.
   */
  drawRows(g: Gfx, from: number, to: number): void {
    const f = this.f;
    const keel = (v: Vessel) => Math.round(f.y(v.y));
    const list: { row: number; draw: () => void }[] = [];
    if (this.traderShown) list.push({ row: keel(this.trader), draw: () => this.drawTrader(g) });
    for (const [i, b] of this.boats.entries()) if (i < this.count) list.push({ row: keel(b), draw: () => this.drawBoat(g, b, i) });
    if (this.yachtShown) list.push({ row: keel(this.yacht), draw: () => this.drawYacht(g) });
    list.sort((p, q) => p.row - q.row);
    for (const it of list) if (it.row >= from && it.row < to) it.draw();
  }

  private drawYacht(g: Gfx): void {
    const y = this.yacht;
    const bob = Math.round(Math.sin(this.time * 0.8));
    g.sprite("town_sailboat", Math.round(y.x) - SAIL_MID, Math.round(this.f.y(y.y)) - SAIL_KEEL + bob);
  }

  private drawTrader(g: Gfx): void {
    const f = this.f;
    const t = this.trader;
    const x = Math.round(t.x - TRADER_W / 2);
    const keel = Math.round(f.y(t.y)) + this.bob(t, 0.9);
    g.ellipse(x + TRADER_W / 2 + 2, keel + 1, TRADER_W / 2 + 1, 2, "0", 0.22);
    g.sprite("harbour_trader", x, keel - TRADER_H + 1, { flipX: t.dir < 0 });
    // Pennants streaming from the mastheads in festival colours.
    const flags: PaletteKey[] = ["i", "g", "4"];
    TRADER_MASTS.forEach((m, k) => {
      const mx = t.dir < 0 ? x + TRADER_W - 1 - m : x + m;
      const top = keel - TRADER_H + 1;
      const back = -t.dir;
      const len = 4 + k;
      for (let i = 1; i <= len; i++) {
        const wave = sway(this.time * 2, mx + i * 7, 1);
        g.pixel(mx + back * i, top + (i > len / 2 ? wave : 0), flags[(k + Math.floor(i / 2)) % flags.length]!);
      }
    });
  }

  private drawBoat(g: Gfx, b: Vessel, i: number): void {
    const moving = b.path.length > 0;
    const fishing = b.away && !moving;
    const x = Math.round(b.x - BOAT_W / 2);
    const keel = Math.round(this.f.y(b.y)) + this.bob(b);
    g.ellipse(x + BOAT_W / 2 + 1, keel + 1, BOAT_W / 2, 1, "0", 0.2);
    // Under sail on the way; furled at the pier and while hauling the nets.
    g.sprite(moving ? "harbour_boat" : "harbour_boat_furled", x, keel - BOAT_H + 1, { flipX: b.dir < 0 });
    if (moving) {
      // A little wake behind.
      const wx = b.dir > 0 ? x - 2 : x + BOAT_W + 1;
      g.rectA(wx, keel, 2, 1, "5", 0.7);
      g.rectA(wx - b.dir * 3, keel + 1, 2, 1, "5", 0.4);
    }
    if (fishing) {
      // The net line over the side, and floats on the water beside the boat.
      const side = b.dir > 0 ? x + BOAT_W : x - 1;
      g.pixel(side, keel - 2, "0");
      for (let k = 0; k < 3; k++) g.pixel(side + b.dir * (2 + k * 3), keel + 1 + (k % 2), Math.floor(this.time * 1.5 + k + i) % 4 ? "g" : "i");
    }
  }

  /** Over the night shade: each boat's masthead lantern, and the trader's stern light. */
  drawLights(g: Gfx, night: number): void {
    if (night <= 0) return;
    const f = this.f;
    for (const [i, b] of this.boats.entries()) {
      if (i >= this.count) continue;
      const x = Math.round(b.x - BOAT_W / 2) + 6;
      const y = Math.round(f.y(b.y)) + this.bob(b) - BOAT_H + 2;
      g.ellipse(x, y, 3, 3, "g", 0.18 * night);
      g.rectA(x, y, 1, 1, "g", night);
      // Its reflection, shimmering on the water.
      const k = Math.floor(this.time * 3 + i) % 2;
      g.rectA(x - k, Math.round(f.y(b.y)) + 3, 1 + k, 1, "g", 0.35 * night);
    }
    if (this.traderShown) {
      const t = this.trader;
      const x = Math.round(t.x - TRADER_W / 2) + (t.dir < 0 ? TRADER_W - 3 : 2);
      const y = Math.round(f.y(t.y)) - 5;
      g.ellipse(x, y, 3, 3, "g", 0.18 * night);
      g.rectA(x, y, 1, 1, "g", night);
    }
  }
}
