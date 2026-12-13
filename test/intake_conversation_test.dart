import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/intake_conversation.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/ui/intake/intake_conversation_page.dart';
import 'package:vernacura/ui/intake/intake_page.dart';

http.Response _answer(Object json) => http.Response.bytes(
      utf8.encode(jsonEncode({
        'content': [
          {'type': 'text', 'text': jsonEncode(json)},
        ],
        'stop_reason': 'end_turn',
      })),
      200,
    );

Map<String, dynamic> _turn(String say,
        {List<List<String>> proposed = const [],
        String ask = '',
        bool confirm = false,
        bool done = false}) =>
    {
      'say': say,
      'proposed': [
        for (final p in proposed)
          {'id': p[0], 'value': p[1], 'confidence': p.length > 2 ? p[2] : 'high'},
      ],
      'ask_id': ask,
      'confirm': confirm,
      'done': done,
    };

/// A client that answers each request with the next reply (null = HTTP 500)
/// and records the request bodies.
ClaudeClient _client(List<Map<String, dynamic>?> replies, [List<Map>? sent]) {
  var i = 0;
  return ClaudeClient(
    apiKey: 'test',
    httpClient: MockClient((req) async {
      sent?.add(jsonDecode(req.body) as Map);
      final r = i < replies.length ? replies[i++] : null;
      return r == null ? http.Response('no', 500) : _answer(r);
    }),
  );
}

class _FakeVoice implements IntakeVoice {
  _FakeVoice(this.heard);
  final List<String> heard;
  final said = <String>[];
  @override
  final partial = ValueNotifier<String>('');
  @override
  Future<void> say(String text, {bool slow = false}) async => said.add(text);
  @override
  Future<String> listen() async => heard.isEmpty ? '' : heard.removeAt(0);
  @override
  Future<void> stop() async {}
}

