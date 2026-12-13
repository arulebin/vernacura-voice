import 'package:vernacura/logic/hands_free_rules.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('feedbackFor', () {
    test('75 or more is great: 3 stars and the word ends', () {
      final f = feedbackFor(score: 80, tryNo: 1);
      expect(f.line, FeedbackLine.great);
      expect(f.stars, 3);
      expect(f.endWord, isTrue);
    });

    test('50-74 better than the earlier best gets 2 stars, otherwise 1', () {
      expect(feedbackFor(score: 60, tryNo: 1, previousBest: 55).line, FeedbackLine.better);
      expect(feedbackFor(score: 60, tryNo: 1, previousBest: 55).stars, 2);
      expect(feedbackFor(score: 60, tryNo: 1, previousBest: 70).line, FeedbackLine.good);
      expect(feedbackFor(score: 60, tryNo: 1).endWord, isFalse);
    });

    test('under 50: listen, then slow before try 2 and first sound before try 3', () {
      final f1 = feedbackFor(score: 30, tryNo: 1);
      expect(f1.line, FeedbackLine.listen);
      expect(f1.nextMode, ModelMode.slow);
      expect(feedbackFor(score: 30, tryNo: 2).nextMode, ModelMode.firstSound);
    });

    test('the last try under 75 is "tried" and ends the word', () {
      final f = feedbackFor(score: 60, tryNo: 3);
      expect(f.line, FeedbackLine.tried);
      expect(f.endWord, isTrue);
    });

    test('an unsure low score encourages instead of correcting', () {
      expect(feedbackFor(score: 45, tryNo: 1, uncertain: true).line, FeedbackLine.good);
    });
  });

  group('stepAfterTry', () {
    final low = feedbackFor(score: 30, tryNo: 1);
    final great = feedbackFor(score: 90, tryNo: 1);

    test('no command follows the feedback', () {
      expect(stepAfterTry(feedback: low, tryNo: 1, command: null).step, TurnStep.tryAgain);
      expect(stepAfterTry(feedback: great, tryNo: 1, command: null).step, TurnStep.nextWord);
    });

    test('next, pause and correct do what they say', () {
      expect(stepAfterTry(feedback: low, tryNo: 1, command: SessionCommand.next).step, TurnStep.nextWord);
      expect(stepAfterTry(feedback: low, tryNo: 1, command: SessionCommand.pause).step, TurnStep.pause);
      expect(stepAfterTry(feedback: low, tryNo: 1, command: SessionCommand.correct).step, TurnStep.markCorrect);
    });

    test('again after the last try adds one, up to the hard limit', () {
      final last = feedbackFor(score: 60, tryNo: 3);
      final r = stepAfterTry(feedback: last, tryNo: 3, command: SessionCommand.again);
      expect(r.step, TurnStep.tryAgain);
      expect(r.maxTries, 4);
      final capped = stepAfterTry(
          feedback: last, tryNo: 5, command: SessionCommand.again, maxTries: 5);
      expect(capped.step, TurnStep.nextWord);
    });
  });

  test('silence and odd-sound limits', () {
    expect(moveOnAfterSilence(1), isFalse);
    expect(moveOnAfterSilence(2), isTrue);
    expect(endSessionAfterOddSound(1), isFalse);
    expect(endSessionAfterOddSound(2), isTrue);
  });

  group('waitForQuiet', () {
    // Runs the check with fake levels; records what was said and waited.
    Future<(NoiseCheck, int, List<Duration>)> run(List<double> levels,
        {bool Function()? alive}) async {
      var i = 0;
      var noisy = 0;
      final waits = <Duration>[];
      final r = await waitForQuiet(
        measure: () async => levels[i++],
        onNoisy: (_) async => noisy++,
        wait: (d) async => waits.add(d),
        alive: alive,
      );
      return (r, noisy, waits);
    }

    test('a quiet room goes straight on', () async {
      final (r, noisy, waits) = await run([-50]);
      expect(r, NoiseCheck.quiet);
      expect(noisy, 0);
      expect(waits, isEmpty);
    });

    test('exactly at the limit counts as quiet', () async {
      expect((await run([HandsFreeRules.noiseDb])).$1, NoiseCheck.quiet);
    });

    test('noisy, then quiet on a recheck', () async {
      final (r, noisy, waits) = await run([-20, -25, -50]);
      expect(r, NoiseCheck.quiet);
      expect(noisy, 2);
      expect(waits, [HandsFreeRules.noiseRecheck, HandsFreeRules.noiseRecheck]);
    });

    test('still noisy after every recheck pauses', () async {
      final (r, noisy, waits) = await run([-20, -20, -20, -20, -50]);
      expect(r, NoiseCheck.paused);
      expect(noisy, HandsFreeRules.noiseRechecks);
      expect(waits, hasLength(HandsFreeRules.noiseRechecks));
    });

    test('stops when the turn is cancelled', () async {
      var live = true;
      var i = 0;
      final r = await waitForQuiet(
        measure: () async => -20,
        onNoisy: (_) async {
          if (++i == 2) live = false;
        },
        wait: (_) async {},
        alive: () => live,
      );
      expect(r, NoiseCheck.cancelled);
    });

    test('uses the prototype numbers', () {
      expect(HandsFreeRules.noiseDb, -35);
      expect(HandsFreeRules.noiseMeasure, const Duration(seconds: 1));
      expect(HandsFreeRules.noiseRecheck, const Duration(seconds: 5));
      expect(HandsFreeRules.noiseRechecks, 3);
    });
  });
}
