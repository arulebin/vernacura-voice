// Splitting a Tamil word into the units a parent would point at, and an
// approximate mapping from "a point in the recording" to one of them.
//
// A letter here is a grapheme cluster: a consonant with its vowel sign or
// pulli (கா, ம்), or an independent vowel (அ). A syllable is a letter plus
// any pulli consonants that close it (பழம் = ப + ழம்), so the "end of the
// word" in பழம் reads as "…ழம்", not as a lone ம்.
//
// Pure Dart: no Flutter imports.

bool _isVowel(int r) => r >= 0x0B85 && r <= 0x0B94;
bool _isConsonant(int r) => r >= 0x0B95 && r <= 0x0BB9;
bool _isSign(int r) => (r >= 0x0BBE && r <= 0x0BCD) || r == 0x0BD7;
const _pulli = 0x0BCD;
const _aytham = 0x0B83;

/// Long vowels and long vowel signs: these letters take a little longer.
const _long = {
  0x0B86, 0x0B88, 0x0B8A, 0x0B8F, 0x0B90, 0x0B93, 0x0B94, // ஆ ஈ ஊ ஏ ஐ ஓ ஔ
  0x0BBE, 0x0BC0, 0x0BC2, 0x0BC7, 0x0BC8, 0x0BCB, 0x0BCC, 0x0BD7,
};

/// True when [s] holds at least one Tamil letter and nothing but Tamil
/// letters (no spaces, digits, Latin or punctuation).
bool isTamilWord(String s) =>
    s.isNotEmpty &&
    s.runes.every((r) => _isVowel(r) || _isConsonant(r) || _isSign(r) || r == _aytham) &&
    s.runes.any((r) => _isVowel(r) || _isConsonant(r));

/// Grapheme clusters of the Tamil letters in [word]; anything else (spaces,
/// Latin, punctuation) is skipped.
List<String> tamilLetters(String word) {
  final out = <String>[];
  final cur = StringBuffer();
  void flush() {
    if (cur.isNotEmpty) out.add(cur.toString());
    cur.clear();
  }

  for (final r in word.runes) {
    if (_isVowel(r) || _isConsonant(r) || r == _aytham) {
      flush();
      cur.writeCharCode(r);
    } else if (_isSign(r)) {
      if (cur.isNotEmpty) cur.writeCharCode(r);
    } else {
      flush();
    }
  }
  flush();
  return out;
}

bool _closed(String letter) {
  final r = letter.runes.toList();
  return (r.length == 2 && _isConsonant(r[0]) && r[1] == _pulli) ||
      (r.length == 1 && r[0] == _aytham);
}

/// Syllables of [word]: each letter with its closing pulli consonants
/// (பழம் → ப, ழம்; அம்மா → அம், மா). A word that opens with pulli
/// consonants keeps them on its first syllable (ஸ்கூல் → ஸ்கூல்).
List<String> tamilSyllables(String word) {
  final out = <String>[];
  var openOnly = false; // the last unit is only pulli consonants so far
  for (final l in tamilLetters(word)) {
    if (out.isEmpty) {
      out.add(l);
      openOnly = _closed(l);
    } else if (_closed(l) || openOnly) {
      out[out.length - 1] += l;
      openOnly = openOnly && _closed(l);
    } else {
      out.add(l);
    }
  }
  return out;
}

/// The sound a syllable starts with, as a base letter: the consonant
/// without its vowel sign (ழம் → ழ), or the vowel itself (அம் → அ).
/// Empty when there is none.
String onsetLetter(String syllable) {
  for (final r in syllable.runes) {
    if (_isVowel(r) || _isConsonant(r)) return String.fromCharCode(r);
  }
  return '';
}

/// Base letters (consonants and independent vowels) that occur in [word].
Set<String> baseLetters(String word) => {
      for (final r in word.runes)
        if (_isVowel(r) || _isConsonant(r)) String.fromCharCode(r),
    };

double _weight(String syllable) {
  var w = 1.0;
  final letters = tamilLetters(syllable);
  if (letters.isEmpty) return w;
  if (letters.first.runes.any(_long.contains)) w += 0.3;
  w += 0.4 * letters.skip(1).where(_closed).length;
  return w;
}

/// APPROXIMATE: which syllable of [word] is at [position] (0..1 of the
/// speech), assuming the syllables are spread over the recording in
/// proportion to a rough length (long vowels and closing consonants take a
/// little longer). Real speech is not that even, so this names the likely
/// syllable, not a measured one. Also returns that syllable's span as
/// fractions of the speech. Null when [word] has no Tamil letters.
({int index, String syllable, double from, double to})? approxSyllableAt(
    String word, double position) {
  final syl = tamilSyllables(word);
  if (syl.isEmpty) return null;
  final weights = syl.map(_weight).toList();
  final total = weights.fold<double>(0, (a, b) => a + b);
  final p = position.clamp(0.0, 1.0) * total;
  var start = 0.0;
  for (var i = 0; i < syl.length; i++) {
    final end = start + weights[i];
    if (p < end || i == syl.length - 1) {
      return (index: i, syllable: syl[i], from: start / total, to: end / total);
    }
    start = end;
  }
  return null;
}

/// The syllable at [index] as a parent reads it inside the word: "…ழம்"
/// at the end of பழம், "யா…" at the start of யானை, "…ல…" in the middle.
String syllableSnippet(String word, int index) {
  final syl = tamilSyllables(word);
  if (index < 0 || index >= syl.length) return '';
  return '${index > 0 ? '…' : ''}${syl[index]}${index < syl.length - 1 ? '…' : ''}';
}
