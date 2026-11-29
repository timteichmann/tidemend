// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { Composer, THEMES, degreeSemis, pentatonic, type NoteEvent } from "./composer";

function play(id: string, seed: number, bars: number): { bars: NoteEvent[][]; seconds: number } {
  const c = new Composer(THEMES[id]!, seed);
  const out: NoteEvent[][] = [];
  for (let i = 0; i < bars; i++) out.push(c.nextBar());
  return { bars: out, seconds: bars * c.barSeconds };
}

describe("composer", () => {
  it("is deterministic for a seed", () => {
    expect(play("town", 7, 60).bars).toEqual(play("town", 7, 60).bars);
    expect(play("town", 7, 60).bars).not.toEqual(play("town", 8, 60).bars);
  });

  for (const theme of Object.values(THEMES)) {
    describe(theme.id, () => {
      const { bars, seconds } = play(theme.id, 12345, 400);
      const notes = bars.flat();
      const scale = new Set(theme.mode.map((s) => (theme.tonic + s) % 12));

      it("stays in key", () => {
        for (const n of notes) expect(scale.has(n.midi % 12)).toBe(true);
      });

      it("keeps notes inside each bar and in a soft range", () => {
        for (const n of notes) {
          expect(n.beat).toBeGreaterThan(-0.05);
          expect(n.beat).toBeLessThan(theme.beatsPerBar);
          expect(n.midi).toBeGreaterThanOrEqual(36);
          expect(n.midi).toBeLessThanOrEqual(86);
          expect(n.vel).toBeGreaterThan(0);
          expect(n.vel).toBeLessThanOrEqual(0.7);
        }
      });

      it("rests regularly: about a fifth of the time is silence", () => {
        const silent = bars.filter((b) => b.length === 0).length / bars.length;
        expect(silent).toBeGreaterThan(0.12);
        expect(silent).toBeLessThan(0.45);
        // And there is a melody at all.
        expect(notes.some((n) => n.voice === theme.lead && n.midi >= 67)).toBe(true);
        expect(seconds).toBeGreaterThan(600);
      });
    });
  }
});

describe("scales", () => {
  it("picks the usual pentatonics", () => {
    const major = THEMES.town!.mode;
    expect(pentatonic(major).map((d) => major[d])).toEqual([0, 2, 4, 7, 9]);
    const minor = THEMES.nets!.mode;
    expect(pentatonic(minor).map((d) => minor[d])).toEqual([0, 3, 5, 7, 10]);
  });

  it("wraps degrees across octaves", () => {
    const major = THEMES.town!.mode;
    expect(degreeSemis(major, 7)).toBe(12);
    expect(degreeSemis(major, -1)).toBe(-1);
    expect(degreeSemis(major, 9)).toBe(16);
  });
});
