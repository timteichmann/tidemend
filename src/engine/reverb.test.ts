// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { normalizationScale, soundEnd, StereoConvolver } from "./reverb";

function noise(n: number, seed: number): Float32Array {
  let s = seed;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = s / 2 ** 31 - 1;
  }
  return out;
}

function direct(x: Float32Array, h: Float32Array, scale: number): Float64Array {
  const out = new Float64Array(x.length + h.length - 1);
  for (let i = 0; i < x.length; i++) for (let j = 0; j < h.length; j++) out[i + j]! += x[i]! * h[j]! * scale;
  return out;
}

describe("StereoConvolver", () => {
  it("matches direct convolution for both channels", () => {
    const x = noise(1000, 1);
    x.fill(0, 300, 700); // silent stretch: skipped blocks must still line up
    const irL = noise(333, 2);
    const irR = noise(333, 3);
    const conv = new StereoConvolver(irL, irR, 0.5, 64);
    const [l, r] = conv.convolve(x, 2);
    const wantL = direct(x, irL, 1);
    const wantR = direct(x, irR, 1);
    expect(l.length).toBe(wantL.length);
    let err = 0;
    for (let i = 0; i < l.length; i++) err = Math.max(err, Math.abs(l[i]! - wantL[i]!), Math.abs(r[i]! - wantR[i]!));
    expect(err).toBeLessThan(1e-4);
  });

  it("handles input shorter than one block", () => {
    const x = noise(10, 4);
    const ir = noise(100, 5);
    const [l] = new StereoConvolver(ir, ir, 1, 32).convolve(x);
    const want = direct(x, ir, 1);
    for (let i = 0; i < want.length; i++) expect(l[i]).toBeCloseTo(want[i]!, 4);
  });
});

describe("normalizationScale", () => {
  it("follows the browsers' version of the Web Audio spec formula", () => {
    const ch = [new Float32Array(100).fill(0.5), new Float32Array(100).fill(-0.5)];
    // power = 0.5, scale = 1/0.5 * -58 dB * 44100/48000
    expect(normalizationScale(ch, 48000)).toBeCloseTo(2 * Math.pow(10, -58 / 20) * (44100 / 48000), 10);
  });
});

describe("soundEnd", () => {
  it("finds where the silent tail starts, as the plain definition does", () => {
    const naive = (chs: Float32Array[]) => {
      let end = chs[0]!.length;
      while (end > 1 && chs.every((d) => Math.abs(d[end - 1]!) < 1e-5)) end--;
      return end;
    };
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 50; k++) {
      const n = 1 + Math.floor(rnd() * 300);
      const chs = Array.from({ length: 1 + (k % 2) }, () => {
        const d = new Float32Array(n);
        const loud = Math.floor(rnd() * n);
        for (let i = 0; i < loud; i++) d[i] = rnd() < 0.5 ? (rnd() - 0.5) : 0;
        for (let i = loud; i < n; i++) d[i] = (rnd() - 0.5) * 1e-6;
        return d;
      });
      expect(soundEnd(chs)).toBe(naive(chs));
    }
  });
});
