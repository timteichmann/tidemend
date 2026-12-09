// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BUILDINGS } from "../core/buildings";
import { clampStage, type StageHost } from "../core/stages";
import type { TradeDef } from "./types";
import { apothecary } from "./apothecary";
import { bakery } from "./bakery";
import { belltower } from "./belltower";
import { cider } from "./cider";
import { clams } from "./clams";
import { croft } from "./croft";
import { garden } from "./garden";
import { harbor } from "./harbor";
import { lighthouse } from "./lighthouse";
import { market } from "./market";
import { moorings } from "./moorings";
import { nets } from "./nets";
import { orchard } from "./orchard";
import { cargo } from "./cargo";
import { sailloft } from "./sailloft";
import { smithy } from "./smithy";
import { tavern } from "./tavern";
import { tidemill } from "./tidemill";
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
  clams,
  cider,
  tidemill,
  moorings,
  cargo,
];

export function getTrade(id: string): TradeDef | undefined {
  return TRADES.find((t) => t.id === id);
}

/**
 * Give every restored building without a stage (saves from before stages)
 * the one its trade's progress had reached (see stage.ts). Returns whether
 * anything changed.
 */
export function adoptLegacyStages(st: StageHost & { trades: Record<string, unknown> }): boolean {
  let changed = false;
  for (const id of st.restored) {
    if (st.stages[id] !== undefined) continue;
    const b = BUILDINGS.find((b) => b.id === id);
    const trade = b?.unlocksTrade ? getTrade(b.unlocksTrade) : undefined;
    st.stages[id] = trade?.legacyStage ? clampStage(trade.legacyStage(st.trades[trade.id])) : 1;
    changed = true;
  }
  return changed;
}
