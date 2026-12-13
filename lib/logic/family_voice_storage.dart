import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'scoring/dsp.dart' show targetRate;
import 'scoring/wav.dart';

/// Where Family Voice takes are kept. The store holds the logic (takes,
/// samples, generated marks); a backend only reads and writes the takes of
/// one stem (a file-safe voice key such as `kid_cat_ta`).
///
/// Two backends: files in the app documents folder (Android, iOS, desktop)
/// and the browser's local storage through shared_preferences (web).
abstract class FamilyVoiceStorage {
  /// Stems that have at least take 1.
  Future<Set<String>> stems();

  /// Every take of [stem], take 1 first. Empty when there is none.
  Future<List<Uint8List>> readTakes(String stem);

  /// File paths of the takes of [stem], take 1 first. Always empty for a
  /// backend without files (the web), so callers play from bytes instead.
  Future<List<String>> pathsOf(String stem);

  /// Replaces every take of [stem] with [takes]. Throws when the write
  /// fails (for example the browser's storage is full); then the takes that
  /// were there before are kept.
  Future<void> replace(String stem, List<List<int>> takes);

  /// Extra references of [stem] (children's tries the parent marked
  /// correct), oldest first. Empty when there is none.
  Future<List<Uint8List>> readExtras(String stem);

  /// Replaces the extra references of [stem] with [extras].
  Future<void> writeExtras(String stem, List<List<int>> extras);

  /// Removes every take of [stem], and its extras.
  Future<void> remove(String stem);

  /// Removes every take of every stem.
  Future<void> clear();
}

/// The browser's storage is full (or would be over the Family Voice budget).
class FamilyVoiceStorageFull implements Exception {
  const FamilyVoiceStorageFull(this.message);
  final String message;
  @override
  String toString() => 'FamilyVoiceStorageFull: $message';
}

/// The few key-value calls [PrefsFamilyVoiceStorage] needs. Wraps
/// shared_preferences in the app; replaced by a fake in tests.
abstract class FamilyVoiceKeyValue {
  Future<Set<String>> keys();
  Future<String?> get(String key);

  /// Returns false (or throws) when the value could not be stored.
  Future<bool> set(String key, String value);
  Future<void> remove(String key);
}

class _SharedPrefsKeyValue implements FamilyVoiceKeyValue {
  Future<SharedPreferences> get _prefs => SharedPreferences.getInstance();

  @override
  Future<Set<String>> keys() async => (await _prefs).getKeys();

  @override
  Future<String?> get(String key) async => (await _prefs).getString(key);

  @override
  Future<bool> set(String key, String value) async =>
      (await _prefs).setString(key, value);

  @override
  Future<void> remove(String key) async => (await _prefs).remove(key);
}

/// Web backend: each take is base64 WAV under `fv.<stem>.<take>` in the
/// browser's local storage, so recordings survive a page reload.
///
/// Local storage holds about 5 MB per site, so takes are kept as 16 kHz
/// mono 16-bit WAV (anything else is converted first) and the total is held
/// under [budgetChars] of base64 text. A write over the budget, or one the
/// browser refuses, throws [FamilyVoiceStorageFull].
class PrefsFamilyVoiceStorage implements FamilyVoiceStorage {
  PrefsFamilyVoiceStorage({
    FamilyVoiceKeyValue? store,
    this.budgetChars = defaultBudgetChars,
  }) : _kv = store ?? _SharedPrefsKeyValue();

  final FamilyVoiceKeyValue _kv;

  /// Most base64 characters all takes together may use.
  final int budgetChars;

  /// About 4.5 million characters: roughly 3.3 MB of WAV, about 100 s of
  /// speech, leaving room in the ~5 MB of local storage for the app's
  /// other settings.
  static const defaultBudgetChars = 4500000;

  static const prefix = 'fv.';

  static String keyFor(String stem, int take) => '$prefix$stem.$take';

  /// Extras live under their own prefix, so they never read as a take.
  static const extraPrefix = 'fve.';

  static String extraKeyFor(String stem, int n) => '$extraPrefix$stem.$n';

  Future<List<String>> _extraKeysOf(String stem) async {
    final keys = [
      for (final k in await _kv.keys())
        if (k.startsWith('$extraPrefix$stem.')) k,
    ];
    keys.sort(
      (a, b) => (int.tryParse(a.split('.').last) ?? 0).compareTo(
        int.tryParse(b.split('.').last) ?? 0,
      ),
    );
    return keys;
  }

  @override
  Future<List<Uint8List>> readExtras(String stem) async {
    final out = <Uint8List>[];
    for (final k in await _extraKeysOf(stem)) {
      final v = await _kv.get(k);
      if (v == null) continue;
      try {
        out.add(base64Decode(v));
      } catch (_) {}
    }
    return out;
  }

  @override
  Future<void> writeExtras(String stem, List<List<int>> extras) async {
    for (final k in await _extraKeysOf(stem)) {
      await _kv.remove(k);
    }
    for (var i = 0; i < extras.length; i++) {
      final ok = await _kv.set(
        extraKeyFor(stem, i + 1),
        base64Encode(compactWav(extras[i])),
      );
      if (!ok) {
        throw const FamilyVoiceStorageFull('The browser refused the write.');
      }
    }
  }

