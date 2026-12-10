import 'package:vernacura/data/database_service/voice_message_database_service.dart';
import 'package:vernacura/data/models/voice_message.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/voice/voice_clip_recorder.dart';
import 'package:vernacura/ui/voice/voice_widgets.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

/// Therapist view of the family's voice notes (newest first), each with a
/// play button, the transcript, the replies already sent and a recorder
/// for a spoken reply. The reply appears as a banner on the family's
/// Today screen.
class VoiceNotesSection extends StatefulWidget {
  const VoiceNotesSection({
    super.key,
    required this.patientUid,
    required this.therapistCode,
    this.isChild = true,
    this.service,
  });

  final String patientUid;
  final String therapistCode;
  final bool isChild;
  final VoiceMessageDatabaseService? service;

  @override
  State<VoiceNotesSection> createState() => _VoiceNotesSectionState();
}

class _VoiceNotesSectionState extends State<VoiceNotesSection> {
  late final _service = widget.service ?? VoiceMessageDatabaseService.shared;
  late final _notes = _service.watchNotes(widget.patientUid);
  late final _replies = _service.watchReplies(widget.patientUid, limit: 20);

  /// The note whose reply recorder is open (one at a time).
  String? _replyingTo;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(
          widget.isChild ? 'Voice notes from the parent' : 'Voice notes from the family',
          subtitle: 'Recorded after practice sessions, newest first. '
              'Reply in your own voice; they hear it from their Today screen.',
        ),
        StreamBuilder<List<VoiceNote>>(
          stream: _notes,
          builder: (context, notesSnap) {
            if (notesSnap.hasError) {
              return const FeedbackBanner(
                tone: FeedbackTone.error,
                title: 'Could not load voice notes',
                message: 'Check your connection and that this patient is still linked to you.',
              );
            }
            if (!notesSnap.hasData) return const LoadingState(label: 'Loading voice notes…');
            final notes = notesSnap.data!;
            if (notes.isEmpty) {
              return const EmptyState(
                icon: Icons.record_voice_over_rounded,
                title: 'No voice notes yet',
                message: 'The family is asked for one at the end of each session.',
              );
            }
            return StreamBuilder<List<VoiceReply>>(
              stream: _replies,
              builder: (context, repliesSnap) {
                final replies = repliesSnap.data ?? const <VoiceReply>[];
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final note in notes) ...[
                      _NoteCard(
                        note: note,
                        replies: [
                          for (final r in replies)
                            if (r.noteId == note.id) r,
                        ],
                        replying: _replyingTo == note.id,
                        onReply: () => setState(() => _replyingTo = note.id),
                        onCloseReply: () => setState(() => _replyingTo = null),
                        recorder: _ReplyRecorder(
                          key: ValueKey('reply_${note.id}'),
                          onSend: (clip) => _service.sendReply(
                            patientUid: widget.patientUid,
                            therapistCode: widget.therapistCode,
                            reply: VoiceReply(
                              noteId: note.id,
                              sessionId: note.sessionId,
                              therapistUid: '',
                              therapistCode: widget.therapistCode,
                              audio: clip.bytes,
                              mimeType: clip.mimeType,
                              durationMs: clip.duration.inMilliseconds,
                              createdAt: DateTime.now(),
                            ),
                          ),
                          onDone: () => setState(() => _replyingTo = null),
                        ),
                      ),
                      const Gap(AphSpace.sm),
                    ],
                  ],
                );
              },
            );
          },
        ),
      ],
    );
  }
}

class _NoteCard extends StatelessWidget {
  const _NoteCard({
    required this.note,
    required this.replies,
    required this.replying,
    required this.onReply,
    required this.onCloseReply,
    required this.recorder,
  });

  final VoiceNote note;
  final List<VoiceReply> replies;
  final bool replying;
  final VoidCallback onReply;
  final VoidCallback onCloseReply;
  final Widget recorder;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final when = DateFormat('d MMM, h:mm a').format(note.createdAt);
    return AphCard(
      key: ValueKey('voice_note_${note.id}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            note.sessionTitle.isEmpty ? 'After a session' : 'After: ${note.sessionTitle}',
            style: t.titleMedium,
          ),
          Text(
            '$when · ${formatClock(note.duration)}'
            '${note.language == 'ta' ? ' · Tamil' : note.language == 'en' ? ' · English' : ''}',
            style: t.bodySmall,
          ),
          const Gap(AphSpace.sm),
          Align(
            alignment: Alignment.centerLeft,
            child: VoiceClipPlayButton(
              bytes: note.audio,
              mimeType: note.mimeType,
              playLabel: 'Play note',
              stopLabel: 'Stop',
            ),
          ),
          const Gap(AphSpace.sm),
          Text('Transcript', style: t.labelLarge),
          SelectableText(
            note.transcript.isEmpty ? 'No transcript for this note.' : note.transcript,
            style: note.transcript.isEmpty
                ? t.bodyMedium?.copyWith(color: AphColors.inkSubtle)
                : t.bodyLarge,
          ),
          for (final r in replies) ...[
            const Divider(height: AphSpace.lg),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Your reply · ${formatClock(r.duration)}', style: t.titleSmall),
                      Text(
                        r.heard
                            ? 'Heard ${DateFormat('d MMM, h:mm a').format(r.heardAt!)}'
                            : 'Sent ${DateFormat('d MMM, h:mm a').format(r.createdAt)} · not heard yet',
                        style: t.bodySmall,
                      ),
                    ],
                  ),
                ),
                VoiceClipPlayButton(
                  bytes: r.audio,
                  mimeType: r.mimeType,
                  playLabel: 'Play',
                  stopLabel: 'Stop',
                ),
              ],
            ),
          ],
          const Gap(AphSpace.md),
          if (replying) ...[
            recorder,
            const Gap(AphSpace.xs),
            Align(
              alignment: Alignment.centerRight,
              child: AphButton.ghost(label: 'Close', onPressed: onCloseReply),
            ),
          ] else
            AphButton.secondary(
              label: replies.isEmpty ? 'Reply with your voice' : 'Record another reply',
              icon: Icons.mic_rounded,
              onPressed: onReply,
            ),
        ],
      ),
    );
  }
}

