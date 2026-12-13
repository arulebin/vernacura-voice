import 'dart:async';
import 'dart:typed_data';

import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/beep.dart';
import 'package:vernacura/logic/command_listener.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/utterance_detector.dart';
import 'package:vernacura/logic/utterance_recorder.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';

/// Opens the hands-free Family Voice recorder for [item] and returns true
/// when both takes were saved.
///
/// The flow, as in the web prototype: a beep, the parent says the word (the
/// recording stops by itself on silence), a second beep and "Say it once
/// more", both takes played back, then "Does it sound right?". A spoken yes
/// or no, or the Yes / No buttons, saves both takes or records again.
Future<bool> showFamilyVoiceRecorder(
  BuildContext context,
  PracticeItem item, {
  FamilyVoiceStore? store,
}) async {
  final saved = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    isDismissible: true,
    showDragHandle: true,
    builder: (_) => FamilyVoiceRecorderSheet(item: item, store: store),
  );
  return saved ?? false;
}

enum _Step { ready, preparing, take1, take2, playing, asking, saving, error }

class FamilyVoiceRecorderSheet extends StatefulWidget {
  const FamilyVoiceRecorderSheet({super.key, required this.item, this.store});

  final PracticeItem item;
  final FamilyVoiceStore? store;

  @override
  State<FamilyVoiceRecorderSheet> createState() =>
      _FamilyVoiceRecorderSheetState();
}

/// The flow was left (sheet closed); stop quietly.
class _Left implements Exception {
  const _Left();
}

/// A take could not be recorded; [message] is shown to the parent.
class _TakeFailed implements Exception {
  const _TakeFailed(this.message);
  final String message;
}

class _FamilyVoiceRecorderSheetState extends State<FamilyVoiceRecorderSheet> {
  late final FamilyVoiceStore _store =
      widget.store ?? FamilyVoiceStore.instance;
  final _recorder = UtteranceRecorder();
  final _player = AudioPlayer();
  final _speech = SpeechService.shared;
  final _commands = CommandListener.shared;
  late final Uint8List _beep = beepWav();

  _Step _step = _Step.ready;
  String? _error;
  double _level = 0;
  bool _noiseMeasured = false;
  bool _alive = true;
  StreamSubscription<double>? _levelSub;
  Completer<VoiceCommand?>? _tap;

