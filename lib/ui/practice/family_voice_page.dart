import 'package:vernacura/data/learning/packs/condition_packs.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/practice/family_style_card.dart';
import 'package:vernacura/ui/practice/family_voice_recorder.dart';
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';

/// Family Voice: Amma/Appa (or, for an adult, a family member or carer)
/// record the practice words in their own voice. Practice then plays that
/// voice instead of the phone's, and "Copy the voice" scores against it.
/// Recordings never leave the phone. What can be recorded comes from the
/// person's condition pack (`ConditionPack.familyVoiceSets`).
class FamilyVoicePage extends StatefulWidget {
  const FamilyVoicePage({super.key});

  @override
  State<FamilyVoicePage> createState() => _FamilyVoicePageState();
}

class _FamilyVoicePageState extends State<FamilyVoicePage> {
  final _store = FamilyVoiceStore.instance;
  final _player = AudioPlayer();

  late final ConditionPack _pack = ConditionPacks.current;
  late final bool _child = ConditionPacks.currentChildWording;
  late final List<VoiceSet> _sets =
      _pack.familyVoiceSets(language: LanguageService.currentLanguage);
  late String _set = _sets.first.id;
  String? _recordingKey;
  String? _playingKey;

  /// Whether any word on this page has a bundled sample voice (the kids
  /// pack in Tamil), so the sample offer is worth showing.
  late final bool _samplesOffered = _sets.any(
    (s) => s.items.any((i) => _store.hasSample(i.voiceKey)),
  );

