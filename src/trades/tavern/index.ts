// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countOf, stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { TavernScene } from "./scene";
import "./sprites";

export const tavern: TradeDef = {
  id: "tavern",
  name: "Tavern",
  kind: "Solitaire",
  produces: ["tincture"],
  icon: "tv_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "solved")),
  intro: INTRO,
  createScene: (game) => new TavernScene(game),
};
