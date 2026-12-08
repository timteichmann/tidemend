// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * All sound is synthesised at runtime with Web Audio: no audio files.
 *
 *  - Music: generative themes per scene (composer.ts) on soft voices with a
 *    small generated reverb, crossfaded when the scene changes.
 *  - Ambience: quiet noise beds (waves, hearth, wind) under the music.
 *  - Sound effects: short, soft and tuned to the current scene's key, with a
 *    little random variation so repeats don't grate.
 *
 * Browsers only allow audio after a user gesture, so the context is created
 * on the first tap. Everything is a no-op until then (and in tests).
 */
import { Composer, getTheme, pentatonic, type Ambience, type NoteEvent, type Theme, type Voice } from "./composer";
import { experiments } from "./experiments";
import { buzz } from "./haptics";
import { msg } from "./i18n";
import { normalizationScale, soundEnd } from "./reverb";
import type { ReverbDone, ReverbInit, ReverbJob } from "./reverbWorker";

export type SfxName =
  | "tap" | "pick" | "drop" | "slide" | "invalid" | "undo"
  | "match" | "merge" | "tick" | "card" | "pour" | "ping"
  | "reward" | "win" | "restore" | "clang"
  // Critters answering a tap on the scenery (art/critters.ts).
  | "splash" | "hop" | "flutter" | "scuttle" | "squeak" | "bleat"
  // The town's dog and cats (town/pets.ts).
  | "woof" | "meow"
  // The town's other animals (town/wildlife.ts, town/hens.ts).
  | "cluck" | "crow" | "quack" | "peep" | "arf" | "hoot" | "squawk" | "snuffle";

/** A volume step: 0 is off, VOLUME_STEPS.length - 1 is full. */
export type Volume = number;

/** Gain of each volume step, Off > Low > Medium > High > Full, roughly evenly spaced in loudness. */
const VOLUME_GAINS = [0, 0.2, 0.4, 0.65, 1];
export const VOLUME_STEPS: readonly string[] = [msg("Off"), msg("Low"), msg("Medium"), msg("High"), msg("Full")];
export const FULL_VOLUME: Volume = VOLUME_GAINS.length - 1;

/** The next volume in the menu's cycle: from Full to Off first, then up again step by step. */
export function nextVolume(v: Volume): Volume {
  return (v + 1) % VOLUME_GAINS.length;
}

interface AudioSettings {
  music: Volume;
  sounds: Volume;
}

const STORAGE_KEY = "tidemend.audio";
const LOOKAHEAD = 0.6;
const CROSSFADE = 1.6;

/**
 * Music is rendered ahead in chunks of about this many seconds (whole bars),
 * and the next chunk starts rendering once less than RENDER_AHEAD seconds of
 * rendered music are left to play.
 */
const CHUNK_SECONDS = 6;
const RENDER_AHEAD = 12;

const MUSIC_LEVEL = 0.55;
const MUSIC_SEND = 0.55;
const REVERB_LEVEL = 0.5;
const AMBIENCE_LEVEL = 0.32;
const SFX_LEVEL = 0.7;
/** The weather's sounds, on the ambience bus at full rain, wind and nearness. */
const RAIN_LEVEL = 0.8;
const WIND_LEVEL = 0.55;
const THUNDER_LEVEL = 0.9;
/** Cutoff (Hz) of the high-pass under the whole mix; see build. */
const MASTER_HIGHPASS = 40;
/** The Qs of the two second-order sections of a fourth-order Butterworth filter. */
const BUTTERWORTH4_Q = [0.5412, 1.3066];

