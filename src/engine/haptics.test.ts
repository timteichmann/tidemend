// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from "vitest";
import { buzz, hapticPattern, setHaptics } from "./haptics";

describe("haptics", () => {
  afterEach(() => {
    setHaptics(true);
    vi.unstubAllGlobals();
  });

  it("buzzes for the player's sounds only, never closer than the gap", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });
    buzz("woof", 1000); // an animal, not the player
    buzz("tick", 1000); // counters ticking up
    expect(vibrate).not.toHaveBeenCalled();
    buzz("match", 2000);
    buzz("match", 2010);
    expect(vibrate).toHaveBeenCalledTimes(1);
    buzz("win", 2100);
    expect(vibrate).toHaveBeenLastCalledWith(hapticPattern("win"));
  });

  it("stays still when turned off, or where the browser can't vibrate", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });
    setHaptics(false);
    buzz("reward", 5000);
    expect(vibrate).not.toHaveBeenCalled();
    setHaptics(true);
    vi.stubGlobal("navigator", {});
    expect(() => buzz("reward", 6000)).not.toThrow();
  });
});