  @override
  void initState() {
    super.initState();
    _levelSub = _recorder.levels.listen((v) {
      if (mounted) setState(() => _level = v);
    });
    // Start at once: the parent already tapped "Record".
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  @override
  void dispose() {
    _alive = false;
    final tap = _tap;
    if (tap != null && !tap.isCompleted) tap.complete(null);
    _commands.cancel();
    _speech.stopSpeaking();
    _levelSub?.cancel();
    _recorder.dispose();
    _player.dispose();
    super.dispose();
  }

  void _check() {
    if (!_alive) throw const _Left();
  }

  void _go(_Step s) {
    _check();
    setState(() {
      _step = s;
      _level = 0;
    });
  }

  bool get _busy => const [
        _Step.preparing,
        _Step.take1,
        _Step.take2,
        _Step.playing,
        _Step.asking,
        _Step.saving,
      ].contains(_step);

  Future<void> _run() async {
    if (_busy) return;
    setState(() => _error = null);
    try {
      for (;;) {
        if (!_noiseMeasured) {
          _go(_Step.preparing);
          await _recorder.measureNoise();
          _noiseMeasured = true;
        }
        final take1 = await _take(first: true);
        final take2 = await _take(first: false);

        _go(_Step.playing);
        final tap = _tap = Completer<VoiceCommand?>();
        await _playAndWait(take1, until: tap.future);
        if (!tap.isCompleted) {
          await Future<void>.delayed(const Duration(milliseconds: 300));
          await _playAndWait(take2, until: tap.future);
        }
        _check();

        var choice = tap.isCompleted ? await tap.future : null;
        if (choice == null) {
          _go(_Step.asking);
          await _speech.speakTextAndWait(
            tr('Does it sound right?', 'சரியா இருக்கா?'),
          );
          _check();
          if (!tap.isCompleted) {
            final spoken = _commands.listen(
              yesNoCommands,
              window: const Duration(seconds: 6),
            );
            choice = await Future.any([spoken, tap.future]);
            _commands.cancel();
            // Nothing heard: wait for a tap.
            choice ??= await tap.future;
          } else {
            choice = await tap.future;
          }
        }
        _check();
        _tap = null;

        if (choice == VoiceCommand.yes) {
          _go(_Step.saving);
          final ok = await _store.saveTakes(widget.item.voiceKey, [take1, take2]);
          if (!mounted) return;
          if (ok) {
            Navigator.of(context).pop(true);
            return;
          }
          _fail(tr(
            'The recording could not be saved. Please try again.',
            'பதிவைச் சேமிக்க முடியவில்லை. மீண்டும் முயலுங்கள்.',
          ));
          return;
        }
        if (choice == null) return; // sheet closed
        // "No": record both takes again.
      }
    } on _Left {
      return;
    } on _TakeFailed catch (e) {
      _fail(e.message);
    } on UtteranceRecorderException catch (e) {
      final message = _messageFor(e.kind);
      if (message != null) _fail(message);
    } catch (e) {
      debugPrint('Family voice recording failed: $e');
      _fail(tr(
        'Something went wrong. Please try again.',
        'ஏதோ தவறு நடந்தது. மீண்டும் முயலுங்கள்.',
      ));
    }
  }

  void _fail(String message) {
    if (!_alive) return;
    _tap = null;
    setState(() {
      _step = _Step.error;
      _error = message;
      _level = 0;
    });
  }

  static String get _notHeard => tr(
        "We didn't hear the word. Move closer and try again.",
        'சொல் கேட்கவில்லை. அருகில் வந்து மீண்டும் முயலுங்கள்.',
      );

  /// The message for a recorder failure, or null when the sheet was closed.
  static String? _messageFor(UtteranceErrorKind kind) => switch (kind) {
        UtteranceErrorKind.permissionDenied => tr(
            'Please allow the microphone to record your voice.',
            'உங்கள் குரலைப் பதிவு செய்ய மைக்ரோஃபோனை அனுமதிக்கவும்.',
          ),
        UtteranceErrorKind.busy => tr(
            'The microphone is busy. Wait a moment and try again.',
            'மைக்ரோஃபோன் வேறு வேலையில் உள்ளது. சற்றுப் பொறுத்து மீண்டும் முயலுங்கள்.',
          ),
        UtteranceErrorKind.startFailed => tr(
            'The microphone could not start. Close other apps that use it and try again.',
            'மைக்ரோஃபோனைத் தொடங்க முடியவில்லை. அதைப் பயன்படுத்தும் மற்ற செயலிகளை மூடி மீண்டும் முயலுங்கள்.',
          ),
        UtteranceErrorKind.micLost => tr(
            'The microphone stopped working. Please try again.',
            'மைக்ரோஃபோன் நின்றுவிட்டது. மீண்டும் முயலுங்கள்.',
          ),
        UtteranceErrorKind.timeout => _notHeard,
        UtteranceErrorKind.disposed => null,
      };

  /// Records one take: (for take 2, "Say it once more"), a beep, then the
  /// word until the parent stops speaking. Returns the take as WAV bytes.
  Future<List<int>> _take({required bool first}) async {
    _go(first ? _Step.take1 : _Step.take2);
    if (!first) {
      await _speech.speakTextAndWait(
        tr('Say it once more.', 'இன்னொரு தடவ சொல்லுங்க'),
      );
      _check();
    }
    await _playAndWait(_beep);
    _check();
    final rec = await _recorder.recordUtterance();
    _check();
    final wav = rec.wav;
    if (rec.status == UtteranceStatus.silence || wav == null) {
      throw _TakeFailed(_notHeard);
    }
    if (wav.length < FamilyVoiceStore.minBytes) {
      throw _TakeFailed(tr(
        'That was too short. Say the whole word after the beep.',
        'பதிவு மிகக் குறுகியது. ஒலிக்குப் பிறகு முழுச் சொல்லையும் சொல்லுங்கள்.',
      ));
    }
    return wav;
  }

  /// Plays WAV [bytes] and completes when it ends (or [until] completes,
  /// or after a safety timeout).
  Future<void> _playAndWait(List<int> bytes, {Future<void>? until}) async {
    try {
      await _player.stop();
      final done = _player.onPlayerComplete.first;
      await _player.play(
          BytesSource(Uint8List.fromList(bytes), mimeType: 'audio/wav'));
      await Future.any([
        done,
        ?until,
      ]).timeout(const Duration(seconds: 8));
    } catch (e) {
      debugPrint('Family voice playback failed: $e');
    } finally {
      if (until != null) {
        try {
          await _player.stop();
        } catch (_) {}
      }
    }
  }

  void _answer(VoiceCommand c) {
    final tap = _tap;
    if (tap != null && !tap.isCompleted) tap.complete(c);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final item = widget.item;
    final (title, hint) = switch (_step) {
      _Step.ready || _Step.preparing => (
          tr('Getting ready…', 'தயாராகிறது…'),
          tr('Stay quiet for a moment.', 'ஒரு நொடி அமைதியாக இருங்கள்.'),
        ),
      _Step.take1 => (
          tr('Say it now', 'இப்போ சொல்லுங்க'),
          tr('Say the word after the beep.', 'ஒலிக்குப் பிறகு சொல்லைச் சொல்லுங்கள்.'),
        ),
      _Step.take2 => (
          tr('Say it once more', 'இன்னொரு தடவ சொல்லுங்க'),
          tr('Say the word again after the beep.',
              'ஒலிக்குப் பிறகு மீண்டும் சொல்லுங்கள்.'),
        ),
      _Step.playing => (
          tr('Listen to both takes', 'இரண்டு பதிவுகளையும் கேளுங்கள்'),
          tr('Playing back what you said.', 'நீங்கள் சொன்னதை இயக்குகிறது.'),
        ),
      _Step.asking => (
          tr('Does it sound right?', 'சரியா இருக்கா?'),
          tr('Say “yes” or “no”, or tap a button.',
              '“சரி” அல்லது “வேண்டாம்” என்று சொல்லுங்கள், அல்லது பொத்தானைத் தட்டுங்கள்.'),
        ),
      _Step.saving => (tr('Saving…', 'சேமிக்கிறது…'), ''),
      _Step.error => (tr('Not recorded yet', 'இன்னும் பதிவாகவில்லை'), ''),
    };
    final recording = _step == _Step.take1 || _step == _Step.take2;
    final answering = _step == _Step.playing || _step == _Step.asking;

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AphSpace.gutter,
          0,
          AphSpace.gutter,
          AphSpace.lg,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (item.emoji != null)
              Text(
                item.emoji!,
                style: const TextStyle(fontSize: 48),
                textAlign: TextAlign.center,
              ),
            Text(
              item.target,
              style: t.headlineSmall,
              textAlign: TextAlign.center,
            ),
            const Gap(AphSpace.md),
            Semantics(
              liveRegion: true,
              child: Text(
                title,
                key: const ValueKey('fvr_step'),
                style: t.titleLarge?.copyWith(
                  color: recording ? AphColors.danger : AphColors.ink,
                ),
                textAlign: TextAlign.center,
              ),
            ),
            if (hint.isNotEmpty) ...[
              const Gap(AphSpace.xxs),
              Text(hint, style: t.bodyMedium, textAlign: TextAlign.center),
            ],
            const Gap(AphSpace.md),
            if (recording || _step == _Step.preparing)
              ClipRRect(
                borderRadius: BorderRadius.circular(AphRadius.sm),
                child: LinearProgressIndicator(
                  value: _level,
                  minHeight: 10,
                  backgroundColor: AphColors.surfaceSunken,
                  color: recording ? AphColors.danger : AphColors.inkSubtle,
                ),
              ),
            if (_step == _Step.saving)
              const Center(child: CircularProgressIndicator()),
            if (_step == _Step.error && _error != null)
              FeedbackBanner(
                tone: FeedbackTone.warning,
                title: _error!,
              ),
            if (answering) ...[
              Row(
                children: [
                  Expanded(
                    child: AphButton.secondary(
                      key: const ValueKey('fvr_no'),
                      label: tr('No, record again', 'இல்லை, மீண்டும்'),
                      icon: Icons.refresh_rounded,
                      onPressed: () => _answer(VoiceCommand.no),
                    ),
                  ),
                  const Gap(AphSpace.sm),
                  Expanded(
                    child: AphButton(
                      key: const ValueKey('fvr_yes'),
                      label: tr('Yes, save', 'சரி, சேமி'),
                      icon: Icons.check_rounded,
                      onPressed: () => _answer(VoiceCommand.yes),
                    ),
                  ),
                ],
              ),
              ValueListenableBuilder<bool>(
                valueListenable: _commands.available,
                builder: (context, on, _) => on
                    ? const SizedBox.shrink()
                    : Padding(
                        padding: const EdgeInsets.only(top: AphSpace.xs),
                        child: Text(
                          tr('Voice answers are off. Use the buttons.',
                              'குரல் பதில் இயங்கவில்லை. பொத்தான்களைப் பயன்படுத்துங்கள்.'),
                          style: t.bodySmall,
                          textAlign: TextAlign.center,
                        ),
                      ),
              ),
            ],
            if (_step == _Step.error) ...[
              const Gap(AphSpace.md),
              AphButton(
                key: const ValueKey('fvr_retry'),
                label: tr('Try again', 'மீண்டும் முயலுங்கள்'),
                icon: Icons.mic_rounded,
                onPressed: _run,
              ),
            ],
            const Gap(AphSpace.xs),
            Center(
              child: AphButton.ghost(
                label: tr('Cancel', 'ரத்து'),
                onPressed: () => Navigator.of(context).pop(false),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
