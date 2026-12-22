// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The text fit check on every scene at the design size and the smallest
 * screen on its side (320 x 180), in English and
 * German, in the worst case (the widest names, every counter at 999,999):
 * no text may run past its box, the screen or other text, be covered or cut
 * short. The full sweep over every size and data state is `npm run textfit`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pinDay } from "../../src/core/days";
import { nextRandom } from "../../src/engine/rng";
import { pinHour } from "../../src/town/daylight";
import { shotKit } from "../shotkit";
import { describeFinding, type Finding } from "../textfit";
import { WORST, runAll } from "./scenes";

/**
 * Known and waiting on a decision (see the text fit report): each needs a
 * new wording or number format, not a layout fix. Kind and text; anything
 * else that turns up fails the test.
 */
const WAITING: readonly [Finding["kind"], string][] = [
  // 999,999 of all eight resources can't fit the town bar at 180 px, nor three of them beside the Workshop's title,
  // nor two beside the Orchard's German one now that "?" sits left of MENU.
  ["offscreen", "999K"], ["nobox", "999K"], ["covered", "Workshop"], ["covered", "Werkstatt"], ["covered", "Obstgarten"],
  // German lines longer than their room.
  ["overflow", "Gezeitenrätsel: doppelter Lohn"], ["covered", "Gezeitenrätsel: doppelter Lohn"],
  ["truncated", "Nerven"], ["truncated", "Landspitze"], ["truncated", "Mittagessen der Netzflicker"], ["truncated", "zu füllen. Körbe: 0"],
  // The Lamp Room's status line stands on its shore of foam and sand, drawn a column at a time: no box to judge it by.
  ["nobox", "Tap a mirror to turn it"], ["nobox", "Spiegel antippen zum Drehen"],
];

const waiting = (f: Finding) => WAITING.some(([k, s]) => f.kind === k && f.text === s);

/**
 * On its side the town scrolls: the mark over a building at the top of the
 * town stands half off the screen, or under the header, until it is
 * scrolled down to.
 */
const SCROLLED: readonly [Finding["kind"], string][] = [["offscreen", "!"], ["covered", "!"]];
const scrolled = (f: Finding) => f.scene.startsWith("town") || f.scene.startsWith("building") ? SCROLLED.some(([k, s]) => f.kind === k && f.text === s) : false;

// The same day, the same deals and the same drifting leaves every run: a failure is the change's, not the dice's.
// (The full sweep deals afresh each time.)
beforeEach(() => {
  pinDay("2026-06-15");
  pinHour(12);
  const dice = { rngState: 1 };
  vi.spyOn(Math, "random").mockImplementation(() => nextRandom(dice));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("text fit", () => {
  for (const lang of ["en", "de"]) {
    it(`fits every text on every scene at the design size, ${lang}, worst case`, async () => {
      const kit = await shotKit();
      const r = await runAll(kit, { name: "design", w: 180, h: 320 }, lang, WORST, undefined, undefined, undefined, 8);
      expect(r.errors).toEqual([]);
      expect(r.findings.filter((f) => !waiting(f)).map(describeFinding)).toEqual([]);
    });
  }
  // After the upright ones: a run moves the trades on to their next pictures, and the waiting list knows the upright run's.
  for (const lang of ["en", "de"]) {
    it(`fits every text on every scene on the smallest screen on its side, ${lang}, worst case`, async () => {
      const kit = await shotKit();
      const r = await runAll(kit, { name: "side", w: 320, h: 180 }, lang, WORST, undefined, undefined, undefined, 8);
      expect(r.errors).toEqual([]);
      expect(r.findings.filter((f) => !waiting(f) && !scrolled(f)).map(describeFinding)).toEqual([]);
    });
  }
});
