// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Worker that adds the room reverb to pre-rendered audio, off both the main
 * thread and the real-time audio thread (see ReverbWorker in audio.ts).
 *
 *   in:  { irL, irR, scale }                 once, the impulse response
 *   in:  { id, dry, send }                   mono audio and its send level
 *   out: { id, left, right }                 dry + send · reverb, in stereo, without the silent tail
 */
import { soundEnd, StereoConvolver } from "./reverb";

export interface ReverbInit { irL: Float32Array; irR: Float32Array; scale: number }
export interface ReverbJob { id: number; dry: Float32Array; send: number }
export interface ReverbDone { id: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }

let conv: StereoConvolver | null = null;
const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown, t: Transferable[]): void };

scope.onmessage = (e: MessageEvent<ReverbInit | ReverbJob>) => {
  const m = e.data;
  if ("irL" in m) {
    conv = new StereoConvolver(m.irL, m.irR, m.scale);
    return;
  }
  const [left, right] = conv!.convolve(m.dry, m.send);
  for (let i = 0; i < m.dry.length; i++) {
    left[i] = left[i]! + m.dry[i]!;
    right[i] = right[i]! + m.dry[i]!;
  }
  // Without the silent end of the reverb tail.
  const end = soundEnd([left, right]);
  const done: ReverbDone = { id: m.id, left: left.subarray(0, end), right: right.subarray(0, end) };
  scope.postMessage(done, [left.buffer, right.buffer]);
};
