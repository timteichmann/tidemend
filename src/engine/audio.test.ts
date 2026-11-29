// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Runs the audio engine against a fake Web Audio context that checks the
 * rules real browsers throw on (non-finite values, exponential ramps to
 * zero, stopping before starting), so mistakes show up without a browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, makeNoise, type SfxName } from "./audio";
import { THEMES } from "./composer";

const finite = (v: number, what: string) => {
  if (!Number.isFinite(v)) throw new Error(`${what} got ${v}`);
};

class FakeParam {
  value = 0;
  setValueAtTime(v: number, t: number) { finite(v, "setValueAtTime"); finite(t, "time"); return this; }
  linearRampToValueAtTime(v: number, t: number) { finite(v, "linearRamp"); finite(t, "time"); return this; }
  exponentialRampToValueAtTime(v: number, t: number) {
    finite(t, "time");
    if (!(v > 0)) throw new Error(`exponentialRamp to ${v}`);
    return this;
  }
  setTargetAtTime(v: number, t: number, c: number) { finite(v, "setTarget"); finite(t, "time"); if (!(c > 0)) throw new Error(`time constant ${c}`); return this; }
  cancelScheduledValues() { return this; }
}

let nodes = 0;
class FakeNode {
  [k: string]: unknown;
  started: number | null = null;
  onended: (() => void) | null = null;
  constructor() {
    nodes++;
    for (const p of ["gain", "frequency", "detune", "Q", "threshold", "knee", "ratio", "attack", "release"]) this[p] = new FakeParam();
  }
  connect<T>(n: T): T { return n; }
  disconnect() {}
  start(t = 0, offset = 0) {
    finite(t, "start"); finite(offset, "offset");
    if (this.started !== null) throw new Error("started twice");
    this.started = t;
  }
  stop(t = 0) {
    finite(t, "stop");
    if (this.started === null) throw new Error("stop before start");
  }
}

class FakeBuffer {
  private data: Float32Array[];
  constructor(ch: number, readonly length: number, readonly sampleRate: number) {
    this.data = Array.from({ length: ch }, () => new Float32Array(length));
  }
  get duration() { return this.length / this.sampleRate; }
  get numberOfChannels() { return this.data.length; }
  getChannelData(i: number) { return this.data[i]!; }
  copyToChannel(src: Float32Array, i: number) { this.data[i]!.set(src); }
}

class FakeContext {
  currentTime = 0;
  state = "running";
  sampleRate = 8000;
  destination = new FakeNode();
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  createBuffer(ch: number, len: number, sr: number) { return new FakeBuffer(ch, len, sr); }
  createGain() { return new FakeNode(); }
  createOscillator() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createBufferSource() { return new FakeNode(); }
  createConvolver() { return new FakeNode(); }
  createDynamicsCompressor() { return new FakeNode(); }
}

