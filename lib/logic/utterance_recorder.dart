import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:record/record.dart';

import 'scoring/wav.dart' show encodeWav;
import 'utterance_detector.dart';

/// Why a recording could not be made.
enum UtteranceErrorKind {
  /// The microphone permission was refused.
  permissionDenied,

  /// Another recording or noise check is already running.
  busy,

  /// The microphone could not be started.
  startFailed,

  /// Audio stopped arriving or the stream failed part way through
  /// (device unplugged, phone call, the OS took the mic).
  micLost,

  /// The safety timeout passed before any speech was captured.
  timeout,

  /// [UtteranceRecorder.dispose] was called.
  disposed,
}

class UtteranceRecorderException implements Exception {
  final UtteranceErrorKind kind;
  final String message;
  final Object? cause;

  const UtteranceRecorderException(this.kind, this.message, [this.cause]);

  @override
  String toString() =>
      'UtteranceRecorderException($kind): $message'
      '${cause == null ? '' : ' ($cause)'}';
}

/// Hands-free recorder: streams 16 kHz PCM from the mic into an
/// [UtteranceDetector], so recording starts when the child speaks and ends
/// when they stop. Only one recording or noise check runs at a time.
class UtteranceRecorder {
  static const _config = RecordConfig(
    encoder: AudioEncoder.pcm16bits,
    sampleRate: 16000,
    numChannels: 1,
    autoGain: false,
    echoCancel: false,
    noiseSuppress: true,
  );

  /// If no audio arrives for this long while recording, the mic is lost.
  static const _stallLimit = Duration(seconds: 2);

  final AudioRecorder _rec;
  final _levels = StreamController<double>.broadcast();
  final _levelsDb = StreamController<double>.broadcast();

  _Job? _job;
  bool _disposed = false;
  double? _lastNoiseDb;

  UtteranceRecorder({AudioRecorder? recorder})
    : _rec = recorder ?? AudioRecorder();

  /// Mic level 0..1 (about every 60 ms while listening), for a meter.
  Stream<double> get levels => _levels.stream;

  /// The same level in dBFS, for [NoiseGate.isTooNoisy].
  Stream<double> get levelsDb => _levelsDb.stream;

  /// The last result of [measureNoise], or null.
  double? get lastNoiseDb => _lastNoiseDb;

  /// True while a recording or noise check is running.
  bool get isBusy => _job != null;

  /// Asks for (or checks) the microphone permission. Never throws.
  Future<bool> hasPermission() async {
    try {
      return await _rec.hasPermission();
    } catch (e) {
      debugPrint('Mic permission check failed: $e');
      return false;
    }
  }

  /// Listens for one spoken answer.
  ///
  /// Waits up to [waitMs] for speech, then records until [endSilenceMs] of
  /// quiet or [maxSpeechMs] of speech. Onset is 10 dB above [noiseFloorDb]
  /// (default: the last [measureNoise] result, else -60 dBFS).
  /// Returns ok with PCM and WAV, or silence if nobody spoke.
  ///
  /// Throws [UtteranceRecorderException] for permission denied, busy,
  /// mic lost, timeout or dispose.
  Future<UtteranceResult> recordUtterance({
    double? noiseFloorDb,
    int waitMs = 6000,
    int endSilenceMs = 1000,
    int maxSpeechMs = 4000,
  }) async {
    final detector = UtteranceDetector(
      noiseFloorDb: noiseFloorDb ?? _lastNoiseDb ?? -60,
      waitMs: waitMs,
      endSilenceMs: endSilenceMs,
      maxSpeechMs: maxSpeechMs,
      onLevel: _meter(),
    );
    final result = await _run<UtteranceResult>(
      safety: Duration(milliseconds: waitMs + maxSpeechMs + 3000),
      onChunk: (pcm, job) {
        if (detector.add(pcm)) job.complete(detector.result!);
      },
      onStop: (job) => job.complete(detector.finish()),
      onTimeout: (job) {
        // Audio has been flowing too slowly to reach a natural end. Keep any
        // speech already heard; otherwise report the timeout.
        if (detector.hasOnset) {
          job.complete(detector.finish());
        } else {
          job.fail(
            const UtteranceRecorderException(
              UtteranceErrorKind.timeout,
              'No result before the safety timeout',
            ),
          );
        }
      },
    );
    return result.isOk ? result.withWav(encodeWav(result.pcm)) : result;
  }

