// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { ClamsScene } from "./scene";
import "./sprites";

export const clams: TradeDef = {
  id: "clams",
  name: msg("Clam Flats"),
  kind: msg("Dig logic"),
  produces: ["fish"],
  icon: "cf_sign",
  lesson: LESSON,
  createScene: (game) => new ClamsScene(game),
};
