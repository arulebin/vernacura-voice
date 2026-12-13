import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/logic/scoring/dsp.dart';
import 'package:vernacura/logic/scoring/wav.dart';

Float32List _sine(double hz, double seconds, [double amp = 0.5]) {
  final n = (seconds * targetRate).round();
  return Float32List.fromList([
    for (var i = 0; i < n; i++) amp * math.sin(2 * math.pi * hz * i / targetRate),
  ]);
}

/// Mean zero-crossing rate, to tell the two tones apart.
double _crossings(Float32List pcm) {
  var c = 0;
  for (var i = 1; i < pcm.length; i++) {
    if ((pcm[i - 1] < 0) != (pcm[i] < 0)) c++;
  }
  return c / pcm.length * targetRate / 2; // ~ frequency in Hz
}

void main() {
  // 0.5 s silence, 0.5 s at 200 Hz, 0.5 s at 800 Hz, 0.3 s silence.
  final word = encodeWav(concat([
    Float32List(8000),
    _sine(200, 0.5),
    _sine(800, 0.5),
    Float32List(4800),
  ]));

  test('cuts the stretch of speech by fractions, silence trimmed first', () {
    final end = decodeWav(speechSegmentWav(word, from: 0.6, to: 0.95)!).pcm;
    expect(end.length, closeTo(0.35 * targetRate, 0.03 * targetRate));
    expect(_crossings(end), closeTo(800, 80));
    final start = decodeWav(speechSegmentWav(word, from: 0.05, to: 0.4)!).pcm;
    expect(_crossings(start), closeTo(200, 30));
  });

  test('a short stretch is widened to the minimum, staying inside the speech', () {
    final cut = decodeWav(speechSegmentWav(word, from: 0.98, to: 1.0, minMs: 300)!).pcm;
    expect(cut.length, closeTo(0.3 * targetRate, 0.01 * targetRate));
    expect(_crossings(cut), closeTo(800, 80));
  });

  test('fades both ends', () {
    final cut = decodeWav(speechSegmentWav(word, from: 0.2, to: 0.8)!).pcm;
    expect(cut.first.abs(), lessThan(0.01));
    expect(cut.last.abs(), lessThan(0.01));
  });

  test('speechBounds finds the sound without padding', () {
    final pcm = decodeWav(word).pcm;
    final b = speechBounds(pcm, targetRate)!;
    expect(b.from, closeTo(8000, 320));
    expect(b.to, closeTo(24000, 320));
    expect(speechBounds(Float32List(16000), targetRate), isNull);
  });

  test('silence, junk or an empty range gives null', () {
    expect(speechSegmentWav(encodeWav(Float32List(16000)), from: 0, to: 1), isNull);
    expect(speechSegmentWav([1, 2, 3], from: 0, to: 1), isNull);
    expect(speechSegmentWav(word, from: 0.5, to: 0.5), isNull);
  });
}
