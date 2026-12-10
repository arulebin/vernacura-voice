// Hands-free utterance detection: wait for the child to start speaking,
// record until they stop, and judge how noisy the room is.
//
// Pure Dart (no Flutter or plugin imports) so it can be unit-tested with
// synthetic audio. The microphone side lives in utterance_recorder.dart.
// Ported from the web prototype's recorder.js (recordUtterance, measureNoise).

import 'dart:math' as math;
import 'dart:typed_data';

import 'scoring/dsp.dart' show rmsDb, targetRate;

/// Length of one analysis frame.
const int frameMs = 20;

/// Lowest onset threshold, so a near-silent room does not make breathing
/// or tiny clicks count as speech.
const double minOnsetDb = -50;

/// How far above the room noise a frame must be to count as speech.
const double onsetAboveFloorDb = 10;

/// Sound must stay above the onset level this many frames in a row (60 ms)
/// to count as speech: a click, a knock or the mic switching on is shorter.
const int minOnsetFrames = 3;

/// The noise floor is this percentile of frame levels: room noise is what
/// stays loud the whole time (a fan, a TV), so the quiet end is used and a
/// parent talking during the check does not make the room count as noisy.
const double noisePercentile = 0.3;

enum UtteranceStatus {
  /// Speech was heard; [UtteranceResult.pcm] holds it.
  ok,

  /// Nobody spoke within the wait time; [UtteranceResult.pcm] is empty.
  silence,
}

class UtteranceResult {
  final UtteranceStatus status;

  /// 16 kHz mono PCM in [-1, 1], including 200 ms of pre-roll.
  final Float32List pcm;

  /// The same audio as a 16-bit WAV file. Filled in by the recorder;
  /// null when the result comes straight from [UtteranceDetector].
  final Uint8List? wav;

  const UtteranceResult(this.status, this.pcm, {this.wav});

  UtteranceResult.silence()
    : status = UtteranceStatus.silence,
      pcm = Float32List(0),
      wav = null;

  bool get isOk => status == UtteranceStatus.ok;

  Duration get duration =>
      Duration(microseconds: pcm.length * 1000000 ~/ targetRate);

  UtteranceResult withWav(Uint8List bytes) =>
      UtteranceResult(status, pcm, wav: bytes);
}

/// The [noisePercentile] (30th percentile) of a list of frame levels in dBFS.
/// Returns -90 when there are no levels.
double noiseFloorDb(List<double> frameLevels) {
  if (frameLevels.isEmpty) return -90;
  final sorted = [...frameLevels]..sort();
  final i = math.min(
    sorted.length - 1,
    (noisePercentile * sorted.length).floor(),
  );
  return sorted[i];
}

/// Removes the mic's DC offset and slow drift (an 80 Hz one-pole high-pass).
///
/// Phone mics often start with an offset that settles over a second or so.
/// Without this, that offset reads as a loud room, and its settling looks
/// like speech the moment the mic opens. Speech is well above 80 Hz, so the
/// filter leaves it untouched. Keeps its state across chunks.
class DcBlocker {
  DcBlocker({double cutoffHz = 80, int rate = 16000})
      : _a = math.exp(-2 * math.pi * cutoffHz / rate);

  final double _a;
  double _x = 0;
  double _y = 0;
  bool _started = false;

  /// Filters [samples] in place and returns them.
  Float32List process(Float32List samples) {
    for (var i = 0; i < samples.length; i++) {
      final x = samples[i];
      if (!_started) {
        // Before the mic delivers real audio it sends exact zeros. Start from
        // the first real sample, so an offset present from the start does
        // not make a step (a click).
        if (x == 0) continue;
        _x = x;
        _started = true;
      }
      _y = _a * (_y + x - _x);
      _x = x;
      samples[i] = _y;
    }
    return samples;
  }
}

/// Onset threshold for a given noise floor: 10 dB above it, never below -50.
double onsetDbFor(double noiseFloorDb) =>
    math.max(noiseFloorDb + onsetAboveFloorDb, minOnsetDb);

/// Cuts arbitrary-sized chunks of PCM into whole 20 ms frames and reports
/// each one with its level. Leftover samples wait for the next chunk.
class FrameSplitter {
  final int frameSize;
  final void Function(Float32List frame, double db) onFrame;
  Float32List _pending;
  int _pendingN = 0;

  FrameSplitter(this.onFrame, {int sampleRate = targetRate})
    : frameSize = sampleRate * frameMs ~/ 1000,
      _pending = Float32List(sampleRate * frameMs ~/ 1000);

  void add(Float32List chunk) {
    var i = 0;
    while (i < chunk.length) {
      final take = math.min(frameSize - _pendingN, chunk.length - i);
      _pending.setRange(_pendingN, _pendingN + take, chunk, i);
      _pendingN += take;
      i += take;
      if (_pendingN == frameSize) {
        final frame = _pending;
        _pending = Float32List(frameSize);
        _pendingN = 0;
        onFrame(frame, rmsDb(frame));
      }
    }
  }
}

