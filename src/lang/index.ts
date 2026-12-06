// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Registers every translation table (engine/i18n.ts). Imported once from main and by tests that need German. */
import { addTable } from "../engine/i18n";
import { DE } from "./de";

addTable("de", DE);
