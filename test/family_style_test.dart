import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_style.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/ui/practice/family_style_card.dart';

/// A valid answer: Madurai-style lines, one per key.
Map<String, String> _goodLines({bool withName = false}) => {
      'great': withName ? 'சூப்பர் {name}! நல்லா சொல்லிட்டியே!' : 'சூப்பர் டா கண்ணு! நல்லா சொல்லிட்டியே!',
      'better': 'முன்னவிட நல்லா வந்துச்சு! இன்னொருக்கா சொல்லு.',
      'good': 'நல்லா சொன்னியே! இன்னொருக்கா சொல்லு.',
      'listen': 'இங்க பாரு செல்லம், நல்லா கேளு.',
      'tried': 'நல்லா ட்ரை பண்ணியே கண்ணு!',
      'moveOn': 'பரவால்ல டா, அடுத்தது பாப்போமா?',
      'okay': 'பரவால்ல கண்ணு.',
      'stopToday': 'இன்னைக்கு இது போதும் செல்லம். சூப்பரா பண்ண!',
      'childSpeak': 'பாப்பா சொல்லட்டும்.',
    };

http.Response _answer(Map<String, String> lines, {String stop = 'end_turn'}) =>
    http.Response.bytes(
      utf8.encode(jsonEncode({
        'content': [
          {'type': 'thinking', 'thinking': '', 'signature': 's'},
          {'type': 'text', 'text': jsonEncode(lines)},
        ],
        'stop_reason': stop,
      })),
      200,
    );