function mtof(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * How long after its gain is set to 0 (setTargetAtTime, time constant up to
 * 1.5 s) a sound has died away below hearing (-80 dB), so its nodes can stop.
 */
const SILENT_AFTER = 1.5 * 9.5;

/** Rain and wind under the town's music: their gains, and the loops and LFOs feeding them. */
interface WeatherBed {
  rain: GainNode;
  wind: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** One playing theme: its composer, gain (for crossfades) and ambience nodes. */
interface Track {
  theme: Theme;
  composer: Composer;
  gain: GainNode;
  /** Live synthesis only: context time of the next bar to schedule. */
  nextBar: number;
  ambience: { gain: GainNode; sources: AudioScheduledSourceNode[] } | null;
  /** Pre-rendered music (see renderAhead): the frame its first chunk started at, once it has. */
  startFrame: number | null;
  /** Seconds of music, from the start, handed to rendering so far. */
  rendered: number;
  rendering: boolean;
  ended: boolean;
  sources: Set<AudioBufferSourceNode>;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicBus!: GainNode;
  private ambienceBus!: GainNode;
  private sfxBus!: GainNode;
  /** Sound effects rendered with their reverb already in (see renderNext): no live reverb send. */
  private sfxWetBus!: GainNode;
  private reverb!: GainNode;
  private musicSend!: GainNode;
  /** Adds the reverb to pre-rendered music off the audio thread; null means music is synthesised live. */
  private reverbWorker: ReverbWorker | null = null;
  private noiseBuf!: AudioBuffer;
  private brownBuf!: AudioBuffer;
  /** Rain and wind under the town's music (setWeather), made the first time there is weather. */
  private weatherBed: WeatherBed | null = null;
  private weatherWant = { rain: 0, wind: 0 };
  /**
   * Context time after which a fade to silence is over: the weather's (both
   * at 0), the music's (turned off) or everything's (music and sounds off).
   * Then the silent nodes are stopped, or the whole context suspended, so the
   * audio thread doesn't keep computing silence. See stopSilent.
   */
  private weatherQuietAt = Infinity;
  private musicQuietAt = Infinity;
  private allQuietAt = Infinity;
  private track: Track | null = null;
  private themeId = "town";
  private lastSfx = new Map<string, number>();
  /** Rendered sound effects by theme, name and level; see queueRender. */
  private sfxCache = new Map<string, AudioBuffer[]>();
  private sfxCacheBytes = 0;
  private renderQueue: { key: string; name: SfxName; level: number; theme: Theme }[] = [];
  settings: AudioSettings = { music: FULL_VOLUME, sounds: FULL_VOLUME };

  /** Load settings and wait for the first gesture to start audio. Call once from main. */
  attach(): void {
    this.settings = loadSettings();
    const unlock = () => this.unlock();
    for (const ev of ["pointerdown", "pointerup", "keydown", "touchend"]) {
      window.addEventListener(ev, unlock, { capture: true, passive: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.visibilityState === "hidden") void this.ctx.suspend();
      else if (this.audible()) void this.ctx.resume();
    });
  }

  private unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended" && document.visibilityState !== "hidden" && this.audible()) void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor || experiments.noaudio) return;
    let ctx: AudioContext;
    try {
      // "balanced" gets a larger output buffer than "interactive": a little more delay on taps, but the
      // audio thread has slack when the phone is briefly busy, so music doesn't crackle or stutter.
      ctx = new Ctor({ latencyHint: "balanced" });
    } catch {
      return;
    }
    this.ctx = ctx;
    this.build(ctx);
    void ctx.resume();
    this.noteQuiet();
    this.startTrack(false);
    this.setWeather(this.weatherWant.rain, this.weatherWant.wind);
    // Notes are scheduled LOOKAHEAD (0.6 s) ahead and rendered music further: five ticks a
    // second leave a margin of 0.4 s, and wake the page half as often as ten.
    setInterval(() => this.tick(), 200);
  }

  private build(ctx: AudioContext): void {
    // Gentle limiter so stacked sounds never clip.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.01;
    comp.release.value = 0.3;
    // A soft overall high cut keeps everything warm.
    const warm = ctx.createBiquadFilter();
    warm.type = "lowpass";
    warm.frequency.value = 7000;
    comp.connect(warm).connect(ctx.destination);

    // A safety net under everything: nothing musical lies below the lowest note (MIDI 36, 65 Hz),
    // but the keys' 1:1 FM puts a sideband at 0 Hz (a DC offset), which would pump the compressor.
    // Fourth-order Butterworth: flat (-0.1 dB) at 65 Hz, -24 dB at 20 Hz.
    const master = ctx.createGain();
    master.gain.value = 0.9;
    let into: AudioNode = master;
    for (const q of BUTTERWORTH4_Q) {
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = MASTER_HIGHPASS;
      hp.Q.value = q;
      into = into.connect(hp);
    }
    into.connect(comp);

    const conv = ctx.createConvolver();
    const impulse = makeImpulse(ctx, 2.6);
    conv.buffer = impulse;
    this.reverb = ctx.createGain();
    this.reverb.gain.value = REVERB_LEVEL;
    this.reverb.connect(conv).connect(master);
    if (offlineContext()) this.reverbWorker = ReverbWorker.create(impulse);

    this.musicBus = ctx.createGain();
    this.ambienceBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.gain.value = MUSIC_LEVEL * VOLUME_GAINS[this.settings.music]!;
    this.ambienceBus.gain.value = AMBIENCE_LEVEL * VOLUME_GAINS[this.settings.music]!;
    this.sfxWetBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxWetBus.gain.value = SFX_LEVEL * VOLUME_GAINS[this.settings.sounds]!;
    for (const bus of [this.musicBus, this.ambienceBus, this.sfxBus, this.sfxWetBus]) bus.connect(master);
    const send = (from: GainNode, amount: number) => {
      const g = ctx.createGain();
      g.gain.value = amount;
      from.connect(g).connect(this.reverb);
      return g;
    };
    this.musicSend = send(this.musicBus, MUSIC_SEND);
    // Rendered music has its reverb in already (renderAhead): a send at 0 would still keep the
    // live reverb working through silence, about a tenth of the audio thread. See synthesiseLive.
    if (this.reverbWorker) this.musicSend.disconnect();
    send(this.sfxBus, SFX_SEND);

    this.noiseBuf = makeNoise(ctx, 4, false);
    this.brownBuf = makeNoise(ctx, 6, true);
  }

  // ---------------------------------------------------------------- settings

  setMusic(v: Volume): void {
    this.settings.music = v;
    saveSettings(this.settings);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(MUSIC_LEVEL * VOLUME_GAINS[v]!, t, 0.3);
    this.ambienceBus.gain.setTargetAtTime(AMBIENCE_LEVEL * VOLUME_GAINS[v]!, t, 0.3);
    this.noteQuiet();
    if (!v) return;
    // Back from off: bring back what stopSilent stopped.
    const tr = this.track;
    if (tr && !tr.ambience && !tr.ended) tr.ambience = this.startAmbience(tr.theme.ambience, tr.theme.ambienceLevel, false);
    this.setWeather(this.weatherWant.rain, this.weatherWant.wind);
  }

  setSounds(v: Volume): void {
    this.settings.sounds = v;
    saveSettings(this.settings);
    if (!this.ctx) return;
    for (const bus of [this.sfxBus, this.sfxWetBus]) bus.gain.setTargetAtTime(SFX_LEVEL * VOLUME_GAINS[v]!, this.ctx.currentTime, 0.05);
    this.noteQuiet();
  }

  /** Whether anything may be heard: otherwise the context is suspended (see stopSilent). */
  private audible(): boolean {
    return this.settings.music > 0 || this.settings.sounds > 0;
  }

  /** Note when the music, or everything, has faded out after a settings change, and wake a suspended context. */
  private noteQuiet(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.musicQuietAt = this.settings.music ? Infinity : t + SILENT_AFTER;
    this.allQuietAt = this.audible() ? Infinity : t + SILENT_AFTER;
    if (this.audible() && ctx.state === "suspended" && document.visibilityState !== "hidden") void ctx.resume();
  }

  /**
   * Stop whatever has faded to silence: the weather bed once rain and wind
   * are both gone, the ambience and weather while music is off, and the whole
   * context while music and sounds are both off. They are made again when
   * wanted; nothing that could be heard changes.
   */
  private stopSilent(ctx: AudioContext): void {
    const t = ctx.currentTime;
    const bed = this.weatherBed;
    if (bed && (t > this.weatherQuietAt || t > this.musicQuietAt)) {
      for (const s of bed.sources) s.stop();
      bed.rain.disconnect();
      bed.wind.disconnect();
      this.weatherBed = null;
      this.weatherQuietAt = Infinity;
    }
    const amb = this.track?.ambience;
    if (amb && t > this.musicQuietAt) {
      for (const s of amb.sources) s.stop();
      amb.gain.disconnect();
      this.track!.ambience = null;
    }
    if (t > this.allQuietAt) {
      this.allQuietAt = Infinity;
      void ctx.suspend();
    }
  }

  // ------------------------------------------------------------------- music

  /** Switch the background theme (by scene id); crossfades if audio is running. */
  setTheme(id: string): void {
    if (getTheme(id).id === getTheme(this.themeId).id) return;
    this.themeId = id;
    if (this.ctx) this.startTrack(true);
  }

  private startTrack(fade: boolean): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const old = this.track;
    if (old) {
      old.ended = true;
      for (const s of old.sources) s.stop(t + CROSSFADE + 0.1);
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(old.gain.gain.value, t);
      old.gain.gain.linearRampToValueAtTime(0, t + CROSSFADE);
      const amb = old.ambience;
      if (amb) {
        amb.gain.gain.cancelScheduledValues(t);
        amb.gain.gain.setValueAtTime(amb.gain.gain.value, t);
        amb.gain.gain.linearRampToValueAtTime(0, t + CROSSFADE);
        for (const s of amb.sources) s.stop(t + CROSSFADE + 0.1);
      }
      setTimeout(() => {
        old.gain.disconnect();
        amb?.gain.disconnect();
      }, (CROSSFADE + LOOKAHEAD + 4) * 1000);
    }
    const theme = getTheme(this.themeId);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(fade ? 0 : 1, t);
    if (fade) gain.gain.linearRampToValueAtTime(1, t + CROSSFADE);
    gain.connect(this.musicBus);
    const seed = (Math.random() * 0xffffffff) | 0;
    this.track = {
      theme,
      composer: new Composer(theme, seed),
      gain,
      nextBar: t + (fade ? 0.4 : 0.1),
      ambience: this.startAmbience(theme.ambience, theme.ambienceLevel, fade),
      startFrame: null,
      rendered: 0,
      rendering: false,
      ended: false,
      sources: new Set(),
    };
    // After the crossfade, which is busy enough on its own.
    setTimeout(() => this.prerender(), (fade ? CROSSFADE + 0.5 : 0.5) * 1000);
  }

  private tick(): void {
    const ctx = this.ctx;
    const tr = this.track;
    if (!ctx || ctx.state !== "running") return;
    this.stopSilent(ctx);
    if (!tr) return;
    if (this.reverbWorker) {
      this.renderAhead(tr);
      return;
    }
    const now = ctx.currentTime;
    // After a suspend the clock may have jumped: don't try to catch up.
    if (tr.nextBar < now) tr.nextBar = now + 0.1;
    // Music off: nothing to schedule, and it carries on from now when it's back.
    if (!this.settings.music) return;
    while (tr.nextBar < now + LOOKAHEAD) {
      const spb = 60 / tr.theme.bpm;
      for (const n of tr.composer.nextBar()) this.note(n, tr.nextBar + n.beat * spb, spb, tr.gain);
      tr.nextBar += tr.composer.barSeconds;
    }
  }

  private note(n: NoteEvent, at: number, spb: number, dest: AudioNode): void {
    playVoice(this.ctx!, n.voice, Math.max(at, this.ctx!.currentTime), mtof(n.midi), n.dur * spb, n.vel, dest);
  }

  /**
   * Render the next few bars of music ahead of time, off the real-time audio
   * thread: the notes in an OfflineAudioContext, the reverb in a worker. The
   * audio thread then only plays one buffer per chunk instead of running
   * hundreds of oscillators, filters and a long convolution, which phones
   * can't always keep up with (the music crackles). Sounds the same as the
   * live synthesis in tick(), which remains as the fallback.
   */
  private renderAhead(tr: Track): void {
    const ctx = this.ctx!;
    const worker = this.reverbWorker!;
    const Offline = offlineContext()!;
    if (tr.rendering || tr.ended || !this.settings.music) return;
    const rate = ctx.sampleRate;
    const now = ctx.currentTime;
    if (tr.startFrame !== null) {
      const queued = tr.startFrame / rate + tr.rendered - now;
      if (queued > RENDER_AHEAD) return;
      // Fallen behind (music was off, or the tab was away): carry on from now rather than catch up.
      if (queued < 0.05) tr.rendered = now + 0.1 - tr.startFrame / rate;
    }
    const spb = 60 / tr.theme.bpm;
    const barSeconds = tr.composer.barSeconds;
    const bars = tr.rendered === 0 ? 1 : Math.max(1, Math.round(CHUNK_SECONDS / barSeconds));
    const offset = tr.rendered;
    const notes: { n: NoteEvent; at: number }[] = [];
    let first = 0;
    let length = 0;
    for (let b = 0; b < bars; b++) {
      for (const n of tr.composer.nextBar()) {
        // Notes may be nudged a little before the bar (see Composer.jitter).
        const at = b * barSeconds + n.beat * spb;
        notes.push({ n, at });
        first = Math.min(first, at);
        length = Math.max(length, at + voiceLength(n.voice, n.dur * spb));
      }
    }
    for (let b = 0; b < bars; b++) tr.rendered += barSeconds;
    if (tr.startFrame === null && !notes.length) tr.startFrame = Math.ceil((now + 0.05) * rate);
    if (!notes.length) return;

    // Buffers start on a render quantum of the real context: then every note
    // falls on the same frame, and the same place within its quantum, as it
    // would played live. That matters for the FM voices, which come out
    // differently depending on where in a quantum they start. And they start
    // a quantum early, as Chromium renders a note that starts between two
    // frames of an offline context's first quantum differently too.
    const Q = 128;
    let bufFrame: number | null = null;
    /** Where the chunk's bar 0 falls in the buffer, in seconds. */
    let bar0: number;
    if (tr.startFrame === null) {
      bar0 = (Q + Math.ceil(-first * rate)) / rate;
    } else {
      const abs = tr.startFrame / rate + offset;
      bufFrame = (Math.floor(((abs + first) * rate) / Q) - 1) * Q;
      bar0 = abs - bufFrame / rate;
    }

    tr.rendering = true;
    // In small steps, with the main thread free in between: it may be busy with a scene switch.
    const render = async () => {
      // A little past the last note: the filters ring on briefly after their oscillators stop.
      const off = new Offline(1, Math.ceil((bar0 + length + 0.25) * rate), rate);
      for (let i = 0; i < notes.length; i++) {
        const { n, at } = notes[i]!;
        playVoice(off, n.voice, bar0 + at, mtof(n.midi), n.dur * spb, n.vel, off.destination);
        if (i % 6 === 5) await nextTask();
      }
      const dry = (await off.startRendering()).getChannelData(0);
      const [left, right] = await worker.render(dry.slice(0, soundEnd([dry])), MUSIC_SEND * REVERB_LEVEL);
      if (tr.ended) return;
      const buf = await stereoBuffer(ctx, left, right);
      if (tr.ended) return;
      const now = Math.ceil((ctx.currentTime + 0.02) * rate);
      if (bufFrame === null) {
        // The first chunk: the music starts now (on a quantum).
        bufFrame = Math.ceil(now / Q) * Q;
        tr.startFrame = bufFrame + Math.round(bar0 * rate);
      }
      const skip = Math.max(0, now - bufFrame);
      if (skip >= buf.length) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(tr.gain);
      src.start((bufFrame + skip) / rate, skip / rate);
      tr.sources.add(src);
      src.onended = () => {
        src.disconnect();
        tr.sources.delete(src);
      };
    };
    render().then(
      () => {
        tr.rendering = false;
        this.renderAhead(tr);
      },
      () => this.synthesiseLive(tr),
    );
  }

  /** Rendering ahead failed: synthesise the music live from now on, with the live reverb. */
  private synthesiseLive(tr: Track): void {
    tr.rendering = false;
    this.reverbWorker = null;
    this.musicSend.connect(this.reverb);
    tr.nextBar = this.ctx!.currentTime + 0.1;
  }

  // ---------------------------------------------------------------- ambience

  private startAmbience(kind: Ambience, level: number, fade: boolean): Track["ambience"] {
    // With music off it starts when music comes back (setMusic).
    if (kind === "none" || level <= 0 || !this.settings.music) return null;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(level, t + (fade ? CROSSFADE * 1.5 : 2));
    out.connect(this.ambienceBus);
    const sources: AudioScheduledSourceNode[] = [];
    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.loopStart = 0;
      s.loopEnd = buf.duration;
      s.start(t, Math.random() * buf.duration);
      sources.push(s);
      return s;
    };
    const lfo = (hz: number, depth: number, target: AudioParam) => {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g).connect(target);
      o.start(t);
      sources.push(o);
    };
    const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };

    if (kind === "waves") {
      // Slow swells of low rumble, plus a little hiss of foam on top.
      const body = ctx.createGain();
      body.gain.value = 0.5;
      loop(this.brownBuf).connect(filter("lowpass", 420)).connect(body).connect(out);
      lfo(0.09, 0.35, body.gain);
      const foam = ctx.createGain();
      foam.gain.value = 0.05;
      loop(this.noiseBuf).connect(filter("bandpass", 1800, 0.5)).connect(foam).connect(out);
      lfo(0.09, 0.04, foam.gain);
    } else if (kind === "wind") {
      const f = filter("bandpass", 450, 0.8);
      const g = ctx.createGain();
      g.gain.value = 0.35;
      loop(this.brownBuf).connect(f).connect(g).connect(out);
      lfo(0.05, 160, f.frequency);
      lfo(0.07, 0.2, g.gain);
    } else if (kind === "hearth") {
      const rumble = ctx.createGain();
      rumble.gain.value = 0.3;
      loop(this.brownBuf).connect(filter("lowpass", 260)).connect(rumble).connect(out);
      const crackle = ctx.createGain();
      crackle.gain.value = 0.45;
      loop(makeCrackle(ctx, 9)).connect(filter("bandpass", 2400, 0.6)).connect(crackle).connect(out);
    }
    return { gain: out, sources };
  }

  // ----------------------------------------------------------------- weather

  /**
   * Rain and wind under the music, each 0 (none) to 1 (a storm). They fade
   * in and out slowly, like the weather drawn over the town.
   */
  setWeather(rain: number, wind: number): void {
    this.weatherWant = { rain, wind };
    const ctx = this.ctx;
    if (!ctx) return;
    const quiet = rain <= 0 && wind <= 0;
    const t = ctx.currentTime;
    if (!this.weatherBed) {
      if (quiet || !this.settings.music) return;
      this.weatherBed = this.startWeatherBed(ctx);
    }
    this.weatherQuietAt = quiet ? Math.min(this.weatherQuietAt, t + SILENT_AFTER) : Infinity;
    this.weatherBed.rain.gain.setTargetAtTime(rain * RAIN_LEVEL, t, 1.5);
    this.weatherBed.wind.gain.setTargetAtTime(wind * WIND_LEVEL, t, 1.5);
  }

  private startWeatherBed(ctx: AudioContext): WeatherBed {
    const t = ctx.currentTime;
    const sources: AudioScheduledSourceNode[] = [];
    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(t, Math.random() * buf.duration);
      sources.push(s);
      return s;
    };
    const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };
    const rain = ctx.createGain();
    rain.gain.value = 0;
    rain.connect(this.ambienceBus);
    // A soft hiss of falling rain, and the patter of drops on roofs and stones over it.
    const hiss = ctx.createGain();
    hiss.gain.value = 0.35;
    loop(this.noiseBuf).connect(filter("highpass", 700)).connect(filter("lowpass", 5200)).connect(hiss).connect(rain);
    const patter = ctx.createGain();
    patter.gain.value = 0.6;
    loop(makePatter(ctx, 7)).connect(filter("bandpass", 3200, 0.5)).connect(patter).connect(rain);

    const wind = ctx.createGain();
    wind.gain.value = 0;
    wind.connect(this.ambienceBus);
    // Gusts: a band of low noise that rises and falls in pitch and loudness.
    const band = filter("bandpass", 420, 0.9);
    const swell = ctx.createGain();
    swell.gain.value = 0.5;
    loop(this.brownBuf).connect(band).connect(swell).connect(wind);
    for (const [hz, depth, target] of [[0.07, 180, band.frequency], [0.11, 0.3, swell.gain]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g).connect(target);
      o.start(t);
      sources.push(o);
    }
    return { rain, wind, sources };
  }

  /** A roll of thunder: `near` 0 is a far grumble, 1 a crack overhead and a long rumble. */
  thunder(near: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + 0.02;
    const len = 3 + near * 2.5;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    // Near thunder breaks at once; far thunder swells in.
    out.gain.linearRampToValueAtTime(THUNDER_LEVEL * (0.35 + near * 0.65), t + 0.05 + (1 - near) * 0.5);
    out.gain.setTargetAtTime(0, t + 0.4 + near * 0.6, len / 4);
    out.connect(this.ambienceBus);
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.brownBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(260 + near * 500, t);
    lp.frequency.exponentialRampToValueAtTime(70, t + len);
    rumble.connect(lp).connect(out);
    rumble.start(t, Math.random() * (this.brownBuf.duration - len - 0.1));
    rumble.stop(t + len + 0.5);
    rumble.onended = () => out.disconnect();
    if (near > 0.6) {
      // The crack of a strike close by.
      const crack = ctx.createBufferSource();
      crack.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "bandpass";
      hp.frequency.value = 1400;
      hp.Q.value = 0.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.5 * near, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      crack.connect(hp).connect(g).connect(out);
      crack.start(t, Math.random() * 3);
      crack.stop(t + 0.4);
    }
  }

  // ------------------------------------------------------------ sound effects

  /**
   * Play a sound effect. `level` raises the pitch along the scene's
   * pentatonic scale, e.g. for combos or bigger merges. The player's own
   * sounds are felt too, on phones that vibrate (haptics.ts).
   */
  sfx(name: SfxName, level = 0): void {
    buzz(name);
    const ctx = this.ctx;
    if (!ctx || !this.settings.sounds || ctx.state !== "running") return;
    const now = ctx.currentTime;
    // The same sound twice in a few milliseconds just sounds louder and harsher.
    const last = this.lastSfx.get(name) ?? -1;
    if (now - last < 0.04) return;
    this.lastSfx.set(name, now);

    const key = `${getTheme(this.themeId).id}:${name}:${level}`;
    const takes = this.sfxCache.get(key);
    if (takes?.length) {
      // Most recently used last, so the oldest sounds are the ones dropped.
      this.sfxCache.delete(key);
      this.sfxCache.set(key, takes);
      const src = ctx.createBufferSource();
      src.buffer = takes[Math.floor(Math.random() * takes.length)]!;
      // Stereo takes have the reverb in already.
      src.connect(src.buffer.numberOfChannels === 2 ? this.sfxWetBus : this.sfxBus);
      src.start(now + 0.005);
      src.onended = () => src.disconnect();
    } else {
      voiceSfx(ctx, this.sfxBus, this.noiseBuf, getTheme(this.themeId), name, level, now + 0.005);
    }
    // Sounds vary a little each time (pitch, noise, glugs): keep a few takes to pick from.
    if ((takes?.length ?? 0) < sfxTakes(name)) this.queueRender(name, level);
  }

  /**
   * Render a sound effect for the current theme into a buffer, off the
   * real-time audio thread, so the next time it plays it is a single buffer
   * source instead of dozens of oscillators and filters starting at once.
   * Renders run one at a time, in order.
   */
  private queueRender(name: SfxName, level: number): void {
    const theme = getTheme(this.themeId);
    const key = `${theme.id}:${name}:${level}`;
    if (this.renderQueue.some((r) => r.key === key)) return;
    this.renderQueue.push({ key, name, level, theme });
    if (this.renderQueue.length === 1) void this.renderNext();
  }

  private async renderNext(): Promise<void> {
    const job = this.renderQueue[0];
    const ctx = this.ctx;
    const Offline = offlineContext();
    if (!job || !ctx || !Offline) {
      this.renderQueue.length = 0;
      return;
    }
    try {
      const rate = ctx.sampleRate;
      // Starts a render quantum in (see renderAhead on Chromium and the first quantum), trimmed off after.
      const Q = 128;
      const off = new Offline(1, Q + Math.ceil(rate * SFX_MAX_SECONDS[job.name]), rate);
      voiceSfx(off, off.destination, this.noiseBuf, job.theme, job.name, job.level, Q / rate);
      const rendered = (await off.startRendering()).getChannelData(0);
      const dry = rendered.slice(Q, Math.max(Q + 1, soundEnd([rendered])));
      let take: AudioBuffer;
      if (this.reverbWorker) {
        // Add the reverb here too, so playing the take doesn't feed the live reverb.
        const [left, right] = await this.reverbWorker.render(dry, SFX_SEND * REVERB_LEVEL);
        take = await stereoBuffer(ctx, left, right);
      } else {
        take = ctx.createBuffer(1, dry.length, rate);
        take.copyToChannel(dry, 0);
      }
      const takes = this.sfxCache.get(job.key) ?? [];
      if (takes.length < sfxTakes(job.name)) {
        takes.push(take);
        this.sfxCacheBytes += bytes(take);
      }
      this.sfxCache.delete(job.key);
      this.sfxCache.set(job.key, takes);
      // Drop the least recently played sounds while over budget (but never the one just made).
      for (const [key, old] of this.sfxCache) {
        if (this.sfxCacheBytes <= SFX_CACHE_BYTES || key === job.key) break;
        this.sfxCache.delete(key);
        for (const b of old) this.sfxCacheBytes -= bytes(b);
      }
    } catch {
      // No offline rendering here: the sound just keeps playing live.
    }
    this.renderQueue.shift();
    if (this.renderQueue.length) void this.renderNext();
  }

  /** Render the big sounds of a theme ahead of time, so even their first play is light. */
  private prerender(): void {
    for (const name of PRERENDER) this.queueRender(name, 0);
  }
}

