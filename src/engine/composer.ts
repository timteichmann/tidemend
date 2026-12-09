// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Generative background music, as plain data: themes and a composer that
 * turns a theme into note events bar by bar. No Web Audio here (see
 * audio.ts), so it can be tested headless.
 *
 * Calm on purpose: slow tempos, soft voices, a short motif that repeats with
 * small variations, and regular stretches of silence so the music never
 * drones on.
 */
import { nextRandom, type RngState } from "./rng";

export type Voice = "keys" | "bell" | "marimba" | "pluck" | "harp" | "pad" | "bass";
export type Ambience = "waves" | "hearth" | "wind" | "none";
type Accompaniment = "block" | "arp" | "waltz";

export interface Theme {
  id: string;
  /** Pitch class of the key (0 = C). */
  tonic: number;
  /** Seven scale steps in semitones from the tonic. */
  mode: readonly number[];
  bpm: number;
  beatsPerBar: 3 | 4;
  /** Chord root per bar, as 0-based scale degrees. */
  progression: readonly number[];
  lead: Voice;
  chords: Voice;
  accompaniment: Accompaniment;
  bass: boolean;
  ambience: Ambience;
  /** 0..1 */
  ambienceLevel: number;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10];
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10];
const LYDIAN = [0, 2, 4, 6, 7, 9, 11];

const C = 0, D = 2, Eb = 3, F = 5, G = 7, A = 9, Bb = 10;

