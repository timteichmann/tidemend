// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How a trade shows a payout: the resources are granted (and saved) at once,
 * their icons fly up to the counters in the top bar, and each counter holds
 * back the amount still in the air, so it ticks up as the icons land. A "+n"
 * label rises from where the reward came from.
 *
 * It also keeps the bar's stage pips (see topbar.ts) in step with the
 * counters, and says so when the building's next upgrade can be paid.
 *
 * Also the arcing `Flyer` and rising `Floater` labels that trades use for
 * their own effects.
 */
import { t } from "../engine/i18n";
import { entries } from "../core/economy";
import type { Game } from "../core/game";
import { RESOURCES, RESOURCE_IDS, type Bundle, type ResourceId, type Wallet } from "../core/resources";
import { levelOf, nextUpgrade, savedFor, stageOf } from "../core/stages";
import type { Point } from "../engine/display";
import { Particles, clamp01, prune, easeInOut, easeOutQuad, lerp, rand } from "../engine/fx";
import { LINE_H, textWidth } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { buildingOf } from "./stage";
import * as topBar from "./topbar";

// ---- flyers ----

/** A flight from `from` to `to` in an arc, after `delay` seconds; `land` runs when it arrives. */
export interface Arc {
  from: Point;
  to: Point;
  /** Progress, 0 to 1. */
  t: number;
  dur: number;
  arc: number;
  delay: number;
  land?: () => void;
}

/** A sprite in flight. */
export interface Flyer extends Arc {
  sprite: string;
}

export function flyerPos(f: Arc): Point {
  const t = clamp01(f.t);
  return { x: lerp(f.from.x, f.to.x, easeInOut(t)), y: lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc };
}

/**
 * Advance flyers by `dt`, calling `each` for every one in the air. Returns the
 * ones still flying; the landed ones' `land` runs after the list is updated.
 */
export function stepFlyers<F extends Arc>(flyers: F[], dt: number, each?: (f: F) => void): F[] {
  const landed: F[] = [];
  for (const f of flyers) {
    if (f.delay > 0) {
      f.delay -= dt;
      continue;
    }
    f.t += dt / f.dur;
    each?.(f);
    if (f.t >= 1) landed.push(f);
  }
  const flying = landed.length ? flyers.filter((f) => f.t < 1) : flyers;
  for (const f of landed) f.land?.();
  return flying;
}

/** Draw a flyer's sprite; `stretch` pulls it long in mid-flight. */
export function drawFlyer(g: Gfx, f: Flyer, stretch = false): void {
  if (f.delay > 0) return;
  const { x, y } = flyerPos(f);
  if (!stretch) return g.sprite(f.sprite, x, y, { center: true });
  const s = 1 + Math.sin(clamp01(f.t) * Math.PI) * 0.05;
  g.sprite(f.sprite, x, y, { center: true, sx: 1 / s, sy: s });
}

// ---- floaters ----

/** A label that rises and blinks out; `t` counts up from 0 (negative waits). */
interface Floater {
  text: string;
  /** Drawn left of the text, which then starts at `x` instead of centring on it. */
  icon?: string;
  x: number;
  y: number;
  t: number;
  /** Defaults to "f". */
  color?: PaletteKey;
  scale?: number;
}

const FLOAT_TIME = 1.2;

class Floaters {
  list: Floater[] = [];

  /** `pop`: rise a little further, starting with a one-pixel hop. */
  constructor(private pop = false) {}

  add(f: Floater): void {
    this.list.push(f);
  }

  /** A centred label at (x, y). */
  say(text: string, x: number, y: number, color: PaletteKey, scale?: number): void {
    this.list.push({ text, x, y, t: 0, color, scale });
  }

  update(dt: number): void {
    for (const f of this.list) f.t += dt;
    prune(this.list, (f) => f.t < FLOAT_TIME);
  }

  draw(g: Gfx): void {
    for (const f of this.list) {
      if (f.t < 0) continue;
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      const k = easeOutQuad(clamp01(f.t / FLOAT_TIME));
      const hop = this.pop && f.t < 0.1 ? 1 : 0;
      const y = Math.round(f.y - k * (this.pop ? 16 : 14)) - hop;
      const color = f.color ?? "f";
      if (f.icon) {
        g.sprite(f.icon, f.x - 9, y - 1);
        g.text(f.text, f.x, y, color, { shadow: "0" });
      } else {
        g.text(f.text, f.x, y, color, { align: "center", shadow: "0", scale: f.scale });
      }
    }
  }
}

