import 'dart:async';

import 'package:flutter/material.dart';
import 'package:vernacura/logic/command_listener.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:vernacura/logic/voice_intent.dart';
import 'package:vernacura/ui/design/tokens.dart';

/// Speaks [spoken] and listens for a spoken yes or no. Returns true / false,
/// or null when nothing usable was heard (or it was cancelled).
typedef YesNoVoice = Future<bool?> Function(String spoken, {required bool allowYes});

/// The voice side of [askYesNo], replaceable in tests.
abstract final class AskYesNoVoice {
  /// Tests set this to answer without the microphone (or never answer).
  static YesNoVoice? debugVoice;

  /// Speaks [spoken], then listens up to [window] for yes / no (keywords,
  /// then free sentences through voice_intent). With [allowYes] false,
  /// only "no" counts.
  static Future<bool?> listen(
    String spoken, {
    required bool allowYes,
    Duration window = const Duration(seconds: 7),
  }) async {
    final fake = debugVoice;
    if (fake != null) return fake(spoken, allowYes: allowYes);
    final speech = SpeechService.shared;
    await speech.speakTextAndWait(spoken, maxWait: const Duration(seconds: 10));
    final allowed = allowYes ? yesNoCommands : const [VoiceCommand.no];
    final heard = await CommandListener.shared
        .listen(allowed, window: window, understand: understandCommand);
    return switch (heard) {
      VoiceCommand.yes => true,
      VoiceCommand.no => false,
      _ => null,
    };
  }

  /// Stops speaking and listening (the person tapped, or the dialog closed).
  static void stop() {
    if (debugVoice != null) return;
    CommandListener.shared.cancel();
    SpeechService.shared.stopSpeaking();
  }
}

/// Asks a yes/no [question] the voice-first way: speaks it, shows big Yes
/// and No buttons, and at the same time listens for "yes"/"ஆமா"/"சரி" or
/// "no"/"இல்ல"/"வேண்டாம்". The first answer (tap or voice) wins; closing the
/// dialog is "no".
///
/// For [destructive] questions (delete, unlink...) a spoken "yes" is not
/// enough: the prompt asks the person to tap, and only a spoken "no" counts.
Future<bool> askYesNo(
  BuildContext context,
  String question, {
  String? message,
  String? yesLabel,
  String? noLabel,
  bool destructive = false,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (_) => YesNoDialog(
      question: question,
      message: message,
      yesLabel: yesLabel ?? tr('Yes', 'ஆமா'),
      noLabel: noLabel ?? tr('No', 'இல்ல'),
      destructive: destructive,
    ),
  );
  return ok ?? false;
}

/// The dialog behind [askYesNo].
class YesNoDialog extends StatefulWidget {
  const YesNoDialog({
    super.key,
    required this.question,
    this.message,
    required this.yesLabel,
    required this.noLabel,
    this.destructive = false,
  });

  final String question;
  final String? message;
  final String yesLabel;
  final String noLabel;
  final bool destructive;

  @override
  State<YesNoDialog> createState() => _YesNoDialogState();
}

class _YesNoDialogState extends State<YesNoDialog> {
  bool _answered = false;
  bool _heardNothing = false;

  String get _spoken {
    final parts = [widget.question, if (widget.message != null) widget.message!];
    parts.add(widget.destructive
        ? tr('Tap ${widget.yesLabel} to confirm, or say no.',
            '${widget.yesLabel} தட்டி உறுதிசெய்யுங்கள், அல்லது இல்ல என்று சொல்லுங்கள்.')
        : tr('Say yes or no.', 'ஆமா அல்லது இல்ல சொல்லுங்க.'));
    return parts.join(' ');
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _listen());
  }

  @override
  void dispose() {
    if (!_answered) AskYesNoVoice.stop();
    super.dispose();
  }

  Future<void> _listen() async {
    bool? heard;
    try {
      heard = await AskYesNoVoice.listen(_spoken, allowYes: !widget.destructive);
    } catch (_) {
      heard = null;
    }
    if (!mounted || _answered) return;
    if (heard == null) {
      setState(() => _heardNothing = true);
      return;
    }
    _answer(heard, byVoice: true);
  }

  void _answer(bool yes, {bool byVoice = false}) {
    if (_answered) return;
    _answered = true;
    if (!byVoice) AskYesNoVoice.stop();
    Navigator.of(context).pop(yes);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return AlertDialog(
      key: const ValueKey('ask_yes_no'),
      title: Text(widget.question),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.message != null) ...[
            Text(widget.message!, style: t.bodyLarge),
            const SizedBox(height: AphSpace.md),
          ],
          ValueListenableBuilder<bool>(
            valueListenable: CommandListener.shared.listening,
            builder: (context, listening, _) => Row(
              children: [
                Icon(
                  listening ? Icons.mic_rounded : Icons.mic_none_rounded,
                  color: listening ? AphColors.primary : AphColors.inkMuted,
                ),
                const SizedBox(width: AphSpace.xs),
                Expanded(
                  child: Text(
                    _heardNothing && !listening
                        ? tr('Tap your answer.', 'பதிலைத் தட்டுங்கள்.')
                        : widget.destructive
                            ? tr('Say "no", or tap.', '"இல்ல" சொல்லுங்கள், அல்லது தட்டுங்கள்.')
                            : tr('Say "yes" or "no", or tap.',
                                '"ஆமா" அல்லது "இல்ல" சொல்லுங்கள், அல்லது தட்டுங்கள்.'),
                    style: t.bodyMedium,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AphSpace.lg),
          SizedBox(
            height: 64,
            child: FilledButton.icon(
              key: const ValueKey('ask_yes'),
              style: widget.destructive
                  ? FilledButton.styleFrom(backgroundColor: AphColors.danger)
                  : null,
              onPressed: () => _answer(true),
              icon: const Icon(Icons.check_rounded, size: 28),
              label: Text(widget.yesLabel, style: const TextStyle(fontSize: 20)),
            ),
          ),
          const SizedBox(height: AphSpace.sm),
          SizedBox(
            height: 64,
            child: OutlinedButton.icon(
              key: const ValueKey('ask_no'),
              onPressed: () => _answer(false),
              icon: const Icon(Icons.close_rounded, size: 28),
              label: Text(widget.noLabel, style: const TextStyle(fontSize: 20)),
            ),
          ),
        ],
      ),
    );
  }
}