export const THEMES: Record<string, Theme> = {
  town: { id: "town", tonic: F, mode: MAJOR, bpm: 66, beatsPerBar: 4, progression: [0, 3, 5, 4], lead: "keys", chords: "keys", accompaniment: "block", bass: true, ambience: "waves", ambienceLevel: 0.6 },
  workshop: { id: "workshop", tonic: C, mode: MAJOR, bpm: 80, beatsPerBar: 4, progression: [0, 3, 1, 4], lead: "marimba", chords: "keys", accompaniment: "block", bass: true, ambience: "none", ambienceLevel: 0 },
  orchard: { id: "orchard", tonic: G, mode: MAJOR, bpm: 76, beatsPerBar: 4, progression: [0, 4, 5, 3], lead: "pluck", chords: "harp", accompaniment: "arp", bass: true, ambience: "wind", ambienceLevel: 0.3 },
  apothecary: { id: "apothecary", tonic: D, mode: DORIAN, bpm: 62, beatsPerBar: 4, progression: [0, 3, 0, 6], lead: "bell", chords: "pad", accompaniment: "block", bass: true, ambience: "none", ambienceLevel: 0 },
  market: { id: "market", tonic: D, mode: MAJOR, bpm: 84, beatsPerBar: 4, progression: [0, 1, 3, 4], lead: "pluck", chords: "keys", accompaniment: "block", bass: true, ambience: "none", ambienceLevel: 0 },
  nets: { id: "nets", tonic: A, mode: AEOLIAN, bpm: 64, beatsPerBar: 4, progression: [0, 5, 2, 6], lead: "harp", chords: "pad", accompaniment: "block", bass: true, ambience: "waves", ambienceLevel: 0.5 },
  bakery: { id: "bakery", tonic: Bb, mode: MAJOR, bpm: 74, beatsPerBar: 4, progression: [0, 5, 1, 4], lead: "keys", chords: "marimba", accompaniment: "arp", bass: true, ambience: "hearth", ambienceLevel: 0.5 },
  sailloft: { id: "sailloft", tonic: Eb, mode: MAJOR, bpm: 68, beatsPerBar: 4, progression: [0, 3, 0, 4], lead: "harp", chords: "harp", accompaniment: "arp", bass: false, ambience: "wind", ambienceLevel: 0.4 },
  croft: { id: "croft", tonic: A, mode: MAJOR, bpm: 72, beatsPerBar: 3, progression: [0, 4, 5, 3], lead: "harp", chords: "keys", accompaniment: "waltz", bass: true, ambience: "hearth", ambienceLevel: 0.35 },
  harbor: { id: "harbor", tonic: D, mode: MIXOLYDIAN, bpm: 70, beatsPerBar: 4, progression: [0, 6, 3, 0], lead: "pluck", chords: "pad", accompaniment: "block", bass: true, ambience: "waves", ambienceLevel: 0.7 },
  tavern: { id: "tavern", tonic: G, mode: MAJOR, bpm: 96, beatsPerBar: 3, progression: [0, 3, 4, 0, 5, 1, 4, 0], lead: "pluck", chords: "pluck", accompaniment: "waltz", bass: true, ambience: "hearth", ambienceLevel: 0.6 },
  garden: { id: "garden", tonic: F, mode: MAJOR, bpm: 78, beatsPerBar: 4, progression: [0, 1, 4, 3], lead: "marimba", chords: "harp", accompaniment: "arp", bass: true, ambience: "wind", ambienceLevel: 0.3 },
  smithy: { id: "smithy", tonic: D, mode: DORIAN, bpm: 76, beatsPerBar: 4, progression: [0, 6, 3, 0], lead: "marimba", chords: "keys", accompaniment: "block", bass: true, ambience: "hearth", ambienceLevel: 0.55 },
  belltower: { id: "belltower", tonic: Eb, mode: MAJOR, bpm: 60, beatsPerBar: 3, progression: [0, 3, 4, 0], lead: "bell", chords: "pad", accompaniment: "waltz", bass: true, ambience: "wind", ambienceLevel: 0.3 },
  clams: { id: "clams", tonic: C, mode: MIXOLYDIAN, bpm: 72, beatsPerBar: 4, progression: [0, 4, 3, 0], lead: "marimba", chords: "pluck", accompaniment: "arp", bass: true, ambience: "waves", ambienceLevel: 0.55 },
  tidemill: { id: "tidemill", tonic: F, mode: DORIAN, bpm: 70, beatsPerBar: 4, progression: [0, 3, 6, 0], lead: "harp", chords: "keys", accompaniment: "arp", bass: true, ambience: "waves", ambienceLevel: 0.45 },
  cider: { id: "cider", tonic: Bb, mode: MIXOLYDIAN, bpm: 92, beatsPerBar: 3, progression: [0, 4, 6, 0], lead: "pluck", chords: "keys", accompaniment: "waltz", bass: true, ambience: "hearth", ambienceLevel: 0.35 },
  moorings: { id: "moorings", tonic: G, mode: MIXOLYDIAN, bpm: 74, beatsPerBar: 4, progression: [0, 3, 4, 0], lead: "pluck", chords: "harp", accompaniment: "arp", bass: true, ambience: "waves", ambienceLevel: 0.55 },
  cargo: { id: "cargo", tonic: C, mode: DORIAN, bpm: 78, beatsPerBar: 4, progression: [0, 6, 3, 4], lead: "marimba", chords: "keys", accompaniment: "block", bass: true, ambience: "waves", ambienceLevel: 0.4 },
  lighthouse: { id: "lighthouse", tonic: A, mode: LYDIAN, bpm: 58, beatsPerBar: 4, progression: [0, 1, 5, 0], lead: "bell", chords: "pad", accompaniment: "block", bass: false, ambience: "waves", ambienceLevel: 0.35 },
};

export function getTheme(id: string): Theme {
  return THEMES[id] ?? THEMES.town!;
}

export interface NoteEvent {
  /** Start, in beats from the bar's start. */
  beat: number;
  /** Length in beats. */
  dur: number;
  midi: number;
  voice: Voice;
  /** 0..1 */
  vel: number;
}

/** Pitch (semitones from the tonic) of a scale degree, which may be negative or above 7. */
export function degreeSemis(mode: readonly number[], deg: number): number {
  const oct = Math.floor(deg / 7);
  return mode[deg - oct * 7]! + 12 * oct;
}

/**
 * The five gentlest scale degrees (as 0-based degrees), which hardly clash
 * over any chord: major pentatonic for modes with a major third, minor
 * pentatonic otherwise.
 */