// ---- find labels ----

/**
 * The name of a rare find (a golden apple, a drop of moonwater...) on a dark
 * plate, so it reads over any tiles: it rises a little from where the find
 * was made, then blinks out. Kept inside `left`..`right` when drawn.
 */
export class FindLabel {
  private shown: { text: string; x: number; y: number; t: number } | null = null;

  /** Show `text` (already translated) rising from (x, y), after `delay` seconds. */
  say(text: string, x: number, y: number, delay = 0): void {
    this.shown = { text, x, y, t: -delay };
  }

  update(dt: number): void {
    if (this.shown && (this.shown.t += dt) > 1.6) this.shown = null;
  }

  draw(g: Gfx, left = 0, right = g.w): void {
    const b = this.shown;
    if (!b || b.t < 0 || (b.t > 1.2 && Math.floor(b.t * 20) % 2 === 0)) return;
    const w = textWidth(b.text) + 6;
    const x = Math.round(Math.max(left + w / 2, Math.min(right - w / 2, b.x)) - w / 2);
    const y = Math.round(b.y - easeOutQuad(clamp01(b.t / 0.6)) * 8);
    g.rectA(x, y - 2, w, LINE_H + 3, "0", 0.8);
    g.text(b.text, x + 3, y, "g");
  }
}

// ---- rewards ----

export interface RewardStyle {
  /** Icons start up to this far left or right of the reward's spot. */
  spread: number;
  /** Flight time of the first icon of a kind; each next one takes 0.02 s longer. */
  dur: number;
  /** Highest arc an icon flies in. */
  arc: number;
  /** Pause between kinds of resources, and between icons of one kind. */
  kindGap: number;
  iconGap: number;
  /** Icons stretch in flight and labels pop (see Floaters). */
  lively: boolean;
  /** Where the label of the `k`th resource of a reward from (x, y) goes. */
  label: (x: number, y: number, k: number) => Point;
  /** Labels wait for the reward's delay, like the icons. */
  labelWaits: boolean;
}

/** The default: an unhurried flight, labels stacked below the reward's spot. */
export const CALM: RewardStyle = {
  spread: 8, dur: 0.5, arc: 22, kindGap: 0.12, iconGap: 0.07, lively: false,
  label: (x, y, k) => ({ x: x - 8, y: y + 26 + k * 9 }), labelWaits: true,
};

/** Quicker, bouncier flights, labels stacked upwards from the reward's spot. */
export const LIVELY: RewardStyle = {
  spread: 6, dur: 0.45, arc: 25, kindGap: 0.1, iconGap: 0.06, lively: true,
  label: (x, y, k) => ({ x, y: y - k * 9 }), labelWaits: false,
};

/** At most this many icons fly per resource; each carries a share of the amount. */
const MAX_ICONS = 6;
const BUMP = 0.2;
/** Seconds per on/off of a payable upgrade's pip. */
const BLINK = 0.5;

export class Rewards {
  readonly floaters: Floaters;
  private icons: Flyer[] = [];
  /** Amounts granted but still in the air, held back from the counters. */
  private pending = new Map<ResourceId, number>();
  /** Counters lit up by a landing icon, with the time left. */
  private bumps = new Map<ResourceId, number>();
  private building: string;
  /** The top bar's buttons, kept clear of the title as it is drawn. */
  buttons: topBar.BarButtons | null = null;
  private stage: topBar.StageBadge = { stage: 1, level: 1, saved: 0, lit: false };
  /** The wallet as the counters show it: without what is still in the air. Reused every frame. */
  private landed = {} as Wallet;
  private clock = 0;
  /** Whether the next upgrade could be paid last frame; null before the first. */
  private ready: boolean | null = null;
  /** Sparks where icons land on the counters, and round a pip that can be paid. */
  private sparks = new Particles();

  /** `shown`: the resources the top bar counts. */
  constructor(private game: Game, private tradeId: string, private shown: readonly ResourceId[], private style: RewardStyle = CALM) {
    this.floaters = new Floaters(style.lively);
    this.building = buildingOf(tradeId);
  }

