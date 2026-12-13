import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:vernacura/logic/claude_client.dart';

const _fakeKey = 'test-key-not-real';

http.Response _json(Object body, {int status = 200}) => http.Response.bytes(
      utf8.encode(jsonEncode(body)),
      status,
      headers: {'content-type': 'application/json'},
    );

Map<String, dynamic> _message(List<Map<String, dynamic>> content,
        {String stop = 'end_turn'}) =>
    {
      'type': 'message',
      'role': 'assistant',
      'content': content,
      'stop_reason': stop,
    };

void main() {
  group('ClaudeClient', () {
    test('sends the right request and returns the text', () async {
      late http.Request sent;
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((req) async {
          sent = req;
          return _json(_message([
            {'type': 'text', 'text': 'வணக்கம்'},
          ]));
        }),
      );
      expect(client.available, isTrue);
      final out = await client.text(system: 'sys', user: 'hello');
      expect(out, 'வணக்கம்');
      expect(sent.url, ClaudeClient.endpoint);
      expect(sent.headers['x-api-key'], _fakeKey);
      expect(sent.headers['anthropic-version'], '2023-06-01');
      expect(sent.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
      final body = jsonDecode(sent.body) as Map<String, dynamic>;
      expect(body['model'], 'claude-opus-5-5');
      expect(body['max_tokens'], 4096);
      expect(body['output_config'], {'effort': 'low'});
      expect(body['fallbacks'], 'default');
      expect(body.containsKey('thinking'), isFalse);
      expect(body.containsKey('temperature'), isFalse);
    });

    test('reads only text blocks after a thinking block; parses JSON',
        () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((req) async {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['output_config']['format']['type'], 'json_schema');
          return _json(_message([
            {'type': 'thinking', 'thinking': '{"not": "this"}', 'signature': 'x'},
            {'type': 'text', 'text': '{"great": "சூப்பர்"}'},
          ]));
        }),
      );
      final out = await client.json(
          system: 's', user: 'u', schema: {'type': 'object'});
      expect(out, {'great': 'சூப்பர்'});
    });

    test('a refusal is a failure', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((_) async => _json(_message([], stop: 'refusal'))),
      );
      expect(await client.text(system: 's', user: 'u'), isNull);
    });

    test('a cut-off answer (max_tokens) is a failure', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((_) async => _json(_message([
              {'type': 'text', 'text': '{"great": "சூ'},
            ], stop: 'max_tokens'))),
      );
      expect(await client.text(system: 's', user: 'u'), isNull);
    });

    test('an HTTP error is a failure', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((_) async => _json({
              'type': 'error',
              'error': {'type': 'overloaded_error', 'message': 'busy'},
            }, status: 529)),
      );
      expect(await client.text(system: 's', user: 'u'), isNull);
    });

    test('no internet is a failure', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((_) async => throw http.ClientException('offline')),
      );
      expect(await client.text(system: 's', user: 'u'), isNull);
    });

    test('a timeout is a failure', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        timeout: const Duration(milliseconds: 50),
        httpClient: MockClient((_) async {
          await Future<void>.delayed(const Duration(milliseconds: 500));
          return _json(_message([
            {'type': 'text', 'text': 'late'},
          ]));
        }),
      );
      expect(await client.text(system: 's', user: 'u'), isNull);
    });

    test('no key: unavailable, and nothing is sent', () async {
      var calls = 0;
      final client = ClaudeClient(
        apiKey: '',
        httpClient: MockClient((_) async {
          calls++;
          return _json(_message([]));
        }),
      );
      expect(client.available, isFalse);
      expect(await client.text(system: 's', user: 'u'), isNull);
      expect(calls, 0);
    });

    test('text that is not JSON gives null from json()', () async {
      final client = ClaudeClient(
        apiKey: _fakeKey,
        httpClient: MockClient((_) async => _json(_message([
              {'type': 'text', 'text': 'Sorry, here you go: {'},
            ]))),
      );
      expect(
          await client.json(system: 's', user: 'u', schema: {'type': 'object'}),
          isNull);
    });

    test('the build without a dart-define has no key', () {
      expect(ClaudeClient.envKey, isEmpty);
    });
  });
}
