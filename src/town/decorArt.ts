// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's decorations (core/decor.ts) as sprites, at most DECOR_W x
 * DECOR_H, standing on their bottom row. Ink outlines and light from the top
 * left, like everything in town; shadows are cast by code (see decor.ts).
 * Those with a light have a `_lit` sprite of just the panes that glow,
 * drawn over the night like the buildings' windows.
 */
import { DECOR_H, DECOR_W } from "../core/decor";
import { defineSprite } from "../engine/sprites";

/** Define `decor_<id>`, padding the rows on the right to the widest. */
function art(id: string, rows: readonly string[]): void {
  const w = Math.max(...rows.map((r) => r.length));
  if (w > DECOR_W || rows.length > DECOR_H) throw new Error(`decor_${id} is ${w}x${rows.length}`);
  defineSprite(`decor_${id}`, rows.map((r) => r.padEnd(w, ".")));
}

/** Where the light shows on a decoration that glows at night, by id: the pane's centre from its sprite's top left. */
export const DECOR_GLOW: Readonly<Record<string, { x: number; y: number }>> = {
  lantern: { x: 3, y: 4 },
  oven: { x: 6, y: 8 },
};

// ---- Bought at the board ----

art("bench", [
  ".000000000000.",
  ".0eeeeeeeeed0.",
  ".0ddddddddcc0.",
  ".000000000000.",
  ".0t0......0t0.",
  "00000000000000",
  "0eeeeeeeeeeed0",
  "0ddddddddddcc0",
  "00000000000000",
  ".0t0......0t0.",
  ".0t0......0t0.",
  ".000......000.",
]);

art("tub", [
  "..0.....0...",
  ".0k0...0l0..",
  "0kfk0.0lql0.",
  ".0k0g..0l0..",
  ".o0.0hg.0o..",
  "opo.ogo.opo.",
  ".popopopopo.",
  "000000000000",
  "0edddddddcc0",
  "0tttttttttt0",
  "0ddddddddcb0",
  "0cccccccccb0",
  ".0000000000.",
]);

art("lantern", [
  "...0...",
  "..0t0..",
  ".00000.",
  ".0fgg0.",
  ".0ggh0.",
  ".0ghh0.",
  ".00000.",
  "..0u0..",
  "..0t0..",
  "..0t0..",
  "..0t0..",
  "..0t0..",
  "..0t0..",
  ".0utt0.",
  ".00000.",
]);
defineSprite("decor_lantern_lit", [
  ".......",
  ".......",
  ".......",
  "..fgg..",
  "..ggh..",
  "..ghh..",
]);

art("birdtable", [
  "....000....",
  "...0iii0...",
  "..0iiiij0..",
  ".0iiiiijj0.",
  "00000000000",
  ".0b.0h.0b0.",
  ".0b00uh0b0.",
  "0eeeeeeeed0",
  "0cccccccccb",
  ".000000000.",
  "....0c0....",
  "....0c0....",
  "....0c0....",
  "...0dcb0...",
  "...00000...",
]);

art("signpost", [
  "....000......",
  "...0ed000000.",
  "00000c0eeee0.",
  "0eeee0eddddc0",
  "0dddd0cccccb0",
  "0cccc0b000000",
  ".00000c0.....",
  "....0dc0.....",
  "...000c000...",
  "..0eeeeeed0..",
  ".0ddddddddc0.",
  "..0ccccccb0..",
  "...000c000...",
  "....0dc0.....",
  "...00000.....",
]);

art("sundial", [
  "....0....",
  "...0g0...",
  "..0fg00..",
  "000000000",
  "0fgggggh0",
  "000000000",
  "..07780..",
  "..07880..",
  "..07890..",
  ".0778890.",
  ".0000000.",
]);

art("well", [
  ".....000.....",
  "....0ddd0....",
  "...0deedd0...",
  "..0deeeddc0..",
  ".0dddddcccb0.",
  ".00000000000.",
  "..0c0.t.0b0..",
  "..0c00u0.b0..",
  "..0c0ttt0b0..",
  "0000000000000",
  "077877787780.",
  "0788878887890",
  "0788878887890",
  "0889888988890",
  "0000000000000",
]);

