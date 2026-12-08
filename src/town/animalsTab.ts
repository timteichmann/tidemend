// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The notice board's Animals tab (see board.ts): every animal that can come
 * to the cove (core/animals.ts), in a grid. Those not come yet show dark;
 * a tap on one tells when and where it shows, what it costs, and brings it
 * in. Those that live at a building wait until it is mended.
 */
import { t } from "../engine/i18n";
import { ANIMALS, buyAnimal, getAnimal, hasAnimal } from "../core/animals";
import { getBuilding } from "../core/buildings";
import { canAfford, entries } from "../core/economy";
import type { Game } from "../core/game";
import { RESOURCES } from "../core/resources";
import { audio } from "../engine/audio";
import { LOGICAL_W } from "../engine/display";
import { LINE_H, shortCount, textWidth, wrapText } from "../engine/font";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { defineSprite, getSprite } from "../engine/sprites";
import { Button, drawSunk, type ButtonGroup } from "../engine/ui";

const COLS = 6;
const CELL_W = 26;
const CELL_H = 24;
const GAP = 3;
const GRID_Y = 34;

/** The board tab's icon: a paw print. */
defineSprite("paw", [
  ".a.a.",
  ".a.a.",
  "a...a",
  "..a..",
  ".aaa.",
  ".aaa.",
]);
/** Icons for those drawn as specks in town. */
defineSprite("an_butterfly", [
  "kk.kk",
  "kfafk",
  ".kak.",
  "kk.kk",
]);
defineSprite("an_fireflies", [
  "....q....",
  "...qfq...",
  "....q.q..",
  "......f..",
  ".q.......",
  "qfq......",
  ".q....q..",
  ".....qfq.",
  "......q..",
]);

/** How each animal is shown in its cell: a sprite, on the ground or water or night it lives in. */
const ICONS: Readonly<Record<string, { sprite: string; bg?: PaletteKey }>> = {
  dog: { sprite: "dog_sit_a" },
  ginger: { sprite: "cat_ginger_sit_a" },
  grey: { sprite: "cat_grey_sit_a" },
  hens: { sprite: "hen_brown_stand" },
  sheep: { sprite: "sheep_stand" },
  gulls: { sprite: "gull_stand" },
  songbirds: { sprite: "bird_stand" },
  hares: { sprite: "cr_hare_sit" },
  butterflies: { sprite: "an_butterfly" },
  crabs: { sprite: "cr_crab_a" },
  shoal: { sprite: "cr_fish_0", bg: "4" },
  dolphin: { sprite: "cr_dolphin_15", bg: "4" },
  ducks: { sprite: "duck_stand" },
  seal: { sprite: "seal_lie" },
  owl: { sprite: "owl_sit", bg: "2" },
  hedgehog: { sprite: "hog_walk_a" },
  bats: { sprite: "bat_a", bg: "2" },
  fireflies: { sprite: "an_fireflies", bg: "1" },
};

export class AnimalsTab {
  /** The animal picked to read about, or null. */
  pick: string | null = null;

  constructor(private game: Game, private relayout: () => void) {}

  /** The `i`th animal's cell, in the sheet's content coordinates. */
  private cell(i: number, top: number): { x: number; y: number } {
    const x0 = Math.floor((LOGICAL_W - (COLS * CELL_W + (COLS - 1) * GAP)) / 2);
    return { x: x0 + (i % COLS) * (CELL_W + GAP), y: top + GRID_Y + Math.floor(i / COLS) * (CELL_H + GAP) };
  }

  layout(ui: ButtonGroup, ox: number, top: number): void {
    ANIMALS.forEach((a, i) => {
      const c = this.cell(i, top);
      ui.add(new Button(ox + c.x, c.y, CELL_W, CELL_H, "", () => {
        audio.sfx("tap");
        this.pick = a.id;
        this.relayout();
      }, { style: "bare" }));
    });
    const st = this.game.state;
    const a = this.pick ? getAnimal(this.pick) : undefined;
    if (!a || hasAnimal(st, a.id) || (a.home && !st.restored.includes(a.home))) return;
    ui.add(new Button(ox + LOGICAL_W - 52, top + 170, 46, 14, t("Bring in"), () => {
      if (!buyAnimal(st, a.id)) return;
      audio.sfx("reward");
      this.game.toasts.show(t("{name} came to the cove!", { name: t(a.name) }));
      this.game.save();
      this.relayout();
    }, { style: "primary", enabled: canAfford(st.resources, a.cost) }));
  }

  draw(g: Gfx, top: number): void {
    const st = this.game.state;
    const come = ANIMALS.filter((a) => hasAnimal(st, a.id)).length;
    g.text(t("Animals"), 6, top + 23, "b");
    g.text(t("{n} of {all} came", { n: come, all: ANIMALS.length }), LOGICAL_W - 6, top + 23, "3", { align: "right" });
    ANIMALS.forEach((a, i) => {
      const c = this.cell(i, top);
      const icon = ICONS[a.id]!;
      if (a.id === this.pick) g.panel(c.x, c.y, CELL_W, CELL_H, "g", "a", "f");
      else drawSunk(g, c.x, c.y, CELL_W, CELL_H);
      if (icon.bg) g.rect(c.x + 2, c.y + 2, CELL_W - 4, CELL_H - 4, icon.bg);
      const sp = getSprite(icon.sprite);
      const x = c.x + Math.floor((CELL_W - sp.w) / 2);
      const y = c.y + Math.floor((CELL_H - sp.h) / 2) + 1;
      if (hasAnimal(st, a.id)) g.sprite(icon.sprite, x, y);
      // Not come yet: a silhouette, pale against the night and dark against anything else.
      else if (icon.bg === "1" || icon.bg === "2") g.sprite(icon.sprite, x, y, { variant: "white", alpha: 0.25 });
      else g.sprite(icon.sprite, x, y, { variant: "shadow", alpha: icon.bg ? 0.5 : 0.3 });
    });
    const rows = Math.ceil(ANIMALS.length / COLS);
    const ty = top + GRID_Y + rows * (CELL_H + GAP) + 2;
    const a = this.pick ? getAnimal(this.pick) : undefined;
    if (!a) {
      wrapText(t("Tap an animal to see where it lives and bring it to the cove."), LOGICAL_W - 12).slice(0, 2)
        .forEach((l, i) => g.text(l, 6, ty + i * LINE_H, "3"));
      return;
    }
    g.text(t(a.name), 6, ty, "b");
    wrapText(t(a.about), LOGICAL_W - 12).slice(0, 2).forEach((l, i) => g.text(l, 6, ty + 10 + i * LINE_H, "a"));
    const fy = top + 173;
    if (hasAnimal(st, a.id)) return void g.text(t("Lives in the cove."), 6, fy, "n");
    if (a.home && !st.restored.includes(a.home)) {
      return void g.text(t("Comes once {place} is mended.", { place: t(getBuilding(a.home).name) }), 6, fy, "i");
    }
    let x = 6;
    for (const [id, n] of entries(a.cost)) {
      const s = shortCount(n);
      g.sprite(RESOURCES[id].icon, x, fy);
      g.text(s, x + 9, fy, st.resources[id] >= n ? "n" : "i");
      x += 9 + textWidth(s) + 6;
    }
  }
}
