// WAV decoding for on-device scoring: 8/16/24/32-bit PCM and 32-bit float,
// any channel count (mixed down to mono), any rate (resampled to 16 kHz).

import 'dart:typed_data';

import 'dsp.dart';

class WavFormatException implements Exception {
  WavFormatException(this.message);
  final String message;
  @override
  String toString() => 'WavFormatException: $message';
}

/// Decodes WAV bytes to mono PCM in [-1, 1] and its sample rate.
({Float32List pcm, int rate}) decodeWav(Uint8List bytes) {
  final data = ByteData.sublistView(bytes);
  String tag(int at) => String.fromCharCodes(bytes.sublist(at, at + 4));
  if (bytes.length < 12 || tag(0) != 'RIFF' || tag(8) != 'WAVE') {
    throw WavFormatException('not a RIFF/WAVE file');
  }
  int? format, channels, rate, bits;
  int? dataStart, dataLength;
  var at = 12;
  while (at + 8 <= bytes.length) {
    final id = tag(at);
    var size = data.getUint32(at + 4, Endian.little);
    final body = at + 8;
    if (id == 'fmt ') {
      format = data.getUint16(body, Endian.little);
      channels = data.getUint16(body + 2, Endian.little);
      rate = data.getUint32(body + 4, Endian.little);
      bits = data.getUint16(body + 14, Endian.little);
      if (format == 0xFFFE && size >= 26) {
        format = data.getUint16(body + 24, Endian.little); // WAVE_FORMAT_EXTENSIBLE
      }
    } else if (id == 'data') {
      // Some recorders write 0 or 0xFFFFFFFF while streaming: use what is there.
      if (size == 0 || body + size > bytes.length) size = bytes.length - body;
      dataStart = body;
      dataLength = size;
      break;
    }
    at = body + size + (size & 1);
  }
  if (format == null || channels == null || rate == null || bits == null) {
    throw WavFormatException('no fmt chunk');
  }
  if (dataStart == null || dataLength == null) throw WavFormatException('no data chunk');
  if (channels < 1) throw WavFormatException('no channels');
  final bytesPer = bits ~/ 8;
  final frameBytes = bytesPer * channels;
  final frames = dataLength ~/ frameBytes;
  final out = Float32List(frames);
  double sample(int p) {
    if (format == 3 && bits == 32) return data.getFloat32(p, Endian.little);
    if (format != 1) throw WavFormatException('unsupported format $format');
    switch (bits) {
      case 8:
        return (data.getUint8(p) - 128) / 128;
      case 16:
        return data.getInt16(p, Endian.little) / 32768;
      case 24:
        final v = data.getUint8(p) | (data.getUint8(p + 1) << 8) | (data.getInt8(p + 2) << 16);
        return v / 8388608;
      case 32:
        return data.getInt32(p, Endian.little) / 2147483648;
    }
    throw WavFormatException('unsupported bit depth $bits');
  }

  for (var i = 0; i < frames; i++) {
    var sum = 0.0;
    final p = dataStart + i * frameBytes;
    for (var c = 0; c < channels; c++) {
      sum += sample(p + c * bytesPer);
    }
    out[i] = sum / channels;
  }
  return (pcm: out, rate: rate);
}

/// WAV bytes to 16 kHz mono PCM, ready for scoring.
Float32List wavToPcm16k(Uint8List bytes) {
  final w = decodeWav(bytes);
  return w.rate == targetRate ? w.pcm : resample(w.pcm, w.rate);
}

/// 16-bit PCM mono WAV.
Uint8List encodeWav(Float32List pcm, [int rate = targetRate]) {
  final out = ByteData(44 + pcm.length * 2);
  void str(int at, String s) {
    for (var i = 0; i < 4; i++) {
      out.setUint8(at + i, s.codeUnitAt(i));
    }
  }

  str(0, 'RIFF');
  out.setUint32(4, 36 + pcm.length * 2, Endian.little);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, Endian.little);
  out.setUint16(20, 1, Endian.little);
  out.setUint16(22, 1, Endian.little);
  out.setUint32(24, rate, Endian.little);
  out.setUint32(28, rate * 2, Endian.little);
  out.setUint16(32, 2, Endian.little);
  out.setUint16(34, 16, Endian.little);
  str(36, 'data');
  out.setUint32(40, pcm.length * 2, Endian.little);
  for (var i = 0; i < pcm.length; i++) {
    final v = (pcm[i].clamp(-1.0, 1.0) * 32767).round();
    out.setInt16(44 + i * 2, v, Endian.little);
  }
  return out.buffer.asUint8List();
}

/// The first [ms] milliseconds of speech in [wavBytes], as a 16 kHz mono
/// WAV: leading silence is cut the way the scorer trims a reference, and
/// the end fades out over 10 ms so it does not click. Null when the
/// recording holds no speech or cannot be read.
Uint8List? firstSpeechWav(List<int> wavBytes, {int ms = 300}) {
  try {
    final pcm = wavToPcm16k(Uint8List.fromList(wavBytes));
    final speech = trimSilence(pcm, targetRate, padMs: 0);
    if (speech.isEmpty || ms <= 0) return null;
    final n = (targetRate * ms / 1000).round().clamp(1, speech.length);
    final out = Float32List.fromList(Float32List.sublistView(speech, 0, n));
    final fade = (targetRate * 0.01).round().clamp(0, n);
    for (var i = 0; i < fade; i++) {
      out[n - 1 - i] *= i / fade;
    }
    return encodeWav(out);
  } on Object {
    return null;
  }
}

/// A stretch of the speech in [wavBytes], as a 16 kHz mono WAV: [from] and
/// [to] are fractions (0..1) of the speech with silence trimmed the way
/// the scorer trims it, so they line up with a [Mismatch]'s positions.
/// Widened evenly to at least [minMs] (when the speech is that long), with
/// 10 ms fades at both ends so it does not click. Null when the recording
/// holds no speech, cannot be read, or the range is empty.
Uint8List? speechSegmentWav(List<int> wavBytes,
    {required double from, required double to, int minMs = 300}) {
  try {
    final pcm = wavToPcm16k(Uint8List.fromList(wavBytes));
    final speech = trimSilence(pcm, targetRate, padMs: 0);
    if (speech.isEmpty || !(to > from)) return null;
    final len = speech.length;
    var a = (from.clamp(0.0, 1.0) * len).round();
    var b = (to.clamp(0.0, 1.0) * len).round();
    final want = (targetRate * minMs / 1000).round().clamp(0, len);
    if (b - a < want) {
      final grow = want - (b - a);
      a -= grow ~/ 2;
      b += grow - grow ~/ 2;
      if (a < 0) {
        b -= a;
        a = 0;
      }
      if (b > len) {
        a -= b - len;
        b = len;
      }
      a = a.clamp(0, len);
    }
    if (b <= a) return null;
    final out = Float32List.fromList(Float32List.sublistView(speech, a, b));
    final n = out.length;
    final fade = (targetRate * 0.01).round().clamp(0, n ~/ 2);
    for (var i = 0; i < fade; i++) {
      out[i] *= i / fade;
      out[n - 1 - i] *= i / fade;
    }
    return encodeWav(out);
  } on Object {
    return null;
  }
}