  @override
  void initState() {
    super.initState();
    _store.load();
    _player.onPlayerComplete.listen((_) {
      if (mounted) setState(() => _playingKey = null);
    });
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  VoiceSet get _current =>
      _sets.firstWhere((s) => s.id == _set, orElse: () => _sets.first);

  List<PracticeItem> get _items => _current.items;

  String _progressLabel(int done, int total) => _current.progress(done, total);

  /// Records [item] hands-free: beep, take 1, beep, take 2, play back, and
  /// a spoken or tapped yes / no (see [showFamilyVoiceRecorder]).
  Future<void> _record(PracticeItem item) async {
    if (_recordingKey != null) return;
    await _player.stop();
    if (!mounted) return;
    setState(() {
      _recordingKey = item.voiceKey;
      _playingKey = null;
    });
    final saved = await showFamilyVoiceRecorder(context, item, store: _store);
    if (!mounted) return;
    setState(() => _recordingKey = null);
    if (saved) {
      showAphSnack(
        context,
        tr('Saved “${item.target}” in your voice.',
            '“${item.target}” உங்கள் குரலில் சேமிக்கப்பட்டது.'),
        tone: FeedbackTone.success,
      );
    }
  }

  /// Plays the model for [key]: the parent's take 1, or the sample voice.
  Future<void> _play(String key) async {
    final model = await _store.modelFor(key);
    if (model == null) return;
    try {
      await _player.stop();
      await _player.play(
        model.isAsset
            ? AssetSource(model.path.replaceFirst('assets/', ''))
            : DeviceFileSource(model.path),
      );
      if (mounted) setState(() => _playingKey = key);
    } catch (_) {
      if (mounted) setState(() => _playingKey = null);
    }
  }

  Future<void> _delete(PracticeItem item) async {
    final sampleNext =
        _store.sampleVoices.value && _store.hasSample(item.voiceKey);
    final ok = await confirmDialog(
      context,
      title: tr('Delete this recording?', 'இந்தப் பதிவை நீக்கவா?'),
      message: sampleNext
          ? tr(
              'Practice will use the sample voice for “${item.target}” again.',
              '“${item.target}” க்கு மீண்டும் மாதிரி குரல் பயன்படும்.',
            )
          : tr(
              'Practice will use the phone’s voice for “${item.target}” again.',
              '“${item.target}” க்கு மீண்டும் தொலைபேசியின் குரல் பயன்படும்.',
            ),
      confirm: tr('Delete', 'நீக்கு'),
      cancel: tr('Keep', 'வைத்திரு'),
      destructive: true,
    );
    if (!ok) return;
    await _player.stop();
    await _store.delete(item.voiceKey);
    if (mounted) setState(() => _playingKey = null);
  }

  Future<void> _setSamples(bool on) async {
    await _player.stop();
    await _store.setSampleVoices(on);
    if (mounted) setState(() => _playingKey = null);
  }

  /// "Try it with sample voices", or the switch to turn them off again.
  Widget _sampleCard(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final on = _store.sampleVoices.value;
    if (!on) {
      return AphCard(
        key: const ValueKey('fv_sample_offer'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              tr(
                'No time to record yet? A few words have a sample voice, so practice can start now. Your own recording always replaces it.',
                'இப்போது பதிவு செய்ய நேரமில்லையா? சில சொற்களுக்கு மாதிரி குரல் உள்ளது; உடனே பயிற்சி தொடங்கலாம். உங்கள் சொந்தப் பதிவு எப்போதும் அதற்குப் பதிலாக வரும்.',
              ),
              style: t.bodyMedium,
            ),
            const Gap(AphSpace.sm),
            AphButton.secondary(
              key: const ValueKey('fv_sample_on'),
              label: tr('Try it with sample voices',
                  'மாதிரி குரலில் முயற்சி செய்யுங்கள்'),
              icon: Icons.volume_up_rounded,
              onPressed: () => _setSamples(true),
            ),
          ],
        ),
      );
    }
    return AphCard(
      key: const ValueKey('fv_sample_switch'),
      padding: const EdgeInsets.symmetric(
        horizontal: AphSpace.md,
        vertical: AphSpace.xs,
      ),
      child: SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: true,
        onChanged: _setSamples,
        title: Text(tr('Sample voices', 'மாதிரி குரல்கள்'),
            style: t.titleMedium),
        subtitle: Text(
          tr(
            'Used for words you have not recorded yet. Synthetic speech, not a real parent.',
            'நீங்கள் இன்னும் பதிவு செய்யாத சொற்களுக்குப் பயன்படும். இது இயந்திரக் குரல், உண்மையான பெற்றோர் அல்ல.',
          ),
          style: t.bodySmall,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    if (!_store.isSupported) {
      return AphScaffold(
        title: tr('Family Voice', 'குடும்பக் குரல்'),
        children: [
          EmptyState(
            icon: Icons.phone_android_rounded,
            title: tr(
              'Available in the phone app',
              'தொலைபேசி செயலியில் மட்டும்',
            ),
            message: tr(
              'Recordings are kept on the phone, so this needs the Android or iOS app.',
              'பதிவுகள் தொலைபேசியிலேயே இருக்கும்; Android/iOS செயலி தேவை.',
            ),
          ),
        ],
      );
    }
    return ListenableBuilder(
      listenable: Listenable.merge([_store.recorded, _store.sampleVoices]),
      builder: (context, _) {
        final items = _items;
        final done = _store.countRecorded(items.map((i) => i.voiceKey));
        return AphScaffold(
          title: tr('Family Voice', 'குடும்பக் குரல்'),
          children: [
            Text(
              _child
                  ? tr(
                      'Record each word in your own voice. Your child will hear Amma or Appa instead of the phone.',
                      'ஒவ்வொரு சொல்லையும் உங்கள் குரலில் பதிவு செய்யுங்கள். குழந்தை தொலைபேசிக் குரலுக்குப் பதிலாக அம்மா/அப்பா குரலைக் கேட்கும்.',
                    )
                  : tr(
                      'Record each word in a familiar voice — yours or a family member’s. Practice then plays that voice instead of the phone.',
                      'ஒவ்வொரு சொல்லையும் பழக்கமான குரலில் — உங்கள் குரலிலோ குடும்பத்தினர் குரலிலோ — பதிவு செய்யுங்கள். பயிற்சியில் தொலைபேசிக் குரலுக்குப் பதிலாக அந்தக் குரல் ஒலிக்கும்.',
                    ),
              style: t.bodyLarge,
            ),
            const Gap(AphSpace.sm),
            Align(
              alignment: Alignment.centerLeft,
              child: StatusPill(
                label: tr(
                  'Stays on this phone — never uploaded',
                  'இந்தத் தொலைபேசியிலேயே இருக்கும் — பதிவேற்றப்படாது',
                ),
                icon: Icons.lock_rounded,
              ),
            ),
            if (_samplesOffered) ...[
              const Gap(AphSpace.md),
              _sampleCard(context),
            ],
            const Gap(AphSpace.md),
            ChoiceGroup<String>(
              label: tr('What to record', 'எதைப் பதிவு செய்வது'),
              value: _set,
              onChanged: _recordingKey == null
                  ? (v) => setState(() => _set = v)
                  : (_) {},
              options: [for (final s in _sets) (s.id, s.label, s.icon)],
            ),
            const Gap(AphSpace.md),
            Semantics(
              liveRegion: true,
              child: Text(
                _progressLabel(done, items.length),
                key: const ValueKey('fv_progress'),
                style: t.titleMedium,
              ),
            ),
            const Gap(AphSpace.xs),
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: LinearProgressIndicator(
                value: items.isEmpty ? 0 : done / items.length,
                minHeight: 10,
                backgroundColor: AphColors.surfaceSunken,
                color: AphColors.success,
              ),
            ),
            const Gap(AphSpace.md),
            AphCard(
              padding: const EdgeInsets.symmetric(
                horizontal: AphSpace.sm,
                vertical: AphSpace.xxs,
              ),
              child: Column(
                children: [
                  for (final (i, item) in items.indexed) ...[
                    if (i > 0) const Divider(height: 1),
                    _row(context, item),
                  ],
                ],
              ),
            ),
            // Children's packs: the spoken practice lines in the family's
            // own way of talking.
            if (_child) ...[
              const Gap(AphSpace.md),
              const FamilyStyleCard(),
            ],
          ],
        );
      },
    );
  }

