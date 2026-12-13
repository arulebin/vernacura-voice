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

/// One aligned pair on a DTW path: frame [i] of the first sequence with
/// frame [j] of the second, and their frame distance [d].
typedef PathStep = ({int i, int j, double d});

/// The same alignment as [dtw] (same band, same tie-breaking, so the same
/// cost and distance), plus the path itself from (0, 0) to the last frames.
/// Keeps an n x m table of moves, so use it for one pair (the best match),
/// not for every comparison: [dtw] stays the fast one.
({double cost, int steps, double distance, List<PathStep> path}) dtwPath(
    Features a, Features b,
    {double band = 0.4}) {
  final n = a.length;
  final m = b.length;
  if (n == 0 || m == 0) {
    return (
      cost: double.infinity,
      steps: 0,
      distance: double.infinity,
      path: const <PathStep>[],
    );
  }
  final width = math.max((n - m).abs() + 1, (math.max(n, m) * band).ceil());
  // 0 = unreached, 1 = diagonal, 2 = from (i-1, j), 3 = from (i, j-1).
  final move = Uint8List(n * m);
  final local = Float32List(n * m);
  var prev = Float64List(m + 1)..fillRange(0, m + 1, double.infinity);
  var prevSteps = Uint32List(m + 1);
  var cur = Float64List(m + 1)..fillRange(0, m + 1, double.infinity);
  var curSteps = Uint32List(m + 1);
  prev[0] = 0;
  for (var i = 1; i <= n; i++) {
    cur.fillRange(0, m + 1, double.infinity);
    final centre = (i * m / n).round();
    final lo = math.max(1, centre - width);
    final hi = math.min(m, centre + width);
    for (var j = lo; j <= hi; j++) {
      final d = _euclidean(a[i - 1], b[j - 1]);
      var best = prev[j - 1];
      var steps = prevSteps[j - 1];
      var mv = 1;
      if (prev[j] < best) {
        best = prev[j];
        steps = prevSteps[j];
        mv = 2;
      }
      if (cur[j - 1] < best) {
        best = cur[j - 1];
        steps = curSteps[j - 1];
        mv = 3;
      }
      cur[j] = best + d;
      curSteps[j] = steps + 1;
      final at = (i - 1) * m + (j - 1);
      move[at] = best.isFinite ? mv : 0;
      local[at] = d;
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
  final path = <PathStep>[];
  if (cost.isFinite) {
    var i = n - 1;
    var j = m - 1;
    while (true) {
      final at = i * m + j;
      path.add((i: i, j: j, d: local[at]));
      if (i == 0 && j == 0) break;
      switch (move[at]) {
        case 1:
          i--;
          j--;
        case 2:
          i--;
        case 3:
          j--;
        default:
          // The first cell's predecessor is the virtual (0, 0) start.
          i = 0;
          j = 0;
      }
      if (i < 0 || j < 0) break;
    }
  }
  return (
    cost: cost,
    steps: steps,
    distance: cost / steps,
    path: path.reversed.toList(),
  );
}
