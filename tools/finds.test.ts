// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The trades' rare finds, through their real scenes: a puzzle saved finished
 * (closed right as it was solved) is handed in when its trade opens, and any
 * find in it is paid and counted just as if it had been finished on screen.
 */
import { describe, expect, it } from "vitest";
import { shotKit } from "./shotkit";

describe("finds handed in from a saved, finished puzzle", () => {
  it("pays and counts a pearl, a clean peal, a golden tart, a lit buoy, landed logs, brass, sharp saws, honey, a lucky coin, a catch and heirlooms", async () => {
    const kit = await shotKit();
    const clams = await import("../src/trades/clams/logic");
    const bells = await import("../src/trades/belltower/logic");
    const sail = await import("../src/trades/sailloft/logic");
    const croft = await import("../src/trades/croft/logic");
    const { HEIRLOOMS, heirloomPay } = await import("../src/trades/heirlooms");
    const { ClamsScene } = await import("../src/trades/clams/scene");
    const { BellTowerScene } = await import("../src/trades/belltower/scene");
    const { SailloftScene } = await import("../src/trades/sailloft/scene");
    const { CroftScene } = await import("../src/trades/croft/scene");

    /** Open `Scene` on `state`, at building stage `stage`; returns the game. */
    const open = (id: string, building: string, state: unknown, Scene: new (g: never) => unknown, stage = 1) => {
      const { game } = kit.stage({ trades: { [id]: state } });
      if (!game.state.restored.includes(building)) game.state.restored.push(building);
      game.state.stages[building] = stage;
      new Scene(game as never);
      return game;
    };

    // A flat read to the end with no clam lost, a pearl in it.
    const cf = clams.newClams(4, 2);
    cf.puzzle.pearl = cf.puzzle.clams[0];
    while (!clams.isSolved(cf)) {
      const h = clams.hint(cf)!;
      if (h.kind === "dig") clams.dig(cf, h.cell);
      else clams.toggleMark(cf, h.cell);
    }
    const fish = clams.payFor(cf.puzzle, 0).fish! + clams.pearlPay(cf.puzzle.tier).fish!;
    let game = open("clams", "clams", cf, ClamsScene as never, 2);
    expect(game.state.finds.pearl).toBe(1);
    expect(game.state.resources.fish).toBe(fish);

    // A peal rung right first time: clean.
    const bt = bells.newBellTower(6, 2);
    bt.draft = [...bt.puzzle.peal];
    bells.ring(bt);
    const goods = bt.puzzle.reward.goods! + bells.cleanPay(bt.puzzle.tier).goods!;
    game = open("belltower", "belltower", bt, BellTowerScene as never, 2);
    expect(game.state.finds.clean).toBe(1);
    expect(game.state.resources.goods).toBe(goods);

    // A tray filled with the cherry tart over the warm spot.
    const bakery = await import("../src/trades/bakery/logic");
    const { BakeryScene } = await import("../src/trades/bakery/scene");
    let bk = bakery.newBakery(1, 3);
    for (let seed = 2; bk.batch.tart === undefined; seed++) bk = bakery.newBakery(seed, 3);
    let golden: import("../src/trades/bakery/logic").Spot[] | null = null;
    bakery.solve(bk.batch, [], 40, 20_000, (sp) => { if (!golden && bakery.tartOnWarm(bk.batch, sp)) golden = sp.map((x) => [...x] as typeof x); });
    golden!.forEach((sp, i) => bakery.place(bk, i, sp));
    const bakeGoods = bk.batch.reward.goods! + bakery.tartPay(bk.batch.tier).goods!;
    game = open("bakery", "bakery", bk, BakeryScene as never, 3);
    expect(game.state.finds.tart).toBe(1);
    expect(game.state.resources.goods).toBe(bakeGoods);

    // A night solved by a route that lights the bell buoy too.
    const lamp = await import("../src/trades/lighthouse/logic");
    const { LighthouseScene } = await import("../src/trades/lighthouse/scene");
    let lh = lamp.newLighthouse(1, 2);
    for (let seed = 2; !lh.puzzle.cells.includes(lamp.BUOY); seed++) lh = lamp.newLighthouse(seed, 2);
    const route = lamp.solve(lh.puzzle).list.find((o) => lamp.buoyLit(lh.puzzle, o))!;
    route.forEach((o, c) => { if (o >= 0 && lamp.isTurnable(lh.puzzle.cells[c]) && lh.orient[c] !== o) lamp.turn(lh, c); });
    const iron = lh.puzzle.reward.iron! + lamp.buoyPay(lh.puzzle.tier).iron!;
    game = open("lighthouse", "lighthouse", lh, LighthouseScene as never, 2);
    expect(game.state.finds.buoy).toBe(1);
    expect(game.state.resources.iron).toBe(iron);

    // A barge freed with the log raft against its slipway.
    const hb = await import("../src/trades/harbor/logic");
    const { HarborScene } = await import("../src/trades/harbor/scene");
    let hs = hb.newHarbor(1, 2);
    for (let seed = 2; !hs.charter.raft; seed++) hs = hb.newHarbor(seed, 2);
    for (const [i, , to] of hb.solveRaft(hs.charter, hs.pos)!) hb.slide(hs, i, to);
    const timber = hs.charter.reward.timber! + hb.raftPay(hs.charter.optimal).timber!;
    game = open("harbor", "harbor", hs, HarborScene as never, 2);
    expect(game.state.finds.raft).toBe(1);
    expect(game.state.resources.timber).toBe(timber);

    // A plate whose last link goes on the brass rivet.
    const smith = await import("../src/trades/smithy/logic");
    const { SmithyScene } = await import("../src/trades/smithy/scene");
    let sm = smith.newSmithy(1, 2);
    for (let seed = 2; sm.puzzle.brass === undefined; seed++) sm = smith.newSmithy(seed, 2);
    while (!smith.isSolved(sm)) smith.work(sm, smith.hint(sm)!.span);
    const ironwork = sm.puzzle.reward.iron! + smith.brassPay(sm.puzzle.tier).iron!;
    game = open("smithy", "smithy", sm, SmithyScene as never, 2);
    expect(game.state.finds.brass).toBe(1);
    expect(game.state.resources.iron).toBe(ironwork);

    // A running mill whose grindstone wheel turned first.
    const mill = await import("../src/trades/tidemill/logic");
    const { TideMillScene } = await import("../src/trades/tidemill/scene");
    let tm = mill.newTideMill(1, 2);
    for (let seed = 2; tm.puzzle.stone === undefined; seed++) tm = mill.newTideMill(seed, 2);
    tm.first = tm.puzzle.stone;
    tm.tiles = [...tm.puzzle.solution];
    const sawn = tm.puzzle.reward.timber! + mill.stonePay(tm.puzzle.tier).timber!;
    game = open("tidemill", "tidemill", tm, TideMillScene as never, 2);
    expect(game.state.finds.stone).toBe(1);
    expect(game.state.resources.timber).toBe(sawn);

    // A plot whose skep's bed was finished first.
    const garden = await import("../src/trades/garden/logic");
    const { GardenScene } = await import("../src/trades/garden/scene");
    let gd = garden.newGarden(1, 3);
    for (let seed = 2; gd.puzzle.bee === undefined; seed++) gd = garden.newGarden(seed, 3);
    for (const i of garden.shapeOf(gd.puzzle.size).units[garden.beeUnit(gd.puzzle)!]!) if (!gd.cells[i]) garden.plant(gd, i, gd.puzzle.solution[i]!);
    gd.cells = [...gd.puzzle.solution];
    const herbs = gd.puzzle.reward.herbs! + garden.honeyPay(gd.puzzle.size).herbs!;
    game = open("garden", "garden", gd, GardenScene as never, 3);
    expect(game.state.finds.honey).toBe(1);
    expect(game.state.resources.herbs).toBe(herbs);

    // A Tideturn table cleared along its solution, the lucky coin won on the way.
    const tav = await import("../src/trades/tavern/logic");
    const { TavernScene } = await import("../src/trades/tavern/scene");
    let tv = tav.newTavern(1, 2);
    for (let seed = 2; tv.deal.coin === undefined; seed++) tv = tav.newTavern(seed, 2);
    tv.moves = [...tv.deal.solution];
    const tinctures = tv.deal.reward.tincture! + tav.coinPay(tv.deal.tier).tincture!;
    game = open("tavern", "tavern", { table: "tideturn", tideturn: tv }, TavernScene as never, 2);
    expect(game.state.finds.coin).toBe(1);
    expect(game.state.resources.tincture).toBe(tinctures);

    // A mended net with a catch in it.
    const nets = await import("../src/trades/nets/logic");
    const { catchPay, getCatch } = await import("../src/trades/nets/catches");
    const { NetsScene } = await import("../src/trades/nets/scene");
    const nt = nets.newNets(3, 3);
    nt.net.catch = "lobster";
    nt.paths = nt.net.solution.map((p) => [...p]);
    const fishPay = nt.net.reward.fish! + catchPay(getCatch("lobster")!).fish!;
    game = open("nets", "boardwalk", nt, NetsScene as never, 3);
    expect(game.state.catches.lobster).toBe(1);
    expect(game.state.resources.fish).toBe(fishPay);

    // An heirloom sail, every square stitched.
    const h = HEIRLOOMS.find((x) => x.rows.length === 8)!;
    const sl = sail.newSailloft(2, 3);
    sl.puzzle = { ...sl.puzzle, motif: h.id, name: h.name, rows: [...h.rows], reward: { cloth: 20 } };
    sl.cells = h.rows.flatMap((row) => [...row].map((ch) => (ch === "." ? sail.BLANK : sail.FILL)));
    game = open("sailloft", "sailloft", sl, SailloftScene as never, 3);
    expect(game.state.heirlooms[h.id]).toBe(1);
    expect(game.state.resources.cloth).toBe(20 + heirloomPay("sailloft", 3).cloth!);

    // An heirloom knit, unpicked to the last stitch by its own solution.
    let cr = croft.newCroft(1, 3);
    for (let seed = 2; !HEIRLOOMS.some((x) => x.id === cr.puzzle.motif); seed++) cr = croft.newCroft(seed, 3);
    cr.moves = [...cr.puzzle.solution];
    expect(croft.isDone(croft.currentPlay(cr))).toBe(true);
    const cloth = cr.puzzle.reward.cloth! + heirloomPay("croft", 3).cloth!;
    const motif = cr.puzzle.motif;
    game = open("croft", "croft", cr, CroftScene as never, 3);
    expect(game.state.heirlooms[motif]).toBe(1);
    expect(game.state.resources.cloth).toBe(cloth);
  });
});
