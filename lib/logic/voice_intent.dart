import 'dart:async';

import 'package:flutter/foundation.dart' show debugPrint, visibleForTesting;
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/voice_commands.dart';

/// One thing the app can do in answer to a spoken sentence.
///
/// [id] is a short English name ("next_word", "go_progress_tab"). It is the
/// only thing about the app that is sent to the online helper, so it should
/// say what the intent means. [phrases] are the offline keywords (Tamil,
/// English, Tanglish) matched first.
class IntentOption {
  const IntentOption(this.id, this.phrases);

  final String id;
  final List<String> phrases;

  @override
  String toString() => 'IntentOption($id)';
}

/// What a sentence was understood to mean: one of the allowed [IntentOption]
/// ids. [online] is true when the online helper chose it (no keyword
/// matched).
class VoiceIntent {
  const VoiceIntent(this.id, {this.online = false});

  final String id;
  final bool online;

  @override
  bool operator ==(Object other) =>
      other is VoiceIntent && other.id == id && other.online == online;

  @override
  int get hashCode => Object.hash(id, online);

  @override
  String toString() => 'VoiceIntent($id${online ? ', online' : ''})';
}

/// The answer's schema: one of the allowed ids, or "none".
Map<String, dynamic> voiceIntentSchema(List<String> ids) => {
      'type': 'object',
      'properties': {
        'intent': {
          'type': 'string',
          'enum': [...ids, 'none'],
        },
      },
      'required': ['intent'],
      'additionalProperties': false,
    };

const voiceIntentSystemPrompt =
    'You map one short sentence that a parent or patient said to a speech '
    'practice app (in Tamil, English or a mix, possibly misheard by speech '
    'recognition) to exactly one of the allowed intents. Choose an intent '
    'only when the sentence clearly asks for it; for chatter, praise, the '
    'practice word itself or anything unclear, answer "none". Reply with '
    'JSON only.';

/// The user message: the heard sentence and the allowed intent names.
/// Nothing else (no names, ids or history).
String buildVoiceIntentPrompt(String heard, List<String> ids) =>
    'Allowed intents: ${ids.join(', ')}\n'
    'Sentence: "${heard.replaceAll('"', "'").trim()}"';

/// Understands short spoken sentences: offline keywords first, then
/// (only when no keyword matched and an online key is set) the online
/// helper, which may pick one of the allowed intents or none.
///
/// Never throws. With no key, offline, or after [timeout] (about 6 s), the
/// keyword result (possibly null) is all there is.
class VoiceIntentResolver {
  VoiceIntentResolver({
    ClaudeClient Function()? client,
    this.timeout = const Duration(seconds: 6),
  }) : _client = client ?? (() => ClaudeClient.shared);

  final ClaudeClient Function() _client;
  final Duration timeout;

  // The same sentence with the same choices gets the same answer.
  final Map<String, String?> _cache = {};

  /// How many online requests were made (tests).
  @visibleForTesting
  int onlineCalls = 0;

  /// The keyword pass only: the single option whose phrases appear in
  /// [heard]. When several options match, the first in [allowed] wins if
  /// [preferFirst], otherwise the input is ambiguous (null).
  static IntentOption? keywordMatch(
    String heard,
    List<IntentOption> allowed, {
    int maxWords = maxCommandWords,
    bool preferFirst = false,
  }) {
    final hits = matchPhrases<IntentOption>(
      heard,
      {for (final o in allowed) o: o.phrases},
      maxWords: maxWords,
    );
    if (hits.isEmpty) return null;
    if (hits.length == 1) return hits.first;
    if (!preferFirst) return null;
    for (final o in allowed) {
      if (hits.contains(o)) return o;
    }
    return null;
  }

