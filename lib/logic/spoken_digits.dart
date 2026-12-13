// Spoken phone numbers -> digits (Tamil, English, Tanglish). Used only for
// the mobile number field; passwords are never taken by voice.

import 'package:vernacura/logic/voice_commands.dart' show normaliseCommandText;

const Map<String, int> _digitWords = {
  // English
  'zero': 0, 'oh': 0, 'o': 0, 'one': 1, 'two': 2, 'to': 2, 'too': 2,
  'three': 3, 'four': 4, 'for': 4, 'five': 5, 'six': 6, 'seven': 7,
  'eight': 8, 'nine': 9,
  // English as the ta-IN recogniser writes it
  'ஜீரோ': 0, 'ஒன்': 1, 'டூ': 2, 'த்ரீ': 3, 'திரீ': 3, 'ஃபோர்': 4, 'போர்': 4,
  'ஃபைவ்': 5, 'பைவ்': 5, 'சிக்ஸ்': 6, 'செவன்': 7, 'எய்ட்': 8, 'நைன்': 9,
  // Tamil
  'பூஜ்ஜியம்': 0, 'பூஜ்யம்': 0, 'சைபர்': 0, 'சுழியம்': 0,
  'ஒன்று': 1, 'ஒண்ணு': 1, 'ஒன்னு': 1,
  'இரண்டு': 2, 'ரெண்டு': 2, 'இரெண்டு': 2,
  'மூன்று': 3, 'மூணு': 3, 'மூனு': 3,
  'நான்கு': 4, 'நாலு': 4,
  'ஐந்து': 5, 'அஞ்சு': 5, 'அஞ்சி': 5,
  'ஆறு': 6,
  'ஏழு': 7,
  'எட்டு': 8,
  'ஒன்பது': 9, 'ஒம்பது': 9,
  // Tanglish
  'onnu': 1, 'rendu': 2, 'moonu': 3, 'naalu': 4, 'anju': 5, 'aaru': 6,
  'ezhu': 7, 'ettu': 8, 'onbadhu': 9, 'ombadhu': 9,
};

const Map<String, int> _repeatWords = {
  'double': 2, 'டபுள்': 2, 'triple': 3, 'ட்ரிபிள்': 3, 'டிரிபிள்': 3,
};

const _tamilDigits = '௦௧௨௩௪௫௬௭௮௯';

/// The digits in a spoken number: "nine eight double four ..." or
/// "ஒன்பது எட்டு நாலு ..." or "98765 43210" -> "98444...". Unknown words
/// are skipped. At most [maxDigits] digits.
String spokenDigits(String heard, {int maxDigits = 10}) {
  final out = StringBuffer();
  var repeat = 1;
  void add(int d) {
    for (var i = 0; i < repeat; i++) {
      if (out.length < maxDigits) out.write(d);
    }
    repeat = 1;
  }

  for (final word in normaliseCommandText(heard).split(' ')) {
    if (word.isEmpty) continue;
    final rep = _repeatWords[word];
    if (rep != null) {
      repeat = rep;
      continue;
    }
    final d = _digitWords[word];
    if (d != null) {
      add(d);
      continue;
    }
    // Digits written as digits (ASCII or Tamil), maybe several at once.
    final digits = [
      for (final ch in word.split(''))
        if (RegExp(r'[0-9]').hasMatch(ch))
          int.parse(ch)
        else if (_tamilDigits.contains(ch))
          _tamilDigits.indexOf(ch),
    ];
    if (digits.isNotEmpty) {
      if (digits.length == 1) {
        add(digits.first);
      } else {
        repeat = 1;
        for (final x in digits) {
          add(x);
        }
      }
    }
  }
  return out.toString();
}
