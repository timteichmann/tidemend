// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "./types";
import { workshop } from "./workshop";

export const TRADES: TradeDef[] = [
  workshop,
  { id: "orchard", name: "Orchard", kind: "Match 3", produces: ["fruit", "herbs"], icon: "res_fruit" },
  { id: "apothecary", name: "Apothecary", kind: "Sorting", produces: ["tincture"], icon: "res_tincture" },
  { id: "market", name: "Market Stall", kind: "Tile matching", produces: ["goods"], icon: "res_goods" },
];

export function getTrade(id: string): TradeDef | undefined {
  return TRADES.find((t) => t.id === id);
}
