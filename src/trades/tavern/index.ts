// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import type { Scene } from "../../engine/scene";
import type { TradeDef } from "../types";
import type { HouseState } from "./house";
import { INTRO, TOPICS } from "./intro";
import { LESSON as KLONDIKE } from "./klondikeLesson";
import { KlondikeScene } from "./klondikeScene";
import { LESSON as PYRAMID } from "./pyramidLesson";
import { PyramidScene } from "./pyramidScene";
import { TavernScene } from "./scene";
import { LESSON as SQUARES } from "./squaresLesson";
import { SquaresScene } from "./squaresScene";
import { LESSON as TIDETURN } from "./tideturnLesson";
import { loadHouse, setTableScenes } from "./table";
import "./sprites";

/** The scene of the table on show (see house.ts). */
function tableScene(game: Game, house: HouseState): Scene {
  if (house.table === "klondike") return new KlondikeScene(game, house);
  if (house.table === "pyramid") return new PyramidScene(game, house);
  if (house.table === "squares") return new SquaresScene(game, house);
  return new TavernScene(game, house);
}
setTableScenes(tableScene);

export const tavern: TradeDef = {
  id: "tavern",
  name: msg("Tavern"),
  kind: msg("Solitaire"),
  produces: ["tincture"],
  icon: "tv_sign",
  intro: INTRO,
  lesson: KLONDIKE,
  lessons: { tideturn: TIDETURN, pyramid: PYRAMID, squares: SQUARES },
  topics: TOPICS,
  createScene: (game) => tableScene(game, loadHouse(game)),
};
