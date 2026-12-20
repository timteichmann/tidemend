// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { MooringsScene } from "./scene";
import "./sprites";

export const moorings: TradeDef = {
  id: "moorings",
  name: msg("Moorings"),
  kind: msg("Boats and buoys"),
  produces: ["fruit"],
  icon: "mo_sign",
  lesson: LESSON,
  createScene: (game) => new MooringsScene(game),
};
