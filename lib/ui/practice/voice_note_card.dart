import 'dart:async';

import 'package:vernacura/data/database_service/voice_message_database_service.dart';
import 'package:vernacura/data/models/voice_message.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/voice/voice_clip_recorder.dart';
import 'package:vernacura/ui/voice/voice_widgets.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

enum _Step { idle, recording, review, sending, sent, queued, discarded, failed }

/// End-of-session voice note: "How was today? Tell me". The parent records
/// up to a minute (the note does not end on a pause in the first 8 s),
/// listens back, can correct the transcript, and is asked "Send to the
/// therapist?". Yes saves it to `users/{uid}/voiceNotes`; No deletes it.
///
/// Self-contained: drop it into the session summary with the session's id
/// (see `UserDatabaseService.newSessionId`). It shows nothing when the
/// person has no linked therapist.
class VoiceNoteCard extends StatefulWidget {
  const VoiceNoteCard({
    super.key,
    required this.sessionId,
    this.sessionTitle = '',
    this.speakPrompts = true,
    this.liveTranscript = kIsWeb,
    this.hasTherapist,
    this.onSent,
  });

  /// The `users/{uid}/sessions` document id this note belongs to.
  final String sessionId;

  /// Exercise name shown to the therapist next to the note.
  final String sessionTitle;

  /// Read the two questions aloud (as the practice screens do).
  final bool speakPrompts;

  /// Show what the speech recogniser hears while recording. On by default
  /// only on the web: phones cannot reliably give the microphone to the
  /// recorder and the recogniser at the same time.
  final bool liveTranscript;

  /// Overrides the linked-therapist check (null: read the signed-in user).
  final bool? hasTherapist;

  /// Called with the new note's id once it is saved.
  final ValueChanged<String>? onSent;

  @override
  State<VoiceNoteCard> createState() => _VoiceNoteCardState();
}

class _VoiceNoteCardState extends State<VoiceNoteCard> {
  static String get _askHowToday =>
      tr('How was today? Tell me', 'இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க');
  static String get _askSend =>
      tr('Send to the therapist?', 'தெரபிஸ்டுக்கு அனுப்பட்டுமா?');

  final _speech = SpeechService.shared;
  final _transcript = TextEditingController();
  VoiceClipRecorder? _recorder;
  RecordedClip? _clip;
  _Step _step = _Step.idle;
  String? _error;
  Future<String>? _listening;
  bool _promptSpoken = false;

  bool get _hasTherapist {
    if (widget.hasTherapist != null) return widget.hasTherapist!;
    try {
      return Locator.userDatabaseService.currentUser.value?.hasTherapist ?? false;
    } catch (_) {
      return false;
    }
  }

  @override
  void initState() {
    super.initState();
    if (widget.speakPrompts && _hasTherapist) {
      // A short delay lets the summary settle before the question is read.
      Future.delayed(const Duration(milliseconds: 700), () {
        if (mounted && _step == _Step.idle && !_promptSpoken) {
          _promptSpoken = true;
          _speech.speakText(_askHowToday);
        }
      });
    }
  }

  @override
  void dispose() {
    _transcript.dispose();
    _recorder?.dispose();
    if (_listening != null) _speech.stopListening();
    super.dispose();
  }

  Future<void> _record() async {
    _promptSpoken = true;
    AskYesNoVoice.stop();
    await _speech.stopSpeaking();
    await _recorder?.dispose();
    final rec = VoiceClipRecorder(stopOnSilence: true);
    _recorder = rec;
    setState(() {
      _error = null;
      _clip = null;
      _transcript.clear();
    });
    if (!await rec.start()) {
      if (!mounted) return;
      setState(() => _error = _problemText(rec.problem));
      return;
    }
    if (!mounted) return;
    setState(() => _step = _Step.recording);
    if (widget.liveTranscript) {
      _listening = _speech
          .startListening(maxDuration: rec.maxDuration.inSeconds, pauseSeconds: 10)
          .catchError((_) => '');
    }
    final clip = await rec.finished;
    await _finishTranscript();
    if (!mounted || !identical(rec, _recorder)) return;
    if (clip == null) {
      setState(() {
        _step = _Step.idle;
        _error = _problemText(rec.problem);
      });
      return;
    }
    setState(() {
      _clip = clip;
      _step = _Step.review;
    });
    if (widget.speakPrompts) _askSendByVoice(clip);
  }

