import 'dart:async';

import 'package:flutter/material.dart';
import 'package:vernacura/data/learning/packs/condition_packs.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/video_room.dart';
import 'package:vernacura/logic/voice_navigation.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/home/home_page.dart';
import 'package:vernacura/ui/practice/family_voice_page.dart';
import 'package:vernacura/ui/practice/practice_session_page.dart';
import 'package:vernacura/ui/video_call/videocall_page.dart';

/// Tab indexes of the patient shell (see MainNavigation).
const _today = 0, _practice = 1, _progress = 2, _care = 3, _me = 4;

/// The large "Say where to go" button on the patient shell. Tap: it asks
/// where to go, listens, and opens the tab or screen. It never sends,
/// deletes, calls or pays by voice: it only opens screens, where the usual
/// buttons (and spoken yes/no questions) take over.
class VoiceNavButton extends StatefulWidget {
  const VoiceNavButton({
    super.key,
    required this.onSelectTab,
    required this.currentTab,
  });

  final ValueChanged<int> onSelectTab;
  final int Function() currentTab;

  /// Tests: answers "what did you hear" without the microphone.
  static Future<String> Function()? debugHear;

  @override
  State<VoiceNavButton> createState() => _VoiceNavButtonState();
}

class _VoiceNavButtonState extends State<VoiceNavButton> {
  final _speech = SpeechService.shared;
  bool _busy = false;
  String _heard = '';

  @override
  void dispose() {
    if (_busy) _speech.stopListening();
    super.dispose();
  }

  Future<void> _say(String text) =>
      _speech.speakTextAndWait(text, maxWait: const Duration(seconds: 10));

  Future<String> _hear() async {
    final fake = VoiceNavButton.debugHear;
    if (fake != null) return fake();
    final text = await _speech.startListening(maxDuration: 8, pauseSeconds: 3);
    return text.trim().isEmpty ? _speech.partial.value.trim() : text.trim();
  }

  Future<void> _start() async {
    if (_busy) {
      await _speech.stopListening();
      return;
    }
    setState(() {
      _busy = true;
      _heard = '';
    });
    try {
      await _say(tr('Where do you want to go?', 'எங்கே போகணும்?'));
      if (!mounted) return;
      final heard = await _hear();
      if (!mounted) return;
      setState(() => _heard = heard);
      final intent = await understandNavigation(heard);
      if (!mounted) return;
      setState(() => _busy = false);
      await _perform(intent, heard);
    } catch (e) {
      debugPrint('[voice-nav] failed: ${e.runtimeType}');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _tabNames => tr(
        'Today, Practice, Progress, Care team or Me. Or say start practice, family voice, video call, or help.',
        'இன்று, பயிற்சி, வளர்ச்சி, சிகிச்சை, நான். அல்லது பயிற்சி ஆரம்பி, குடும்பக் குரல், வீடியோ கால், உதவி.');

  void _tab(int i) => widget.onSelectTab(i);

  Future<void> _perform(NavIntent? intent, String heard) async {
    switch (intent) {
      case null:
        await _say(heard.isEmpty
            ? tr("I didn't hear anything. You can say: $_tabNames",
                'எதுவும் கேட்கவில்லை. சொல்லலாம்: $_tabNames')
            : tr('Sorry, say it again. You can say: $_tabNames',
                'மன்னிக்கவும், மறுபடி சொல்லுங்க. சொல்லலாம்: $_tabNames'));
      case NavIntent.today:
        _tab(_today);
        await _say(tr('Today', 'இன்று'));
      case NavIntent.practice:
        _tab(_practice);
        await _say(tr('Practice', 'பயிற்சி'));
      case NavIntent.progress:
        _tab(_progress);
        await _say(tr('Progress', 'வளர்ச்சி'));
      case NavIntent.care:
        _tab(_care);
        await _say(tr('Care team', 'சிகிச்சைக் குழு'));
      case NavIntent.me:
        _tab(_me);
        await _say(tr('Me', 'நான்'));
      case NavIntent.settings:
        _tab(_me);
        await _say(tr('Settings are on the Me page: text size, voice speed and language.',
            'செட்டிங்ஸ் "நான்" பக்கத்தில் உள்ளன: எழுத்து அளவு, குரல் வேகம், மொழி.'));
      case NavIntent.startPlan:
        await _startPlan();
      case NavIntent.exercises:
        await _exercises();
      case NavIntent.practiseSound:
        await _practiseSound(heard);
      case NavIntent.familyVoice:
        await _say(tr('Family voice. Tap a word to record it.',
            'குடும்பக் குரல். பதிவு செய்ய ஒரு சொல்லைத் தட்டுங்கள்.'));
        if (!mounted) return;
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => const FamilyVoicePage()),
        );
      case NavIntent.videoCall:
        await _videoCall();
      case NavIntent.voiceNote:
        _tab(_today);
        await _say(tr(
            'Voice notes go to your therapist at the end of each practice session. Say start practice to begin.',
            'ஒவ்வொரு பயிற்சி முடிவிலும் தெரபிஸ்டுக்கு வாய்ஸ் நோட் அனுப்பலாம். தொடங்க "பயிற்சி ஆரம்பி" சொல்லுங்க.'));
      case NavIntent.help:
        if (!mounted) return;
        unawaited(showVoiceHelpSheet(context));
        await _say(tr('You can say: $_tabNames', 'சொல்லலாம்: $_tabNames'));
      case NavIntent.readScreen:
        await _say(_screenSummary(widget.currentTab()));
    }
  }

