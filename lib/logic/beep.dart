import 'dart:math' as math;
import 'dart:typed_data';

import 'scoring/wav.dart' show encodeWav;

/// The samples of a short sine tone in [-1, 1]: [hz] for [ms] milliseconds
/// at [rate] samples a second, at [volume] (0..1). The first and last
/// [fadeMs] fade in and out so the tone starts and stops without a click.
Float32List beepPcm({
  double hz = 880,
  int ms = 150,
  int rate = 16000,
  double volume = 0.5,
  int fadeMs = 10,
}) {
  final n = (rate * ms / 1000).round();
  final fade = math.min((rate * fadeMs / 1000).round(), n ~/ 2);
  final out = Float32List(n);
  for (var i = 0; i < n; i++) {
    var gain = volume;
    if (fade > 0) {
      if (i < fade) gain *= i / fade;
      if (i >= n - fade) gain *= (n - 1 - i) / fade;
    }
    out[i] = gain * math.sin(2 * math.pi * hz * i / rate);
  }
  return out;
}

/// The same tone as a 16-bit mono WAV file, ready to play. By default an
/// 880 Hz beep of 150 ms, played before each Family Voice take.
Uint8List beepWav({
  double hz = 880,
  int ms = 150,
  int rate = 16000,
  double volume = 0.5,
}) =>
    encodeWav(beepPcm(hz: hz, ms: ms, rate: rate, volume: volume), rate);
