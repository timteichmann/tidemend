// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { NetsScene } from "./scene";
import "./sprites";

export const nets: TradeDef = {
  id: "nets",
  name: msg("Net Mender"),
  kind: msg("Connect"),
  produces: ["fish"],
  icon: "nt_sign",
  lesson: LESSON,
  createScene: (game) => new NetsScene(game),
};
