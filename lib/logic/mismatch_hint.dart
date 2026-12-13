import 'package:vernacura/data/learning/sound_tips.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/scoring/mismatch.dart';
import 'package:vernacura/logic/tamil_syllables.dart';

/// What the parent is told about a [Mismatch] in [target]: the part of the
/// word, the syllable likely there (an approximation, see
/// [approxSyllableAt]), its sound, and the stretch of the parent's
/// recording to play slowly.
class MismatchHint {
  const MismatchHint({
    required this.part,
    required this.from,
    required this.to,
    this.snippet,
    this.letter,
  });

  final WordPart part;

  /// "…ழம்"; null for words without Tamil letters.
  final String? snippet;

  /// The base letter the syllable starts with (ழ); null without Tamil.
  final String? letter;

  /// The stretch to play, as fractions of the parent's speech.
  final double from;
  final double to;

  SoundTip get tip => letter == null ? SoundTips.generic : SoundTips.forLetter(letter!);

  /// The parent's line, e.g. 'The end of the word ("…ழம்") sounded
  /// different. Tip: …'. No numbers, nothing for the child to read as a mark.
  String get line {
    final where = switch (part) {
      WordPart.start => tr('The start of the word', 'சொல்லின் தொடக்கம்'),
      WordPart.middle => tr('The middle of the word', 'சொல்லின் நடுப்பகுதி'),
      WordPart.end => tr('The end of the word', 'சொல்லின் கடைசிப் பகுதி'),
    };
    final quoted = snippet == null ? '' : ' ("$snippet")';
    return tr('$where$quoted sounded different. Tip: ${tip.en}',
        '$where$quoted கொஞ்சம் வேறுபட்டு ஒலித்தது. குறிப்பு: ${tip.ta}');
  }
}

/// Builds the parent's hint for [mismatch] in [target]. The stretch to play
/// is the likely syllable's span, padded a little.
MismatchHint describeMismatch(String target, Mismatch mismatch) {
  final at = approxSyllableAt(target, mismatch.position);
  if (at == null) {
    return MismatchHint(part: mismatch.part, from: mismatch.from, to: mismatch.to);
  }
  final letter = onsetLetter(at.syllable);
  return MismatchHint(
    part: mismatch.part,
    snippet: syllableSnippet(target, at.index),
    letter: letter.isEmpty ? null : letter,
    from: (at.from - 0.05).clamp(0.0, 1.0),
    to: (at.to + 0.05).clamp(0.0, 1.0),
  );
}
