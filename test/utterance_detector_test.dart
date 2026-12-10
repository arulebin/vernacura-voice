import 'dart:math' as math;
import 'dart:typed_data';

import 'package:vernacura/logic/utterance_detector.dart';
import 'package:flutter_test/flutter_test.dart';

const rate = 16000;

int samplesFor(int ms) => rate * ms ~/ 1000;

/// Quiet background hiss at roughly -70 dBFS.
Float32List quiet(int ms, {int seed = 1}) {
  final rnd = math.Random(seed);
  return Float32List.fromList(
    List.generate(samplesFor(ms), (_) => (rnd.nextDouble() * 2 - 1) * 0.0005),
  );
}

/// A 300 Hz tone at about -15 dBFS.
Float32List tone(int ms) => Float32List.fromList(
  List.generate(
    samplesFor(ms),
    (i) => 0.25 * math.sin(2 * math.pi * 300 * i / rate),
  ),
);

Float32List join(List<Float32List> parts) {
  final out = Float32List(parts.fold(0, (s, p) => s + p.length));
  var at = 0;
  for (final p in parts) {
    out.setAll(at, p);
    at += p.length;
  }
  return out;
}

/// Feeds audio in uneven chunks, the way a mic stream delivers it.
UtteranceResult? feed(
  UtteranceDetector d,
  Float32List pcm, {
  int chunk = 1234,
}) {
  for (var i = 0; i < pcm.length; i += chunk) {
    final end = math.min(pcm.length, i + chunk);
    if (d.add(Float32List.sublistView(pcm, i, end))) return d.result;
  }
  return d.result;
}

double ms(Float32List pcm) => pcm.length * 1000 / rate;

