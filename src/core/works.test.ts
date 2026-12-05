// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { LOGICAL_W } from "../engine/display";
import { wrapText } from "../engine/font";
import { BUILDINGS } from "./buildings";
import { RESOURCE_IDS, emptyWallet } from "./resources";
import { newGameState, parseState } from "./state";
import {
  CARGO_EACH, FIRST_SWAP, MAX_CRATES, cratesWaiting, FOUNTAIN_EVERY, UNLOCK_AFTER, WORKS, cargoReady, contribute, contributeAll, currentWork, exchange,
  exchangeRate, festivalCost, finishProject, isFunded, parseWorks, projectCost, stillNeeded, takeCargo, withPerks,
  worksUnlocked,
} from "./works";

function rich(n = 1e5) {
  const s = newGameState();
  for (const id of RESOURCE_IDS) s.resources[id] = n;
  return s;
}

/** Finish the first `n` works of the ladder. */
function build(s: ReturnType<typeof rich>, n: number) {
  for (let k = 0; k < n; k++) {
    contributeAll(s);
    expect(finishProject(s.works)?.kind).toBe("work");
  }
}

describe("cove works", () => {
  it("every work needs every resource, and they grow along the ladder", () => {
    let last = 0;
    for (const w of WORKS) {
      for (const id of RESOURCE_IDS) expect(w.cost[id], `${w.id} ${id}`).toBeGreaterThan(0);
      const total = RESOURCE_IDS.reduce((s, id) => s + w.cost[id], 0);
      expect(total, w.id).toBeGreaterThan(last);
      last = total;
    }
  });

  it("opens after a few mended buildings", () => {
    const s = newGameState();
    expect(worksUnlocked(s)).toBe(false);
    s.restored.push(...BUILDINGS.filter((b) => !b.startsRestored).slice(0, UNLOCK_AFTER).map((b) => b.id));
    expect(worksUnlocked(s)).toBe(true);
  });

  it("takes payment in bits, never more than needed or held", () => {
    const s = newGameState();
    s.resources.timber = 4;
    expect(contribute(s, "timber")).toBe(4);
    expect(s.resources.timber).toBe(0);
    expect(stillNeeded(s.works, "timber")).toBe(WORKS[0]!.cost.timber - 4);
    s.resources.timber = 5000;
    contribute(s, "timber");
    expect(stillNeeded(s.works, "timber")).toBe(0);
    expect(s.resources.timber).toBe(5000 - (WORKS[0]!.cost.timber - 4));
    expect(finishProject(s.works)).toBeNull();
  });

  it("walks the ladder, then holds festivals with rising costs", () => {
    const s = rich(1e6);
    build(s, WORKS.length);
    expect(currentWork(s.works)).toBeNull();
    expect(projectCost(s.works)).toEqual(festivalCost(0));
    contributeAll(s);
    expect(isFunded(s.works)).toBe(true);
    expect(finishProject(s.works)).toEqual({ kind: "festival", n: 1 });
    expect(festivalCost(1).fish).toBeGreaterThan(festivalCost(0).fish);
    expect(s.works.given).toEqual(emptyWallet());
  });

  it("exchanges at a steep loss, better with every work", () => {
    const s = newGameState();
    expect(exchangeRate(s.works)).toBe(FIRST_SWAP);
    s.resources.fish = 35;
    expect(exchange(s, "fish", "goods", 5)).toBe(3);
    expect(s.resources).toMatchObject({ fish: 5, goods: 3 });
    expect(exchange(s, "goods", "goods")).toBe(0);
    const r = rich(1e6);
    const rates = [exchangeRate(r.works)];
    for (let k = 0; k < WORKS.length; k++) {
      build(r, 1);
      rates.push(exchangeRate(r.works));
    }
    expect(rates).toEqual([10, 6, 5, 4, 3, 2]);
  });

  it("the works take a long while: thousands of each resource", () => {
    for (const w of WORKS) for (const id of RESOURCE_IDS) expect(w.cost[id], `${w.id} ${id}`).toBeGreaterThanOrEqual(300);
    expect(festivalCost(0).timber).toBe(800);
  });

  it("each perk with its exchange rate fits the board's three lines", () => {
    for (const w of WORKS) expect(wrapText(`Perk: ${w.perk} Exchange ${w.swap} for 1.`, LOGICAL_W - 12).length, w.id).toBeLessThanOrEqual(3);
  });

  it("perks add to payouts once their work is finished", () => {
    const s = rich();
    expect(withPerks(s, { timber: 3, fish: 1 })).toEqual({ timber: 3, fish: 1 });
    build(s, 2); // lamps
    expect(withPerks(s, { timber: 3, fish: 1 })).toEqual({ timber: 4, fish: 1 });
    expect(withPerks(s, {})).toEqual({});
  });

  it("the windmill brings other resources in turn, the fountain the scarcest", () => {
    const s = rich();
    build(s, 4);
    s.works.payouts = 0;
    s.resources.herbs = 0;
    const got = [];
    for (let k = 0; k < FOUNTAIN_EVERY; k++) got.push(withPerks(s, { timber: 2 }));
    // Lamps +1 timber; the windmill skips timber, which the payout has.
    expect(got[0]).toEqual({ timber: 3, iron: 1 });
    expect(got[1]).toEqual({ timber: 3, cloth: 1 });
    expect(got[3]).toEqual({ timber: 3, herbs: 1 });
    // The fifth payout: the wallet (untouched here) is out of herbs.
    expect(got[4]).toEqual({ timber: 3, tincture: 1, herbs: 2 });
  });

  it("the ship brings one crate a day", () => {
    const s = rich();
    build(s, WORKS.length);
    for (const id of RESOURCE_IDS) s.resources[id] = 0;
    expect(takeCargo(s, "2026-11-29")?.fish).toBe(CARGO_EACH);
    expect(s.resources.iron).toBe(CARGO_EACH);
    expect(cargoReady(s.works, "2026-11-29")).toBe(false);
    expect(takeCargo(s, "2026-11-29")).toBeNull();
    expect(cargoReady(s.works, "2026-11-30")).toBe(true);
  });

  it("keeps a few days' crates for a player who stays away", () => {
    const s = rich();
    build(s, WORKS.length);
    takeCargo(s, "2026-11-29");
    expect(cratesWaiting(s.works, "2026-12-01")).toBe(2);
    expect(cratesWaiting(s.works, "2026-12-29")).toBe(MAX_CRATES);
    expect(cratesWaiting(s.works, "2026-11-20")).toBe(0);
    for (const id of RESOURCE_IDS) s.resources[id] = 0;
    expect(takeCargo(s, "2026-12-01")?.goods).toBe(2 * CARGO_EACH);
    expect(cratesWaiting(s.works, "2026-12-01")).toBe(0);
  });

  it("survives saving, and repairs bad data", () => {
    const s = rich();
    build(s, 2);
    contribute(s, "fish");
    expect(parseState(JSON.parse(JSON.stringify(s))).works).toEqual(s.works);
    expect(parseState({ version: 1 }).works.done).toBe(0);
    const bad = parseWorks({ done: 99, given: { fish: 1e6, timber: -2 }, festivals: "x" });
    expect(bad.done).toBe(WORKS.length);
    expect(bad.given.fish).toBe(festivalCost(0).fish);
    expect(bad.given.timber).toBe(0);
    expect(bad.festivals).toBe(0);
  });
});
