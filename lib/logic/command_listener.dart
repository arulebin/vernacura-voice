import 'dart:async';

import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:flutter/foundation.dart' show ValueNotifier, debugPrint;

/// Listens for one spoken parent command during a short window, so practice
/// can go on hands-free after each feedback.
///
/// Unlike the web prototype, the window does not close on the first thing
/// heard: chatter in the room is ignored and listening goes on until a
/// command matches or the window ends. Partial and final results are both
/// checked as they arrive, and the recogniser is restarted if it stops
/// early inside the window.
///
/// Built on [SpeechService.shared] through its public API only.
class CommandListener {
  CommandListener({SpeechService? speech})
      : _speech = speech ?? SpeechService.shared;

  /// One listener for the whole app; the recogniser is a single shared
  /// engine, so two listeners would only interrupt each other.
  static final CommandListener shared = CommandListener();

  /// Default length of the command window.
  static const defaultWindow = Duration(seconds: 4);

  // Pause before restarting a recogniser that stopped early, so the
  // platform has time to release the microphone.
  static const _restartDelay = Duration(milliseconds: 150);

  // An error this soon after starting means the recogniser cannot run right
  // now (offline, busy, or missing), not that nobody spoke.
  static const _quickFailure = Duration(seconds: 1);

  final SpeechService _speech;

  /// False when voice commands cannot work (no recogniser, no microphone
  /// permission, no recogniser for the language, or offline). The UI can
  /// then show "voice commands off, use the buttons". It turns true again
  /// once a later window gets the recogniser running.
  final available = ValueNotifier<bool>(true);

  /// True while a command window is open (for a microphone indicator).
  final listening = ValueNotifier<bool>(false);

  /// What the recogniser heard most recently in the current or last window.
  String lastHeard = '';

  final Map<String, bool> _localeSupport = {};
  _Window? _current;

  /// Listens for one of [allowed] for up to [window] (4 s by default) and
  /// returns it, or null when no command was heard, the window was
  /// cancelled, or recognition is unavailable.
  ///
  /// [locale] defaults to the app language: 'ta-IN' in Tamil mode and
  /// 'en-IN' in English mode. Starting a new window cancels any open one.
  /// Never throws.
  ///
  /// With [understand], a sentence that matched no keyword is not thrown
  /// away: when the window ends, the last thing heard is passed to it (for
  /// example `understandCommand` from voice_intent.dart, which may ask the
  /// online helper), and its answer, if allowed, is the result.
  Future<VoiceCommand?> listen(
    Iterable<VoiceCommand> allowed, {
    Duration window = defaultWindow,
    String? locale,
    Future<VoiceCommand?> Function(String heard, List<VoiceCommand> allowed)?
        understand,
  }) async {
    _current?.finish(null);
    final allow = allowed.toList(growable: false);
    if (allow.isEmpty) return null;
    final w = _Window(this)
      ..allow = allow
      ..understand = understand;
    _current = w;
    try {
      await _run(w, allow, window, locale ?? appSpeechLocale);
    } catch (e) {
      debugPrint('Command window failed: $e');
    }
    if (!w.resolving) w.finish(null);
    return w.result.future;
  }

  /// Closes the open command window, if any; its [listen] returns null.
  void cancel() => _current?.finish(null);

