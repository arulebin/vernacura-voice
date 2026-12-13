import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:vernacura/data/intake/intake_questions.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/intake_conversation.dart';
import 'package:vernacura/logic/intake_engine.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:vernacura/ui/design/components.dart';

/// Speaking and listening for the spoken intake (a fake in tests).
abstract interface class IntakeVoice {
  Future<void> say(String text, {bool slow = false});
  Future<String> listen();
  Future<void> stop();
  ValueListenable<String> get partial;
}

/// The phone's text-to-speech and recogniser, in the app language, with
/// long, unhurried listening (pauses are fine).
class SpeechIntakeVoice implements IntakeVoice {
  const SpeechIntakeVoice();
  SpeechService get _s => SpeechService.shared;

  @override
  Future<void> say(String text, {bool slow = false}) {
    final rate = ComfortSettings.instance.speechRate.value;
    return _s.speakTextAndWait(text,
        rate: slow ? rate * 0.7 : rate, maxWait: const Duration(seconds: 30));
  }

  @override
  Future<String> listen() {
    final c = ComfortSettings.instance;
    return _s.startListening(
      maxDuration: c.listenMaxSeconds.value < 45 ? 45 : c.listenMaxSeconds.value,
      pauseSeconds: c.listenPauseSeconds.value < 6 ? 6 : c.listenPauseSeconds.value,
    );
  }

  @override
  Future<void> stop() => _s.dispose();

  @override
  ValueListenable<String> get partial => _s.partial;
}

/// The spoken intake: a chat-like screen where the helper asks the
/// questions one at a time and the family answers by voice, by tapping the
/// question's own options, or by typing. Ends with a read-back the family
/// can correct, then hands the answers to [onFinished] (the normal result
/// screen). Any failure hands the answers so far to [onFallback] (the tap
/// questionnaire), so it never gets stuck.
class IntakeConversationView extends StatefulWidget {
  const IntakeConversationView({
    super.key,
    required this.initial,
    required this.onFinished,
    required this.onFallback,
    this.client,
    this.voice,
    this.name = '',
    this.actions,
  });

  final Answers initial;
  final ValueChanged<Answers> onFinished;
  final ValueChanged<Answers> onFallback;
  final ClaudeClient? client;
  final IntakeVoice? voice;
  final String name;
  final List<Widget>? actions;

  @override
  State<IntakeConversationView> createState() => _IntakeConversationViewState();
}

