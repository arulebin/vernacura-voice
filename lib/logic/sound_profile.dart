import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/data/learning/sound_tips.dart';
import 'package:vernacura/logic/scoring/score.dart' show greatScore;
import 'package:vernacura/logic/tamil_syllables.dart';

/// One piece of evidence about a sound: the letter, the word it was in,
/// when, and whether the scorer pointed at it ([flagged]) or it was only in
/// a word that scored low.
class SoundEvent {
  const SoundEvent(this.letter, this.word, this.at, {required this.flagged});

  final String letter;
  final String word;
  final DateTime at;
  final bool flagged;

  List<Object> toJson() =>
      [letter, word, at.millisecondsSinceEpoch, flagged ? 1 : 0];

  static SoundEvent? fromJson(Object? v) {
    if (v is! List || v.length != 4) return null;
    final [l, w, t, f] = v;
    if (l is! String || w is! String || t is! int || f is! int) return null;
    return SoundEvent(l, w, DateTime.fromMillisecondsSinceEpoch(t), flagged: f == 1);
  }
}

/// Which sounds keep being hard for one child, from their recent tries.
///
/// Kept on the phone (shared_preferences), per profile. Only the last
/// [window] counts, and at most [maxEvents] are kept, so an old difficulty
/// fades out once the child has moved on.
class SoundProfile {
  SoundProfile(this.profileId);

  static final _byId = <String, SoundProfile>{};

  /// The shared profile for [profileId] (the signed-in child's uid).
  static SoundProfile of(String profileId) =>
      _byId.putIfAbsent(profileId, () => SoundProfile(profileId));

  @visibleForTesting
  static void resetForTest() => _byId.clear();

  final String profileId;

  /// Bumped on every change; listen to rebuild "Sounds to work on".
  final changes = ValueNotifier<int>(0);

  static const window = Duration(days: 21);
  static const maxEvents = 150;

  /// A try below this counts as a low-scoring word.
  static const lowScore = 50;

  /// A sound qualifies when the scorer pointed at it at least
  /// [minFlags] times across at least [minFlagWords] different words...
  static const minFlags = 3;
  static const minFlagWords = 2;

  /// ...or pointed at it at least once and it was in at least
  /// [minLowWords] different low-scoring words.
  static const minLowWords = 3;

  String get _prefKey => 'soundProfile.v1.$profileId';

  List<SoundEvent> _events = [];
  bool _loaded = false;

  List<SoundEvent> get events => List.unmodifiable(_events);

  Future<void> load() async {
    if (_loaded) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_prefKey);
      if (raw != null) {
        final list = jsonDecode(raw);
        if (list is List) {
          _events = [for (final v in list) ?SoundEvent.fromJson(v)];
        }
      }
    } catch (e) {
      debugPrint('Sound profile load failed: $e');
    }
    _loaded = true;
  }

  /// Notes one scored try of [word]. [flaggedLetter] is the letter the
  /// scorer pointed at (only for scores below "great"); the hard sounds in
  /// a word scoring below [lowScore] are noted too.
  Future<void> recordTry({
    required String word,
    required int score,
    String? flaggedLetter,
    DateTime? now,
  }) async {
    await load();
    final at = now ?? DateTime.now();
    final added = <SoundEvent>[
      if (flaggedLetter != null && flaggedLetter.isNotEmpty && score < greatScore)
        SoundEvent(flaggedLetter, word, at, flagged: true),
      if (score < lowScore)
        for (final l in baseLetters(word))
          if (SoundTips.has(l)) SoundEvent(l, word, at, flagged: false),
    ];
    if (added.isEmpty) return;
    _events = _prune([..._events, ...added], at);
    changes.value++;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
          _prefKey, jsonEncode([for (final e in _events) e.toJson()]));
    } catch (e) {
      debugPrint('Sound profile save failed: $e');
    }
  }

  static List<SoundEvent> _prune(List<SoundEvent> events, DateTime now) {
    final recent = events.where((e) => now.difference(e.at) <= window).toList();
    return recent.length <= maxEvents
        ? recent
        : recent.sublist(recent.length - maxEvents);
  }

  /// Up to 3 letters to work on, most evidence first (see [pick]).
  List<String> soundsToWorkOn({DateTime? now}) =>
      pick(_events, now ?? DateTime.now());

  /// The rule, on its own for tests: recent events only; a letter
  /// qualifies with [minFlags] flags over [minFlagWords] words, or one flag
  /// and [minLowWords] low-scoring words. Ranked by flags plus a third of a
  /// point per low-scoring try.
  static List<String> pick(List<SoundEvent> events, DateTime now, {int max = 3}) {
    final flags = <String, int>{};
    final flagWords = <String, Set<String>>{};
    final lows = <String, int>{};
    final lowWords = <String, Set<String>>{};
    for (final e in events) {
      if (now.difference(e.at) > window) continue;
      if (e.flagged) {
        flags.update(e.letter, (n) => n + 1, ifAbsent: () => 1);
        (flagWords[e.letter] ??= {}).add(e.word);
      } else {
        lows.update(e.letter, (n) => n + 1, ifAbsent: () => 1);
        (lowWords[e.letter] ??= {}).add(e.word);
      }
    }
    bool qualifies(String l) {
      final f = flags[l] ?? 0;
      if (f >= minFlags && (flagWords[l]?.length ?? 0) >= minFlagWords) return true;
      return f >= 1 && (lowWords[l]?.length ?? 0) >= minLowWords;
    }

    double weight(String l) => (flags[l] ?? 0) + (lows[l] ?? 0) / 3;
    final out = flags.keys.where(qualifies).toList()
      ..sort((a, b) {
        final c = weight(b).compareTo(weight(a));
        return c != 0 ? c : a.compareTo(b);
      });
    return out.take(max).toList();
  }
}
