import 'package:flutter/material.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_style.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/ui/design/components.dart';

/// "How we talk at home": the parent types (or says) a few things they say
/// to their child; the online helper rewrites the app's spoken practice
/// lines in that way of talking. The parent hears and edits each line, then
/// uses them or goes back to the usual lines.
class FamilyStyleCard extends StatefulWidget {
  const FamilyStyleCard({super.key, this.style, this.client});

  /// Defaults to [FamilyStyle.instance].
  final FamilyStyle? style;

  /// Defaults to [ClaudeClient.shared].
  final ClaudeClient? client;

  @override
  State<FamilyStyleCard> createState() => _FamilyStyleCardState();
}

class _FamilyStyleCardState extends State<FamilyStyleCard> {
  FamilyStyle get _style => widget.style ?? FamilyStyle.instance;
  ClaudeClient get _client => widget.client ?? ClaudeClient.shared;

  final List<TextEditingController> _phrases = [];
  final _petName = TextEditingController();
  final _place = TextEditingController();

  /// Lines being previewed (editable), or null when not previewing.
  Map<String, TextEditingController>? _preview;
  bool _making = false;
  bool _failed = false;
  int? _dictating;

  @override
  void initState() {
    super.initState();
    _fillInputs();
    _style.load().then((_) {
      if (mounted) setState(_fillInputs);
    });
    for (final c in [_petName, _place]) {
      c.addListener(_changed);
    }
  }

  void _changed() => setState(() {});

  void _fillInputs() {
    final saved = _style.phrases;
    final want = saved.length.clamp(3, FamilyStyle.maxPhrases);
    while (_phrases.length < want) {
      final c = TextEditingController()..addListener(_changed);
      _phrases.add(c);
    }
    for (var i = 0; i < saved.length && i < _phrases.length; i++) {
      if (_phrases[i].text.isEmpty) _phrases[i].text = saved[i];
    }
    if (_petName.text.isEmpty) _petName.text = _style.petName;
    if (_place.text.isEmpty) _place.text = _style.place;
  }

  @override
  void dispose() {
    for (final c in [..._phrases, _petName, _place, ...?_preview?.values]) {
      c.dispose();
    }
    super.dispose();
  }

  List<String> get _filled =>
      [for (final c in _phrases) if (c.text.trim().isNotEmpty) c.text.trim()];

  bool get _canMake =>
      _client.available && !_making && _filled.length >= FamilyStyle.minPhrases;

  Future<void> _dictate(int i) async {
    if (_dictating != null) return;
    setState(() => _dictating = i);
    try {
      final heard = await SpeechService.shared
          .startListening(language: 'ta-IN', maxDuration: 10, pauseSeconds: 2);
      if (heard.trim().isNotEmpty && mounted) {
        _phrases[i].text = heard.trim();
      }
    } catch (_) {
      /* typing still works */
    } finally {
      if (mounted) setState(() => _dictating = null);
    }
  }

  Future<void> _make() async {
    setState(() {
      _making = true;
      _failed = false;
    });
    await _style.saveInputs(
        phrases: _filled, petName: _petName.text, place: _place.text);
    final lines = await generateFamilyStyle(
      _client,
      phrases: _filled,
      place: _place.text,
      petName: _petName.text,
    );
    if (!mounted) return;
    setState(() {
      _making = false;
      if (lines == null) {
        _failed = true;
      } else {
        _setPreview(lines);
      }
    });
  }

  void _setPreview(Map<String, String> lines) {
    for (final c in _preview?.values ?? const <TextEditingController>[]) {
      c.dispose();
    }
    _preview = {
      for (final k in FamilyStyle.defaults.keys)
        k: TextEditingController(text: lines[k] ?? FamilyStyle.defaults[k]!.tamil),
    };
  }

