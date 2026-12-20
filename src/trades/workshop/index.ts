// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { WorkshopScene } from "./scene";

export const workshop: TradeDef = {
  id: "workshop",
  name: msg("Workshop"),
  kind: msg("Merge"),
  produces: ["timber", "iron", "cloth"],
  icon: "ws_wood_3",
  lesson: LESSON,
  createScene: (game) => new WorkshopScene(game),
};
