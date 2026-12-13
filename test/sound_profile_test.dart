import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/logic/sound_profile.dart';

final _now = DateTime(2026, 12, 13, 18);

SoundEvent _flag(String l, String w, {int daysAgo = 0}) =>
    SoundEvent(l, w, _now.subtract(Duration(days: daysAgo)), flagged: true);
SoundEvent _low(String l, String w, {int daysAgo = 0}) =>
    SoundEvent(l, w, _now.subtract(Duration(days: daysAgo)), flagged: false);

void main() {
  group('pick', () {
    test('three flags across two words qualify; one word is not enough', () {
      expect(SoundProfile.pick([_flag('ழ', 'பழம்'), _flag('ழ', 'பழம்'), _flag('ழ', 'மழை')], _now),
          ['ழ']);
      expect(SoundProfile.pick([_flag('ழ', 'பழம்'), _flag('ழ', 'பழம்'), _flag('ழ', 'பழம்')], _now),
          isEmpty);
      expect(SoundProfile.pick([_flag('ழ', 'பழம்'), _flag('ழ', 'மழை')], _now), isEmpty);
    });

    test('one flag plus three low-scoring words qualifies', () {
      final events = [
        _flag('ர', 'ரயில்'),
        _low('ர', 'ரயில்'),
        _low('ர', 'கரடி'),
        _low('ர', 'மரம்'),
      ];
      expect(SoundProfile.pick(events, _now), ['ர']);
      // Low scores alone never name a sound.
      expect(SoundProfile.pick(events.skip(1).toList(), _now), isEmpty);
    });

    test('old evidence fades out of the window', () {
      final old = [
        _flag('ள', 'வாழைப்பழம்', daysAgo: 30),
        _flag('ள', 'பள்ளி', daysAgo: 30),
        _flag('ள', 'பள்ளி', daysAgo: 30),
      ];
      expect(SoundProfile.pick(old, _now), isEmpty);
      expect(SoundProfile.pick(old, _now.subtract(const Duration(days: 20))), ['ள']);
    });

    test('at most three, most evidence first', () {
      final events = [
        for (final l in ['ழ', 'ள', 'ர', 'ற'])
          for (var i = 0; i < (l == 'ற' ? 5 : 3); i++) _flag(l, 'w$i'),
        _low('ள', 'x'),
      ];
      expect(SoundProfile.pick(events, _now), ['ற', 'ள', 'ர']);
    });
  });

  group('recordTry', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      SoundProfile.resetForTest();
    });

    test('notes the flagged letter and the hard sounds of a low word, and keeps them', () async {
      final p = SoundProfile.of('child1');
      await p.recordTry(word: 'பழம்', score: 40, flaggedLetter: 'ழ', now: _now);
      // Flag + low-word letters that have a tip (ப, ழ, ம).
      expect(p.events.where((e) => e.flagged).map((e) => e.letter), ['ழ']);
      expect(p.events.where((e) => !e.flagged).map((e) => e.letter).toSet(), {'ப', 'ழ', 'ம'});
      await p.recordTry(word: 'பழம்', score: 60, flaggedLetter: 'ழ', now: _now);
      await p.recordTry(word: 'மழை', score: 70, flaggedLetter: 'ழ', now: _now);
      expect(p.soundsToWorkOn(now: _now), ['ழ']);

      // Read back from storage by a fresh instance.
      SoundProfile.resetForTest();
      final again = SoundProfile.of('child1');
      await again.load();
      expect(again.soundsToWorkOn(now: _now), ['ழ']);
      // Another child's profile is separate.
      final other = SoundProfile.of('child2');
      await other.load();
      expect(other.events, isEmpty);
    });

    test('a great try or a good try with no flag notes nothing', () async {
      final p = SoundProfile.of('child1');
      var changes = 0;
      p.changes.addListener(() => changes++);
      await p.recordTry(word: 'பழம்', score: 90, flaggedLetter: 'ழ', now: _now);
      await p.recordTry(word: 'பழம்', score: 60, now: _now);
      expect(p.events, isEmpty);
      expect(changes, 0);
    });

    test('keeps at most maxEvents', () async {
      final p = SoundProfile.of('child1');
      for (var i = 0; i < SoundProfile.maxEvents + 20; i++) {
        await p.recordTry(word: 'மழை$i', score: 60, flaggedLetter: 'ழ', now: _now);
      }
      expect(p.events.length, SoundProfile.maxEvents);
      expect(p.events.last.word, 'மழை${SoundProfile.maxEvents + 19}');
    });
  });
}
