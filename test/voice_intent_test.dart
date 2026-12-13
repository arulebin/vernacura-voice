import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:vernacura/data/learning/packs/condition_packs.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:vernacura/logic/voice_intent.dart';
import 'package:vernacura/logic/voice_navigation.dart';
import 'package:vernacura/ui/home/voice_nav_button.dart' show findPracticeItems;

/// A client whose online answer is [intent] (or a failure / a delay).
({ClaudeClient client, List<Map<String, dynamic>> sent}) _fake(
  String? intent, {
  int status = 200,
  Duration delay = Duration.zero,
}) {
  final sent = <Map<String, dynamic>>[];
  final client = ClaudeClient(
    apiKey: 'test-key-not-real',
    httpClient: MockClient((req) async {
      sent.add(jsonDecode(req.body) as Map<String, dynamic>);
      if (delay > Duration.zero) await Future<void>.delayed(delay);
      return http.Response.bytes(
        utf8.encode(jsonEncode({
          'type': 'message',
          'role': 'assistant',
          'stop_reason': 'end_turn',
          'content': [
            {'type': 'text', 'text': jsonEncode({'intent': intent})},
          ],
        })),
        status,
        headers: {'content-type': 'application/json'},
      );
    }),
  );
  return (client: client, sent: sent);
}

