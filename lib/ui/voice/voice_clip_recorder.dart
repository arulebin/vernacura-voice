import 'dart:async';
import 'dart:io' show File;

import 'package:vernacura/data/models/voice_message.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';

/// How a clip is encoded. Compressed audio first so a full minute fits in
/// one Firestore document; WAV only as a last resort, with a shorter limit.
class VoiceFormat {
  const VoiceFormat._(
    this.encoder,
    this.bitRate,
    this.extension,
    this.worstBytesPerSecond,
    this.headerBytes,
  );

  static const sampleRate = 16000;

  /// AAC-LC at 32 kbit/s, mono, 16 kHz: about 240 KB a minute.
  static const aac = VoiceFormat._(AudioEncoder.aacLc, 32000, 'm4a', 8000, 0);

  /// Opus at 32 kbit/s (web browsers without AAC recording).
  static const opus = VoiceFormat._(AudioEncoder.opus, 32000, 'ogg', 8000, 0);

  /// 16-bit PCM WAV at 16 kHz: 32 KB a second, so only about 24 s fits.
  static const wav = VoiceFormat._(AudioEncoder.wav, 256000, 'wav', 32000, 44);

  /// Tried in this order.
  static const preferred = [aac, opus, wav];

  final AudioEncoder encoder;
  final int bitRate;
  final String extension;

  /// Size budget per second. For compressed formats this is twice the
  /// requested bit rate, because some encoders (browsers in particular)
  /// do not hold to it.
  final int worstBytesPerSecond;
  final int headerBytes;

  /// The longest recording in this format that fits one document.
  Duration get maxDuration =>
      VoiceLimits.maxDurationFor(worstBytesPerSecond, headerBytes: headerBytes);

  RecordConfig get config => RecordConfig(
        encoder: encoder,
        bitRate: bitRate,
        sampleRate: sampleRate,
        numChannels: 1,
        autoGain: true,
        noiseSuppress: true,
      );

  /// The first of [preferred] the platform can record, or null.
  static Future<VoiceFormat?> choose(
    Future<bool> Function(AudioEncoder encoder) isSupported,
  ) async {
    for (final f in preferred) {
      try {
        if (await isSupported(f.encoder)) return f;
      } catch (_) {/* try the next one */}
    }
    return null;
  }

  @override
  String toString() => 'VoiceFormat(${encoder.name})';
}

/// When a recording ends by itself.
class StopPolicy {
  const StopPolicy({
    required this.maxDuration,
    this.stopOnSilence = true,
    this.minBeforeSilenceStop = VoiceLimits.minBeforeSilenceStop,
    this.endSilence = VoiceLimits.endSilence,
  });

  final Duration maxDuration;
  final bool stopOnSilence;
  final Duration minBeforeSilenceStop;
  final Duration endSilence;

  /// Input louder than this (dBFS) counts as speech.
  static const speechDbfs = -40.0;

  static bool isSpeech(double dbfs) => dbfs.isFinite && dbfs > speechDbfs;

  /// [quietFor] is the time since speech was last heard, or null when no
  /// speech has been heard yet (then silence never ends the clip, so a
  /// phone that reports no levels does not cut the parent off).
  bool shouldStop({required Duration elapsed, Duration? quietFor}) {
    if (elapsed >= maxDuration) return true;
    if (!stopOnSilence || quietFor == null) return false;
    return elapsed >= minBeforeSilenceStop && quietFor >= endSilence;
  }
}

/// "0:07", "1:00".
String formatClock(Duration d) {
  final s = d.isNegative ? 0 : d.inSeconds;
  return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
}

/// A finished recording.
class RecordedClip {
  RecordedClip({required this.bytes, required this.mimeType, required this.duration});
  final Uint8List bytes;
  final String mimeType;
  final Duration duration;
}

enum RecorderProblem { none, noPermission, unsupported, failed, empty, tooLarge }

/// Records one voice clip with the `record` package, enforcing the
/// format, the time limit and (optionally) the end-of-speech rule.
class VoiceClipRecorder {
  VoiceClipRecorder({this.stopOnSilence = true});

  final bool stopOnSilence;
  final AudioRecorder _rec = AudioRecorder();

  /// Time recorded so far.
  final elapsed = ValueNotifier<Duration>(Duration.zero);

  /// 0–1 input level for a meter.
  final level = ValueNotifier<double>(0);

