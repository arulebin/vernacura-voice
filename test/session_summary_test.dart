import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:vernacura/data/models/practice_record.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/session_summary.dart';
import 'package:vernacura/ui/practice/therapist_summary_card.dart';

const List<SummaryItem> _items = [
  (target: 'பூனை', bestScore: 82, tries: 2),
  (target: 'தண்ணீர்', bestScore: 41, tries: 3),
];

Map<String, dynamic> _good() => {
      'english': {
        'wentWell': 'Said "பூனை" clearly on the second try.',
        'hard': '"தண்ணீர்" was hard; three tries.',
        'nextTime': 'Start with "தண்ணீர்" slowly, one sound at a time.',
      },
      'tamil': {
        'wentWell': 'இரண்டாவது முறை பூனை நன்றாகச் சொன்னான்.',
        'hard': 'தண்ணீர் கொஞ்சம் கடினமாக இருந்தது.',
        'nextTime': 'அடுத்த முறை தண்ணீர் மெதுவாகச் சொல்லிப் பழகலாம்.',
      },
    };

http.Response _answer(Object json, {String stop = 'end_turn'}) =>
    http.Response.bytes(
      utf8.encode(jsonEncode({
        'content': [
          {'type': 'thinking', 'thinking': '', 'signature': 's'},
          {'type': 'text', 'text': jsonEncode(json)},
        ],
        'stop_reason': stop,
      })),
      200,
    );