  static bool _hasPicture(PracticeItem i) =>
      i.emoji != null || i.imagePath != null || i.icon != null;

  Widget _row(BuildContext context, PracticeItem item) {
    final t = Theme.of(context).textTheme;
    final key = item.voiceKey;
    final has = _store.has(key);
    final sample = _store.usesSample(key);
    final recording = _recordingKey == key;
    final busy = _recordingKey != null;

    Widget playButton() => IconButton(
          key: ValueKey('fv_play_$key'),
          tooltip: tr('Play', 'கேள்'),
          onPressed: busy ? null : () => _play(key),
          icon: Icon(
            _playingKey == key
                ? Icons.volume_up_rounded
                : Icons.play_arrow_rounded,
          ),
          color: AphColors.primary,
        );

    Widget trailing;
    if (recording) {
      trailing = const Padding(
        padding: EdgeInsets.all(AphSpace.sm),
        child: Icon(Icons.mic_rounded, color: AphColors.danger),
      );
    } else if (has) {
      trailing = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          playButton(),
          IconButton(
            tooltip: tr('Record again', 'மீண்டும் பதிவு செய்'),
            onPressed: busy ? null : () => _record(item),
            icon: const Icon(Icons.refresh_rounded),
          ),
          IconButton(
            tooltip: tr('Delete', 'நீக்கு'),
            onPressed: busy ? null : () => _delete(item),
            icon: const Icon(Icons.delete_outline_rounded),
            color: AphColors.danger,
          ),
        ],
      );
    } else if (sample) {
      trailing = playButton();
    } else {
      trailing = OutlinedButton.icon(
        key: ValueKey('fv_record_$key'),
        onPressed: busy ? null : () => _record(item),
        icon: const Icon(Icons.mic_rounded),
        label: Text(tr('Record', 'பதிவு')),
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AphSpace.xs),
      child: Row(
        children: [
          SizedBox(
            width: 44,
            child: item.emoji != null
                ? Text(
                    item.emoji!,
                    style: const TextStyle(fontSize: 30),
                    textAlign: TextAlign.center,
                  )
                : item.imagePath != null
                    ? ClipRRect(
                        borderRadius: BorderRadius.circular(AphRadius.sm),
                        child: Image.asset(
                          item.imagePath!,
                          height: 40,
                          fit: BoxFit.cover,
                          errorBuilder: (_, _, _) => const Icon(
                              Icons.image_rounded,
                              color: AphColors.inkSubtle),
                        ),
                      )
                    : item.icon != null
                        ? Icon(item.icon, size: 30, color: AphColors.inkMuted)
                        : Icon(
                            has
                                ? Icons.check_circle_rounded
                                : Icons.circle_outlined,
                            color: has ? AphColors.success : AphColors.inkSubtle,
                          ),
          ),
          const Gap(AphSpace.xs),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(item.target, style: t.titleMedium),
                if (recording)
                  Text(
                    tr(
                      'Recording… say it after the beep',
                      'பதிவாகிறது… ஒலிக்குப் பிறகு சொல்லுங்கள்',
                    ),
                    style: t.bodySmall?.copyWith(color: AphColors.danger),
                  )
                else if (item.meaning != null)
                  Text(item.meaning!, style: t.bodySmall),
                if (has && _hasPicture(item) && !recording)
                  Row(
                    children: [
                      const Icon(
                        Icons.check_circle_rounded,
                        size: 14,
                        color: AphColors.success,
                      ),
                      const Gap(AphSpace.xxs),
                      Text(
                        tr('Recorded', 'பதிவானது'),
                        style: t.bodySmall?.copyWith(color: AphColors.success),
                      ),
                    ],
                  ),
                if (sample && !recording) ...[
                  const Gap(AphSpace.xxs),
                  const SampleVoiceTag(),
                  TextButton(
                    key: ValueKey('fv_own_$key'),
                    style: TextButton.styleFrom(
                      padding: EdgeInsets.zero,
                      minimumSize: const Size(0, AphSize.minTap),
                      alignment: Alignment.centerLeft,
                    ),
                    onPressed: busy ? null : () => _record(item),
                    child: Text(
                      tr('Record in your own voice',
                          'உங்கள் குரலில் பதிவு செய்யுங்கள்'),
                    ),
                  ),
                ],
              ],
            ),
          ),
          trailing,
        ],
      ),
    );
  }
}

/// Small "Sample voice" label for a word that still uses the bundled
/// synthetic voice, so nobody mistakes it for a parent's recording.
class SampleVoiceTag extends StatelessWidget {
  const SampleVoiceTag({super.key});

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.centerLeft,
        child: StatusPill(
          label: tr('Sample voice', 'மாதிரி குரல்'),
          icon: Icons.volume_up_rounded,
          color: AphColors.info,
          soft: AphColors.infoSoft,
        ),
      );
}
