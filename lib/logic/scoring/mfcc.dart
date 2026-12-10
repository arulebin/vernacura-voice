// MFCC features: pre-emphasis, Hamming window, FFT, mel filterbank, log,
// DCT-II, then per-utterance mean and variance normalisation. c0 (overall
// loudness) is dropped so that a quiet child and a loud parent are compared on
// the shape of the sound, not its volume.
//
// Same constants as the web prototype's engine, which were tuned on Tamil TTS
// voices with child-like (pitch + formant raised) copies:
// - only c1..c8 are kept: low-order cepstra describe the vocal-tract envelope
//   (which sound it is); higher ones carry speaker detail and pitch ripple.
// - the filterbank spans 100-5000 Hz, where F1-F3 of adults and children sit.
// - `warp` scales the filterbank in frequency (vocal tract length
//   normalisation). A small child's formants sit 20-50% above an adult's, so
//   the attempt is analysed with filters stretched by the same factor.
//   [mfccWarped] does several warps from one FFT pass.

import 'dart:math' as math;
import 'dart:typed_data';

const double _preEmphasis = 0.97;

/// One feature sequence: a list of frames, each a vector of cepstra.
typedef Features = List<Float32List>;

class MfccOptions {
  const MfccOptions({
    this.frameSize = 400,
    this.hop = 160,
    this.nfft = 512,
    this.nMels = 26,
    this.nCeps = 9,
    this.fmin = 100,
    this.fmax = 5000,
  });

  final int frameSize;
  final int hop;
  final int nfft;
  final int nMels;
  final int nCeps;
  final double fmin;
  final double fmax;
}

const mfccDefaults = MfccOptions();