void main() {
  group('summary prompt', () {
    test('has the exercise, each word with best score and tries, and the note',
        () {
      final p = buildSessionSummaryPrompt(
        condition: 'Child speech delay',
        exercise: 'Words',
        items: _items,
        note: 'இன்று சோர்வு',
      );
      expect(p, contains('Child speech delay'));
      expect(p, contains('Words'));
      expect(p, contains('பூனை: best 82, tries 2'));
      expect(p, contains('தண்ணீர்: best 41, tries 3'));
      expect(p, contains('இன்று சோர்வு'));
    });

    test('drops phone numbers and emails from the note', () {
      final p = buildSessionSummaryPrompt(
        condition: 'Child speech delay',
        exercise: 'Words',
        items: _items,
        note: 'call me on +91 98765 43210 or amma@example.com, tired today',
      );
      expect(p, isNot(contains('98765')));
      expect(p, isNot(contains('@')));
      expect(p, contains('tired today'));
    });

    test('says when there is no note', () {
      final p = buildSessionSummaryPrompt(
          condition: 'c', exercise: 'e', items: _items);
      expect(p, contains('no note'));
    });
  });

  group('validateSessionSummary', () {
    test('accepts three English and three Tamil lines, in order', () {
      final s = validateSessionSummary(_good())!;
      expect(s.english, hasLength(3));
      expect(s.tamil, hasLength(3));
      expect(s.english.first, startsWith('Said'));
      expect(s.englishText.split('\n'), hasLength(3));
    });

    test('rejects missing lines, English in the Tamil part, diagnosis words',
        () {
      final missing = _good();
      (missing['tamil'] as Map).remove('hard');
      expect(validateSessionSummary(missing), isNull);

      final english = _good();
      (english['tamil'] as Map)['hard'] = 'Water was hard.';
      expect(validateSessionSummary(english), isNull);

      final clinical = _good();
      (clinical['english'] as Map)['hard'] = 'Signs of a speech disorder.';
      expect(validateSessionSummary(clinical), isNull);
    });
  });

  group('writeSessionSummary', () {
    test('sends the schema and returns the checked summary', () async {
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((req) async {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['output_config']['format']['schema'], sessionSummarySchema());
          return _answer(_good());
        }),
      );
      final s = await writeSessionSummary(client,
          condition: 'c', exercise: 'e', items: _items);
      expect(s, isNotNull);
      expect(s!.tamil.last, contains('தண்ணீர்'));
    });

    test('null on refusal, bad answer, or no key', () async {
      final refusal = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async => _answer(_good(), stop: 'refusal')),
      );
      expect(
          await writeSessionSummary(refusal,
              condition: 'c', exercise: 'e', items: _items),
          isNull);
      final bad = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async => _answer({'english': 'hi'})),
      );
      expect(
          await writeSessionSummary(bad, condition: 'c', exercise: 'e', items: _items),
          isNull);
      expect(
          await writeSessionSummary(ClaudeClient(apiKey: ''),
              condition: 'c', exercise: 'e', items: _items),
          isNull);
    });
  });

  group('SessionRecord summary field', () {
    final at = DateTime(2026, 12, 13, 10);

    test('old documents (no summary) still load', () {
      final r = SessionRecord.fromMap('s1', {
        'kind': 'words',
        'title': 'Words',
        'itemCount': 3,
        'averageScore': 70,
        'minutes': 4,
        'assisted': false,
        'note': null,
        'createdAt': Timestamp.fromDate(at),
      });
      expect(r.summary, isNull);
      expect(r.summaryTamil, isNull);
    });

    test('round-trips; no summary keys are written when there is none', () {
      final plain = SessionRecord(
        kind: 'words',
        title: 'Words',
        itemCount: 3,
        averageScore: 70,
        minutes: 4,
        assisted: false,
        createdAt: at,
      );
      expect(plain.toMap().containsKey('summary'), isFalse);
      final withS = plain.withSummary(
          summary: 'a\nb\nc', summaryTamil: 'அ\nஆ\nஇ', note: 'tired');
      final back = SessionRecord.fromMap('s1', withS.toMap());
      expect(back.summary, 'a\nb\nc');
      expect(back.summaryTamil, 'அ\nஆ\nஇ');
      expect(back.note, 'tired');
      expect(back.averageScore, 70);
    });
  });

  group('TherapistSummaryCard', () {
    Future<void> pump(WidgetTester tester, ClaudeClient client,
            Future<bool> Function(SessionSummary) onSave) =>
        tester.pumpWidget(MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: TherapistSummaryCard(
                condition: 'Child speech delay',
                exercise: 'Words',
                items: () => _items,
                note: () => '',
                onSave: onSave,
                client: client,
              ),
            ),
          ),
        ));

    testWidgets('without a key: explains, nothing to tap', (tester) async {
      await pump(tester, ClaudeClient(apiKey: ''), (_) async => true);
      expect(find.byKey(const ValueKey('summary_unavailable')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('summary_write')));
      await tester.pump();
      expect(find.byKey(const ValueKey('summary_en')), findsNothing);
    });

    testWidgets('writes, lets the parent edit, and saves', (tester) async {
      SessionSummary? saved;
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async => _answer(_good())),
      );
      await pump(tester, client, (s) async {
        saved = s;
        return true;
      });
      await tester.tap(find.byKey(const ValueKey('summary_write')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('summary_en')).last,
          'Went well.\nHard words.\nTry slowly.');
      await tester.ensureVisible(find.byKey(const ValueKey('summary_save')));
      await tester.tap(find.byKey(const ValueKey('summary_save')));
      await tester.pumpAndSettle();
      expect(saved!.english, ['Went well.', 'Hard words.', 'Try slowly.']);
      expect(saved!.tamil, hasLength(3));
      expect(find.byKey(const ValueKey('summary_saved')), findsOneWidget);
    });

    testWidgets('discard goes back; a failure says so', (tester) async {
      var ok = true;
      final client = ClaudeClient(
        apiKey: 'test-key',
        httpClient: MockClient((_) async =>
            ok ? _answer(_good()) : http.Response('busy', 529)),
      );
      await pump(tester, client, (_) async => true);
      await tester.tap(find.byKey(const ValueKey('summary_write')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('summary_discard')));
      await tester.tap(find.byKey(const ValueKey('summary_discard')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('summary_en')), findsNothing);

      ok = false;
      await tester.tap(find.byKey(const ValueKey('summary_write')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('summary_failed')), findsOneWidget);
    });
  });
}
