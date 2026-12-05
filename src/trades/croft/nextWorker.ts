// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Worker that makes the Wool Croft's next picture while the current one is
 * being played, so handing it in does not stall a frame (see NextPicture).
 *
 *   in:  NextInput    what the next picture is made from
 *   out: Prepared     the picture, with the input it was made from
 */
import { prepareNext, type NextInput } from "./logic";

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown): void };

scope.onmessage = (e: MessageEvent<NextInput>) => {
  scope.postMessage(prepareNext(e.data));
};
