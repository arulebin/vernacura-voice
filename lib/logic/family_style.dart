import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/language_service.dart';

/// One spoken line of hands-free practice that the child hears.
typedef StyleLineText = ({String english, String tamil});

/// "Speaks like the family": the child-facing spoken lines of practice,
/// rewritten (online, once) in the way this family talks at home.
///
/// The parent's sample phrases, optional pet name and place are kept on
/// this phone (shared_preferences). Only the phrases and the place are sent
/// to the online helper; the pet name never leaves the phone (the helper
/// writes `{name}` and the phone fills it in). With no custom lines, every
/// line is exactly the app's usual one.
class FamilyStyle {
  FamilyStyle._();
  static final FamilyStyle instance = FamilyStyle._();

  /// A fresh store (tests).
  @visibleForTesting
  factory FamilyStyle.forTest() => FamilyStyle._();

  /// The lines, by stable key, with the app's usual wording.
  static const Map<String, StyleLineText> defaults = {
    'great': (english: 'Super! You said it well!', tamil: 'சூப்பர்! நல்லா சொல்லிட்ட!'),
    'better': (
      english: 'Better than before! Say it once more.',
      tamil: 'முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு.'
    ),
    'good': (english: 'Well said! Say it once more.', tamil: 'நல்லா சொன்ன! இன்னொரு தடவ சொல்லு.'),
    'listen': (english: 'Listen.', tamil: 'கேளு.'),
    'tried': (english: 'You tried well!', tamil: 'நல்லா ட்ரை பண்ண!'),
    'moveOn': (
      english: "That's okay, let's see the next one.",
      tamil: 'பரவாயில்ல, அடுத்தது பாக்கலாம்.'
    ),
    'okay': (english: "That's okay.", tamil: 'பரவாயில்ல.'),
    'stopToday': (
      english: "Let's stop here for today. Well done!",
      tamil: 'இன்னைக்கு இது போதும். நல்லா பண்ணீங்க!'
    ),
    'childSpeak': (english: 'Let the little one say it.', tamil: 'குட்டி சொல்லட்டும்.'),
  };

  static const minPhrases = 2;
  static const maxPhrases = 5;
  static const maxLineLength = 60;
  static const namePlaceholder = '{name}';

  static const _prefLines = 'familyStyle.lines';
  static const _prefPhrases = 'familyStyle.phrases';
  static const _prefPetName = 'familyStyle.petName';
  static const _prefPlace = 'familyStyle.place';

  /// The family's lines in use (empty = the usual lines).
  final lines = ValueNotifier<Map<String, String>>(const {});
  List<String> phrases = const [];
  String petName = '';
  String place = '';

  SharedPreferences? _prefs;
  bool _loaded = false;

  bool get active => lines.value.isNotEmpty;

  Future<void> load() async {
    if (_loaded) return;
    try {
      _prefs = await SharedPreferences.getInstance();
    } catch (_) {
      return; // storage blocked: the usual lines
    }
    _loaded = true;
    final p = _prefs!;
    phrases = p.getStringList(_prefPhrases) ?? const [];
    petName = p.getString(_prefPetName) ?? '';
    place = p.getString(_prefPlace) ?? '';
    final raw = p.getString(_prefLines);
    if (raw != null) {
      try {
        final m = jsonDecode(raw);
        lines.value = m is Map<String, dynamic>
            ? {
                for (final e in m.entries)
                  if (defaults.containsKey(e.key) &&
                      e.value is String &&
                      (e.value as String).trim().isNotEmpty)
                    e.key: (e.value as String).trim(),
              }
            : const {};
      } catch (_) {
        lines.value = const {};
      }
    }
  }