function offlineContext(): typeof OfflineAudioContext | undefined {
  return window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
}

/** The worker in reverbWorker.ts, as promises. */
class ReverbWorker {
  private next = 0;
  private jobs = new Map<number, { resolve: (r: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]) => void; reject: (e: unknown) => void }>();

  private constructor(private worker: Worker) {
    worker.onmessage = (e: MessageEvent<ReverbDone>) => {
      const job = this.jobs.get(e.data.id);
      this.jobs.delete(e.data.id);
      job?.resolve([e.data.left, e.data.right]);
    };
    worker.onerror = (e) => {
      for (const job of this.jobs.values()) job.reject(e);
      this.jobs.clear();
    };
  }

  /** Null where workers aren't available. */
  static create(impulse: AudioBuffer): ReverbWorker | null {
    if (typeof Worker === "undefined") return null;
    try {
      const worker = new Worker(new URL("./reverbWorker.ts", import.meta.url), { type: "module" });
      const irL = impulse.getChannelData(0).slice();
      const irR = impulse.getChannelData(1).slice();
      const init: ReverbInit = { irL, irR, scale: normalizationScale([irL, irR], impulse.sampleRate) };
      worker.postMessage(init, [irL.buffer, irR.buffer]);
      return new ReverbWorker(worker);
    } catch {
      return null;
    }
  }

  /** `dry` plus `send` times its reverb, as left and right channels. */
  render(dry: Float32Array, send: number): Promise<[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]> {
    const id = this.next++;
    const job: ReverbJob = { id, dry, send };
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      this.worker.postMessage(job, [dry.buffer]);
    });
  }
}

