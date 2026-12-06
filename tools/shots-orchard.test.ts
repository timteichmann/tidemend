// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Orchard trade, rendered with the software canvas into
 * shots/orchard_*.png. Run with `SHOTS=1 npx vitest run tools/shots-orchard.test.ts`.
 * The scene is built directly, so this works before the trade is registered.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("orchard screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { Gfx } = await import("../src/engine/gfx");
    const { KINDS, COLS, idx, newOrchard, newBoard, findMove, sprout } = await import("../src/trades/orchard/logic");
    const { OrchardScene } = await import("../src/trades/orchard/scene");

    const CELL = 22;

    function setup(h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, dt: 0.05 });
      const open = () => {
        const scene = new OrchardScene(game);
        scenes.go(scene);
        return scene;
      };
      const by = 76 + Math.floor((h - 320) / 2);
      const center = (i: number) => ({ x: 9 + (i % COLS) * CELL + 11, y: by + Math.floor(i / COLS) * CELL + 11 });
      return { game, scenes, canvas, step, render, open, center };
    }

    /** Render `n` frames `dt` apart side by side. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
      const out = new FakeCanvas();
      out.width = (180 + 4) * n;
      out.height = crop.h;
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, k * 184, 0, 180, crop.h);
        s.step(dt);
      }
      save(name, out);
    }

    const swipe = (s: ReturnType<typeof setup>, a: number, b: number) => {
      const p = s.center(a), q = s.center(b);
      s.scenes.pointerDown(p);
      s.scenes.pointerMove({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
      s.scenes.pointerMove(q);
      s.scenes.pointerUp(q);
    };

    // Tile sheet: every kind and special on board tiles, zoomed.
    {
      const c = new FakeCanvas();
      c.width = 12 * 24 + 2;
      c.height = 2 * 24 + 2;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("b");
      const tiles = [...KINDS.map((k) => `or_${k}`), "or_sun", "or_sun_2", "or_stone", "or_stone_cracked", "or_golden", "or_mint"];
      tiles.forEach((name, k) => {
        for (let r = 0; r < 2; r++) {
          const x = 1 + k * 24, y = 1 + r * 24;
          g.rect(x, y, 22, 22, (k + r) % 2 ? "e" : "f");
          g.ellipse(x + 11, y + 18, 6, 2, "0", 0.18);
          g.sprite(name, x + 11, y + 10, { center: true });
          if (r === 1 && k < KINDS.length) g.sprite("or_bee", x + 13, y + 2);
          if (r === 1 && k === tiles.length - 1) g.sprite("or_bramble", x + 11, y + 10, { center: true });
        }
      });
      save("orchard_tiles", c, 6);
    }

    // The scene, a few frames apart.
    {
      const s = setup();
      s.game.state.trades.orchard = newOrchard(7);
      const scene = s.open();
      s.step(1.2);
      strip("orchard", s, 3, 0.5);
      for (const h of [320, 640]) {
        const t = setup(h);
        t.game.state.trades.orchard = newOrchard(7);
        t.open();
        t.step(1.2);
        t.render();
        save(`orchard_h${h}`, t.canvas, 2);
      }
      void scene;
    }

    // Swap + match (with a bee and a sunbeam on the board), then the cascade.
    {
      const s = setup();
      const st = newOrchard(21);
      st.tiles[idx(1, 3)] = { kind: "apple", special: "row" };
      st.tiles[idx(5, 5)] = { kind: "plum", special: "sun" };
      s.game.state.trades.orchard = st;
      s.open();
      s.step(1.2);
      const mv = findMove(st.tiles)!;
      swipe(s, mv[0], mv[1]);
      strip("orchard_match", s, 6, 0.06, { y: 15, h: 160 });
      strip("orchard_cascade", s, 6, 0.08, { y: 15, h: 160 });
      s.step(2);
      // Fire the sunbeam.
      const sun = st.tiles.findIndex((t) => t.special === "sun");
      if (sun >= 0) {
        swipe(s, sun, sun % COLS < COLS - 1 ? sun + 1 : sun - 1);
        strip("orchard_sun", s, 6, 0.07, { y: 60, h: 220 });
      }
      s.step(3);
      // An invalid swap slides back.
      s.render();
      save("orchard_after", s.canvas);
    }

    // Late game: brambles and stones on the board, then a move.
    {
      const s = setup();
      const st = newOrchard(13);
      st.delivered = 14;
      s.game.state.restored.push("orchard");
      s.game.state.stages.orchard = 5;
      st.tiles = newBoard(st);
      sprout(st);
      st.baskets[0] = { id: 60, patron: "Fern", wants: [{ kind: "bee", n: 2, have: 0 }, { kind: "mint", n: 9, have: 3 }], reward: { herbs: 6, fruit: 2 } };
      st.baskets[1] = { id: 61, patron: "Maple", wants: [{ kind: "apple", n: 8, have: 0 }, { kind: "pear", n: 6, have: 0 }, { kind: "bramble", n: 3, have: 1 }], reward: { fruit: 7, herbs: 1 } };
      st.baskets[2] = { id: 62, patron: "Clem", wants: [{ kind: "stone", n: 2, have: 0 }, { kind: "sun", n: 1, have: 0 }], reward: { fruit: 3, herbs: 3 } };
      st.focus = 1;
      s.game.state.trades.orchard = st;
      s.open();
      s.step(1.2);
      s.render();
      save("orchard_obstacles", s.canvas);
      const mv = findMove(st.tiles)!;
      swipe(s, mv[0], mv[1]);
      strip("orchard_obstacles_move", s, 6, 0.1, { y: 60, h: 220 });
    }

    // A delivery that brings in the first brambles.
    {
      const s = setup();
      const st = newOrchard(5);
      st.delivered = 3;
      s.game.state.restored.push("orchard");
      s.game.state.stages.orchard = 2;
      s.game.state.trades.orchard = st;
      const mv = findMove(st.tiles)!;
      const kind = st.tiles[mv[0]]!.kind;
      st.baskets[0] = { id: 50, patron: "Hazel", wants: [{ kind, n: 3, have: 0 }], reward: { fruit: 4 } };
      st.baskets[1]!.wants.forEach((w) => { if (w.kind === kind) w.kind = KINDS[(KINDS.indexOf(kind) + 1) % 4]!; });
      st.baskets[2]!.wants.forEach((w) => { if (w.kind === kind) w.kind = KINDS[(KINDS.indexOf(kind) + 1) % 4]!; });
      s.open();
      s.step(1.2);
      swipe(s, mv[0], mv[1]);
      s.step(0.8);
      strip("orchard_sprout", s, 6, 0.12, { y: 60, h: 220 });
    }

    // Basket delivery: a nearly full basket gets its last tiles.
    {
      const s = setup();
      const st = newOrchard(5);
      s.game.state.trades.orchard = st;
      const mv = findMove(st.tiles)!;
      const kind = st.tiles[mv[0]]!.kind;
      st.baskets[0] = { id: 50, patron: "Hazel", wants: [{ kind, n: 3, have: 0 }], reward: { fruit: 4, herbs: 1, timber: 1 } };
      st.baskets[1]!.wants.forEach((w) => { if (w.kind === kind) w.kind = KINDS[(KINDS.indexOf(kind) + 1) % 6]!; });
      s.open();
      s.step(1.2);
      swipe(s, mv[0], mv[1]);
      strip("orchard_deliver", s, 6, 0.15, { y: 0, h: 140 });
      strip("orchard_deliver2", s, 6, 0.15, { y: 0, h: 140 });
    }

    // The golden apple: on the board, tapped for its info, then a match below drops it to the bottom and it is picked.
    {
      const s = setup();
      const st = newOrchard(5, 2);
      s.game.state.restored.push("orchard");
      s.game.state.stages.orchard = 2;
      // The tests' pattern: no lines, no moves, but the one set up here.
      st.tiles = st.tiles.map((_, i) => ({ kind: KINDS[((i % COLS) + 2 * Math.floor(i / COLS)) % 6]! }));
      for (const at of [idx(0, 7), idx(1, 7), idx(2, 6)]) st.tiles[at] = { kind: "apple" };
      st.tiles[idx(1, 6)] = { kind: "apple", golden: true };
      s.game.state.trades.orchard = st;
      s.open();
      s.step(1.2);
      s.scenes.pointerDown(s.center(idx(1, 6)));
      s.scenes.pointerUp(s.center(idx(1, 6)));
      s.step(0.2);
      s.render();
      save("orchard_golden", s.canvas);
      s.scenes.pointerDown(s.center(idx(1, 6)));
      s.scenes.pointerUp(s.center(idx(1, 6)));
      swipe(s, idx(2, 6), idx(2, 7));
      strip("orchard_golden_pick", s, 8, 0.12, { y: 170, h: 150 });
      s.step(0.1);
      s.render();
      save("orchard_golden_picked", s.canvas);
    }
  });
});