export function pentatonic(mode: readonly number[]): number[] {
  return mode[2] === 4 ? [0, 1, 2, 4, 5] : [0, 2, 3, 4, 6];
}

/** MIDI range of the melody. Kept mid-high and narrow: soft, never shrill. */
const LEAD_LO = 67;
const LEAD_HI = 84;
const CHORD_LO = 50;
const CHORD_HI = 69;

/** Rhythms for one bar, as eighth-note onsets. Bar one of a motif uses the busier ones. */
const RHYTHMS_4 = [[0, 2, 4, 6], [0, 3, 4, 6], [0, 2, 3, 4], [0, 4, 6], [0, 2, 6], [0, 3, 6]];
const ENDINGS_4 = [[0, 4], [0, 2, 4], [0], [0, 6], [2, 4]];
const RHYTHMS_3 = [[0, 2, 4], [0, 3, 4], [0, 4], [0, 2, 3, 4]];
const ENDINGS_3 = [[0], [0, 2], [0, 4]];

interface MotifNote {
  bar: 0 | 1;
  eighth: number;
  /** Melodic step relative to the previous note, in scale degrees. */
  step: number;
}

type Section = "intro" | "a" | "b" | "rest";

/**
 * Plays a theme forever, one bar per call. Form: a short chords-only intro,
 * then the motif twice, a sparser middle part, the motif once more, then a
 * rest of silence (ambience only) before a new motif begins.
 */
export class Composer {
  private rng: RngState;
  private bar = 0;
  private plan: { section: Section; bars: number }[] = [];
  private motif: MotifNote[] = [];
  private prevChord: number[] = [];
  private leadPitch: number;
  private readonly penta: number[];

  constructor(readonly theme: Theme, seed: number) {
    this.rng = { rngState: seed | 0 };
    this.penta = pentatonic(theme.mode);
    this.leadPitch = this.nearestScale(76, true);
    this.newCycle();
  }

  private rand(): number {
    return nextRandom(this.rng);
  }

  private chance(p: number): boolean {
    return this.rand() < p;
  }

