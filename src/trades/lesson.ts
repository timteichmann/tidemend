// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A trade's tutorial (see menu/lessons.ts): the keeper explains while the
 * player plays a small, clean practice board, one move at a time. Each step
 * has a line for the keeper and, if the player has something to do, a cue:
 * the spot to tap, or where to drag from and to. Only that move is taken.
 * The step is done when `done` says so. A move that changes the puzzle but
 * isn't the one asked for puts the step's board back to try again.
 *
 * Cues are in screen pixels, as the scene's input gets them: a scene that
 * zooms its board (see TradeScene.zoom) converts with `screenRect`.
 */
import type { Rect } from "../engine/display";
import type { Game } from "../core/game";

export type { Rect };

export interface Cue {
  /** Tap here: a press and a release both inside. */
  tap?: Rect;
  /** Press inside the first, let go inside the second. */
  drag?: readonly [from: Rect, to: Rect];
  /** Lit up in place of the tap or drag spots, where those aren't what the player should see. */
  show?: readonly Rect[];
  /** Only look: lit up, with nothing to do there. */
  look?: Rect | readonly Rect[];
}

export interface LessonStep<Sc> {
  /** The keeper's words (a msg(), translated when shown). */
  say: string;
  /** What to point at, and the one move allowed; none: a word only, turned with Next. */
  cue?: (sc: Sc) => Cue | null;
  /** The move is made: on to the next step. A tap or drag cue needs this or `moves`. */
  done?: (sc: Sc) => boolean;
  /** Done once the cued move has changed the puzzle at all (where what follows is chance: cascades, say). */
  moves?: true;
  /**
   * Seconds a changed puzzle may take to become `done` (a move that plays
   * out over time) before it counts as the wrong move; none by default.
   */
  patience?: number;
  /** Seconds to let what was done play out before the next step. */
  settle?: number;
}

export interface Lesson<Sc = never> {
  /** Put the practice board into (the lesson's copy of) the game state, for the trade's scene to load. */
  setup(game: Game): void;
  steps: readonly LessonStep<Sc>[];
}

/** A lesson for scenes of type `Sc`: typed for writing it, plain for the runner. */
export function lesson<Sc>(l: Lesson<Sc>): Lesson {
  return l as unknown as Lesson;
}

/** Light up a scene's buttons with these labels (translated): as one, or each by itself if another button lies between them. */
export function buttonsCue(sc: { buttonRect(label: string): Rect | null; lessonButtons(): Rect[] }, labels: readonly string[]): Cue | null {
  const rs = labels.map((l) => sc.buttonRect(l)).filter((r): r is Rect => !!r);
  if (!rs.length) return null;
  const all = union(...rs);
  const others = sc.lessonButtons().filter((b) => !rs.some((r) => r.x === b.x && r.y === b.y));
  return { look: others.some((b) => overlaps(b, all)) ? rs : all };
}

/** One half of a two-way switch (0 left, 1 right): the setting to pick. */
export function half(r: Rect, side: 0 | 1): Rect {
  const w = Math.floor(r.w / 2);
  return side === 0 ? { ...r, w } : { ...r, x: r.x + w, w: r.w - w };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** `r` grown by `n` on every side. */
export function grow(r: Rect, n: number): Rect {
  return { x: r.x - n, y: r.y - n, w: r.w + 2 * n, h: r.h + 2 * n };
}

/** The smallest rect holding all of `rs`. */
export function union(...rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}
