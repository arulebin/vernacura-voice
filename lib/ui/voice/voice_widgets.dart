import 'dart:async';

import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/voice/voice_clip_recorder.dart';
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// Plays clips from memory. `BytesSource` works on Android and iOS; on the
/// web audioplayers turns the bytes into a data URI using [mimeType], so
/// the stored MIME type has to be right.
class VoiceClipPlayer {
  final AudioPlayer _player = AudioPlayer();
  final playing = ValueNotifier<bool>(false);
  StreamSubscription<void>? _complete;
  StreamSubscription<PlayerState>? _state;

  VoiceClipPlayer() {
    _complete = _player.onPlayerComplete.listen((_) => playing.value = false);
    _state = _player.onPlayerStateChanged.listen((s) {
      if (s == PlayerState.stopped || s == PlayerState.completed) playing.value = false;
    });
  }

  /// Starts playback. Returns false when it could not start.
  Future<bool> play(Uint8List bytes, String mimeType) async {
    if (bytes.isEmpty) return false;
    try {
      await _player.stop();
      await _player.play(BytesSource(bytes, mimeType: mimeType));
      playing.value = true;
      return true;
    } catch (e) {
      debugPrint('Voice clip playback failed: $e');
      playing.value = false;
      return false;
    }
  }

  Future<void> stop() async {
    try {
      await _player.stop();
    } catch (_) {}
    playing.value = false;
  }

  Future<void> dispose() async {
    await _complete?.cancel();
    await _state?.cancel();
    try {
      await _player.dispose();
    } catch (_) {}
    playing.dispose();
  }
}

/// A play / stop button for one clip, with words as well as an icon.
class VoiceClipPlayButton extends StatefulWidget {
  const VoiceClipPlayButton({
    super.key,
    required this.bytes,
    required this.mimeType,
    required this.playLabel,
    required this.stopLabel,
    this.expand = false,
    this.onFailed,
  });

  final Uint8List bytes;
  final String mimeType;
  final String playLabel;
  final String stopLabel;
  final bool expand;
  final VoidCallback? onFailed;

  @override
  State<VoiceClipPlayButton> createState() => _VoiceClipPlayButtonState();
}

class _VoiceClipPlayButtonState extends State<VoiceClipPlayButton> {
  final _player = VoiceClipPlayer();

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    if (_player.playing.value) {
      await _player.stop();
      return;
    }
    final ok = await _player.play(widget.bytes, widget.mimeType);
    if (!ok) widget.onFailed?.call();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: _player.playing,
      builder: (context, playing, _) => AphButton.secondary(
        label: playing ? widget.stopLabel : widget.playLabel,
        icon: playing ? Icons.stop_rounded : Icons.play_arrow_rounded,
        expand: widget.expand,
        onPressed: widget.bytes.isEmpty ? null : _toggle,
      ),
    );
  }
}

/// While recording: a red dot, the running time against the limit, a
/// time bar, an input level bar and a stop button.
class RecordingStatus extends StatelessWidget {
  const RecordingStatus({
    super.key,
    required this.recorder,
    required this.recordingLabel,
    required this.stopLabel,
    required this.onStop,
  });

  final VoiceClipRecorder recorder;

  /// e.g. "Recording" / "பதிவாகிறது".
  final String recordingLabel;
  final String stopLabel;
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final max = recorder.maxDuration;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ValueListenableBuilder<Duration>(
          valueListenable: recorder.elapsed,
          builder: (context, elapsed, _) {
            final frac = max.inMilliseconds == 0
                ? 0.0
                : (elapsed.inMilliseconds / max.inMilliseconds).clamp(0.0, 1.0);
            return Semantics(
              liveRegion: true,
              label: '$recordingLabel ${formatClock(elapsed)} / ${formatClock(max)}',
              excludeSemantics: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 14,
                        height: 14,
                        decoration: const BoxDecoration(
                          color: AphColors.danger,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const Gap(AphSpace.xs),
                      Expanded(
                        child: Text(recordingLabel,
                            style: t.titleMedium?.copyWith(color: AphColors.danger)),
                      ),
                      Text(
                        '${formatClock(elapsed)} / ${formatClock(max)}',
                        key: const ValueKey('voice_timer'),
                        style: t.titleMedium?.copyWith(
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                  const Gap(AphSpace.xs),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(AphRadius.pill),
                    child: LinearProgressIndicator(
                      value: frac,
                      minHeight: 8,
                      color: AphColors.danger,
                      backgroundColor: AphColors.dangerSoft,
                    ),
                  ),
                ],
              ),
            );
          },
        ),
        const Gap(AphSpace.xs),
        ExcludeSemantics(
          child: ValueListenableBuilder<double>(
            valueListenable: recorder.level,
            builder: (context, level, _) => ClipRRect(
              borderRadius: BorderRadius.circular(AphRadius.pill),
              child: LinearProgressIndicator(
                value: level,
                minHeight: 6,
                color: AphColors.primary,
                backgroundColor: AphColors.surfaceSunken,
              ),
            ),
          ),
        ),
        const Gap(AphSpace.md),
        AphButton(
          label: stopLabel,
          icon: Icons.stop_rounded,
          variant: AphButtonVariant.danger,
          onPressed: onStop,
        ),
      ],
    );
  }
}
