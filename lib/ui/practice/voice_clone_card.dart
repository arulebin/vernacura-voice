import 'dart:async';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/voice_clone_client.dart';
import 'package:vernacura/ui/design/components.dart';

/// Words with distinct voice keys, first one kept.
List<PracticeItem> _distinct(Iterable<PracticeItem> items) {
  final seen = <String>{};
  return [
    for (final i in items)
      if (seen.add(i.voiceKey)) i,
  ];
}

/// The parent's own recordings to send as voice references: words they
/// recorded themselves (not sample voices, not words made from their
/// voice), at most [VoiceCloneClient.maxReferences].
List<PracticeItem> cloneReferenceItems(
  Iterable<PracticeItem> items,
  FamilyVoiceStore store,
) => _distinct(items)
    .where((i) => store.hasOwnRecording(i.voiceKey))
    .take(VoiceCloneClient.maxReferences)
    .toList();

/// Words that can be made: not recorded (a word on a sample voice counts as
/// not recorded, the parent's voice replaces it).
List<PracticeItem> cloneCandidateItems(
  Iterable<PracticeItem> items,
  FamilyVoiceStore store,
) => _distinct(items).where((i) => !store.has(i.voiceKey)).toList();

/// One made word waiting for the parent to listen and decide.
class _Made {
  _Made(this.item, {this.wav, this.error});
  final PracticeItem item;
  final Uint8List? wav;
  final String? error;
}

/// "Make more words in my voice": on the Family Voice page, when the voice
/// server on this laptop answers. Uses the parent's own recordings to make
/// the words they have not recorded yet; the parent listens to each one and
/// keeps it or not. The model never decides anything.
///
/// Shows nothing while the server is being checked or when it is down.
class VoiceCloneCard extends StatefulWidget {
  const VoiceCloneCard({
    super.key,
    required this.items,
    this.store,
    this.client,
  });

  /// Every word on the Family Voice page (all sets of the current pack).
  final List<PracticeItem> items;
  final FamilyVoiceStore? store;

  /// Replaced in tests.
  final VoiceCloneClient? client;

  /// At least this many of the parent's own recordings are needed.
  static const minReferences = 3;

  /// Most words made in one go.
  static const maxWords = 10;

  @override
  State<VoiceCloneCard> createState() => _VoiceCloneCardState();
}