  Future<void> _use() async {
    final p = _preview;
    if (p == null) return;
    await _style.useLines({for (final e in p.entries) e.key: e.value.text});
    if (!mounted) return;
    setState(() => _preview = null);
    showAphSnack(
      context,
      tr('Practice will now talk like your family.',
          'இனி பயிற்சி உங்கள் வீட்டுப் பேச்சில் பேசும்.'),
      tone: FeedbackTone.success,
    );
  }

  Future<void> _usual() async {
    await _style.clearLines();
    if (!mounted) return;
    setState(() => _preview = null);
  }

  void _play(String line) {
    SpeechService.shared
        .speakText(FamilyStyle.fillName(line, _petName.text), language: 'ta-IN');
  }

  Widget _phraseField(int i) => Padding(
        padding: const EdgeInsets.only(bottom: AphSpace.xs),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: AphTextField(
                key: ValueKey('fs_phrase_$i'),
                controller: _phrases[i],
                label: tr('Something you say to your child',
                    'குழந்தையிடம் நீங்கள் சொல்வது'),
                hint: i == 0 ? 'எ.கா. நல்லா சொன்னியே கண்ணு!' : null,
              ),
            ),
            IconButton(
              key: ValueKey('fs_mic_$i'),
              tooltip: tr('Say it', 'சொல்லுங்கள்'),
              onPressed: _dictating == null ? () => _dictate(i) : null,
              icon: Icon(_dictating == i ? Icons.graphic_eq_rounded : Icons.mic_rounded),
              color: AphColors.primary,
            ),
          ],
        ),
      );

  List<Widget> _previewList(Map<String, String> lines, {required bool editable}) => [
        for (final e in FamilyStyle.defaults.entries) ...[
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: editable
                    ? AphTextField(
                        key: ValueKey('fs_line_${e.key}'),
                        controller: _preview![e.key]!,
                        label: e.value.english,
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(e.value.english,
                              style: Theme.of(context).textTheme.bodySmall),
                          Text(
                            FamilyStyle.fillName(
                                lines[e.key] ?? e.value.tamil, _style.petName),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                        ],
                      ),
              ),
              IconButton(
                key: ValueKey('fs_play_${e.key}'),
                tooltip: tr('Play', 'கேள்'),
                onPressed: () => _play(editable
                    ? _preview![e.key]!.text
                    : (lines[e.key] ?? e.value.tamil)),
                icon: const Icon(Icons.play_arrow_rounded),
                color: AphColors.primary,
              ),
            ],
          ),
          const Gap(AphSpace.xs),
        ],
      ];

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return ValueListenableBuilder<Map<String, String>>(
      valueListenable: _style.lines,
      builder: (context, active, _) {
        final preview = _preview;
        return Column(
          key: const ValueKey('family_style_card'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SectionHeader(
              tr('How we talk at home', 'வீட்டில் நாங்கள் பேசுவது'),
              subtitle: tr(
                'Practice can praise and guide your child the way you do.',
                'நீங்கள் பேசுவது போலவே பயிற்சி குழந்தையைப் பாராட்டும், வழிகாட்டும்.',
              ),
            ),
            AphCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (preview != null) ...[
                    Text(
                      tr('Listen to each line and change any word you like.',
                          'ஒவ்வொரு வரியையும் கேட்டு, வேண்டிய சொல்லை மாற்றுங்கள்.'),
                      style: t.bodyMedium,
                    ),
                    const Gap(AphSpace.sm),
                    ..._previewList(const {}, editable: true),
                    AphButton(
                      key: const ValueKey('fs_use'),
                      label: tr('Use these', 'இவற்றைப் பயன்படுத்து'),
                      icon: Icons.check_rounded,
                      onPressed: _use,
                    ),
                    const Gap(AphSpace.xs),
                    AphButton.ghost(
                      key: const ValueKey('fs_usual'),
                      label: tr('Back to the usual lines', 'வழக்கமான வரிகளுக்கே'),
                      icon: Icons.undo_rounded,
                      onPressed: _usual,
                    ),
                  ] else ...[
                    if (active.isNotEmpty) ...[
                      FeedbackBanner(
                        key: const ValueKey('fs_active'),
                        tone: FeedbackTone.success,
                        title: tr('Practice talks like your family',
                            'பயிற்சி உங்கள் வீட்டுப் பேச்சில் பேசுகிறது'),
                      ),
                      const Gap(AphSpace.sm),
                      ..._previewList(active, editable: false),
                      AphButton.ghost(
                        key: const ValueKey('fs_usual'),
                        label: tr('Back to the usual lines', 'வழக்கமான வரிகளுக்கே'),
                        icon: Icons.undo_rounded,
                        onPressed: _usual,
                      ),
                      const Divider(),
                    ],
                    Text(
                      tr('Write 2 to 5 things you often say to your child, the way you say them.',
                          'குழந்தையிடம் அடிக்கடி சொல்லும் 2 முதல் 5 வரிகளை, நீங்கள் பேசுவது போலவே எழுதுங்கள்.'),
                      style: t.bodyMedium,
                    ),
                    const Gap(AphSpace.sm),
                    for (var i = 0; i < _phrases.length; i++) _phraseField(i),
                    if (_phrases.length < FamilyStyle.maxPhrases)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          key: const ValueKey('fs_add'),
                          onPressed: () => setState(() => _phrases
                              .add(TextEditingController()..addListener(_changed))),
                          icon: const Icon(Icons.add_rounded),
                          label: Text(tr('Add another', 'இன்னொன்று')),
                        ),
                      ),
                    AphTextField(
                      key: const ValueKey('fs_pet'),
                      controller: _petName,
                      label: tr('Pet name for your child (optional)',
                          'குழந்தையின் செல்லப் பெயர் (விருப்பம்)'),
                      helper: tr('Stays on this phone; never sent.',
                          'இந்தத் தொலைபேசியிலேயே இருக்கும்; அனுப்பப்படாது.'),
                    ),
                    const Gap(AphSpace.xs),
                    AphTextField(
                      key: const ValueKey('fs_place'),
                      controller: _place,
                      label: tr('Your town or district (optional)',
                          'உங்கள் ஊர் அல்லது மாவட்டம் (விருப்பம்)'),
                      hint: tr('e.g. Madurai', 'எ.கா. மதுரை'),
                      textInputAction: TextInputAction.done,
                    ),
                    const Gap(AphSpace.sm),
                    if (_failed) ...[
                      FeedbackBanner(
                        key: const ValueKey('fs_failed'),
                        tone: FeedbackTone.warning,
                        title: tr('Could not make the lines right now',
                            'இப்போது வரிகளை உருவாக்க முடியவில்லை'),
                        message: tr('Practice keeps its usual lines. Try again later.',
                            'பயிற்சி வழக்கமான வரிகளையே பயன்படுத்தும். பிறகு முயலுங்கள்.'),
                      ),
                      const Gap(AphSpace.sm),
                    ],
                    AphButton(
                      key: const ValueKey('fs_make'),
                      label: _making
                          ? tr('Making your lines…', 'உங்கள் வரிகள் உருவாகின்றன…')
                          : tr('Make the app talk like us', 'எங்களைப் போல் பேச வை'),
                      icon: Icons.record_voice_over_rounded,
                      loading: _making,
                      onPressed: _canMake ? _make : null,
                    ),
                    const Gap(AphSpace.xs),
                    Text(
                      !_client.available
                          ? tr('Needs the online helper, which is not set up in this version of the app.',
                              'இதற்கு இணைய உதவியாளர் தேவை; இந்தப் பதிப்பில் அது அமைக்கப்படவில்லை.')
                          : LanguageService.currentLanguage == Language.tamil
                              ? 'உங்கள் வரிகளும் ஊரும் மட்டும் இணையத்தில் அனுப்பப்படும்.'
                              : 'Only your phrases and town are sent online. The new lines are used when the app is in Tamil.',
                      key: const ValueKey('fs_note'),
                      style: t.bodySmall,
                    ),
                  ],
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}
