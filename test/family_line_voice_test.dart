import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/logic/family_line_voice.dart';
import 'package:vernacura/logic/family_style.dart';
import 'package:vernacura/logic/voice_clone_client.dart';

/// A tiny valid 16 kHz mono 16-bit WAV with [samples] samples.
Uint8List wav([int samples = 160]) {
  final data = samples * 2;
  final b = ByteData(44 + data);
  void str(int o, String s) {
    for (var i = 0; i < s.length; i++) {
      b.setUint8(o + i, s.codeUnitAt(i));
    }
  }

  str(0, 'RIFF');
  b.setUint32(4, 36 + data, Endian.little);
  str(8, 'WAVE');
  str(12, 'fmt ');
  b.setUint32(16, 16, Endian.little);
  b.setUint16(20, 1, Endian.little);
  b.setUint16(22, 1, Endian.little);
  b.setUint32(24, 16000, Endian.little);
  b.setUint32(28, 32000, Endian.little);
  b.setUint16(32, 2, Endian.little);
  b.setUint16(34, 16, Endian.little);
  str(36, 'data');
  b.setUint32(40, data, Endian.little);
  for (var i = 0; i < samples; i++) {
    b.setInt16(44 + i * 2, (i % 50) * 100, Endian.little);
  }
  return b.buffer.asUint8List();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('FamilyLineVoice store', () {
    test('a saved clip survives a reload and matches only its exact text',
        () async {
      final a = FamilyLineVoice.forTest();
      await a.load();
      await a.save('great', 'சூப்பர் கண்ணு!', wav());

      final b = FamilyLineVoice.forTest();
      await b.load();
      expect(b.clipFor('சூப்பர் கண்ணு!'), isNotNull);
      expect(b.clipForKey('great', 'சூப்பர் கண்ணு!'), isNotNull);
      // Edited line: the old clip is stale.
      expect(b.clipFor('சூப்பர் கண்ணா!'), isNull);
      expect(b.clipForKey('great', 'சூப்பர் கண்ணா!'), isNull);
      expect(
        b.staleLines({'great': 'சூப்பர் கண்ணா!', 'okay': 'பரவாயில்ல.'}).keys,
        unorderedEquals(['great', 'okay']),
      );
      expect(b.staleLines({'great': 'சூப்பர் கண்ணு!'}), isEmpty);
    });

    test('the phone-voice choice and deleting turn clips off', () async {
      final v = FamilyLineVoice.forTest();
      await v.load();
      await v.save('okay', 'பரவாயில்ல.', wav());
      await v.setUsePhoneVoice(true);
      expect(v.clipFor('பரவாயில்ல.'), isNull);

      final reloaded = FamilyLineVoice.forTest();
      await reloaded.load();
      expect(reloaded.usePhoneVoice, isTrue);
      await reloaded.setUsePhoneVoice(false);
      expect(reloaded.clipFor('பரவாயில்ல.'), isNotNull);
      await reloaded.deleteAll();
      expect(reloaded.clipFor('பரவாயில்ல.'), isNull);

      final again = FamilyLineVoice.forTest();
      await again.load();
      expect(again.hasClips, isFalse);
    });

    test('generate makes one clip per stale line and reports progress',
        () async {
      final asked = <String>[];
      final client = VoiceCloneClient(
        client: MockClient((req) async {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          asked.add(body['word'] as String);
          return http.Response.bytes(wav(), 200,
              headers: {'content-type': 'audio/wav'});
        }),
      );
      final v = FamilyLineVoice.forTest(client: client);
      await v.load();
      await v.save('okay', 'பரவாயில்ல.', wav());
      final seen = <LineClipProgress?>[];
      v.progress.addListener(() => seen.add(v.progress.value));

      final made = await v.generate(
        lines: {'okay': 'பரவாயில்ல.', 'great': 'சூப்பர் பாப்பா!', 'listen': 'கேளு.'},
        refs: [(text: 'அம்மா', wav: wav())],
      );
      expect(made, 2);
      expect(asked, ['சூப்பர் பாப்பா!', 'கேளு.']);
      expect(seen.first, (done: 0, total: 2));
      expect(seen.last, isNull);
      expect(v.clipFor('சூப்பர் பாப்பா!'), isNotNull);
      expect(v.running, isFalse);
    });

    test('the texts to make are what practice speaks, name filled in', () {
      final style = FamilyStyle.forTest();
      style.petName = 'பாப்பா';
      style.lines.value = {'great': 'சூப்பர் {name}!'};
      final texts = familyLineTexts(style);
      expect(texts.length, FamilyStyle.defaults.length);
      expect(texts['great'], 'சூப்பர் பாப்பா!');
      expect(texts['okay'], FamilyStyle.defaults['okay']!.tamil);
    });
  });

  group('sayFamilyLine', () {
    late FamilyLineVoice voice;
    late List<String> calls;

    setUp(() async {
      voice = FamilyLineVoice.forTest();
      await voice.load();
      await voice.save('okay', 'பரவாயில்ல.', wav());
      calls = [];
    });

    Future<bool> say(String text, {bool playOk = true}) => sayFamilyLine(
          text,
          voice: voice,
          playAndWait: (w) async {
            calls.add('clip');
            return playOk;
          },
          tts: (t) async => calls.add('tts:$t'),
        );

    test('plays the clip when its text matches exactly', () async {
      expect(await say('பரவாயில்ல.'), isTrue);
      expect(calls, ['clip']);
    });

    test('uses the phone voice when no clip matches', () async {
      expect(await say('பரவாயில்ல!'), isFalse);
      expect(calls, ['tts:பரவாயில்ல!']);
    });

    test('falls back to the phone voice when the clip fails to play',
        () async {
      expect(await say('பரவாயில்ல.', playOk: false), isFalse);
      expect(calls, ['clip', 'tts:பரவாயில்ல.']);
    });

    test('uses the phone voice when the parent chose it', () async {
      await voice.setUsePhoneVoice(true);
      expect(await say('பரவாயில்ல.'), isFalse);
      expect(calls, ['tts:பரவாயில்ல.']);
    });
  });
}