class _VoiceCloneCardState extends State<VoiceCloneCard>
    with AutomaticKeepAliveClientMixin {
  /// One client for the whole app: closing it would cancel a word that is
  /// still being made, so it is never closed.
  static final VoiceCloneClient _shared = VoiceCloneClient();

  /// The page is a scrolling list that drops cards scrolled off screen.
  /// Keep this one while words are being made or waiting for a decision,
  /// so scrolling never cancels them.
  @override
  bool get wantKeepAlive => _running || _results.isNotEmpty;

  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    updateKeepAlive(); // _running / _results may have changed
  }

  late final FamilyVoiceStore _store =
      widget.store ?? FamilyVoiceStore.instance;
  late final VoiceCloneClient _client = widget.client ?? _shared;
  final _player = AudioPlayer();

  bool _available = false;
  final Set<String> _picked = {};
  bool _running = false;
  bool _cancel = false;
  PracticeItem? _making;
  int _done = 0;
  int _total = 0;
  String? _error;
  final List<_Made> _results = [];
  String? _playing;

  @override
  void initState() {
    super.initState();
    _player.onPlayerComplete.listen((_) {
      if (mounted) setState(() => _playing = null);
    });
    _checkServer();
  }

  @override
  void dispose() {
    _cancel = true;
    _player.dispose();
    super.dispose();
  }

  Future<void> _checkServer() async {
    final ok = await _client.isAvailable();
    if (mounted) setState(() => _available = ok);
  }

  void _toggle(String key, bool on) {
    setState(() {
      if (!on) {
        _picked.remove(key);
      } else if (_picked.length < VoiceCloneCard.maxWords) {
        _picked.add(key);
      }
    });
  }

  void _selectAll(List<PracticeItem> candidates) {
    setState(() {
      _picked
        ..clear()
        ..addAll(
          candidates.take(VoiceCloneCard.maxWords).map((i) => i.voiceKey),
        );
    });
  }

  Future<void> _make(List<PracticeItem> refsItems) async {
    final words = cloneCandidateItems(
      widget.items,
      _store,
    ).where((i) => _picked.contains(i.voiceKey)).toList();
    if (words.isEmpty || _running) return;
    final refs = <CloneReference>[];
    for (final i in refsItems) {
      final wav = await _store.bytesFor(i.voiceKey);
      if (wav != null) refs.add((text: i.target, wav: wav));
    }
    if (!mounted) return;
    if (refs.length < VoiceCloneCard.minReferences) {
      setState(
        () => _error = tr(
          'Your recordings could not be read. Please record a few words again.',
          'உங்கள் பதிவுகளைப் படிக்க முடியவில்லை. சில சொற்களை மீண்டும் பதிவு செய்யுங்கள்.',
        ),
      );
      return;
    }
    setState(() {
      _running = true;
      _cancel = false;
      _error = null;
      _done = 0;
      _total = words.length;
      _results.clear();
    });
    for (final item in words) {
      if (_cancel || !mounted) break;
      setState(() => _making = item);
      try {
        final wav = await _client.clone(refs: refs, word: item.target);
        if (!mounted) return;
        setState(() => _results.add(_Made(item, wav: wav)));
      } on VoiceCloneException catch (e) {
        if (!mounted) return;
        if (e.kind == VoiceCloneFailure.unreachable) {
          setState(
            () => _error = tr(
              'The voice maker on this laptop stopped answering.',
              'இந்த மடிக்கணினியில் உள்ள குரல் உருவாக்கி பதில் அளிக்கவில்லை.',
            ),
          );
          break;
        }
        setState(
          () => _results.add(
            _Made(
              item,
              error: e.kind == VoiceCloneFailure.timeout
                  ? tr('Took too long.', 'மிக நேரம் எடுத்தது.')
                  : tr(
                      'Could not make this word.',
                      'இந்தச் சொல்லை உருவாக்க முடியவில்லை.',
                    ),
            ),
          ),
        );
      }
      if (mounted) setState(() => _done++);
    }
    if (!mounted) return;
    setState(() {
      _running = false;
      _making = null;
      _picked.clear();
    });
  }

  Future<void> _stopPlayer() async {
    try {
      await _player.stop();
    } catch (_) {}
  }

  Future<void> _play(_Made m) async {
    final wav = m.wav;
    if (wav == null) return;
    try {
      await _player.stop();
      await _player.play(BytesSource(wav, mimeType: 'audio/wav'));
      if (mounted) setState(() => _playing = m.item.voiceKey);
    } catch (_) {
      if (mounted) setState(() => _playing = null);
    }
  }

  Future<void> _keep(_Made m) async {
    final wav = m.wav;
    if (wav == null) return;
    final ok = await _store.save(m.item.voiceKey, wav, generated: true);
    unawaited(_stopPlayer());
    if (!mounted) return;
    if (!ok) {
      showAphSnack(
        context,
        tr(
          'The recording could not be saved. Please try again.',
          'பதிவைச் சேமிக்க முடியவில்லை. மீண்டும் முயலுங்கள்.',
        ),
        tone: FeedbackTone.error,
      );
      return;
    }
    setState(() {
      _results.remove(m);
      _playing = null;
    });
    showAphSnack(
      context,
      tr('Kept “${m.item.target}”.', '“${m.item.target}” வைக்கப்பட்டது.'),
      tone: FeedbackTone.success,
    );
  }

  Future<void> _discard(_Made m) async {
    if (_playing == m.item.voiceKey) unawaited(_stopPlayer());
    if (mounted) {
      setState(() {
        _results.remove(m);
        if (_playing == m.item.voiceKey) _playing = null;
      });
    }
  }

  String get _intro => tr(
    'Make more practice words in your voice, from the words you recorded yourself. You listen to each one and choose whether to keep it.',
    'நீங்களே பதிவு செய்த சொற்களைக் கொண்டு உங்கள் குரலில் மேலும் பயிற்சிச் சொற்களை உருவாக்கலாம். ஒவ்வொன்றையும் கேட்டு, வைப்பதா என்று நீங்களே முடிவு செய்யுங்கள்.',
  );

  String get _consent => tr(
    'Only your own voice, for your own child. You approve every word.',
    'உங்கள் சொந்தக் குரல் மட்டும், உங்கள் குழந்தைக்காக மட்டும். ஒவ்வொரு சொல்லையும் நீங்களே ஏற்கிறீர்கள்.',
  );

  @override
  Widget build(BuildContext context) {
    super.build(context);
    if (!_available) return const SizedBox.shrink();
    final t = Theme.of(context).textTheme;
    final refsItems = cloneReferenceItems(widget.items, _store);
    final waiting = {for (final m in _results) m.item.voiceKey};
    final candidates = cloneCandidateItems(
      widget.items,
      _store,
    ).where((i) => !waiting.contains(i.voiceKey)).toList();
    final enough = refsItems.length >= VoiceCloneCard.minReferences;

    return Padding(
      padding: const EdgeInsets.only(top: AphSpace.md),
      child: AphCard(
        key: const ValueKey('fv_clone_card'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(
                  Icons.auto_awesome_rounded,
                  color: AphColors.primary,
                ),
                const Gap(AphSpace.xs),
                Expanded(
                  child: Text(
                    tr(
                      'Make more words in my voice',
                      'என் குரலில் மேலும் சொற்கள்',
                    ),
                    style: t.titleMedium,
                  ),
                ),
                ReadAloudButton(
                  text: '$_intro $_consent',
                  label: tr('Listen', 'கேளுங்கள்'),
                  compact: true,
                ),
              ],
            ),
            const Gap(AphSpace.xs),
            Text(_intro, style: t.bodyMedium),
            const Gap(AphSpace.xs),
            Row(
              children: [
                const Icon(
                  Icons.verified_user_rounded,
                  size: 16,
                  color: AphColors.success,
                ),
                const Gap(AphSpace.xxs),
                Expanded(
                  child: Text(
                    _consent,
                    key: const ValueKey('fv_clone_consent'),
                    style: t.bodySmall,
                  ),
                ),
              ],
            ),
            const Gap(AphSpace.sm),
            if (!enough)
              FeedbackBanner(
                key: const ValueKey('fv_clone_need_more'),
                tone: FeedbackTone.info,
                title: tr(
                  'Record at least ${VoiceCloneCard.minReferences} words in your own voice first.',
                  'முதலில் குறைந்தது ${VoiceCloneCard.minReferences} சொற்களை உங்கள் குரலில் பதிவு செய்யுங்கள்.',
                ),
                message: tr(
                  'You have recorded ${refsItems.length}. Sample voices and made words do not count.',
                  'நீங்கள் ${refsItems.length} பதிவு செய்துள்ளீர்கள். மாதிரி குரல்களும் உருவாக்கிய சொற்களும் கணக்கில் இல்லை.',
                ),
              )
            else if (_running)
              _progress(t)
            else ...[
              if (candidates.isEmpty)
                Text(
                  tr(
                    'Every word here is recorded.',
                    'இங்குள்ள எல்லாச் சொற்களும் பதிவாகியுள்ளன.',
                  ),
                  style: t.bodyMedium,
                )
              else
                _picker(t, candidates, refsItems),
            ],
            if (_error != null) ...[
              const Gap(AphSpace.sm),
              FeedbackBanner(tone: FeedbackTone.warning, title: _error!),
            ],
            if (_results.isNotEmpty) ...[
              const Gap(AphSpace.sm),
              Text(
                tr('Listen and decide', 'கேட்டு முடிவு செய்யுங்கள்'),
                style: t.titleSmall,
              ),
              for (final m in List.of(_results)) _resultRow(t, m),
            ],
          ],
        ),
      ),
    );
  }

  Widget _progress(TextTheme t) {
    final word = _making?.target ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          liveRegion: true,
          child: Text(
            tr(
              'Making $word… ${_done + 1} of $_total',
              '$word உருவாகிறது… $_total இல் ${_done + 1}',
            ),
            key: const ValueKey('fv_clone_progress'),
            style: t.bodyMedium,
          ),
        ),
        const Gap(AphSpace.xs),
        ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: LinearProgressIndicator(
            value: _total == 0 ? null : _done / _total,
            minHeight: 8,
            backgroundColor: AphColors.surfaceSunken,
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: _cancel ? null : () => setState(() => _cancel = true),
            child: Text(
              tr('Stop after this word', 'இந்தச் சொல்லுக்குப் பிறகு நிறுத்து'),
            ),
          ),
        ),
      ],
    );
  }

  Widget _picker(
    TextTheme t,
    List<PracticeItem> candidates,
    List<PracticeItem> refsItems,
  ) {
    final full = _picked.length >= VoiceCloneCard.maxWords;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                tr(
                  'Words not recorded yet (up to ${VoiceCloneCard.maxWords}):',
                  'இன்னும் பதிவாகாத சொற்கள் (${VoiceCloneCard.maxWords} வரை):',
                ),
                style: t.bodySmall,
              ),
            ),
            TextButton(
              key: const ValueKey('fv_clone_select_all'),
              onPressed: () => _selectAll(candidates),
              child: Text(tr('Select all', 'அனைத்தும்')),
            ),
          ],
        ),
        Wrap(
          spacing: AphSpace.xs,
          runSpacing: AphSpace.xxs,
          children: [
            for (final i in candidates)
              FilterChip(
                key: ValueKey('fv_clone_pick_${i.voiceKey}'),
                label: Text(i.target),
                selected: _picked.contains(i.voiceKey),
                onSelected: !_picked.contains(i.voiceKey) && full
                    ? null
                    : (on) => _toggle(i.voiceKey, on),
              ),
          ],
        ),
        const Gap(AphSpace.sm),
        AphButton(
          key: const ValueKey('fv_clone_make'),
          label: _picked.isEmpty
              ? tr('Pick words to make', 'உருவாக்கச் சொற்களைத் தேர்ந்தெடுங்கள்')
              : tr(
                  'Make ${_picked.length} words',
                  '${_picked.length} சொற்களை உருவாக்கு',
                ),
          icon: Icons.auto_awesome_rounded,
          onPressed: _picked.isEmpty ? null : () => _make(refsItems),
        ),
      ],
    );
  }

  Widget _resultRow(TextTheme t, _Made m) {
    final key = m.item.voiceKey;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AphSpace.xxs),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(m.item.target, style: t.titleMedium),
                if (m.error != null)
                  Text(
                    m.error!,
                    style: t.bodySmall?.copyWith(color: AphColors.danger),
                  ),
              ],
            ),
          ),
          if (m.wav != null) ...[
            IconButton(
              key: ValueKey('fv_clone_play_$key'),
              tooltip: tr('Play', 'கேள்'),
              onPressed: () => _play(m),
              icon: Icon(
                _playing == key
                    ? Icons.volume_up_rounded
                    : Icons.play_arrow_rounded,
              ),
              color: AphColors.primary,
            ),
            TextButton(
              key: ValueKey('fv_clone_keep_$key'),
              onPressed: () => _keep(m),
              child: Text(tr('Keep', 'வை')),
            ),
          ],
          TextButton(
            key: ValueKey('fv_clone_discard_$key'),
            onPressed: () => _discard(m),
            child: Text(
              m.wav != null
                  ? tr('Don’t keep', 'வேண்டாம்')
                  : tr('Dismiss', 'மூடு'),
            ),
          ),
        ],
      ),
    );
  }
}

/// Small "made from your voice" label on a Family Voice word that was
/// generated from the parent's recordings and approved by them.
class MadeFromVoiceTag extends StatelessWidget {
  const MadeFromVoiceTag({super.key});

  @override
  Widget build(BuildContext context) => Align(
    alignment: Alignment.centerLeft,
    child: StatusPill(
      label: tr('made from your voice', 'உங்கள் குரலிலிருந்து'),
      icon: Icons.auto_awesome_rounded,
      color: AphColors.accent,
      soft: AphColors.accentSoft,
    ),
  );
}
