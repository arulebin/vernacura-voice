// Spoken parent commands: the word list and a pure matcher.
//
// Ported from the web prototype (src/voice/commands.js). No Flutter or
// platform code here, so it can be unit tested directly.

/// A command a parent can say instead of tapping a button.
enum VoiceCommand { next, again, correct, pause, yes, no, start }

/// The commands that count in the window after each feedback.
const sessionCommands = <VoiceCommand>[
  VoiceCommand.next,
  VoiceCommand.again,
  VoiceCommand.correct,
  VoiceCommand.pause,
];

/// The commands that count when the app asks a yes/no question.
const yesNoCommands = <VoiceCommand>[VoiceCommand.yes, VoiceCommand.no];

/// Words and phrases for each command.
///
/// Each list holds Tamil in Tamil script, English as the ta-IN recogniser
/// writes it in Tamil script, and plain English (what the en-IN recogniser
/// returns in English mode). One list serves both app languages.
const Map<VoiceCommand, List<String>> voiceLexicon = {
  VoiceCommand.next: [
    'அடுத்தது',
    'அடுத்து',
    'அடுத்த',
    'நெக்ஸ்ட்',
    'ஸ்கிப்',
    'next',
    'skip',
    'aduthu',
    'adutha',
    'aduththu',
    'aduthathu',
  ],
  VoiceCommand.again: [
    'மறுபடியும்',
    'மறுபடி',
    'இன்னொரு தடவ',
    'இன்னொரு தடவை',
    'இன்னொரு முறை',
    'திரும்ப',
    'அகெய்ன்',
    'ரிப்பீட்',
    'again',
    'repeat',
    'once more',
    'one more time',
    'marupadi',
    'marupadiyum',
    'innoru thadava',
    'thirumba',
  ],
  // Not "star": parents say it as praise, and "correct" permanently adds a
  // reference recording for the word.
  VoiceCommand.correct: ['கரெக்ட்', 'கரெக்ட்டு', 'correct'],
  VoiceCommand.pause: [
    'நிறுத்து',
    'நிறுத்திடு',
    'நிறுத்தலாம்',
    'போதும்',
    'ஸ்டாப்',
    'stop',
    'pause',
    'enough',
    'podhum',
    'pothum',
    'niruthu',
  ],
  VoiceCommand.yes: [
    'சரி',
    'ஆமா',
    'ஆமாம்',
    'ஓகே',
    'ok',
    'okay',
    'yes',
    'yeah',
    'yep',
    'haan',
    'aama',
    'aamaa',
    'aamam',
    'sari',
    'seri',
    'எஸ்',
    'ஹான்',
  ],
  VoiceCommand.no: [
    'வேண்டாம்',
    'வேணாம்',
    'இல்ல',
    'இல்லை',
    'நோ',
    'no',
    'nope',
    'vendam',
    'vendaam',
    'venam',
    'venaam',
    'illa',
    'illai',
    'nahi',
  ],
  VoiceCommand.start: ['ஆரம்பி', 'ஆரம்பிக்கலாம்', 'ஸ்டார்ட்', 'start'],
};

/// Longer utterances are treated as conversation, not a command.
const int maxCommandWords = 3;

final _invisible = RegExp('[​-‍⁠﻿­]');
final _punctuationOrSymbol = RegExp(r'[\p{P}\p{S}]', unicode: true);
final _spaces = RegExp(r'\s+');
final _latin = RegExp(r'^[a-z0-9 ]+$');
final _wordChar = RegExp(r'[\p{L}\p{N}\p{M}]', unicode: true);
final _mark = RegExp(r'\p{M}', unicode: true);

// Dart has no built-in Unicode normalisation. Recognisers almost always
// return composed text, but Tamil two-part vowel signs can arrive split, so
// compose the ones Tamil uses (the same result NFC gives).
const _tamilCompositions = {
  'ொ': 'ொ', // ொ
  'ோ': 'ோ', // ோ
  'ௌ': 'ௌ', // ௌ
  'ஔ': 'ஔ', // ஔ
};

String _composeTamil(String text) {
  var out = text;
  _tamilCompositions.forEach((pair, single) {
    out = out.replaceAll(pair, single);
  });
  return out;
}

