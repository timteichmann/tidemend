// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { viewTurn } from "./view";

describe("view setting", () => {
  it("never turns the game on Auto", () => {
    for (const angle of [0, 90, 180, 270]) {
      expect(viewTurn(1080, 2400, "auto", angle)).toBe(0);
      expect(viewTurn(2400, 1080, "auto", angle)).toBe(0);
    }
  });

  it("doesn't turn it when the screen already is as chosen", () => {
    expect(viewTurn(1080, 2400, "portrait", 0)).toBe(0);
    expect(viewTurn(2400, 1080, "landscape", 90)).toBe(0);
    expect(viewTurn(2400, 1080, "landscape", 270)).toBe(0);
  });

  it("turns it back against the browser on a screen on its side, Portrait chosen", () => {
    // Turned left (90): the page turned a quarter clockwise on the glass; the game turns back.
    expect(viewTurn(2400, 1080, "portrait", 90)).toBe(-90);
    expect(viewTurn(2400, 1080, "portrait", 270)).toBe(90);
  });

  it("turns it a quarter clockwise on an upright screen, Landscape chosen", () => {
    expect(viewTurn(1080, 2400, "landscape", 0)).toBe(90);
  });
});
