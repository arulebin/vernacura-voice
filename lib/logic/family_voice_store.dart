import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:shared_preferences/shared_preferences.dart';

import 'family_voice_storage.dart';
import 'family_voice_storage_stub.dart'
    if (dart.library.io) 'family_voice_storage_io.dart';

/// Reads a bundled asset as bytes. Replaced in tests.
typedef AssetBytesLoader = Future<List<int>> Function(String asset);

/// All reference takes for one key, and whether they are the bundled
/// sample voice rather than the parent's own recording.
typedef FamilyReferences = ({List<List<int>> takes, bool sample});

/// What to play as the model for a key: a file on the phone (the parent's
/// take 1), the take's bytes when there is no file (the web build), or a
/// bundled asset (the sample voice's take 1).
typedef FamilyModel = ({
  String path,
  bool isAsset,
  bool sample,
  Uint8List? bytes,
});

/// Family Voice: a parent's own recordings of the practice words, kept
/// ONLY on this device (never uploaded to the cloud): files in the app
/// documents folder on a phone, the browser's local storage on the web
/// (see [FamilyVoiceStorage]).
///
/// Up to two takes per recordable item, named by the item's stable voice key
/// (`PracticeItem.voiceKey`, e.g. `kid_cat_ta`). The set of recorded keys is
/// held in memory so screens and the catalog can ask "is there a family
/// recording?" synchronously.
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
///
/// A word can also be "made from your voice": generated from the parent's
/// own recordings and kept only after the parent listened and approved it.
/// Those keys are in [generated] and lose the mark when the parent records
/// the word again or deletes it.
class FamilyVoiceStore {
  FamilyVoiceStore._() : _loadAsset = _bundleBytes, _storageOverride = null;

  /// Store over [storage], with sample assets read by [loadAsset] — used by
  /// tests.
  @visibleForTesting
  FamilyVoiceStore.withStorage(
    FamilyVoiceStorage storage, {
    AssetBytesLoader? loadAsset,
  }) : _storageOverride = storage,
       _loadAsset = loadAsset ?? _bundleBytes;

  static final FamilyVoiceStore instance = FamilyVoiceStore._();

  final FamilyVoiceStorage? _storageOverride;
  final AssetBytesLoader _loadAsset;

  /// Files on a phone, the browser's local storage on the web.
  late final FamilyVoiceStorage _storage =
      _storageOverride ??
      (kIsWeb ? PrefsFamilyVoiceStorage() : defaultFileStorage());

  static Future<List<int>> _bundleBytes(String asset) async =>
      (await rootBundle.load(asset)).buffer.asUint8List();

  /// Keys that have a parent's recording. Listen to rebuild progress counts.
  final recorded = ValueNotifier<Set<String>>(const {});

  /// Keys whose saved recording was made from the parent's voice (and
  /// approved by them) rather than recorded. Held as stems.
  final generated = ValueNotifier<Set<String>>(const {});

  /// Whether words without a parent's recording may use the bundled sample
  /// voice. Off until the parent chooses "Try it with sample voices".
  /// Change it with [setSampleVoices] so the choice is saved.
  final sampleVoices = ValueNotifier<bool>(false);

  /// Recordings can be kept on every platform: files on a phone, the
  /// browser's local storage on the web.
  bool get isSupported => true;

  /// Recordings shorter than this are a mis-tap (~0.25 s of 16 kHz mono WAV).
  static const minBytes = 8000;

  /// How many takes are kept per key.
  static const maxTakes = 2;

  /// Preference key for [sampleVoices].
  static const samplePrefKey = 'familyVoice.sampleVoices';

  /// Preference key for [generated].
  static const generatedPrefKey = 'familyVoice.generated';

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

  /// How many approved child tries are kept per key.
  static const maxExtras = 3;

  /// File name of extra reference [n] (1-based) for [key]. Keys never hold
  /// a dot, so these never read as a key of their own.
  static String extraFileName(String key, int n) =>
      '${stemOf(key)}.extra$n.wav';

