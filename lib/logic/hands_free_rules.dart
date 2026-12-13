// The rules of a hands-free practice turn: what the child hears after a try,
// how many tries a word gets, which cue comes before the next try, and what a
// spoken command from the parent does. Pure Dart so it is unit-tested; the
// practice screen does the speaking, playing and listening.
//
// Same rules as the web prototype's session runner:
// - 75+ is great: 3 stars, next word.
// - 50-74: try again (2 stars when better than this word's earlier best).
// - under 50: "listen", then a cue before the next try: the word slowed down
//   before try 2, the first sound then the word before try 3.
// - after the last try under 75: "you tried well", next word.
// - near the 50 line the score is unsure, so never a corrective cue.
// - silence: the word plays again without using a try; a second silence
//   moves on kindly.
// - an odd sound (a cough, or crying far longer than the word): skip the
//   word; the second one in a session ends it warmly.
// - a noisy room: wait and check again a few times, then pause.

import 'scoring/score.dart' show band;

class HandsFreeRules {
  static const maxTries = 3;

  /// "Again" can add tries, but never beyond this.
  static const hardMaxTries = 5;

  /// The mic opens this long after the model recording finishes.
  static const micDelay = Duration(milliseconds: 300);

  /// The parent's command window after each feedback.
  static const commandWindow = Duration(seconds: 4);

  /// How long "Undo" stays up after the parent says "correct".
  static const undoWindow = Duration(seconds: 5);

  /// The result stays on screen at least this long before the next try or
  /// word starts, even when the command window ends early (no recogniser,
  /// or it gave up at once). Otherwise the child sees it for a blink.
  static const feedbackHold = Duration(milliseconds: 2500);

  /// Before each try the room is measured for [noiseMeasure]; above
  /// [noiseDb] dBFS the child hears a kind line and the room is checked
  /// again every [noiseRecheck], up to [noiseRechecks] times, then the
  /// session pauses.
  static const noiseDb = -35.0;
  static const noiseMeasure = Duration(seconds: 1);
  static const noiseRecheck = Duration(seconds: 5);
  static const noiseRechecks = 3;

  /// Played as the first-sound cue: this much of the model's speech, then
  /// a pause, then the whole word.
  static const firstSoundMs = 300;
  static const firstSoundPause = Duration(milliseconds: 400);

  /// Pitch check: an attempt below the parent's pitch times this sounds
  /// like a grown-up talking over the child.
  static const parentPitchFactor = 1.2;

  static const silencesToMoveOn = 2;
  static const oddSoundsToEnd = 2;
  static const overlapsToMoveOn = 3;
}

/// How the model is played before a try.
enum ModelMode {
  /// The whole word at normal speed.
  full,

  /// The whole word slowed to 0.8x (before try 2 after a low score).
  slow,

  /// The first sound, a short pause, then the word (before try 3).
  firstSound,
}

/// What the child hears after a scored try.
enum FeedbackLine { great, better, good, listen, tried }

class TryFeedback {
  const TryFeedback({
    required this.line,
    required this.stars,
    required this.endWord,
    required this.nextMode,
  });

  final FeedbackLine line;

  /// 1-3 stars for the child; never a number.
  final int stars;

  /// The word is finished (great, or the last try).
  final bool endWord;

  /// How to play the model before the next try, when there is one.
  final ModelMode nextMode;
}

/// Feedback for try number [tryNo] (1-based) that scored [score].
TryFeedback feedbackFor({
  required int score,
  required int tryNo,
  bool uncertain = false,
  int? previousBest,
  int maxTries = HandsFreeRules.maxTries,
}) {
  var b = band(score, previousBest);
  // Unsure near the pass mark: encourage, never correct.
  if (uncertain && b == 'cue') b = 'good';
  if (b == 'great') {
    return const TryFeedback(
        line: FeedbackLine.great, stars: 3, endWord: true, nextMode: ModelMode.full);
  }
  if (tryNo >= maxTries) {
    return const TryFeedback(
        line: FeedbackLine.tried, stars: 1, endWord: true, nextMode: ModelMode.full);
  }
  if (b == 'better') {
    return const TryFeedback(
        line: FeedbackLine.better, stars: 2, endWord: false, nextMode: ModelMode.full);
  }
  if (b == 'good') {
    return const TryFeedback(
        line: FeedbackLine.good, stars: 1, endWord: false, nextMode: ModelMode.full);
  }
  return TryFeedback(
    line: FeedbackLine.listen,
    stars: 1,
    endWord: false,
    nextMode: tryNo + 1 == 2 ? ModelMode.slow : ModelMode.firstSound,
  );
}

