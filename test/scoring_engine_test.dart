// On-device scoring engine: unit checks, and parity with the web prototype's
// engine on real Tamil recordings (test/fixtures/scoring/expected.json was
// produced by that engine on the same WAV files).

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:vernacura/logic/scoring/dsp.dart';
import 'package:vernacura/logic/scoring/dtw.dart';
import 'package:vernacura/logic/scoring/mfcc.dart';
import 'package:vernacura/logic/scoring/score.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:flutter_test/flutter_test.dart';

const _dir = 'test/fixtures/scoring';

Float32List _sine(double hz, double seconds, [double amp = 0.5]) {
  final out = Float32List((seconds * targetRate).round());
  for (var i = 0; i < out.length; i++) {
    out[i] = amp * math.sin(2 * math.pi * hz * i / targetRate);
  }
  return out;
}

Float32List _harmonic(double f0, double seconds, [double amp = 0.3]) {
  final out = Float32List((seconds * targetRate).round());
  for (var k = 1; f0 * k < 4000; k++) {
    for (var i = 0; i < out.length; i++) {
      out[i] += amp / k * math.sin(2 * math.pi * f0 * k * i / targetRate);
    }
  }
  return out;
}

Float32List _load(String name) =>
    wavToPcm16k(File('$_dir/$name.wav').readAsBytesSync());

void main() {
  group('dsp', () {
    test('rmsDb of a known sine and of silence', () {
      expect(rmsDb(_sine(1000, 1, 0.5)), closeTo(20 * math.log(0.5 / math.sqrt2) / math.ln10, 0.05));
      expect(rmsDb(Float32List(8000)), lessThan(-150));
    });

    test('trimSilence removes padding and returns nothing for silence', () {
      final padded = concat([Float32List(9600), _sine(300, 0.5, 0.3), Float32List(12800)]);
      final d = durationOf(trimSilence(padded, targetRate));
      expect(d, inInclusiveRange(0.48, 0.7));
      expect(trimSilence(Float32List(16000), targetRate).length, 0);
    });

    test('medianPitch finds 200 and 300 Hz within 5%', () {
      for (final f0 in [200.0, 300.0]) {
        expect(medianPitch(_harmonic(f0, 0.6)), closeTo(f0, f0 * 0.05));
      }
    });

    test('resample changes length by the rate ratio', () {
      expect(resample(Float32List(48000), 48000).length, 16000);
    });
  });

  group('dtw', () {
    test('a sequence against itself, or a slowed copy of it, is 0', () {
      final f = mfcc(_harmonic(150, 0.5));
      expect(dtw(f, f).distance, 0);
      // Every frame said twice, like a child saying the word slowly.
      final slow = [for (final frame in f) ...[frame, frame]];
      expect(dtw(f, slow).distance, 0);
      expect(dtw(const [], f).distance, double.infinity);
    });
  });

  group('wav', () {
    test('encode then decode keeps the samples', () {
      final pcm = _sine(440, 0.2, 0.4);
      final back = decodeWav(encodeWav(pcm));
      expect(back.rate, targetRate);
      expect(back.pcm.length, pcm.length);
      for (var i = 0; i < pcm.length; i += 97) {
        expect(back.pcm[i], closeTo(pcm[i], 1 / 16000));
      }
    });

    test('rejects a file that is not a WAV', () {
      expect(() => decodeWav(Uint8List.fromList(utf8.encode('hello world, not audio'))),
          throwsA(isA<WavFormatException>()));
    });
  });

  group('score', () {
    test('too short and too long attempts are not scored', () {
      final ref = prepareReference(_harmonic(140, 0.5));
      expect(scoreAttempt(_harmonic(140, 0.05), [ref]).status, ScoreStatus.tooShort);
      expect(scoreAttempt(_harmonic(140, 3), [ref]).status, ScoreStatus.tooLong);
    });

    test('bands and voice checks', () {
      expect(band(80, null), 'great');
      expect(band(60, 55), 'better');
      expect(band(60, 70), 'good');
      expect(band(30, null), 'cue');
      expect(looksLikeParent(130, 120), isTrue);
      expect(looksLikeParent(300, 120), isFalse);
      expect(looksLikeParent(0, 120), isFalse);
      expect(isUncertain(55), isTrue);
      expect(isUncertain(80), isFalse);
    });

    test('cohort constants interpolate and clamp', () {
      expect(cohortConstants(3).good, 0.231);
      expect(cohortConstants(40).good, 0.146);
      expect(cohortConstants(9).good, closeTo((0.195 + 0.188) / 2, 1e-9));
    });
  });

  group('parity with the web engine on recorded Tamil words', () {
    final expected =
        jsonDecode(File('$_dir/expected.json').readAsStringSync()) as Map<String, dynamic>;

    test('trimming, pitch and MFCC features match', () {
      final files = expected['files'] as Map<String, dynamic>;
      files.forEach((name, e) {
        final pcm = _load(name);
        final trimmed = trimSilence(pcm, targetRate);
        final f = mfcc(trimmed);
        expect(pcm.length, e['samples'], reason: name);
        expect(trimmed.length, e['trimmed'], reason: name);
        expect(medianPitch(trimmed), closeTo((e['pitch'] as num).toDouble(), 1e-6), reason: name);
        expect(f.length, e['frames'], reason: name);
        final f0 = (e['frame0'] as List).cast<num>();
        for (var d = 0; d < f0.length; d++) {
          expect(f[0][d], closeTo(f0[d].toDouble(), 1e-4), reason: '$name c${d + 1}');
        }
      });
    });

    test('scores, distances and warps match for every word pair', () {
      final refs = <String, List<Reference>>{};
      for (final p in expected['pairs'] as List) {
        final pair = p as Map<String, dynamic>;
        final refName = pair['ref'] as String;
        final r = refs.putIfAbsent(refName, () => [prepareReference(_load(refName))]);
        final s = scoreAttempt(_load(pair['attempt'] as String), r);
        final why = '${pair['attempt']} vs $refName';
        expect(s.isOk, pair['status'] == 'ok', reason: why);
        if (!s.isOk) continue;
        expect(s.score, pair['score'], reason: why);
        expect(s.absScore, pair['absScore'], reason: why);
        expect(s.distance, closeTo((pair['distance'] as num).toDouble(), 1e-4), reason: why);
        expect(s.bestWarp, (pair['bestWarp'] as num).toDouble(), reason: why);
      }
    });
  });
}