/**
 * Takes kept per sound: several of the ones that vary a little each time
 * (pitch, noise), so repeats don't sound copied; one of the others, which
 * always come out the same.
 */
function sfxTakes(name: SfxName): number {
  return VARIED_SFX.has(name) ? 3 : 1;
}
const VARIED_SFX = new Set<SfxName>(["tap", "pick", "drop", "slide", "tick", "card", "pour", "clang", "splash", "hop", "flutter", "scuttle", "squeak", "bleat", "woof", "meow", "cluck", "crow", "quack", "peep", "arf", "hoot", "squawk", "snuffle"]);
/** Memory for rendered sound effects, in bytes: a scene's sounds, with their reverb tails, fit easily. */
const SFX_CACHE_BYTES = 32 * 1024 * 1024;
const SFX_SEND = 0.25;

function bytes(b: AudioBuffer): number {
  return b.length * b.numberOfChannels * 4;
}
/** Sounds rendered as soon as a theme starts: the heaviest ones and the most common. */
const PRERENDER: SfxName[] = ["restore", "win", "reward", "tap"];

/** Long enough for each sound's tail to die away (trailing silence is trimmed after rendering). */
const SFX_MAX_SECONDS: Record<SfxName, number> = {
  tap: 0.5, pick: 0.6, drop: 0.6, slide: 0.6, invalid: 0.6, undo: 0.7, match: 3, merge: 3, tick: 0.5,
  card: 0.5, pour: 1, ping: 4.5, reward: 3.5, win: 6.5, restore: 8, clang: 1.5,
  splash: 1, hop: 0.5, flutter: 0.6, scuttle: 0.5, squeak: 0.5, bleat: 0.8,
  woof: 0.8, meow: 0.9,
  cluck: 0.9, crow: 2.2, quack: 0.8, peep: 0.6, arf: 1, hoot: 1.6, squawk: 1, snuffle: 0.7,
};

