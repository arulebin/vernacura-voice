import 'dart:convert';
import 'dart:typed_data';

import 'package:vernacura/logic/family_voice_storage.dart' show isCompactWav;
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:vernacura/logic/voice_clone_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Uint8List _wav([int rate = 16000]) {
  final pcm = Float32List(rate ~/ 2);
  for (var i = 0; i < pcm.length; i++) {
    pcm[i] = (i % 40) / 40 - 0.5;
  }
  return encodeWav(pcm, rate);
}

List<CloneReference> _refs(int n) => [
  for (var i = 0; i < n; i++) (text: 'சொல்$i', wav: _wav()),
];

void main() {
  group('health', () {
    test('ok when the server says ok', () async {
      final c = VoiceCloneClient(
        baseUrl: 'http://127.0.0.1:8765/',
        client: MockClient((req) async {
          expect(req.url.toString(), 'http://127.0.0.1:8765/health');
          return http.Response('{"ok":true,"device":"cuda"}', 200);
        }),
      );
      expect(await c.isAvailable(), isTrue);
    });

    test('not available when the server is down, slow or not ok', () async {
      final down = VoiceCloneClient(
        client: MockClient((_) async => throw http.ClientException('refused')),
      );
      expect(await down.isAvailable(), isFalse);

      final notOk = VoiceCloneClient(
        client: MockClient((_) async => http.Response('{"ok":false}', 200)),
      );
      expect(await notOk.isAvailable(), isFalse);

      final error = VoiceCloneClient(
        client: MockClient((_) async => http.Response('oops', 500)),
      );
      expect(await error.isAvailable(), isFalse);

      final slow = VoiceCloneClient(
        healthTimeout: const Duration(milliseconds: 20),
        client: MockClient((_) async {
          await Future<void>.delayed(const Duration(milliseconds: 300));
          return http.Response('{"ok":true}', 200);
        }),
      );
      expect(await slow.isAvailable(), isFalse);
    });
  });

  group('clone', () {
    test('sends refs (at most VoiceCloneClient.maxReferences) as base64 WAV and the word', () async {
      late Map<String, dynamic> body;
      late http.Request sent;
      final c = VoiceCloneClient(
        client: MockClient((req) async {
          sent = req;
          body = jsonDecode(req.body) as Map<String, dynamic>;
          return http.Response.bytes(
            _wav(),
            200,
            headers: {'content-type': 'audio/wav'},
          );
        }),
      );
      final refs = _refs(VoiceCloneClient.maxReferences + 2);
      final out = await c.clone(refs: refs, word: 'தண்ணீர்');
      expect(sent.method, 'POST');
      expect(sent.url.path, '/clone');
      expect(sent.headers['Content-Type'], startsWith('application/json'));
      expect(body['word'], 'தண்ணீர்');
      final sentRefs = body['refs'] as List;
      expect(sentRefs, hasLength(VoiceCloneClient.maxReferences));
      expect(sentRefs.first['text'], 'சொல்0');
      expect(base64Decode(sentRefs.first['wav'] as String), refs.first.wav);
      expect(isCompactWav(out), isTrue);
    });

    test('a WAV at another rate comes back as 16 kHz mono', () async {
      final c = VoiceCloneClient(
        client: MockClient((_) async => http.Response.bytes(_wav(24000), 200)),
      );
      final out = await c.clone(refs: _refs(3), word: 'பழம்');
      expect(isCompactWav(out), isTrue);
      expect(decodeWav(out).rate, 16000);
    });

    test('server down', () async {
      final c = VoiceCloneClient(
        client: MockClient((_) async => throw http.ClientException('refused')),
      );
      await expectLater(
        c.clone(refs: _refs(3), word: 'பழம்'),
        throwsA(
          isA<VoiceCloneException>().having(
            (e) => e.kind,
            'kind',
            VoiceCloneFailure.unreachable,
          ),
        ),
      );
    });

    test('error JSON is passed on', () async {
      final c = VoiceCloneClient(
        client: MockClient(
          (_) async => http.Response('{"error":"refs too short"}', 422),
        ),
      );
      await expectLater(
        c.clone(refs: _refs(3), word: 'பழம்'),
        throwsA(
          isA<VoiceCloneException>()
              .having((e) => e.kind, 'kind', VoiceCloneFailure.server)
              .having((e) => e.message, 'message', 'refs too short'),
        ),
      );
    });

    test('timeout', () async {
      final c = VoiceCloneClient(
        timeout: const Duration(milliseconds: 20),
        client: MockClient((_) async {
          await Future<void>.delayed(const Duration(milliseconds: 300));
          return http.Response.bytes(_wav(), 200);
        }),
      );
      await expectLater(
        c.clone(refs: _refs(3), word: 'பழம்'),
        throwsA(
          isA<VoiceCloneException>().having(
            (e) => e.kind,
            'kind',
            VoiceCloneFailure.timeout,
          ),
        ),
      );
    });

    test('a 200 that is not audio is refused', () async {
      final c = VoiceCloneClient(
        client: MockClient((_) async => http.Response('not audio', 200)),
      );
      await expectLater(
        c.clone(refs: _refs(3), word: 'பழம்'),
        throwsA(
          isA<VoiceCloneException>().having(
            (e) => e.kind,
            'kind',
            VoiceCloneFailure.badAudio,
          ),
        ),
      );
    });

    test('the default timeout is 60 s per word', () {
      expect(VoiceCloneClient().timeout, const Duration(seconds: 60));
    });
  });
}
