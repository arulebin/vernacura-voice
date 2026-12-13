import 'dart:convert';
import 'dart:typed_data';

import 'package:vernacura/logic/family_voice_storage.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A fake take, long enough to be kept; [tag] tells takes apart.
List<int> _take(int tag, [int n = FamilyVoiceStore.minBytes]) =>
    List.filled(n, tag);

/// In-memory key-value store; [refuseFrom] makes that one write (counted
/// from the start) fail the way a full browser storage does.
class _FakeKv implements FamilyVoiceKeyValue {
  final values = <String, String>{};
  int writes = 0;
  int? refuseFrom;
  bool throwOnRefuse = false;

  @override
  Future<Set<String>> keys() async => values.keys.toSet();

  @override
  Future<String?> get(String key) async => values[key];

  @override
  Future<bool> set(String key, String value) async {
    writes++;
    if (writes == refuseFrom) {
      if (throwOnRefuse) throw StateError('QuotaExceededError');
      return false;
    }
    values[key] = value;
    return true;
  }

  @override
  Future<void> remove(String key) async => values.remove(key);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late _FakeKv kv;
  late PrefsFamilyVoiceStorage storage;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    kv = _FakeKv();
    storage = PrefsFamilyVoiceStorage(store: kv);
  });

  group('Prefs (web) storage backend', () {
    test('keeps takes as base64 under fv.<stem>.<take>', () async {
      await storage.replace('kid_cat_ta', [_take(1), _take(2)]);
      expect(kv.values.keys, {'fv.kid_cat_ta.1', 'fv.kid_cat_ta.2'});
      expect(base64Decode(kv.values['fv.kid_cat_ta.1']!), _take(1));
      expect(await storage.stems(), {'kid_cat_ta'});
      final takes = await storage.readTakes('kid_cat_ta');
      expect(takes.map((t) => t.first), [1, 2]);
      expect(await storage.pathsOf('kid_cat_ta'), isEmpty);
    });

    test('parses only its own keys', () {
      expect(PrefsFamilyVoiceStorage.parseKey('fv.kid_cat_ta.2'), (
        'kid_cat_ta',
        2,
      ));
      expect(PrefsFamilyVoiceStorage.parseKey('fv.kid_cat_ta.extra'), isNull);
      expect(PrefsFamilyVoiceStorage.parseKey('familyVoice.generated'), isNull);
      expect(PrefsFamilyVoiceStorage.parseKey('fv.x'), isNull);
    });

    test('a single take replaces both and drops the old take 2', () async {
      await storage.replace('kid_cat_ta', [_take(1), _take(2)]);
      await storage.replace('kid_cat_ta', [_take(3)]);
      expect(kv.values.keys, {'fv.kid_cat_ta.1'});
      expect((await storage.readTakes('kid_cat_ta')).single.first, 3);
    });

    test('remove and clear touch only Family Voice keys', () async {
      kv.values['other.setting'] = 'x';
      await storage.replace('kid_cat_ta', [_take(1), _take(2)]);
      await storage.replace('kid_dog_ta', [_take(4)]);
      await storage.remove('kid_cat_ta');
      expect(await storage.stems(), {'kid_dog_ta'});
      await storage.clear();
      expect(kv.values.keys, {'other.setting'});
    });

    test('over the budget: refused, the old takes stay', () async {
      storage = PrefsFamilyVoiceStorage(store: kv, budgetChars: 30000);
      await storage.replace('kid_cat_ta', [_take(1)]); // ~10.7k chars
      await storage.replace('kid_dog_ta', [_take(2)]);
      await expectLater(
        storage.replace('kid_fish_ta', [_take(3)]),
        throwsA(isA<FamilyVoiceStorageFull>()),
      );
      expect(await storage.stems(), {'kid_cat_ta', 'kid_dog_ta'});
      // Replacing an existing word does not count its old takes twice.
      await storage.replace('kid_cat_ta', [_take(5)]);
      expect((await storage.readTakes('kid_cat_ta')).single.first, 5);
    });

    test('a write the browser refuses rolls back to the old takes', () async {
      await storage.replace('kid_cat_ta', [_take(1), _take(2)]);
      kv.refuseFrom = kv.writes + 2; // take 1 goes in, take 2 is refused
      await expectLater(
        storage.replace('kid_cat_ta', [_take(7), _take(8)]),
        throwsA(isA<FamilyVoiceStorageFull>()),
      );
      kv.refuseFrom = null;
      final takes = await storage.readTakes('kid_cat_ta');
      expect(takes.map((t) => t.first), [1, 2]);
    });

    test('a thrown quota error is reported the same way', () async {
      kv
        ..refuseFrom = 1
        ..throwOnRefuse = true;
      await expectLater(
        storage.replace('kid_cat_ta', [_take(1)]),
        throwsA(isA<FamilyVoiceStorageFull>()),
      );
      kv.refuseFrom = null;
      expect(await storage.stems(), isEmpty);
    });

    test('stores 16 kHz mono 16-bit WAV, converting anything bigger', () {
      final pcm = Float32List(4800); // 0.1 s at 48 kHz
      final big = encodeWav(pcm, 48000);
      final small = compactWav(big);
      expect(isCompactWav(small), isTrue);
      expect(small.length, lessThan(big.length));
      final already = encodeWav(Float32List(1600));
      expect(identical(compactWav(already), already), isTrue);
    });
  });

  group('Store over the prefs backend', () {
    FamilyVoiceStore newStore() =>
        FamilyVoiceStore.withStorage(PrefsFamilyVoiceStorage(store: kv));

    test('saves, survives a reload, plays from bytes, deletes', () async {
      final store = newStore();
      expect(await store.saveTakes('kid_cat_ta', [_take(1), _take(2)]), isTrue);
      expect(store.has('kid_cat_ta'), isTrue);

      final reopened = newStore();
      await reopened.load();
      expect(reopened.has('kid_cat_ta'), isTrue);
      expect(await reopened.pathFor('kid_cat_ta'), isNull);
      expect((await reopened.bytesFor('kid_cat_ta'))!.first, 1);
      final refs = await reopened.referencesFor('kid_cat_ta');
      expect(refs.takes.map((t) => t.first), [1, 2]);
      final model = await reopened.modelFor('kid_cat_ta');
      expect(model!.isAsset, isFalse);
      expect(model.bytes!.first, 1);

      await reopened.delete('kid_cat_ta');
      expect(reopened.has('kid_cat_ta'), isFalse);
      expect(await reopened.modelFor('kid_cat_ta'), isNull);
    });

    test('a full browser storage makes save return false', () async {
      final store = FamilyVoiceStore.withStorage(
        PrefsFamilyVoiceStorage(store: kv, budgetChars: 1000),
      );
      expect(await store.save('kid_cat_ta', _take(1)), isFalse);
      expect(store.has('kid_cat_ta'), isFalse);
    });

    test('deleteAll clears every take', () async {
      final store = newStore();
      await store.save('kid_cat_ta', _take(1));
      await store.save('kid_dog_ta', _take(2));
      await store.deleteAll();
      expect(store.recorded.value, isEmpty);
      expect(kv.values, isEmpty);
    });
  });

  group('Generated marks', () {
    FamilyVoiceStore newStore() =>
        FamilyVoiceStore.withStorage(PrefsFamilyVoiceStorage(store: kv));

    test('a kept generated word is marked and survives a reload', () async {
      final store = newStore();
      await store.save('kid_cat_ta', _take(1));
      expect(await store.save('kid_dog_ta', _take(2), generated: true), isTrue);
      expect(store.isGenerated('kid_dog_ta'), isTrue);
      expect(store.isGenerated('kid_cat_ta'), isFalse);
      expect(store.hasOwnRecording('kid_cat_ta'), isTrue);
      expect(store.hasOwnRecording('kid_dog_ta'), isFalse);

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getStringList(FamilyVoiceStore.generatedPrefKey), [
        'kid_dog_ta',
      ]);
      final reopened = newStore();
      await reopened.load();
      expect(reopened.isGenerated('kid_dog_ta'), isTrue);
    });

    test('recording the word again clears the mark', () async {
      final store = newStore();
      await store.save('kid_dog_ta', _take(2), generated: true);
      await store.saveTakes('kid_dog_ta', [_take(3), _take(4)]);
      expect(store.isGenerated('kid_dog_ta'), isFalse);
      expect(store.hasOwnRecording('kid_dog_ta'), isTrue);
    });

    test('deleting the word clears the mark', () async {
      final store = newStore();
      await store.save('kid_dog_ta', _take(2), generated: true);
      await store.delete('kid_dog_ta');
      expect(store.generated.value, isEmpty);
      // A later own recording is not shown as generated.
      await store.save('kid_dog_ta', _take(3));
      expect(store.isGenerated('kid_dog_ta'), isFalse);
    });

    test('a failed generated save does not mark the word', () async {
      final store = FamilyVoiceStore.withStorage(
        PrefsFamilyVoiceStorage(store: kv, budgetChars: 100),
      );
      expect(
        await store.save('kid_dog_ta', _take(2), generated: true),
        isFalse,
      );
      expect(store.generated.value, isEmpty);
    });

    test('deleteAll clears every mark', () async {
      final store = newStore();
      await store.save('kid_dog_ta', _take(2), generated: true);
      await store.deleteAll();
      expect(store.generated.value, isEmpty);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getStringList(FamilyVoiceStore.generatedPrefKey), isEmpty);
    });
  });
}
