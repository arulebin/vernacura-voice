import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/family_voice_storage_io.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/sound_practice.dart';
import 'package:vernacura/logic/word_suggestions.dart';
import 'package:vernacura/ui/practice/sound_practice_page.dart';

http.Response _answer(Map<String, dynamic> json) => http.Response.bytes(
      utf8.encode(jsonEncode({
        'type': 'message',
        'role': 'assistant',
        'stop_reason': 'end_turn',
        'content': [
          {'type': 'text', 'text': jsonEncode(json)},
        ],
      })),
      200,
      headers: {'content-type': 'application/json'},
    );

void main() {
  group('validateSuggestedWords', () {
    test('keeps Tamil words with the letter, 1-3 syllables, new, no duplicates', () {
      final out = validateSuggestedWords({
        'words': [
          'மழை', // ok
          'கோழி', // ok
          'மழை', // duplicate
          'பழம்', // already in the app
          'palam', // Latin
          'வாழைப் பழம்', // two words
          'பால்', // no ழ
          'தமிழ்நாட்டுக்காரர்', // too long
          42, // not text
          ' கிழங்கு ', // ok, trimmed
        ],
      }, letter: 'ழ', existing: {'பழம்'});
      expect(out, ['மழை', 'கோழி', 'கிழங்கு']);
    });

    test('a real answer for ழ passes whole', () {
      const live = ['பழம்', 'குழந்தை', 'தோழி', 'கிழங்கு', 'குழல்'];
      expect(
          validateSuggestedWords({'words': live},
              letter: 'ழ', existing: SoundPractice.catalogTargets()),
          live);
    });

    test('bad shapes give nothing; never more than five', () {
      expect(validateSuggestedWords(null, letter: 'ழ'), isEmpty);
      expect(validateSuggestedWords({'words': 'மழை'}, letter: 'ழ'), isEmpty);
      final many = validateSuggestedWords({
        'words': ['மழை', 'கோழி', 'கிழங்கு', 'தாழை', 'ஊழி', 'வாழை', 'கூழ்'],
      }, letter: 'ழ');
      expect(many.length, 5);
    });
  });

  group('suggestWordsFor', () {
    test('sends the letter with a JSON schema and returns checked words', () async {
      late Map<String, dynamic> body;
      final client = ClaudeClient(
        apiKey: 'test-key-not-real',
        httpClient: MockClient((req) async {
          body = jsonDecode(req.body) as Map<String, dynamic>;
          return _answer({
            'words': ['மழை', 'பழம்', 'கோழி'],
          });
        }),
      );
      final out = await suggestWordsFor(client, 'ழ', existing: {'பழம்'});
      expect(out, ['மழை', 'கோழி']);
      expect(body['output_config']['format']['type'], 'json_schema');
      expect((body['messages'] as List).first['content'], contains('"ழ"'));
      expect((body['messages'] as List).first['content'], contains('பழம்'));
    });

    test('no key: nothing is sent', () async {
      var calls = 0;
      final client = ClaudeClient(
        apiKey: '',
        httpClient: MockClient((_) async {
          calls++;
          return http.Response('', 500);
        }),
      );
      expect(await suggestWordsFor(client, 'ழ'), isEmpty);
      expect(calls, 0);
    });
  });

  group('SoundPractice', () {
    test('custom keys hold the word and read back', () {
      final item = SoundPractice.customItem('மழை');
      expect(item.voiceKey, startsWith('custom_'));
      expect(item.voiceKey, endsWith('_ta'));
      expect(item.voiceKey, matches(RegExp(r'^[a-z0-9_]+$')));
      expect(SoundPractice.customWordFromKey(item.voiceKey), 'மழை');
      expect(SoundPractice.customWordFromKey('kid_cat_ta'), isNull);
      expect(SoundPractice.customWordFromKey('custom_65_66_ta'), isNull);
    });

    test('catalog targets include the picture words', () {
      expect(SoundPractice.catalogTargets(), contains('யானை'));
    });
  });

  group('SoundPracticePage', () {
    late Directory dir;
    late FamilyVoiceStore store;
    setUp(() async {
      LanguageService.setLanguage(Language.english);
      dir = await Directory.systemTemp.createTemp('sound_practice');
      store = FamilyVoiceStore.withStorage(FileFamilyVoiceStorage(dir));
    });
    tearDown(() async {
      if (await dir.exists()) await dir.delete(recursive: true);
    });

    Widget page(ClaudeClient client, {void Function(List<dynamic>)? onStart}) => MaterialApp(
          home: SoundPracticePage(letter: 'ழ', store: store, client: client, onStart: onStart),
        );

    testWidgets('no key: no suggest button; the tip is shown', (tester) async {
      await tester.pumpWidget(page(ClaudeClient(apiKey: '')));
      expect(find.textContaining('Curl the tongue tip up and back'), findsOneWidget);
      expect(find.byKey(const ValueKey('suggest_words')), findsNothing);
      expect(find.byKey(const ValueKey('start_sound_drill')), findsNothing);
    });

    testWidgets('a recorded word with the sound starts the drill', (tester) async {
      final key = SoundPractice.customItem('மழை').voiceKey;
      await tester.runAsync(() => store.save(key, List.filled(9000, 0)));
      List<dynamic>? started;
      await tester.pumpWidget(page(ClaudeClient(apiKey: ''), onStart: (i) => started = i));
      expect(find.text('மழை'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('start_sound_drill')));
      expect(started, hasLength(1));
    });

    testWidgets('with a key and few words: suggests once and lists the words', (tester) async {
      var calls = 0;
      final client = ClaudeClient(
        apiKey: 'test-key-not-real',
        httpClient: MockClient((_) async {
          calls++;
          return _answer({
            'words': ['கிழங்கு', 'தாழை', 'மழை', 'palam'],
          });
        }),
      );
      await tester.pumpWidget(page(client));
      await tester.tap(find.byKey(const ValueKey('suggest_words')));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pump();
      expect(calls, 1);
      expect(find.byKey(const ValueKey('idea_கிழங்கு')), findsOneWidget);
      expect(find.byKey(const ValueKey('idea_தாழை')), findsOneWidget);
      // Already a picture word in the app, and not Tamil: dropped.
      expect(find.byKey(const ValueKey('idea_மழை')), findsNothing);
      expect(find.text('palam'), findsNothing);
      // The button is gone: one request per visit.
      expect(find.byKey(const ValueKey('suggest_words')), findsNothing);
    });
  });
}