art("arch", [
  "...00000000...",
  "..0popkpoop0..",
  ".0pkoo00okpo0.",
  "0opo0....0oko0",
  "0ko0......0po0",
  "0po0......0ok0",
  "0ok0......0po0",
  "0po0......0ko0",
  "0ko0......0op0",
  "0op0......0ok0",
  "0po0......0ko0",
  "0ko0......0po0",
  "0on0......0on0",
  "0cb0......0cb0",
  "0000......0000",
]);

// ---- Made by the trades' keepers ----

art("sawhorse", [
  "......00......",
  ".....0vu0.....",
  "00000000000000",
  "0eeeeeeeeeeed0",
  "0ddddddddddcc0",
  "00000000000000",
  ".0c0......0c0.",
  "0c00c0..0c00c0",
  "0c0.0c00c0.0c0",
  "000..000..000.",
]);

art("barrow", [
  ".....0..0....",
  "...00i00i0...",
  "..0iki0ikj0..",
  ".0kijii0ijk0.",
  "0000000000000",
  "0eddddddddc0.",
  ".0ccccccccb00",
  "..0000000000c",
  "..0t0...0c0.0",
  ".0tut0..0c0..",
  ".0t0t0..000..",
  "..000........",
]);

art("herbrack", [
  ".....00.....",
  "....0cc0....",
  "...0c00c0...",
  "00000000000.",
  "0ddddddddc0.",
  "00000000000.",
  ".0o0.0q0.0p0",
  "0pon0qpo0opo",
  "0on00po00no0",
  ".00.0c00.000",
  "..0c0..0c0..",
  ".0c0....0c0.",
  "0c0......0c0",
  "000......000",
]);

art("handcart", [
  "..00000000....",
  "..0gdd0ii0....",
  "..0hdd0ij0....",
  "00000000000000",
  "0eeeeeeeeeed0.",
  "0ddddddddddc0.",
  "0cccccccccccb0",
  ".000000000000.",
  "..000...00..0.",
  ".0dcb0...0c0..",
  ".0cab0...0c0..",
  "..000....000..",
]);

art("netrack", [
  "00..........00",
  "0d0000000000d0",
  "0c0r.r.r.r.0c0",
  "0c0.r.r.r.r0c0",
  "0c0r.r.r.r.0c0",
  "0c0.r.r.rii0c0",
  "0c0r.r.r.ij0c0",
  "0c0.r.r.r.r0c0",
  "0c0r.r.r.r.0c0",
  "0c0........0c0",
  "0c0........0c0",
  "0b0........0b0",
  "000........000",
]);

art("oven", [
  "....00000....",
  "...0hhhhi0...",
  "..0hhhhiii0..",
  ".0hhiiiiijj0.",
  ".0hiiiiiijj0.",
  "0hiii000iijj0",
  "0iii0aaa0ijj0",
  "0iii0agh0ijj0",
  "0iii0ghg0jjj0",
  "0000000000000",
  "0898889889980",
  "0000000000000",
]);
defineSprite("decor_oven_lit", [
  ".............",
  ".............",
  ".............",
  ".............",
  ".............",
  ".............",
  ".............",
  "......gh.....",
  ".....ghg.....",
]);

art("mast", [
  "00.......",
  "0g0......",
  "0000000..",
  "0kkkkii00",
  "0iiij00..",
  "0j00.....",
  "0c0......",
  "0c0......",
  "0c0......",
  "0c0......",
  "0c00.....",
  "0ct0.....",
  "0c0......",
  "0dcb0....",
  "00000....",
]);

art("wheel", [
  "....00000....",
  "...0ddddc0...",
  "..0d00000c0..",
  ".0d0..0..0c0.",
  ".0c0.0c0.0b0.",
  ".0c00cac00b0.",
  ".0c0.0c0.0b0.",
  ".0c0..0..0b0.",
  "..0c00000b0..",
  "...0ccccb0000",
  "....0000ss0c0",
  "..00c0..0b0c0",
  ".0c00c00b0.0b",
  "0c0..0bb0..00",
  "000...00.....",
]);

art("anchor", [
  "....000....",
  "...0v0u0...",
  "...00t00...",
  ".0000u0000.",
  ".0vuuuuut0.",
  ".0000u0000.",
  "....0u0....",
  "....0u0....",
  "0...0u0...0",
  "00..0u0..00",
  "0u0.0u0.0t0",
  ".0uu0u0tt0.",
  "..0uuutt0..",
  "...00000...",
]);

