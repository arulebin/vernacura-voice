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
  VoiceCommand.next: ['அடுத்தது', 'அடுத்து', 'அடுத்த', 'நெக்ஸ்ட்', 'next'],
  VoiceCommand.again: [
    'மறுபடியும்',
    'மறுபடி',
    'இன்னொரு தடவ',
    'இன்னொரு தடவை',
    'திரும்ப',
    'அகெய்ன்',
    'again',
    'repeat',
    'one more time',
  ],
  // Not "star": parents say it as praise, and "correct" permanently adds a
  // reference recording for the word.
  VoiceCommand.correct: ['கரெக்ட்', 'கரெக்ட்டு', 'correct'],
  VoiceCommand.pause: ['நிறுத்து', 'போதும்', 'ஸ்டாப்', 'stop', 'pause'],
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
    'எஸ்',
  ],
  VoiceCommand.no: ['வேண்டாம்', 'வேணாம்', 'இல்ல', 'இல்லை', 'நோ', 'no', 'nope'],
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

class _Entry {
  const _Entry(this.command, this.phrase, this.latin);
  final VoiceCommand command;
  final String phrase;
  final bool latin;
}

class _Hit {
  const _Hit(this.command, this.start, this.end);
  final VoiceCommand command;
  final int start;
  final int end;
  int get length => end - start;
}

final List<_Entry> _entries = [
  for (final e in voiceLexicon.entries)
    for (final p in e.value)
      () {
        final phrase = normaliseCommandText(p);
        return _Entry(e.key, phrase, _latin.hasMatch(phrase));
      }(),
];

/// Returns the command (one of [allowed]) that [transcript] asks for, or
/// null.
///
/// Only short utterances (at most [maxCommandWords] words) that contain a
/// listed phrase count. English phrases must be whole words. Tamil phrases
/// must start a word and may carry a suffix ("அடுத்ததுக்கு"), but may not
/// stop in the middle of a letter. When matches overlap, the longest wins;
/// if two different commands remain, the input is ambiguous and the result
/// is null. [allowed] defaults to every command.
VoiceCommand? matchCommand(
  String? transcript, [
  Iterable<VoiceCommand>? allowed,
]) {
  final text = normaliseCommandText(transcript);
  if (text.isEmpty) return null;
  if (text.split(' ').length > maxCommandWords) return null;
  final allow = (allowed ?? VoiceCommand.values).toSet();
  final hits = <_Hit>[];
  for (final entry in _entries) {
    if (!allow.contains(entry.command)) continue;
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
      hits.add(_Hit(entry.command, at, end));
    }
  }
  if (hits.isEmpty) return null;
  // Drop any hit that sits inside a longer one (for example "ஸ்டார்"
  // inside "ஸ்டார்ட்").
  final kept = hits.where((h) => !hits.any((o) =>
      !identical(o, h) &&
      o.length > h.length &&
      o.start <= h.start &&
      o.end >= h.end));
  final commands = kept.map((h) => h.command).toSet();
  return commands.length == 1 ? commands.first : null;
}
