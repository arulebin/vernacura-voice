import 'package:flutter/foundation.dart' show debugPrint;
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/tamil_syllables.dart';

/// Asking the online helper for new practice words with one sound. The
/// answer is only ever a list of words for the parent to record in their
/// own voice; every word is checked ([validateSuggestedWords]) first.

const wordSuggestionsSystemPrompt =
    'You help Tamil-speaking parents find words to practise at home with a '
    'young child (2 to 6 years old). Suggest only very simple, everyday, '
    'child-friendly Tamil words: things, food, animals, body parts, family '
    'words or simple actions a small child knows. Tamil script only, one '
    'word each, no explanations.';

Map<String, dynamic> wordSuggestionsSchema() => {
      'type': 'object',
      'properties': {
        'words': {
          'type': 'array',
          'items': {'type': 'string'},
        },
      },
      'required': ['words'],
      'additionalProperties': false,
    };

String buildWordSuggestionsPrompt(String letter, {Iterable<String> avoid = const []}) {
  final b = StringBuffer()
    ..writeln('Give 5 very simple everyday Tamil words that a child of 2 to 6 '
        'knows and that contain the letter "$letter" (with any vowel sign).')
    ..writeln('Each word: Tamil script only, a single word, 1 to 3 syllables.')
    ..writeln('Prefer things a child can point at or see (food, animals, toys, '
        'body parts, family). No adjectives, and nothing that could sound rude.');
  final skip = avoid.toList();
  if (skip.isNotEmpty) {
    b.writeln('The app already has these, do not repeat them: ${skip.join(', ')}');
  }
  return b.toString().trim();
}

/// Keeps the suggestions that are Tamil script only, contain [letter], have
/// 1 to 3 syllables and are not already in [existing]; duplicates dropped,
/// at most [max]. Never throws.
List<String> validateSuggestedWords(
  Object? raw, {
  required String letter,
  Set<String> existing = const {},
  int max = 5,
}) {
  if (raw is! Map || raw['words'] is! List) return const [];
  final out = <String>[];
  for (final v in raw['words'] as List) {
    if (v is! String) continue;
    final w = v.trim();
    if (!isTamilWord(w)) continue;
    if (!baseLetters(w).contains(letter)) continue;
    final n = tamilSyllables(w).length;
    if (n < 1 || n > 3) continue;
    if (existing.contains(w) || out.contains(w)) continue;
    out.add(w);
    if (out.length == max) break;
  }
  return out;
}

/// New word ideas with [letter], checked. Empty when the helper is
/// unavailable or nothing passes the checks.
Future<List<String>> suggestWordsFor(
  ClaudeClient client,
  String letter, {
  Set<String> existing = const {},
}) async {
  if (!client.available) return const [];
  final json = await client.json(
    system: wordSuggestionsSystemPrompt,
    user: buildWordSuggestionsPrompt(letter,
        avoid: existing.where((w) => baseLetters(w).contains(letter))),
    schema: wordSuggestionsSchema(),
  );
  if (json == null) return const [];
  final ok = validateSuggestedWords(json, letter: letter, existing: existing);
  if (ok.isEmpty) debugPrint('[word-ideas] nothing passed the checks');
  return ok;
}
