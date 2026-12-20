// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A trade is one self-contained puzzle mini-game. To add a new one:
 *  1. create src/trades/<id>/ with an index.ts exporting a TradeDef,
 *  2. register it in src/trades/registry.ts,
 *  3. add (or reuse) the building that unlocks it in src/core/buildings.ts
 *     and its art/position in src/town/layout.ts.
 * See docs/adding-a-trade.md.
 */
import type { Game } from "../core/game";
import type { ResourceId } from "../core/resources";
import type { Scene } from "../engine/scene";
import type { Lesson } from "./lesson";

export interface TradeDef {
  id: string;
  name: string;
  /** Puzzle genre, shown in the town. */
  kind: string;
  /** Resources this trade mainly produces. Others come as a smaller trickle. */
  produces: ResourceId[];
  /** Sprite used as the trade's sign. */
  icon: string;
  /**
   * How to play, told a page at a time by the keeper of the trade's building
   * (see menu/guide.ts) the first time the trade is opened. Keep pages short:
   * about six lines of the dialog box.
   */
  intro?: readonly string[];
  /**
   * Introductions of the parts of a trade that has several (the Tavern's
   * tables), by topic: told instead of `intro` the first time the part is
   * on show (see Game.tradeTopic), with the same limits.
   */
  topics?: Readonly<Record<string, readonly string[]>>;
  /**
   * How to play, taught live on a practice board (see trades/lesson.ts):
   * played instead of `intro` the first time and from "?" in the top bar.
   */
  lesson?: Lesson;
  /** Lessons of the parts, by topic, as `topics`. */
  lessons?: Readonly<Record<string, Lesson>>;
  createScene: (game: Game) => Scene;
}