/// Lowercases, composes Tamil vowel signs, drops zero-width characters and
/// punctuation or symbols, and collapses spaces.
String normaliseCommandText(String? text) {
  return _composeTamil(text ?? '')
      .toLowerCase()
      .replaceAll(_invisible, '')
      .replaceAll(_punctuationOrSymbol, ' ')
      .replaceAll(_spaces, ' ')
      .trim();
}

bool _isWordChar(String? ch) => ch != null && _wordChar.hasMatch(ch);
bool _isMark(String? ch) => ch != null && _mark.hasMatch(ch);

class _Entry<T> {
  const _Entry(this.key, this.phrase, this.latin);
  final T key;
  final String phrase;
  final bool latin;
}

class _Hit<T> {
  const _Hit(this.key, this.start, this.end);
  final T key;
  final int start;
  final int end;
  int get length => end - start;
}

List<_Entry<T>> _entriesOf<T>(Map<T, List<String>> lexicon) => [
      for (final e in lexicon.entries)
        for (final p in e.value)
          () {
            final phrase = normaliseCommandText(p);
            return _Entry<T>(e.key, phrase, _latin.hasMatch(phrase));
          }(),
    ];

final List<_Entry<VoiceCommand>> _entries = _entriesOf(voiceLexicon);

/// Every key of [entries] (restricted to [allow]) that [text] (already
/// normalised) asks for, after dropping hits that sit inside a longer one.
Set<T> _hitsIn<T>(String text, List<_Entry<T>> entries, Set<T>? allow) {
  final hits = <_Hit<T>>[];
  for (final entry in entries) {
    if (entry.phrase.isEmpty) continue;
    if (allow != null && !allow.contains(entry.key)) continue;
    var from = 0;
    while (from <= text.length) {
      final at = text.indexOf(entry.phrase, from);
      if (at < 0) break;
      from = at + 1;
      final end = at + entry.phrase.length;
      final before = at > 0 ? text[at - 1] : null;
      final after = end < text.length ? text[end] : null;
      if (_isWordChar(before)) continue; // must start a word
      if (entry.latin ? _isWordChar(after) : _isMark(after)) continue;
      hits.add(_Hit<T>(entry.key, at, end));
    }
  }
  // Drop any hit that sits inside a longer one (for example "ஸ்டார்"
  // inside "ஸ்டார்ட்").
  final kept = hits.where((h) => !hits.any((o) =>
      !identical(o, h) &&
      o.length > h.length &&
      o.start <= h.start &&
      o.end >= h.end));
  return kept.map((h) => h.key).toSet();
}

/// Every key of [lexicon] whose phrases appear in [transcript], with the
/// same rules as [matchCommand] (English whole words, Tamil word starts
/// with suffixes allowed, contained hits dropped). Empty when the text has
/// more than [maxWords] words.
Set<T> matchPhrases<T>(
  String? transcript,
  Map<T, List<String>> lexicon, {
  int maxWords = maxCommandWords,
}) {
  final text = normaliseCommandText(transcript);
  if (text.isEmpty) return <T>{};
  if (text.split(' ').length > maxWords) return <T>{};
  return _hitsIn(text, _entriesOf(lexicon), null);
}

/// Returns the command (one of [allowed]) that [transcript] asks for, or
/// null.
///
/// Only short utterances (at most [maxWords], by default
/// [maxCommandWords], words) that contain a listed phrase count. English
/// phrases must be whole words. Tamil phrases must start a word and may
/// carry a suffix ("அடுத்ததுக்கு"), but may not stop in the middle of a
/// letter. When matches overlap, the longest wins; if two different
/// commands remain, the input is ambiguous and the result is null.
/// [allowed] defaults to every command.
VoiceCommand? matchCommand(
  String? transcript, [
  Iterable<VoiceCommand>? allowed,
  int maxWords = maxCommandWords,
]) {
  final text = normaliseCommandText(transcript);
  if (text.isEmpty) return null;
  if (text.split(' ').length > maxWords) return null;
  final commands =
      _hitsIn(text, _entries, (allowed ?? VoiceCommand.values).toSet());
  return commands.length == 1 ? commands.first : null;
}
