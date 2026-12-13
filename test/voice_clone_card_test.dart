import 'dart:convert';
import 'dart:typed_data';

import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/family_voice_storage.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:vernacura/logic/voice_clone_client.dart';
import 'package:vernacura/ui/practice/voice_clone_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _MemKv implements FamilyVoiceKeyValue {
  final values = <String, String>{};
  @override
  Future<Set<String>> keys() async => values.keys.toSet();
  @override
  Future<String?> get(String key) async => values[key];
  @override
  Future<bool> set(String key, String value) async {
    values[key] = value;
    return true;
  }

  @override
  Future<void> remove(String key) async => values.remove(key);
}

PracticeItem _word(String id, String ta) =>
    PracticeItem(id: id, target: ta, locale: 'ta-IN');

final _words = [
  _word('kid_mother', 'அம்மா'),
  _word('kid_father', 'அப்பா'),
  _word('kid_milk', 'பால்'),
  _word('kid_fruit', 'பழம்'),
  _word('kid_water', 'தண்ணீர்'),
];

Uint8List _wav() => encodeWav(Float32List(8000)..fillRange(0, 8000, 0.1));

void main() {
  late FamilyVoiceStore store;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    LanguageService.setLanguage(Language.tamil);
    ComfortSettings.instance.autoReadAloud.value = false;
    store = FamilyVoiceStore.withStorage(
      PrefsFamilyVoiceStorage(store: _MemKv()),
    );
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    for (final name in [
      'flutter_tts',
      'xyz.luan/audioplayers',
      'xyz.luan/audioplayers.global',
    ]) {
      messenger.setMockMethodCallHandler(
        MethodChannel(name),
        (_) async => null,
      );
    }
  });

  Future<void> pump(WidgetTester tester, VoiceCloneClient client) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: VoiceCloneCard(items: _words, store: store, client: client),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  test('references are the parent\'s own words only, at most 5', () async {
    await store.save('kid_mother_ta', _wav());
    await store.save('kid_father_ta', _wav(), generated: true);
    await store.setSampleVoices(true); // kid_milk_ta has a sample voice
    final refs = cloneReferenceItems(_words, store).map((i) => i.voiceKey);
    expect(refs, ['kid_mother_ta']);
    final candidates = cloneCandidateItems(
      _words,
      store,
    ).map((i) => i.voiceKey);
    expect(candidates, ['kid_milk_ta', 'kid_fruit_ta', 'kid_water_ta']);
  });

  testWidgets('hidden when the voice server is down', (tester) async {
    await pump(
      tester,
      VoiceCloneClient(
        client: MockClient((_) async => throw http.ClientException('no')),
      ),
    );
    expect(find.byKey(const ValueKey('fv_clone_card')), findsNothing);
  });

  testWidgets('explains that 3 own recordings are needed', (tester) async {
    await store.save('kid_mother_ta', _wav());
    await pump(
      tester,
      VoiceCloneClient(
        client: MockClient((_) async => http.Response('{"ok":true}', 200)),
      ),
    );
    expect(find.byKey(const ValueKey('fv_clone_card')), findsOneWidget);
    expect(find.byKey(const ValueKey('fv_clone_need_more')), findsOneWidget);
    expect(find.byKey(const ValueKey('fv_clone_make')), findsNothing);
  });

  testWidgets('makes picked words, keeps one as made from your voice', (
    tester,
  ) async {
    for (final k in ['kid_mother_ta', 'kid_father_ta', 'kid_milk_ta']) {
      await store.save(k, _wav());
    }
    final asked = <String>[];
    final client = VoiceCloneClient(
      client: MockClient((req) async {
        if (req.url.path == '/health') {
          return http.Response('{"ok":true,"device":"cuda"}', 200);
        }
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        expect((body['refs'] as List).map((r) => r['text']), [
          'அம்மா',
          'அப்பா',
          'பால்',
        ]);
        asked.add(body['word'] as String);
        return http.Response.bytes(_wav(), 200);
      }),
    );
    await pump(tester, client);
    expect(find.byKey(const ValueKey('fv_clone_consent')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('fv_clone_select_all')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('fv_clone_make')));
    await tester.pumpAndSettle();
    expect(asked, ['பழம்', 'தண்ணீர்']);

    await tester.tap(find.byKey(const ValueKey('fv_clone_keep_kid_fruit_ta')));
    await tester.pumpAndSettle();
    expect(store.has('kid_fruit_ta'), isTrue);
    expect(store.isGenerated('kid_fruit_ta'), isTrue);

    await tester.tap(
      find.byKey(const ValueKey('fv_clone_discard_kid_water_ta')),
    );
    await tester.pumpAndSettle();
    expect(store.has('kid_water_ta'), isFalse);
    expect(
      find.byKey(const ValueKey('fv_clone_keep_kid_water_ta')),
      findsNothing,
    );
  });
}
