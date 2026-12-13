import 'dart:io' show Directory, File;
import 'dart:typed_data';

import 'package:path_provider/path_provider.dart';

import 'family_voice_storage.dart';

/// The file backend on a platform with a file system.
FamilyVoiceStorage defaultFileStorage() => FileFamilyVoiceStorage();

/// Takes as WAV files in a folder (by default `family_voice` in the app
/// documents folder): `<stem>.wav` is take 1 (the single file older versions
/// saved) and `<stem>_2.wav` is take 2. Voice keys always end in a language
/// code, so a file ending in `_2` is never a stem of its own.
class FileFamilyVoiceStorage implements FamilyVoiceStorage {
  /// Uses [dir] when given (tests), else the app documents folder.
  FileFamilyVoiceStorage([Directory? dir]) : _dir = dir;

  Directory? _dir;

  static const maxTakes = 2;
  static const _takeTwoSuffix = '_2';

  /// File name of take [take] (1 or 2) for [stem].
  static String fileName(String stem, int take) =>
      take <= 1 ? '$stem.wav' : '$stem$_takeTwoSuffix.wav';

  Future<Directory> _folder() async {
    if (_dir == null) {
      final docs = await getApplicationDocumentsDirectory();
      _dir = Directory('${docs.path}/family_voice');
    }
    if (!await _dir!.exists()) await _dir!.create(recursive: true);
    return _dir!;
  }

  Future<File> _file(String stem, int take) async =>
      File('${(await _folder()).path}/${fileName(stem, take)}');

  @override
  Future<Set<String>> stems() async {
    final dir = await _folder();
    final keys = <String>{};
    await for (final f in dir.list()) {
      final name = f.uri.pathSegments.last;
      if (f is File && name.endsWith('.wav')) {
        final stem = name.substring(0, name.length - 4);
        // Take 2 files belong to the stem without the suffix; extras
        // (`<stem>.extraN.wav`, with a dot) are not a stem of their own.
        if (!stem.endsWith(_takeTwoSuffix) && !stem.contains('.')) {
          keys.add(stem);
        }
      }
    }
    return keys;
  }

  @override
  Future<List<String>> pathsOf(String stem) async {
    final out = <String>[];
    for (var take = 1; take <= maxTakes; take++) {
      final f = await _file(stem, take);
      if (await f.exists()) out.add(f.path);
    }
    return out;
  }

  @override
  Future<List<Uint8List>> readTakes(String stem) async {
    final out = <Uint8List>[];
    for (final p in await pathsOf(stem)) {
      out.add(await File(p).readAsBytes());
    }
    return out;
  }

  @override
  Future<void> replace(String stem, List<List<int>> takes) async {
    for (var take = 1; take <= maxTakes; take++) {
      final f = await _file(stem, take);
      if (take <= takes.length) {
        await f.writeAsBytes(takes[take - 1], flush: true);
      } else if (await f.exists()) {
        await f.delete();
      }
    }
  }

  /// Most extras ever kept per stem (the store keeps fewer).
  static const _maxExtraFiles = 10;

  Future<File> _extra(String stem, int n) async =>
      File('${(await _folder()).path}/$stem.extra$n.wav');

  @override
  Future<List<Uint8List>> readExtras(String stem) async {
    final out = <Uint8List>[];
    for (var n = 1; n <= _maxExtraFiles; n++) {
      final f = await _extra(stem, n);
      if (!await f.exists()) break;
      out.add(await f.readAsBytes());
    }
    return out;
  }

  @override
  Future<void> writeExtras(String stem, List<List<int>> extras) async {
    for (var n = 1; n <= _maxExtraFiles; n++) {
      final f = await _extra(stem, n);
      if (n <= extras.length) {
        await f.writeAsBytes(extras[n - 1], flush: true);
      } else if (await f.exists()) {
        await f.delete();
      }
    }
  }

  @override
  Future<void> remove(String stem) async {
    for (var take = 1; take <= maxTakes; take++) {
      final f = await _file(stem, take);
      if (await f.exists()) await f.delete();
    }
    await writeExtras(stem, const []);
  }

  @override
  Future<void> clear() async {
    final dir =
        _dir ??
        Directory(
          '${(await getApplicationDocumentsDirectory()).path}/family_voice',
        );
    if (await dir.exists()) await dir.delete(recursive: true);
  }
}
