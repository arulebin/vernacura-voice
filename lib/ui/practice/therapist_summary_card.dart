import 'package:flutter/material.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/session_summary.dart';
import 'package:vernacura/ui/design/components.dart';

enum _Stage { idle, writing, preview, saved }

/// End of a session: "Write a short summary for the therapist". The online
/// helper drafts three lines (English for the therapist, simple Tamil for
/// the parent); the parent edits or discards them and saves them with the
/// session. Without a key or internet it explains itself and changes
/// nothing else.
class TherapistSummaryCard extends StatefulWidget {
  const TherapistSummaryCard({
    super.key,
    required this.condition,
    required this.exercise,
    required this.items,
    required this.note,
    required this.onSave,
    this.client,
    this.noteField,
  });

  /// Practice area and exercise names (English).
  final String condition;
  final String exercise;
  final List<SummaryItem> Function() items;

  /// The parent's typed note at the time of asking.
  final String Function() note;

  /// Saves the summary with the session; false when it could not.
  final Future<bool> Function(SessionSummary summary) onSave;

  /// Defaults to [ClaudeClient.shared].
  final ClaudeClient? client;

  /// Optional note box shown above the button.
  final Widget? noteField;

  @override
  State<TherapistSummaryCard> createState() => _TherapistSummaryCardState();
}

class _TherapistSummaryCardState extends State<TherapistSummaryCard> {
  ClaudeClient get _client => widget.client ?? ClaudeClient.shared;
  _Stage _stage = _Stage.idle;
  bool _failed = false;
  bool _saving = false;
  final _en = TextEditingController();
  final _ta = TextEditingController();

  @override
  void dispose() {
    _en.dispose();
    _ta.dispose();
    super.dispose();
  }

  Future<void> _write() async {
    setState(() {
      _stage = _Stage.writing;
      _failed = false;
    });
    final s = await writeSessionSummary(
      _client,
      condition: widget.condition,
      exercise: widget.exercise,
      items: widget.items(),
      note: widget.note(),
    );
    if (!mounted) return;
    if (s == null) {
      setState(() {
        _stage = _Stage.idle;
        _failed = true;
      });
      return;
    }
    _en.text = s.englishText;
    _ta.text = s.tamilText;
    setState(() => _stage = _Stage.preview);
  }

  Future<void> _save() async {
    final s = SessionSummary.fromText(_en.text, _ta.text);
    if (s.isEmpty) return _discard();
    setState(() => _saving = true);
    final ok = await widget.onSave(s);
    if (!mounted) return;
    setState(() {
      _saving = false;
      if (ok) _stage = _Stage.saved;
    });
    if (!ok) {
      showAphSnack(
        context,
        tr('Could not save the summary. Check your internet connection.',
            'சுருக்கத்தைச் சேமிக்க முடியவில்லை. இணையத்தைச் சரிபாருங்கள்.'),
        tone: FeedbackTone.error,
      );
    }
  }

  void _discard() {
    _en.clear();
    _ta.clear();
    setState(() => _stage = _Stage.idle);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final available = _client.available;
    return Column(
      key: const ValueKey('therapist_summary'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(
          tr('Summary for the therapist', 'சிகிச்சையாளருக்குச் சுருக்கம்'),
          subtitle: tr(
            'Three short lines about today\'s practice. You can change them before saving.',
            'இன்றைய பயிற்சி பற்றி மூன்று சிறு வரிகள். சேமிக்கும் முன் மாற்றலாம்.',
          ),
        ),
        AphCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: switch (_stage) {
              _Stage.saved => [
                  FeedbackBanner(
                    key: const ValueKey('summary_saved'),
                    tone: FeedbackTone.success,
                    title: tr('Saved with this session',
                        'இந்த அமர்வுடன் சேமிக்கப்பட்டது'),
                    message: tr(_en.text, _ta.text),
                  ),
                ],
              _Stage.preview => [
                  AphTextField(
                    key: const ValueKey('summary_en'),
                    controller: _en,
                    label: tr('For the therapist (English)',
                        'சிகிச்சையாளருக்கு (ஆங்கிலம்)'),
                    maxLines: 5,
                    textInputAction: TextInputAction.newline,
                  ),
                  const Gap(AphSpace.sm),
                  AphTextField(
                    key: const ValueKey('summary_ta'),
                    controller: _ta,
                    label: tr('For you (Tamil)', 'உங்களுக்கு (தமிழ்)'),
                    maxLines: 5,
                    textInputAction: TextInputAction.newline,
                  ),
                  const Gap(AphSpace.sm),
                  AphButton(
                    key: const ValueKey('summary_save'),
                    label: tr('Save with this session', 'அமர்வுடன் சேமி'),
                    icon: Icons.save_rounded,
                    loading: _saving,
                    onPressed: _saving ? null : _save,
                  ),
                  const Gap(AphSpace.xs),
                  AphButton.ghost(
                    key: const ValueKey('summary_discard'),
                    label: tr('Discard', 'வேண்டாம்'),
                    icon: Icons.close_rounded,
                    onPressed: _saving ? null : _discard,
                  ),
                ],
              _ => [
                  if (widget.noteField != null) ...[
                    widget.noteField!,
                    const Gap(AphSpace.sm),
                  ],
                  if (_failed) ...[
                    FeedbackBanner(
                      key: const ValueKey('summary_failed'),
                      tone: FeedbackTone.warning,
                      title: tr('Could not write a summary right now',
                          'இப்போது சுருக்கம் எழுத முடியவில்லை'),
                      message: tr('You can type a note instead, or try again later.',
                          'பதிலாக ஒரு குறிப்பு எழுதலாம், அல்லது பிறகு முயலலாம்.'),
                    ),
                    const Gap(AphSpace.sm),
                  ],
                  AphButton.secondary(
                    key: const ValueKey('summary_write'),
                    label: tr('Write a short summary for the therapist',
                        'சிகிச்சையாளருக்குச் சிறு சுருக்கம் எழுது'),
                    icon: Icons.edit_note_rounded,
                    loading: _stage == _Stage.writing,
                    onPressed: available && _stage == _Stage.idle ? _write : null,
                  ),
                  if (!available) ...[
                    const Gap(AphSpace.xs),
                    Text(
                      tr('Needs the online helper, which is not set up in this version of the app.',
                          'இதற்கு இணைய உதவியாளர் தேவை; இந்தப் பதிப்பில் அது அமைக்கப்படவில்லை.'),
                      key: const ValueKey('summary_unavailable'),
                      style: t.bodySmall,
                    ),
                  ] else ...[
                    const Gap(AphSpace.xs),
                    Text(
                      tr('Sends the words, scores and your note, never names.',
                          'சொற்கள், மதிப்பெண்கள், உங்கள் குறிப்பு மட்டும் அனுப்பப்படும்; பெயர்கள் இல்லை.'),
                      style: t.bodySmall,
                    ),
                  ],
                ],
            },
          ),
        ),
      ],
    );
  }
}
