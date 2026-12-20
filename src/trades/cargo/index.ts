// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { CargoScene } from "./scene";
import "./sprites";

export const cargo: TradeDef = {
  id: "cargo",
  name: msg("Cargo Dock"),
  kind: msg("Crate loading"),
  produces: ["timber"],
  icon: "cd_sign",
  lesson: LESSON,
  createScene: (game) => new CargoScene(game),
};
