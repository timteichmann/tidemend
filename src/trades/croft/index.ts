// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { CroftScene } from "./scene";
import "./sprites";

export const croft: TradeDef = {
  id: "croft",
  name: "Wool Croft",
  kind: "Unravelling",
  produces: ["cloth"],
  icon: "cr_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "solved")),
  intro: INTRO,
  createScene: (game) => new CroftScene(game),
};