/** Let the main thread draw a frame or handle a tap before carrying on. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Two channels in an AudioBuffer, copied a slice at a time so no single task takes long. */
async function stereoBuffer(ctx: BaseAudioContext, left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): Promise<AudioBuffer> {
  const buf = ctx.createBuffer(2, left.length, ctx.sampleRate);
  const SLICE = 1 << 16;
  for (let i = 0; i < left.length; i += SLICE) {
    if (i) await nextTask();
    buf.copyToChannel(left.subarray(i, i + SLICE), 0, i);
    buf.copyToChannel(right.subarray(i, i + SLICE), 1, i);
  }
  return buf;
}

/** Voice one sound effect into `out`, starting at `t`. Runs live or offline (see queueRender). */
function voiceSfx(ctx: BaseAudioContext, out: AudioNode, noiseBuf: AudioBuffer, theme: Theme, name: SfxName, level: number, t: number): void {
  const penta = pentatonic(theme.mode).map((d) => theme.mode[d]!);
  /** MIDI note `i` steps up the pentatonic ladder from the tonic in octave `oct`. */
  const ladder = (i: number, oct = 5) => {
    const o = Math.floor(i / 5);
    return 12 * (oct + 1 + o) + theme.tonic + penta[i - o * 5]!;
  };
  const f = (m: number) => mtof(m);
  const vary = () => 1 + (Math.random() - 0.5) * 0.03;
  const s = new Synth(ctx, out);

  switch (name) {
    case "tap":
      s.tone(t, 820 * vary(), { to: 560, glide: 0.03, decay: 0.07, gain: 0.16 });
      break;
    case "pick":
      s.tone(t, f(ladder(2)) * vary(), { to: f(ladder(4)), glide: 0.07, decay: 0.12, gain: 0.12, fm: 2, index: 0.4 });
      break;
    case "drop":
      s.tone(t, f(ladder(0, 4)) * vary(), { to: f(ladder(0, 3)), glide: 0.06, decay: 0.12, gain: 0.2 });
      s.noise(t, noiseBuf, { type: "lowpass", freq: 900, decay: 0.04, gain: 0.08 });
      break;
    case "slide":
      s.noise(t, noiseBuf, { type: "bandpass", freq: 700, to: 1300, decay: 0.14, gain: 0.12, q: 1.2, attack: 0.03 });
      break;
    case "invalid":
      // Two muffled low knocks: "nope", without a buzzer.
      for (const dt of [0, 0.11]) s.tone(t + dt, f(ladder(0, 3)) * 0.75, { to: f(ladder(0, 3)) * 0.6, glide: 0.05, decay: 0.1, gain: 0.2 });
      break;
    case "undo":
      s.tone(t, f(ladder(4)), { to: f(ladder(1)), glide: 0.12, decay: 0.16, gain: 0.1, type: "triangle" });
      break;
    case "match":
      s.bell(t, f(ladder(level + 3)), 0.11);
      s.bell(t + 0.07, f(ladder(level + 5)), 0.09);
      break;
    case "merge":
      s.tone(t, f(ladder(level + 2, 4)), { to: f(ladder(level + 5, 4)), glide: 0.09, decay: 0.28, gain: 0.16, fm: 1, index: 1.2 });
      s.bell(t + 0.08, f(ladder(level + 7)), 0.06);
      break;
    case "tick":
      s.tone(t, f(ladder(level + 5)) * vary(), { decay: 0.06, gain: 0.08, type: "triangle" });
      break;
    case "card":
      s.noise(t, noiseBuf, { type: "highpass", freq: 2500, decay: 0.05, gain: 0.1, attack: 0.008 });
      s.tone(t + 0.02, 1400 * vary(), { decay: 0.02, gain: 0.04 });
      break;
    case "pour": {
      // A few little glugs.
      let dt = 0;
      for (let i = 0; i < 5; i++) {
        const base = 260 + Math.random() * 200 + i * 40;
        s.tone(t + dt, base, { to: base * 1.8, glide: 0.04, decay: 0.05, gain: 0.07 });
        dt += 0.05 + Math.random() * 0.06;
      }
      break;
    }
    case "ping":
      s.bell(t, f(ladder(level + 5)), 0.1, 1.6);
      break;
    case "clang": {
      // A hammer on hot iron: a short knock under a bright, inharmonic ring. `level` raises it.
      const base = f(ladder(level + 3)) * vary();
      s.noise(t, noiseBuf, { type: "highpass", freq: 2800, decay: 0.025, gain: 0.09, attack: 0.002 });
      s.tone(t, base, { decay: 0.32, gain: 0.07, fm: 2.76, index: 1.4 });
      s.tone(t, base * 2.41, { decay: 0.16, gain: 0.03, type: "triangle" });
      break;
    }
    case "reward":
      [0, 2, 4, 5].forEach((i, k) => s.bell(t + k * 0.09, f(ladder(i + 5)), 0.09));
      break;
    case "win":
      [0, 1, 2, 3, 4, 5, 7].forEach((i, k) => s.bell(t + k * 0.08, f(ladder(i + 5)), 0.085, 1.4));
      for (const i of [0, 2, 3]) playVoice(ctx, "harp", t + 0.6, f(ladder(i, 4)), 1.5, 0.5, out);
      break;
    case "splash":
      // A soft wash of water and a couple of droplets falling back.
      s.noise(t, noiseBuf, { type: "bandpass", freq: 1400, to: 380, decay: 0.22, gain: 0.13, q: 0.8, attack: 0.01 });
      s.tone(t + 0.1, 520 * vary(), { to: 980, glide: 0.04, decay: 0.05, gain: 0.05 });
      s.tone(t + 0.19, 640 * vary(), { to: 1150, glide: 0.04, decay: 0.04, gain: 0.035 });
      break;
    case "hop":
      s.tone(t, f(ladder(level, 4)) * vary(), { to: f(ladder(level + 3, 4)), glide: 0.07, decay: 0.08, gain: 0.08, type: "triangle" });
      break;
    case "flutter":
      // Wingbeats: short soft puffs of air.
      for (let i = 0; i < 5; i++) s.noise(t + i * 0.045, noiseBuf, { type: "bandpass", freq: 1500 + i * 120, q: 1.6, decay: 0.03, gain: 0.07 - i * 0.008, attack: 0.008 });
      break;
    case "scuttle":
      for (let i = 0; i < 5; i++) s.noise(t + i * 0.032 + Math.random() * 0.01, noiseBuf, { type: "highpass", freq: 3000, decay: 0.012, gain: 0.06 });
      break;
    case "squeak":
      s.tone(t, 2300 * vary(), { to: 3000, glide: 0.04, decay: 0.05, gain: 0.035 });
      s.tone(t + 0.08, 2500 * vary(), { to: 3200, glide: 0.04, decay: 0.04, gain: 0.03 });
      break;
    case "bleat": {
      // "Meh-eh-eh": a soft reedy note that wavers and sags. `level` raises it, for a lamb.
      const base = 300 * 2 ** (level / 12) * vary();
      for (let i = 0; i < 4; i++) {
        const fr = base * (1 - i * 0.035);
        s.tone(t + i * 0.075, fr, { to: fr * 0.96, glide: 0.07, attack: 0.012, decay: 0.07 + (i === 3 ? 0.06 : 0), gain: 0.05, fm: 1, index: 0.9 });
      }
      break;
    }
    case "woof": {
      // "Ruff-ruff": two short barks, the second a touch lower. `level` raises them.
      const base = 400 * 2 ** (level / 12) * vary();
      s.bark(t, base, 0.42, noiseBuf);
      s.bark(t + 0.2, base * 0.94 * vary(), 0.38, noiseBuf);
      break;
    }
    case "meow": {
      // "Mi-aow": a thin note that rises, then sags away. `level` raises it, for a kitten.
      const base = 620 * 2 ** (level / 12) * vary();
      s.tone(t, base, { to: base * 1.4, glide: 0.13, attack: 0.04, decay: 0.12, gain: 0.035, fm: 1, index: 0.5 });
      s.tone(t + 0.13, base * 1.4, { to: base * 0.92, glide: 0.24, attack: 0.02, decay: 0.16, gain: 0.03, fm: 1, index: 0.4 });
      break;
    }
    case "cluck": {
      // "Buk-buk-buk-bagawk": three clipped notes, then one that rises. `level` raises it.
      const base = 470 * 2 ** (level / 12) * vary();
      for (const dt of [0, 0.085, 0.17]) s.tone(t + dt, base * 1.1, { to: base * 0.86, glide: 0.04, attack: 0.005, decay: 0.035, gain: 0.05, fm: 1.5, index: 1.3 });
      s.tone(t + 0.29, base * 1.15, { to: base * 1.7, glide: 0.09, attack: 0.012, decay: 0.08, gain: 0.05, fm: 1.5, index: 1.1 });
      break;
    }
    case "crow": {
      // The rooster's "cock-a-doodle-doo": two short notes, a higher one, and a long one that falls away.
      const base = 520 * vary();
      const notes = [[0, 1, 1.05, 0.05], [0.14, 1.2, 1.25, 0.05], [0.28, 1.38, 1.45, 0.07], [0.46, 1.6, 1.15, 0.24]] as const;
      for (const [dt, a, b, d] of notes) {
        s.tone(t + dt, base * a, { to: base * b, glide: d * 2, attack: 0.015, decay: d, gain: 0.045, fm: 1, index: 1.8 });
        s.noise(t + dt, noiseBuf, { type: "bandpass", freq: base * a * 2, q: 2, decay: d * 0.8, gain: 0.015, attack: 0.01 });
      }
      break;
    }
    case "quack": {
      // "Waak-waak": nasal and buzzy, sagging at the end. `level` raises it.
      const base = 330 * 2 ** (level / 12) * vary();
      for (const dt of [0, 0.16]) {
        s.tone(t + dt, base, { to: base * 0.82, glide: 0.1, attack: 0.01, decay: 0.07, gain: 0.04, fm: 1, index: 3.2 });
        s.noise(t + dt, noiseBuf, { type: "bandpass", freq: 1300, to: 900, q: 2.5, decay: 0.06, gain: 0.03, attack: 0.008 });
      }
      break;
    }
    case "peep":
      // A duckling's thin "peep-peep", rising.
      for (const dt of [0, 0.12]) s.tone(t + dt, 2100 * vary(), { to: 2700, glide: 0.05, attack: 0.008, decay: 0.045, gain: 0.03 });
      break;
    case "arf": {
      // A seal's honking "ar-ar-arf", low and hoarse.
      const base = 210 * vary();
      for (const [dt, k] of [[0, 1], [0.17, 1.05], [0.34, 0.95]] as const) {
        s.tone(t + dt, base * k * 1.2, { to: base * k * 0.85, glide: 0.1, attack: 0.012, decay: 0.08, gain: 0.07, fm: 2, index: 2.4 });
        s.noise(t + dt, noiseBuf, { type: "bandpass", freq: 650, to: 420, q: 1.4, decay: 0.08, gain: 0.04, attack: 0.01 });
      }
      break;
    }
    case "hoot": {
      // The owl's soft "hoo... hoo-ooo", sagging a little.
      const base = 380 * vary();
      s.tone(t, base, { to: base * 0.96, glide: 0.15, attack: 0.04, decay: 0.12, gain: 0.042, fm: 1, index: 0.15 });
      s.tone(t + 0.42, base * 1.02, { to: base * 0.9, glide: 0.4, attack: 0.05, decay: 0.24, gain: 0.042, fm: 1, index: 0.15 });
      break;
    }
    case "squawk": {
      // A gull's "kee-ow": up sharply, then down, harsh.
      const base = 1050 * vary();
      s.tone(t, base, { to: base * 1.35, glide: 0.06, attack: 0.01, decay: 0.06, gain: 0.035, fm: 1, index: 2 });
      s.tone(t + 0.08, base * 1.3, { to: base * 0.75, glide: 0.18, attack: 0.01, decay: 0.12, gain: 0.035, fm: 1, index: 2 });
      break;
    }
    case "snuffle":
      // A hedgehog's huffing snuffle: little puffs through the nose.
      for (let i = 0; i < 4; i++) s.noise(t + i * 0.07 + Math.random() * 0.015, noiseBuf, { type: "bandpass", freq: 1100 + Math.random() * 400, q: 2, decay: 0.035, gain: 0.17, attack: 0.006 });
      break;
    case "restore":
      for (const i of [0, 2, 3, 5]) playVoice(ctx, "pad", t, f(ladder(i, 4)), 2.2, 0.55, out);
      playVoice(ctx, "bass", t, f(ladder(0, 2)), 2, 0.5, out);
      [0, 2, 4, 5, 7, 9].forEach((i, k) => s.bell(t + 0.25 + k * 0.1, f(ladder(i + 5)), 0.08, 1.8));
      break;
  }
}

