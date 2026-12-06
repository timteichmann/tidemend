// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { ClamsScene } from "./scene";
import "./sprites";

export const clams: TradeDef = {
  id: "clams",
  name: msg("Clam Flats"),
  kind: msg("Dig logic"),
  produces: ["fish"],
  icon: "cf_sign",
  intro: INTRO,
  createScene: (game) => new ClamsScene(game),
};
