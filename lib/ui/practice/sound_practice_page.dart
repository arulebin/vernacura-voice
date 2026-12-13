import 'package:flutter/material.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/data/learning/sound_tips.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/sound_practice.dart';
import 'package:vernacura/logic/word_suggestions.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/practice/family_voice_recorder.dart';
import 'package:vernacura/ui/practice/practice_session_page.dart' show openPractice;

/// Extra practice for one sound: the tip, a short drill with the words
/// that have a recording (the parent's own first), and, when there are
/// fewer than [SoundPractice.minWords], new word ideas to record.
class SoundPracticePage extends StatefulWidget {
  const SoundPracticePage({
    super.key,
    required this.letter,
    this.store,
    this.client,
    this.onStart,
  });

  final String letter;
  final FamilyVoiceStore? store;
  final ClaudeClient? client;

  /// Replaces opening the practice session (tests).
  final void Function(List<PracticeItem> items)? onStart;

  @override
  State<SoundPracticePage> createState() => _SoundPracticePageState();
}

class _SoundPracticePageState extends State<SoundPracticePage> {
  late final FamilyVoiceStore _store = widget.store ?? FamilyVoiceStore.instance;
  late final ClaudeClient _client = widget.client ?? ClaudeClient.shared;

  List<String>? _ideas;
  bool _asking = false;
  bool _asked = false;

  Future<void> _suggest() async {
    if (_asking || _asked) return; // at most one request per visit
    setState(() => _asking = true);
    final ideas = await suggestWordsFor(_client, widget.letter,
        existing: {...SoundPractice.catalogTargets(), for (final i in SoundPractice.customWords(_store)) i.target});
    if (!mounted) return;
    setState(() {
      _asking = false;
      _asked = true;
      _ideas = ideas;
    });
  }

  Future<void> _record(String word) async {
    await showFamilyVoiceRecorder(context, SoundPractice.customItem(word), store: _store);
  }

  void _start(List<PracticeItem> items) {
    final start = widget.onStart;
    if (start != null) {
      start(items);
      return;
    }
    openPractice(context, PracticeKind.drill, items: items);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final tip = SoundTips.forLetter(widget.letter);
    return ValueListenableBuilder<Set<String>>(
      valueListenable: _store.recorded,
      builder: (context, _, _) {
        final words = SoundPractice.wordsFor(widget.letter, store: _store);
        final few = words.length < SoundPractice.minWords;
        return AphScaffold(
          title: tr('Practise ${widget.letter}', '${widget.letter} பயிற்சி'),
          children: [
            const Gap(AphSpace.sm),
            Center(child: Text(widget.letter, style: t.displayMedium)),
            const Gap(AphSpace.sm),
            FeedbackBanner(
              tone: FeedbackTone.info,
              title: tr('How to help', 'எப்படி உதவலாம்'),
              message: tip.text,
            ),
            SectionHeader(
              tr('Words to practise', 'பயிற்சிக்கான சொற்கள்'),
              subtitle: tr('Words with ${widget.letter} that have a recording',
                  'பதிவு உள்ள, ${widget.letter} வரும் சொற்கள்'),
            ),
            if (words.isEmpty)
              Text(
                tr('No recorded word has this sound yet. Record one below, or in Family Voice.',
                    'இந்த ஒலி உள்ள சொல் இன்னும் பதிவு செய்யப்படவில்லை. கீழே அல்லது குடும்பக் குரலில் பதிவு செய்யுங்கள்.'),
                style: t.bodyMedium,
              )
            else ...[
              Wrap(
                spacing: AphSpace.xs,
                runSpacing: AphSpace.xs,
                children: [for (final w in words) Chip(label: Text(w.target))],
              ),
              const Gap(AphSpace.md),
              AphButton(
                key: const ValueKey('start_sound_drill'),
                label: tr('Start practice', 'பயிற்சியைத் தொடங்கு'),
                icon: Icons.play_arrow_rounded,
                onPressed: () => _start(words),
              ),
            ],
            if (few && _client.available) ...[
              const Gap(AphSpace.lg),
              if (!_asked)
                AphButton.secondary(
                  key: const ValueKey('suggest_words'),
                  label: tr('Suggest new words', 'புதிய சொற்களைப் பரிந்துரை'),
                  icon: Icons.lightbulb_outline_rounded,
                  loading: _asking,
                  onPressed: _suggest,
                ),
              if (_ideas != null && _ideas!.isEmpty)
                Text(
                  tr("Couldn't find new words right now. You can record any word in Family Voice.",
                      'இப்போது புதிய சொற்கள் கிடைக்கவில்லை. குடும்பக் குரலில் எந்தச் சொல்லையும் பதிவு செய்யலாம்.'),
                  style: t.bodyMedium,
                ),
              if (_ideas != null && _ideas!.isNotEmpty) ...[
                SectionHeader(
                  tr('New word ideas', 'புதிய சொல் யோசனைகள்'),
                  subtitle: tr('Record each in your own voice; it joins the practice',
                      'ஒவ்வொன்றையும் உங்கள் குரலில் பதிவு செய்யுங்கள்; அது பயிற்சியில் சேரும்'),
                ),
                AphCard(
                  padding: const EdgeInsets.symmetric(
                      horizontal: AphSpace.md, vertical: AphSpace.xs),
                  child: Column(
                    children: [
                      for (final w in _ideas!)
                        Row(
                          key: ValueKey('idea_$w'),
                          children: [
                            Expanded(child: Text(w, style: t.titleMedium)),
                            if (_store.has(SoundPractice.customItem(w).voiceKey))
                              const Icon(Icons.check_circle_rounded,
                                  color: AphColors.success, semanticLabel: 'Recorded')
                            else
                              AphButton.ghost(
                                label: tr('Record', 'பதிவு செய்'),
                                icon: Icons.mic_rounded,
                                onPressed: () => _record(w),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ],
            ],
          ],
        );
      },
    );
  }
}
