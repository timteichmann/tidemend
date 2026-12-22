// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * German, keyed by the English it translates (engine/i18n.ts). Informal
 * "du", as the keepers talk to a neighbour. Split by where the text shows.
 */
import { ANIMALS } from "./animals";
import { CORE } from "./core";
import { DAILY } from "./daily";
import { DECOR } from "./decor";
import { MENU } from "./menu";
import { TOWN } from "./town";
import { SHARED } from "./trades/shared";
import { WORKSHOP } from "./trades/workshop";
import { ORCHARD_TO_NETS } from "./trades/orchard-nets";
import { BAKERY_SAILLOFT } from "./trades/bakery-sailloft";
import { CROFT_HARBOR_GARDEN } from "./trades/croft-garden";
import { TAVERN } from "./trades/tavern";
import { ORDER_TRADES } from "./trades/orders";
import { BAY } from "./trades/bay";
import { PICTURES } from "./trades/pictures";

export const DE: Readonly<Record<string, string>> = { ...MENU, ...CORE, ...DAILY, ...TOWN, ...DECOR, ...ANIMALS, ...SHARED, ...WORKSHOP, ...ORCHARD_TO_NETS, ...BAKERY_SAILLOFT, ...CROFT_HARBOR_GARDEN, ...TAVERN, ...ORDER_TRADES, ...BAY, ...PICTURES };
