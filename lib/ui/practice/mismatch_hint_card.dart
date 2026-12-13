import 'dart:io' show File;

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:path_provider/path_provider.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/logic/mismatch_hint.dart';
import 'package:vernacura/logic/scoring/mismatch.dart';
import 'package:vernacura/logic/scoring/score.dart' show greatScore;
import 'package:vernacura/logic/scoring/wav.dart' show speechSegmentWav;
import 'package:vernacura/logic/sound_profile.dart';
import 'package:vernacura/ui/design/components.dart';

/// The parent's hint under a child's try, or null when there is nothing to
/// say: the try was "great" or no part of the word clearly stood out.
Widget? mismatchHintFor(PracticeItem item, double score, Mismatch? mismatch) {
  if (mismatch == null || score >= greatScore) return null;
  return Padding(
    padding: const EdgeInsets.only(top: AphSpace.sm),
    child: MismatchHintCard(
      key: ValueKey('mismatch_${identityHashCode(mismatch)}'),
      item: item,
      hint: describeMismatch(item.target, mismatch),
    ),
  );
}

/// Notes a child's scored try in the signed-in child's [SoundProfile]: the
/// letter the scorer pointed at, and the hard sounds of a low-scoring word.
/// Never throws.
void noteChildTry(PracticeItem item, double score, Mismatch? mismatch) {
  try {
    final uid = Locator.userDatabaseService.currentUser.value?.uid;
    if (uid == null || !item.locale.startsWith('ta')) return;
    final letter = mismatch == null ? null : describeMismatch(item.target, mismatch).letter;
    SoundProfile.of(uid)
        .recordTry(word: item.target, score: score.round(), flaggedLetter: letter)
        .catchError((Object e) => debugPrint('[sounds] note failed: $e'));
  } catch (e) {
    debugPrint('[sounds] note failed: $e');
  }
}

/// A small, gentle line for the parent after a child's try that was not
/// yet "great": which part of the word sounded different, a tip, and a
/// button to hear that part of the parent's own recording slowly.
/// Never a number, never a mark for the child.
class MismatchHintCard extends StatefulWidget {
  const MismatchHintCard({
    super.key,
    required this.item,
    required this.hint,
    this.store,
    this.playbackRate = 0.7,
  });

  final PracticeItem item;
  final MismatchHint hint;
  final FamilyVoiceStore? store;
  final double playbackRate;

  @override
  State<MismatchHintCard> createState() => _MismatchHintCardState();
}

class _MismatchHintCardState extends State<MismatchHintCard> {
  late final FamilyVoiceStore _store = widget.store ?? FamilyVoiceStore.instance;
  AudioPlayer? _player;
  bool _busy = false;
  bool _failed = false;

  bool get _hasRecording =>
      _store.hasReference(widget.item.voiceKey) || widget.item.referenceAudio != null;

  @override
  void dispose() {
    _player?.dispose();
    super.dispose();
  }

  Future<List<int>?> _modelBytes() async {
    final m = await _store.modelFor(widget.item.voiceKey);
    final asset = m == null ? widget.item.referenceAudio : (m.isAsset ? m.path : null);
    if (asset != null) return (await rootBundle.load(asset)).buffer.asUint8List();
    if (m != null) return File(m.path).readAsBytes();
    return null;
  }

  Future<void> _hearSlowly() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      final bytes = await _modelBytes();
      final cut = bytes == null
          ? null
          : speechSegmentWav(bytes, from: widget.hint.from, to: widget.hint.to);
      if (cut == null) throw StateError('no segment');
      final dir = await getTemporaryDirectory();
      final f = File('${dir.path}/part_${FamilyVoiceStore.fileNameFor(widget.item.voiceKey)}');
      await f.writeAsBytes(cut, flush: true);
      final p = _player ??= AudioPlayer();
      await p.stop();
      await p.setPlaybackRate(widget.playbackRate);
      await p.play(DeviceFileSource(f.path));
    } catch (e) {
      debugPrint('[hint] slow part failed: $e');
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return AphCard(
      key: const ValueKey('mismatch_hint'),
      color: AphColors.infoSoft,
      borderColor: AphColors.infoSoft,
      padding: const EdgeInsets.all(AphSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.lightbulb_outline_rounded, color: AphColors.info, size: 22),
              const Gap(AphSpace.xs),
              Expanded(
                child: Text(
                  tr('For you: ', 'உங்களுக்கு: ') + widget.hint.line,
                  style: t.bodyMedium,
                ),
              ),
            ],
          ),
          if (_hasRecording) ...[
            const Gap(AphSpace.xs),
            AphButton.ghost(
              key: const ValueKey('hear_part_slowly'),
              label: tr('Hear that part slowly', 'அந்தப் பகுதியை மெதுவாகக் கேளுங்கள்'),
              icon: Icons.slow_motion_video_rounded,
              loading: _busy,
              onPressed: _hearSlowly,
            ),
          ],
          if (_failed)
            Text(
              tr("Couldn't play that part. Play the whole word instead.",
                  'அந்தப் பகுதியை இயக்க முடியவில்லை. முழுச் சொல்லைக் கேளுங்கள்.'),
              style: t.bodySmall,
            ),
        ],
      ),
    );
  }
}
