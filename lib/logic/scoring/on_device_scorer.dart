// Scores one spoken attempt against reference recordings, on the phone.
// Runs in a background isolate (Flutter's compute) so the UI never stalls.
// No network: this replaces the remote /evaluate call for any item that has a
// reference recording (the parent's Family Voice take or a bundled speaker).

import 'dart:typed_data';

import 'package:flutter/foundation.dart' show compute;

import 'score.dart';
import 'wav.dart';

/// What the practice screen needs from one scored attempt.
class OnDeviceScore {
  const OnDeviceScore({
    required this.status,
    this.score,
    this.uncertain = false,
    this.pitch = 0,
    this.referencePitch = 0,
    this.sameVoice = false,
  });

  final ScoreStatus status;

  /// 0-100 when [status] is ok.
  final int? score;
  final bool uncertain;

  /// Median pitch of the attempt and of the references (Hz, 0 when unknown).
  final double pitch;
  final double referencePitch;

  /// The attempt sounds like the reference speaker themself (for example the
  /// parent saying the word over the child).
  final bool sameVoice;

  bool get isOk => status == ScoreStatus.ok;
}

class _Job {
  const _Job(this.attempt, this.references);
  final Uint8List attempt;
  final List<Uint8List> references;
}

OnDeviceScore _run(_Job job) {
  final refs = [
    for (final r in job.references) prepareReference(wavToPcm16k(r)),
  ].where((r) => r.feats.isNotEmpty).toList();
  if (refs.isEmpty) throw StateError('No usable reference recording.');
  final s = scoreAttempt(wavToPcm16k(job.attempt), refs);
  final voiced = refs.where((r) => r.pitch > 0).map((r) => r.pitch).toList()..sort();
  final refPitch = voiced.isEmpty ? 0.0 : voiced[voiced.length ~/ 2];
  return OnDeviceScore(
    status: s.status,
    score: s.score,
    uncertain: s.uncertain,
    pitch: s.pitch,
    referencePitch: refPitch,
    sameVoice: looksLikeSameVoice(s),
  );
}

/// Scores the [attemptWav] against one or more [referenceWavs] (WAV bytes,
/// any rate). Throws when no reference holds usable speech.
Future<OnDeviceScore> scoreOnDevice({
  required List<int> attemptWav,
  required List<List<int>> referenceWavs,
}) =>
    compute(
      _run,
      _Job(
        Uint8List.fromList(attemptWav),
        [for (final r in referenceWavs) Uint8List.fromList(r)],
      ),
      debugLabel: 'scoreOnDevice',
    );