/// What the parent can say in the command window.
enum SessionCommand { next, again, correct, pause }

/// What happens next for this word.
enum TurnStep {
  /// Play the model (in the given mode) and listen for another try.
  tryAgain,

  /// Move to the next word.
  nextWord,

  /// Stop and wait for the parent.
  pause,

  /// The parent said "correct": count it as 100 and move on (Undo offered).
  markCorrect,
}

/// The step after a scored try, given the parent's command (or none).
/// Returns the step and the try limit for this word (which "again" can raise).
({TurnStep step, int maxTries}) stepAfterTry({
  required TryFeedback feedback,
  required int tryNo,
  required SessionCommand? command,
  int maxTries = HandsFreeRules.maxTries,
}) {
  switch (command) {
    case SessionCommand.pause:
      return (step: TurnStep.pause, maxTries: maxTries);
    case SessionCommand.next:
      return (step: TurnStep.nextWord, maxTries: maxTries);
    case SessionCommand.correct:
      return (step: TurnStep.markCorrect, maxTries: maxTries);
    case SessionCommand.again:
      final limit = tryNo >= maxTries
          ? (tryNo + 1).clamp(1, HandsFreeRules.hardMaxTries)
          : maxTries;
      return (step: tryNo >= limit ? TurnStep.nextWord : TurnStep.tryAgain, maxTries: limit);
    case null:
      return (
        step: feedback.endWord ? TurnStep.nextWord : TurnStep.tryAgain,
        maxTries: maxTries,
      );
  }
}

/// After silence (no voice in the wait): replay without using a try, and
/// move on after [HandsFreeRules.silencesToMoveOn] in a row.
bool moveOnAfterSilence(int silencesInARow) =>
    silencesInARow >= HandsFreeRules.silencesToMoveOn;

/// After an odd sound: the word is skipped; the session ends after
/// [HandsFreeRules.oddSoundsToEnd] in one session.
bool endSessionAfterOddSound(int oddSoundsInSession) =>
    oddSoundsInSession >= HandsFreeRules.oddSoundsToEnd;

/// The result of [waitForQuiet].
enum NoiseCheck { quiet, paused, cancelled }

/// The noise check before a try: measure the room; while it is louder than
/// [HandsFreeRules.noiseDb], call [onNoisy] (say the kind line), [wait] and
/// measure again, up to [HandsFreeRules.noiseRechecks] times. Still loud
/// after that: paused. [alive] false at any point: cancelled.
Future<NoiseCheck> waitForQuiet({
  required Future<double> Function() measure,
  required Future<void> Function(double db) onNoisy,
  required Future<void> Function(Duration d) wait,
  bool Function()? alive,
}) async {
  bool live() => alive == null || alive();
  var db = await measure();
  if (!live()) return NoiseCheck.cancelled;
  if (!(db > HandsFreeRules.noiseDb)) return NoiseCheck.quiet;
  for (var i = 0; i < HandsFreeRules.noiseRechecks; i++) {
    await onNoisy(db);
    if (!live()) return NoiseCheck.cancelled;
    await wait(HandsFreeRules.noiseRecheck);
    if (!live()) return NoiseCheck.cancelled;
    db = await measure();
    if (!live()) return NoiseCheck.cancelled;
    if (!(db > HandsFreeRules.noiseDb)) return NoiseCheck.quiet;
  }
  return NoiseCheck.paused;
}