art("scarecrow", [
  "....00000....",
  "...0aaaab0...",
  ".00000000000.",
  "....0eee0....",
  "....0e0e0....",
  "0000eeeee0000",
  "0eq0444420qe0",
  "000.0434420000",
  "....042320...",
  "....0q2q30...",
  "....00c00....",
  ".....0c0.....",
  ".....0c0.....",
  ".....0c0.....",
  "....00000....",
]);

art("barrel", [
  "..000...000...",
  "..0s0...0r0...",
  "..0g0...0g0...",
  "00000000000000",
  "0eeeeeeeeeeed0",
  "00000000000000",
  "..0dtdddtdc0..",
  "..0ddddddcb0..",
  "..0dtdddtdb0..",
  "..0ccccccbb0..",
  "...00000000...",
]);

art("telescope", [
  "..........00",
  "........00g0",
  "......00fgh0",
  "....00fggh0.",
  "..00fggh00..",
  ".0fggh00....",
  "0ggh000.....",
  "0h00c0......",
  ".00c0c0.....",
  "..0c00c0....",
  ".0c0.0c0....",
  ".0c0..0c0...",
  "0c0...0c0...",
  "000....000..",
]);

art("anvil", [
  "000000000...",
  "0vvvvvvvu000",
  ".0uuuuuuuut0",
  "..000ut0000.",
  "....0ut0....",
  "...0uttt0...",
  "..00000000..",
  "..0ddddcb0..",
  "..0dcddcb0..",
  "..0cccccb0..",
  "...000000...",
]);

art("bellframe", [
  "000000000000",
  "0eeeeeeeeed0",
  "000000000000",
  ".0c0.00.0b0.",
  ".0c00gg00b0.",
  ".0c0fggh0b0.",
  ".0c0fggh0b0.",
  ".0c0ggghh0b0",
  ".0c00000000.",
  ".0c0..0h0b0.",
  ".0c0...0.b0.",
  ".0c0....0b0.",
  ".0c0....0b0.",
  "00000..00000",
]);

art("creel", [
  "........00..",
  ".......0t0..",
  "..000.0c0...",
  ".07670c06770",
  "0eeedeeedd0.",
  "0dedededdc0.",
  "0ededededc0.",
  "0dedededcb0.",
  ".0ccccccb00.",
  "..00000000..",
]);

art("cask", [
  "...0000000...",
  "..0eddtddc0..",
  ".0ed0ddt0cc0.",
  "0edd0ddt0dcb0",
  "0ddd0ddt0dcb0",
  "0cdd0ddt0ccb0",
  ".0cc0ddt0bb0.",
  "..0cccttcb000",
  "...0000000tu0",
  "..0c0...0c000",
  "..000...000..",
]);

art("millstone", [
  "....00000....",
  "...0778770...",
  "..078888880..",
  ".07888988890.",
  ".07888988890.",
  "0788800088890",
  "0788800088890",
  "0788800088890",
  ".08888988890.",
  ".08889888990.",
  "..089999990..",
  "0000000000000",
  "0ddddddddddc0",
  "0000000000000",
]);

art("buoy", [
  "....000....",
  "....0t0....",
  "...00000...",
  "..0kiiij0..",
  "..06666s0..",
  "..0kiiij0..",
  ".0kiiiijj0.",
  ".0666666s0.",
  ".0kiiiijj0.",
  ".0666666s0.",
  "..0000000..",
  ".0eddddcc0.",
  "0dccccccbb0",
  "00000000000",
]);

// A deal crate and a green one, a blue one on top: the cargo dock's crates, braced corner to corner.
art("crates", [
  "...0000000...",
  "...0444440...",
  "...0433420...",
  "...0434320...",
  "...0443320...",
  "...0222220...",
  "0000000000000",
  "0eeeee0ppppp0",
  "0eddec0poopn0",
  "0ededc0popon0",
  "0eeddc0ppoon0",
  "0ccccc0nnnnn0",
  "0000000000000",
]);

// ---- Mastery ribbons (core/mastery.ts), on building sheets and signs ----

defineSprite("ribbon", [
  ".0h0.",
  "0hgh0",
  "0gfg0",
  ".0h0.",
  ".i0j.",
  "i0.0j",
]);
defineSprite("ribbon_empty", [
  ".888.",
  "87778",
  "87778",
  ".888.",
  ".8.8.",
  "8...8",
]);