/// In-place iterative radix-2 FFT on separate real/imag arrays.
void _fft(Float64List re, Float64List im) {
  final n = re.length;
  for (var i = 1, j = 0; i < n; i++) {
    var bit = n >> 1;
    for (; (j & bit) != 0; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      final tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      final ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (var len = 2; len <= n; len <<= 1) {
    final angle = -2 * math.pi / len;
    final wr = math.cos(angle);
    final wi = math.sin(angle);
    final half = len ~/ 2;
    for (var i = 0; i < n; i += len) {
      var cr = 1.0;
      var ci = 0.0;
      for (var k = 0; k < half; k++) {
        final ar = re[i + k + half] * cr - im[i + k + half] * ci;
        final ai = re[i + k + half] * ci + im[i + k + half] * cr;
        re[i + k + half] = re[i + k] - ar;
        im[i + k + half] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        final ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

double _hzToMel(double hz) => 2595 * (math.log(1 + hz / 700) / math.ln10);
double _melToHz(double mel) => 700 * (math.pow(10, mel / 2595) - 1);

final Map<String, List<Float32List>> _filterbankCache = {};

/// Triangular mel filters over the positive FFT bins.
List<Float32List> _melFilterbank(
    int nfft, int rate, int nMels, double fmin, double fmax, double warp) {
  final key = '$nfft:$rate:$nMels:$fmin:$fmax:$warp';
  final cached = _filterbankCache[key];
  if (cached != null) return cached;
  final bins = nfft ~/ 2 + 1;
  final low = _hzToMel(fmin);
  final high = _hzToMel(fmax);
  final top = nfft ~/ 2;
  final binPoints = List<int>.generate(nMels + 2, (i) {
    final m = low + (high - low) * i / (nMels + 1);
    return math.min(top, ((nfft + 1) * warp * _melToHz(m) / rate).floor());
  });
  final filters = <Float32List>[];
  for (var m = 1; m <= nMels; m++) {
    final f = Float32List(bins);
    for (var k = binPoints[m - 1]; k < binPoints[m]; k++) {
      f[k] = (k - binPoints[m - 1]) / math.max(1, binPoints[m] - binPoints[m - 1]);
    }
    for (var k = binPoints[m]; k < binPoints[m + 1]; k++) {
      f[k] = (binPoints[m + 1] - k) / math.max(1, binPoints[m + 1] - binPoints[m]);
    }
    filters.add(f);
  }
  _filterbankCache[key] = filters;
  return filters;
}

/// Power spectrum of each pre-emphasised, Hamming-windowed frame.
List<Float64List> _powerFrames(Float32List samples, MfccOptions o) {
  final emphasised = Float32List(samples.length);
  emphasised[0] = samples[0];
  for (var i = 1; i < samples.length; i++) {
    emphasised[i] = samples[i] - _preEmphasis * samples[i - 1];
  }
  final window = Float32List(o.frameSize);
  for (var i = 0; i < o.frameSize; i++) {
    window[i] = 0.54 - 0.46 * math.cos(2 * math.pi * i / (o.frameSize - 1));
  }
  final bins = o.nfft ~/ 2 + 1;
  final re = Float64List(o.nfft);
  final im = Float64List(o.nfft);
  final out = <Float64List>[];
  for (var start = 0; start + o.frameSize <= emphasised.length; start += o.hop) {
    re.fillRange(0, re.length, 0);
    im.fillRange(0, im.length, 0);
    for (var i = 0; i < o.frameSize; i++) {
      re[i] = emphasised[start + i] * window[i];
    }
    _fft(re, im);
    final p = Float64List(bins);
    for (var k = 0; k < bins; k++) {
      p[k] = (re[k] * re[k] + im[k] * im[k]) / o.nfft;
    }
    out.add(p);
  }
  return out;
}

/// Log-mel -> DCT-II cepstra (c1..nCeps-1) for one filterbank, then CMVN.
Features _cepstra(List<Float64List> power, List<Float32List> filters, int nCeps) {
  final nMels = filters.length;
  final mel = power.map((p) {
    final e = Float64List(nMels);
    for (var m = 0; m < nMels; m++) {
      final f = filters[m];
      var energy = 0.0;
      for (var k = 0; k < f.length; k++) {
        if (f[k] != 0) energy += f[k] * p[k];
      }
      e[m] = energy;
    }
    return e;
  }).toList();
  // Floor 80 dB below the loudest band so digital silence and overall gain
  // cannot change the features.
  var peak = 0.0;
  for (final e in mel) {
    for (final v in e) {
      if (v > peak) peak = v;
    }
  }
  final floor = peak * 1e-8 + 1e-20;
  final frames = mel.map((e) {
    // Float32 like the web engine, so both give the same numbers.
    final ceps = Float32List(nCeps - 1);
    for (var c = 1; c < nCeps; c++) {
      var sum = 0.0;
      for (var m = 0; m < nMels; m++) {
        sum += math.log(e[m] + floor) * math.cos(math.pi * c * (m + 0.5) / nMels);
      }
      ceps[c - 1] = sum;
    }
    return ceps;
  }).toList();
  return _normalise(frames);
}

/// Cepstral mean and variance normalisation across the utterance.
Features _normalise(List<Float32List> frames) {
  if (frames.isEmpty) return const [];
  final dims = frames[0].length;
  final mean = Float64List(dims);
  final sq = Float64List(dims);
  for (final f in frames) {
    for (var d = 0; d < dims; d++) {
      mean[d] += f[d];
    }
  }
  for (var d = 0; d < dims; d++) {
    mean[d] /= frames.length;
  }
  for (final f in frames) {
    for (var d = 0; d < dims; d++) {
      sq[d] += (f[d] - mean[d]) * (f[d] - mean[d]);
    }
  }
  final std = List<double>.generate(dims, (d) => math.sqrt(sq[d] / frames.length) + 1e-6);
  // Float32 like the web engine (it maps over a Float32Array).
  return frames.map((f) {
    final out = Float32List(dims);
    for (var d = 0; d < dims; d++) {
      out[d] = (f[d] - mean[d]) / std[d];
    }
    return out;
  }).toList();
}

/// One feature sequence per 10 ms hop: 25 ms frames, 26 mel bands over
/// 100-5000 Hz, cepstra c1..c8 (c0 dropped), CMVN.
Features mfcc(Float32List samples,
        {int rate = 16000, double warp = 1, MfccOptions options = mfccDefaults}) =>
    mfccWarped(samples, rate: rate, warps: [warp], options: options)[0];

/// One feature sequence per warp factor, sharing a single FFT pass.
List<Features> mfccWarped(Float32List samples,
    {int rate = 16000,
    List<double> warps = const [1],
    MfccOptions options = mfccDefaults}) {
  final o = options;
  if (samples.length < o.frameSize) return [for (final _ in warps) <Float32List>[]];
  final power = _powerFrames(samples, o);
  return [
    for (final w in warps)
      _cepstra(
        power,
        _melFilterbank(o.nfft, rate, o.nMels, o.fmin,
            math.min(o.fmax, (rate / 2) / w), w),
        o.nCeps,
      ),
  ];
}