  /// Maps [heard] to one of [allowed] (see the class comment). [online]
  /// lists the ids the helper may choose; by default all of [allowed].
  Future<VoiceIntent?> understand(
    String heard,
    List<IntentOption> allowed, {
    int maxKeywordWords = maxCommandWords,
    bool preferFirst = false,
    Set<String>? online,
  }) async {
    final text = heard.trim();
    if (text.isEmpty || allowed.isEmpty) return null;
    final hit = keywordMatch(text, allowed,
        maxWords: maxKeywordWords, preferFirst: preferFirst);
    if (hit != null) return VoiceIntent(hit.id);

    final ids = [
      for (final o in allowed)
        if (online == null || online.contains(o.id)) o.id,
    ];
    if (ids.isEmpty) return null;
    final client = _client();
    if (!client.available) return null;

    final key = '${normaliseCommandText(text)}|${ids.join(',')}';
    if (_cache.containsKey(key)) {
      final id = _cache[key];
      return id == null ? null : VoiceIntent(id, online: true);
    }
    onlineCalls++;
    Map<String, dynamic>? answer;
    try {
      answer = await client
          .json(
            system: voiceIntentSystemPrompt,
            user: buildVoiceIntentPrompt(text, ids),
            schema: voiceIntentSchema(ids),
          )
          .timeout(timeout);
    } on TimeoutException {
      debugPrint('[intent] online helper timed out');
      return null; // not cached: next time may be faster
    } catch (e) {
      debugPrint('[intent] online helper failed: ${e.runtimeType}');
      return null;
    }
    if (answer == null) return null; // failure: not cached
    final id = answer['intent'];
    final chosen = id is String && ids.contains(id) ? id : null;
    _cache[key] = chosen;
    return chosen == null ? null : VoiceIntent(chosen, online: true);
  }

  /// [understand] for the practice commands ([VoiceCommand]). "correct" is
  /// never left to the online helper: it permanently keeps a recording, so
  /// only its keyword counts. A single word (usually the child saying the
  /// practice word in the window) is never sent either, so practice does
  /// not slow down: single-word commands are all in the keyword list.
  Future<VoiceCommand?> understandCommand(
    String heard,
    Iterable<VoiceCommand> allowed,
  ) async {
    final options = [for (final c in allowed) commandOptions[c]!];
    final words = normaliseCommandText(heard).split(' ').length;
    final intent = await understand(
      heard,
      options,
      online: words < 2
          ? const {}
          : {
              for (final o in options)
                if (o.id != commandOptions[VoiceCommand.correct]!.id) o.id,
            },
    );
    if (intent == null) return null;
    for (final e in commandOptions.entries) {
      if (e.value.id == intent.id) return e.key;
    }
    return null;
  }
}

/// The practice commands as intent options (ids say what they do).
final Map<VoiceCommand, IntentOption> commandOptions = {
  for (final c in VoiceCommand.values)
    c: IntentOption(
      switch (c) {
        VoiceCommand.next => 'next_word',
        VoiceCommand.again => 'repeat_same_word_again',
        VoiceCommand.correct => 'mark_child_answer_correct',
        VoiceCommand.pause => 'stop_or_pause_practice',
        VoiceCommand.yes => 'yes',
        VoiceCommand.no => 'no',
        VoiceCommand.start => 'start',
      },
      voiceLexicon[c]!,
    ),
};

/// The app-wide resolver (tests replace it with one on a fake client).
VoiceIntentResolver voiceIntents = VoiceIntentResolver();

/// Maps the free sentence [heard] to ONE of [allowed], or null. Keywords
/// first (instant, offline); then, only if no keyword matched and the
/// online key is set, the online helper (about 6 s at most).
Future<VoiceIntent?> understand(String heard, List<IntentOption> allowed) =>
    voiceIntents.understand(heard, allowed);

/// [understand] for practice commands; see
/// [VoiceIntentResolver.understandCommand].
Future<VoiceCommand?> understandCommand(
  String heard,
  Iterable<VoiceCommand> allowed,
) =>
    voiceIntents.understandCommand(heard, allowed);
