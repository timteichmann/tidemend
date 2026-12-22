// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * When this town was last exported to a file, for the menu's quiet line on
 * it. It is kept on the device beside the settings, not in the save: the
 * file it speaks of was made here.
 */
import { t } from "../engine/i18n";
import { saveSetting } from "../engine/settings";
import { dayNumber, isDayKey, todayKey } from "./days";

const STORAGE_KEY = "tidemend.backup";

/** The town and a file are the same as of today: exported, or just imported. */
export function noteBackup(): void {
  saveSetting(STORAGE_KEY, todayKey());
}

/** A new town: no file has it. */
export function forgetBackup(): void {
  saveSetting(STORAGE_KEY, "");
}

function lastBackup(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const day = window.localStorage.getItem(STORAGE_KEY);
    return isDayKey(day) ? day : null;
  } catch {
    return null;
  }
}

/** The menu's line on a backup made on `day`. */
export function backupLabel(day = lastBackup(), today = todayKey()): string {
  if (day === null) return t("Backup: none yet");
  const n = dayNumber(today) - dayNumber(day);
  if (n <= 0) return t("Backup: today");
  if (n === 1) return t("Backup: yesterday");
  return t("Backup: {n} days ago", { n });
}