  Future<void> _startPlan() async {
    final remaining = remainingPlanSteps();
    if (remaining.isEmpty) {
      _tab(_practice);
      await _say(tr('All done for today. Here are more exercises.',
          'இன்றைக்கு எல்லாம் முடிந்தது. இதோ மேலும் பயிற்சிகள்.'));
      return;
    }
    _tab(_today);
    await _say(tr('Starting ${remaining.first.title}', '${remaining.first.title} தொடங்குகிறது'));
    if (!mounted) return;
    await startTodaysPlan(context);
  }

  Future<void> _exercises() async {
    _tab(_practice);
    final user = ConditionPacks.currentUser;
    final pack = ConditionPacks.forUser(user);
    final kind = pack.recommendedKind(
      level: user?.practiceLevel ?? 2,
      focus: user?.intake?.focus ?? const [],
    );
    final child = ConditionPacks.childWording(user);
    await _say(child
        ? tr('Exercises for your child. Recommended: ${pack.title(kind)}. Tap one to start, or say start practice.',
            'உங்கள் குழந்தைக்கான பயிற்சிகள். பரிந்துரை: ${pack.title(kind)}. தொடங்க ஒன்றைத் தட்டுங்கள், அல்லது "பயிற்சி ஆரம்பி" சொல்லுங்க.')
        : tr('Your exercises. Recommended: ${pack.title(kind)}. Tap one to start, or say start practice.',
            'உங்கள் பயிற்சிகள். பரிந்துரை: ${pack.title(kind)}. தொடங்க ஒன்றைத் தட்டுங்கள், அல்லது "பயிற்சி ஆரம்பி" சொல்லுங்க.'));
  }

  Future<void> _practiseSound(String heard) async {
    final found = findPracticeItems(practiceTargets(heard));
    if (found == null) {
      await _say(tr("I couldn't find words for that. Here are your exercises.",
          'அதற்கான சொற்கள் கிடைக்கவில்லை. இதோ உங்கள் பயிற்சிகள்.'));
      await _exercises();
      return;
    }
    await _say(tr('Practising words with ${found.target}',
        '${found.target} உள்ள சொற்களைப் பயிற்சி செய்வோம்'));
    if (!mounted) return;
    await openPractice(context, found.kind, items: found.items);
  }

  Future<void> _videoCall() async {
    final user = Locator.userDatabaseService.currentUser.value;
    if (user == null || !user.hasTherapist) {
      _tab(_care);
      await _say(tr('First link your therapist on the Care team page.',
          'முதலில் சிகிச்சைக் குழு பக்கத்தில் உங்கள் தெரபிஸ்டை இணையுங்கள்.'));
      return;
    }
    final th = await Locator.userDatabaseService
        .getTherapistByCode(user.linkedCaregiverId!)
        .timeout(const Duration(seconds: 8), onTimeout: () => null)
        .catchError((Object _) => null);
    if (!mounted) return;
    if (th == null) {
      _tab(_care);
      await _say(tr('Care team. Tap Video call.', 'சிகிச்சைக் குழு. வீடியோ அழைப்பைத் தட்டுங்கள்.'));
      return;
    }
    unawaited(_say(tr('Video call screen. Tap Join video call when you are ready.',
        'வீடியோ அழைப்புத் திரை. தயாரானதும் "Join video call" தட்டுங்கள்.')));
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => VideoCallPage(
          patientUid: user.uid,
          therapistCode: th.code,
          displayName: VideoRoom.firstName(user.name, fallback: tr('Family', 'குடும்பம்')),
          peerName: th.name,
        ),
      ),
    );
  }

  String _screenSummary(int tab) {
    switch (tab) {
      case _today:
        final remaining = remainingPlanSteps();
        if (remaining.isEmpty) {
          return tr("Today. All done for today. Say practice for more exercises.",
              'இன்று. இன்றைக்கு எல்லாம் முடிந்தது. மேலும் பயிற்சிக்கு "பயிற்சி" சொல்லுங்க.');
        }
        final names = remaining.map((s) => s.title).join(', ');
        return tr("Today. Today's plan: $names. Say start practice to begin.",
            'இன்று. இன்றைய திட்டம்: $names. தொடங்க "பயிற்சி ஆரம்பி" சொல்லுங்க.');
      case _practice:
        final pack = ConditionPacks.current;
        final names = pack.speakingKinds.map(pack.title).join(', ');
        return tr('Practice. Exercises: $names. Also family voice.',
            'பயிற்சி. பயிற்சிகள்: $names. குடும்பக் குரலும் உண்டு.');
      case _progress:
        return tr('Progress. How practice has gone this week and over time.',
            'வளர்ச்சி. இந்த வாரமும் இதுவரையும் பயிற்சி எப்படி இருந்தது.');
      case _care:
        return tr('Care team. Link your therapist, book a session, or open a video call.',
            'சிகிச்சைக் குழு. தெரபிஸ்டை இணைக்கலாம், அமர்வு பதிவு செய்யலாம், வீடியோ அழைப்பு திறக்கலாம்.');
      default:
        return tr('Me. Your details and settings: text size, voice speed, language, and sign out.',
            'நான். உங்கள் விவரங்களும் செட்டிங்ஸும்: எழுத்து அளவு, குரல் வேகம், மொழி, வெளியேறுதல்.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final label = _busy
        ? (_heard.isEmpty
            ? tr('Listening… tap to stop', 'கேட்கிறேன்… நிறுத்தத் தட்டுங்கள்')
            : _heard)
        : tr('Say where to go', 'எங்கே போகணும்னு சொல்லுங்க');
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        FloatingActionButton.small(
          key: const ValueKey('voice_help'),
          heroTag: 'voice_help',
          tooltip: tr('What can I say?', 'என்ன சொல்லலாம்?'),
          onPressed: () => showVoiceHelpSheet(context),
          child: const Icon(Icons.help_outline_rounded),
        ),
        const SizedBox(height: AphSpace.sm),
        ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: MediaQuery.sizeOf(context).width - 2 * AphSpace.md,
          ),
          child: FloatingActionButton.extended(
            key: const ValueKey('voice_nav'),
            heroTag: 'voice_nav',
            onPressed: _start,
            backgroundColor: _busy ? AphColors.accent : AphColors.primary,
            foregroundColor: Colors.white,
            icon: Icon(_busy ? Icons.graphic_eq_rounded : Icons.mic_rounded, size: 30),
            label: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
            ),
          ),
        ),
      ],
    );
  }
}

