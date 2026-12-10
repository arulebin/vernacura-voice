// Dynamic time warping between two feature sequences. A child usually says a
// word slower or faster than the parent; DTW lines the two up frame by frame
// before measuring how different they sound.

import 'dart:math' as math;
import 'dart:typed_data';

import 'mfcc.dart' show Features;

double _euclidean(Float32List a, Float32List b) {
  var sum = 0.0;
  for (var i = 0; i < a.length; i++) {
    final d = a[i] - b[i];
    sum += d * d;
  }
  return math.sqrt(sum);
}

/// distance = total path cost / path steps, so long and short words are
/// comparable. A Sakoe-Chiba band (a fraction of the longer sequence) stops
/// absurd alignments and keeps it fast.
({double cost, int steps, double distance}) dtw(Features a, Features b,
    {double band = 0.4}) {
  final n = a.length;
  final m = b.length;
  if (n == 0 || m == 0) {
    return (cost: double.infinity, steps: 0, distance: double.infinity);
  }
  final width = math.max((n - m).abs() + 1, (math.max(n, m) * band).ceil());
  var prev = Float64List(m + 1)..fillRange(0, m + 1, double.infinity);
  var prevSteps = Uint32List(m + 1);
  var cur = Float64List(m + 1)..fillRange(0, m + 1, double.infinity);
  var curSteps = Uint32List(m + 1);
  prev[0] = 0;
  for (var i = 1; i <= n; i++) {
    cur.fillRange(0, m + 1, double.infinity);
    // Math.round in JS rounds .5 up; Dart's round() rounds away from zero,
    // which is the same for these positive values.
    final centre = (i * m / n).round();
    final lo = math.max(1, centre - width);
    final hi = math.min(m, centre + width);
    for (var j = lo; j <= hi; j++) {
      final d = _euclidean(a[i - 1], b[j - 1]);
      var best = prev[j - 1];
      var steps = prevSteps[j - 1];
      if (prev[j] < best) {
        best = prev[j];
        steps = prevSteps[j];
      }
      if (cur[j - 1] < best) {
        best = cur[j - 1];
        steps = curSteps[j - 1];
      }
      cur[j] = best + d;
      curSteps[j] = steps + 1;
    }
    final t = prev;
    prev = cur;
    cur = t;
    final ts = prevSteps;
    prevSteps = curSteps;
    curSteps = ts;
  }
  final cost = prev[m];
  final steps = prevSteps[m] == 0 ? 1 : prevSteps[m];
  return (cost: cost, steps: steps, distance: cost / steps);
}