  /// Saves what the parent typed (kept on this phone).
  Future<void> saveInputs({
    required List<String> phrases,
    required String petName,
    required String place,
  }) async {
    this.phrases = [for (final p in phrases) if (p.trim().isNotEmpty) p.trim()];
    this.petName = petName.trim();
    this.place = place.trim();
    await _prefs?.setStringList(_prefPhrases, this.phrases);
    await _prefs?.setString(_prefPetName, this.petName);
    await _prefs?.setString(_prefPlace, this.place);
  }

  /// "Use these": [newLines] replace the usual lines.
  /// An emptied line (the parent cleared it) keeps the usual wording.
  Future<void> useLines(Map<String, String> newLines) async {
    final kept = {
      for (final e in newLines.entries)
        if (defaults.containsKey(e.key) && e.value.trim().isNotEmpty)
          e.key: e.value.trim(),
    };
    lines.value = Map.unmodifiable(kept);
    await _prefs?.setString(_prefLines, jsonEncode(kept));
  }

  /// "Back to the usual lines".
  Future<void> clearLines() async {
    lines.value = const {};
    await _prefs?.remove(_prefLines);
  }

  /// The family's line for [key] with the pet name filled in, or
  /// [fallbackTamil] when there is none.
  String lineFor(String key, String fallbackTamil) {
    final custom = lines.value[key];
    if (custom == null || custom.trim().isEmpty) return fallbackTamil;
    return fillName(custom, petName);
  }

  /// What to say for [key]: the family's line in Tamil, the usual English
  /// line in English.
  String say(String key) {
    final d = defaults[key]!;
    return LanguageService.currentLanguage == Language.tamil
        ? lineFor(key, d.tamil)
        : d.english;
  }

  /// Replaces `{name}` with [petName]; with no pet name, drops it neatly.
  static String fillName(String line, String petName) {
    if (!line.contains(namePlaceholder)) return line;
    final name = petName.trim();
    if (name.isNotEmpty) return line.replaceAll(namePlaceholder, name);
    return line
        .replaceAll(RegExp(r'\s*,?\s*\{name\}\s*,?\s*'), ' ')
        .replaceAllMapped(RegExp(r'\s+([!?.,])'), (m) => m[1]!)
        .replaceAll(RegExp(r'\s{2,}'), ' ')
        .trim();
  }
}

// ── Prompt and validation (pure) ──────────────────────────────────────────

const familyStyleSystemPrompt =
    'You write short, warm lines that a parent says to a 2 to 6 year old child '
    'during speech practice at home. Write them in the SAME everyday spoken '
    'Tamil as the parent\'s example phrases: the same dialect, slang, word '
    'endings and endearments, in Tamil script. Keep the meaning of each line. '
    'Never scold, never sound disappointed, never mention scores, numbers, '
    'marks, doctors, therapy or medical words. One line per key, each under '
    '50 characters. Reply with JSON only.';

/// The JSON schema of the answer: one string per line key.
Map<String, dynamic> familyStyleSchema() => {
      'type': 'object',
      'properties': {
        for (final k in FamilyStyle.defaults.keys) k: {'type': 'string'},
      },
      'required': FamilyStyle.defaults.keys.toList(),
      'additionalProperties': false,
    };

final _digits = RegExp(r'[0-9௦-௯]');
final _longNumber = RegExp(r'\+?\d[\d\s-]{4,}\d');
final _email = RegExp(r'\S+@\S+');

/// Removes what must not be sent: phone numbers, emails, and the pet name
/// (replaced by `{name}`).
String scrubPhrase(String phrase, {String petName = ''}) {
  var s = phrase.trim();
  s = s.replaceAll(_email, '').replaceAll(_longNumber, '');
  final name = petName.trim();
  if (name.isNotEmpty) {
    s = s.replaceAll(RegExp(RegExp.escape(name), caseSensitive: false),
        FamilyStyle.namePlaceholder);
  }
  return s.replaceAll(RegExp(r'\s{2,}'), ' ').trim();
}