void main() {
  group('validateStyleLines', () {
    test('accepts a full, short, Tamil answer', () {
      expect(validateStyleLines(_goodLines(), allowName: false), _goodLines());
    });

    test('rejects the whole answer when one key is missing or empty', () {
      final missing = _goodLines()..remove('okay');
      expect(validateStyleLines(missing, allowName: false), isNull);
      final empty = _goodLines()..['okay'] = '  ';
      expect(validateStyleLines(empty, allowName: false), isNull);
      final notString = <String, dynamic>{..._goodLines(), 'okay': 3};
      expect(validateStyleLines(notString, allowName: false), isNull);
    });

    test('rejects long lines, digits, English and scores', () {
      String tooLong = 'நல்லா' * 20;
      for (final bad in [
        tooLong,
        '100 மார்க்! சூப்பர்!',
        'சூப்பர்! ௧௦௦',
        'Super! You said it well!',
        'உன் score நல்லா இருக்கு',
      ]) {
        expect(validateStyleLines({..._goodLines(), 'great': bad}, allowName: false),
            isNull,
            reason: bad);
      }
    });

    test('rejects medical claims', () {
      for (final bad in ['இது சிகிச்சை மாதிரி!', 'டாக்டர் சொன்ன மாதிரி சொல்லு']) {
        expect(validateStyleLines({..._goodLines(), 'good': bad}, allowName: false),
            isNull,
            reason: bad);
      }
    });

    test('{name} only when a pet name was given; no other placeholders', () {
      final named = _goodLines(withName: true);
      expect(validateStyleLines(named, allowName: true), named);
      expect(validateStyleLines(named, allowName: false), isNull);
      expect(
          validateStyleLines({..._goodLines(), 'okay': 'பரவால்ல {child}'},
              allowName: true),
          isNull);
    });
  });

  group('prompt', () {
    test('keeps the phrases and place, lists every key', () {
      final p = buildFamilyStylePrompt(
        phrases: ['என்ன செல்லம், சாப்டியா?', 'இங்க வா டா கண்ணு'],
        place: 'Madurai',
      );
      expect(p, contains('என்ன செல்லம், சாப்டியா?'));
      expect(p, contains('Madurai'));
      for (final k in FamilyStyle.defaults.keys) {
        expect(p, contains('$k: '));
      }
      expect(p, contains('Do not use any name'));
    });

    test('sends no pet name, phone number or email', () {
      final p = buildFamilyStylePrompt(
        phrases: [
          'Kavin kutty, saptiya?',
          'அப்பா நம்பர் 98765 43210 கூப்பிடு',
          'mail me at amma@example.com',
        ],
        place: 'Madurai',
        petName: 'Kavin',
      );
      expect(p.toLowerCase(), isNot(contains('kavin')));
      expect(p, isNot(contains('98765')));
      expect(p, isNot(contains('43210')));
      expect(p, isNot(contains('@')));
      expect(p, contains('{name} kutty'));
      expect(p, contains('placeholder {name}'));
    });

    test('schema requires every key and nothing else', () {
      final s = familyStyleSchema();
      expect(s['required'], FamilyStyle.defaults.keys.toList());
      expect(s['additionalProperties'], false);
    });
  });

  group('FamilyStyle store', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      LanguageService.setLanguage(Language.tamil);
    });
    tearDown(() => LanguageService.setLanguage(Language.english));

    test('usual lines until the family makes their own', () async {
      final style = FamilyStyle.forTest();
      await style.load();
      expect(style.active, isFalse);
      expect(style.lineFor('good', 'நல்லா சொன்ன!'), 'நல்லா சொன்ன!');
      expect(style.say('listen'), 'கேளு.');
    });

    test('custom lines are used in Tamil, with the pet name filled in',
        () async {
      final style = FamilyStyle.forTest();
      await style.load();
      await style.saveInputs(
          phrases: ['இங்க வா டா கண்ணு', 'சாப்டியா?'], petName: 'Kavin', place: '');
      await style.useLines(_goodLines(withName: true));
      expect(style.say('great'), 'சூப்பர் Kavin! நல்லா சொல்லிட்டியே!');
      LanguageService.setLanguage(Language.english);
      expect(style.say('great'), 'Super! You said it well!');
    });

    test('survives a restart; back to the usual lines clears it', () async {
      final style = FamilyStyle.forTest();
      await style.load();
      await style.saveInputs(
          phrases: ['இங்க வா டா கண்ணு', 'சாப்டியா?'], petName: 'Kavin', place: 'Madurai');
      await style.useLines({..._goodLines(), 'okay': '  '});

      final again = FamilyStyle.forTest();
      await again.load();
      expect(again.active, isTrue);
      expect(again.phrases, ['இங்க வா டா கண்ணு', 'சாப்டியா?']);
      expect(again.petName, 'Kavin');
      expect(again.place, 'Madurai');
      expect(again.lineFor('good', 'x'), _goodLines()['good']);
      // An emptied line keeps the usual wording.
      expect(again.say('okay'), 'பரவாயில்ல.');

      await again.clearLines();
      final third = FamilyStyle.forTest();
      await third.load();
      expect(third.active, isFalse);
    });

    test('fillName drops the placeholder neatly without a pet name', () {
      expect(FamilyStyle.fillName('சூப்பர் {name}! நல்லா!', ''), 'சூப்பர்! நல்லா!');
      expect(FamilyStyle.fillName('{name}, கேளு.', ''), 'கேளு.');
      expect(FamilyStyle.fillName('சூப்பர் {name}!', 'செல்லம்'), 'சூப்பர் செல்லம்!');
    });
  });

  group('generateFamilyStyle', () {
    test('returns validated lines from the helper', () async {
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((req) async {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['system'], familyStyleSystemPrompt);
          expect(body['messages'][0]['content'], isNot(contains('Kavin')));
          return _answer(_goodLines(withName: true));
        }),
      );
      final lines = await generateFamilyStyle(client,
          phrases: ['Kavin kutty vaa', 'சாப்டியா?'], petName: 'Kavin');
      expect(lines, _goodLines(withName: true));
    });

    test('null when the answer fails the checks, or there is no key', () async {
      final bad = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient(
            (_) async => _answer({..._goodLines(), 'great': 'Super! 100%'})),
      );
      expect(await generateFamilyStyle(bad, phrases: ['a', 'b']), isNull);
      final none = ClaudeClient(apiKey: '');
      expect(await generateFamilyStyle(none, phrases: ['a', 'b']), isNull);
    });
  });

  group('FamilyStyleCard', () {
    setUp(() => SharedPreferences.setMockInitialValues({}));

    Future<void> pump(WidgetTester tester, FamilyStyle style, ClaudeClient client) =>
        tester.pumpWidget(MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: FamilyStyleCard(style: style, client: client),
            ),
          ),
        ));

    testWidgets('without a key: explains, and the button is off',
        (tester) async {
      await pump(tester, FamilyStyle.forTest(), ClaudeClient(apiKey: ''));
      await tester.pumpAndSettle();
      expect(find.text('How we talk at home'), findsOneWidget);
      expect(find.textContaining('Needs the online helper'), findsOneWidget);
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_0')).last, 'இங்க வா');
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_1')).last, 'சாப்டியா?');
      await tester.pump();
      await tester.ensureVisible(find.byKey(const ValueKey('fs_make')));
      await tester.tap(find.byKey(const ValueKey('fs_make')));
      await tester.pump();
      expect(find.byKey(const ValueKey('fs_use')), findsNothing);
    });

    testWidgets('makes lines, previews them, and uses them', (tester) async {
      final style = FamilyStyle.forTest();
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async => _answer(_goodLines())),
      );
      await pump(tester, style, client);
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_0')).last, 'இங்க வா டா கண்ணு');
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_1')).last, 'சாப்டியா?');
      await tester.pump();
      await tester.ensureVisible(find.byKey(const ValueKey('fs_make')));
      await tester.tap(find.byKey(const ValueKey('fs_make')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('fs_line_great')), findsOneWidget);
      await tester.enterText(
          find.byKey(const ValueKey('fs_line_okay')).last, 'சரி சரி கண்ணு.');
      await tester.ensureVisible(find.byKey(const ValueKey('fs_use')));
      await tester.tap(find.byKey(const ValueKey('fs_use')));
      await tester.pumpAndSettle();

      expect(style.active, isTrue);
      expect(style.lines.value['okay'], 'சரி சரி கண்ணு.');
      expect(style.lines.value['good'], _goodLines()['good']);
      expect(find.byKey(const ValueKey('fs_active')), findsOneWidget);
      expect(style.phrases, ['இங்க வா டா கண்ணு', 'சாப்டியா?']);
    });

    testWidgets('a failed answer keeps the usual lines and says so',
        (tester) async {
      final style = FamilyStyle.forTest();
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async => _answer(_goodLines(), stop: 'refusal')),
      );
      await pump(tester, style, client);
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_0')).last, 'இங்க வா');
      await tester.enterText(find.byKey(const ValueKey('fs_phrase_1')).last, 'சாப்டியா?');
      await tester.pump();
      await tester.ensureVisible(find.byKey(const ValueKey('fs_make')));
      await tester.tap(find.byKey(const ValueKey('fs_make')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('fs_failed')), findsOneWidget);
      expect(style.active, isFalse);
    });
  });
}
