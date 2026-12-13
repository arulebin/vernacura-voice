// Small signal-processing helpers for on-device scoring.
// Everything works on mono PCM in the range [-1, 1] (Float32List).
// Pure Dart: no Flutter imports, so it runs in an isolate and in plain tests.

import 'dart:math' as math;
import 'dart:typed_data';

const int targetRate = 16000;

/// Linear-interpolation resampler. Good enough for speech features at 16 kHz.
Float32List resample(Float32List input, int fromRate, [int toRate = targetRate]) {
  if (fromRate == toRate) return Float32List.fromList(input);
  final ratio = fromRate / toRate;
  final outLength = (input.length / ratio).floor();
  final out = Float32List(outLength);
  for (var i = 0; i < outLength; i++) {
    final pos = i * ratio;
    final i0 = pos.floor();
    final i1 = math.min(i0 + 1, input.length - 1);
    final frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

double _log10(double x) => math.log(x) / math.ln10;

/// Root-mean-square level in dBFS (0 dBFS = full scale).
double rmsDb(Float32List samples, [int start = 0, int? end]) {
  final e = end ?? samples.length;
  var sum = 0.0;
  final n = math.max(1, e - start);
  for (var i = start; i < e; i++) {
    sum += samples[i] * samples[i];
  }
  return 20 * _log10(math.sqrt(sum / n) + 1e-9);
}

/// dBFS level of each consecutive frame, and the frame size in samples.
({List<double> levels, int size}) frameLevels(Float32List samples, int rate,
    [int frameMs = 20]) {
  final size = math.max(1, (rate * frameMs / 1000).round());
  final levels = <double>[];
  for (var start = 0; start + size <= samples.length; start += size) {
    levels.add(rmsDb(samples, start, start + size));
  }
  return (levels: levels, size: size);
}

/// Cut leading and trailing silence. A frame counts as sound when it is
/// within [rangeDb] of the loudest frame and above [floorDb].
/// Keeps [padMs] either side.
Float32List trimSilence(
  Float32List samples,
  int rate, {
  double rangeDb = 35,
  double floorDb = -55,
  int padMs = 60,
}) {
  final fl = frameLevels(samples, rate);
  final levels = fl.levels;
  if (levels.isEmpty) return samples;
  final peak = levels.reduce(math.max);
  final threshold = math.max(peak - rangeDb, floorDb);
  final first = levels.indexWhere((l) => l >= threshold);
  if (first < 0) return Float32List(0);
  var last = levels.length - 1;
  while (last > first && levels[last] < threshold) {
    last--;
  }
  final pad = (rate * padMs / 1000).round();
  final from = math.max(0, first * fl.size - pad);
  final to = math.min(samples.length, (last + 1) * fl.size + pad);
  return Float32List.sublistView(samples, from, to);
}

/// Duration in seconds.
double durationOf(Float32List samples, [int rate = targetRate]) =>
    samples.length / rate;

/// Median fundamental frequency (Hz) over voiced frames, by normalised
/// autocorrelation. Returns 0 when too few frames are voiced to judge.
double medianPitch(Float32List samples,
    [int rate = targetRate, double minHz = 70, double maxHz = 600]) {
  final frame = (rate * 0.04).round();
  final hop = (rate * 0.02).round();
  final minLag = (rate / maxHz).floor();
  final maxLag = (rate / minHz).ceil();
  final pitches = <double>[];
  final lv = frameLevels(samples, rate, 40).levels;
  final peakDb = lv.isEmpty ? -120.0 : math.max(lv.reduce(math.max), -120.0);
  final corrs = Float64List(maxLag + 2);
  for (var start = 0; start + frame + maxLag + 1 < samples.length; start += hop) {
    if (rmsDb(samples, start, start + frame) < peakDb - 25) continue;
    var energy = 0.0;
    for (var i = 0; i < frame; i++) {
      energy += samples[start + i] * samples[start + i];
    }
    if (energy <= 1e-8) continue;
    corrs.fillRange(0, corrs.length, 0);
    var maxCorr = 0.0;
    for (var lag = minLag; lag <= maxLag + 1; lag++) {
      var corr = 0.0;
      var lagEnergy = 0.0;
      for (var i = 0; i < frame; i++) {
        final a = samples[start + i];
        final b = samples[start + i + lag];
        corr += a * b;
        lagEnergy += b * b;
      }
      corrs[lag] = corr / math.sqrt(energy * lagEnergy + 1e-12);
      if (lag <= maxLag && corrs[lag] > maxCorr) maxCorr = corrs[lag];
    }
    // A periodic signal correlates almost as well at 2x and 3x its period.
    // Take the SHORTEST lag that is a local peak close to the best one.
    var bestLag = 0;
    var bestCorr = 0.0;
    for (var lag = minLag + 1; lag <= maxLag; lag++) {
      final c = corrs[lag];
      if (c >= 0.9 * maxCorr && c >= corrs[lag - 1] && c >= corrs[lag + 1]) {
        bestLag = lag;
        bestCorr = c;
        break;
      }
    }
    if (bestCorr > 0.6 && bestLag > 0) pitches.add(rate / bestLag);
  }
  if (pitches.length < 3) return 0;
  pitches.sort();
  return pitches[pitches.length ~/ 2];
}

/// Concatenate PCM chunks.
Float32List concat(List<Float32List> chunks) {
  final total = chunks.fold<int>(0, (n, c) => n + c.length);
  final out = Float32List(total);
  var offset = 0;
  for (final c in chunks) {
    out.setAll(offset, c);
    offset += c.length;
  }
  return out;
}

/// Where the sound is in [samples]: the first and one-past-last sample of
/// the frames [trimSilence] would keep, with no padding. Null when there is
/// no sound at all.
({int from, int to})? speechBounds(
  Float32List samples,
  int rate, {
  double rangeDb = 35,
  double floorDb = -55,
}) {
  final fl = frameLevels(samples, rate);
  final levels = fl.levels;
  if (levels.isEmpty) return null;
  final peak = levels.reduce(math.max);
  final threshold = math.max(peak - rangeDb, floorDb);
  final first = levels.indexWhere((l) => l >= threshold);
  if (first < 0) return null;
  var last = levels.length - 1;
  while (last > first && levels[last] < threshold) {
    last--;
  }
  return (from: first * fl.size, to: math.min(samples.length, (last + 1) * fl.size));
}
