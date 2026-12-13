// Scores one spoken attempt against reference recordings, on the phone.
// Runs in a background isolate (Flutter's compute) so the UI never stalls.
// No network: this replaces the remote /evaluate call for any item that has a
// reference recording (the parent's Family Voice take or a bundled speaker).

import 'dart:typed_data';

import 'package:flutter/foundation.dart' show compute;

import 'mismatch.dart';
import 'score.dart';

export 'mismatch.dart' show Mismatch, WordPart;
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
    this.absScore,
    this.cohortSize = 0,
    this.cohortUsed = false,
    this.mismatch,
  });

  final ScoreStatus status;

  /// The target-only score (closeness to the word's own recordings), and
  /// how many other words it was also compared with. With enough other
  /// words ([Cohort.minWords]) [score] is the cohort score instead.
  final int? absScore;
  final int cohortSize;
  final bool cohortUsed;

  /// 0-100 when [status] is ok.
  final int? score;
  final bool uncertain;

  /// Median pitch of the attempt and of the references (Hz, 0 when unknown).
  final double pitch;
  final double referencePitch;

  /// The attempt sounds like the reference speaker themself (for example the
  /// parent saying the word over the child).
  final bool sameVoice;

  /// Approximately where in the word the attempt sounded most different
  /// from the best-matching reference: only when [score] is below
  /// [greatScore] and one stretch clearly stands out. Positions are
  /// fractions of the reference's speech, so they apply to any take of the
  /// same word.
  final Mismatch? mismatch;

  bool get isOk => status == ScoreStatus.ok;
}

class _Job {
  const _Job(this.attempt, this.references, this.cohort, [this.extras = const []]);
  final Uint8List attempt;
  final List<Uint8List> references;

  /// Child tries the parent marked correct for this word.
  final List<Uint8List> extras;

  /// The parent's OTHER words: one list of takes per word.
  final List<List<Uint8List>> cohort;
}

OnDeviceScore _run(_Job job) {
  final refs = [
    for (final r in job.references) prepareReference(wavToPcm16k(r)),
  ].where((r) => r.feats.isNotEmpty).toList();
  if (refs.isEmpty) throw StateError('No usable reference recording.');
  // Pitch from the parent's takes only, before the extras join.
  final voiced = refs.where((r) => r.pitch > 0).map((r) => r.pitch).toList()..sort();
  final refPitch = voiced.isEmpty ? 0.0 : voiced[voiced.length ~/ 2];
  refs.addAll([
    for (final e in job.extras) prepareReference(wavToPcm16k(e), extra: true),
  ].where((r) => r.feats.isNotEmpty));
  final cohort = [
    for (final word in job.cohort)
      [for (final t in word) prepareReference(wavToPcm16k(t))],
  ];
  final s = scoreAttempt(wavToPcm16k(job.attempt), refs, cohort: cohort);
  return OnDeviceScore(
    status: s.status,
    score: s.score,
    uncertain: s.uncertain,
    pitch: s.pitch,
    referencePitch: refPitch,
    sameVoice: looksLikeSameVoice(s),
    absScore: s.absScore,
    cohortSize: s.cohortSize,
    cohortUsed: s.cohortUsed,
    mismatch: s.mismatch,
  );
}

/// Scores the [attemptWav] against one or more [referenceWavs] (WAV bytes,
/// any rate). Throws when no reference holds usable speech.
///
/// [cohortWavs] are the parent's recordings of OTHER words (one list of
/// takes per word). With at least [Cohort.minWords] of them the score says
/// how much closer the attempt is to the target than to those words, so an
/// unrelated word scores low even when it is said in the same voice.
///
/// [extraWavs] are child tries the parent marked correct for this word:
/// scored against too, but never used for [OnDeviceScore.referencePitch]
/// or the same-voice check.
Future<OnDeviceScore> scoreOnDevice({
  required List<int> attemptWav,
  required List<List<int>> referenceWavs,
  List<List<List<int>>> cohortWavs = const [],
  List<List<int>> extraWavs = const [],
}) =>
    compute(
      _run,
      _Job(
        Uint8List.fromList(attemptWav),
        [for (final r in referenceWavs) Uint8List.fromList(r)],
        [
          for (final word in cohortWavs)
            [for (final t in word) Uint8List.fromList(t)],
        ],
        [for (final e in extraWavs) Uint8List.fromList(e)],
      ),
      debugLabel: 'scoreOnDevice',
    );