void main() {
  setUp(() {
    LanguageService.setLanguage(Language.english);
    ComfortSettings.instance.autoReadAloud.value = false;
  });

  group('request', () {
    test('only visible questions; no name, no phone number', () {
      final p = buildIntakeTurnRequest(
        answers: {'who': 'child', 'age': '3', 'name': 'Kavin'},
        tamil: true,
        history: const [
          IntakeTurn(fromHelper: false, text: 'Kavin is shy, call 98765 43210'),
        ],
        reply: 'Kavin says amma and appa',
        name: 'Kavin',
      );
      final data = jsonDecode(p) as Map<String, dynamic>;
      final ids = [for (final q in data['questions_now'] as List) q['id']];
      expect(ids, contains('c_first_words'));
      expect(ids, contains('c_phrases'));
      expect(ids, isNot(contains('a_new')), reason: 'stroke branch is hidden');
      expect(ids, isNot(contains('c_age')), reason: 'age is known');
      expect(p, isNot(contains('Kavin')));
      expect(p, isNot(contains('98765')));
      expect(data['family_reply'], 'your child says amma and appa');
      expect(data['language'], 'Tamil');
      expect(data['age_years'], 3);
      expect((data['answers_so_far'] as Map).keys, ['who']);
    });

    test('sends at most the last 6 turns', () {
      final p = buildIntakeTurnRequest(
        answers: const {},
        tamil: false,
        history: [
          for (var i = 0; i < 10; i++) IntakeTurn(fromHelper: i.isEven, text: 't$i'),
        ],
        reply: 'x',
      );
      final turns = (jsonDecode(p) as Map)['recent_turns'] as List;
      expect(turns.length, historyTurns);
      expect(turns.first['text'], 't4');
    });
  });

  group('validation', () {
    final a = {'who': 'child', 'age': '3'};

    test('keeps valid proposals; drops bad id, bad value and hidden questions', () {
      final r = validateIntakeReply(
        _turn('So he says amma and appa. Did I get that right?', proposed: [
          ['c_first_words', '18to24m'],
          ['nope', 'yes'], // no such question
          ['c_phrases', 'maybe'], // not an option
          ['a_new', 'yes'], // stroke question, hidden for a child
          ['age', '5'], // hidden input, never proposed
        ]),
        answers: a,
        tamil: false,
      )!;
      expect(r.proposals.map((p) => p.id), ['c_first_words']);
    });

    test('a branch opened in the same reply counts', () {
      final r = validateIntakeReply(
        _turn('A stroke, I see.', proposed: [
          ['event', 'stroke'],
          ['who', 'adult'],
          ['a_when', 'gt1y'],
        ]),
        answers: const {},
        tamil: false,
      )!;
      expect(r.proposals.map((p) => p.id), ['who', 'event', 'a_when']);
    });

    test('low confidence is a suggestion, not an answer', () async {
      final c = IntakeConversation(
        client: _client([
          _turn('Does he join two words, like amma vaa?',
              proposed: [
                ['c_first_words', '18to24m', 'low'],
                ['c_phrases', 'notyet'],
              ],
              ask: 'c_first_words'),
        ]),
        initial: a,
        tamil: false,
      );
      expect(await c.reply('he says amma'), IntakeStep.talk);
      expect(c.answers['c_phrases'], 'notyet');
      expect(c.answers.containsKey('c_first_words'), isFalse);
      expect(c.suggested, {'c_first_words': '18to24m'});
      expect(c.askId, 'c_first_words');
    });

    test('rejects empty, too long, wrong-language or clinical lines', () {
      Object? v(String say, {bool tamil = false}) =>
          validateIntakeReply(_turn(say), answers: a, tamil: tamil);
      expect(v(''), isNull);
      expect(v('a' * (maxSayLength + 1)), isNull);
      expect(v('How old is your child?', tamil: true), isNull);
      expect(v('குழந்தைக்கு எத்தனை வயது?'), isNull);
      expect(v('This sounds like autism.'), isNull);
      expect(v('குழந்தைக்கு எத்தனை வயது?', tamil: true), isNotNull);
      expect(validateIntakeReply({'say': 'Hi'}, answers: a, tamil: false), isNull);
    });
  });

  group('conversation', () {
    test('confirm: Yes saves the answers, No drops them', () async {
      final c = IntakeConversation(
        client: _client([
          _turn('So he says amma, not two words yet. Right?',
              proposed: [
                ['c_first_words', '18to24m'],
                ['c_phrases', 'notyet'],
                ['c_understand', 'yes', 'low'],
              ],
              confirm: true),
          _turn('Thank you. How much does the family understand?', ask: 'c_family'),
          _turn('Got it.', proposed: [
            ['c_family', 'usually'],
          ], confirm: true),
          _turn('Okay, tell me again.'),
        ]),
        initial: {'who': 'child', 'age': '3'},
        tamil: false,
      );
      expect(await c.reply('he says amma appa, not two words'), IntakeStep.confirm);
      expect(c.answers.containsKey('c_phrases'), isFalse);
      expect(await c.confirm(true), IntakeStep.talk);
      expect(c.answers['c_phrases'], 'notyet');
      expect(c.answers['c_understand'], 'yes',
          reason: 'a Yes to the read-back confirms guesses too');
      expect(c.askId, 'c_family');
      expect(await c.reply('yes'), IntakeStep.confirm);
      expect(await c.confirm(false), IntakeStep.talk);
      expect(c.answers.containsKey('c_family'), isFalse);
    });

    test('an emergency answer stops the conversation', () async {
      final c = IntakeConversation(
        client: _client([
          _turn('Thank you for telling me.', proposed: [
            ['event', 'stroke'],
            ['a_new', 'yes'],
          ]),
        ]),
        initial: {'who': 'adult'},
        tamil: false,
      );
      expect(await c.reply('He had a stroke, and today his face is drooping'),
          IntakeStep.safetyStop);
      expect(c.holdFlags, ['emergency_now']);
    });

    test('recent stroke without a follow-up answer is not flagged yet', () {
      expect(holdFlagsSoFar({'who': 'adult', 'event': 'stroke', 'a_when': 'lt2w'}),
          isEmpty);
      expect(
          holdFlagsSoFar({
            'who': 'adult',
            'event': 'stroke',
            'a_when': 'lt2w',
            'a_followup': 'no',
          }),
          ['stroke_followup']);
    });

    test('a failed reply falls back with the answers so far', () async {
      final c = IntakeConversation(
        client: _client([
          _turn('Okay.', proposed: [
            ['c_first_words', 'by18m'],
          ]),
          null,
        ]),
        initial: {'who': 'child', 'age': '4'},
        tamil: false,
      );
      expect(await c.reply('early talker'), IntakeStep.talk);
      expect(await c.reply('yes'), IntakeStep.fallback);
      expect(c.answers['c_first_words'], 'by18m');
    });

    test('no key: falls back at once', () async {
      final c = IntakeConversation(
          client: ClaudeClient(apiKey: ''), initial: const {}, tamil: false);
      expect(await c.reply('my child'), IntakeStep.fallback);
    });
  });

  group('screens', () {
    Future<void> setUpView(WidgetTester tester) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.6;
      addTearDown(tester.view.reset);
    }

    testWidgets('without a key only the tap questionnaire is shown', (tester) async {
      await setUpView(tester);
      await tester.pumpWidget(MaterialApp(
        home: IntakePage(who: 'child', age: 4, client: ClaudeClient(apiKey: '')),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Talk it through (recommended)'), findsNothing);
      expect(find.text('1 of 10'), findsOneWidget);
    });

    testWidgets('helper fails mid-way: tap questionnaire continues, pre-filled',
        (tester) async {
      await setUpView(tester);
      final voice = _FakeVoice(['he started talking early', 'yes he does']);
      await tester.pumpWidget(MaterialApp(
        home: IntakePage(
          who: 'child',
          age: 4,
          fromSignUp: true,
          client: _client([
            _turn('Lovely. Does he join two words, like amma vaa?',
                proposed: [
                  ['c_first_words', 'by18m'],
                ],
                ask: 'c_phrases'),
            null, // then the helper fails
          ]),
          voice: voice,
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Talk it through (recommended)'), findsOneWidget);
      await tester.tap(find.text('Talk it through (recommended)'));
      await tester.pumpAndSettle();
      expect(voice.said.single, contains('not a doctor'));

      await tester.tap(find.text('Tap and answer'));
      await tester.pumpAndSettle();
      expect(voice.heard.length, 1, reason: 'mic listened once');
      expect(find.text('he started talking early', skipOffstage: false), findsOneWidget);
      expect(find.textContaining('Does he join two words'), findsOneWidget);
      expect(find.text('Yes, often'), findsOneWidget, reason: 'option buttons');

      await tester.tap(find.text('Tap and answer'));
      await tester.pumpAndSettle();
      // Seamless switch: question 2 (two words), first answer kept.
      expect(find.text('2 of 10'), findsOneWidget);
      expect(find.textContaining('put two words together'), findsWidgets);
      await tester.tap(find.text('Back'));
      await tester.pumpAndSettle();
      expect(find.text('1 of 10'), findsOneWidget);
      expect(find.byIcon(Icons.check_circle_rounded), findsOneWidget,
          reason: 'first words answer pre-filled');
    });

    testWidgets('tap path: confirm by voice, finish with the read-back', (tester) async {
      await setUpView(tester);
      final voice = _FakeVoice(['ok']);
      final everything = [
        ['c_first_words', '18to24m'],
        ['c_phrases', 'sometimes'],
        ['c_understand', 'yes'],
        ['c_family', 'usually'],
        ['c_strangers', 'sometimes'],
        ['c_sounds', 'few'],
        ['c_hearing', 'yes'],
        ['c_lost', 'no'],
        ['c_social', 'yes'],
      ];
      await tester.pumpWidget(MaterialApp(
        home: IntakePage(
          who: 'child',
          age: 4,
          client: _client([
            _turn('So all of this. Did I get that right?',
                proposed: everything, confirm: true),
            _turn('Thank you. One last thing, about eating.', ask: 'c_feeding'),
          ]),
          voice: voice,
        ),
      ));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Talk it through (recommended)'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Type instead'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('intake_type')), 'all of it');
      await tester.testTextInput.receiveAction(TextInputAction.send);
      await tester.pumpAndSettle();
      expect(find.text('Yes'), findsOneWidget);
      await tester.tap(find.text('Tap and answer')); // says "ok"
      await tester.pumpAndSettle();
      // Only feeding is left: tap its option.
      expect(find.textContaining('chewing'), findsWidgets);
      await tester.tap(find.text('No').last);
      await tester.pumpAndSettle();
      expect(find.text('What I understood'), findsOneWidget);
      expect(find.text('First words'), findsOneWidget);
      expect(find.text('Between 1½ and 2 years'), findsOneWidget);
      await tester.tap(find.text('Looks right, continue'));
      await tester.pumpAndSettle();
      expect(find.text('Your starting plan'), findsOneWidget);
      expect(find.text('Save and continue'), findsOneWidget);
    });
  });
}