enum _ReplyStep { idle, recording, preview, sending }

/// Record, listen, then send or discard a spoken reply (up to 1 minute).
class _ReplyRecorder extends StatefulWidget {
  const _ReplyRecorder({super.key, required this.onSend, required this.onDone});

  final Future<String> Function(RecordedClip clip) onSend;
  final VoidCallback onDone;

  @override
  State<_ReplyRecorder> createState() => _ReplyRecorderState();
}

class _ReplyRecorderState extends State<_ReplyRecorder> {
  VoiceClipRecorder? _recorder;
  RecordedClip? _clip;
  _ReplyStep _step = _ReplyStep.idle;
  String? _error;

  @override
  void dispose() {
    _recorder?.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    await _recorder?.dispose();
    // The therapist stops it by hand: no end-of-speech cut-off.
    final rec = VoiceClipRecorder(stopOnSilence: false);
    _recorder = rec;
    setState(() {
      _error = null;
      _clip = null;
    });
    if (!await rec.start()) {
      if (mounted) setState(() => _error = _problem(rec.problem));
      return;
    }
    if (!mounted) return;
    setState(() => _step = _ReplyStep.recording);
    final clip = await rec.finished;
    if (!mounted || !identical(rec, _recorder)) return;
    setState(() {
      _clip = clip;
      _step = clip == null ? _ReplyStep.idle : _ReplyStep.preview;
      if (clip == null) _error = _problem(rec.problem);
    });
  }

  Future<void> _send() async {
    final clip = _clip;
    if (clip == null) return;
    setState(() {
      _step = _ReplyStep.sending;
      _error = null;
    });
    try {
      await widget.onSend(clip);
      if (!mounted) return;
      showAphSnack(context, 'Reply sent. The family sees it on their Today screen.',
          tone: FeedbackTone.success);
      widget.onDone();
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _step = _ReplyStep.preview;
        _error = 'Reply not sent. Check your connection and that this patient is linked to you.';
      });
    }
  }

  static String _problem(RecorderProblem p) => switch (p) {
        RecorderProblem.noPermission =>
          'Microphone access was blocked. Allow the microphone and try again.',
        RecorderProblem.unsupported => 'This device cannot record audio.',
        RecorderProblem.empty => 'Nothing was recorded. Check the microphone and try again.',
        RecorderProblem.tooLarge => 'The reply is too long to send. Please keep it under a minute.',
        _ => 'Could not record. Please try again.',
      };

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final clip = _clip;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_error != null) ...[
          FeedbackBanner(tone: FeedbackTone.error, title: _error!),
          const Gap(AphSpace.sm),
        ],
        switch (_step) {
          _ReplyStep.idle => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Speak to the family in your own voice (up to 1 minute).',
                    style: t.bodyMedium),
                const Gap(AphSpace.sm),
                AphButton(
                  label: 'Start recording',
                  icon: Icons.mic_rounded,
                  onPressed: _start,
                ),
              ],
            ),
          _ReplyStep.recording => RecordingStatus(
              recorder: _recorder!,
              recordingLabel: 'Recording',
              stopLabel: 'Stop',
              onStop: () => _recorder?.stop(),
            ),
          _ReplyStep.preview || _ReplyStep.sending => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Listen before sending (${formatClock(clip!.duration)}):',
                    style: t.bodyMedium),
                const Gap(AphSpace.xs),
                Align(
                  alignment: Alignment.centerLeft,
                  child: VoiceClipPlayButton(
                    bytes: clip.bytes,
                    mimeType: clip.mimeType,
                    playLabel: 'Play reply',
                    stopLabel: 'Stop',
                  ),
                ),
                const Gap(AphSpace.sm),
                AphButton(
                  label: 'Send to family',
                  icon: Icons.send_rounded,
                  loading: _step == _ReplyStep.sending,
                  onPressed: _send,
                ),
                const Gap(AphSpace.xs),
                Row(
                  children: [
                    Expanded(
                      child: AphButton.secondary(
                        label: 'Record again',
                        icon: Icons.refresh_rounded,
                        onPressed: _step == _ReplyStep.sending ? null : _start,
                      ),
                    ),
                    const Gap(AphSpace.xs),
                    Expanded(
                      child: AphButton.secondary(
                        label: 'Discard',
                        icon: Icons.delete_outline_rounded,
                        onPressed: _step == _ReplyStep.sending
                            ? null
                            : () => setState(() {
                                  _clip = null;
                                  _step = _ReplyStep.idle;
                                }),
                      ),
                    ),
                  ],
                ),
              ],
            ),
        },
      ],
    );
  }
}