  /// File-safe form of a key: ids are ASCII already, this is belt and braces.
  static String fileNameFor(String key) => '${stemOf(key)}.wav';

  /// File name of take [take] (1 or 2) for [key] in the file backend.
  static String takeFileName(String key, int take) =>
      take <= 1 ? fileNameFor(key) : '${stemOf(key)}_2.wav';

  /// File-safe stem of [key], as kept in [recorded] and [generated].
  static String stemOf(String key) =>
      key.toLowerCase().replaceAll(RegExp(r'[^a-z0-9_]+'), '_');

  /// Reads the settings and which recordings exist. Safe to call more
  /// than once.
  Future<void> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      sampleVoices.value = prefs.getBool(samplePrefKey) ?? false;
      generated.value =
          (prefs.getStringList(generatedPrefKey) ?? const <String>[]).toSet();
    } catch (e) {
      debugPrint('Family voice settings load failed: $e');
    }
    try {
      recorded.value = await _storage.stems();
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

  Future<void> _setGenerated(Set<String> stems) async {
    generated.value = stems;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(generatedPrefKey, stems.toList()..sort());
    } catch (e) {
      debugPrint('Family voice generated-mark save failed: $e');
    }
  }

  /// True when the parent has recorded [key] themselves.
  bool has(String key) => recorded.value.contains(stemOf(key));

  /// True when the saved recording of [key] was made from the parent's
  /// voice rather than recorded by them.
  bool isGenerated(String key) =>
      has(key) && generated.value.contains(stemOf(key));

  /// True when the parent recorded [key] with their own voice (not a
  /// sample voice, not made from their voice).
  bool hasOwnRecording(String key) => has(key) && !isGenerated(key);

  /// True when a bundled sample voice exists for [key], whether or not
  /// sample voices are switched on.
  bool hasSample(String key) => sampleAssets.containsKey(key);

  /// Every other word with something to score against (the parent's own
  /// recordings, plus sample voices while they are on), [exceptKey] left
  /// out. The scorer compares an attempt with these too, so a different
  /// word than the target scores low even in the same voice.
  Set<String> otherReferenceKeys(String exceptKey) {
    final skip = stemOf(exceptKey);
    return {...recorded.value, if (sampleVoices.value) ...sampleAssets.keys}
      ..remove(skip);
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
  /// is none or the takes are not files (the web build: use [bytesFor]).
  Future<String?> pathFor(String key) async {
    final paths = await pathsFor(key);
    return paths.isEmpty ? null : paths.first;
  }

  /// Paths of every take the parent recorded for [key] (take 1 first).
  /// Empty when there is none, and always on the web.
  Future<List<String>> pathsFor(String key) async {
    if (!has(key)) return const [];
    try {
      return await _storage.pathsOf(stemOf(key));
    } catch (e) {
      debugPrint('Family voice paths failed: $e');
      return const [];
    }
  }

  Future<List<Uint8List>> _ownTakes(String key) async {
    if (!has(key)) return const [];
    try {
      return await _storage.readTakes(stemOf(key));
    } catch (e) {
      debugPrint('Family voice read failed: $e');
      return const [];
    }
  }

  /// Take 1 of the parent's recording for [key], or null.
  Future<List<int>?> bytesFor(String key) async {
    final takes = await _ownTakes(key);
    return takes.isEmpty ? null : takes.first;
  }

  /// Every reference take for [key]: the parent's own takes first; when
  /// there are none and [allowSample] is true and sample voices are on, the
  /// bundled sample takes, with `sample: true`. `takes` is empty when there
  /// is nothing to score against.
  Future<FamilyReferences> referencesFor(
    String key, {
    bool allowSample = true,
  }) async {
    final own = await _ownTakes(key);
    if (own.isNotEmpty) return (takes: <List<int>>[...own], sample: false);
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

  /// What to play as the model for [key]: the parent's take 1 as a file (or
  /// as bytes where there are no files), or (when sample voices are on and
  /// [allowSample]) the sample's take 1 as a bundled asset path such as
  /// `assets/sample_voice/amma-1.wav`. Null when neither exists.
  Future<FamilyModel?> modelFor(String key, {bool allowSample = true}) async {
    final own = await pathFor(key);
    if (own != null) {
      return (path: own, isAsset: false, sample: false, bytes: null);
    }
    if (has(key)) {
      final bytes = await bytesFor(key);
      if (bytes != null) {
        return (
          path: '',
          isAsset: false,
          sample: false,
          bytes: bytes is Uint8List ? bytes : Uint8List.fromList(bytes),
        );
      }
    }
    if (allowSample && usesSample(key)) {
      return (
        path: sampleAssets[key]!.first,
        isAsset: true,
        sample: true,
        bytes: null,
      );
    }
    return null;
  }

  /// Saves (or replaces) a single take for [key]; any older take 2 is
  /// removed so the two never come from different sittings. Returns false
  /// if the recording is too short or the write failed.
  Future<bool> save(String key, List<int> wavBytes, {bool generated = false}) =>
      saveTakes(key, [wavBytes], generated: generated);

  /// Saves (or replaces) one or two takes for [key]. Nothing is written if
  /// any take is too short. Returns false if nothing was saved (including
  /// when the browser's storage is full).
  ///
  /// [generated] marks the word as made from the parent's voice; a normal
  /// save (the parent recording it) clears that mark.
  Future<bool> saveTakes(
    String key,
    List<List<int>> takes, {
    bool generated = false,
  }) async {
    if (takes.isEmpty || takes.length > maxTakes) return false;
    if (takes.any((t) => t.length < minBytes)) return false;
    final stem = stemOf(key);
    try {
      await _storage.replace(stem, takes);
    } catch (e) {
      debugPrint('Family voice save failed: $e');
      return false;
    }
    recorded.value = {...recorded.value, stem};
    final marks = this.generated.value;
    if (generated && !marks.contains(stem)) {
      await _setGenerated({...marks, stem});
    } else if (!generated && marks.contains(stem)) {
      await _setGenerated({...marks}..remove(stem));
    }
    return true;
  }

  /// Keeps a child's try that the parent marked correct as an extra
  /// reference for [key]. The oldest is dropped beyond [maxExtras].
  /// Returns false if it is too short or the write failed.
  Future<bool> saveExtra(String key, List<int> wavBytes) async {
    if (wavBytes.length < minBytes) return false;
    try {
      final stem = stemOf(key);
      final kept = [...await _storage.readExtras(stem), wavBytes];
      await _storage.writeExtras(
        stem,
        kept.sublist(kept.length > maxExtras ? kept.length - maxExtras : 0),
      );
      return true;
    } catch (e) {
      debugPrint('Family voice extra save failed: $e');
      return false;
    }
  }

  /// The extra references kept for [key], oldest first.
  Future<List<List<int>>> extrasFor(String key) async {
    try {
      return await _storage.readExtras(stemOf(key));
    } catch (e) {
      debugPrint('Family voice extra read failed: $e');
      return const [];
    }
  }

  /// Deletes every take of the parent's recording for [key], and its
  /// extras. A sample voice, if any and switched on, is used again
  /// afterwards.
  Future<void> delete(String key) async {
    final stem = stemOf(key);
    try {
      await _storage.remove(stem);
    } catch (e) {
      debugPrint('Family voice delete failed: $e');
    }
    recorded.value = {...recorded.value}..remove(stem);
    if (generated.value.contains(stem)) {
      await _setGenerated({...generated.value}..remove(stem));
    }
  }

  /// Removes every family recording on this device and turns the sample
  /// voices off (account deletion).
  Future<void> deleteAll() async {
    try {
      await _storage.clear();
    } catch (e) {
      debugPrint('Family voice delete-all failed: $e');
    }
    recorded.value = const {};
    await _setGenerated(const {});
    await setSampleVoices(false);
  }
}