/// The user message: the parent's phrases (scrubbed), the place, and the
/// lines to rewrite. Holds no names, numbers or ids.
String buildFamilyStylePrompt({
  required List<String> phrases,
  String place = '',
  String petName = '',
}) {
  final hasName = petName.trim().isNotEmpty;
  final cleanPlace = scrubPhrase(place, petName: petName);
  final b = StringBuffer()
    ..writeln('How this parent talks to their child at home:');
  for (final p in phrases) {
    final s = scrubPhrase(p, petName: petName);
    if (s.isNotEmpty) b.writeln('- "$s"');
  }
  if (cleanPlace.isNotEmpty) {
    b.writeln('The family is from: $cleanPlace (use that region\'s way of speaking).');
  }
  b.writeln(hasName
      ? 'The child has a pet name. Where it fits naturally (in about half the '
          'lines), write the placeholder {name} instead of a name. Never write '
          'any other name.'
      : 'Do not use any name; endearments like the parent\'s are fine.');
  b
    ..writeln()
    ..writeln('Rewrite each line in this family\'s way of talking '
        '(key: meaning | the app\'s current Tamil):');
  for (final e in FamilyStyle.defaults.entries) {
    b.writeln('${e.key}: ${e.value.english} | ${e.value.tamil}');
  }
  return b.toString().trim();
}

const _blocked = [
  // scores and marks
  'score', 'mark', 'percent', 'மதிப்பெண்', 'மார்க்',
  // medical words
  'doctor', 'therap', 'medic', 'cure', 'disorder', 'diagnos', 'treatment',
  'டாக்டர்', 'மருத்துவ', 'சிகிச்சை', 'நோய்', 'மருந்து',
];

/// Share of letters in Tamil script (Latin letters count against).
double tamilShare(String s) {
  var tamil = 0, latin = 0;
  for (final r in s.runes) {
    if (r >= 0x0B80 && r <= 0x0BFF) {
      tamil++;
    } else if ((r >= 0x41 && r <= 0x5A) || (r >= 0x61 && r <= 0x7A)) {
      latin++;
    }
  }
  final all = tamil + latin;
  return all == 0 ? 0 : tamil / all;
}

/// Checks the helper's answer. Every key must be present, non-empty, short,
/// mostly Tamil script, with no digits, scores or medical words, and no
/// placeholder other than `{name}` (only when [allowName]). Any bad line
/// rejects the whole answer (null).
Map<String, String>? validateStyleLines(
  Map<String, dynamic> raw, {
  required bool allowName,
}) {
  final out = <String, String>{};
  for (final key in FamilyStyle.defaults.keys) {
    final v = raw[key];
    if (v is! String) return null;
    final line = v.trim();
    if (line.isEmpty || line.length > FamilyStyle.maxLineLength) return null;
    if (_digits.hasMatch(line)) return null;
    final withoutName = line.replaceAll(FamilyStyle.namePlaceholder, '');
    if (!allowName && withoutName != line) return null;
    if (withoutName.contains('{') || withoutName.contains('}')) return null;
    if (tamilShare(withoutName) < 0.8) return null;
    final lower = withoutName.toLowerCase();
    if (_blocked.any(lower.contains)) return null;
    out[key] = line;
  }
  return out;
}

/// Asks the online helper for the family's lines. Null when unavailable or
/// the answer fails [validateStyleLines].
Future<Map<String, String>?> generateFamilyStyle(
  ClaudeClient client, {
  required List<String> phrases,
  String place = '',
  String petName = '',
}) async {
  if (!client.available) return null;
  final json = await client.json(
    system: familyStyleSystemPrompt,
    user: buildFamilyStylePrompt(phrases: phrases, place: place, petName: petName),
    schema: familyStyleSchema(),
  );
  if (json == null) return null;
  final ok = validateStyleLines(json, allowName: petName.trim().isNotEmpty);
  if (ok == null) debugPrint('[family-style] answer rejected by checks');
  return ok;
}