  /// Stem and take number of a storage key, or null for other keys.
  static (String, int)? parseKey(String key) {
    if (!key.startsWith(prefix)) return null;
    final dot = key.lastIndexOf('.');
    if (dot <= prefix.length) return null;
    final take = int.tryParse(key.substring(dot + 1));
    if (take == null || take < 1) return null;
    return (key.substring(prefix.length, dot), take);
  }

  Future<List<(String key, int take)>> _keysOf(String stem) async {
    final out = <(String, int)>[];
    for (final k in await _kv.keys()) {
      final p = parseKey(k);
      if (p != null && p.$1 == stem) out.add((k, p.$2));
    }
    out.sort((a, b) => a.$2.compareTo(b.$2));
    return out;
  }

  @override
  Future<Set<String>> stems() async {
    final out = <String>{};
    for (final k in await _kv.keys()) {
      final p = parseKey(k);
      if (p != null && p.$2 == 1) out.add(p.$1);
    }
    return out;
  }

  @override
  Future<List<Uint8List>> readTakes(String stem) async {
    final out = <Uint8List>[];
    for (final (k, _) in await _keysOf(stem)) {
      final v = await _kv.get(k);
      if (v == null) continue;
      try {
        out.add(base64Decode(v));
      } catch (e) {
        debugPrint('Family voice take unreadable: $e');
      }
    }
    return out;
  }

  @override
  Future<List<String>> pathsOf(String stem) async => const [];

  /// How many base64 characters the takes of every stem except [except] use.
  Future<int> _usedChars({String? except}) async {
    var used = 0;
    for (final k in await _kv.keys()) {
      final p = parseKey(k);
      if (p == null || p.$1 == except) continue;
      used += (await _kv.get(k))?.length ?? 0;
    }
    return used;
  }

  @override
  Future<void> replace(String stem, List<List<int>> takes) async {
    final encoded = [for (final t in takes) base64Encode(compactWav(t))];
    final adding = encoded.fold<int>(0, (n, s) => n + s.length);
    if (await _usedChars(except: stem) + adding > budgetChars) {
      throw const FamilyVoiceStorageFull(
        'Family Voice storage in this browser is full.',
      );
    }
    // Keep the old takes so a refused write can be undone.
    final old = <String, String>{};
    for (final (k, _) in await _keysOf(stem)) {
      final v = await _kv.get(k);
      if (v != null) old[k] = v;
    }
    try {
      for (var i = 0; i < encoded.length; i++) {
        final ok = await _kv.set(keyFor(stem, i + 1), encoded[i]);
        if (!ok) {
          throw const FamilyVoiceStorageFull('The browser refused the write.');
        }
      }
      for (final k in old.keys) {
        final take = parseKey(k)!.$2;
        if (take > encoded.length) await _kv.remove(k);
      }
    } catch (e) {
      // Undo: drop what was written, put the old takes back.
      for (var i = 0; i < encoded.length; i++) {
        try {
          await _kv.remove(keyFor(stem, i + 1));
        } catch (_) {}
      }
      for (final MapEntry(:key, :value) in old.entries) {
        try {
          await _kv.set(key, value);
        } catch (_) {}
      }
      if (e is FamilyVoiceStorageFull) rethrow;
      throw FamilyVoiceStorageFull('$e');
    }
  }

  @override
  Future<void> remove(String stem) async {
    for (final (k, _) in await _keysOf(stem)) {
      await _kv.remove(k);
    }
    for (final k in await _extraKeysOf(stem)) {
      await _kv.remove(k);
    }
  }

  @override
  Future<void> clear() async {
    for (final k in await _kv.keys()) {
      if (parseKey(k) != null || k.startsWith(extraPrefix)) {
        await _kv.remove(k);
      }
    }
  }
}

/// True when [bytes] is a 16 kHz mono 16-bit PCM WAV.
bool isCompactWav(List<int> bytes) {
  if (bytes.length < 44) return false;
  final b = bytes is Uint8List ? bytes : Uint8List.fromList(bytes);
  final d = ByteData.sublistView(b);
  String tag(int at) => String.fromCharCodes(b.sublist(at, at + 4));
  if (tag(0) != 'RIFF' || tag(8) != 'WAVE' || tag(12) != 'fmt ') return false;
  return d.getUint16(20, Endian.little) == 1 &&
      d.getUint16(22, Endian.little) == 1 &&
      d.getUint32(24, Endian.little) == targetRate &&
      d.getUint16(34, Endian.little) == 16;
}

/// [bytes] as 16 kHz mono 16-bit WAV: unchanged when it already is (or is
/// not a WAV at all), converted otherwise, so nothing bigger is stored.
Uint8List compactWav(List<int> bytes) {
  final b = bytes is Uint8List ? bytes : Uint8List.fromList(bytes);
  if (isCompactWav(b)) return b;
  try {
    return encodeWav(wavToPcm16k(b));
  } on WavFormatException {
    return b;
  } on RangeError {
    return b;
  }
}