  RecorderProblem problem = RecorderProblem.none;
  VoiceFormat? _format;
  Duration get maxDuration => _format?.maxDuration ?? VoiceLimits.maxDuration;

  final _watch = Stopwatch();
  Timer? _tick;
  StreamSubscription<Amplitude>? _amp;
  Duration? _lastSpeech;
  Completer<RecordedClip?>? _done;
  bool _disposed = false;

  bool get isRecording => _done != null && !_done!.isCompleted;

  /// Starts recording. Returns false (see [problem]) when it cannot.
  Future<bool> start() async {
    if (isRecording) return true;
    problem = RecorderProblem.none;
    try {
      if (!await _rec.hasPermission()) {
        problem = RecorderProblem.noPermission;
        return false;
      }
      final format = await VoiceFormat.choose(_rec.isEncoderSupported);
      if (format == null) {
        problem = RecorderProblem.unsupported;
        return false;
      }
      _format = format;
      final path = kIsWeb
          ? ''
          : '${(await getTemporaryDirectory()).path}/voice_${DateTime.now().millisecondsSinceEpoch}.${format.extension}';
      await _rec.start(format.config, path: path);
    } catch (e) {
      debugPrint('Voice clip start failed: $e');
      problem = RecorderProblem.failed;
      return false;
    }
    final policy = StopPolicy(maxDuration: maxDuration, stopOnSilence: stopOnSilence);
    _done = Completer<RecordedClip?>();
    _lastSpeech = null;
    elapsed.value = Duration.zero;
    _watch
      ..reset()
      ..start();
    _amp = _rec.onAmplitudeChanged(const Duration(milliseconds: 150)).listen((a) {
      level.value = ((a.current + 50) / 50).clamp(0.0, 1.0);
      if (StopPolicy.isSpeech(a.current)) _lastSpeech = _watch.elapsed;
    }, onError: (_) {});
    _tick = Timer.periodic(const Duration(milliseconds: 200), (_) {
      final now = _watch.elapsed;
      elapsed.value = now;
      final last = _lastSpeech;
      if (policy.shouldStop(elapsed: now, quietFor: last == null ? null : now - last)) {
        stop();
      }
    });
    return true;
  }

  /// Completes with the clip when recording ends, by [stop] or by itself.
  Future<RecordedClip?> get finished => _done?.future ?? Future.value(null);

  /// Stops and returns the clip (null on failure, see [problem]).
  Future<RecordedClip?> stop() async {
    final done = _done;
    if (done == null) return null;
    if (done.isCompleted) return done.future;
    _tick?.cancel();
    _tick = null;
    await _amp?.cancel();
    _amp = null;
    _watch.stop();
    final duration = _watch.elapsed;
    level.value = 0;
    RecordedClip? clip;
    try {
      final path = await _rec.stop();
      final bytes = await _readAndDelete(path);
      if (bytes == null || bytes.isEmpty) {
        problem = RecorderProblem.empty;
      } else if (!VoiceLimits.audioFits(bytes.length)) {
        problem = RecorderProblem.tooLarge;
      } else {
        clip = RecordedClip(
          bytes: bytes,
          mimeType: VoiceAudio.sniffMimeType(bytes,
              fallback: _format == VoiceFormat.wav ? 'audio/wav' : 'audio/mp4'),
          duration: duration > maxDuration ? maxDuration : duration,
        );
      }
    } catch (e) {
      debugPrint('Voice clip stop failed: $e');
      problem = RecorderProblem.failed;
    }
    if (!done.isCompleted) done.complete(clip);
    return clip;
  }

  /// Stops without keeping anything.
  Future<void> cancel() async {
    if (isRecording) await stop();
  }

  static Future<Uint8List?> _readAndDelete(String? path) async {
    if (path == null || path.isEmpty) return null;
    if (kIsWeb) {
      // On the web the recorder returns a blob: URL.
      final res = await http.get(Uri.parse(path));
      return res.statusCode == 200 ? res.bodyBytes : null;
    }
    final file = File(path);
    final bytes = await file.readAsBytes();
    try {
      await file.delete();
    } catch (_) {}
    return bytes;
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    _tick?.cancel();
    await _amp?.cancel();
    try {
      if (await _rec.isRecording()) await _rec.stop();
    } catch (_) {}
    if (_done != null && !_done!.isCompleted) _done!.complete(null);
    try {
      await _rec.dispose();
    } catch (_) {}
    elapsed.dispose();
    level.dispose();
  }
}
