// Where in the word an attempt sounded most different from the reference.
//
// Approximate and honest about it: after DTW has lined the attempt up with
// the parent's recording, each reference frame has a local distance (how
// far the attempt's matching frames are from it). Smoothed over ~70 ms, the
// stretch with the highest distance is "where it went wrong". This finds
// WHEN in the parent's word the difference was largest, not WHICH phoneme
// was wrong: MFCC distances also rise at noise, breaths and quick
// transitions. So it is only reported when that stretch is clearly worse
// than the rest of the word ([mismatchMinRatio]).
//
// Pure Dart: runs in the scoring isolate and in plain tests.

import 'dtw.dart' show PathStep;

/// Which third of the word.
enum WordPart { start, middle, end }

/// The worst stretch of a scored attempt, in the reference's speech time.
class Mismatch {
  const Mismatch({
    required this.part,
    required this.position,
    required this.from,
    required this.to,
    required this.ratio,
  });

  final WordPart part;

  /// Centre of the worst stretch, 0 (start of speech) to 1 (end of speech).
  final double position;

  /// Start and end of the worst stretch, as fractions of the speech.
  final double from;
  final double to;

  /// Mean local distance in the stretch divided by the mean elsewhere.
  final double ratio;

  @override
  String toString() =>
      'Mismatch(${part.name}, ${position.toStringAsFixed(2)}, ratio ${ratio.toStringAsFixed(2)})';
}

/// The worst stretch must be at least this much worse than the rest of the
/// word. Tested with synthetic features: a planted difference over a
/// quarter of the word gives ratios well above 2; frame-to-frame noise
/// alone stays under about 1.2.
const mismatchMinRatio = 1.4;

/// Smoothing half-width in 10 ms frames (a 70 ms window).
const _smoothHalf = 3;

/// Fewer speech frames than this (0.12 s) is too short to place anything.
const _minFrames = 12;

WordPart partFor(double position) => position < 1 / 3
    ? WordPart.start
    : position > 2 / 3
        ? WordPart.end
        : WordPart.middle;

/// Finds the worst stretch along a DTW [path] between an attempt (i) and a
/// reference (j) of [refFrames] frames. [speechFrom] / [speechTo] are the
/// reference frames that hold speech (the rest is padding); defaults to all.
/// Null when the word is too short, or no stretch stands out by
/// [minRatio].
Mismatch? localiseMismatch(
  List<PathStep> path, {
  required int refFrames,
  int speechFrom = 0,
  int? speechTo,
  double minRatio = mismatchMinRatio,
}) {
  if (path.isEmpty || refFrames <= 0) return null;
  final sum = List<double>.filled(refFrames, 0);
  final count = List<int>.filled(refFrames, 0);
  for (final s in path) {
    if (s.j < 0 || s.j >= refFrames) continue;
    sum[s.j] += s.d;
    count[s.j]++;
  }
  final lo = speechFrom.clamp(0, refFrames);
  final hi = (speechTo ?? refFrames).clamp(lo, refFrames);
  final len = hi - lo;
  if (len < _minFrames) return null;
  // Per-frame local cost over the speech only.
  final raw = [
    for (var j = lo; j < hi; j++) count[j] == 0 ? 0.0 : sum[j] / count[j],
  ];
  final smooth = List<double>.generate(len, (k) {
    var s = 0.0;
    var c = 0;
    for (var x = k - _smoothHalf; x <= k + _smoothHalf; x++) {
      if (x < 0 || x >= len) continue;
      s += raw[x];
      c++;
    }
    return s / c;
  });
  // The window (a quarter of the word, at least 50 ms) with the highest mean.
  final w = (len * 0.25).round().clamp(5, len - 3);
  var run = 0.0;
  for (var k = 0; k < w; k++) {
    run += smooth[k];
  }
  var best = run;
  var bestAt = 0;
  for (var k = w; k < len; k++) {
    run += smooth[k] - smooth[k - w];
    if (run > best) {
      best = run;
      bestAt = k - w + 1;
    }
  }
  final total = smooth.fold<double>(0, (a, b) => a + b);
  final inside = best / w;
  final outside = (total - best) / (len - w);
  if (!(outside > 0) || !inside.isFinite) return null;
  final ratio = inside / outside;
  if (ratio < minRatio) return null;
  final from = bestAt / len;
  final to = (bestAt + w) / len;
  final position = (from + to) / 2;
  return Mismatch(
    part: partFor(position),
    position: position,
    from: from,
    to: to,
    ratio: ratio,
  );
}
