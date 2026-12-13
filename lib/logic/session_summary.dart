import 'package:flutter/foundation.dart' show debugPrint;
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_style.dart' show scrubPhrase, tamilShare;

/// One practised word, as sent for the summary: the word, the best score
/// and how many tries. Nothing about the person.
typedef SummaryItem = ({String target, int bestScore, int tries});

/// "Summary for the therapist": three short lines about the session (what
/// went well, what was hard, one idea for next time) in English for the
/// therapist, and the same in simple Tamil for the parent. It describes the
/// practice only, never a diagnosis.
class SessionSummary {
  const SessionSummary({required this.english, required this.tamil});

  /// What went well, what was hard, one suggestion: in that order.
  final List<String> english;
  final List<String> tamil;

  String get englishText => english.join('\n');
  String get tamilText => tamil.join('\n');

  /// From the two edited text boxes (one line each).
  factory SessionSummary.fromText(String english, String tamil) =>
      SessionSummary(english: _lines(english), tamil: _lines(tamil));

  static List<String> _lines(String s) => [
        for (final l in s.split('\n'))
          if (l.trim().isNotEmpty) l.trim(),
      ];

  bool get isEmpty => english.isEmpty && tamil.isEmpty;
}

const sessionSummarySystemPrompt =
    'You help a parent send a short note to their child\'s speech therapist '
    'after one home practice session. Describe the practice only: which '
    'words went well, which were hard, and one simple, practical idea for '
    'the next session. Never diagnose, never name or guess a condition, '
    'never predict progress, never give medical advice. Be warm and plain. '
    'Each line is one short sentence (under 25 words). The parent\'s note '
    'may be in Tamil or English. Write the English lines for the therapist '
    'and the same three lines in simple everyday Tamil (Tamil script) for '
    'the parent. Reply with JSON only.';

Map<String, dynamic> _threeLines() => {
      'type': 'object',
      'properties': {
        'wentWell': {'type': 'string'},
        'hard': {'type': 'string'},
        'nextTime': {'type': 'string'},
      },
      'required': ['wentWell', 'hard', 'nextTime'],
      'additionalProperties': false,
    };

Map<String, dynamic> sessionSummarySchema() => {
      'type': 'object',
      'properties': {'english': _threeLines(), 'tamil': _threeLines()},
      'required': ['english', 'tamil'],
      'additionalProperties': false,
    };

/// The user message: the exercise, each word's best score and tries, and
/// the parent's note (phone numbers and emails removed). No names or ids.
String buildSessionSummaryPrompt({
  required String condition,
  required String exercise,
  required List<SummaryItem> items,
  String note = '',
}) {
  final b = StringBuffer()
    ..writeln('Practice area: $condition')
    ..writeln('Exercise: $exercise')
    ..writeln('Words practised (best score out of 100, number of tries):');
  for (final i in items) {
    b.writeln('- ${i.target}: best ${i.bestScore}, tries ${i.tries}');
  }
  final cleanNote = scrubPhrase(note);
  b
    ..writeln()
    ..writeln(cleanNote.isEmpty
        ? 'The parent wrote no note.'
        : 'The parent\'s note: "$cleanNote"');
  return b.toString().trim();
}

const _clinical = [
  'diagnos', 'disorder', 'prognos', 'deficit', 'impairment', 'abnormal',
  'autis', 'apraxia', 'dysarthria', 'medication', 'நோய்', 'மருந்து',
];

/// Checks the helper's answer: all six lines present, short, the Tamil ones
/// in Tamil script, no diagnosis words. Null rejects the whole answer.
SessionSummary? validateSessionSummary(Map<String, dynamic> raw) {
  List<String>? three(Object? v, {required bool tamil}) {
    if (v is! Map) return null;
    final out = <String>[];
    for (final k in const ['wentWell', 'hard', 'nextTime']) {
      final s = v[k];
      if (s is! String) return null;
      final line = s.trim().replaceAll(RegExp(r'\s*\n\s*'), ' ');
      if (line.isEmpty || line.length > 240) return null;
      if (tamil && tamilShare(line) < 0.6) return null;
      final lower = line.toLowerCase();
      if (_clinical.any(lower.contains)) return null;
      out.add(line);
    }
    return out;
  }

  final en = three(raw['english'], tamil: false);
  final ta = three(raw['tamil'], tamil: true);
  if (en == null || ta == null) return null;
  return SessionSummary(english: en, tamil: ta);
}

/// Asks the online helper for the summary. Null when unavailable or the
/// answer fails [validateSessionSummary].
Future<SessionSummary?> writeSessionSummary(
  ClaudeClient client, {
  required String condition,
  required String exercise,
  required List<SummaryItem> items,
  String note = '',
}) async {
  if (!client.available || items.isEmpty) return null;
  final json = await client.json(
    system: sessionSummarySystemPrompt,
    user: buildSessionSummaryPrompt(
        condition: condition, exercise: exercise, items: items, note: note),
    schema: sessionSummarySchema(),
  );
  if (json == null) return null;
  final ok = validateSessionSummary(json);
  if (ok == null) debugPrint('[summary] answer rejected by checks');
  return ok;
}
