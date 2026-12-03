// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { LOOKS } from "../art/portraits";
import { TRADES } from "../trades/registry";
import { BUILDINGS } from "./buildings";
import { CHARACTERS, hostOf } from "./characters";

describe("characters", () => {
  it("have unique ids, a portrait each and real homes", () => {
    expect(new Set(CHARACTERS.map((c) => c.id)).size).toBe(CHARACTERS.length);
    for (const c of CHARACTERS) {
      expect(LOOKS[c.id], c.id).toBeDefined();
      if (c.home) expect(BUILDINGS.some((b) => b.id === c.home), c.id).toBe(true);
    }
    expect(new Set(CHARACTERS.map((c) => c.home)).size).toBe(CHARACTERS.length);
  });

  it("give every trade a host", () => {
    for (const t of TRADES) expect(hostOf(t.id), t.id).toBeDefined();
  });
});
