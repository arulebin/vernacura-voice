import 'package:flutter/material.dart';
import 'package:vernacura/data/learning/sound_tips.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/sound_profile.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/practice/sound_practice_page.dart';

/// "Sounds to work on" on the Progress page: up to three sounds that keep
/// coming up in a child's tries, each with its tip and a "Practise" button.
/// Shows nothing until there is enough evidence.
class SoundsToWorkOn extends StatefulWidget {
  const SoundsToWorkOn({super.key, required this.profile});

  final SoundProfile profile;

  @override
  State<SoundsToWorkOn> createState() => _SoundsToWorkOnState();
}

class _SoundsToWorkOnState extends State<SoundsToWorkOn> {
  late final Future<void> _loaded = widget.profile.load();

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return FutureBuilder<void>(
      future: _loaded,
      builder: (context, snap) => ValueListenableBuilder<int>(
        valueListenable: widget.profile.changes,
        builder: (context, _, _) {
          if (snap.connectionState != ConnectionState.done) return const SizedBox.shrink();
          final sounds = widget.profile.soundsToWorkOn();
          if (sounds.isEmpty) return const SizedBox.shrink();
          return Column(
            key: const ValueKey('sounds_to_work_on'),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SectionHeader(
                tr('Sounds to work on', 'பயிற்சி தேவைப்படும் ஒலிகள்'),
                subtitle: tr('From recent tries. A guide for home, not a test.',
                    'சமீபத்திய முயற்சிகளிலிருந்து. வீட்டுப் பயிற்சிக்கான வழிகாட்டி, தேர்வு அல்ல.'),
              ),
              for (final l in sounds) ...[
                AphCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(l, style: t.headlineMedium),
                          const Gap(AphSpace.md),
                          Expanded(
                            child: Text(SoundTips.forLetter(l).text, style: t.bodyMedium),
                          ),
                        ],
                      ),
                      const Gap(AphSpace.xs),
                      Align(
                        alignment: Alignment.centerRight,
                        child: AphButton.ghost(
                          key: ValueKey('practise_sound_$l'),
                          label: tr('Practise $l', '$l பயிற்சி'),
                          icon: Icons.track_changes_rounded,
                          onPressed: () => Navigator.of(context).push(
                            MaterialPageRoute(builder: (_) => SoundPracticePage(letter: l)),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const Gap(AphSpace.sm),
              ],
            ],
          );
        },
      ),
    );
  }
}