/// Practice items for a "practise X" request: the first target that some
/// items of the person's pack contain, in the exercise with the most such
/// items (at most 10). Null when nothing matches.
({String target, PracticeKind kind, List<PracticeItem> items})?
    findPracticeItems(List<String> targets, {ConditionPack? pack, int? level}) {
  if (targets.isEmpty) return null;
  final p = pack ?? ConditionPacks.current;
  final lv = level ?? ConditionPacks.currentLevel;
  final byKind = <PracticeKind, List<PracticeItem>>{};
  for (final kind in p.speakingKinds) {
    try {
      byKind[kind] = p.items(kind, level: lv, language: LanguageService.currentLanguage);
    } catch (_) {/* this exercise has no fixed items */}
  }
  for (final t in targets) {
    PracticeKind? bestKind;
    var best = const <PracticeItem>[];
    for (final e in byKind.entries) {
      final hits = e.value.where((i) => i.target.contains(t)).toList();
      if (hits.length > best.length) {
        best = hits;
        bestKind = e.key;
      }
    }
    if (bestKind != null && best.isNotEmpty) {
      return (target: t, kind: bestKind, items: best.take(10).toList());
    }
  }
  return null;
}

/// "What can I say?": the voice phrases per screen, Tamil and English.
Future<void> showVoiceHelpSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) {
      final t = Theme.of(context).textTheme;
      return DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.75,
        maxChildSize: 0.95,
        builder: (context, scroll) => ListView(
          key: const ValueKey('voice_help_sheet'),
          controller: scroll,
          padding: const EdgeInsets.fromLTRB(AphSpace.lg, 0, AphSpace.lg, AphSpace.xl),
          children: [
            Text(tr('What can I say?', 'என்ன சொல்லலாம்?'), style: t.headlineSmall),
            const SizedBox(height: AphSpace.xs),
            Text(
              tr('Tamil, English or a mix all work. Buttons always work too.',
                  'தமிழ், ஆங்கிலம், கலந்து — எல்லாம் சரி. பட்டன்களும் எப்போதும் வேலை செய்யும்.'),
              style: t.bodyMedium,
            ),
            for (final section in voicePhraseGuide) ...[
              const SizedBox(height: AphSpace.lg),
              Text(tr(section.place, section.placeTamil), style: t.titleMedium),
              const SizedBox(height: AphSpace.xs),
              for (final p in section.phrases)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: AphSpace.xxs),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Padding(
                        padding: EdgeInsets.only(top: 2),
                        child: Icon(Icons.mic_rounded, size: 20, color: AphColors.primary),
                      ),
                      const SizedBox(width: AphSpace.xs),
                      Expanded(
                        child: Text('${p.tamil}\n${p.english}', style: t.bodyLarge),
                      ),
                    ],
                  ),
                ),
            ],
          ],
        ),
      );
    },
  );
}
