// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { Composer, THEMES, degreeSemis, pentatonic, type NoteEvent } from "./composer";

function play(id: string, seed: number, bars: number): NoteEvent[][] {
  const c = new Composer(THEMES[id]!, seed);
  const out: NoteEvent[][] = [];
  for (let i = 0; i < bars; i++) out.push(c.nextBar());
  return out;
}

describe("composer", () => {
  it("is deterministic for a seed", () => {
    expect(play("town", 7, 60)).toEqual(play("town", 7, 60));
    expect(play("town", 7, 60)).not.toEqual(play("town", 8, 60));
  });

  it("keeps every theme in key, inside its bars and a soft range, with rests and a melody", () => {
    for (const theme of Object.values(THEMES)) {
      const bars = play(theme.id, 12345, 400);
      const scale = new Set(theme.mode.map((s) => (theme.tonic + s) % 12));
      for (const n of bars.flat()) {
        expect(scale.has(n.midi % 12), theme.id).toBe(true);
        expect(n.beat, theme.id).toBeGreaterThan(-0.05);
        expect(n.beat, theme.id).toBeLessThan(theme.beatsPerBar);
        expect(n.midi, theme.id).toBeGreaterThanOrEqual(36);
        expect(n.midi, theme.id).toBeLessThanOrEqual(86);
        expect(n.vel, theme.id).toBeGreaterThan(0);
        expect(n.vel, theme.id).toBeLessThanOrEqual(0.7);
      }
      const silent = bars.filter((b) => b.length === 0).length / bars.length;
      expect(silent, theme.id).toBeGreaterThan(0.12);
      expect(silent, theme.id).toBeLessThan(0.45);
      expect(bars.flat().some((n) => n.voice === theme.lead && n.midi >= 67), theme.id).toBe(true);
    }
  });

  it("picks the usual pentatonics and wraps degrees across octaves", () => {
    const major = THEMES.town!.mode;
    expect(pentatonic(major).map((d) => major[d])).toEqual([0, 2, 4, 7, 9]);
    const minor = THEMES.nets!.mode;
    expect(pentatonic(minor).map((d) => minor[d])).toEqual([0, 3, 5, 7, 10]);
    expect(degreeSemis(major, 7)).toBe(12);
    expect(degreeSemis(major, -1)).toBe(-1);
    expect(degreeSemis(major, 9)).toBe(16);
  });
});
