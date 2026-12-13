import 'dart:io' show Directory, File;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Reads a bundled asset as bytes. Replaced in tests.
typedef AssetBytesLoader = Future<List<int>> Function(String asset);

/// All reference takes for one key, and whether they are the bundled
/// sample voice rather than the parent's own recording.
typedef FamilyReferences = ({List<List<int>> takes, bool sample});

/// What to play as the model for a key: a file on the phone (the parent's
/// take 1) or a bundled asset (the sample voice's take 1).
typedef FamilyModel = ({String path, bool isAsset, bool sample});

/// Family Voice: a parent's own recordings of the practice words, kept
/// ONLY on this device (app documents folder, never uploaded to the cloud).
///
/// Up to two takes per recordable item, named by the item's stable voice key
/// (`PracticeItem.voiceKey`, e.g. `kid_cat_ta`): `<key>.wav` is take 1 (the
/// single file older versions saved) and `<key>_2.wav` is take 2. Voice keys
/// always end in a language code, so a file ending in `_2` is never a key of
/// its own. The set of recorded keys is held in memory so screens and the
/// catalog can ask "is there a family recording?" synchronously.
///
/// When the parent says "correct" over a child's try, that try is kept as
/// an extra reference for the word: `<key>.extra1.wav` and so on, newest
/// last, at most [maxExtras]. Extras are only ever added to the target
/// word's references when scoring ([extrasFor]); they never make a key
/// "recorded", never join another word's comparison list, and never count
/// as the parent's voice.
///
/// A few Tamil words also have a bundled "sample voice" (synthetic speech,
/// see `assets/sample_voice/NOTICE.md`), so a fresh install can practise
/// before a parent has recorded anything. Samples are used only while
/// [sampleVoices] is on, and a parent's own recording always wins.
class FamilyVoiceStore {
  FamilyVoiceStore._() : _loadAsset = _bundleBytes;

  /// Store rooted in [dir], with sample assets read by [loadAsset] — used by
  /// tests.
  @visibleForTesting
  FamilyVoiceStore.forDirectory(Directory dir, {AssetBytesLoader? loadAsset})
      : _dir = dir,
        _loadAsset = loadAsset ?? _bundleBytes;

  static final FamilyVoiceStore instance = FamilyVoiceStore._();

  Directory? _dir;
  final AssetBytesLoader _loadAsset;

  static Future<List<int>> _bundleBytes(String asset) async =>
      (await rootBundle.load(asset)).buffer.asUint8List();

  /// Keys that have a parent's recording. Listen to rebuild progress counts.
  final recorded = ValueNotifier<Set<String>>(const {});

  /// Whether words without a parent's recording may use the bundled sample
  /// voice. Off until the parent chooses "Try it with sample voices".
  /// Change it with [setSampleVoices] so the choice is saved.
  final sampleVoices = ValueNotifier<bool>(false);

  /// Recordings need a real file system (not the web build).
  bool get isSupported => !kIsWeb;

  /// Recordings shorter than this are a mis-tap (~0.25 s of 16 kHz mono WAV).
  static const minBytes = 8000;

  /// How many takes are kept per key.
  static const maxTakes = 2;

  /// Preference key for [sampleVoices].
  static const samplePrefKey = 'familyVoice.sampleVoices';

  /// Bundled sample takes per voice key. Only the Tamil words of the kids
  /// pack that the web prototype's sample family used.
  static const sampleAssets = <String, List<String>>{
    'kid_mother_ta': [
      'assets/sample_voice/amma-1.wav',
      'assets/sample_voice/amma-2.wav',
    ],
    'kid_father_ta': [
      'assets/sample_voice/appa-1.wav',
      'assets/sample_voice/appa-2.wav',
    ],
    'kid_milk_ta': [
      'assets/sample_voice/paal-1.wav',
      'assets/sample_voice/paal-2.wav',
    ],
    'kid_flower_ta': [
      'assets/sample_voice/poo-1.wav',
      'assets/sample_voice/poo-2.wav',
    ],
    'kid_fish_ta': [
      'assets/sample_voice/meen-1.wav',
      'assets/sample_voice/meen-2.wav',
    ],
  };

  static const _takeTwoSuffix = '_2';

  /// How many approved child tries are kept per key.
  static const maxExtras = 3;

  /// File name of extra reference [n] (1-based) for [key]. Keys never hold
  /// a dot, so these never read as a key of their own.
  static String extraFileName(String key, int n) => '${_stem(key)}.extra$n.wav';

  /// File-safe form of a key: ids are ASCII already, this is belt and braces.
  static String fileNameFor(String key) => '${_stem(key)}.wav';

