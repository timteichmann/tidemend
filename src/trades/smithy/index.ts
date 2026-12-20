// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { SmithyScene } from "./scene";
import "./sprites";

export const smithy: TradeDef = {
  id: "smithy",
  name: msg("Smithy"),
  kind: msg("Chain links"),
  produces: ["iron"],
  icon: "sm_sign",
  lesson: LESSON,
  createScene: (game) => new SmithyScene(game),
};
