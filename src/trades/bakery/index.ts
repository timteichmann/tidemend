// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countOf, stageReached } from "../stage";
import type { TradeDef } from "../types";
import { STAGE_AT } from "./logic";
import { BakeryScene } from "./scene";
import "./sprites";

export const bakery: TradeDef = {
  id: "bakery",
  name: "Bakery",
  kind: "Packing",
  produces: ["goods"],
  icon: "bk_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "baked")),
  createScene: (game) => new BakeryScene(game),
};
