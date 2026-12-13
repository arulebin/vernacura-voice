import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vernacura/logic/family_style.dart';
import 'package:vernacura/logic/voice_clone_client.dart';

/// One family line said in the parent's cloned voice: the exact text it
/// says and the WAV (16 kHz mono 16-bit).
typedef LineClip = ({String text, Uint8List wav});

/// Progress of making the clips: [done] of [total].
typedef LineClipProgress = ({int done, int total});

/// "Say these in my voice": the family-style lines ("How we talk at home")
/// made once in the parent's cloned voice and played instead of the phone's
/// voice during practice.
///
/// A clip only counts while its stored text equals, exactly, the text about
/// to be spoken; an edited line simply stops matching (stale) until it is
/// made again. Clips are kept in shared_preferences (base64, one entry per
/// line: nine short clips). If the browser's storage is full they still
/// play for this visit.
///
/// The generation runs here, not in a widget, so it keeps going when the
/// card scrolls off screen.
class FamilyLineVoice {
  FamilyLineVoice._({VoiceCloneClient? client}) : _clientOverride = client;
  static final FamilyLineVoice instance = FamilyLineVoice._();

  /// A fresh store (tests).
  @visibleForTesting
  factory FamilyLineVoice.forTest({VoiceCloneClient? client}) =>
      FamilyLineVoice._(client: client);

  static const _prefPrefix = 'familyLineClip.';
  static const _prefOff = 'familyLineClip.off';

  /// Shared voice server client; never closed (a request may be running).
  static final VoiceCloneClient _shared = VoiceCloneClient();
  final VoiceCloneClient? _clientOverride;
  VoiceCloneClient get client => _clientOverride ?? _shared;

  final Map<String, LineClip> _clips = {};

  /// Bumped whenever clips or the on/off choice change (for the UI).
  final changes = ValueNotifier<int>(0);

  /// While making clips: how far along; null otherwise.
  final progress = ValueNotifier<LineClipProgress?>(null);

  /// The last run failed (server stopped, bad audio...).
  bool failed = false;

  /// "Use the phone voice instead": clips are kept but not played.
  bool get usePhoneVoice => _off;
  bool _off = false;

  bool _loaded = false;
  Future<void>? _loading;

  bool get running => progress.value != null;
  bool get hasClips => _clips.isNotEmpty;

  Future<void> load() => _loading ??= _load();

  Future<void> _load() async {
    try {
      final p = await SharedPreferences.getInstance();
      _off = p.getBool(_prefOff) ?? false;
      for (final key in FamilyStyle.defaults.keys) {
        final raw = p.getString('$_prefPrefix$key');
        if (raw == null) continue;
        try {
          final m = jsonDecode(raw);
          if (m is Map && m['text'] is String && m['wav'] is String) {
            _clips[key] = (
              text: m['text'] as String,
              wav: base64Decode(m['wav'] as String),
            );
          }
        } catch (_) {/* a broken entry is skipped */}
      }
      _loaded = true;
      changes.value++;
    } catch (_) {
      // Storage blocked: clips live for this visit only.
    }
  }

  /// The clip stored for [key] when its text is exactly [text].
  LineClip? clipForKey(String key, String text) {
    final c = _clips[key];
    return c != null && c.text == text ? c : null;
  }

  /// The WAV to play for [text] (any line whose clip says exactly [text]),
  /// or null: no clip, a stale clip, or the parent chose the phone voice.
  Uint8List? clipFor(String text) {
    if (_off) return null;
    for (final c in _clips.values) {
      if (c.text == text) return c.wav;
    }
    return null;
  }

  /// Keeps [wav] as the clip of [key] saying [text].
  Future<void> save(String key, String text, Uint8List wav) async {
    _clips[key] = (text: text, wav: wav);
    changes.value++;
    try {
      final p = await SharedPreferences.getInstance();
      await p.setString(
        '$_prefPrefix$key',
        jsonEncode({'text': text, 'wav': base64Encode(wav)}),
      );
    } catch (e) {
      debugPrint('[family-line-voice] could not keep clip $key: $e');
    }
  }

  Future<void> setUsePhoneVoice(bool on) async {
    _off = on;
    changes.value++;
    try {
      final p = await SharedPreferences.getInstance();
      await p.setBool(_prefOff, on);
    } catch (_) {}
  }

  /// Deletes every clip (back to the phone's voice).
  Future<void> deleteAll() async {
    _clips.clear();
    changes.value++;
    try {
      final p = await SharedPreferences.getInstance();
      for (final key in FamilyStyle.defaults.keys) {
        await p.remove('$_prefPrefix$key');
      }
    } catch (_) {}
  }

  /// The lines (key to exact text) that have no clip matching their text.
  Map<String, String> staleLines(Map<String, String> lines) => {
    for (final e in lines.entries)
      if (clipForKey(e.key, e.value) == null) e.key: e.value,
  };

  /// Makes a clip for each of [lines] (key to exact text) that has none,
  /// one at a time, in the voice of [refs]. Runs at most once at a time;
  /// a line that fails is skipped. Returns how many were made.
  Future<int> generate({
    required Map<String, String> lines,
    required List<CloneReference> refs,
  }) async {
    if (running) return 0;
    if (!_loaded) await load();
    final todo = staleLines(lines);
    if (todo.isEmpty || refs.isEmpty) return 0;
    failed = false;
    var made = 0, done = 0;
    progress.value = (done: 0, total: todo.length);
    try {
      for (final e in todo.entries) {
        try {
          final wav = await client.clone(refs: refs, word: e.value);
          await save(e.key, e.value, wav);
          made++;
        } catch (err) {
          debugPrint('[family-line-voice] ${e.key}: $err');
          failed = true;
        }
        done++;
        progress.value = (done: done, total: todo.length);
      }
    } finally {
      progress.value = null;
      changes.value++;
    }
    return made;
  }
}

/// The exact text practice speaks for [key] in Tamil: the family's line
/// with the pet name filled in, else the usual Tamil line.
String familyLineText(FamilyStyle style, String key) =>
    style.lineFor(key, FamilyStyle.defaults[key]!.tamil);

/// All nine lines practice would speak in Tamil, by key.
Map<String, String> familyLineTexts(FamilyStyle style) => {
  for (final k in FamilyStyle.defaults.keys) k: familyLineText(style, k),
};

/// Says [text]: the parent's clip when one says exactly [text] (played to
/// the end by [playAndWait], which returns false if it could not play),
/// else the phone's voice ([tts]). Completes when speaking has finished.
/// Returns true when the clip was played.
Future<bool> sayFamilyLine(
  String text, {
  required FamilyLineVoice voice,
  required Future<bool> Function(Uint8List wav) playAndWait,
  required Future<void> Function(String text) tts,
}) async {
  final wav = voice.clipFor(text);
  if (wav != null) {
    try {
      if (await playAndWait(wav)) return true;
    } catch (_) {/* fall back to the phone's voice */}
  }
  await tts(text);
  return false;
}
