// On-device scoring of a child's attempt against the parent's own recordings.
// No speech-to-text runs on the child: the comparison is sound-to-sound, so
// the family's own dialect is the target and never counts as an error. No
// network, no model download: it runs on the phone in a few hundred ms.
//
// Same method and constants as the web prototype's engine (fitted on
// synthetic Tamil TTS speech):
// - absolute: the best DTW distance to the target word's references, mapped
//   linearly to 0-100 ([scoring]).
// - cohort: how much closer the attempt is to the target than to the parent's
//   OTHER recorded words. margin = (d_c - d_t) / d_c, d_c = mean of the 3
//   smallest distances to other words. Needs at least [Cohort.minWords] other
//   words; with fewer it falls back to the absolute score.

import 'dart:math' as math;
import 'dart:typed_data';

import 'dsp.dart';
import 'dtw.dart';
import 'mfcc.dart';
import 'mismatch.dart';

/// Distance at or below `good` scores 100, at or above `bad` scores 0.
const scoring = (good: 2.09, bad: 3.0);

class Cohort {
  static const k = 3;
  static const minWords = 8;

  /// Margin constants per cohort size `n` (each other word at its own best warp).
  static const bySize = [
    (n: 5, good: 0.231, bad: -0.043),
    (n: 8, good: 0.195, bad: -0.076),
    (n: 10, good: 0.188, bad: -0.093),
    (n: 14, good: 0.159, bad: -0.103),
    (n: 19, good: 0.146, bad: -0.119),
  ];
}

/// The "great" band starts here (see [band]); no "where it went wrong" at or
/// above it.
const greatScore = 75;

/// `uncertain` when the score is within this many points of the 50 pass mark.
const uncertainBand = 8;

/// looksLikeSameVoice(): best warp 1.0 and a target distance below this.
const sameVoiceMaxDistance = 1.74;

/// Less speech than this is a click or cough, not a word.
const minSeconds = 0.15;

/// Longer than this times the reference is crying, babble or chatter.
const maxLengthRatio = 3.0;

/// Vocal-tract-length warps tried on the attempt. 1 = same size as the parent;
/// 1.5 = a small child against a deep adult voice.
const warps = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5];

/// What scoring needs from one reference recording (a parent take, or an
/// approved child attempt when [extra] is true).
class Reference {
  Reference({
    required this.pcm,
    required this.feats,
    required this.duration,
    required this.pitch,
    this.extra = false,
  });

  final Float32List pcm;
  final Features feats;
  final double duration;
  final double pitch;
  final bool extra;
}

enum ScoreStatus { ok, tooShort, tooLong }

class ScoreResult {
  const ScoreResult({
    required this.status,
    required this.duration,
    required this.pitch,
    this.score,
    this.distance,
    this.absScore,
    this.margin,
    this.cohortUsed = false,
    this.cohortSize = 0,
    this.bestWarp,
    this.uncertain = false,
    this.bestRefExtra = false,
    this.mismatch,
  });

  final ScoreStatus status;

  /// 0-100 when [status] is ok.
  final int? score;

  /// Seconds of speech (silence trimmed, no padding).
  final double duration;

  /// Median pitch in Hz, 0 when unknown.
  final double pitch;
  final double? distance;
  final int? absScore;
  final double? margin;
  final bool cohortUsed;
  final int cohortSize;
  final double? bestWarp;

  /// Too close to the pass mark to trust.
  final bool uncertain;

  /// The best match was an approved child attempt, not the parent's voice.
  final bool bestRefExtra;

  /// Where in the word the attempt sounded most different (approximate),
  /// only for scores below [greatScore] when one stretch clearly stands out.
  final Mismatch? mismatch;

  bool get isOk => status == ScoreStatus.ok;
}

double _speechSeconds(Float32List pcm, int rate) =>
    durationOf(trimSilence(pcm, rate, padMs: 0), rate);

/// Pre-computes what scoring needs from one recording (16 kHz mono PCM).
Reference prepareReference(Float32List pcm,
    {int rate = targetRate, bool extra = false}) {
  final trimmed = trimSilence(pcm, rate);
  return Reference(
    pcm: trimmed,
    feats: mfcc(trimmed, rate: rate),
    duration: _speechSeconds(pcm, rate),
    pitch: medianPitch(trimmed, rate),
    extra: extra,
  );
}

int _clamp100(double s) => s.clamp(0, 100).round();

int distanceToScore(double d, {double good = 2.09, double bad = 3.0}) =>
    _clamp100(100 * (bad - d) / (bad - good));

int marginToScore(double m, {required double good, required double bad}) =>
    _clamp100(100 * (m - bad) / (good - bad));

/// Cohort constants for `n` other words: linear in between, clamped outside.
({double good, double bad}) cohortConstants(int n) {
  const t = Cohort.bySize;
  if (n <= t.first.n) return (good: t.first.good, bad: t.first.bad);
  for (var i = 1; i < t.length; i++) {
    final hi = t[i];
    if (n <= hi.n) {
      final lo = t[i - 1];
      final f = (n - lo.n) / (hi.n - lo.n);
      return (
        good: lo.good + f * (hi.good - lo.good),
        bad: lo.bad + f * (hi.bad - lo.bad),
      );
    }
  }
  return (good: t.last.good, bad: t.last.bad);
}