void main() {
  const session = sessionCommands;
  const yesNo = yesNoCommands;

  group('keyword vocabulary', () {
    test('Tamil', () {
      expect(matchCommand('அடுத்தது', session), VoiceCommand.next);
      expect(matchCommand('அடுத்ததுக்கு போ', session), VoiceCommand.next);
      expect(matchCommand('மறுபடி', session), VoiceCommand.again);
      expect(matchCommand('இன்னொரு தடவ கேளு', session), VoiceCommand.again);
      expect(matchCommand('போதும் இன்னைக்கு', session), VoiceCommand.pause);
      expect(matchCommand('இன்னைக்கு போதும்', session), VoiceCommand.pause);
      expect(matchCommand('நிறுத்து', session), VoiceCommand.pause);
      expect(matchCommand('ஆமா', yesNo), VoiceCommand.yes);
      expect(matchCommand('சரி', yesNo), VoiceCommand.yes);
      expect(matchCommand('வேண்டாம்', yesNo), VoiceCommand.no);
      expect(matchCommand('இல்ல', yesNo), VoiceCommand.no);
    });

    test('English', () {
      expect(matchCommand('skip', session), VoiceCommand.next);
      expect(matchCommand('repeat', session), VoiceCommand.again);
      expect(matchCommand('once more', session), VoiceCommand.again);
      expect(matchCommand('enough', session), VoiceCommand.pause);
      expect(matchCommand('stop', session), VoiceCommand.pause);
      expect(matchCommand('yes', yesNo), VoiceCommand.yes);
      expect(matchCommand('OK', yesNo), VoiceCommand.yes);
      expect(matchCommand('no', yesNo), VoiceCommand.no);
    });

    test('Tanglish', () {
      expect(matchCommand('aduthu', session), VoiceCommand.next);
      expect(matchCommand('marupadi', session), VoiceCommand.again);
      expect(matchCommand('podhum', session), VoiceCommand.pause);
      expect(matchCommand('haan', yesNo), VoiceCommand.yes);
      expect(matchCommand('aama', yesNo), VoiceCommand.yes);
      expect(matchCommand('vendam', yesNo), VoiceCommand.no);
      expect(matchCommand('illa', yesNo), VoiceCommand.no);
    });

    test('new phrases are stored normalised and do not overlap commands', () {
      for (final e in voiceLexicon.entries) {
        for (final p in e.value) {
          expect(normaliseCommandText(p), p, reason: p);
          expect(matchCommand(p), e.key, reason: p);
        }
      }
    });
  });

  group('understand: keyword path', () {
    test('a keyword answers at once, with no online call', () async {
      final f = _fake('next_word');
      final r = VoiceIntentResolver(client: () => f.client);
      expect(await r.understandCommand('இன்னொரு தடவ கேளு', session),
          VoiceCommand.again);
      expect(await r.understandCommand('போதும் இன்னைக்கு', session),
          VoiceCommand.pause);
      expect(await r.understandCommand('அடுத்ததுக்கு போ', session),
          VoiceCommand.next);
      expect(f.sent, isEmpty);
      expect(r.onlineCalls, 0);
    });

    test('no key: keyword result only', () async {
      final r = VoiceIntentResolver(client: () => ClaudeClient(apiKey: ''));
      expect(await r.understandCommand('let us hear that one once again please',
          session), isNull);
      expect(await r.understandCommand('next', session), VoiceCommand.next);
    });
  });

  group('understand: online fallback', () {
    test('a free sentence is mapped to one allowed intent', () async {
      final f = _fake('repeat_same_word_again');
      final r = VoiceIntentResolver(client: () => f.client);
      expect(
        await r.understandCommand('can she hear that one more time', session),
        VoiceCommand.again,
      );
      expect(f.sent, hasLength(1));
      // Only the sentence and the intent names are sent.
      final user = f.sent.single['messages'][0]['content'] as String;
      expect(user, contains('can she hear that one more time'));
      expect(user, contains('next_word'));
      // "correct" is never left to the helper.
      expect(user, isNot(contains('mark_child_answer_correct')));
      final schema = f.sent.single['output_config']['format']['schema'];
      expect(schema['properties']['intent']['enum'], contains('none'));
      expect(f.sent.single['output_config']['effort'], 'low');
    });

    test('the same sentence is asked once', () async {
      final f = _fake('next_word');
      final r = VoiceIntentResolver(client: () => f.client);
      await r.understandCommand('lets go to the following one', session);
      await r.understandCommand('lets go to the following one', session);
      expect(f.sent, hasLength(1));
    });

    test('"none", an unknown id or a disallowed id gives null', () async {
      for (final answer in ['none', 'delete_everything', 'yes']) {
        final f = _fake(answer);
        final r = VoiceIntentResolver(client: () => f.client);
        expect(await r.understandCommand('the dog is very cute', session), isNull,
            reason: answer);
      }
    });

    test('HTTP failure gives null', () async {
      final f = _fake('next_word', status: 500);
      final r = VoiceIntentResolver(client: () => f.client);
      expect(await r.understandCommand('go on to the following one', session),
          isNull);
    });

    test('a slow helper times out to null', () async {
      final f = _fake('next_word', delay: const Duration(milliseconds: 300));
      final r = VoiceIntentResolver(
          client: () => f.client, timeout: const Duration(milliseconds: 50));
      expect(await r.understandCommand('go on to the following one', session),
          isNull);
    });

    test('single words never go online (the child saying the word)', () async {
      final f = _fake('next_word');
      final r = VoiceIntentResolver(client: () => f.client);
      expect(await r.understandCommand('யானை', session), isNull);
      expect(f.sent, isEmpty);
    });

    test('generic understand() picks among custom options', () async {
      final f = _fake('b');
      final r = VoiceIntentResolver(client: () => f.client);
      const options = [
        IntentOption('a', ['alpha']),
        IntentOption('b', ['beta']),
      ];
      expect(await r.understand('alpha', options), const VoiceIntent('a'));
      expect(await r.understand('the second one please', options),
          const VoiceIntent('b', online: true));
    });
  });

  group('navigation intents', () {
    final offline = VoiceIntentResolver(client: () => ClaudeClient(apiKey: ''));
    Future<NavIntent?> nav(String s) =>
        understandNavigation(s, resolver: offline);

    test('tabs in Tamil and English', () async {
      expect(await nav('இன்று'), NavIntent.today);
      expect(await nav('today'), NavIntent.today);
      expect(await nav('பயிற்சி'), NavIntent.practice);
      expect(await nav('go to practice'), NavIntent.practice);
      expect(await nav('வளர்ச்சி'), NavIntent.progress);
      expect(await nav('show my progress'), NavIntent.progress);
      expect(await nav('care team'), NavIntent.care);
      expect(await nav('டாக்டர்'), NavIntent.care);
      expect(await nav('சிகிச்சை'), NavIntent.care);
      expect(await nav('நான்'), NavIntent.me);
      expect(await nav('settings'), NavIntent.settings);
      expect(await nav('செட்டிங்ஸ்'), NavIntent.settings);
    });

    test('actions', () async {
      expect(await nav('start practice'), NavIntent.startPlan);
      expect(await nav('இன்னைக்கு பயிற்சி ஆரம்பி'), NavIntent.startPlan);
      expect(await nav('family voice'), NavIntent.familyVoice);
      expect(await nav('record my voice'), NavIntent.familyVoice);
      expect(await nav('call the therapist'), NavIntent.videoCall);
      expect(await nav('டாக்டருக்கு வீடியோ கால்'), NavIntent.videoCall);
      expect(await nav('send a voice note to the therapist'),
          NavIntent.voiceNote);
      expect(await nav('what can I say'), NavIntent.help);
      expect(await nav('உதவி'), NavIntent.help);
      expect(await nav('read this screen'), NavIntent.readScreen);
      expect(await nav('படிச்சு காட்டு'), NavIntent.readScreen);
    });

    test('exercises for the family member', () async {
      expect(await nav('train my child'), NavIntent.exercises);
      expect(await nav('help my child practise'), NavIntent.exercises);
      expect(await nav('குழந்தைக்கு பயிற்சி குடு'), NavIntent.exercises);
      expect(await nav('practice for my mother'), NavIntent.exercises);
      expect(await nav('exercises'), NavIntent.exercises);
    });

    test('practise a letter', () async {
      expect(await nav('ழ practice பண்ணணும்'), NavIntent.practiseSound);
      expect(practiceTargets('ழ practice பண்ணணும்').first, 'ழ');
      expect(practiceTargets('ழ் பயிற்சி'), contains('ழ'));
      expect(practiceTargets('ழ'), isEmpty); // no "practise" word
      expect(practiceTargets('குழந்தைக்கு பயிற்சி குடு')
          .where((t) => t.runes.length <= 2), isEmpty);
    });

    test('unknown is null', () async {
      expect(await nav('the weather is nice'), isNull);
      expect(await nav(''), isNull);
    });

    test('every intent has an id and a help line exists', () {
      expect(navOptions, hasLength(NavIntent.values.length));
      expect(navOptions.map((o) => o.id).toSet(), hasLength(NavIntent.values.length));
      expect(voicePhraseGuide, isNotEmpty);
    });

    test('free navigation sentences go online when no keyword fits', () async {
      final f = _fake('go_progress_tab');
      final r = VoiceIntentResolver(client: () => f.client);
      expect(await understandNavigation('how is she doing lately', resolver: r),
          NavIntent.progress);
    });
  });

  test('findPracticeItems finds Tamil kids words with a letter', () {
    LanguageService.setLanguage(Language.tamil);
    addTearDown(() => LanguageService.setLanguage(Language.english));
    final found = findPracticeItems(['ப'], pack: ConditionPacks.kids, level: 2);
    expect(found, isNotNull);
    expect(found!.items, isNotEmpty);
    expect(found.items.length, lessThanOrEqualTo(10));
    expect(found.items.every((i) => i.target.contains('ப')), isTrue);
    expect(findPracticeItems(['ஔஔஔ'], pack: ConditionPacks.kids, level: 2),
        isNull);
    expect(findPracticeItems(const [], pack: ConditionPacks.kids, level: 2),
        isNull);
  });
}
