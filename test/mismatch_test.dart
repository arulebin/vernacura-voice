import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/logic/scoring/dtw.dart';
import 'package:vernacura/logic/scoring/mismatch.dart';
import 'package:vernacura/logic/scoring/score.dart';
import 'package:vernacura/logic/scoring/wav.dart';

const _dims = 13;

/// A smooth, speech-like feature track: each dimension a slow wave.
List<Float32List> _track(int frames, {double stretch = 1, int seed = 1}) {
  final r = math.Random(seed);
  final phase = [for (var d = 0; d < _dims; d++) r.nextDouble() * 2 * math.pi];
  final speed = [for (var d = 0; d < _dims; d++) 0.05 + 0.1 * r.nextDouble()];
  return [
    for (var i = 0; i < frames; i++)
      Float32List.fromList([
        for (var d = 0; d < _dims; d++)
          math.sin(i / stretch * speed[d] * 2 + phase[d]) * 1.2,
      ]),
  ];
}

List<Float32List> _noisy(List<Float32List> f, double amount, int seed) {
  final r = math.Random(seed);
  return [
    for (final v in f)
      Float32List.fromList([for (final x in v) x + (r.nextDouble() * 2 - 1) * amount]),
  ];
}

/// [f] with frames in [from, to) (fractions) replaced by unrelated ones.
List<Float32List> _plant(List<Float32List> f, double from, double to, int seed) {
  final r = math.Random(seed);
  final a = (f.length * from).round();
  final b = (f.length * to).round();
  return [
    for (var i = 0; i < f.length; i++)
      i >= a && i < b
          ? Float32List.fromList([for (var d = 0; d < _dims; d++) (r.nextDouble() * 2 - 1) * 2.5])
          : f[i],
  ];
}

Mismatch? _localise(List<Float32List> attempt, List<Float32List> ref) {
  final p = dtwPath(attempt, ref);
  return localiseMismatch(p.path, refFrames: ref.length);
}

void main() {
  group('dtwPath', () {
    test('same cost and distance as dtw, and a full monotone path', () {
      for (final seed in [1, 2, 3]) {
        final a = _noisy(_track(70, stretch: 1.2, seed: seed), 0.3, seed);
        final b = _track(55, seed: seed);
        final plain = dtw(a, b);
        final withPath = dtwPath(a, b);
        expect(withPath.cost, closeTo(plain.cost, 1e-9));
        expect(withPath.steps, plain.steps);
        expect(withPath.distance, closeTo(plain.distance, 1e-12));
        final path = withPath.path;
        expect(path.length, plain.steps);
        expect((path.first.i, path.first.j), (0, 0));
        expect((path.last.i, path.last.j), (69, 54));
        for (var k = 1; k < path.length; k++) {
          final di = path[k].i - path[k - 1].i;
          final dj = path[k].j - path[k - 1].j;
          expect(di >= 0 && di <= 1 && dj >= 0 && dj <= 1 && di + dj > 0, isTrue);
        }
        final sum = path.fold<double>(0, (s, p) => s + p.d);
        expect(sum, closeTo(plain.cost, 1e-3));
      }
    });

    test('empty input gives no path', () {
      final r = dtwPath(const [], _track(10));
      expect(r.path, isEmpty);
      expect(r.distance, double.infinity);
    });
  });

  group('localiseMismatch', () {
    test('a difference planted at the end is found at the end', () {
      for (final seed in [1, 2, 3, 4, 5]) {
        final ref = _track(60, seed: seed);
        final attempt = _plant(_noisy(_track(72, stretch: 1.2, seed: seed), 0.2, seed), 0.75, 1, seed);
        final m = _localise(attempt, ref);
        expect(m, isNotNull, reason: 'seed $seed');
        expect(m!.part, WordPart.end, reason: '$m');
        expect(m.position, greaterThan(0.7));
        expect(m.ratio, greaterThan(2));
      }
    });

    test('a difference planted at the start is found at the start', () {
      for (final seed in [1, 2, 3]) {
        final ref = _track(60, seed: seed);
        final attempt = _plant(_noisy(_track(60, seed: seed), 0.2, seed), 0, 0.25, seed);
        final m = _localise(attempt, ref);
        expect(m?.part, WordPart.start, reason: '$m');
      }
    });

    test('a difference planted in the middle is found in the middle', () {
      final ref = _track(80, seed: 7);
      final attempt = _plant(_noisy(_track(80, seed: 7), 0.2, 7), 0.4, 0.6, 7);
      final m = _localise(attempt, ref);
      expect(m?.part, WordPart.middle, reason: '$m');
      expect(m!.position, inInclusiveRange(0.4, 0.6));
    });

    test('noise spread over the whole word points nowhere', () {
      for (final seed in [1, 2, 3, 4, 5, 6]) {
        final ref = _track(60, seed: seed);
        final attempt = _noisy(_track(66, stretch: 1.1, seed: seed), 0.6, seed + 10);
        final p = dtwPath(attempt, ref);
        expect(localiseMismatch(p.path, refFrames: ref.length), isNull, reason: 'seed $seed');
        // The worst stretch of plain noise stays well under the threshold.
        final loose = localiseMismatch(p.path, refFrames: ref.length, minRatio: 0);
        expect(loose!.ratio, lessThan(1.25));
      }
    });

    test('only speech frames count; too little speech gives null', () {
      final ref = _track(60);
      final attempt = _plant(_noisy(_track(60), 0.2, 1), 0.75, 1, 1);
      final p = dtwPath(attempt, ref);
      expect(localiseMismatch(p.path, refFrames: 60, speechFrom: 20, speechTo: 30), isNull);
      // A difference outside the speech frames is not reported.
      expect(localiseMismatch(p.path, refFrames: 60, speechFrom: 0, speechTo: 40), isNull);
    });

    test('parts are thirds', () {
      expect(partFor(0.1), WordPart.start);
      expect(partFor(0.5), WordPart.middle);
      expect(partFor(0.9), WordPart.end);
    });
  });

  group('scoreAttempt', () {
    Float32List pcm(String name) =>
        wavToPcm16k(File('test/fixtures/scoring/$name.wav').readAsBytesSync());

    test('a great match carries no mismatch', () {
      final r = scoreAttempt(pcm('amma-1'), [prepareReference(pcm('amma-1'))]);
      expect(r.score, greaterThanOrEqualTo(greatScore));
      expect(r.mismatch, isNull);
    });

    test('a different word below great may carry one, inside the word', () {
      final r = scoreAttempt(pcm('meen-1'), [prepareReference(pcm('amma-1'))]);
      expect(r.score, lessThan(greatScore));
      final m = r.mismatch;
      if (m != null) {
        expect(m.from, inInclusiveRange(0, 1));
        expect(m.to, inInclusiveRange(m.from, 1));
      }
    });
  });
}
