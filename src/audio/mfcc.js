// MFCC features written from scratch: pre-emphasis, Hamming window, FFT,
// mel filterbank, log, DCT-II, then per-utterance mean and variance
// normalisation. c0 (overall loudness) is dropped so that a quiet child and a
// loud parent are compared on the shape of the sound, not its volume.
//
// Tuned on Tamil TTS voices with child-like (pitch + formant raised) copies,
// see scripts/calibrate.mjs:
// - only c1..c8 are kept: low-order cepstra describe the vocal-tract envelope
//   (which sound it is); higher ones carry speaker detail and pitch ripple.
// - the filterbank spans 100-5000 Hz, where F1-F3 of both adults and children sit.
// - `warp` scales the filterbank in frequency (vocal tract length
//   normalisation). A small child's formants sit 20-50% above an adult's, so
//   the child's attempt is analysed with filters stretched by the same factor
//   and lines up with the parent's reference. mfccWarped() does several warps
//   from one FFT pass; the scorer keeps the best match.

const PRE_EMPHASIS = 0.97;

/** In-place iterative radix-2 FFT on separate real/imag arrays. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const hzToMel = (hz) => 2595 * Math.log10(1 + hz / 700);
const melToHz = (mel) => 700 * (10 ** (mel / 2595) - 1);

const filterbankCache = new Map();

/** Triangular mel filters over the positive FFT bins. */
function melFilterbank(nfft, rate, nMels, fmin, fmax, warp = 1) {
  const key = `${nfft}:${rate}:${nMels}:${fmin}:${fmax}:${warp}`;
  if (filterbankCache.has(key)) return filterbankCache.get(key);
  const bins = nfft / 2 + 1;
  const melPoints = [];
  const low = hzToMel(fmin);
  const high = hzToMel(fmax);
  for (let i = 0; i < nMels + 2; i++) melPoints.push(low + ((high - low) * i) / (nMels + 1));
  const top = nfft / 2;
  const binPoints = melPoints.map((m) => Math.min(top, Math.floor(((nfft + 1) * warp * melToHz(m)) / rate)));
  const filters = [];
  for (let m = 1; m <= nMels; m++) {
    const f = new Float32Array(bins);
    for (let k = binPoints[m - 1]; k < binPoints[m]; k++) {
      f[k] = (k - binPoints[m - 1]) / Math.max(1, binPoints[m] - binPoints[m - 1]);
    }
    for (let k = binPoints[m]; k < binPoints[m + 1]; k++) {
      f[k] = (binPoints[m + 1] - k) / Math.max(1, binPoints[m + 1] - binPoints[m]);
    }
    filters.push(f);
  }
  filterbankCache.set(key, filters);
  return filters;
}

// `deltas`: weight of first-order delta features appended after CMVN
// (0 = off; scripts/calibrate.mjs tests 0.5 and 1 on held-out voices).
export const MFCC_DEFAULTS = { frameSize: 400, hop: 160, nfft: 512, nMels: 26, nCeps: 9, fmin: 100, fmax: 5000, deltas: 0 };

/** Power spectrum of each pre-emphasised, Hamming-windowed frame. */
function powerFrames(samples, { frameSize, hop, nfft }) {
  const emphasised = new Float32Array(samples.length);
  emphasised[0] = samples[0];
  for (let i = 1; i < samples.length; i++) emphasised[i] = samples[i] - PRE_EMPHASIS * samples[i - 1];
  const window = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (frameSize - 1));
  const bins = nfft / 2 + 1;
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const out = [];
  for (let start = 0; start + frameSize <= emphasised.length; start += hop) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < frameSize; i++) re[i] = emphasised[start + i] * window[i];
    fft(re, im);
    const p = new Float64Array(bins);
    for (let k = 0; k < bins; k++) p[k] = (re[k] * re[k] + im[k] * im[k]) / nfft;
    out.push(p);
  }
  return out;
}