class _IntakeConversationViewState extends State<IntakeConversationView> {
  late final IntakeVoice _voice = widget.voice ?? const SpeechIntakeVoice();
  late final IntakeConversation _c = IntakeConversation(
    client: widget.client ?? ClaudeClient.shared,
    initial: widget.initial,
    tamil: LanguageService.currentLanguage == Language.tamil,
    name: widget.name,
  );
  final _typed = TextEditingController();
  final _scroll = ScrollController();
  final _lastHelper = GlobalKey();
  bool _busy = false;
  bool _listening = false;
  bool _typing = false;
  bool _left = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _speak());
  }

  @override
  void dispose() {
    _voice.stop();
    _typed.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _speak({bool slow = false}) async {
    if (!mounted) return;
    final text = switch (_c.step) {
      IntakeStep.safetyStop => _safetyText(),
      IntakeStep.readBack => _readBackIntro,
      _ => _c.lastSay,
    };
    await _voice.say(text, slow: slow);
  }

  String get _readBackIntro => tr(
        'Thank you. Here is what I understood. Tap anything to change it.',
        'நன்றி. நான் புரிந்துகொண்டது இதோ. எதையாவது மாற்ற அதைத் தொடுங்கள்.',
      );

  String _safetyText() => [
        for (final id in _c.holdFlags)
          if (RedFlag.byId(id) != null) RedFlag.byId(id)!.message.text,
      ].join(' ');

  Future<void> _run(Future<IntakeStep> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    final step = await action();
    if (!mounted || _left) return;
    setState(() => _busy = false);
    _toBottom();
    if (step == IntakeStep.fallback) {
      _left = true;
      _voice.stop();
      widget.onFallback(IntakeEngine.prune(_c.answers));
      return;
    }
    await _speak();
  }

  /// Brings the helper's newest line to the top of the screen (the
  /// buttons for its question follow below it).
  void _toBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.jumpTo(_scroll.position.maxScrollExtent);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final ctx = _lastHelper.currentContext;
        if (ctx != null && ctx.mounted) {
          Scrollable.ensureVisible(ctx,
              duration: const Duration(milliseconds: 200), alignment: 0);
        }
      });
    });
  }

  Future<void> _mic() async {
    if (_busy) return;
    if (_listening) {
      await _voice.stop();
      return;
    }
    setState(() => _listening = true);
    final heard = await _voice.listen();
    if (!mounted) return;
    setState(() => _listening = false);
    if (heard.trim().isEmpty) return;
    if (_c.step == IntakeStep.confirm) {
      final cmd = matchCommand(heard, yesNoCommands);
      if (cmd != null) {
        await _run(() => _c.confirm(cmd == VoiceCommand.yes));
        return;
      }
    }
    await _run(() => _c.reply(heard));
  }

  Future<void> _sendTyped() async {
    final text = _typed.text.trim();
    if (text.isEmpty) return;
    _typed.clear();
    setState(() => _typing = false);
    await _run(() => _c.reply(text));
  }

  IntakeTurn? get _lastHelperTurn {
    for (final t in _c.history.reversed) {
      if (t.fromHelper) return t;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    return switch (_c.step) {
      IntakeStep.readBack => _readBack(context),
      IntakeStep.safetyStop => _safety(context),
      _ => _chat(context),
    };
  }

  // ── Chat ───────────────────────────────────────────────────────────────

  Widget _chat(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final q = _c.askQuestion;
    final confirming = _c.step == IntakeStep.confirm;
    return AphScaffold(
      title: tr('Talk it through', 'பேசிச் சொல்லுங்கள்'),
      showBack: false,
      actions: widget.actions,
      bottom: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_listening)
            ValueListenableBuilder<String>(
              valueListenable: _voice.partial,
              builder: (_, p, __) => Padding(
                padding: const EdgeInsets.only(bottom: AphSpace.xs),
                child: Text(p.isEmpty ? tr('Listening… take your time.', 'கேட்கிறேன்… நிதானமாகச் சொல்லுங்கள்.') : p,
                    style: t.titleMedium, textAlign: TextAlign.center),
              ),
            ),
          if (confirming)
            Row(children: [
              Expanded(
                child: AphButton(
                  label: tr('Yes', 'ஆம்'),
                  icon: Icons.thumb_up_alt_rounded,
                  onPressed: _busy ? null : () => _run(() => _c.confirm(true)),
                ),
              ),
              const Gap(AphSpace.sm),
              Expanded(
                child: AphButton.secondary(
                  label: tr('No', 'இல்லை'),
                  icon: Icons.thumb_down_alt_rounded,
                  onPressed: _busy ? null : () => _run(() => _c.confirm(false)),
                ),
              ),
            ]),
          if (confirming) const Gap(AphSpace.sm),
          MicButton(
            state: _busy
                ? MicState.processing
                : _listening
                    ? MicState.listening
                    : MicState.idle,
            onPressed: _busy ? null : _mic,
            idleLabel: tr('Tap and answer', 'தொட்டுப் பதில் சொல்லுங்கள்'),
            listeningLabel: tr('Listening… tap when done', 'கேட்கிறேன்… முடிந்ததும் தொடுங்கள்'),
            processingLabel: tr('Thinking…', 'யோசிக்கிறேன்…'),
          ),
        ],
      ),
      body: ListView(
        controller: _scroll,
        padding: const EdgeInsets.fromLTRB(
            AphSpace.gutter, AphSpace.xs, AphSpace.gutter, AphSpace.xl),
        children: [
          for (final (i, turn) in _c.history.indexed)
            _Bubble(
              key: identical(turn, _lastHelperTurn) ? _lastHelper : ValueKey(i),
              turn: turn,
            ),
          Wrap(
            spacing: AphSpace.xs,
            children: [
              TextButton.icon(
                onPressed: _busy ? null : () => _speak(),
                icon: const Icon(Icons.replay_rounded),
                label: Text(tr('Say it again', 'மீண்டும் சொல்')),
              ),
              TextButton.icon(
                onPressed: _busy ? null : () => _speak(slow: true),
                icon: const Icon(Icons.slow_motion_video_rounded),
                label: Text(tr('Slower', 'மெதுவாக')),
              ),
              TextButton.icon(
                onPressed: _busy ? null : () => setState(() => _typing = !_typing),
                icon: const Icon(Icons.keyboard_rounded),
                label: Text(tr('Type instead', 'தட்டச்சு செய்ய')),
              ),
            ],
          ),
          if (_typing)
            Row(children: [
              Expanded(
                child: TextField(
                  key: const ValueKey('intake_type'),
                  controller: _typed,
                  autofocus: true,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _sendTyped(),
                  decoration: InputDecoration(
                    hintText: tr('Type your answer', 'உங்கள் பதிலை எழுதுங்கள்'),
                  ),
                ),
              ),
              IconButton(
                tooltip: tr('Send', 'அனுப்பு'),
                onPressed: _busy ? null : _sendTyped,
                icon: const Icon(Icons.send_rounded),
              ),
            ]),
          if (q != null && !confirming) ...[
            const Gap(AphSpace.md),
            Text(q.prompt.text, style: t.titleMedium),
            const Gap(AphSpace.xs),
            for (final o in q.options)
              Padding(
                padding: const EdgeInsets.only(bottom: AphSpace.xs),
                child: _OptionTile(
                  option: o,
                  suggested: _c.suggested[q.id] == o.value,
                  onTap: _busy ? null : () => _run(() => _c.tap(q.id, o.value)),
                ),
              ),
          ],
        ],
      ),
    );
  }

  // ── Safety stop: the app's own fixed message, never the helper's ──────

  Widget _safety(BuildContext context) {
    final flags = [
      for (final id in _c.holdFlags)
        if (RedFlag.byId(id) != null) RedFlag.byId(id)!,
    ];
    return AphScaffold(
      title: tr('Please do this first', 'முதலில் இதைச் செய்யுங்கள்'),
      showBack: false,
      bottom: AphButton(
        label: tr('Finish the questions', 'கேள்விகளை முடிக்கவும்'),
        icon: Icons.arrow_forward_rounded,
        onPressed: () {
          _left = true;
          _voice.stop();
          widget.onFallback(IntakeEngine.prune(_c.answers));
        },
      ),
      children: [
        for (final f in flags)
          Padding(
            padding: const EdgeInsets.only(bottom: AphSpace.sm),
            child: FeedbackBanner(
              tone: f.level == RedFlagLevel.emergency
                  ? FeedbackTone.error
                  : FeedbackTone.warning,
              title: f.message.text,
            ),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () => _speak(),
            icon: const Icon(Icons.replay_rounded),
            label: Text(tr('Say it again', 'மீண்டும் சொல்')),
          ),
        ),
      ],
    );
  }

  // ── Read-back ─────────────────────────────────────────────────────────

  Future<void> _change(IntakeQuestion q) async {
    final value = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(AphSpace.gutter),
          children: [
            Text(q.prompt.text, style: Theme.of(ctx).textTheme.titleLarge),
            const Gap(AphSpace.sm),
            for (final o in q.options)
              Padding(
                padding: const EdgeInsets.only(bottom: AphSpace.xs),
                child: _OptionTile(
                  option: o,
                  suggested: _c.answers[q.id] == o.value,
                  onTap: () => Navigator.of(ctx).pop(o.value),
                ),
              ),
          ],
        ),
      ),
    );
    if (value == null || !mounted) return;
    setState(() {
      _c.answers = IntakeEngine.prune({..._c.answers, q.id: value});
    });
  }

  Widget _readBack(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final visible = IntakeEngine.visible(_c.answers);
    final complete = IntakeEngine.isComplete(_c.answers);
    return AphScaffold(
      title: tr('What I understood', 'நான் புரிந்துகொண்டது'),
      showBack: false,
      bottom: AphButton(
        label: tr('Looks right, continue', 'சரி, தொடரவும்'),
        icon: Icons.check_rounded,
        onPressed: complete
            ? () {
                _left = true;
                _voice.stop();
                widget.onFinished(IntakeEngine.prune(_c.answers));
              }
            : null,
      ),
      children: [
        Text(_readBackIntro, style: t.titleMedium),
        const Gap(AphSpace.md),
        for (final q in visible)
          Padding(
            padding: const EdgeInsets.only(bottom: AphSpace.xs),
            child: AphCard(
              onTap: () => _change(q),
              semanticLabel: '${tr(q.summaryLabel, q.prompt.ta)}: '
                  '${q.option(_c.answers[q.id])?.label.text ?? tr('Tap to answer', 'பதில் சொல்ல தொடுங்கள்')}',
              child: Row(children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(tr(q.summaryLabel, q.prompt.ta), style: t.labelLarge),
                      Text(
                        q.option(_c.answers[q.id])?.label.text ??
                            tr('Tap to answer', 'பதில் சொல்ல தொடுங்கள்'),
                        style: t.titleMedium,
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.edit_rounded, color: AphColors.inkMuted),
              ]),
            ),
          ),
      ],
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({super.key, required this.turn});
  final IntakeTurn turn;

  @override
  Widget build(BuildContext context) {
    final helper = turn.fromHelper;
    return Align(
      alignment: helper ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: AphSpace.sm),
        padding: const EdgeInsets.all(AphSpace.md),
        constraints: const BoxConstraints(maxWidth: 460),
        decoration: BoxDecoration(
          color: helper ? AphColors.primarySoft : AphColors.surface,
          border: Border.all(color: helper ? AphColors.primary : AphColors.border),
          borderRadius: BorderRadius.circular(AphRadius.lg),
        ),
        child: Text(turn.text,
            style: Theme.of(context).textTheme.titleLarge?.copyWith(height: 1.35)),
      ),
    );
  }
}

class _OptionTile extends StatelessWidget {
  const _OptionTile({
    required this.option,
    required this.suggested,
    required this.onTap,
  });

  final IntakeOption option;
  final bool suggested;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return AphCard(
      onTap: onTap,
      semanticLabel: option.label.text,
      color: suggested ? AphColors.primarySoft : AphColors.surface,
      borderColor: suggested ? AphColors.primary : AphColors.borderStrong,
      padding: const EdgeInsets.symmetric(
          horizontal: AphSpace.md, vertical: AphSpace.sm),
      child: Row(children: [
        if (option.emoji != null) ...[
          ExcludeSemantics(
              child: Text(option.emoji!, style: const TextStyle(fontSize: 28))),
          const Gap(AphSpace.md),
        ],
        Expanded(
          child: Text(option.label.text,
              style: Theme.of(context).textTheme.titleMedium),
        ),
      ]),
    );
  }
}