  /**
   * Grant `b` (perks added, see Game.grant) and show it flying up from (x, y) after `delay`. Returns what was granted.
   * `finished`: the payout is for a finished puzzle (it may solve the tide puzzle), not a share of an unfinished one.
   */
  pay(b: Bundle, x: number, y: number, delay = 0, finished = true): Bundle {
    const got = this.game.grant(b, finished);
    this.fly(got, x, y, delay, false);
    return got;
  }

  /** Keep the counters from showing `b` (already granted) until it is flown in with `fly(..., true)`. */
  hold(b: Bundle): void {
    for (const [id, n] of entries(b)) this.pending.set(id, (this.pending.get(id) ?? 0) + n);
  }

  /**
   * Fly an already granted bundle up to the counters from (x, y). Unless it
   * is `held` already, each icon holds back its share as it sets off (so the
   * counter, and the spot icons aim at, shift as they are sent).
   */
  fly(b: Bundle, x: number, y: number, delay = 0, held = true): void {
    const s = this.style;
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      const at = s.label(x, y, k);
      this.floaters.add({ text: `+${n}`, icon, x: at.x, y: at.y, t: s.labelWaits ? -delay : 0 });
      const count = Math.min(n, MAX_ICONS);
      const per = n / count;
      for (let m = 0; m < count; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        if (!held) this.pending.set(id, (this.pending.get(id) ?? 0) + amount);
        this.icons.push({
          sprite: icon, from: { x: x + rand(-s.spread, s.spread), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0,
          dur: s.dur + m * 0.02, arc: rand(10, s.arc), delay: delay + 0.12 + k * s.kindGap + m * s.iconGap,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, BUMP);
            // Resources without a counter land on the title; sparks there would hide it.
            if (!this.shown.includes(id)) return;
            const at = this.counterPos(id);
            this.sparks.burst(at.x + 1, at.y, 4, 26, { life: rand(0.2, 0.35), drag: 0.02 }, ["g", "f", "6"]);
          },
        });
      }
    });
  }

  /** The title the bar last showed: the counters are laid out to leave it room. */
  private title: string | undefined;

  counters(): topBar.Counter[] {
    return this.shown.map((id) => ({ id, amount: this.game.state.resources[id] - (this.pending.get(id) ?? 0), bump: this.bumps.has(id) }));
  }

  counterPos(id: ResourceId): Point {
    return topBar.counterPos(this.game.display.w, this.counters(), id, this.title);
  }

  update(dt: number): void {
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));
    this.floaters.update(dt);
    this.icons = stepFlyers(this.icons, dt);
    this.sparks.update(dt);
    this.updateStage(dt);
  }

  private updateStage(dt: number): void {
    const st = this.game.state;
    for (const id of RESOURCE_IDS) this.landed[id] = st.resources[id] - (this.pending.get(id) ?? 0);
    const b = this.stage;
    b.stage = Math.max(1, stageOf(st, this.building));
    b.level = Math.max(1, levelOf(st, this.building));
    b.saved = savedFor(this.landed, nextUpgrade(st, this.building));
    const ready = b.saved >= 1;
    if (ready && this.ready === false) {
      this.game.toasts.show(t("Ready to upgrade in town"));
      const at = topBar.pipPos(this.game.display.w, this.counters(), b.stage, this.title);
      this.sparks.burst(at.x, at.y, 10, 30, { life: 0.6, drag: 0.05, twinkle: true }, ["p", "q", "f", "6"]);
    }
    if (ready !== this.ready) this.clock = 0;
    this.ready = ready;
    this.clock += dt;
    b.lit = Math.floor(this.clock / BLINK) % 2 === 0;
  }

  drawIcons(g: Gfx): void {
    for (const f of this.icons) drawFlyer(g, f, this.style.lively);
  }

  /** The rising labels, and the sparks over the top bar: draw after it. */
  drawFloaters(g: Gfx): void {
    this.floaters.draw(g);
    this.sparks.draw(g);
  }

  /** The bar with the trade's `title`, or "Tide puzzle" while today's is being played and not solved yet. */
  drawTopBar(g: Gfx, title: string, color: PaletteKey): void {
    const tide = this.game.tideTrade === this.tradeId && !this.game.state.daily.tide.solved;
    this.title = tide ? t("Tide puzzle") : t(title);
    const townRight = topBar.draw(g, this.title, tide ? "5" : color, this.counters(), this.stage);
    if (this.buttons) topBar.fitButtons(this.buttons, townRight);
  }
}