// ------------------------------------------------------------------ synthesis

interface ToneOpts {
  to?: number;
  glide?: number;
  attack?: number;
  decay: number;
  gain: number;
  type?: OscillatorType;
  /** FM modulator ratio and index (as a multiple of the frequency). */
  fm?: number;
  index?: number;
}

interface NoiseOpts {
  type: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
  attack?: number;
  decay: number;
  gain: number;
}

/** Tiny helpers for one-shot sound effects. */
class Synth {
  constructor(private ctx: BaseAudioContext, private out: AudioNode) {}

  tone(t: number, freq: number, o: ToneOpts): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide ?? o.decay));
    const amp = ctx.createGain();
    const atk = o.attack ?? 0.004;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(o.gain, t + atk);
    amp.gain.setTargetAtTime(0, t + atk, o.decay / 3);
    const end = t + atk + o.decay * 2.5;
    if (o.fm) {
      const mod = ctx.createOscillator();
      mod.frequency.setValueAtTime(freq * o.fm, t);
      if (o.to) mod.frequency.exponentialRampToValueAtTime(o.to * o.fm, t + (o.glide ?? o.decay));
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(freq * (o.index ?? 1), t);
      depth.gain.setTargetAtTime(0, t, o.decay / 2);
      mod.connect(depth).connect(osc.frequency);
      mod.start(t);
      mod.stop(end);
    }
    osc.connect(amp).connect(this.out);
    osc.start(t);
    osc.stop(end);
  }

  /**
   * One dog's bark, pitch `f0`: a buzzy, growly voice through mouth formants
   * that open wide and close again ("w-RUFF"), over a puff of breath.
   */
  bark(t: number, f0: number, gain: number, noiseBuf: AudioBuffer): void {
    const ctx = this.ctx;
    const len = 0.13;
    const end = t + len + 0.1;
    // The voice: a sawtooth that jumps up and falls away.
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f0 * 0.8, t);
    osc.frequency.linearRampToValueAtTime(f0 * 1.12, t + 0.025);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.7, t + len);
    // The growl: the voice wobbling in loudness at half its pitch.
    const rough = ctx.createGain();
    rough.gain.value = 0.65;
    const wob = ctx.createOscillator();
    wob.frequency.setValueAtTime(f0 * 0.4, t);
    wob.frequency.linearRampToValueAtTime(f0 * 0.56, t + 0.025);
    wob.frequency.exponentialRampToValueAtTime(f0 * 0.35, t + len);
    const depth = ctx.createGain();
    depth.gain.value = 0.35;
    wob.connect(depth).connect(rough.gain);
    osc.connect(rough);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(gain, t + 0.006);
    amp.gain.setValueAtTime(gain, t + 0.04);
    amp.gain.setTargetAtTime(0, t + 0.04, 0.03);
    amp.connect(this.out);
    // The mouth: [closed, open, closing] Hz, sharpness and loudness of each formant.
    for (const [shut, open, q, g] of [[450, 950, 4, 1], [1000, 1700, 6, 0.7], [2600, 2900, 8, 0.3]] as const) {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = q;
      bp.frequency.setValueAtTime(shut, t);
      bp.frequency.exponentialRampToValueAtTime(open, t + 0.03);
      bp.frequency.exponentialRampToValueAtTime((shut + open) / 2, t + len);
      const fg = ctx.createGain();
      fg.gain.value = g;
      rough.connect(bp).connect(fg).connect(amp);
    }
    for (const o of [osc, wob]) {
      o.start(t);
      o.stop(end);
    }
    this.noise(t, noiseBuf, { type: "bandpass", freq: 1800, to: 1100, q: 1, decay: 0.05, gain: gain * 0.12, attack: 0.004 });
  }

  /** A soft music-box bell. */
  bell(t: number, freq: number, gain: number, decay = 0.9): void {
    this.tone(t, freq, { decay, gain, fm: 3.5, index: 0.5, attack: 0.003 });
    this.tone(t, freq * 2, { decay: decay * 0.4, gain: gain * 0.2 });
  }

  noise(t: number, buf: AudioBuffer, o: NoiseOpts): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = o.type;
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.decay);
    f.Q.value = o.q ?? 0.7;
    const amp = ctx.createGain();
    const atk = o.attack ?? 0.003;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(o.gain, t + atk);
    amp.gain.setTargetAtTime(0, t + atk, o.decay / 3);
    src.connect(f).connect(amp).connect(this.out);
    src.start(t, Math.random() * (buf.duration - 1));
    src.stop(t + atk + o.decay * 2.5);
  }
}

