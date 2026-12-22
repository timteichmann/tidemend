// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BackGesture } from "./back";

/** A page whose history steps back only once `land` is called, as in browsers. */
function setup(start: unknown[] = [null]) {
  const entries = [...start];
  let steps = 0;
  let pop = () => {};
  const page = { trade: false, left: 0, entries };
  const history = {
    get state() { return entries[entries.length - 1]; },
    pushState: (s: unknown) => void entries.push(s),
    back: () => void steps++,
  };
  const gesture = new BackGesture({ history, addEventListener: (_, fn) => (pop = fn) }, () => page.trade, () => {
    page.left++;
    show(false);
  });
  const land = () => {
    for (; steps > 0; steps--) {
      entries.pop();
      pop();
    }
  };
  const show = (trade: boolean) => {
    page.trade = trade;
    gesture.sync();
  };
  const swipe = () => {
    steps++;
    land();
  };
  return { page, show, swipe, land };
}

describe("the system's way back", () => {
  it("leads from a trade to town, and leaves nothing behind", () => {
    const { page, show, swipe } = setup();
    show(true);
    expect(page.entries).toHaveLength(2);
    swipe();
    expect(page).toMatchObject({ trade: false, left: 1 });
    expect(page.entries).toHaveLength(1);
  });

  it("keeps one entry however often a trade is opened and left by its button", () => {
    const { page, show, land } = setup();
    for (let k = 0; k < 3; k++) {
      show(true);
      show(true); // a lesson opens the trade over itself
      show(false);
      land();
    }
    expect(page.entries).toEqual([null]);
    expect(page.left).toBe(0);
  });

  it("holds when a trade is opened before the last step back has landed", () => {
    const { page, show, land, swipe } = setup();
    show(true);
    show(false);
    show(true);
    land();
    expect(page).toMatchObject({ trade: true, left: 0 });
    expect(page.entries).toHaveLength(2);
    swipe();
    expect(page.trade).toBe(false);
  });

  it("drops the entry left over when the page was reloaded inside a trade", () => {
    const { page, land } = setup([null, "tidemend:trade"]);
    land();
    expect(page.entries).toEqual([null]);
  });
});
