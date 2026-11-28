// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Small deterministic RNG (mulberry32). The state is a plain number so it can
 * live inside save data and be resumed exactly.
 */
export interface RngState {
  rngState: number;
}

export function nextRandom(s: RngState): number {
  s.rngState = (s.rngState + 0x6d2b79f5) | 0;
  let t = s.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randInt(s: RngState, minIncl: number, maxIncl: number): number {
  return minIncl + Math.floor(nextRandom(s) * (maxIncl - minIncl + 1));
}

export function pick<T>(s: RngState, arr: readonly T[]): T {
  if (arr.length === 0) throw new Error("pick from empty array");
  return arr[Math.floor(nextRandom(s) * arr.length)]!;
}

export function freshSeed(): number {
  return (Math.random() * 0xffffffff) | 0;
}