/** Seconds from a note's start until its voice has stopped sounding (see playVoice). */
function voiceLength(voice: Voice, dur: number): number {
  switch (voice) {
    case "keys": return Math.min(3.2, dur + 1.4) * 1.3;
    case "bell": return 2.6 * 1.3;
    case "marimba": return 0.9 * 1.3;
    case "pluck": return 1.2 * 1.3;
    case "harp": return 2 * 1.3;
    case "pad": return dur + 3;
    case "bass": return dur + 0.8;
  }
}

/** Instrument voices for the music. All soft attacks or gentle plucks, filtered warm. */
function playVoice(ctx: BaseAudioContext, voice: Voice, t: number, freq: number, dur: number, vel: number, out: AudioNode): void {
  const amp = ctx.createGain();
  amp.connect(out);
  const oscs: OscillatorNode[] = [];
  const osc = (type: OscillatorType, f: number, dest: AudioNode, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(dest);
    oscs.push(o);
    return o;
  };
  const lowpass = (f: number) => {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = f;
    lp.Q.value = 0.5;
    lp.connect(amp);
    return lp;
  };
  /** Plucked envelope: quick attack, exponential fade. */
  const pluck = (peak: number, decay: number) => {
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak * vel, t + 0.006);
    amp.gain.setTargetAtTime(0, t + 0.006, decay / 4);
  };
  const fm = (carrier: OscillatorNode, ratio: number, index: number, fall: number) => {
    const depth = ctx.createGain();
    depth.connect(carrier.frequency);
    osc("sine", freq * ratio, depth);
    depth.gain.setValueAtTime(freq * index * (0.5 + vel), t);
    depth.gain.setTargetAtTime(freq * index * 0.1, t, fall);
  };

  switch (voice) {
    case "keys": {
      // Electric-piano-ish FM: a mellow tine that fades out.
      const c = osc("sine", freq, lowpass(2600));
      fm(c, 1, 1.1, 0.25);
      pluck(0.2, Math.min(3.2, dur + 1.4));
      break;
    }
    case "bell": {
      const c = osc("sine", freq, lowpass(4000));
      fm(c, 3.5, 0.45, 0.12);
      pluck(0.11, 2.6);
      break;
    }
    case "marimba": {
      const lp = lowpass(3000);
      osc("sine", freq, lp);
      const hi = ctx.createGain();
      hi.gain.setValueAtTime(0.25, t);
      hi.gain.setTargetAtTime(0, t, 0.02);
      hi.connect(lp);
      osc("sine", freq * 4, hi);
      pluck(0.26, 0.9);
      break;
    }
    case "pluck": {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 0.8;
      lp.frequency.setValueAtTime(Math.min(5000, freq * 6), t);
      lp.frequency.setTargetAtTime(freq * 1.5, t, 0.12);
      lp.connect(amp);
      osc("triangle", freq, lp);
      osc("triangle", freq, lp, 7);
      pluck(0.16, 1.2);
      break;
    }
    case "harp": {
      const lp = lowpass(2200);
      osc("triangle", freq, lp);
      osc("sine", freq * 2, lp);
      pluck(0.13, 2);
      break;
    }
    case "pad": {
      const lp = lowpass(900);
      osc("sawtooth", freq, lp, -7);
      osc("sawtooth", freq, lp, 7);
      osc("sine", freq / 2, lp);
      const atk = Math.min(1.2, dur * 0.4);
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(0.045 * vel, t + atk);
      amp.gain.setValueAtTime(0.045 * vel, t + dur);
      amp.gain.setTargetAtTime(0, t + dur, 0.6);
      break;
    }
    case "bass": {
      osc("triangle", freq, lowpass(380));
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(0.32 * vel, t + 0.02);
      amp.gain.setTargetAtTime(0.18 * vel, t + 0.02, 0.4);
      amp.gain.setTargetAtTime(0, t + dur, 0.15);
      break;
    }
  }
  const end = t + voiceLength(voice, dur);
  for (const o of oscs) {
    o.start(t);
    o.stop(end);
  }
  oscs[0]!.onended = () => amp.disconnect();
}

