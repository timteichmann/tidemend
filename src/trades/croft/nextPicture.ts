// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The next Wool Croft picture, made in a worker while the current one is
 * played. Making one can take a good part of a second on a phone; done on the
 * tap that finishes a picture, it froze the game. `finishPuzzle` uses it only
 * if it was made from the very state being handed in, and otherwise makes the
 * picture itself, so the result is the same either way.
 */
import { nextInput, sameInput, type CroftState, type NextInput, type Prepared } from "./logic";

let worker: Worker | null | undefined;
let asked: NextInput | null = null;
let ready: Prepared | null = null;

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === "undefined") return null;
  try {
    const w = new Worker(new URL("./nextWorker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Prepared>) => {
      if (asked && sameInput(e.data.input, asked)) ready = e.data;
    };
    // A worker that fails leaves every picture to be made on the spot.
    w.onerror = () => {
      w.terminate();
      worker = null;
      asked = null;
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** Start making the picture that will follow the current one of `s`, unless that is already under way. `found`: the logbook's heirlooms. */
export function prepare(s: CroftState, found: readonly string[]): void {
  const input = nextInput(s, found);
  if (asked && sameInput(asked, input)) return;
  const w = getWorker();
  if (!w) return;
  asked = input;
  ready = null;
  w.postMessage(input);
}

/** The picture made for `s`, if it is done and still fits. */
export function preparedFor(s: CroftState, found: readonly string[]): Prepared | null {
  return ready && sameInput(ready.input, nextInput(s, found)) ? ready : null;
}
