import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/tamil_syllables.dart';

/// Extra practice for one sound: which words to use, and the parent's own
/// new words (recorded in Family Voice under a custom key).
abstract final class SoundPractice {
  /// Below this many words, the parent is offered new word ideas.
  static const minWords = 3;

  /// At most this many words in one sound drill.
  static const maxWords = 6;

  static const _customPrefix = 'custom_';

  /// A new Tamil word the parent records themselves. Its id holds the
  /// word's code points (ASCII), so the Family Voice key alone says which
  /// word it is: `custom_2986_2996_2990_3021_ta` is பழம்.
  static PracticeItem customItem(String tamil) => PracticeItem(
        id: '$_customPrefix${tamil.runes.join('_')}',
        target: tamil,
        locale: 'ta-IN',
      );

  /// The word behind a custom Family Voice key, or null for any other key.
  static String? customWordFromKey(String key) {
    if (!key.startsWith(_customPrefix) || !key.endsWith('_ta')) return null;
    final body = key.substring(_customPrefix.length, key.length - 3);
    final codes = body.split('_').map(int.tryParse).toList();
    if (codes.isEmpty || codes.any((c) => c == null || c < 0x0B80 || c > 0x0BFF)) {
      return null;
    }
    return String.fromCharCodes(codes.cast<int>());
  }

  /// The parent's recorded custom words, as practice items.
  static List<PracticeItem> customWords(FamilyVoiceStore store) => [
        for (final key in store.recorded.value)
          if (customWordFromKey(key) case final w?) customItem(w),
      ];

  /// Every Tamil target the app already has (picture words, sounds,
  /// sentences), so suggestions never repeat one.
  static Set<String> catalogTargets() => {
        for (final i in [
          ...PracticeCatalog.familyWords(language: Language.tamil),
          ...PracticeCatalog.familySounds(language: Language.tamil),
          ...PracticeCatalog.familySentences(language: Language.tamil),
        ])
          i.target,
      };

  /// Words with [letter] that have something to score against: the
  /// parent's own recordings first (custom words included), then sample
  /// voices. At most [maxWords].
  static List<PracticeItem> wordsFor(String letter, {FamilyVoiceStore? store}) {
    final s = store ?? FamilyVoiceStore.instance;
    final pool = [
      ...customWords(s),
      ...PracticeCatalog.familyWords(language: Language.tamil),
    ].where((i) => baseLetters(i.target).contains(letter));
    final own = [for (final i in pool) if (s.has(i.voiceKey)) i];
    final sample = [for (final i in pool) if (!s.has(i.voiceKey) && s.hasReference(i.voiceKey)) i];
    return [...own, ...sample].take(maxWords).toList();
  }
}
