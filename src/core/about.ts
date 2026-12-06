// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Legal notices and the source link shown in the game (AGPL-3.0 sections 5 and 6). */
import { t } from "../engine/i18n";

export const SOURCE_URL = "https://github.com/timteichmann/tidemend";
export const COPYRIGHT = "(C) 2026 Tim Teichmann";

/** The About page's text, in the current language. */
export function aboutText(): string {
  return [
    t("A cozy puzzle collection. No ads, no timers, no accounts. Your town lives in this browser, so export a save now and then."),
    "",
    t("Tidemend is free software under the GNU AGPL v3 (AGPL-3.0-only). It comes with ABSOLUTELY NO WARRANTY. You may share and change it under that license. See LICENSE in the source code:"),
    SOURCE_URL.replace("https://", ""),
    "",
    t("The Tidemend name and logo are not covered by the license."),
  ].join("\n");
}
