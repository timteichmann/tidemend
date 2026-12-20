// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { OrchardScene } from "./scene";

export const orchard: TradeDef = {
  id: "orchard",
  name: msg("Orchard"),
  kind: msg("Match 3"),
  produces: ["fruit", "herbs"],
  icon: "or_apple",
  lesson: LESSON,
  createScene: (game) => new OrchardScene(game),
};