/// Frame-by-frame state machine for one spoken answer.
///
/// Feed it 16 kHz mono PCM with [add] as it arrives. It waits up to
/// [waitMs] for a frame at or above [onsetDb]; if none comes the result is
/// silence. After the onset it keeps recording until [endSilenceMs] of
/// frames below the threshold, or until [maxSpeechMs] of speech. The
/// [preRollMs] before the onset frame is kept so the first consonant is not
/// clipped. The trailing quiet (up to [endSilenceMs]) stays in the result.
class UtteranceDetector {
  final double noiseFloorDb;
  final int waitMs;
  final int endSilenceMs;
  final int maxSpeechMs;
  final int preRollMs;

  /// Called with the level of every frame, for a mic meter.
  final void Function(double db)? onLevel;

  late final double onsetDb = onsetDbFor(noiseFloorDb);

  late final FrameSplitter _splitter = FrameSplitter(_onFrame);
  late final int _waitFrames = (waitMs / frameMs).ceil();
  late final int _maxFrames = (maxSpeechMs / frameMs).ceil();
  late final int _silenceFrames = math.max(1, (endSilenceMs / frameMs).ceil());
  late final int _preRollFrames = (preRollMs / frameMs).round();

  final List<Float32List> _history = [];
  final List<Float32List> _captured = [];
  int _seen = 0;
  int _run = 0; // loud frames in a row while waiting for speech
  int _spoken = 0;
  int _quiet = 0;
  bool _speaking = false;
  UtteranceResult? _result;

  UtteranceDetector({
    this.noiseFloorDb = -60,
    this.waitMs = 6000,
    this.endSilenceMs = 1000,
    this.maxSpeechMs = 4000,
    this.preRollMs = 200,
    this.onLevel,
  });

  /// True once the child has started speaking.
  bool get hasOnset => _speaking;

  /// True once a result is ready; further audio is ignored.
  bool get isDone => _result != null;

  /// The result, or null while still listening.
  UtteranceResult? get result => _result;

  /// Feeds a chunk of 16 kHz mono PCM. Returns true once the result is ready.
  bool add(Float32List chunk) {
    if (_result == null) _splitter.add(chunk);
    return _result != null;
  }

  /// Ends now (the user pressed stop, or the audio stopped) with whatever
  /// was captured: ok if speech had started, otherwise silence.
  UtteranceResult finish() => _result ??= _build();

  void _onFrame(Float32List frame, double db) {
    if (_result != null) return;
    onLevel?.call(db);
    final loud = db >= onsetDb;
    if (!_speaking) {
      _seen++;
      _run = loud ? _run + 1 : 0;
      if (_run >= minOnsetFrames) {
        _speaking = true;
        _captured
          ..addAll(_history)
          ..add(frame);
        _spoken = _run;
        _history.clear();
        if (_spoken >= _maxFrames) _result = _build();
        return;
      }
      _history.add(frame);
      // Pre-roll, plus the loud frames of an onset still being confirmed.
      if (_history.length > _preRollFrames + minOnsetFrames) _history.removeAt(0);
      if (_seen >= _waitFrames) _result = _build();
      return;
    }
    _captured.add(frame);
    _spoken++;
    _quiet = loud ? 0 : _quiet + 1;
    if (_quiet >= _silenceFrames || _spoken >= _maxFrames) _result = _build();
  }

  UtteranceResult _build() {
    if (!_speaking) return UtteranceResult.silence();
    final n = _captured.fold<int>(0, (s, f) => s + f.length);
    final pcm = Float32List(n);
    var at = 0;
    for (final f in _captured) {
      pcm.setAll(at, f);
      at += f.length;
    }
    _captured.clear();
    return UtteranceResult(UtteranceStatus.ok, pcm);
  }
}

/// Decides whether the room is too loud to practise in.
///
/// A fixed limit gets stuck in a hall that is always a bit loud, so the
/// limit is relative: call [calibrate] with the noise floor measured at the
/// start of the session, then [isTooNoisy] is true only when the level is
/// more than [relativeDb] above that floor AND above [absoluteDb].
/// Before calibration only the absolute limit applies.
class NoiseGate {
  final double relativeDb;
  final double absoluteDb;

  /// Set from a "Continue anyway" button: while true, nothing is too noisy.
  bool bypass = false;

  double? _floorDb;

  NoiseGate({this.relativeDb = 12, this.absoluteDb = -35});

  /// The floor given to [calibrate], or null if not calibrated yet.
  double? get floorDb => _floorDb;

  void calibrate(double floorDb) => _floorDb = floorDb;

  bool isTooNoisy(double levelDb) {
    if (bypass) return false;
    if (levelDb <= absoluteDb) return false;
    final floor = _floorDb;
    return floor == null || levelDb > floor + relativeDb;
  }
}
