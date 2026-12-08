// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { N, flumes, isSolved, turnCW, newTideMill, sharpened, solve, stoneFirst, stoneWay, turn, wetWheels, type TideMillState } from "../../src/trades/tidemill/logic";
import { randInt } from "../../src/engine/rng";
import { problems, sweep } from "./kit";

/** Turn the flumes in `order` until each lies as in `to`, through the game's own `turn`. False if one won't turn there. */
function turnTo(s: TideMillState, to: readonly number[], order: readonly number[]): boolean {
  for (const i of order) {
    for (let k = 0; k < 4 && s.tiles[i] !== to[i]; k++) if (turn(s, i) !== "turned") return false;
    if (s.tiles[i] !== to[i]) return false;
  }
  return true;
}

/**
 * Turn the flumes towards `to` a quarter turn at a time as a careful player
 * would: the sluice's flume turned away from it first where it can be, then
 * only ever a turn after which no wheel but the grindstone's has water. Which
 * flume to turn next is picked in a few different orders (the way first, the
 * way last, at random) before giving up. False if every order gets to where
 * any turn left would send water to another wheel first.
 */
function raceTo(s: TideMillState, to: readonly number[]): boolean {
  const p = s.puzzle;
  const way = [...stoneWay(p)];
  const cells = flumes(p).filter((i) => !p.nailed.includes(i));
  const off = cells.filter((i) => !way.includes(i));
  const on = way.filter((i) => !p.nailed.includes(i));
  const rng = { rngState: p.sluice + 77 };
  const orders: number[][] = [[...off, ...on], [...on.slice().reverse(), ...off], [...on, ...off]];
  for (let k = 0; k < 40; k++) {
    const o = [...cells];
    for (let i = o.length - 1; i > 0; i--) {
      const j = randInt(rng, 0, i);
      [o[i], o[j]] = [o[j]!, o[i]!];
    }
    orders.push(o);
  }
  for (const order of orders) {
    const work = fresh(s);
    if (raceOnce(work, to, order)) {
      Object.assign(s, work);
      return true;
    }
  }
  return false;
}

function raceOnce(s: TideMillState, to: readonly number[], order: readonly number[]): boolean {
  const p = s.puzzle;
  const safe = (i: number) => {
    const tiles = [...s.tiles];
    tiles[i] = turnCW(tiles[i]!);
    return wetWheels(p, tiles).every((w) => w === p.stone);
  };
  const top = p.sluice;
  if (!p.nailed.includes(top)) for (let k = 0; k < 3 && s.tiles[top]! & N && safe(top); k++) turn(s, top);
  for (let guard = 0; guard < 4 * order.length + 4; guard++) {
    // Once the grindstone's wheel has turned first, the race is won, whatever comes next.
    if (s.first === p.stone) return true;
    const left = order.filter((i) => s.tiles[i] !== to[i]);
    if (!left.length) return true;
    const next = left.find(safe);
    if (next === undefined) return false;
    turn(s, next);
  }
  return false;
}

const fresh = (s: TideMillState) => ({ ...s, tiles: [...s.puzzle.start], pins: [], history: [], turns: 0 }) as TideMillState;

sweep<TideMillState>({
  id: "tidemill",
  rule: "Nailed flumes already lie right; the mill doesn't run at the start; the solver finds exactly one way to set it running, the stored one, and turning every flume to it (through `turn`) runs the mill; with a grindstone, the flumes can be turned so its wheel turns first, alone, and then the rest set right.",
  make: newTideMill,
  check: (s) => {
    const p = s.puzzle;
    const ways = solve(p, 3);
    const all = flumes(p);
    const plain = fresh(s);
    const ran = turnTo(plain, p.solution, all.filter((i) => !p.nailed.includes(i))) && isSolved(plain);
    let stone: string | null = null;
    if (p.stone !== undefined) {
      const st = fresh(s);
      if (!raceTo(st, stoneFirst(p))) stone = "can't turn the flumes towards the grindstone without another wheel turning first";
      else if (st.first !== p.stone) stone = `the water reaches ${st.first === undefined ? "no wheel" : "another wheel"} first, not the grindstone's`;
      else if (!turnTo(st, p.solution, all.filter((i) => !p.nailed.includes(i))) || !isSolved(st) || !sharpened(st)) stone = "the grindstone's way doesn't finish sharpened";
    }
    return problems(
      p.nailed.some((i) => p.start[i] !== p.solution[i]) && "a nailed flume lies wrong",
      isSolved(s) && "running from the start",
      ways.length === 0 && "no way to set it running",
      ways.length > 1 && "more than one way to set it running",
      ways.length === 1 && ways[0]!.some((m, i) => m !== p.solution[i]) && "the solver's way isn't the stored one",
      !ran && "turning the flumes to the answer doesn't run the mill",
      p.stone !== undefined && wetWheels(p, p.start).length > 0 && "a wheel turns at the start, before any race",
      stone,
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, flumes: flumes(s.puzzle).length, nailed: s.puzzle.nailed.length, stone: s.puzzle.stone === undefined ? 0 : 1 }),
  tide: { trade: "tidemill" },
});
