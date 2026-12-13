import 'dart:math' as math;
import 'dart:typed_data';

import 'package:vernacura/logic/scoring/dsp.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:flutter_test/flutter_test.dart';

Float32List _sine(double hz, double seconds, [double amp = 0.5]) {
  final n = (seconds * targetRate).round();
  return Float32List.fromList([
    for (var i = 0; i < n; i++) amp * math.sin(2 * math.pi * hz * i / targetRate),
  ]);
}

void main() {
  test('cuts leading silence and keeps the first 300 ms of speech', () {
    // 0.6 s of silence, then 0.8 s of tone.
    final wav = encodeWav(concat([Float32List(9600), _sine(300, 0.8)]));
    final cut = firstSpeechWav(wav, ms: 300)!;
    final pcm = decodeWav(cut).pcm;
    expect(pcm.length, closeTo(0.3 * targetRate, 0.03 * targetRate));
    // It starts on the tone, not on the silence before it.
    expect(rmsDb(pcm, 0, 1600), greaterThan(-20));
  });

  test('fades the end out', () {
    final cut = firstSpeechWav(encodeWav(_sine(300, 1)), ms: 300)!;
    final pcm = decodeWav(cut).pcm;
    expect(pcm.last.abs(), lessThan(0.01));
  });

  test('a recording shorter than the cue is returned whole', () {
    final cut = firstSpeechWav(encodeWav(_sine(300, 0.2)), ms: 300)!;
    expect(decodeWav(cut).pcm.length, lessThanOrEqualTo(0.2 * targetRate + 1));
  });

  test('works on other sample rates', () {
    final pcm44 = resample(_sine(300, 1), targetRate, 44100);
    final cut = firstSpeechWav(encodeWav(pcm44, 44100), ms: 300)!;
    final out = decodeWav(cut);
    expect(out.rate, targetRate);
    expect(out.pcm.length, closeTo(0.3 * targetRate, 0.03 * targetRate));
  });

  test('silence or junk gives null', () {
    expect(firstSpeechWav(encodeWav(Float32List(16000))), isNull);
    expect(firstSpeechWav([1, 2, 3, 4]), isNull);
  });
}
