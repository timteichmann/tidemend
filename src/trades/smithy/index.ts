// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { SmithyScene } from "./scene";
import "./sprites";

export const smithy: TradeDef = {
  id: "smithy",
  name: "Smithy",
  kind: "Chain links",
  produces: ["iron"],
  icon: "sm_sign",
  createScene: (game) => new SmithyScene(game),
};
