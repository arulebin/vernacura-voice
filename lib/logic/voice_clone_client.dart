import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'family_voice_storage.dart' show compactWav;
import 'scoring/wav.dart' show decodeWav, WavFormatException;

/// Where the voice-cloning server runs (on the same laptop by default).
/// Set with `--dart-define=VOICE_CLONE_URL=...`.
const voiceCloneBaseUrl = String.fromEnvironment(
  'VOICE_CLONE_URL',
  defaultValue: 'http://127.0.0.1:8765',
);

/// One of the parent's own recordings sent as a voice reference: the word's
/// text and take 1 (16 kHz mono 16-bit WAV).
typedef CloneReference = ({String text, List<int> wav});

enum VoiceCloneFailure {
  /// The server could not be reached.
  unreachable,

  /// The server took longer than the timeout.
  timeout,

  /// The server answered with an error.
  server,

  /// The server's answer was not usable audio.
  badAudio,
}

class VoiceCloneException implements Exception {
  const VoiceCloneException(this.kind, this.message);
  final VoiceCloneFailure kind;
  final String message;
  @override
  String toString() => 'VoiceCloneException($kind): $message';
}

/// Talks to the local voice-cloning server: `GET /health` and
/// `POST /clone` (references plus a word in, one WAV of that word in the
/// references' voice out).
///
/// The model only proposes audio. Nothing is saved here: the parent listens
/// to every word and decides whether to keep it.
class VoiceCloneClient {
  VoiceCloneClient({
    http.Client? client,
    String baseUrl = voiceCloneBaseUrl,
    this.timeout = const Duration(seconds: 60),
    this.healthTimeout = const Duration(seconds: 3),
  }) : _client = client ?? http.Client(),
       _base = baseUrl.endsWith('/')
           ? baseUrl.substring(0, baseUrl.length - 1)
           : baseUrl;

  final http.Client _client;
  final String _base;

  /// Longest wait for one word.
  final Duration timeout;

  /// Longest wait for the health check (kept short: it runs quietly when
  /// the Family Voice page opens).
  final Duration healthTimeout;

  /// Most references sent per word.
  static const maxReferences = 30;

  Uri _uri(String path) => Uri.parse('$_base$path');

  /// True when the server answers `{"ok": true}`. Never throws.
  Future<bool> isAvailable() async {
    try {
      final res = await _client.get(_uri('/health')).timeout(healthTimeout);
      if (res.statusCode != 200) return false;
      final body = jsonDecode(res.body);
      return body is Map && body['ok'] == true;
    } catch (e) {
      debugPrint('Voice clone server not available: $e');
      return false;
    }
  }

  /// The JSON body of a clone request: up to [maxReferences] references
  /// as base64 WAV, and the word to make.
  static Map<String, Object> requestBody(
    List<CloneReference> refs,
    String word,
  ) => {
    'refs': [
      for (final r in refs.take(maxReferences))
        {'text': r.text, 'wav': base64Encode(r.wav)},
    ],
    'word': word,
  };

  /// Makes [word] in the voice of [refs]. Returns 16 kHz mono 16-bit WAV.
  /// Throws [VoiceCloneException].
  Future<Uint8List> clone({
    required List<CloneReference> refs,
    required String word,
  }) async {
    if (refs.isEmpty) {
      throw const VoiceCloneException(
        VoiceCloneFailure.server,
        'No voice references given.',
      );
    }
    final http.Response res;
    try {
      res = await _client
          .post(
            _uri('/clone'),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(requestBody(refs, word)),
          )
          .timeout(timeout);
    } on TimeoutException {
      throw const VoiceCloneException(
        VoiceCloneFailure.timeout,
        'The voice server took too long.',
      );
    } catch (e) {
      throw VoiceCloneException(VoiceCloneFailure.unreachable, '$e');
    }
    if (res.statusCode != 200) {
      var message = 'Server error ${res.statusCode}';
      try {
        final body = jsonDecode(res.body);
        if (body is Map && body['error'] is String) message = body['error'];
      } catch (_) {}
      throw VoiceCloneException(VoiceCloneFailure.server, message);
    }
    final bytes = res.bodyBytes;
    try {
      final decoded = decodeWav(bytes);
      if (decoded.pcm.isEmpty) throw WavFormatException('empty');
    } catch (e) {
      throw VoiceCloneException(
        VoiceCloneFailure.badAudio,
        'The voice server sent no usable audio.',
      );
    }
    // Keep the stored format: 16 kHz mono 16-bit.
    return compactWav(bytes);
  }

  void close() => _client.close();
}
