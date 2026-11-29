// Small signal-processing helpers shared by the browser app and the Node tests.
// Everything works on mono Float32Array PCM in the range [-1, 1].

export const TARGET_RATE = 16000;

/** Linear-interpolation resampler. Good enough for speech features at 16 kHz. */
export function resample(input, fromRate, toRate = TARGET_RATE) {
  if (fromRate === toRate) return Float32Array.from(input);
  const ratio = fromRate / toRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/** Root-mean-square level in dBFS (0 dBFS = full scale). */
export function rmsDb(samples, start = 0, end = samples.length) {
  let sum = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / n);
  return 20 * Math.log10(rms + 1e-9);
}

/** dBFS level of each consecutive frame. */
export function frameLevels(samples, rate, frameMs = 20) {
  const size = Math.max(1, Math.round((rate * frameMs) / 1000));
  const levels = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    levels.push(rmsDb(samples, start, start + size));
  }
  return { levels, size };
}

/**
 * Cut leading and trailing silence. A frame counts as sound when it is within
 * `rangeDb` of the loudest frame and above `floorDb`. Keeps `padMs` either side.
 */
export function trimSilence(samples, rate, { rangeDb = 35, floorDb = -55, padMs = 60 } = {}) {
  const { levels, size } = frameLevels(samples, rate);
  if (levels.length === 0) return samples;
  const peak = Math.max(...levels);
  const threshold = Math.max(peak - rangeDb, floorDb);
  const first = levels.findIndex((l) => l >= threshold);
  if (first < 0) return new Float32Array(0);
  let last = levels.length - 1;
  while (last > first && levels[last] < threshold) last--;
  const pad = Math.round((rate * padMs) / 1000);
  const from = Math.max(0, first * size - pad);
  const to = Math.min(samples.length, (last + 1) * size + pad);
  return samples.slice(from, to);
}

/** Duration in seconds. */
export const durationOf = (samples, rate = TARGET_RATE) => samples.length / rate;

/**
 * Median fundamental frequency (Hz) over voiced frames, by normalised
 * autocorrelation. Returns 0 when too few frames are voiced to judge.
 */
export function medianPitch(samples, rate = TARGET_RATE, { minHz = 70, maxHz = 600 } = {}) {
  const frame = Math.round(rate * 0.04);
  const hop = Math.round(rate * 0.02);
  const minLag = Math.floor(rate / maxHz);
  const maxLag = Math.ceil(rate / minHz);
  const pitches = [];
  const peakDb = Math.max(...frameLevels(samples, rate, 40).levels, -120);
  for (let start = 0; start + frame + maxLag + 1 < samples.length; start += hop) {
    if (rmsDb(samples, start, start + frame) < peakDb - 25) continue; // skip quiet frames
    let energy = 0;
    for (let i = 0; i < frame; i++) energy += samples[start + i] ** 2;
    if (energy <= 1e-8) continue;
    const corrs = new Float64Array(maxLag + 2);
    let maxCorr = 0;
    for (let lag = minLag; lag <= maxLag + 1; lag++) {
      let corr = 0;
      let lagEnergy = 0;
      for (let i = 0; i < frame; i++) {
        corr += samples[start + i] * samples[start + i + lag];
        lagEnergy += samples[start + i + lag] ** 2;
      }
      corrs[lag] = corr / Math.sqrt(energy * lagEnergy + 1e-12);
      if (lag <= maxLag && corrs[lag] > maxCorr) maxCorr = corrs[lag];
    }
    // A periodic signal correlates almost as well at 2x and 3x its period.
    // Take the SHORTEST lag that is a local peak close to the best one, so a
    // 300 Hz voice is not read as 150 or 100 Hz.
    let bestLag = 0;
    let bestCorr = 0;
    for (let lag = minLag + 1; lag <= maxLag; lag++) {
      const c = corrs[lag];
      if (c >= 0.9 * maxCorr && c >= corrs[lag - 1] && c >= corrs[lag + 1]) {
        bestLag = lag;
        bestCorr = c;
        break;
      }
    }
    if (bestCorr > 0.6 && bestLag > 0) pitches.push(rate / bestLag);
  }
  if (pitches.length < 3) return 0;
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)];
}

/** Concatenate Float32Array chunks. */
export function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