  private pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.rand() * arr.length)]!;
  }

  get beatsPerBar(): number {
    return this.theme.beatsPerBar;
  }

  /** Seconds per bar. */
  get barSeconds(): number {
    return (60 / this.theme.bpm) * this.theme.beatsPerBar;
  }

  /** Which part of the form the *next* bar belongs to. */
  get section(): Section {
    return this.plan[0]?.section ?? "rest";
  }

  private newCycle(): void {
    const len = this.theme.progression.length;
    // Aim for roughly 15-30 seconds of quiet, whatever the tempo.
    const restBars = Math.max(2, Math.round((15 + this.rand() * 15) / this.barSeconds));
    this.plan = [
      { section: "intro", bars: len },
      { section: "a", bars: len * 2 },
      { section: "b", bars: len },
      { section: "a", bars: len },
      { section: "rest", bars: restBars },
    ];
    this.motif = this.makeMotif();
    this.bar = 0;
  }

  private makeMotif(): MotifNote[] {
    const four = this.theme.beatsPerBar === 4;
    const notes: MotifNote[] = [];
    const r1 = this.pick(four ? RHYTHMS_4 : RHYTHMS_3);
    const r2 = this.pick(four ? ENDINGS_4 : ENDINGS_3);
    let dir = this.chance(0.5) ? 1 : -1;
    const add = (bar: 0 | 1, eighth: number) => {
      // Mostly stepwise, an occasional small leap, turning around now and then.
      if (this.chance(0.3)) dir = -dir;
      const size = this.chance(0.7) ? 1 : 2;
      notes.push({ bar, eighth, step: notes.length === 0 ? 0 : dir * size });
    };
    for (const e of r1) add(0, e);
    for (const e of r2) add(1, e);
    return notes;
  }

  /** Nearest pitch in the scale (or in the pentatonic subset) to a MIDI note. */
  private nearestScale(midi: number, penta: boolean): number {
    const degs = penta ? this.penta : [0, 1, 2, 3, 4, 5, 6];
    let best = midi;
    let bestD = Infinity;
    for (let oct = -1; oct <= 9; oct++) {
      for (const d of degs) {
        const m = this.theme.tonic + 12 * oct + this.theme.mode[d]!;
        const dist = Math.abs(m - midi);
        if (dist < bestD) {
          bestD = dist;
          best = m;
        }
      }
    }
    return best;
  }

  /** Chord tones (pitch classes) for a root degree, with a soft seventh for colour. */
  private chordPcs(root: number, seventh: boolean): number[] {
    const degs = seventh ? [0, 2, 4, 6] : [0, 2, 4];
    return degs.map((d) => (this.theme.tonic + degreeSemis(this.theme.mode, root + d)) % 12);
  }

  /** Voice a chord inside the chord range, moving as little as possible from the last one. */
  private voiceChord(pcs: number[]): number[] {
    const options: number[][] = [];
    for (let inv = 0; inv < pcs.length; inv++) {
      const order = [...pcs.slice(inv), ...pcs.slice(0, inv)];
      for (let base = CHORD_LO; base < CHORD_LO + 12; base++) {
        if (base % 12 !== order[0]) continue;
        const v: number[] = [base];
        for (const pc of order.slice(1)) {
          let m = v[v.length - 1]! + 1;
          while (m % 12 !== pc) m++;
          v.push(m);
        }
        if (v[v.length - 1]! <= CHORD_HI) options.push(v);
      }
    }
    if (options.length === 0) return pcs.map((pc) => CHORD_LO + ((pc - CHORD_LO) % 12 + 12) % 12);
    const prev = this.prevChord;
    const cost = (v: number[]) =>
      prev.length === 0
        ? Math.abs(v[0]! - 57)
        : v.reduce((s, m) => s + Math.min(...prev.map((p) => Math.abs(p - m))), 0);
    let best = options[0]!;
    for (const o of options) if (cost(o) < cost(best)) best = o;
    this.prevChord = best;
    return best;
  }

  private realizeLead(barInPass: number, root: number, sparse: boolean): NoteEvent[] {
    const half = barInPass % 4;
    // Motif on bars 0-1, a rest or a short echo on 2-3.
    const motifBar = half < 2 ? (half as 0 | 1) : null;
    const chordTones = this.chordPcs(root, false);
    const out: NoteEvent[] = [];
    const bpb = this.theme.beatsPerBar;
    if (motifBar === null) {
      if (sparse || !this.chance(0.4)) return out;
      // A single answering note on a chord tone.
      const target = this.nearestChordTone(this.leadPitch - 2, chordTones);
      this.leadPitch = target;
      return [{ beat: bpb === 4 ? 2 : 1, dur: 2, midi: target, voice: this.theme.lead, vel: 0.4 }];
    }
    const notes = this.motif.filter((n) => n.bar === motifBar);
    notes.forEach((n, i) => {
      if (sparse && i % 2 === 1) return;
      let pitch: number;
      if (i === 0) {
        // Strong beat: land on a chord tone near where the melody already is.
        pitch = this.nearestChordTone(this.leadPitch + n.step * 2, chordTones);
      } else {
        pitch = this.stepScale(this.leadPitch, n.step);
      }
      if (pitch > LEAD_HI) pitch = this.stepScale(pitch, -3);
      if (pitch < LEAD_LO) pitch = this.stepScale(pitch, 3);
      this.leadPitch = pitch;
      const next = notes[i + 1];
      const endEighth = next ? next.eighth : bpb * 2;
      const dur = Math.max(0.5, (endEighth - n.eighth) / 2);
      out.push({
        beat: n.eighth / 2 + this.jitter(),
        dur: motifBar === 1 && !next ? dur + 1 : dur,
        midi: pitch,
        voice: this.theme.lead,
        vel: (i === 0 ? 0.6 : 0.48) + this.rand() * 0.08,
      });
    });
    return out;
  }

  private nearestChordTone(midi: number, pcs: number[]): number {
    let best = midi;
    let bestD = Infinity;
    for (let m = LEAD_LO - 2; m <= LEAD_HI; m++) {
      if (!pcs.includes(((m % 12) + 12) % 12)) continue;
      const d = Math.abs(m - midi);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /** Move by n steps of the pentatonic subset. */
  private stepScale(midi: number, n: number): number {
    let m = this.nearestScale(midi, true);
    const dir = Math.sign(n);
    for (let i = 0; i < Math.abs(n); i++) {
      let c = m + dir;
      while (this.nearestScale(c, true) !== c) c += dir;
      m = c;
    }
    return m;
  }

  private jitter(): number {
    return (this.rand() - 0.5) * 0.04;
  }

  private realizeChords(root: number, section: Section): NoteEvent[] {
    const t = this.theme;
    const bpb = t.beatsPerBar;
    const seventh = this.chance(0.45);
    const chord = this.voiceChord(this.chordPcs(root, seventh));
    const out: NoteEvent[] = [];
    const vel = section === "intro" ? 0.28 : 0.32;
    if (t.accompaniment === "block") {
      chord.forEach((m, i) => out.push({ beat: i * 0.03, dur: bpb, midi: m, voice: t.chords, vel }));
      if (t.chords !== "pad" && bpb === 4 && this.chance(0.4)) {
        chord.forEach((m) => out.push({ beat: 2.5, dur: 1.5, midi: m, voice: t.chords, vel: vel * 0.6 }));
      }
    } else if (t.accompaniment === "arp") {
      const up = [...chord, chord[0]! + 12];
      const order = this.chance(0.5) ? up : [...up.slice(0, 3), up[1]!, up[2]!, up[3]!, up[2]!, up[1]!];
      const steps = bpb * 2;
      for (let i = 0; i < steps; i++) {
        if (i > 0 && this.chance(0.15)) continue;
        out.push({ beat: i / 2 + this.jitter(), dur: 1.5, midi: order[i % order.length]!, voice: t.chords, vel: vel * (i === 0 ? 1 : 0.75) });
      }
    } else {
      // Waltz: bass carries beat one, chord on two and three.
      for (const beat of [1, 2]) chord.forEach((m) => out.push({ beat, dur: 0.8, midi: m, voice: t.chords, vel: vel * (beat === 1 ? 0.8 : 0.65) }));
    }
    if (t.bass) {
      const rootPc = (t.tonic + degreeSemis(t.mode, root)) % 12;
      const bass = 36 + ((rootPc - 36) % 12 + 12) % 12;
      out.push({ beat: 0, dur: t.accompaniment === "waltz" ? 1 : bpb, midi: bass, voice: "bass", vel: 0.5 });
      if (bpb === 4 && t.accompaniment !== "waltz" && this.chance(0.3)) {
        out.push({ beat: 3, dur: 1, midi: bass + 7, voice: "bass", vel: 0.35 });
      }
    }
    return out;
  }

  /** Notes for the next bar, with beats relative to the bar's start. */
  nextBar(): NoteEvent[] {
    let part = this.plan[0];
    if (!part) {
      this.newCycle();
      part = this.plan[0]!;
    }
    const prog = this.theme.progression;
    const root = prog[this.bar % prog.length]!;
    const barInPass = this.bar % prog.length;
    let out: NoteEvent[] = [];
    if (part.section !== "rest") {
      out = this.realizeChords(root, part.section);
      if (part.section === "a") out.push(...this.realizeLead(barInPass, root, false));
      if (part.section === "b") out.push(...this.realizeLead(barInPass, root, true));
    } else {
      this.prevChord = [];
    }
    this.bar++;
    part.bars--;
    if (part.bars <= 0) {
      this.plan.shift();
      this.bar = 0;
      // A fresh motif after each rest keeps long sessions from looping.
      if (this.plan.length === 0) this.newCycle();
    }
    return out;
  }
}