describe("audio engine", () => {
  let listeners: Record<string, () => void>;
  let ctx: FakeContext;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners = {};
    ctx = new FakeContext();
    const target = { addEventListener: (ev: string, fn: () => void) => (listeners[ev] = fn) };
    vi.stubGlobal("window", {
      ...target,
      AudioContext: function () { return ctx; },
      localStorage: { getItem: () => null, setItem: () => {} },
    });
    vi.stubGlobal("document", { ...target, visibilityState: "visible" });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is silent and harmless before the first gesture", () => {
    const n = nodes;
    const a = new AudioEngine();
    a.attach();
    a.sfx("win");
    a.setTheme("tavern");
    expect(nodes).toBe(n);
  });

  it("plays every theme, crossfades and plays every sound without errors", () => {
    const a = new AudioEngine();
    a.attach();
    listeners.pointerdown!();
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        ctx.currentTime += 0.1;
        vi.advanceTimersByTime(100);
      }
    };
    run(5);
    const before = nodes;
    run(5);
    expect(nodes).toBeGreaterThan(before); // music is being scheduled
    const sounds: SfxName[] = ["tap", "pick", "drop", "slide", "invalid", "undo", "match", "merge", "tick", "card", "pour", "ping", "reward", "win", "restore", "splash", "hop", "flutter", "scuttle", "squeak"];
    for (const id of Object.keys(THEMES)) {
      a.setTheme(id);
      run(20);
      for (const s of sounds) for (const lvl of [0, 3, 9]) {
        ctx.currentTime += 0.05;
        a.sfx(s, lvl);
      }
    }
    a.setMusic(false);
    a.setSounds(false);
    const n = nodes;
    a.sfx("win");
    expect(nodes).toBe(n);
  });

  it("renders sound effects offline once, then plays them as a single buffer", async () => {
    let rendered = 0;
    let sources = 0;
    class FakeOffline extends FakeContext {
      constructor(_ch: number, readonly length: number, sr: number) {
        super();
        this.sampleRate = sr;
      }
      startRendering() {
        rendered++;
        const b = new FakeBuffer(1, this.length, this.sampleRate);
        b.getChannelData(0)[10] = 0.5; // a little sound, then a silent tail to trim
        return Promise.resolve(b);
      }
    }
    vi.stubGlobal("window", { ...(window as object), OfflineAudioContext: FakeOffline });
    const a = new AudioEngine();
    a.attach();
    listeners.pointerdown!();
    let live = 0;
    for (const m of ["createGain", "createOscillator", "createBiquadFilter", "createBufferSource"] as const) {
      const make = ctx[m].bind(ctx);
      ctx[m] = () => (live++, m === "createBufferSource" && sources++, make());
    }
    // Let the background prerender (and the takes it queues) finish.
    await vi.advanceTimersByTimeAsync(1000);
    expect(rendered).toBeGreaterThanOrEqual(4);
    for (let k = 0; k < 3; k++) {
      ctx.currentTime += 1;
      live = 0;
      sources = 0;
      a.sfx("restore");
      expect(sources).toBe(1);
      expect(live).toBe(1); // no oscillators, filters or gains on the live context
      await vi.advanceTimersByTimeAsync(10);
    }
  });

  describe("pre-rendered music", () => {
    let rendered: number;
    let fail: boolean;
    beforeEach(() => {
      rendered = 0;
      fail = false;
      class FakeOffline extends FakeContext {
        constructor(_ch: number, readonly length: number, sr: number) {
          super();
          this.sampleRate = sr;
        }
        startRendering() {
          rendered++;
          if (fail) return Promise.reject(new Error("no offline rendering"));
          const b = new FakeBuffer(1, this.length, this.sampleRate);
          b.getChannelData(0).fill(0.1);
          return Promise.resolve(b);
        }
      }
      class FakeWorker {
        onmessage: ((e: { data: unknown }) => void) | null = null;
        onerror: (() => void) | null = null;
        postMessage(m: { id?: number; dry?: Float32Array }) {
          if (m.dry) {
            const out = { id: m.id, left: m.dry.slice(), right: m.dry.slice() };
            queueMicrotask(() => this.onmessage?.({ data: out }));
          }
        }
      }
      vi.stubGlobal("window", { ...(window as object), OfflineAudioContext: FakeOffline });
      vi.stubGlobal("Worker", FakeWorker);
    });

    const start = () => {
      const a = new AudioEngine();
      a.attach();
      listeners.pointerdown!();
      const counts = { osc: 0, sources: [] as FakeNode[] };
      const osc = ctx.createOscillator.bind(ctx);
      const src = ctx.createBufferSource.bind(ctx);
      ctx.createOscillator = () => (counts.osc++, osc());
      ctx.createBufferSource = () => {
        const n = src();
        counts.sources.push(n);
        return n;
      };
      return { a, counts };
    };
    const run = async (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        ctx.currentTime += 0.1;
        await vi.advanceTimersByTimeAsync(100);
      }
    };

    it("plays the music as a few buffers, starting on render quanta, instead of oscillators", async () => {
      const { a, counts } = start();
      a.setTheme("tavern");
      await run(30);
      expect(rendered).toBeGreaterThan(3);
      expect(counts.osc).toBe(0);
      // Ambience loops plus one buffer per rendered chunk (the town's might not have started before the switch).
      const music = counts.sources.filter((s) => (s.buffer as FakeBuffer | undefined)?.getChannelData(1));
      expect(music.length).toBeGreaterThan(3);
      for (const s of music) expect(Math.round((s.started! * ctx.sampleRate) % 128)).toBe(0);
    });

    it("renders sound effects with their reverb, so they skip the live one", async () => {
      const { a, counts } = start();
      await run(3);
      counts.sources.length = 0;
      a.sfx("restore");
      expect(counts.sources).toHaveLength(1);
      expect((counts.sources[0]!.buffer as FakeBuffer).numberOfChannels).toBe(2);
    });

    it("stops rendering while the music is off", async () => {
      const { a } = start();
      await run(5);
      a.setMusic(false);
      await run(1);
      const n = rendered;
      await run(30);
      expect(rendered).toBe(n);
    });

    it("falls back to live synthesis if rendering fails", async () => {
      fail = true;
      const { counts } = start();
      await run(10);
      expect(counts.osc).toBeGreaterThan(0);
    });
  });

  it("keeps brown noise off sub-bass, which small speakers crackle on", () => {
    const ctx = new FakeContext() as unknown as BaseAudioContext;
    /** Power at one frequency (Goertzel), summed over a few buffers so the noise averages out. */
    const power = (bufs: Float32Array[], f: number) => {
      let sum = 0;
      const c = 2 * Math.cos((2 * Math.PI * f) / ctx.sampleRate);
      for (const d of bufs) {
        let s1 = 0, s2 = 0;
        for (let i = 0; i < d.length; i++) [s1, s2] = [d[i]! + c * s1 - s2, s1];
        sum += s1 * s1 + s2 * s2 - c * s1 * s2;
      }
      return sum;
    };
    const bufs = Array.from({ length: 10 }, () => makeNoise(ctx, 2, true).getChannelData(0));
    // Brown noise falls with frequency, so without the high-pass 20 Hz would be far louder than 300 Hz.
    expect(10 * Math.log10(power(bufs, 20) / power(bufs, 300))).toBeLessThan(-20);
  });

  it("loops noise seamlessly: the wrap is no bigger a step than any inside the buffer", () => {
    for (let k = 0; k < 10; k++) {
      const d = makeNoise(new FakeContext() as unknown as BaseAudioContext, 1, true).getChannelData(0);
      let maxStep = 0;
      for (let i = 1; i < d.length; i++) maxStep = Math.max(maxStep, Math.abs(d[i]! - d[i - 1]!));
      expect(Math.abs(d[0]! - d[d.length - 1]!)).toBeLessThanOrEqual(maxStep);
    }
  });
});
