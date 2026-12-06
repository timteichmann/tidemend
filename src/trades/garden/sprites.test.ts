// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { HERBS, flowerNumberMap } from "./sprites";

describe("flower numbers", () => {
  for (const blossom of [true, false]) {
    it(`fit a seed packet on a 9x9 plot and are outlined in ink at every size${blossom ? ", with a blossom" : ""}`, () => {
      for (let v = 1; v <= 9; v++) {
        const m = flowerNumberMap(v, blossom);
        // The narrowest packet is 19 px wide (18 inside its gap) and 22 tall.
        expect(m.iw).toBeLessThanOrEqual(18);
        expect(m.ih).toBeLessThanOrEqual(22);
        for (const scale of [2, 3, 4]) outlined(v, flowerNumberMap(v, blossom, scale));
      }
    });
  }
});

/** Every pixel is in the herb's tones or ink, and colour never touches a clear pixel. */
function outlined(v: number, m: ReturnType<typeof flowerNumberMap>): void {
  const herb = HERBS[v - 1]!;
  const tones = new Set(["0", herb.color, herb.light, herb.dark, herb.eye]);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= m.iw || y >= m.ih ? null : m.px[y * m.iw + x]);
  for (let y = 0; y < m.ih; y++) {
    for (let x = 0; x < m.iw; x++) {
      const k = at(x, y);
      if (!k) continue;
      expect(tones.has(k)).toBe(true);
      // Colour never touches a clear pixel: there is always ink between.
      if (k !== "0") for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) expect(at(x + dx, y + dy)).not.toBeNull();
    }
  }
}