  Future<void> _run(
    _Window w,
    List<VoiceCommand> allow,
    Duration window,
    String lang,
  ) async {
    if (!await _supports(lang)) {
      available.value = false;
      return;
    }
    if (w.done) return; // cancelled while checking

    void check(String text) {
      final heard = text.trim();
      if (heard.isEmpty || w.done) return;
      lastHeard = heard;
      final command = matchCommand(heard, allow);
      if (command != null) w.finish(command);
    }

    lastHeard = '';
    listening.value = true;
    w.hookPartials(() => check(_speech.partial.value));
    final deadline = DateTime.now().add(window);
    w.timer = Timer(window, () => w.resolveOrFinish(lastHeard));

    final scriptedAnswers = SpeechService.debugListenOverride != null;
    var quickErrors = 0;
    while (!w.done && !w.resolving) {
      final left = deadline.difference(DateTime.now());
      if (left <= _restartDelay) return;
      final started = DateTime.now();
      // Ask for the whole remaining window, and let silence run as long, so
      // the recogniser does not stop between the parent's words.
      final seconds = (left.inMilliseconds / 1000).ceil().clamp(1, 60);
      var text = '';
      try {
        text = await _speech.startListening(
          language: lang,
          maxDuration: seconds,
          pauseSeconds: seconds,
        );
      } catch (e) {
        debugPrint('Command listening failed: $e');
      }
      if (w.done || w.resolving) return;
      check(text);
      if (w.done || w.resolving) return;

      final failure = _speech.lastFailure;
      if (failure == ListenFailure.unavailable ||
          failure == ListenFailure.permissionDenied) {
        available.value = false;
        return;
      }
      if (failure == ListenFailure.error &&
          DateTime.now().difference(started) < _quickFailure) {
        // One retry covers a recogniser that was still busy; a second
        // instant failure means it cannot run (usually offline).
        if (++quickErrors >= 2) {
          available.value = false;
          return;
        }
      } else {
        available.value = true;
      }
      // Integration tests answer each listen from a script; asking again
      // would use up answers meant for later steps.
      if (scriptedAnswers) {
        w.resolveOrFinish(lastHeard);
        return;
      }
      await Future<void>.delayed(_restartDelay);
    }
  }

  Future<bool> _supports(String locale) async {
    final known = _localeSupport[locale];
    if (known != null) return known;
    try {
      final support = await _speech.checkVoiceSupport(locale);
      return _localeSupport[locale] = support.canListen;
    } catch (_) {
      // If the check itself fails, try listening anyway; failures there are
      // handled per window.
      return true;
    }
  }
}

/// One command window: its result, timer and partial-result hook.
class _Window {
  _Window(this.owner);

  final CommandListener owner;
  final result = Completer<VoiceCommand?>();
  Timer? timer;
  List<VoiceCommand> allow = const [];
  Future<VoiceCommand?> Function(String heard, List<VoiceCommand> allowed)?
      understand;

  /// True while an unmatched sentence is being understood.
  bool resolving = false;

  // Longest wait for [understand] (it has its own, shorter, timeout).
  static const _resolveLimit = Duration(seconds: 8);

  /// At the end of the window: hand an unmatched [heard] to [understand],
  /// or close with no command.
  void resolveOrFinish(String heard) {
    if (done || resolving) return;
    final u = understand;
    if (u == null || heard.trim().isEmpty) {
      finish(null);
      return;
    }
    resolving = true;
    timer?.cancel();
    final hook = _partialHook;
    if (hook != null) owner._speech.partial.removeListener(hook);
    _partialHook = null;
    owner._speech.stopListening().catchError((Object _) {});
    () async {
      VoiceCommand? c;
      try {
        // Re-typed as nullable, so the timeout's null fits any callback.
        c = await Future<VoiceCommand?>(() => u(heard.trim(), allow))
            .timeout(_resolveLimit, onTimeout: () => null);
      } catch (_) {
        c = null;
      }
      finish(c != null && allow.contains(c) ? c : null);
    }();
  }
  void Function()? _partialHook;

  bool get done => result.isCompleted;

  void hookPartials(void Function() onPartial) {
    _partialHook = onPartial;
    owner._speech.partial.addListener(onPartial);
  }

  void finish(VoiceCommand? command) {
    if (done) return;
    result.complete(command);
    timer?.cancel();
    final hook = _partialHook;
    if (hook != null) owner._speech.partial.removeListener(hook);
    _partialHook = null;
    if (identical(owner._current, this)) {
      owner._current = null;
      owner.listening.value = false;
    }
    // Stop the recogniser; this also ends the attempt being awaited.
    owner._speech.stopListening().catchError((Object _) {});
  }
}