// --------------------------------------------------------------- noise buffers

/**
 * A seamless noise loop. The noise runs on past the loop length and the
 * extra tail is crossfaded into the start, so the last sample flows into
 * the first one exactly as neighbouring samples do (a jump there clicks,
 * which matters most for smooth, slow brown noise).
 */
export function makeNoise(ctx: BaseAudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const fade = Math.floor(ctx.sampleRate * 0.05);
  const raw = new Float32Array(len + fade);
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      raw[i] = last * 3.5;
    } else raw[i] = w * 0.5;
  }
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  d.set(raw.subarray(0, len));
  // Equal-power: the two halves are unrelated noise, so this keeps the loudness even.
  for (let i = 0; i < fade; i++) {
    const k = (i / fade) * (Math.PI / 2);
    d[i] = raw[i]! * Math.sin(k) + raw[len + i]! * Math.cos(k);
  }
  return buf;
}

function makeCrackle(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let i = 0;
  while (i < len) {
    i += Math.floor(ctx.sampleRate * (0.05 + Math.random() * 0.5));
    const n = Math.floor(ctx.sampleRate * (0.001 + Math.random() * 0.004));
    const amp = 0.2 + Math.random() * 0.8;
    for (let k = 0; k < n && i + k < len; k++) d[i + k] = (Math.random() * 2 - 1) * amp * (1 - k / n);
  }
  return buf;
}

/** Raindrops: tiny clicks close together, some louder, at no steady beat. */
function makePatter(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let i = 0;
  while (i < len) {
    i += Math.floor(ctx.sampleRate * (0.004 + Math.random() * 0.03));
    const n = Math.floor(ctx.sampleRate * (0.0005 + Math.random() * 0.0015));
    const amp = Math.random() ** 2 * 0.9 + 0.1;
    for (let k = 0; k < n && i + k < len; k++) d[i + k] = (Math.random() * 2 - 1) * amp * (1 - k / n);
  }
  return buf;
}

/** A soft stereo room: decaying noise, darker towards the tail. */
function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const coef = 0.5 + 0.45 * k;
      lp = lp * coef + (Math.random() * 2 - 1) * (1 - coef);
      d[i] = lp * Math.pow(1 - k, 2.2) * 1.4;
    }
  }
  return buf;
}

// ------------------------------------------------------------------- settings

function loadSettings(): AudioSettings {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    return { music: savedVolume(raw.music), sounds: savedVolume(raw.sounds) };
  } catch {
    return { music: FULL_VOLUME, sounds: FULL_VOLUME };
  }
}

/** A saved volume step; saves from before the steps stored on/off as true/false. */
export function savedVolume(raw: unknown): Volume {
  if (raw === false) return 0;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= FULL_VOLUME) return raw;
  return FULL_VOLUME;
}

function saveSettings(s: AudioSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Private mode or storage full: settings just won't stick.
  }
}

/** The one audio engine. Safe to call anywhere; silent until unlocked. */
export const audio = new AudioEngine();
