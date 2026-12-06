// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import type { Scene } from "../../engine/scene";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { tideturnRaw, type HouseState } from "./house";
import { INTRO, TOPICS } from "./intro";
import { STAGE_AT } from "./logic";
import { PyramidScene } from "./pyramidScene";
import { TavernScene } from "./scene";
import { SquaresScene } from "./squaresScene";
import { loadHouse, setTableScenes } from "./table";
import "./sprites";

/** The scene of the table on show (see house.ts). */
function tableScene(game: Game, house: HouseState): Scene {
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
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(tideturnRaw(raw), "solved")),
  intro: INTRO,
  topics: TOPICS,
  createScene: (game) => tableScene(game, loadHouse(game)),
};