  /// Speaks "Send to the therapist?" and listens for a spoken yes / no
  /// while the Send / Discard buttons stay live; the first answer wins.
  Future<void> _askSendByVoice(RecordedClip clip) async {
    bool? yes;
    try {
      yes = await AskYesNoVoice.listen(_askSend, allowYes: true);
    } catch (_) {
      yes = null;
    }
    // A tap (or a new recording) may have answered already.
    if (!mounted || _step != _Step.review || !identical(clip, _clip)) return;
    if (yes == true) {
      await _send();
    } else if (yes == false) {
      _discard();
    }
  }

  Future<void> _finishTranscript() async {
    final listening = _listening;
    if (listening == null) return;
    _listening = null;
    await _speech.stopListening();
    final text = await listening.timeout(
      const Duration(seconds: 2),
      onTimeout: () => _speech.partial.value,
    );
    final heard = text.trim().isEmpty ? _speech.partial.value.trim() : text.trim();
    if (mounted && heard.isNotEmpty && _transcript.text.isEmpty) {
      _transcript.text = VoiceLimits.clipTranscript(heard);
    }
  }

  Future<void> _send() async {
    final clip = _clip;
    if (clip == null || _step == _Step.sending) return;
    AskYesNoVoice.stop();
    await _speech.stopSpeaking();
    setState(() {
      _step = _Step.sending;
      _error = null;
    });
    final note = VoiceNote(
      sessionId: widget.sessionId,
      sessionTitle: widget.sessionTitle,
      audio: clip.bytes,
      mimeType: clip.mimeType,
      durationMs: clip.duration.inMilliseconds,
      transcript: _transcript.text,
      language: LanguageService.currentLanguage == Language.tamil ? 'ta' : 'en',
      createdAt: DateTime.now(),
    );
    try {
      // Offline, Firestore keeps the write and sends it later; the future
      // only completes once the server has it, so do not wait forever.
      final id = await VoiceMessageDatabaseService.shared
          .sendVoiceNote(note)
          .timeout(const Duration(seconds: 20));
      if (!mounted) return;
      setState(() => _step = _Step.sent);
      widget.onSent?.call(id);
      if (widget.speakPrompts) {
        _speech.speakText(tr('Sent to the therapist', 'தெரபிஸ்டுக்கு அனுப்பியாச்சு'));
      }
    } on TimeoutException {
      if (mounted) setState(() => _step = _Step.queued);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _step = _Step.failed;
        _error = tr('Could not send the note. Check your internet connection and try again.',
            'குறிப்பை அனுப்ப முடியவில்லை. இணையத்தைச் சரிபார்த்து மீண்டும் முயலுங்கள்.');
      });
    }
  }

  void _discard() {
    AskYesNoVoice.stop();
    _speech.stopSpeaking();
    setState(() {
      _clip = null;
      _transcript.clear();
      _step = _Step.discarded;
    });
  }

  String _problemText(RecorderProblem p) => switch (p) {
        RecorderProblem.noPermission => tr(
            'Vernacura needs microphone permission. Please allow it in your phone settings.',
            'மைக்ரோஃபோன் அனுமதி தேவை. தொலைபேசி அமைப்புகளில் அனுமதிக்கவும்.'),
        RecorderProblem.unsupported => tr('This device cannot record a voice note.',
            'இந்தச் சாதனத்தில் குரல் குறிப்பைப் பதிவு செய்ய முடியாது.'),
        RecorderProblem.empty => tr('Nothing was recorded. Please try again.',
            'எதுவும் பதிவாகவில்லை. மீண்டும் முயலுங்கள்.'),
        RecorderProblem.tooLarge => tr('The note is too long to send. Please record a shorter one.',
            'குறிப்பு மிக நீளம். சுருக்கமாகப் பதிவு செய்யுங்கள்.'),
        _ => tr('Could not record. Please try again.', 'பதிவு செய்ய முடியவில்லை. மீண்டும் முயலுங்கள்.'),
      };

  @override
  Widget build(BuildContext context) {
    if (!_hasTherapist) return const SizedBox.shrink();
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(top: AphSpace.lg),
      child: AphCard(
        key: const ValueKey('voice_note_card'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Icon(Icons.record_voice_over_rounded, color: AphColors.primary, size: 28),
                const Gap(AphSpace.sm),
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(_askHowToday, style: t.titleLarge),
                  ),
                ),
                ReadAloudButton(
                  text: _askHowToday,
                  compact: true,
                  label: tr('Listen', 'கேளுங்கள்'),
                ),
              ],
            ),
            const Gap(AphSpace.xxs),
            Text(
              tr('A voice note for your therapist, up to 1 minute.',
                  'உங்கள் தெரபிஸ்டுக்கு ஒரு குரல் குறிப்பு, 1 நிமிடம் வரை.'),
              style: t.bodyMedium,
            ),
            const Gap(AphSpace.md),
            if (_error != null) ...[
              FeedbackBanner(tone: FeedbackTone.error, title: _error!),
              const Gap(AphSpace.md),
            ],
            ..._body(context),
          ],
        ),
      ),
    );
  }

  List<Widget> _body(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final clip = _clip;
    switch (_step) {
      case _Step.idle:
        return [
          AphButton(
            key: const ValueKey('voice_note_record'),
            label: tr('Record a voice note', 'குரல் குறிப்பு பதிவு செய்'),
            icon: Icons.mic_rounded,
            onPressed: _record,
          ),
        ];
      case _Step.recording:
        return [
          RecordingStatus(
            recorder: _recorder!,
            recordingLabel: tr('Recording', 'பதிவாகிறது'),
            stopLabel: tr('Done talking', 'பேசி முடிச்சாச்சு'),
            onStop: () => _recorder?.stop(),
          ),
          if (widget.liveTranscript) ...[
            const Gap(AphSpace.sm),
            ValueListenableBuilder<String>(
              valueListenable: _speech.partial,
              builder: (context, text, _) => Text(
                text.isEmpty ? '…' : text,
                style: t.bodyLarge?.copyWith(color: AphColors.inkMuted),
              ),
            ),
          ],
        ];
      case _Step.review:
      case _Step.sending:
      case _Step.failed:
        final busy = _step == _Step.sending;
        return [
          if (clip != null)
            Row(
              children: [
                Expanded(
                  child: VoiceClipPlayButton(
                    bytes: clip.bytes,
                    mimeType: clip.mimeType,
                    playLabel: tr('Play my note', 'என் குறிப்பைக் கேள்'),
                    stopLabel: tr('Stop', 'நிறுத்து'),
                    expand: true,
                  ),
                ),
                const Gap(AphSpace.sm),
                Text(formatClock(clip.duration), style: t.titleMedium),
              ],
            ),
          const Gap(AphSpace.md),
          AphTextField(
            controller: _transcript,
            label: tr('What we heard (you can correct it)', 'நாங்கள் கேட்டது (திருத்தலாம்)'),
            hint: tr('Optional', 'விருப்பம்'),
            maxLines: 3,
            textInputAction: TextInputAction.done,
            textCapitalization: TextCapitalization.sentences,
          ),
          const Gap(AphSpace.md),
          Text(_askSend, style: t.titleMedium, key: const ValueKey('voice_note_ask_send')),
          const Gap(AphSpace.sm),
          Row(
            children: [
              Expanded(
                child: AphButton(
                  key: const ValueKey('voice_note_yes'),
                  label: tr('Yes, send', 'ஆமா, அனுப்பு'),
                  icon: Icons.send_rounded,
                  loading: busy,
                  onPressed: _send,
                ),
              ),
              const Gap(AphSpace.sm),
              Expanded(
                child: AphButton.secondary(
                  key: const ValueKey('voice_note_no'),
                  label: tr("No, don't send", 'வேண்டாம்'),
                  icon: Icons.close_rounded,
                  onPressed: busy ? null : _discard,
                ),
              ),
            ],
          ),
        ];
      case _Step.sent:
        return [
          FeedbackBanner(
            tone: FeedbackTone.success,
            title: tr('Sent to the therapist', 'தெரபிஸ்டுக்கு அனுப்பியாச்சு'),
            message: tr('You will see their reply on the Today screen.',
                'அவர்களின் பதில் இன்றைய திரையில் தெரியும்.'),
          ),
        ];
      case _Step.queued:
        return [
          FeedbackBanner(
            tone: FeedbackTone.info,
            title: tr('Saved on this phone', 'இந்தத் தொலைபேசியில் சேமிக்கப்பட்டது'),
            message: tr('It will be sent when the internet is back.',
                'இணையம் வந்ததும் அனுப்பப்படும்.'),
          ),
        ];
      case _Step.discarded:
        return [
          Text(tr('Not sent. The note was deleted.', 'அனுப்பவில்லை. குறிப்பு நீக்கப்பட்டது.'),
              style: t.bodyLarge),
          const Gap(AphSpace.sm),
          AphButton.secondary(
            label: tr('Record again', 'மீண்டும் பதிவு செய்'),
            icon: Icons.mic_rounded,
            onPressed: _record,
          ),
        ];
    }
  }
}
