// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { WorkshopScene } from "./scene";

export const workshop: TradeDef = {
  id: "workshop",
  name: "Workshop",
  kind: "Merge",
  produces: ["timber", "iron", "cloth"],
  icon: "ws_wood_3",
  createScene: (game) => new WorkshopScene(game),
};
