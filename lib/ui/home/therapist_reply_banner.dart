import 'package:vernacura/data/database_service/voice_message_database_service.dart';
import 'package:vernacura/data/models/voice_message.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/voice/voice_widgets.dart';
import 'package:flutter/material.dart';

/// "Your therapist sent a reply": one tap plays the therapist's voice reply
/// and marks it heard. Which reply shows is decided by [ReplyBanner.pick]:
/// unheard ones first, then the latest heard one for a week so it can be
/// played again. Shows nothing when there is no reply.
class TherapistReplyBanner extends StatefulWidget {
  const TherapistReplyBanner({super.key, required this.patientUid, this.service});

  final String patientUid;
  final VoiceMessageDatabaseService? service;

  @override
  State<TherapistReplyBanner> createState() => _TherapistReplyBannerState();
}

class _TherapistReplyBannerState extends State<TherapistReplyBanner> {
  late final _service = widget.service ?? VoiceMessageDatabaseService.shared;
  late Stream<List<VoiceReply>> _replies = _service.watchReplies(widget.patientUid);
  final _player = VoiceClipPlayer();
  String? _justPlayedId;
  bool _failed = false;

  @override
  void didUpdateWidget(TherapistReplyBanner old) {
    super.didUpdateWidget(old);
    if (old.patientUid != widget.patientUid) {
      _replies = _service.watchReplies(widget.patientUid);
      _justPlayedId = null;
    }
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  Future<void> _tap(VoiceReply reply) async {
    if (_player.playing.value) {
      await _player.stop();
      return;
    }
    final ok = await _player.play(reply.audio, reply.mimeType);
    if (!mounted) return;
    setState(() {
      _failed = !ok;
      if (ok) _justPlayedId = reply.id;
    });
    // Only a reply that actually started playing counts as heard.
    if (ok && !reply.heard) {
      try {
        await _service.markReplyHeard(widget.patientUid, reply.id);
      } catch (_) {/* stays unheard; the banner offers it again */}
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<List<VoiceReply>>(
      stream: _replies,
      builder: (context, snap) {
        final reply = ReplyBanner.pick(
          snap.data ?? const [],
          now: DateTime.now(),
          justPlayedId: _justPlayedId,
        );
        if (reply == null) return const SizedBox.shrink();
        final waiting = ReplyBanner.unheardCount(snap.data!);
        return Padding(
          padding: const EdgeInsets.only(top: AphSpace.md),
          child: ValueListenableBuilder<bool>(
            valueListenable: _player.playing,
            builder: (context, playing, _) => _BannerCard(
              heard: reply.heard,
              playing: playing,
              failed: _failed,
              moreWaiting: reply.heard ? waiting : waiting - 1,
              onTap: () => _tap(reply),
            ),
          ),
        );
      },
    );
  }
}

class _BannerCard extends StatelessWidget {
  const _BannerCard({
    required this.heard,
    required this.playing,
    required this.failed,
    required this.moreWaiting,
    required this.onTap,
  });

  final bool heard;
  final bool playing;
  final bool failed;
  final int moreWaiting;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final title = tr('Your therapist sent a reply', 'தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க');
    final hint = playing
        ? tr('Playing… tap to stop', 'கேட்கிறது… நிறுத்தத் தட்டுங்கள்')
        : failed
            ? tr('Could not play it. Tap to try again.', 'இயக்க முடியவில்லை. மீண்டும் தட்டுங்கள்.')
            : heard
                ? tr('Heard. Tap to listen again.', 'கேட்டாச்சு. மீண்டும் கேட்கத் தட்டுங்கள்.')
                : tr('Tap to listen', 'கேட்கத் தட்டுங்கள்');
    final more = moreWaiting > 0
        ? tr('$moreWaiting more waiting', 'இன்னும் $moreWaiting காத்திருக்கு')
        : null;
    final color = heard ? AphColors.success : AphColors.accent;
    return AphCard(
      key: const ValueKey('therapist_reply_banner'),
      color: heard ? AphColors.successSoft : AphColors.accentSoft,
      borderColor: color.withValues(alpha: 0.35),
      padding: const EdgeInsets.all(AphSpace.md),
      semanticLabel: [title, hint, ?more].join('. '),
      onTap: onTap,
      child: Row(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: const BoxDecoration(color: AphColors.surface, shape: BoxShape.circle),
            child: Icon(
              playing
                  ? Icons.volume_up_rounded
                  : heard
                      ? Icons.check_circle_rounded
                      : Icons.mark_email_unread_rounded,
              color: color,
              size: 30,
            ),
          ),
          const Gap(AphSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: t.titleMedium?.copyWith(color: AphColors.ink)),
                const Gap(AphSpace.xxs),
                Text(hint, style: t.bodyMedium),
                if (more != null) Text(more, style: t.bodySmall),
              ],
            ),
          ),
          Icon(playing ? Icons.stop_rounded : Icons.play_arrow_rounded, color: color, size: 32),
        ],
      ),
    );
  }
}