/// Best DTW match over every warp of the attempt and every reference.
({double distance, int warpIndex, int refIndex}) bestMatch(
    List<Features> warped, List<Reference> refs) {
  var distance = double.infinity;
  var warpIndex = 0;
  var refIndex = 0;
  for (var r = 0; r < refs.length; r++) {
    for (var w = 0; w < warped.length; w++) {
      final d = dtw(warped[w], refs[r].feats).distance;
      if (d < distance) {
        distance = d;
        warpIndex = w;
        refIndex = r;
      }
    }
  }
  return (distance: distance, warpIndex: warpIndex, refIndex: refIndex);
}

/// Mean of the k smallest values.
double meanSmallest(List<double> values, [int k = Cohort.k]) {
  final s = [...values]..sort();
  final top = s.take(k).toList();
  return top.fold<double>(0, (a, b) => a + b) / top.length;
}

/// margin = (d_c - d_t) / d_c; positive when the target is the closest word.
double cohortMargin(double targetDistance, List<double> otherWordDistances) {
  final dc = meanSmallest(otherWordDistances);
  return dc > 0 && dc.isFinite ? (dc - targetDistance) / dc : 0;
}

bool isUncertain(int score) => (score - 50).abs() <= uncertainBand;

/// Scores [attemptPcm] (16 kHz mono) against [refs] (parent takes and
/// approved attempts for this word). [cohort] is optional: the parent's
/// OTHER words, one list of references per word.
ScoreResult scoreAttempt(Float32List attemptPcm, List<Reference> refs,
    {int rate = targetRate, List<List<Reference>>? cohort}) {
  final trimmed = trimSilence(attemptPcm, rate);
  final duration = _speechSeconds(attemptPcm, rate);
  final pitch = medianPitch(trimmed, rate);
  if (duration < minSeconds) {
    return ScoreResult(status: ScoreStatus.tooShort, duration: duration, pitch: pitch);
  }
  // Against the longest reference, at least 0.5 s: a parent's quick syllable
  // must not make a child's stretched one "too long".
  final refDuration = refs.fold<double>(0.5, (m, r) => math.max(m, r.duration));
  if (duration > maxLengthRatio * refDuration) {
    return ScoreResult(status: ScoreStatus.tooLong, duration: duration, pitch: pitch);
  }
  final warped = mfccWarped(trimmed, rate: rate, warps: warps);
  final best = bestMatch(warped, refs);
  final absScore = distanceToScore(best.distance);
  final usable = (cohort ?? const <List<Reference>>[])
      .map((w) => w.where((r) => r.feats.isNotEmpty).toList())
      .where((w) => w.isNotEmpty)
      .toList();
  double? margin;
  if (usable.length >= Cohort.minWords && best.distance.isFinite) {
    final others = [
      for (final word in usable)
        [
          for (final ref in word)
            for (final f in warped) dtw(f, ref.feats).distance,
        ].reduce(math.min),
    ];
    margin = cohortMargin(best.distance, others);
  }
  final cohortUsed = margin != null;
  int score;
  if (cohortUsed) {
    final c = cohortConstants(usable.length);
    score = marginToScore(margin, good: c.good, bad: c.bad);
  } else {
    score = absScore;
  }
  return ScoreResult(
    status: ScoreStatus.ok,
    score: score,
    distance: best.distance,
    duration: duration,
    pitch: pitch,
    absScore: absScore,
    margin: margin,
    cohortUsed: cohortUsed,
    cohortSize: usable.length,
    bestWarp: warps[best.warpIndex],
    uncertain: isUncertain(score),
    bestRefExtra: refs.isNotEmpty && refs[best.refIndex].extra,
    mismatch: score < greatScore && best.distance.isFinite
        ? mismatchFor(warped[best.warpIndex], refs[best.refIndex], rate: rate)
        : null,
  );
}

/// Where [attempt] (features at its best warp) differs most from [ref]:
/// one DTW with the path, then [localiseMismatch] over the reference's
/// speech frames (its silence padding left out). Null when nothing stands
/// out.
Mismatch? mismatchFor(Features attempt, Reference ref, {int rate = targetRate}) {
  final aligned = dtwPath(attempt, ref.feats);
  if (aligned.path.isEmpty) return null;
  final m = ref.feats.length;
  final bounds = speechBounds(ref.pcm, rate);
  final hop = mfccDefaults.hop;
  final from = bounds == null ? 0 : (bounds.from / hop).floor();
  final to = bounds == null ? m : (bounds.to / hop).ceil();
  return localiseMismatch(aligned.path,
      refFrames: m, speechFrom: from.clamp(0, m), speechTo: to.clamp(0, m));
}

/// True when the attempt's pitch sounds like an adult talking over the child.
bool looksLikeParent(double attemptPitch, double parentPitch, [double factor = 1.2]) {
  if (attemptPitch == 0 || parentPitch == 0) return false;
  return attemptPitch < parentPitch * factor;
}

/// True when a scored attempt is most likely the parent's own voice: no warp
/// was needed and it is almost as close as a second parent take.
bool looksLikeSameVoice(ScoreResult r) {
  if (!r.isOk || r.bestRefExtra) return false;
  return r.bestWarp == 1 && (r.distance ?? double.infinity) < sameVoiceMaxDistance;
}

/// Feedback band for a score: great (75+), better (50-74 and above the
/// earlier best), good (50-74), cue (under 50).
String band(int score, int? previousBest) {
  if (score >= 75) return 'great';
  if (score >= 50) {
    return previousBest != null && score > previousBest ? 'better' : 'good';
  }
  return 'cue';
}
