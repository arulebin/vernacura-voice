import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart'
    show debugPrint, kIsWeb, visibleForTesting;
import 'package:http/http.dart' as http;

/// A small client for the Claude Messages API (raw HTTP; there is no Dart
/// SDK). Used for the optional online helpers: family-style lines and the
/// session summary for the therapist.
///
/// Every failure (no key, no internet, timeout, HTTP error, refusal, cut-off
/// answer, bad JSON) returns null, so callers simply keep today's behaviour.
/// The key comes from `--dart-define=ANTHROPIC_API_KEY=...` and is never
/// logged.
class ClaudeClient {
  ClaudeClient({
    http.Client? httpClient,
    String? apiKey,
    this.timeout = const Duration(seconds: 25),
    this.model = defaultModel,
  })  : _http = httpClient,
        _apiKey = (apiKey ?? envKey).trim();

  /// The app-wide client (key from the build's dart-define). Tests replace
  /// it with one built on a mock `http.Client`.
  static ClaudeClient shared = ClaudeClient();

  static const envKey = String.fromEnvironment('ANTHROPIC_API_KEY');
  static const defaultModel = 'claude-opus-5-5';
  static final endpoint = Uri.parse('https://api.anthropic.com/v1/messages');

  final http.Client? _http;
  final String _apiKey;
  final Duration timeout;
  final String model;

  /// False when the build has no key: the helpers are then hidden or
  /// explained, never attempted.
  bool get available => _apiKey.isNotEmpty;

  /// The request body (public for tests).
  @visibleForTesting
  Map<String, dynamic> body({
    required String system,
    required String user,
    Map<String, dynamic>? schema,
  }) =>
      {
        'model': model,
        // Thinking is always on for this model and counts against
        // max_tokens; a small budget gets used up before any text.
        'max_tokens': 4096,
        'system': system,
        'messages': [
          {'role': 'user', 'content': user},
        ],
        'output_config': {
          'effort': 'low',
          if (schema != null)
            'format': {'type': 'json_schema', 'schema': schema},
        },
        // On a safety decline, the API retries on its recommended model.
        'fallbacks': 'default',
      };

  /// The answer's text blocks joined, or null on any failure.
  Future<String?> text({
    required String system,
    required String user,
    Map<String, dynamic>? schema,
  }) async {
    if (!available) return null;
    final client = _http ?? http.Client();
    try {
      final res = await client
          .post(
            endpoint,
            headers: {
              'x-api-key': _apiKey,
              'anthropic-version': '2023-06-01',
              'anthropic-beta': 'server-side-fallback-2026-07-01',
              'content-type': 'application/json',
              // A browser only lets the web build call the API with this
              // header (CORS). Local demo only: on the web the key is
              // visible to anyone who opens the page.
              if (kIsWeb) 'anthropic-dangerous-direct-browser-access': 'true',
            },
            body: jsonEncode(body(system: system, user: user, schema: schema)),
          )
          .timeout(timeout);
      if (res.statusCode != 200) {
        debugPrint('[claude] HTTP ${res.statusCode}');
        return null;
      }
      final data = jsonDecode(utf8.decode(res.bodyBytes));
      if (data is! Map) return null;
      final stop = data['stop_reason'];
      if (stop != 'end_turn' && stop != 'stop_sequence') {
        // refusal, max_tokens, pause_turn...: not a usable answer.
        debugPrint('[claude] stop_reason $stop');
        return null;
      }
      final content = data['content'];
      if (content is! List) return null;
      final out = StringBuffer();
      for (final block in content) {
        if (block is Map && block['type'] == 'text' && block['text'] is String) {
          out.write(block['text']);
        }
      }
      final s = out.toString().trim();
      return s.isEmpty ? null : s;
    } on TimeoutException {
      debugPrint('[claude] timed out');
      return null;
    } catch (e) {
      debugPrint('[claude] failed: ${e.runtimeType}');
      return null;
    } finally {
      if (_http == null) client.close();
    }
  }

  /// The answer parsed as a JSON object (structured output with [schema]),
  /// or null on any failure.
  Future<Map<String, dynamic>?> json({
    required String system,
    required String user,
    required Map<String, dynamic> schema,
  }) async {
    final s = await text(system: system, user: user, schema: schema);
    if (s == null) return null;
    try {
      final v = jsonDecode(s);
      return v is Map<String, dynamic> ? v : null;
    } catch (_) {
      debugPrint('[claude] answer was not JSON');
      return null;
    }
  }
}
