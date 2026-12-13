import 'dart:io';
import 'dart:typed_data';

import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/beep.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/family_voice_storage_io.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A fake take, long enough to be kept; [tag] tells takes apart.
List<int> _take(int tag, [int n = FamilyVoiceStore.minBytes]) =>
    List.filled(n, tag);

/// Reads sample assets straight from the project folder.
Future<List<int>> _readAsset(String asset) => File(asset).readAsBytes();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late Directory dir;
  late List<String> loadedAssets;
  FamilyVoiceStore newStore() => FamilyVoiceStore.withStorage(FileFamilyVoiceStorage(dir),
        loadAsset: (a) {
          loadedAssets.add(a);
          return _readAsset(a);
        },
      );

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    dir = await Directory.systemTemp.createTemp('fv_store_test');
    loadedAssets = [];
  });
  tearDown(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });

  group('two takes per word', () {
    test('saves both takes and returns them in order', () async {
      final store = newStore();
      expect(await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]), isTrue);
      expect(File('${dir.path}/kid_cat_ta.wav').existsSync(), isTrue);
      expect(File('${dir.path}/kid_cat_ta_2.wav').existsSync(), isTrue);

      final refs = await store.referencesFor('kid_cat_ta');
      expect(refs.sample, isFalse);
      expect(refs.takes, hasLength(2));
      expect(refs.takes[0].first, 1);
      expect(refs.takes[1].first, 2);
      expect(await store.pathsFor('kid_cat_ta'), hasLength(2));
      // Take 1 stays the single file older versions read.
      expect((await store.bytesFor('kid_cat_ta'))!.first, 1);
      expect(await store.pathFor('kid_cat_ta'), endsWith('kid_cat_ta.wav'));
    });

    test('take 2 files are not listed as words of their own', () async {
      await newStore().saveTakes('kid_cat_ta', [_take(1), _take(2)]);
      final reopened = newStore();
      await reopened.load();
      expect(reopened.recorded.value, {'kid_cat_ta'});
      expect(reopened.has('kid_cat_ta'), isTrue);
      expect(await reopened.pathsFor('kid_cat_ta'), hasLength(2));
    });

    test('an old single-file recording still works as take 1', () async {
      File('${dir.path}/kid_dog_ta.wav').writeAsBytesSync(_take(7));
      final store = newStore();
      await store.load();
      expect(store.has('kid_dog_ta'), isTrue);
      final refs = await store.referencesFor('kid_dog_ta');
      expect(refs.takes, hasLength(1));
      expect(refs.takes.single.first, 7);
    });

    test('a single-take save removes an older take 2', () async {
      final store = newStore();
      await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]);
      expect(await store.save('kid_cat_ta', _take(3)), isTrue);
      expect(File('${dir.path}/kid_cat_ta_2.wav').existsSync(), isFalse);
      final refs = await store.referencesFor('kid_cat_ta');
      expect(refs.takes.map((t) => t.first), [3]);
    });

    test('nothing is saved when either take is too short', () async {
      final store = newStore();
      expect(
        await store.saveTakes('kid_cat_ta', [_take(1), _take(2, 100)]),
        isFalse,
      );
      expect(store.has('kid_cat_ta'), isFalse);
      expect(dir.listSync(), isEmpty);
      expect(await store.saveTakes('kid_cat_ta', const []), isFalse);
    });

    test('deleting a recording removes both files', () async {
      final store = newStore();
      await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]);
      await store.delete('kid_cat_ta');
      expect(store.has('kid_cat_ta'), isFalse);
      expect(File('${dir.path}/kid_cat_ta.wav').existsSync(), isFalse);
      expect(File('${dir.path}/kid_cat_ta_2.wav').existsSync(), isFalse);
      expect((await store.referencesFor('kid_cat_ta')).takes, isEmpty);
    });
  });

  group('sample voices', () {
    test('are off by default and give no references', () async {
      final store = newStore();
      await store.load();
      expect(store.sampleVoices.value, isFalse);
      expect(store.hasSample('kid_mother_ta'), isTrue);
      expect(store.usesSample('kid_mother_ta'), isFalse);
      expect(store.hasReference('kid_mother_ta'), isFalse);
      final refs = await store.referencesFor('kid_mother_ta');
      expect(refs.takes, isEmpty);
      expect(refs.sample, isFalse);
      expect(await store.modelFor('kid_mother_ta'), isNull);
      expect(loadedAssets, isEmpty);
    });

    test('when on, both bundled takes are used and marked as sample', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      expect(store.hasReference('kid_mother_ta'), isTrue);
      expect(store.has('kid_mother_ta'), isFalse);

      final refs = await store.referencesFor('kid_mother_ta');
      expect(refs.sample, isTrue);
      expect(refs.takes, hasLength(2));
      expect(loadedAssets, FamilyVoiceStore.sampleAssets['kid_mother_ta']);
      for (final t in refs.takes) {
        expect(decodeWav(Uint8List.fromList(t)).rate, 16000);
      }

      final model = await store.modelFor('kid_mother_ta');
      expect(model, isNotNull);
      expect(model!.isAsset, isTrue);
      expect(model.sample, isTrue);
      expect(model.path, 'assets/sample_voice/amma-1.wav');
    });

    test('allowSample: false skips the sample', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      final refs =
          await store.referencesFor('kid_mother_ta', allowSample: false);
      expect(refs.takes, isEmpty);
      expect(await store.modelFor('kid_mother_ta', allowSample: false), isNull);
    });

    test("the parent's own takes always come before the sample", () async {
      final store = newStore();
      await store.setSampleVoices(true);
      await store.saveTakes('kid_mother_ta', [_take(1), _take(2)]);
      expect(store.usesSample('kid_mother_ta'), isFalse);
      expect(store.hasReference('kid_mother_ta'), isTrue);

      final refs = await store.referencesFor('kid_mother_ta');
      expect(refs.sample, isFalse);
      expect(refs.takes.map((t) => t.first), [1, 2]);
      expect(loadedAssets, isEmpty);
      final model = await store.modelFor('kid_mother_ta');
      expect(model!.isAsset, isFalse);
      expect(model.sample, isFalse);

      // Deleting the parent's recording brings the sample back.
      await store.delete('kid_mother_ta');
      expect((await store.referencesFor('kid_mother_ta')).sample, isTrue);
    });

    test('words without a sample have no reference', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      expect(store.hasSample('kid_cat_ta'), isFalse);
      expect(store.hasReference('kid_cat_ta'), isFalse);
      // The samples are Tamil: English keys get none.
      expect(store.hasSample('kid_mother_en'), isFalse);
      expect((await store.referencesFor('kid_cat_ta')).takes, isEmpty);
    });

    test('the setting is saved and read back', () async {
      await newStore().setSampleVoices(true);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool(FamilyVoiceStore.samplePrefKey), isTrue);

      final reopened = newStore();
      await reopened.load();
      expect(reopened.sampleVoices.value, isTrue);

      await reopened.setSampleVoices(false);
      final again = newStore();
      await again.load();
      expect(again.sampleVoices.value, isFalse);
    });

    test('deleting everything also turns the samples off', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]);
      await store.deleteAll();
      expect(store.recorded.value, isEmpty);
      expect(store.sampleVoices.value, isFalse);
    });

    test('counts own recordings and sample words apart', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      await store.save('kid_father_ta', _take(1));
      final keys = ['kid_mother_ta', 'kid_father_ta', 'kid_cat_ta'];
      expect(store.countRecorded(keys), 1);
      expect(store.countSamples(keys), 1);
    });
  });

  test('every sample maps to a kids-pack word and a bundled WAV', () {
    LanguageService.setLanguage(Language.tamil);
    final words = {
      for (final i in PracticeCatalog.familyWords()) i.voiceKey: i.target,
    };
    expect(FamilyVoiceStore.sampleAssets.keys.map((k) => words[k]).toSet(), {
      'அம்மா',
      'அப்பா',
      'பால்',
      'பூ',
      'மீன்',
    });
    for (final takes in FamilyVoiceStore.sampleAssets.values) {
      expect(takes, hasLength(2));
      for (final asset in takes) {
        final w = decodeWav(File(asset).readAsBytesSync());
        expect(w.rate, 16000, reason: asset);
        expect(w.pcm.length, greaterThan(4000), reason: asset);
      }
    }
    expect(File('assets/sample_voice/NOTICE.md').existsSync(), isTrue);
  });

  group('voiced words first', () {
    test('with five or more voiced words, a session uses only those', () async {
      final store = newStore();
      await store.setSampleVoices(true);
      for (var run = 0; run < 5; run++) {
        final words = PracticeCatalog.words(language: Language.tamil, store: store);
        expect(words.map((i) => i.voiceKey).toSet(), FamilyVoiceStore.sampleAssets.keys.toSet());
        final naming = PracticeCatalog.naming(language: Language.tamil, store: store);
        expect(naming.length, 5);
        expect(naming.every((i) => store.hasReference(i.voiceKey)), isTrue);
      }
    });

    test('fewer voiced words come first, then the rest', () async {
      final store = newStore(); // sample voices off
      final items = PracticeCatalog.words(language: Language.tamil, store: store);
      final last = items.last;
      await store.saveTakes(last.voiceKey, [_take(1), _take(2)]);
      final ordered = PracticeCatalog.voicedFirst(items, store: store);
      expect(ordered.length, items.length);
      expect(ordered.first, same(last));
      expect(ordered.skip(1).toList(), items.take(items.length - 1).toList());
    });

    test('order is unchanged when nothing has a voice', () {
      final store = newStore(); // sample voices off, nothing recorded
      final items = PracticeCatalog.words(language: Language.tamil, store: store);
      expect(PracticeCatalog.voicedFirst(items, store: store), same(items));
    });
  });

  group('beep', () {
    test('is 150 ms of 880 Hz at 16 kHz by default', () {
      final pcm = beepPcm();
      expect(pcm.length, 2400);
      // Count rising zero crossings: one per cycle, 880 Hz x 0.15 s = 132.
      var crossings = 0;
      for (var i = 1; i < pcm.length; i++) {
        if (pcm[i - 1] < 0 && pcm[i] >= 0) crossings++;
      }
      expect(crossings, inInclusiveRange(130, 133));
    });

    test('fades in and out and stays within the volume', () {
      final pcm = beepPcm(volume: 0.5);
      expect(pcm.first.abs(), lessThan(0.01));
      expect(pcm.last.abs(), lessThan(0.01));
      final peak = pcm.map((v) => v.abs()).reduce((a, b) => a > b ? a : b);
      expect(peak, closeTo(0.5, 0.02));
    });

    test('is a valid 16-bit mono WAV that decodes to the same length', () {
      final wav = beepWav();
      expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
      expect(wav.length, 44 + 2400 * 2);
      final w = decodeWav(wav);
      expect(w.rate, 16000);
      expect(w.pcm.length, 2400);
    });

    test('follows the requested length and rate', () {
      expect(beepPcm(ms: 100, rate: 8000).length, 800);
      expect(decodeWav(beepWav(rate: 22050)).rate, 22050);
    });
  });

  group('extra references from "correct"', () {
    test('are kept apart from the parent takes', () async {
      final store = newStore();
      await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]);
      expect(await store.saveExtra('kid_cat_ta', _take(9)), isTrue);
      expect(File('${dir.path}/kid_cat_ta.extra1.wav').existsSync(), isTrue);

      final refs = await store.referencesFor('kid_cat_ta');
      expect(refs.takes.map((t) => t.first), [1, 2]);
      expect(await store.pathsFor('kid_cat_ta'), hasLength(2));
      expect((await store.extrasFor('kid_cat_ta')).single.first, 9);
    });

    test('never make a word recorded or join the other words', () async {
      final store = newStore();
      await store.saveTakes('kid_cat_ta', [_take(1)]);
      await store.saveExtra('kid_dog_ta', _take(9));
      await store.saveExtra('kid_cat_ta', _take(8));

      final again = newStore();
      await again.load();
      expect(again.recorded.value, {'kid_cat_ta'});
      expect(again.has('kid_dog_ta'), isFalse);
      expect(again.otherReferenceKeys('kid_fish_ta'), {'kid_cat_ta'});
      expect((await again.referencesFor('kid_dog_ta')).takes, isEmpty);
    });

    test('survive a restart', () async {
      await newStore().saveExtra('kid_cat_ta', _take(7));
      final again = newStore();
      await again.load();
      expect((await again.extrasFor('kid_cat_ta')).single.first, 7);
    });

    test('keep the newest few, oldest dropped first', () async {
      final store = newStore();
      for (var i = 1; i <= FamilyVoiceStore.maxExtras + 2; i++) {
        expect(await store.saveExtra('kid_cat_ta', _take(i)), isTrue);
      }
      final extras = await store.extrasFor('kid_cat_ta');
      expect(extras.map((t) => t.first), [3, 4, 5]);
    });

    test('a too-short try is not kept', () async {
      final store = newStore();
      expect(await store.saveExtra('kid_cat_ta', _take(1, 10)), isFalse);
      expect(await store.extrasFor('kid_cat_ta'), isEmpty);
    });

    test('are deleted with the word', () async {
      final store = newStore();
      await store.saveTakes('kid_cat_ta', [_take(1)]);
      await store.saveExtra('kid_cat_ta', _take(9));
      await store.delete('kid_cat_ta');
      expect(await store.extrasFor('kid_cat_ta'), isEmpty);
      expect(File('${dir.path}/kid_cat_ta.extra1.wav').existsSync(), isFalse);
    });
  });
}