  /// File name of take [take] (1 or 2) for [key].
  static String takeFileName(String key, int take) =>
      take <= 1 ? fileNameFor(key) : '${_stem(key)}$_takeTwoSuffix.wav';

  static String _stem(String key) =>
      key.toLowerCase().replaceAll(RegExp(r'[^a-z0-9_]+'), '_');

  Future<Directory?> _folder() async {
    if (!isSupported) return null;
    if (_dir == null) {
      final docs = await getApplicationDocumentsDirectory();
      _dir = Directory('${docs.path}/family_voice');
    }
    if (!await _dir!.exists()) await _dir!.create(recursive: true);
    return _dir;
  }

  /// Reads the sample setting and which recordings exist. Safe to call more
  /// than once.
  Future<void> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      sampleVoices.value = prefs.getBool(samplePrefKey) ?? false;
    } catch (e) {
      debugPrint('Family voice settings load failed: $e');
    }
    try {
      final dir = await _folder();
      if (dir == null) return;
      final keys = <String>{};
      await for (final f in dir.list()) {
        final name = f.uri.pathSegments.last;
        if (f is File && name.endsWith('.wav')) {
          final stem = name.substring(0, name.length - 4);
          // Take 2 files belong to the key without the suffix; extras
          // (with a dot) are not the parent's recording.
          if (!stem.endsWith(_takeTwoSuffix) && !stem.contains('.')) {
            keys.add(stem);
          }
        }
      }
      recorded.value = keys;
    } catch (e) {
      debugPrint('Family voice load failed: $e');
    }
  }

  /// Turns the sample voices on or off and remembers the choice.
  Future<void> setSampleVoices(bool on) async {
    sampleVoices.value = on;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(samplePrefKey, on);
    } catch (e) {
      debugPrint('Family voice settings save failed: $e');
    }
  }

  /// True when the parent has recorded [key] themselves.
  bool has(String key) => recorded.value.contains(_stem(key));

  /// True when a bundled sample voice exists for [key], whether or not
  /// sample voices are switched on.
  bool hasSample(String key) => sampleAssets.containsKey(key);

  /// Every other word with something to score against (the parent's own
  /// recordings, plus sample voices while they are on), [exceptKey] left
  /// out. The scorer compares an attempt with these too, so a different
  /// word than the target scores low even in the same voice.
  Set<String> otherReferenceKeys(String exceptKey) {
    final skip = _stem(exceptKey);
    return {
      ...recorded.value,
      if (sampleVoices.value) ...sampleAssets.keys,
    }..remove(skip);
  }

  /// True when [key] will use the sample voice: there is no parent's
  /// recording, sample voices are on, and a sample exists.
  bool usesSample(String key) =>
      !has(key) && sampleVoices.value && hasSample(key);

  /// True when there is something to score against for [key]: the parent's
  /// own recording, or a sample voice that is switched on.
  bool hasReference(String key) => has(key) || usesSample(key);

  /// How many of [keys] have a parent's recording (samples do not count).
  int countRecorded(Iterable<String> keys) => keys.where(has).length;

  /// How many of [keys] currently use the sample voice.
  int countSamples(Iterable<String> keys) => keys.where(usesSample).length;

  /// Path of take 1 of the parent's recording for [key], or null if there
  /// is none.
  Future<String?> pathFor(String key) async {
    final paths = await pathsFor(key);
    return paths.isEmpty ? null : paths.first;
  }

  /// Paths of every take the parent recorded for [key] (take 1 first).
  /// Empty when there is none.
  Future<List<String>> pathsFor(String key) async {
    if (!has(key)) return const [];
    final dir = await _folder();
    if (dir == null) return const [];
    final out = <String>[];
    for (var take = 1; take <= maxTakes; take++) {
      final f = File('${dir.path}/${takeFileName(key, take)}');
      if (await f.exists()) out.add(f.path);
    }
    return out;
  }

  /// Take 1 of the parent's recording for [key], or null.
  Future<List<int>?> bytesFor(String key) async {
    final p = await pathFor(key);
    if (p == null) return null;
    try {
      return await File(p).readAsBytes();
    } catch (_) {
      return null;
    }
  }

  /// Every reference take for [key]: the parent's own takes first; when
  /// there are none and [allowSample] is true and sample voices are on, the
  /// bundled sample takes, with `sample: true`. `takes` is empty when there
  /// is nothing to score against.
  Future<FamilyReferences> referencesFor(
    String key, {
    bool allowSample = true,
  }) async {
    final own = <List<int>>[];
    for (final p in await pathsFor(key)) {
      try {
        own.add(await File(p).readAsBytes());
      } catch (e) {
        debugPrint('Family voice read failed: $e');
      }
    }
    if (own.isNotEmpty) return (takes: own, sample: false);
    if (allowSample && usesSample(key)) {
      final takes = <List<int>>[];
      for (final asset in sampleAssets[key]!) {
        try {
          takes.add(await _loadAsset(asset));
        } catch (e) {
          debugPrint('Sample voice load failed: $e');
        }
      }
      if (takes.isNotEmpty) return (takes: takes, sample: true);
    }
    return (takes: const <List<int>>[], sample: false);
  }

  /// What to play as the model for [key]: the parent's take 1 as a file, or
  /// (when sample voices are on and [allowSample]) the sample's take 1 as a
  /// bundled asset path such as `assets/sample_voice/amma-1.wav`. Null when
  /// neither exists.
  Future<FamilyModel?> modelFor(String key, {bool allowSample = true}) async {
    final own = await pathFor(key);
    if (own != null) return (path: own, isAsset: false, sample: false);
    if (allowSample && usesSample(key)) {
      return (path: sampleAssets[key]!.first, isAsset: true, sample: true);
    }
    return null;
  }

  /// Saves (or replaces) a single take for [key]; any older take 2 is
  /// removed so the two never come from different sittings. Returns false
  /// if the recording is too short or the write failed.
  Future<bool> save(String key, List<int> wavBytes) => saveTakes(key, [wavBytes]);

  /// Saves (or replaces) one or two takes for [key]. Nothing is written if
  /// any take is too short. Returns false if nothing was saved.
  Future<bool> saveTakes(String key, List<List<int>> takes) async {
    if (takes.isEmpty || takes.length > maxTakes) return false;
    if (takes.any((t) => t.length < minBytes)) return false;
    try {
      final dir = await _folder();
      if (dir == null) return false;
      for (var take = 1; take <= maxTakes; take++) {
        final f = File('${dir.path}/${takeFileName(key, take)}');
        if (take <= takes.length) {
          await f.writeAsBytes(takes[take - 1], flush: true);
        } else if (await f.exists()) {
          await f.delete();
        }
      }
      recorded.value = {...recorded.value, _stem(key)};
      return true;
    } catch (e) {
      debugPrint('Family voice save failed: $e');
      return false;
    }
  }

  /// Keeps a child's try that the parent marked correct as an extra
  /// reference for [key]. The oldest is dropped beyond [maxExtras].
  /// Returns false if it is too short or the write failed.
  Future<bool> saveExtra(String key, List<int> wavBytes) async {
    if (wavBytes.length < minBytes) return false;
    try {
      final dir = await _folder();
      if (dir == null) return false;
      File f(int n) => File('${dir.path}/${extraFileName(key, n)}');
      var count = 0;
      while (count < maxExtras && await f(count + 1).exists()) {
        count++;
      }
      if (count == maxExtras) {
        // Full: shift down so the newest is always the last.
        await f(1).delete();
        for (var n = 2; n <= maxExtras; n++) {
          await f(n).rename(f(n - 1).path);
        }
        count--;
      }
      await f(count + 1).writeAsBytes(wavBytes, flush: true);
      return true;
    } catch (e) {
      debugPrint('Family voice extra save failed: $e');
      return false;
    }
  }

  /// The approved child tries kept for [key], oldest first. Empty when
  /// there are none.
  Future<List<List<int>>> extrasFor(String key) async {
    final out = <List<int>>[];
    try {
      final dir = await _folder();
      if (dir == null) return out;
      for (var n = 1; n <= maxExtras; n++) {
        final f = File('${dir.path}/${extraFileName(key, n)}');
        if (!await f.exists()) break;
        out.add(await f.readAsBytes());
      }
    } catch (e) {
      debugPrint('Family voice extra read failed: $e');
    }
    return out;
  }

  /// Deletes every take of the parent's recording for [key], and its
  /// extras. A sample voice, if any and switched on, is used again
  /// afterwards.
  Future<void> delete(String key) async {
    try {
      final dir = await _folder();
      if (dir == null) return;
      for (var take = 1; take <= maxTakes; take++) {
        final f = File('${dir.path}/${takeFileName(key, take)}');
        if (await f.exists()) await f.delete();
      }
      for (var n = 1; n <= maxExtras; n++) {
        final f = File('${dir.path}/${extraFileName(key, n)}');
        if (await f.exists()) await f.delete();
      }
    } catch (e) {
      debugPrint('Family voice delete failed: $e');
    }
    recorded.value = {...recorded.value}..remove(_stem(key));
  }

  /// Removes every family recording on this phone and turns the sample
  /// voices off (account deletion).
  Future<void> deleteAll() async {
    try {
      final dir = await _folder();
      if (dir != null && await dir.exists()) await dir.delete(recursive: true);
    } catch (e) {
      debugPrint('Family voice delete-all failed: $e');
    }
    recorded.value = const {};
    await setSampleVoices(false);
  }
}
