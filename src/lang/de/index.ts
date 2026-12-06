// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * German, keyed by the English it translates (engine/i18n.ts). Informal
 * "du", as the keepers talk to a neighbour. Split by where the text shows.
 */
import { CORE } from "./core";
import { DAILY } from "./daily";
import { MENU } from "./menu";
import { TOWN } from "./town";

export const DE: Readonly<Record<string, string>> = { ...MENU, ...CORE, ...DAILY, ...TOWN };
