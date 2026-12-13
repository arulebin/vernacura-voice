import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/family_voice_storage_io.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/mismatch_hint.dart';
import 'package:vernacura/logic/scoring/mismatch.dart';
import 'package:vernacura/logic/sound_profile.dart';
import 'package:vernacura/ui/practice/mismatch_hint_card.dart';
import 'package:vernacura/ui/progress/sounds_to_work_on.dart';

const _item = PracticeItem(id: 'kid_fruit', target: 'பழம்', locale: 'ta-IN');
const _end = Mismatch(part: WordPart.end, position: 0.85, from: 0.75, to: 1, ratio: 2);

void main() {
  setUp(() => LanguageService.setLanguage(Language.english));

  group('mismatchHintFor', () {
    test('nothing for a great try or when no part stood out', () {
      expect(mismatchHintFor(_item, 80, _end), isNull);
      expect(mismatchHintFor(_item, 40, null), isNull);
      expect(mismatchHintFor(_item, 40, _end), isNotNull);
    });
  });

  group('MismatchHintCard', () {
    late Directory dir;
    late FamilyVoiceStore store;
    setUp(() async {
      dir = await Directory.systemTemp.createTemp('hint_card');
      store = FamilyVoiceStore.withStorage(FileFamilyVoiceStorage(dir));
    });
    tearDown(() async {
      if (await dir.exists()) await dir.delete(recursive: true);
    });

    Widget card() => MaterialApp(
          home: Scaffold(
            body: MismatchHintCard(
              item: _item,
              hint: describeMismatch(_item.target, _end),
              store: store,
            ),
          ),
        );

    testWidgets('shows the gentle line; no recording, no play button', (tester) async {
      await tester.pumpWidget(card());
      expect(find.textContaining('The end of the word ("…ழம்") sounded different. Tip:'),
          findsOneWidget);
      expect(find.byKey(const ValueKey('hear_part_slowly')), findsNothing);
    });

    testWidgets('with the parent\'s recording, offers to hear that part slowly', (tester) async {
      await tester.runAsync(() => store.save(_item.voiceKey, List.filled(9000, 0)));
      await tester.pumpWidget(card());
      expect(find.text('Hear that part slowly'), findsOneWidget);
    });
  });

  group('SoundsToWorkOn', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      SoundProfile.resetForTest();
    });

    testWidgets('hidden without evidence, then lists the sound with a Practise button',
        (tester) async {
      final profile = SoundProfile.of('child1');
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: SingleChildScrollView(child: SoundsToWorkOn(profile: profile))),
      ));
      await tester.runAsync(profile.load);
      await tester.pump();
      expect(find.byKey(const ValueKey('sounds_to_work_on')), findsNothing);

      await tester.runAsync(() async {
        await profile.recordTry(word: 'பழம்', score: 60, flaggedLetter: 'ழ');
        await profile.recordTry(word: 'மழை', score: 60, flaggedLetter: 'ழ');
        await profile.recordTry(word: 'மழை', score: 60, flaggedLetter: 'ழ');
      });
      await tester.pump();
      expect(find.text('Sounds to work on'), findsOneWidget);
      expect(find.byKey(const ValueKey('practise_sound_ழ')), findsOneWidget);
      expect(find.text('Practise ழ'), findsOneWidget);
      expect(find.textContaining('Curl the tongue tip up and back'), findsOneWidget);
    });
  });
}
