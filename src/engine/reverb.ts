// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Convolution reverb in plain JavaScript, so it can run in a worker instead
 * of on the real-time audio thread (see reverbWorker.ts and audio.ts).
 *
 * Gives the same result as a Web Audio ConvolverNode with `normalize` on, fed
 * a mono signal with a stereo impulse response: left = x * irL, right = x * irR,
 * scaled as the Web Audio spec's "calculateNormalizationScale". Rounding aside,
 * which is far below hearing.
 */

/**
 * The gain a ConvolverNode applies to a normalised impulse response (Web Audio
 * spec, ConvolverNode). The spec rounds the calibration to 0.00125; Chromium,
 * WebKit and Gecko all use the exact -58 dB it stands for, so this does too.
 */
export function normalizationScale(channels: readonly Float32Array[], sampleRate: number): number {
  const GAIN_CALIBRATION = Math.pow(10, -58 / 20);
  const GAIN_CALIBRATION_SAMPLE_RATE = 44100;
  const MIN_POWER = 0.000125;
  let power = 0;
  let length = 0;
  for (const d of channels) {
    for (let i = 0; i < d.length; i++) power += d[i]! * d[i]!;
    length = d.length;
  }
  power = Math.sqrt(power / (channels.length * length));
  if (!Number.isFinite(power) || power < MIN_POWER) power = MIN_POWER;
  let scale = (1 / power) * GAIN_CALIBRATION;
  if (sampleRate) scale *= GAIN_CALIBRATION_SAMPLE_RATE / sampleRate;
  if (channels.length === 4) scale *= 0.5;
  return scale;
}

/**
 * Where the silent tail of some audio starts: the envelopes fade towards
 * zero long before the oscillators stop, and so does the reverb.
 */
export function soundEnd(channels: readonly Float32Array[]): number {
  let end = channels[0]!.length;
  // A plain loop: tails run to tens of thousands of samples, and every rendered chunk of music is trimmed here.
  for (; end > 1; end--) {
    let silent = true;
    for (let c = 0; c < channels.length; c++) {
      if (Math.abs(channels[c]![end - 1]!) >= 1e-5) {
        silent = false;
        break;
      }
    }
    if (!silent) break;
  }
  return end;
}

/** In-place iterative radix-2 complex FFT of size `n` (a power of two). */
class FFT {
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;

  constructor(readonly n: number) {
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  /** Forward transform (e^-i), or the unscaled inverse (e^+i) when `inverse`. */
  run(re: Float64Array, im: Float64Array, inverse: boolean): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i]!;
      if (j > i) {
        let t = re[i]!; re[i] = re[j]!; re[j] = t;
        t = im[i]!; im[i] = im[j]!; im[j] = t;
      }
    }
    const sign = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = this.cos[t]!;
          const wi = sign * this.sin[t]!;
          const a = start + k;
          const b = a + half;
          const xr = re[b]! * wr - im[b]! * wi;
          const xi = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - xr;
          im[b] = im[a]! - xi;
          re[a] = re[a]! + xr;
          im[a] = im[a]! + xi;
        }
      }
    }
  }
}

/**
 * Uniformly partitioned FFT convolution of a mono signal with a stereo
 * impulse response. Both output channels come out of one complex transform:
 * the response is packed as irL + i·irR, and as the input is real, the
 * result's real part is the left channel and its imaginary part the right.
 */
export class StereoConvolver {
  private fft: FFT;
  /** Spectra of the response partitions, packed as described above. */
  private parts: { re: Float64Array; im: Float64Array }[] = [];
  readonly irLength: number;

  constructor(irL: Float32Array, irR: Float32Array, scale: number, readonly block = 4096) {
    const n = block * 2;
    this.fft = new FFT(n);
    this.irLength = Math.max(irL.length, irR.length);
    for (let off = 0; off < this.irLength; off += block) {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let i = 0; i < block && off + i < this.irLength; i++) {
        re[i] = (irL[off + i] ?? 0) * scale;
        im[i] = (irR[off + i] ?? 0) * scale;
      }
      this.fft.run(re, im, false);
      this.parts.push({ re, im });
    }
  }

  /** The full convolution of `x` (length x.length + irLength - 1), times `gain`. */
  convolve(x: Float32Array, gain = 1): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
    const B = this.block;
    const n = B * 2;
    const len = x.length + this.irLength - 1;
    const outL = new Float32Array(len);
    const outR = new Float32Array(len);
    const P = this.parts.length;
    const inBlocks = Math.ceil(x.length / B);
    // Spectra of the input blocks seen so far, newest last (a frequency-domain delay line).
    const spectra: { re: Float64Array; im: Float64Array }[] = [];
    const accRe = new Float64Array(n);
    const accIm = new Float64Array(n);
    const outBlocks = inBlocks + P;
    for (let m = 0; m < outBlocks; m++) {
      if (m < inBlocks) {
        const re = new Float64Array(n);
        const im = new Float64Array(n);
        const off = m * B;
        const end = Math.min(B, x.length - off);
        for (let i = 0; i < end; i++) re[i] = x[off + i]!;
        this.fft.run(re, im, false);
        spectra.push(re.some((v) => v !== 0) ? { re, im } : EMPTY);
      } else spectra.push(EMPTY);
      accRe.fill(0);
      accIm.fill(0);
      let any = false;
      for (let p = 0; p < P && p <= m; p++) {
        const X = spectra[m - p]!;
        if (X === EMPTY) continue;
        any = true;
        const H = this.parts[p]!;
        const xr = X.re, xi = X.im, hr = H.re, hi = H.im;
        for (let k = 0; k < n; k++) {
          accRe[k] = accRe[k]! + xr[k]! * hr[k]! - xi[k]! * hi[k]!;
          accIm[k] = accIm[k]! + xr[k]! * hi[k]! + xi[k]! * hr[k]!;
        }
      }
      // Older input spectra are no longer needed.
      if (m >= P) spectra[m - P] = EMPTY;
      if (!any) continue;
      this.fft.run(accRe, accIm, true);
      // Each block's result spans two blocks: overlap-add it.
      const off = m * B;
      const k = gain / n;
      for (let i = 0; i < n && off + i < len; i++) {
        outL[off + i] = outL[off + i]! + accRe[i]! * k;
        outR[off + i] = outR[off + i]! + accIm[i]! * k;
      }
    }
    return [outL, outR];
  }
}

const EMPTY = { re: new Float64Array(0), im: new Float64Array(0) };