void main() {
  group('UtteranceDetector', () {
    test('quiet room for the whole wait gives silence', () {
      final d = UtteranceDetector();
      final r = feed(d, quiet(7000));
      expect(r, isNotNull);
      expect(r!.status, UtteranceStatus.silence);
      expect(r.pcm, isEmpty);
      expect(d.hasOnset, isFalse);
    });

    test('silence ends right at waitMs, not before', () {
      final d = UtteranceDetector(waitMs: 2000);
      expect(feed(d, quiet(1980)), isNull);
      expect(feed(d, quiet(40, seed: 2))!.status, UtteranceStatus.silence);
    });

    test(
      '0.5 s tone after 1 s of quiet is captured with pre-roll and tail',
      () {
        final d = UtteranceDetector();
        final r = feed(d, join([quiet(1000), tone(500), quiet(3000, seed: 3)]));
        expect(r, isNotNull);
        expect(r!.status, UtteranceStatus.ok);
        // 200 ms pre-roll + 500 ms tone + 1000 ms of quiet tail.
        expect(ms(r.pcm), closeTo(1700, 25));
        // The first 200 ms is pre-roll (quiet), then the tone starts.
        final preRoll = Float32List.sublistView(r.pcm, 0, samplesFor(180));
        final speech = Float32List.sublistView(
          r.pcm,
          samplesFor(220),
          samplesFor(680),
        );
        expect(preRoll.map((v) => v.abs()).reduce(math.max), lessThan(0.01));
        expect(speech.map((v) => v.abs()).reduce(math.max), greaterThan(0.2));
      },
    );

    test('speech is capped at maxSpeechMs', () {
      final d = UtteranceDetector(maxSpeechMs: 4000);
      final r = feed(d, join([quiet(500), tone(8000)]));
      expect(r!.status, UtteranceStatus.ok);
      // 200 ms pre-roll + 4000 ms of speech.
      expect(ms(r.pcm), closeTo(4200, 25));
    });

    test('a short pause inside a word does not end the utterance', () {
      final d = UtteranceDetector();
      final r = feed(
        d,
        join([
          quiet(300),
          tone(300),
          quiet(500, seed: 4),
          tone(300),
          quiet(2000, seed: 5),
        ]),
      );
      expect(r!.status, UtteranceStatus.ok);
      // 200 pre-roll + 300 + 500 + 300 + 1000 tail.
      expect(ms(r.pcm), closeTo(2300, 25));
    });

    test('onset threshold follows the noise floor', () {
      expect(UtteranceDetector(noiseFloorDb: -60).onsetDb, -50);
      expect(UtteranceDetector(noiseFloorDb: -40).onsetDb, -30);
      // A -20 dBFS tone does not start an utterance in a -25 dBFS room.
      final d = UtteranceDetector(noiseFloorDb: -25, waitMs: 1000);
      final soft = Float32List.fromList(
        tone(1200).map((v) => v * 0.4).toList(),
      ); // about -23 dBFS
      expect(feed(d, soft)!.status, UtteranceStatus.silence);
    });

    test('finish() before onset gives silence, after onset gives ok', () {
      final a = UtteranceDetector();
      feed(a, quiet(500));
      expect(a.finish().status, UtteranceStatus.silence);

      final b = UtteranceDetector();
      feed(b, join([quiet(500), tone(300)]));
      final r = b.finish();
      expect(r.status, UtteranceStatus.ok);
      expect(ms(r.pcm), closeTo(500, 25));
      expect(b.isDone, isTrue);
    });

    test('reports a level for every 20 ms frame', () {
      final levels = <double>[];
      final d = UtteranceDetector(onLevel: levels.add);
      feed(d, quiet(1000));
      expect(levels.length, 50);
      expect(levels.every((db) => db < -60), isTrue);
    });
  });

  group('noiseFloorDb', () {
    test('returns the 30th percentile frame level', () {
      final levels = List<double>.generate(10, (i) => -80.0 + i * 5);
      // Sorted: -80, -75, -70, -65, ... index floor(0.3 * 10) = 3.
      expect(noiseFloorDb(levels.reversed.toList()), -65);
    });

    test('speech in part of the check does not raise the floor', () {
      final levels = [
        ...List<double>.filled(35, -62),
        ...List<double>.filled(15, -20),
      ];
      expect(noiseFloorDb(levels), -62);
    });

    test('empty input gives -90', () {
      expect(noiseFloorDb(const []), -90);
    });
  });

  group('NoiseGate', () {
    test('a loud but steady hall is not too noisy after calibration', () {
      final gate = NoiseGate()..calibrate(-30);
      expect(gate.isTooNoisy(-28), isFalse);
      expect(gate.isTooNoisy(-19), isFalse); // 11 dB above the floor
      expect(gate.isTooNoisy(-17), isTrue); // 13 dB above the floor
    });

    test('a quiet room is never too noisy below -35 dBFS', () {
      final gate = NoiseGate()..calibrate(-70);
      expect(gate.isTooNoisy(-50), isFalse); // 20 dB above, but below -35
      expect(gate.isTooNoisy(-36), isFalse);
      expect(gate.isTooNoisy(-30), isTrue);
    });

    test('without calibration only the absolute limit applies', () {
      final gate = NoiseGate();
      expect(gate.floorDb, isNull);
      expect(gate.isTooNoisy(-40), isFalse);
      expect(gate.isTooNoisy(-30), isTrue);
    });

    test('bypass turns the gate off', () {
      final gate = NoiseGate()..calibrate(-70);
      expect(gate.isTooNoisy(-10), isTrue);
      gate.bypass = true;
      expect(gate.isTooNoisy(-10), isFalse);
      gate.bypass = false;
      expect(gate.isTooNoisy(-10), isTrue);
    });
  });

  group('FrameSplitter', () {
    test('joins uneven chunks into whole 20 ms frames', () {
      final sizes = <int>[];
      final s = FrameSplitter((f, _) => sizes.add(f.length));
      s.add(Float32List(100));
      s.add(Float32List(500));
      s.add(Float32List(39));
      expect(sizes, [320]);
      s.add(Float32List(1));
      expect(sizes, [320, 320]);
    });
  });

  group('onset', () {
    test('a 20 ms click does not start speech', () {
      final click = Float32List.fromList(
          List.generate(samplesFor(20), (i) => 0.3 * math.sin(2 * math.pi * 1000 * i / rate)));
      final d = UtteranceDetector(waitMs: 1500);
      final r = feed(d, join([quiet(300), click, quiet(1500)])) ?? d.finish();
      expect(r.status, UtteranceStatus.silence);
    });

    test('speech keeps the frames that confirmed its start', () {
      final d = UtteranceDetector(preRollMs: 0);
      final r = feed(d, join([quiet(300), tone(400), quiet(1200)]))!;
      expect(r.status, UtteranceStatus.ok);
      // 400 ms of tone, plus up to the 1 s of end silence and one frame.
      expect(ms(r.pcm), greaterThanOrEqualTo(400));
      expect(ms(r.pcm), lessThan(1450));
    });
  });

  group('DcBlocker', () {
    /// What a phone mic does when it opens: a big offset that drifts back
    /// over about a second, on top of a quiet room.
    Float32List settlingOffset(int ms) {
      final q = quiet(ms, seed: 7);
      return Float32List.fromList([
        for (var i = 0; i < q.length; i++) q[i] + 0.3 * math.exp(-i / (0.4 * rate)) + 0.02,
      ]);
    }

    Float32List filtered(Float32List pcm, {int chunk = 777}) {
      final dc = DcBlocker();
      final out = Float32List.fromList(pcm);
      for (var i = 0; i < out.length; i += chunk) {
        dc.process(Float32List.sublistView(out, i, math.min(out.length, i + chunk)));
      }
      return out;
    }

    test('an offset settling when the mic opens is not heard as speech', () {
      final raw = settlingOffset(3000);
      // Without the filter the offset alone looks like speech.
      final a = UtteranceDetector(waitMs: 2500);
      expect((feed(a, raw) ?? a.finish()).status, UtteranceStatus.ok);
      final b = UtteranceDetector(waitMs: 2500);
      expect((feed(b, filtered(raw)) ?? b.finish()).status, UtteranceStatus.silence);
    });

    test('digital silence before the mic starts makes no click', () {
      final raw = join([Float32List(samplesFor(60)), settlingOffset(400)]);
      final y = filtered(raw);
      var peak = 0.0;
      for (final v in y) {
        peak = math.max(peak, v.abs());
      }
      expect(peak, lessThan(0.01)); // the offset step alone is 0.32
    });

    test('speech-band sound passes almost unchanged', () {
      final t = tone(500);
      final y = filtered(t);
      double rms(Float32List x, int from) {
        var s = 0.0;
        for (var i = from; i < x.length; i++) {
          s += x[i] * x[i];
        }
        return math.sqrt(s / (x.length - from));
      }
      final ratioDb = 20 * math.log(rms(y, 800) / rms(t, 800)) / math.ln10;
      expect(ratioDb, closeTo(0, 0.5));
    });
  });
}
