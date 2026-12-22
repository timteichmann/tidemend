// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it } from "vitest";
import { textWidth } from "../engine/font";
import { LANGUAGES, setLanguage } from "../engine/i18n";
import "../lang";
import { backupLabel } from "./backup";

afterEach(() => setLanguage("en"));

it("fits the upright menu, 110 wide, however old the backup is", () => {
  for (const lang of LANGUAGES) {
    setLanguage(lang);
    for (const day of [null, "2026-12-22", "2026-12-21", "2026-08-01", "2000-01-01"]) {
      expect(textWidth(backupLabel(day, "2026-12-22"))).toBeLessThanOrEqual(102);
    }
  }
});

it("says how long ago the town was exported", () => {
  expect(backupLabel(null, "2026-12-22")).toBe("Backup: none yet");
  expect(backupLabel("2026-12-22", "2026-12-22")).toBe("Backup: today");
  // The clock turned back.
  expect(backupLabel("2026-12-24", "2026-12-22")).toBe("Backup: today");
  expect(backupLabel("2026-12-21", "2026-12-22")).toBe("Backup: yesterday");
  expect(backupLabel("2026-11-30", "2026-12-22")).toBe("Backup: 22 days ago");
});
