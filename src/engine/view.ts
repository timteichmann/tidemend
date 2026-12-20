// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The player's View setting: Auto follows the device as it turns (the game
 * lays itself out upright or on its side, see display.ts); Portrait and
 * Landscape keep the game one way whichever way the device is held, as the
 * phone's own rotation lock would.
 *
 * Where the browser lets a page lock the screen's orientation (fullscreen on
 * Android), the game asks for that. Elsewhere the game turns its own canvas a
 * quarter turn when the screen and the choice disagree (`viewTurn`), and
 * taps are turned back with it (Display.toLogical).
 *
 * Only offered on touch screens (`canTurnView`): a desktop window has
 * nothing to turn. "Auto" unless chosen.
 */
import { msg } from "./i18n";

const STORAGE_KEY = "tidemend.view";

export type ViewChoice = "auto" | "portrait" | "landscape";
export const VIEWS: readonly ViewChoice[] = ["auto", "portrait", "landscape"];
/** Each choice's name on the settings button (translated there). */
export const VIEW_NAMES: Record<ViewChoice, string> = { auto: msg("auto"), portrait: msg("portrait"), landscape: msg("landscape") };

let choice = load();
const listeners: ((c: ViewChoice) => void)[] = [];

export function viewChoice(): ViewChoice {
  return choice;
}

export function setViewChoice(c: ViewChoice): void {
  choice = c;
  for (const fn of listeners) fn(c);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, c);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
  lockView();
}

/** Call `fn` whenever the setting changes. */
export function onViewChoice(fn: (c: ViewChoice) => void): void {
  listeners.push(fn);
}

/** A touch screen, which may be turned: only there does the setting mean anything. */
export function canTurnView(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/**
 * How far, in degrees clockwise, the game turns its canvas on a `vw` x `vh`
 * screen so it shows as chosen: 0, 90 or -90.
 *
 * With the screen on its side but Portrait chosen, the game turns back
 * against the way the browser turned the page (the screen's angle), so it
 * stays where it was on the glass. With the screen upright but Landscape
 * chosen, it turns the way a phone's landscape lock does: a quarter turn
 * clockwise, read with the phone turned to the left.
 */
export function viewTurn(vw: number, vh: number, c: ViewChoice = choice, angle = screenAngle()): number {
  if (c === "auto" || (c === "landscape") === vw > vh) return 0;
  if (vw > vh) return angle === 270 ? 90 : -90;
  return 90;
}

/** The screen's angle from its natural orientation (0, 90, 180 or 270), where the browser says. */
function screenAngle(): number {
  if (typeof screen === "undefined") return 0;
  const a = screen.orientation?.angle;
  return typeof a === "number" ? ((a % 360) + 360) % 360 : 90;
}

type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };

/**
 * Ask the browser to hold the screen as chosen, or let it turn again with
 * Auto. Browsers only allow it in some states (fullscreen on Android), and
 * refuse quietly elsewhere: the game then turns its canvas instead.
 */
export function lockView(): void {
  if (typeof screen === "undefined" || !canTurnView()) return;
  const o = screen.orientation as Lockable | undefined;
  if (!o) return;
  try {
    if (choice === "auto") o.unlock?.();
    else void o.lock?.(choice)?.catch(() => {});
  } catch {
    // Not supported here.
  }
}

function load(): ViewChoice {
  if (typeof window === "undefined") return "auto";
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return VIEWS.includes(v as ViewChoice) ? (v as ViewChoice) : "auto";
  } catch {
    return "auto";
  }
}
