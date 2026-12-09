// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { QuayScene } from "./scene";
import "./sprites";

export const quay: TradeDef = {
  id: "quay",
  name: msg("Stone Quay"),
  kind: msg("Stone laying"),
  produces: ["timber"],
  icon: "qs_sign",
  intro: INTRO,
  createScene: (game) => new QuayScene(game),
};