/** Log-mel -> DCT-II cepstra (c1..nCeps-1) for one filterbank, then CMVN. */
function cepstra(power, filters, nCeps) {
  const nMels = filters.length;
  const mel = power.map((p) => {
    const e = new Float64Array(nMels);
    for (let m = 0; m < nMels; m++) {
      const f = filters[m];
      let energy = 0;
      for (let k = 0; k < f.length; k++) if (f[k] !== 0) energy += f[k] * p[k];
      e[m] = energy;
    }
    return e;
  });
  // Floor 80 dB below the loudest band so digital silence and overall gain
  // cannot change the features.
  let peak = 0;
  for (const e of mel) for (const v of e) if (v > peak) peak = v;
  const floor = peak * 1e-8 + 1e-20;
  const frames = mel.map((e) => {
    const ceps = new Float32Array(nCeps - 1);
    for (let c = 1; c < nCeps; c++) {
      let sum = 0;
      for (let m = 0; m < nMels; m++) sum += Math.log(e[m] + floor) * Math.cos((Math.PI * c * (m + 0.5)) / nMels);
      ceps[c - 1] = sum;
    }
    return ceps;
  });
  return normalise(frames);
}

/**
 * Returns an array of feature vectors, one per 10 ms hop: 25 ms frames,
 * 26 mel bands over 100-5000 Hz, cepstra c1..c8 (c0 dropped), CMVN.
 * `opts.warp` stretches the filterbank (see top of file).
 */
export function mfcc(samples, rate = 16000, opts = {}) {
  return mfccWarped(samples, rate, [opts.warp ?? 1], opts)[0];
}

/** One feature sequence per warp factor, sharing a single FFT pass. */
export function mfccWarped(samples, rate = 16000, warps = [1], opts = {}) {
  const o = { ...MFCC_DEFAULTS, ...opts };
  if (samples.length < o.frameSize) return warps.map(() => []);
  const power = powerFrames(samples, o);
  return warps.map((w) => {
    const fmax = Math.min(o.fmax, (rate / 2) / w); // warped filters must stay below Nyquist
    const feats = cepstra(power, melFilterbank(o.nfft, rate, o.nMels, o.fmin, fmax, w), o.nCeps);
    return o.deltas > 0 ? withDeltas(feats, o.deltas) : feats;
  });
}

/**
 * Appends first-order deltas (+-2 frame regression, edges clamped) scaled by
 * `weight` to each (already CMVN'd) frame: [c1..c8, w*d1..w*d8].
 */
export function withDeltas(frames, weight = 1) {
  const n = frames.length;
  if (n === 0) return frames;
  const dims = frames[0].length;
  const at = (t) => frames[Math.max(0, Math.min(n - 1, t))];
  return frames.map((f, t) => {
    const out = new Float32Array(2 * dims);
    out.set(f);
    const p1 = at(t + 1);
    const m1 = at(t - 1);
    const p2 = at(t + 2);
    const m2 = at(t - 2);
    for (let d = 0; d < dims; d++) out[dims + d] = (weight * ((p1[d] - m1[d]) + 2 * (p2[d] - m2[d]))) / 10;
    return out;
  });
}

/** Cepstral mean and variance normalisation across the utterance. */
function normalise(frames) {
  if (frames.length === 0) return frames;
  const dims = frames[0].length;
  const mean = new Float64Array(dims);
  const sq = new Float64Array(dims);
  for (const f of frames) for (let d = 0; d < dims; d++) mean[d] += f[d];
  for (let d = 0; d < dims; d++) mean[d] /= frames.length;
  for (const f of frames) for (let d = 0; d < dims; d++) sq[d] += (f[d] - mean[d]) ** 2;
  const std = Array.from(sq, (s) => Math.sqrt(s / frames.length) + 1e-6);
  return frames.map((f) => f.map((v, d) => (v - mean[d]) / std[d]));
}