  /// Listens to the room for [d] and returns its noise floor in dBFS
  /// (the 30th percentile of 20 ms frame levels). The value is also kept
  /// as the default floor for [recordUtterance].
  Future<double> measureNoise({Duration d = const Duration(seconds: 1)}) async {
    final levels = <double>[];
    final need = math.max(1, (d.inMilliseconds / frameMs).ceil());
    final meter = _meter();
    final splitter = FrameSplitter((_, db) {
      levels.add(db);
      meter(db);
    });
    void end(_Job<double> job) {
      if (levels.isEmpty) {
        job.fail(
          const UtteranceRecorderException(
            UtteranceErrorKind.micLost,
            'No audio arrived during the noise check',
          ),
        );
      } else {
        job.complete(noiseFloorDb(levels));
      }
    }

    final db = await _run<double>(
      safety: d + const Duration(seconds: 3),
      onChunk: (pcm, job) {
        splitter.add(pcm);
        if (levels.length >= need) end(job);
      },
      onStop: end,
      onTimeout: end,
    );
    _lastNoiseDb = db;
    return db;
  }

  /// Ends the recording or noise check in progress now. A recording that
  /// had started returns what was captured; otherwise it returns silence.
  void stop() => _job?.stop();

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    final job = _job;
    if (job != null) {
      job.fail(
        const UtteranceRecorderException(
          UtteranceErrorKind.disposed,
          'Recorder was disposed',
        ),
      );
      await job.done;
    }
    try {
      await _rec.dispose();
    } catch (_) {}
    await _levels.close();
    await _levelsDb.close();
  }

  /// Reports the loudest frame level about every 60 ms.
  void Function(double db) _meter() {
    var peak = -120.0;
    var frames = 0;
    return (db) {
      if (db > peak) peak = db;
      if (++frames < 3) return;
      if (!_levelsDb.isClosed) _levelsDb.add(peak);
      if (!_levels.isClosed) _levels.add(((peak + 50) / 50).clamp(0.0, 1.0));
      peak = -120.0;
      frames = 0;
    };
  }

  /// Opens the mic stream and drives one job until it completes, fails,
  /// stalls or times out. Always closes the stream afterwards.
  Future<T> _run<T>({
    required Duration safety,
    required void Function(Float32List pcm, _Job<T> job) onChunk,
    required void Function(_Job<T> job) onStop,
    required void Function(_Job<T> job) onTimeout,
  }) async {
    if (_disposed) {
      throw const UtteranceRecorderException(
        UtteranceErrorKind.disposed,
        'Recorder was disposed',
      );
    }
    if (_job != null) {
      throw const UtteranceRecorderException(
        UtteranceErrorKind.busy,
        'A recording is already in progress',
      );
    }
    final job = _Job<T>(onStop);
    _job = job;
    StreamSubscription<Uint8List>? sub;
    Timer? safetyTimer;
    Timer? stallTimer;
    void armStall() {
      stallTimer?.cancel();
      stallTimer = Timer(_stallLimit, () {
        job.fail(
          const UtteranceRecorderException(
            UtteranceErrorKind.micLost,
            'Audio stopped arriving from the mic',
          ),
        );
      });
    }

    try {
      bool allowed;
      try {
        allowed = await _rec.hasPermission();
      } catch (e) {
        throw UtteranceRecorderException(
          UtteranceErrorKind.permissionDenied,
          'Could not check the microphone permission',
          e,
        );
      }
      if (!allowed) {
        throw const UtteranceRecorderException(
          UtteranceErrorKind.permissionDenied,
          'Microphone permission denied',
        );
      }
      // Disposed or stopped while waiting for the permission answer.
      if (job.isCompleted) return await job.future;

      final Stream<Uint8List> stream;
      try {
        stream = await _rec.startStream(_config);
      } catch (e) {
        throw UtteranceRecorderException(
          UtteranceErrorKind.startFailed,
          'Could not start the microphone',
          e,
        );
      }

      final pcm = _Pcm16Decoder();
      sub = stream.listen(
        (bytes) {
          if (job.isCompleted) return;
          armStall();
          try {
            onChunk(pcm.convert(bytes), job);
          } catch (e) {
            job.fail(
              UtteranceRecorderException(
                UtteranceErrorKind.micLost,
                'Audio could not be processed',
                e,
              ),
            );
          }
        },
        onError: (Object e) => job.fail(
          UtteranceRecorderException(
            UtteranceErrorKind.micLost,
            'The microphone stream failed',
            e,
          ),
        ),
        onDone: () => job.fail(
          const UtteranceRecorderException(
            UtteranceErrorKind.micLost,
            'The microphone stream ended early',
          ),
        ),
      );
      armStall();
      safetyTimer = Timer(safety, () {
        if (!job.isCompleted) onTimeout(job);
      });
      return await job.future;
    } on UtteranceRecorderException catch (e) {
      job.fail(e);
      rethrow;
    } finally {
      safetyTimer?.cancel();
      stallTimer?.cancel();
      // Cancel first so stopping the recorder is not mistaken for mic loss.
      await sub?.cancel();
      try {
        await _rec.stop();
      } catch (e) {
        debugPrint('Recorder stop failed: $e');
      }
      if (identical(_job, job)) _job = null;
      job.markDone();
    }
  }
}

