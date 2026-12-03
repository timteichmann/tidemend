// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "./types";
import { apothecary } from "./apothecary";
import { bakery } from "./bakery";
import { belltower } from "./belltower";
import { croft } from "./croft";
import { garden } from "./garden";
import { harbor } from "./harbor";
import { lighthouse } from "./lighthouse";
import { market } from "./market";
import { nets } from "./nets";
import { orchard } from "./orchard";
import { sailloft } from "./sailloft";
import { smithy } from "./smithy";
import { tavern } from "./tavern";
import { workshop } from "./workshop";

export const TRADES: TradeDef[] = [
  workshop,
  orchard,
  apothecary,
  market,
  nets,
  bakery,
  sailloft,
  croft,
  harbor,
  garden,
  tavern,
  lighthouse,
  smithy,
  belltower,
];

export function getTrade(id: string): TradeDef | undefined {
  return TRADES.find((t) => t.id === id);
}
