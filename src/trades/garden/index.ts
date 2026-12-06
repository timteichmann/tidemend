// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { GardenScene } from "./scene";
import "./sprites";

export const garden: TradeDef = {
  id: "garden",
  name: "Kitchen Garden",
  kind: "Sudoku",
  produces: ["herbs"],
  icon: "gd_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "solved")),
  intro: INTRO,
  createScene: (game) => new GardenScene(game),
};
