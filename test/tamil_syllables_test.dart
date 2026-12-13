import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/data/learning/sound_tips.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/mismatch_hint.dart';
import 'package:vernacura/logic/scoring/mismatch.dart';
import 'package:vernacura/logic/tamil_syllables.dart';

Mismatch _at(double p) => Mismatch(
      part: partFor(p),
      position: p,
      from: (p - 0.1).clamp(0, 1),
      to: (p + 0.1).clamp(0, 1),
      ratio: 2,
    );

void main() {
  group('letters and syllables', () {
    test('a consonant with its vowel sign or pulli is one letter', () {
      expect(tamilLetters('பழம்'), ['ப', 'ழ', 'ம்']);
      expect(tamilLetters('யானை'), ['யா', 'னை']);
      expect(tamilLetters('கொடி'), ['கொ', 'டி']);
      expect(tamilLetters('அம்மா வா'), ['அ', 'ம்', 'மா', 'வா']);
    });

    test('closing pulli consonants join the syllable before them', () {
      expect(tamilSyllables('பழம்'), ['ப', 'ழம்']);
      expect(tamilSyllables('அம்மா'), ['அம்', 'மா']);
      expect(tamilSyllables('தண்ணீர்'), ['தண்', 'ணீர்']);
      expect(tamilSyllables('பால்'), ['பால்']);
      expect(tamilSyllables('ஸ்கூல்'), ['ஸ்கூல்']);
      expect(tamilSyllables('cat'), isEmpty);
    });

    test('onset and base letters', () {
      expect(onsetLetter('ழம்'), 'ழ');
      expect(onsetLetter('அம்'), 'அ');
      expect(onsetLetter('கொ'), 'க');
      expect(baseLetters('வாழைப்பழம்'), {'வ', 'ழ', 'ப', 'ம'});
    });

    test('isTamilWord accepts one Tamil word only', () {
      expect(isTamilWord('பழம்'), isTrue);
      expect(isTamilWord('அம்மா வா'), isFalse);
      expect(isTamilWord('palam'), isFalse);
      expect(isTamilWord('பழம்1'), isFalse);
      expect(isTamilWord(''), isFalse);
      expect(isTamilWord('்'), isFalse);
    });
  });

  group('approxSyllableAt', () {
    test('spreads syllables over the speech', () {
      expect(approxSyllableAt('பழம்', 0.1)!.syllable, 'ப');
      expect(approxSyllableAt('பழம்', 0.9)!.syllable, 'ழம்');
      expect(approxSyllableAt('யானை', 0.2)!.syllable, 'யா');
      expect(approxSyllableAt('யானை', 1.0)!.syllable, 'னை');
      expect(approxSyllableAt('cat', 0.5), isNull);
    });

    test('spans cover 0..1 in order', () {
      final a = approxSyllableAt('பழம்', 0.1)!;
      final b = approxSyllableAt('பழம்', 0.9)!;
      expect(a.from, 0);
      expect(a.to, closeTo(b.from, 1e-9));
      expect(b.to, closeTo(1, 1e-9));
      // The closed syllable takes more of the word.
      expect(b.to - b.from, greaterThan(a.to - a.from));
    });

    test('snippets read inside the word', () {
      expect(syllableSnippet('பழம்', 1), '…ழம்');
      expect(syllableSnippet('யானை', 0), 'யா…');
      expect(syllableSnippet('வாழைப்பழம்', 1), '…ழைப்…');
      expect(syllableSnippet('பால்', 0), 'பால்');
    });
  });

  group('describeMismatch', () {
    setUp(() => LanguageService.setLanguage(Language.english));
    tearDown(() => LanguageService.setLanguage(Language.english));

    test('the end of பழம் reads as ழம், with the ழ tip', () {
      final h = describeMismatch('பழம்', _at(0.85));
      expect(h.part, WordPart.end);
      expect(h.snippet, '…ழம்');
      expect(h.letter, 'ழ');
      expect(h.tip, SoundTips.table['ழ']);
      expect(h.line,
          'The end of the word ("…ழம்") sounded different. Tip: ${SoundTips.table['ழ']!.en}');
      expect(h.line.contains(RegExp(r'\d')), isFalse);
      // Plays that syllable, a little padded.
      expect(h.from, lessThan(0.85));
      expect(h.to, 1);
    });

    test('in Tamil', () {
      LanguageService.setLanguage(Language.tamil);
      final h = describeMismatch('யானை', _at(0.1));
      expect(h.line, startsWith('சொல்லின் தொடக்கம் ("யா…") கொஞ்சம் வேறுபட்டு ஒலித்தது.'));
    });

    test('an English word gets the part and the generic tip', () {
      final h = describeMismatch('Cat', _at(0.5));
      expect(h.snippet, isNull);
      expect(h.letter, isNull);
      expect(h.tip, SoundTips.generic);
      expect(h.line, startsWith('The middle of the word sounded different.'));
    });
  });

  test('every tip has both languages and no medical words', () {
    for (final t in [...SoundTips.table.values, SoundTips.generic]) {
      expect(t.en.trim(), isNotEmpty);
      expect(t.ta.trim(), isNotEmpty);
      for (final w in ['cure', 'disorder', 'diagnos', 'treat', 'therap']) {
        expect(t.en.toLowerCase().contains(w), isFalse, reason: '${t.letter}: $w');
      }
    }
    for (final l in ['ழ', 'ள', 'ல', 'ர', 'ற', 'ண', 'ன', 'ந', 'ட', 'த', 'ச', 'க', 'ப']) {
      expect(SoundTips.has(l), isTrue, reason: l);
    }
    expect(SoundTips.forLetter('ய'), SoundTips.generic);
  });
}