/// One recording or noise check: completes exactly once.
class _Job<T> {
  final void Function(_Job<T> job) _onStop;
  final _completer = Completer<T>();
  final _done = Completer<void>();

  _Job(this._onStop);

  Future<T> get future => _completer.future;
  bool get isCompleted => _completer.isCompleted;

  /// Completes when the mic has been released after this job.
  Future<void> get done => _done.future;

  void complete(T value) {
    if (!_completer.isCompleted) _completer.complete(value);
  }

  void fail(Object error) {
    if (!_completer.isCompleted) _completer.completeError(error);
  }

  void stop() {
    if (!_completer.isCompleted) _onStop(this);
  }

  void markDone() {
    if (!_done.isCompleted) _done.complete();
  }
}

/// Little-endian 16-bit PCM bytes to Float32 samples. Keeps an odd trailing
/// byte for the next chunk, since chunks can split a sample.
class _Pcm16Decoder {
  int? _carry;
  final _dc = DcBlocker();

  /// The first 100 ms after the mic opens are dropped: many phones click as
  /// the mic switches on, and that click must not count as speech.
  int _warmup = 1600;

  Float32List convert(Uint8List bytes) {
    final total = bytes.length + (_carry == null ? 0 : 1);
    final n = total ~/ 2;
    final out = Float32List(n);
    var src = 0;
    var i = 0;
    if (_carry != null && n > 0) {
      out[0] = _toSample(_carry!, bytes[0]);
      src = 1;
      i = 1;
      _carry = null;
    }
    for (; i < n; i++, src += 2) {
      out[i] = _toSample(bytes[src], bytes[src + 1]);
    }
    if (src < bytes.length) _carry = bytes[src];
    var from = 0;
    if (_warmup > 0) {
      from = math.min(_warmup, out.length);
      _warmup -= from;
      out.fillRange(0, from, 0);
    }
    if (from < out.length) _dc.process(Float32List.sublistView(out, from));
    return out;
  }

  static double _toSample(int lo, int hi) {
    var v = lo | (hi << 8);
    if (v >= 0x8000) v -= 0x10000;
    return v / 32768.0;
  }
}
