import 'dart:async';
import 'dart:io' show File;

import 'package:vernacura/data/intake/intake_questions.dart' show StartLevel;
import 'package:vernacura/data/learning/letter_training_data.dart';
import 'package:vernacura/data/learning/packs/condition_packs.dart';
import 'package:vernacura/data/learning/practice_catalog.dart';
import 'package:vernacura/data/models/practice_record.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/command_listener.dart';
import 'package:vernacura/logic/family_line_voice.dart';
import 'package:vernacura/logic/family_style.dart';
import 'package:vernacura/logic/family_voice_store.dart';
import 'package:vernacura/logic/hands_free_rules.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/data/models/oral_records.dart';
import 'package:vernacura/logic/baseline_scoring.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/logic/self_baseline_feedback.dart';
import 'package:vernacura/logic/session_summary.dart';
import 'package:vernacura/logic/practice_rewards.dart';
import 'package:vernacura/logic/scoring/on_device_scorer.dart';
import 'package:vernacura/logic/scoring/score.dart' show ScoreStatus, looksLikeParent;
import 'package:vernacura/logic/scoring/wav.dart' show firstSpeechWav;
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/utterance_detector.dart';
import 'package:vernacura/logic/utterance_recorder.dart';
import 'package:vernacura/logic/voice_commands.dart';
import 'package:vernacura/logic/voice_intent.dart';
import 'package:vernacura/logic/voice_recorder.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/practice/family_voice_audio.dart';
import 'package:vernacura/ui/practice/kid_rewards.dart';
import 'package:vernacura/ui/practice/mismatch_hint_card.dart';
import 'package:vernacura/ui/practice/practice_safety.dart';
import 'package:vernacura/ui/practice/therapist_summary_card.dart';
import 'package:vernacura/ui/practice/voice_note_card.dart';
import 'package:vernacura/ui/practice/family_voice_page.dart' show SampleVoiceTag;
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

/// Opens a practice session after the pack's safety step (oral-cancer
/// pack: safety line / care-team confirmation). Returns when the person
/// leaves the summary, or at once if they did not confirm.
Future<void> openPractice(
  BuildContext context,
  PracticeKind kind, {
  List<PracticeItem>? items,
}) async {
  if (!await ensurePracticeSafety(context)) return;
  if (!context.mounted) return;
  await Navigator.of(context).push(
    MaterialPageRoute(
      builder: (_) => PracticeSessionPage(kind: kind, items: items),
    ),
  );
}

/// The single exercise engine: prompt → listen → score → feedback, for
/// every speaking task in the app. Content and wording come from the
/// signed-in person's condition pack unless [pack] / [items] are given.
class PracticeSessionPage extends StatefulWidget {
  const PracticeSessionPage({
    super.key,
    required this.kind,
    this.items,
    this.pack,
    this.level,
  });

  final PracticeKind kind;
  final List<PracticeItem>? items;

  /// Defaults to `ConditionPacks.current`.
  final ConditionPack? pack;

  /// 1–3; defaults to the person's practice level.
  final int? level;

  @override
  State<PracticeSessionPage> createState() => _PracticeSessionPageState();
}

enum _Phase { handoff, prompt, summary }

class _Result {
  _Result({
    required this.score,
    required this.spoken,
    required this.method,
    this.tricky = const [],
    this.mismatch,
  });
  final double score;
  final String spoken;
  final String method;
  final List<String> tricky;

  /// Where an on-device try sounded most different (approximate).
  final Mismatch? mismatch;
}

class _PracticeSessionPageState extends State<PracticeSessionPage> {
  final _speech = SpeechService.shared;
  final _recorder = VoiceRecorder();
  final _player = AudioPlayer();
  final _typed = TextEditingController();
  final _note = TextEditingController();
  final _started = DateTime.now();

  late final ConditionPack _pack = widget.pack ?? ConditionPacks.current;

  /// Children's wording (parent mode, stars). Adults get a calm
  /// "well done", a score and helper/carer wording.
  late final bool _child = widget.pack?.forChildren ?? ConditionPacks.currentChildWording;

  late final List<PracticeItem> _items = widget.items ??
      _pack.items(
        widget.kind,
        level: widget.level ?? ConditionPacks.currentLevel,
        language: LanguageService.currentLanguage,
      );

  String get _title => _pack.title(widget.kind);
  late _Phase _phase =
      ComfortSettings.instance.assistedMode.value ? _Phase.handoff : _Phase.prompt;

  int _index = 0;
  MicState _mic = MicState.idle;
  int _cue = 0; // naming hint ladder: 0 none, 1 meaning, 2 first sound, 3 word
  bool _typing = false;
  _Result? _current;
  String? _error;
  final Map<int, _Result> _best = {};

  /// Best real try per word, for the "better than before" line: a parent's
  /// "correct" (score 100) is shown and saved, but never counts here.
  final Map<int, _Result> _bestTry = {};
  final Set<String> _trickyAll = {};

  /// Scored tries per item (for the therapist summary).
  final Map<int, int> _tries = {};

  /// The summary the parent saved, kept with the session.
  SessionSummary? _summary;

  /// Hints (cueing-ladder rungs) used per answered hidden-word item.
  final Map<int, int> _hintsUsed = {};

  /// The last attempt earned a new star (drives the star burst).
  bool _newStar = false;
  final _family = FamilyVoiceStore.instance;

  /// This phone can record WAV, so items with a reference recording are
  /// scored on the phone, sound against sound (no server, no internet).
  bool _acousticAvailable = false;

  // ── Hands-free practice ──
  // The word plays, the mic opens by itself, the child's try is scored on the
  // phone, feedback is spoken, and the parent can say a command (next, again,
  // correct, pause) instead of tapping. Every command also has a button.
  final _utter = UtteranceRecorder();
  final _gate = NoiseGate();
  final _commands = CommandListener.shared;
  bool _handsFree = true;
  bool _paused = false;
  bool _noisyRoom = false;
  bool _undoVisible = false;
  Completer<bool>? _undo;
  int _turnToken = 0;
  int _tryNo = 0;
  int _maxTries = HandsFreeRules.maxTries;
  int _silences = 0;
  int _overlaps = 0;
  int _oddSounds = 0;
  SessionCommand? _tapped;

  bool get _handsFreeOn => _handsFree && _useAcoustic && !_measure;
  Timer? _autoStop;
  bool _saving = false;
  bool _saved = false;

  /// Made before saving, so a voice note sent before the session is saved
  /// (assisted mode waits for the helper's note) still links to it.
  late final String _sessionId = () {
    try {
      return Locator.userDatabaseService.newSessionId();
    } catch (_) {
      return ''; // no services (widget tests)
    }
  }();

  bool get _isAssessment => widget.kind == PracticeKind.assessment;

  /// Oral-cancer pack: progress against the person's own starting point,
  /// shown as band messages only.
  bool get _selfBaseline => _pack.selfBaselineScoring;

  /// A pure measure (monthly clarity check): no hints, no spoken model.
  bool get _measure => _isAssessment && _pack.checkUpIsMeasure;

  /// Earlier attempts (loaded) plus this session's, for [_selfBaseline].
  final List<OralAttempt> _history = [];
  final List<OralAttempt> _sessionAttempts = [];
  ProgressBand? _band;
  IntelligibilityResult? _clarity;
  ProgressBand? _clarityBand;

  Future<void> _loadHistory() async {
    try {
      final users = Locator.userDatabaseService;
      final uid = users.currentUser.value?.uid;
      if (uid == null) return;
      final records = await users.getRecentAttempts(uid, limit: 500);
      if (!mounted) return;
      // Older attempts first, then anything already said this session.
      _history.insertAll(0, SelfBaselineFeedback.fromRecords(records)
          .where((a) => a.at.isBefore(_started)));
    } catch (_) {/* offline or no services: start from this session */}
  }
  bool get _assisted => ComfortSettings.instance.assistedMode.value;
  PracticeItem get _item => _items[_index];
  bool get _wordVisible => !_item.hideTarget || _cue >= 3;

  /// Amma/Appa recorded this item in Family Voice.
  /// A family recording to use: the parent's own, or a sample voice when
  /// sample voices are on and the parent has not recorded this word yet.
  bool _hasFamily(PracticeItem i) => _family.hasReference(i.voiceKey);

  /// A reference recording to score against on the phone: the parent's own
  /// Family Voice take (children's practice and "Copy the voice"), or a
  /// bundled fluent speaker.
  bool _hasReference(PracticeItem i) =>
      i.referenceAudio != null ||
      ((widget.kind == PracticeKind.phonetic || _child) && _hasFamily(i));

  int get _stars => PracticeRewards.stars(_best.values.map((r) => r.score));

  /// A hands-free session that plays the family voice: decided from the
  /// items alone, so the phone's voice never reads a word while the session
  /// is still checking the microphone.
  bool get _expectHandsFree =>
      _handsFree &&
      !_measure &&
      (widget.kind == PracticeKind.phonetic || _child) &&
      _items.any(_hasReference);

  /// In a hands-free session, words with nothing to score against are
  /// skipped: otherwise the screen falls back to tap-and-speak with the
  /// phone's voice for that one word, then switches back.
  bool get _skipUnrecorded => _expectHandsFree && _acousticAvailable;

  /// The first index from [from] that can run hands-free, or -1.
  int _playableFrom(int from) {
    for (var i = from; i < _items.length; i++) {
      if (_hasReference(_items[i])) return i;
    }
    return -1;
  }

  @override
  void initState() {
    super.initState();
    _checkAcoustic();
    FamilyStyle.instance.load();
    FamilyLineVoice.instance.load();
    if (_selfBaseline) _loadHistory();
    if (_phase == _Phase.prompt) _onItemShown();
  }

  /// When the word is on screen and Amma/Appa recorded it, play their
  /// voice straight away (instead of the phone reading the word).
  void _onItemShown() {
    if (_handsFreeOn) {
      _resetWord();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_paused) _turn();
      });
      return;
    }
    // Hands-free is about to start once the microphone check is back
    // (_checkAcoustic calls this again): playing now would overlap it.
    if (_expectHandsFree && !_acousticAvailable) return;
    if (!ComfortSettings.instance.autoReadAloud.value || _measure) return;
    if (_item.hideTarget || !_hasFamily(_item)) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _playModel();
    });
  }

  Future<void> _checkAcoustic() async {
    if (!_items.any(_hasReference)) return;
    final ok = await _recorder.canRecordWav();
    if (!mounted) return;
    setState(() {
      _acousticAvailable = ok;
      if (_skipUnrecorded && !_hasReference(_items[_index]) && _current == null) {
        final first = _playableFrom(_index);
        if (first >= 0) _index = first;
      }
    });
    // The first word may already be on screen: start hands-free now.
    if (_handsFreeOn && _phase == _Phase.prompt && _current == null && _mic == MicState.idle) {
      _onItemShown();
    }
  }

  @override
  void dispose() {
    _turnToken++;
    _commands.cancel();
    _utter.dispose();
    _autoStop?.cancel();
    _speech.dispose();
    _recorder.dispose();
    _player.dispose();
    _typed.dispose();
    _note.dispose();
    super.dispose();
  }

  // ── Listening & scoring ──────────────────────────────────────────────

  bool get _useAcoustic => _acousticAvailable && _hasReference(_item);

  Future<void> _onMic() async {
    if (_mic == MicState.processing) return;
    if (_mic == MicState.listening) {
      _useAcoustic ? await _stopRecording() : await _speech.stopListening();
      return;
    }
    setState(() {
      _error = null;
      _current = null;
    });
    _useAcoustic ? await _startRecording() : await _listenOnDevice();
  }

  Future<void> _listenOnDevice() async {
    setState(() => _mic = MicState.listening);
    final spoken = await _speech.startListening(language: _item.locale);
    if (!mounted) return;
    if (spoken.isEmpty) {
      debugPrint('[stt] target="${_item.target}" heard nothing '
          '(${_speech.lastFailure.name})');
      setState(() {
        _mic = MicState.idle;
        _error = _speech.failureMessage();
      });
      return;
    }
    _score(spoken, method: 'device');
  }

  Future<void> _startRecording() async {
    final ok = await _recorder.start();
    if (!ok) {
      // Fall back to device recognition for the rest of the session.
      setState(() => _acousticAvailable = false);
      await _listenOnDevice();
      return;
    }
    setState(() => _mic = MicState.listening);
    _autoStop = Timer(
      Duration(seconds: ComfortSettings.instance.listenMaxSeconds.value),
      _stopRecording,
    );
  }

  Future<void> _stopRecording() async {
    _autoStop?.cancel();
    if (_mic != MicState.listening) return;
    setState(() => _mic = MicState.processing);
    final bytes = await _recorder.stop();
    if (!mounted) return;
    if (bytes == null || bytes.length < 8000) {
      setState(() {
        _mic = MicState.idle;
        _error = tr(
          "That was too short to check. Tap the microphone, speak, then tap again.",
          'பதிவு மிகக் குறுகியது. மைக்கைத் தட்டி, பேசி, மீண்டும் தட்டவும்.',
        );
      });
      return;
    }
    try {
      final ref = await _referenceFor(_item);
      final family = ref.family ? ref.takes : null;
      final r = await scoreOnDevice(
          attemptWav: bytes,
          referenceWavs: ref.takes,
          cohortWavs: await _cohortFor(_item),
          extraWavs: ref.extras ?? const []);
      if (!mounted) return;
      if (!r.isOk) {
        setState(() {
          _mic = MicState.idle;
          _error = r.status == ScoreStatus.tooShort
              ? tr("We didn't catch a word. Tap the microphone and say it again.",
                  'வார்த்தை கேட்கவில்லை. மைக்கைத் தட்டி மீண்டும் சொல்லுங்கள்.')
              : tr('That was long or noisy. Tap the microphone and say just the word.',
                  'நீளமாக அல்லது சத்தமாக இருந்தது. மைக்கைத் தட்டி வார்த்தையை மட்டும் சொல்லுங்கள்.');
        });
        return;
      }
      // Practising with a child against Amma/Appa's voice: if it sounds like
      // the parent saying it, let the child have the turn instead of scoring.
      if (_child && family != null && r.sameVoice) {
        setState(() {
          _mic = MicState.idle;
          _error = tr('That sounded like you. Let the little one say it.',
              'அது உங்கள் குரல் போல இருந்தது. குழந்தை சொல்லட்டும்.');
        });
        return;
      }
      _commit(_Result(
        score: r.score!.toDouble(),
        spoken: '',
        method: 'on-device',
        mismatch: r.mismatch,
      ));
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _acousticAvailable = false;
        _mic = MicState.idle;
        _error = tr(
          "Couldn't check that recording. Switched to on-phone listening — please try again.",
          'பதிவைச் சரிபார்க்க முடியவில்லை. தொலைபேசியிலேயே கேட்கிறோம் — மீண்டும் முயலவும்.',
        );
      });
    }
  }

  /// The recording to score against: the parent's own Family Voice take
  /// first, else the bundled one. Throws when the item has neither.
  /// The recordings to score against: the parent's own Family Voice takes
  /// first (both takes), else a sample voice, else the bundled recording.
  /// [family] is true only for the parent's own voice, so the "parent
  /// talking over the child" check never runs against a sample voice.
  /// [extras] are tries the parent marked correct for this word; null when
  /// the reference is not from Family Voice (nothing to save them with).
  Future<({List<List<int>> takes, bool family, List<List<int>>? extras})> _referenceFor(
      PracticeItem item) async {
    if (widget.kind == PracticeKind.phonetic || _child) {
      final refs = await _family.referencesFor(item.voiceKey);
      if (refs.takes.isNotEmpty) {
        return (
          takes: refs.takes,
          family: !refs.sample,
          extras: await _family.extrasFor(item.voiceKey),
        );
      }
    }
    if (item.referenceAudio != null) {
      final asset = (await rootBundle.load(item.referenceAudio!)).buffer.asUint8List();
      return (takes: <List<int>>[asset], family: false, extras: null);
    }
    throw StateError('No reference recording for this item.');
  }

  /// The parent's other recorded words, read once per word and kept for
  /// the session. The scorer compares the attempt with these too.
  final _cohortCache = <String, List<List<int>>>{};
  Future<List<List<List<int>>>> _cohortFor(PracticeItem item) async {
    if (!(widget.kind == PracticeKind.phonetic || _child)) return const [];
    final out = <List<List<int>>>[];
    for (final key in _family.otherReferenceKeys(item.voiceKey)) {
      final takes = _cohortCache[key] ??=
          (await _family.referencesFor(key)).takes;
      if (takes.isNotEmpty) out.add(takes);
    }
    return out;
  }

  /// The model to play: the parent's take, a sample voice, or the bundled one.
  Future<Source?> _modelSource(PracticeItem item) async {
    final m = await _family.modelFor(item.voiceKey);
    if (m != null) {
      return familyModelSource(m);
    }
    final ref = item.referenceAudio;
    return ref != null ? AssetSource(ref.replaceFirst('assets/', '')) : null;
  }

  void _score(String spoken, {required String method}) {
    var best = TextEvaluator.analyze(_item.target, spoken);
    for (final alt in _item.alternates) {
      final a = TextEvaluator.analyze(alt, spoken);
      if (a.similarity > best.similarity) best = a;
    }
    final fromTarget = TextEvaluator.analyze(_item.target, spoken);
    // A hint lowers the credit a little, the way therapists score cued
    // responses — but never below the honest similarity floor.
    final penalty = _item.hideTarget ? [0, 5, 10, 20][_cue] : 0;
    debugPrint('[stt] target="${_item.target}" heard="$spoken" '
        'similarity=${best.similarity.toStringAsFixed(0)} hintPenalty=$penalty');
    _commit(_Result(
      score: (best.similarity - penalty).clamp(0, 100).toDouble(),
      spoken: spoken,
      method: method,
      tricky: best.similarity >= 85
          ? const []
          : fromTarget.mispronouncedLetters.map(displayLetter).toList(),
    ));
  }

  void _commit(_Result r, {bool speak = true, bool persist = true}) {
    HapticFeedback.lightImpact();
    final prev = _best[_index];
    final hints = _item.hideTarget ? _cue : 0;
    _tries.update(_index, (n) => n + 1, ifAbsent: () => 1);
    if (_selfBaseline) {
      final a = SelfBaselineFeedback.attempt(
        itemId: _item.id,
        at: DateTime.now(),
        method: r.method,
        score: r.score,
        transcript: r.spoken,
      );
      if (a != null) {
        _history.add(a);
        _sessionAttempts.add(a);
      }
      _band = SelfBaselineFeedback.bandFor(_item.id, _history);
    }
    setState(() {
      _mic = MicState.idle;
      _current = r;
      _newStar = _child &&
          PracticeRewards.isCorrect(r.score) &&
          (prev == null || !PracticeRewards.isCorrect(prev.score));
      if (prev == null || r.score > prev.score) _best[_index] = r;
      final prevTry = _bestTry[_index];
      if (prevTry == null || r.score > prevTry.score) _bestTry[_index] = r;
      _trickyAll.addAll(r.tricky);
      if (_item.hideTarget) {
        // Hints only build up within an item, so keep the highest.
        _hintsUsed.update(_index, (h) => h > hints ? h : hints,
            ifAbsent: () => hints);
      }
    });
    // Persist each attempt; failures are non-fatal (offline queue in
    // Firestore will retry).
    if (persist) _persistAttempt(r, hints);
    if (_child && r.method == 'on-device') noteChildTry(_item, r.score, r.mismatch);
    final band = ScoreBand.of(r.score);
    if (speak && ComfortSettings.instance.autoReadAloud.value && !_measure) {
      final styled = _selfBaseline && _band != null ? null : _styledPraise(r.score);
      if (styled != null) {
        unawaited(sayFamilyLine(
          styled,
          voice: FamilyLineVoice.instance,
          playAndWait: (wav) => _playAndWait(BytesSource(wav)),
          tts: (t) => _speech.speakText(t),
        ));
      } else {
        _speech.speakText(_selfBaseline && _band != null
            ? SelfBaselineFeedback.messageFor(_band!, LanguageService.currentLanguage).title
            : _praise(band, r.score));
      }
    }
  }

  void _persistAttempt(_Result r, int hints) {
    _persist(() => Locator.userDatabaseService.recordExerciseResult(
          taskId: _item.id,
          accuracy: r.score,
          category: widget.kind.id,
          target: _item.target,
          spoken: r.spoken,
          method: r.method,
          assisted: _assisted,
          hintsUsed: hints,
        ));
  }

  // ── Hands-free turn ──────────────────────────────────────────────────

  void _resetWord() {
    _tryNo = 0;
    _maxTries = HandsFreeRules.maxTries;
    _silences = 0;
    _overlaps = 0;
    _tapped = null;
  }

  bool _turnAlive(int token) =>
      mounted && token == _turnToken && !_paused && _phase == _Phase.prompt;

  /// Speaks the child-facing line [key] (see [FamilyStyle.defaults]).
  Future<void> _say(String key) => _sayLine(_line(key));

  /// Speaks [text] and completes when it has finished: in the parent's own
  /// voice when a clip of exactly this line was made ("Say these in my
  /// voice"), else the phone's voice.
  Future<void> _sayLine(String text) => sayFamilyLine(
        text,
        voice: FamilyLineVoice.instance,
        playAndWait: (wav) => _playAndWait(BytesSource(wav)),
        tts: (t) => _speech.speakTextAndWait(t),
      );

  /// The line for [key]: in a child's session in Tamil, the family's own
  /// wording when the parent made one ("Speaks like the family"); otherwise
  /// the app's usual line.
  String _line(String key) {
    final d = FamilyStyle.defaults[key]!;
    return _child ? FamilyStyle.instance.say(key) : tr(d.english, d.tamil);
  }

  String _lineText(FeedbackLine line) => _line(switch (line) {
        FeedbackLine.great => 'great',
        FeedbackLine.better => 'better',
        FeedbackLine.good => 'good',
        FeedbackLine.listen => 'listen',
        FeedbackLine.tried => 'tried',
      });

  /// Spoken praise after a tapped try in a child's session, in the family's
  /// wording; null (the usual praise) when there is none.
  String? _styledPraise(double score) {
    if (!_child || !FamilyStyle.instance.active) return null;
    if (LanguageService.currentLanguage != Language.tamil) return null;
    return _line(score >= 70 ? 'great' : score >= 45 ? 'good' : 'tried');
  }

  /// Plays the model and completes when it has finished, so the mic never
  /// records the phone's own voice.
  Future<void> _playModelAndWait(ModelMode mode) async {
    final item = _item;
    final source = await _modelSource(item);
    if (mode == ModelMode.firstSound) {
      // The start of the recording itself; the phone's voice reads the
      // first sound only when there is no recording to cut it from.
      final cue = source == null ? null : await _firstSoundSource(item);
      if (cue != null && await _playAndWait(cue)) {
        await Future<void>.delayed(HandsFreeRules.firstSoundPause);
      } else if (item.firstSound.trim().isNotEmpty) {
        await _speech.speakTextAndWait(item.firstSound, language: item.locale);
        await Future<void>.delayed(HandsFreeRules.firstSoundPause);
      }
    }
    if (source != null &&
        await _playAndWait(source, rate: mode == ModelMode.slow ? 0.8 : 1.0)) {
      return;
    }
    await _speech.speakTextAndWait(item.chunks?.join(', ') ?? item.target,
        language: item.locale, rate: mode == ModelMode.slow ? 0.3 : null);
  }

  /// Plays [source] to the end. False if it could not be played.
  Future<bool> _playAndWait(Source source, {double rate = 1.0}) async {
    try {
      await _speech.stopSpeaking();
      await _player.stop();
      await _player.setPlaybackRate(rate);
      final done = _player.onPlayerComplete.first;
      await _player.play(source);
      await done.timeout(const Duration(seconds: 10));
      return true;
    } catch (_) {
      return false;
    } finally {
      try {
        await _player.setPlaybackRate(1.0);
      } catch (_) {}
    }
  }

  /// The first-sound cue cut from the model recording: its first 300 ms of
  /// speech, as a temp file (one per word, made once). Null when there is
  /// no recording or no speech in it.
  final _firstSoundFiles = <String, String>{};
  Future<Source?> _firstSoundSource(PracticeItem item) async {
    final key = item.voiceKey;
    try {
      var path = _firstSoundFiles[key];
      if (path == null) {
        final m = await _family.modelFor(key);
        final asset = m == null ? item.referenceAudio : (m.isAsset ? m.path : null);
        final List<int> bytes = asset != null
            ? (await rootBundle.load(asset)).buffer.asUint8List()
            : await File(m!.path).readAsBytes();
        final cut = firstSpeechWav(bytes, ms: HandsFreeRules.firstSoundMs);
        if (cut == null) return null;
        final dir = await getTemporaryDirectory();
        final f = File('${dir.path}/first_${FamilyVoiceStore.fileNameFor(key)}');
        await f.writeAsBytes(cut, flush: true);
        path = _firstSoundFiles[key] = f.path;
      }
      return DeviceFileSource(path);
    } catch (e) {
      debugPrint('[hf] first sound cue failed: $e');
      return null;
    }
  }

  SessionCommand? _sessionCommand(VoiceCommand? c) => switch (c) {
        VoiceCommand.next => SessionCommand.next,
        VoiceCommand.again => SessionCommand.again,
        VoiceCommand.correct => SessionCommand.correct,
        VoiceCommand.pause => SessionCommand.pause,
        _ => null,
      };

  /// One try: model, listen, score, spoken feedback, the parent's command.
  Future<void> _turn({ModelMode mode = ModelMode.full}) async {
    final token = ++_turnToken;
    _commands.cancel();
    setState(() {
      _current = null;
      _error = null;
      _undoVisible = false;
    });
    try {
      // Check the room before every try. Too loud: say so kindly, wait and
      // check again a few times, then pause. The first reading also sets
      // the floor the mic listens relative to.
      // "We are in a noisy place" (Settings): one reading for the mic floor
      // and the tip, then go on; never wait or pause for quiet.
      final noisyPlace = ComfortSettings.instance.noisyPlace.value;
      final room = await waitForQuiet(
        measure: () async {
          final db = await _utter.measureNoise(d: HandsFreeRules.noiseMeasure);
          if (_gate.floorDb == null) _gate.calibrate(db);
          debugPrint('[hf] room ${db.toStringAsFixed(1)} dBFS');
          if (mounted) setState(() => _noisyRoom = db > -45);
          return noisyPlace ? double.negativeInfinity : db;
        },
        onNoisy: (_) => _speech.speakTextAndWait(tr("It's a bit noisy. Let's wait a moment.",
            'கொஞ்சம் சத்தமா இருக்கு. கொஞ்ச நேரம் காத்திருக்கலாம்.')),
        wait: (d) => Future<void>.delayed(d),
        alive: () => _turnAlive(token),
      );
      if (room == NoiseCheck.paused && _turnAlive(token)) {
        _pause();
        setState(() => _error = tr(
            'It is too noisy to hear your child. Find a quieter spot, then tap Continue.',
            'குழந்தை சொல்வது கேட்கும் அளவுக்கு அமைதி இல்லை. அமைதியான இடத்துக்குச் சென்று, பிறகு தொடரவும்.'));
        return;
      }
      if (room != NoiseCheck.quiet || !_turnAlive(token)) return;
      await _playModelAndWait(mode);
      if (!_turnAlive(token)) return;
      await Future<void>.delayed(HandsFreeRules.micDelay);
      if (!_turnAlive(token)) return;
      setState(() => _mic = MicState.listening);
      final rec = await _utter.recordUtterance();
      debugPrint('[hf] heard ${rec.status.name} ${rec.duration.inMilliseconds}ms');
      if (!_turnAlive(token)) return;

      if (!rec.isOk || rec.wav == null) {
        _silences++;
        setState(() => _mic = MicState.idle);
        if (moveOnAfterSilence(_silences)) {
          await _say('moveOn');
          if (_turnAlive(token)) _next();
        } else if (_turnAlive(token)) {
          _turn(mode: mode); // replay the word; no try used
        }
        return;
      }
      _silences = 0;
      setState(() => _mic = MicState.processing);
      final ref = await _referenceFor(_item);
      final r = await scoreOnDevice(
          attemptWav: rec.wav!,
          referenceWavs: ref.takes,
          cohortWavs: await _cohortFor(_item),
          extraWavs: ref.extras ?? const []);
      debugPrint('[hf] score ${r.status.name} ${r.score} (target-only ${r.absScore}, '
          'other words ${r.cohortSize}, cohort ${r.cohortUsed}) sameVoice=${r.sameVoice}');
      if (!_turnAlive(token)) return;

      if (!r.isOk) {
        // A cough, a click, or crying far longer than the word: never ask
        // for a retry; skip kindly, and end warmly after the second.
        _oddSounds++;
        setState(() => _mic = MicState.idle);
        if (endSessionAfterOddSound(_oddSounds)) {
          await _say('stopToday');
          if (_turnAlive(token)) _finishSession();
        } else {
          await _say('okay');
          if (_turnAlive(token)) _next();
        }
        return;
      }
      // The parent talking over the child: their own voice, or (when the
      // setting is on) a grown-up's pitch against the parent's takes.
      final grownUpPitch = ComfortSettings.instance.pitchCheck.value &&
          looksLikeParent(r.pitch, r.referencePitch, HandsFreeRules.parentPitchFactor);
      if (_child && ref.family && (r.sameVoice || grownUpPitch)) {
        _overlaps++;
        setState(() => _mic = MicState.idle);
        await _say('childSpeak');
        if (!_turnAlive(token)) return;
        _overlaps >= HandsFreeRules.overlapsToMoveOn ? _next() : _turn(mode: mode);
        return;
      }

      _tryNo++;
      final fb = feedbackFor(
        score: r.score!,
        tryNo: _tryNo,
        uncertain: r.uncertain,
        previousBest: _bestTry[_index]?.score.round(),
        maxTries: _maxTries,
      );
      final scored = _Result(
          score: r.score!.toDouble(), spoken: '', method: 'on-device', mismatch: r.mismatch);
      _commit(scored, speak: false);
      final shownAt = DateTime.now();
      await _sayLine(_lineText(fb.line));
      if (!mounted || token != _turnToken) return;

      // The parent's command: spoken, or a tap on one of the buttons.
      // Keywords first; a free sentence ("இன்னொரு தடவ கேளு", "போதும்
      // இன்னைக்கு") is understood at the end of the window.
      final heard = _paused
          ? null
          : await _commands.listen(sessionCommands, understand: understandCommand);
      if (!mounted || token != _turnToken) return;
      final cmd = _tapped ?? _sessionCommand(heard);
      _tapped = null;
      final shownMs = DateTime.now().difference(shownAt).inMilliseconds;
      debugPrint('[hf] command ${heard?.name ?? 'none'} tapped=${cmd?.name} '
          'after ${shownMs}ms available=${_commands.available.value}');
      final step = stepAfterTry(feedback: fb, tryNo: _tryNo, command: cmd, maxTries: _maxTries);
      _maxTries = step.maxTries;
      // Let the child see the result before it is replaced, unless the
      // parent chose what happens next.
      final hold = HandsFreeRules.feedbackHold - DateTime.now().difference(shownAt);
      if (cmd == null && hold > Duration.zero) {
        await Future<void>.delayed(hold);
        if (!mounted || token != _turnToken) return;
      }
      switch (step.step) {
        case TurnStep.pause:
          _pause();
        case TurnStep.nextWord:
          _next();
        case TurnStep.tryAgain:
          _turn(mode: cmd == SessionCommand.again ? ModelMode.full : fb.nextMode);
        case TurnStep.markCorrect:
          await _markCorrect(token, scored, fb,
              attemptWav: ref.extras != null ? rec.wav : null);
      }
    } on UtteranceRecorderException catch (e) {
      if (!mounted || token != _turnToken) return;
      setState(() {
        _mic = MicState.idle;
        _paused = true;
        _error = switch (e.kind) {
          UtteranceErrorKind.permissionDenied => tr(
              'The microphone is blocked. Allow it in the phone settings, then tap Continue.',
              'மைக் அனுமதி இல்லை. போன் செட்டிங்ஸில் அனுமதித்து, பிறகு தொடரவும்.'),
          UtteranceErrorKind.micLost => tr(
              'The microphone stopped. Check the headset, then tap Continue.',
              'மைக் நின்றுவிட்டது. ஹெட்செட்டைப் பார்த்து, பிறகு தொடரவும்.'),
          _ => tr("Couldn't open the microphone. Tap Continue to try again.",
              'மைக்கைத் திறக்க முடியவில்லை. மீண்டும் முயல தொடரவும்.'),
        };
      });
    } catch (_) {
      if (!mounted || token != _turnToken) return;
      setState(() {
        _mic = MicState.idle;
        _paused = true;
        _error = tr("Something went wrong with that try. Tap Continue.",
            'அந்த முயற்சியில் சிக்கல். தொடரவும்.');
      });
    }
  }

  /// The parent said (or tapped) "correct": it counts as 100, with Undo on
  /// offer for a few seconds before it is saved. Once saved, [attemptWav]
  /// is kept as an extra reference for the word. The 100 never becomes the
  /// word's best for "better than before" ([_bestTry]).
  Future<void> _markCorrect(int token, _Result scored, TryFeedback fb,
      {List<int>? attemptWav}) async {
    final kept = _best[_index];
    final override = _Result(score: 100, spoken: '', method: 'parent-marked');
    _undo = Completer<bool>();
    setState(() {
      _best[_index] = override;
      _current = override;
      _undoVisible = true;
    });
    await _say('great');
    final undone = await _undo!.future
        .timeout(HandsFreeRules.undoWindow, onTimeout: () => false);
    _undo = null;
    if (!mounted || token != _turnToken) return;
    setState(() => _undoVisible = false);
    if (!undone) {
      _persistAttempt(override, _item.hideTarget ? _cue : 0);
      if (attemptWav != null) _family.saveExtra(_item.voiceKey, attemptWav);
      _next();
      return;
    }
    setState(() {
      if (kept != null) _best[_index] = kept;
      _current = scored;
    });
    final step = stepAfterTry(feedback: fb, tryNo: _tryNo, command: null, maxTries: _maxTries);
    step.step == TurnStep.nextWord ? _next() : _turn(mode: fb.nextMode);
  }

  void _stopTurn() {
    _turnToken++;
    _commands.cancel();
    _utter.stop();
    _player.stop();
    _speech.stopSpeaking();
  }

  void _pause() {
    _stopTurn();
    if (!mounted) return;
    setState(() {
      _paused = true;
      _mic = MicState.idle;
    });
  }

  void _resume() {
    setState(() {
      _paused = false;
      _error = null;
    });
    _turn();
  }

  /// A command button. Inside the listening window it answers the window;
  /// outside it acts at once.
  void _tap(SessionCommand c) {
    if (_commands.listening.value) {
      _tapped = c;
      _commands.cancel();
      return;
    }
    switch (c) {
      case SessionCommand.pause:
        _pause();
      case SessionCommand.next:
        _stopTurn();
        _next();
      case SessionCommand.again:
        _stopTurn();
        _paused = false;
        _turn();
      case SessionCommand.correct:
        break; // only meaningful right after a try
    }
  }

  void _setHandsFree(bool on) {
    _stopTurn();
    setState(() {
      _handsFree = on;
      _paused = false;
      _mic = MicState.idle;
      _undoVisible = false;
    });
    if (on && _useAcoustic) {
      _resetWord();
      _turn();
    }
  }

  void _finishSession() {
    setState(() => _index = _items.length - 1);
    _next();
  }

  /// Runs a save in the background; a failure never breaks the session.
  static void _persist(Future<Object?> Function() save) {
    try {
      save().catchError((_) => null);
    } catch (_) {/* services not set up (widget tests) */}
  }

  void _submitTyped() {
    final text = _typed.text.trim();
    if (text.isEmpty) return;
    FocusScope.of(context).unfocus();
    _score(text, method: 'typed');
    _typed.clear();
    setState(() => _typing = false);
  }

  String _praise(ScoreBand band, double score) {
    if (score >= 85) return tr('Excellent!', 'மிகச் சிறப்பு!');
    if (score >= 70) return tr('Well done!', 'நன்றாகச் செய்தீர்கள்!');
    if (score >= 45) return tr('Nearly there. Try once more.', 'கிட்டத்தட்ட சரி. மீண்டும் முயலுங்கள்.');
    return tr("Good effort. Let's listen again and try.", 'நல்ல முயற்சி. மீண்டும் கேட்டு முயலுங்கள்.');
  }

  Future<void> _playModel() async {
    final source = await _modelSource(_item);
    if (source != null) {
      try {
        await _speech.stopSpeaking();
        await _player.stop();
        await _player.play(source);
        return;
      } catch (_) {/* fall through to TTS */}
    }
    // Paced phrases: word by word, with a pause after each.
    await _speech.speakText(_item.chunks?.join(', ') ?? _item.target,
        language: _item.locale);
  }

  // ── Navigation ───────────────────────────────────────────────────────

  void _next() {
    _commands.cancel();
    final upcoming = _skipUnrecorded ? _playableFrom(_index + 1) : _index + 1;
    if (upcoming < 0 || upcoming >= _items.length) {
      if (_measure) {
        final language = LanguageService.currentLanguage;
        _clarity = SelfBaselineFeedback.clarity(_sessionAttempts, _items, language);
        _clarityBand = SelfBaselineFeedback.clarityBand(
            ConditionPacks.currentUser?.oralClarityTests ?? const [], _clarity!);
      }
      setState(() => _phase = _Phase.summary);
      // In assisted mode we wait for the helper's note before saving.
      if (!_assisted) _saveSession();
      return;
    }
    setState(() {
      _index = upcoming;
      _current = null;
      _error = null;
      _cue = 0;
      _typing = false;
      _newStar = false;
    });
    _onItemShown();
  }

  void _skip() {
    _next();
  }

  double get _average {
    if (_isAssessment) {
      // Skipped items count as 0 in a placement test.
      final total = _best.values.fold<double>(0, (a, r) => a + r.score);
      return _items.isEmpty ? 0 : total / _items.length;
    }
    if (_best.isEmpty) return 0;
    return _best.values.fold<double>(0, (a, r) => a + r.score) / _best.length;
  }

  SessionRecord? _savedRecord;

  /// The words practised, for the therapist summary: no names or ids.
  List<SummaryItem> _summaryItems() => [
        for (final e in _best.entries)
          (
            target: _items[e.key].target,
            bestScore: e.value.score.round(),
            tries: _tries[e.key] ?? 1,
          ),
      ];

  /// Keeps [s] with the session: in the first save, or added to the
  /// session already saved.
  Future<bool> _saveSummary(SessionSummary s) async {
    _summary = s;
    if (!_saved) {
      await _saveSession();
      return _saved;
    }
    final saved = _savedRecord;
    if (saved == null || _sessionId.isEmpty) return false;
    final note = _note.text.trim();
    try {
      await Locator.userDatabaseService.addSessionSummary(
        _sessionId,
        saved.withSummary(
          summary: s.englishText,
          summaryTamil: s.tamilText,
          note: note.isEmpty ? null : note,
        ),
      );
      return true;
    } catch (e) {
      debugPrint('[summary] save failed: ${e.runtimeType}');
      return false;
    }
  }

  Future<void> _saveSession() async {
    if (_saved || _best.isEmpty) return;
    setState(() => _saving = true);
    try {
      final minutes =
          (DateTime.now().difference(_started).inSeconds / 60).ceil();
      final record = SessionRecord(
        kind: widget.kind.id,
        title: _title,
        itemCount: _best.length,
        averageScore: _average,
        minutes: minutes,
        assisted: _assisted,
        helperName: _assisted ? ComfortSettings.instance.helperName.value : null,
        note: _note.text.trim().isEmpty ? null : _note.text.trim(),
        summary: _summary?.englishText,
        summaryTamil: _summary?.tamilText,
        createdAt: DateTime.now(),
      );
      await Locator.userDatabaseService
          .recordSession(record, id: _sessionId.isEmpty ? null : _sessionId);
      _savedRecord = record;
      if (_isAssessment && _pack.checkUpSetsLevel) {
        await Locator.userDatabaseService.savePreAssessment(
          score: _average,
          recommendedFocus: PracticeCatalog.focusFor(_average),
        );
      }
      if (_measure && _clarity != null) {
        await Locator.userDatabaseService
            .saveClarityTest(ClarityTest.fromResult(_clarity!, DateTime.now()));
      }
      await ComfortSettings.instance.markPlanDone(
          dayKey(DateTime.now()), widget.kind.id,
          uid: Locator.userDatabaseService.currentUser.value?.uid ?? '');
      _saved = true;
    } catch (_) {
      if (mounted) {
        showAphSnack(
          context,
          tr('Could not save this session. Check your internet connection.',
              'இந்த அமர்வைச் சேமிக்க முடியவில்லை.'),
          tone: FeedbackTone.error,
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<bool> _confirmLeave() async {
    if (_phase == _Phase.summary || _best.isEmpty) return true;
    return confirmDialog(
      context,
      title: tr('Stop practising?', 'பயிற்சியை நிறுத்தவா?'),
      message: tr(
        'Answers you already gave are saved.',
        'நீங்கள் ஏற்கனவே சொன்ன பதில்கள் சேமிக்கப்பட்டுள்ளன.',
      ),
      confirm: tr('Stop', 'நிறுத்து'),
      cancel: tr('Keep going', 'தொடரவும்'),
    );
  }

  // ── Build ────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    if (_items.isEmpty) {
      return AphScaffold(
        title: _title,
        children: [
          EmptyState(
            icon: Icons.inbox_rounded,
            title: tr('Nothing to practise here yet', 'இங்கே இன்னும் பயிற்சி இல்லை'),
            message: tr('Try another exercise from the Practice tab.',
                'பயிற்சி தாவலில் வேறு ஒன்றை முயலுங்கள்.'),
          ),
        ],
      );
    }
    return PopScope(
      canPop: _best.isEmpty || (_phase == _Phase.summary && _saved),
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (_phase == _Phase.summary) {
          await _saveSession();
          if (context.mounted) Navigator.of(context).pop();
          return;
        }
        if (await _confirmLeave() && context.mounted) {
          if (_best.isNotEmpty) await _saveSession();
          if (context.mounted) Navigator.of(context).pop();
        }
      },
      child: switch (_phase) {
        _Phase.handoff => _buildHandoff(context),
        _Phase.prompt => _buildPrompt(context),
        _Phase.summary => _buildSummary(context),
      },
    );
  }

  /// Parent / carer mode start screen: one short line for the helper.
  Widget _buildHandoff(BuildContext context) {
    final t = Theme.of(context).textTheme;
    String name;
    try {
      name = Locator.userDatabaseService.currentUser.value?.name ?? '';
    } catch (_) {
      name = '';
    }
    if (!_child) return _buildAdultHandoff(context, name.split(' ').first);
    return AphScaffold(
      title: _title,
      bottom: AphButton(
        key: const ValueKey('session_start'),
        label: tr('Start', 'தொடங்கு'),
        icon: Icons.play_arrow_rounded,
        onPressed: () {
          setState(() => _phase = _Phase.prompt);
          _onItemShown();
        },
      ),
      children: [
        const Gap(AphSpace.xl),
        const Center(
          child: Text('👩‍👧', style: TextStyle(fontSize: 96)),
        ),
        const Gap(AphSpace.lg),
        Text(
          name.isEmpty
              ? tr('Practise together with your child', 'குழந்தையுடன் சேர்ந்து பயிற்சி செய்யுங்கள்')
              : tr('Practise together with $name', '$name உடன் சேர்ந்து பயிற்சி செய்யுங்கள்'),
          style: t.headlineMedium,
          textAlign: TextAlign.center,
        ),
        const Gap(AphSpace.sm),
        Text(
          tr('Say it together, then let your child try. '
                  '${_items.length} items, about ${widget.kind.minutes} minutes.',
              'சேர்ந்து சொல்லுங்கள், பிறகு குழந்தையைச் சொல்ல விடுங்கள். '
                  '${_items.length} கேள்விகள், சுமார் ${widget.kind.minutes} நிமிடம்.'),
          style: t.bodyLarge,
          textAlign: TextAlign.center,
        ),
        const Gap(AphSpace.xs),
        Text(
          tr('${_items.length} pictures · about ${widget.kind.minutes} minutes',
              '${_items.length} படங்கள் · சுமார் ${widget.kind.minutes} நிமிடம்'),
          style: t.bodyMedium,
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  /// Carer mode start screen for an adult: calm, no cartoons.
  Widget _buildAdultHandoff(BuildContext context, String name) {
    final t = Theme.of(context).textTheme;
    final minutes = _pack.minutes(widget.kind);
    return AphScaffold(
      title: _title,
      bottom: AphButton(
        key: const ValueKey('session_start'),
        label: tr('Start', 'தொடங்கு'),
        icon: Icons.play_arrow_rounded,
        onPressed: () {
          setState(() => _phase = _Phase.prompt);
          _onItemShown();
        },
      ),
      children: [
        const Gap(AphSpace.xl),
        const Center(
          child: Icon(Icons.people_alt_rounded,
              size: 88, color: AphColors.primary),
        ),
        const Gap(AphSpace.lg),
        Text(
          name.isEmpty
              ? tr('Practise together with a helper', 'உதவியாளருடன் சேர்ந்து பயிற்சி செய்யுங்கள்')
              : tr('Practise together with $name', '$name உடன் சேர்ந்து பயிற்சி செய்யுங்கள்'),
          style: t.headlineMedium,
          textAlign: TextAlign.center,
        ),
        const Gap(AphSpace.sm),
        Text(
          tr('Helper: say it together first if needed, then give time to try alone. '
                  'No rush — pauses are fine.',
              'உதவியாளர்: தேவைப்பட்டால் முதலில் சேர்ந்து சொல்லுங்கள், பிறகு தனியாகச் சொல்ல நேரம் கொடுங்கள். '
                  'அவசரம் வேண்டாம் — இடைவெளி பரவாயில்லை.'),
          style: t.bodyLarge,
          textAlign: TextAlign.center,
        ),
        const Gap(AphSpace.xs),
        Text(
          tr('${_items.length} items · about $minutes minutes',
              '${_items.length} கேள்விகள் · சுமார் $minutes நிமிடம்'),
          style: t.bodyMedium,
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  Widget _buildPrompt(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final item = _item;
    final instruction = item.instruction ??
        (item.hideTarget
            ? tr('What is this? Say its name.', 'இது என்ன? அதன் பெயரைச் சொல்லுங்கள்.')
            : tr('Listen, then say:', 'கேட்டு, பிறகு சொல்லுங்கள்:'));
    final r = _current;
    final answered = r != null;
    final kid = _assisted && _child; // parent mode: big picture, few words
    final family = _hasFamily(item);
    // The blank sentence is read with the instruction ("Finish the
    // sentence: I drink a cup of …").
    final spokenPrompt = item.hideTarget && item.prompt != null
        ? ' ${item.prompt!.replaceAll('___', '…')}'
        : '';

    return AphScaffold(
      title: _title,
      leading: IconButton(
        tooltip: tr('Close', 'மூடு'),
        icon: const Icon(Icons.close_rounded),
        onPressed: () => Navigator.of(context).maybePop(),
      ),
      actions: [
        if (_useAcoustic && !kid)
          Padding(
            padding: const EdgeInsets.only(right: AphSpace.xs),
            child: Center(
              child: StatusPill(
                label: tr('Voice match', 'குரல் பொருத்தம்'),
                icon: Icons.graphic_eq_rounded,
              ),
            ),
          ),
        if (_useAcoustic && !_measure)
          IconButton(
            key: const ValueKey('hands_free_toggle'),
            tooltip: _handsFree
                ? tr('Hands-free is on. Tap to use buttons only.', 'கைகள் இல்லாமல் இயக்கம் ஆன். பட்டன்கள் மட்டும் பயன்படுத்த தட்டவும்.')
                : tr('Turn on hands-free', 'கைகள் இல்லாமல் இயக்கத்தை ஆன் செய்'),
            isSelected: _handsFree,
            icon: const Icon(Icons.touch_app_rounded),
            selectedIcon: const Icon(Icons.record_voice_over_rounded),
            onPressed: () => _setHandsFree(!_handsFree),
          ),
        if (_child) Center(child: StarCounter(stars: _stars)),
      ],
      bottom: _handsFreeOn
          ? Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!_paused)
                  _MicStrip(
                    state: _mic,
                    onPressed: () {
                      if (_mic == MicState.listening) {
                        _utter.stop();
                      } else if (_mic == MicState.idle) {
                        _turn();
                      }
                    },
                    idleLabel: tr('Tap to hear the word again', 'வார்த்தையை மீண்டும் கேட்க தட்டவும்'),
                    listeningLabel: tr('Listening for your child…', 'குழந்தை சொல்வதைக் கேட்கிறது…'),
                    processingLabel: tr('Checking…', 'சரிபார்க்கிறது…'),
                  ),
                _CommandBar(
                  answered: answered,
                  paused: _paused,
                  onTap: _tap,
                ),
              ],
            )
          : answered
          ? Row(
              children: [
                if (!_isAssessment) ...[
                  Expanded(
                    child: AphButton.secondary(
                      label: tr('Try again', 'மீண்டும்'),
                      icon: Icons.replay_rounded,
                      onPressed: () => setState(() {
                        _current = null;
                        _error = null;
                      }),
                    ),
                  ),
                  const Gap(AphSpace.sm),
                ],
                Expanded(
                  child: AphButton(
                    label: _index == _items.length - 1
                        ? tr('Finish', 'முடி')
                        : tr('Next', 'அடுத்து'),
                    icon: Icons.arrow_forward_rounded,
                    onPressed: _next,
                  ),
                ),
              ],
            )
          : _MicStrip(
              state: _mic,
              onPressed: _onMic,
              idleLabel: tr('Tap and speak', 'தட்டி பேசுங்கள்'),
              listeningLabel: tr('Listening… tap when done', 'கேட்கிறது… முடிந்ததும் தட்டவும்'),
              processingLabel: tr('Checking…', 'சரிபார்க்கிறது…'),
            ),
      children: [
        StepProgress(current: _index + 1, total: _items.length),
        if (_pack.restCue case final rest?) ...[
          const Gap(AphSpace.xs),
          Row(
            key: const ValueKey('rest_cue'),
            children: [
              const Icon(Icons.pan_tool_rounded, size: 18, color: AphColors.warning),
              const Gap(AphSpace.xs),
              Expanded(
                child: Text(rest,
                    style: t.bodyMedium?.copyWith(color: AphColors.warning)),
              ),
            ],
          ),
        ],
        const Gap(AphSpace.lg),
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  kid
                      ? tr('Say it together, then let your child try.',
                          'சேர்ந்து சொல்லுங்கள், பிறகு குழந்தையைச் சொல்ல விடுங்கள்.')
                      : instruction,
                  style: kid
                      ? t.bodyLarge?.copyWith(color: AphColors.inkMuted)
                      : t.titleLarge,
                ),
              ),
            ),
            ReadAloudButton(
              key: ValueKey('ra_${item.id}_$_cue'),
              // A measure never speaks the answer first.
              text: _wordVisible && !family && !_measure
                  ? '$instruction$spokenPrompt ${item.chunks?.join(', ') ?? item.target}'
                  : '$instruction$spokenPrompt',
              language: item.locale,
              compact: true,
              // Family voice plays the word itself (see _onItemShown).
              autoPlay: !(family && _wordVisible) && !_handsFreeOn && !_expectHandsFree,
            ),
          ],
        ),
        const Gap(AphSpace.md),
        _PromptCard(
          item: item,
          wordVisible: _wordVisible,
          cue: _cue,
          onPlay: _playModel,
          familyVoice: family,
          sampleVoice: family && _family.usesSample(item.voiceKey),
          big: kid,
          child: _child,
          noModel: _measure,
        ),
        if (item.hideTarget && !answered && _cue < 3) ...[
          const Gap(AphSpace.sm),
          Align(
            child: AphButton.ghost(
              label: switch (_cue) {
                0 => tr('Give me a hint', 'குறிப்பு வேண்டும்'),
                1 => tr('Show the first sound', 'முதல் ஒலியைக் காட்டு'),
                _ => tr('Show the word', 'சொல்லைக் காட்டு'),
              },
              icon: Icons.lightbulb_outline_rounded,
              onPressed: () {
                setState(() => _cue++);
                if (_cue == 2) {
                  _speech.speakText(item.firstSound, language: item.locale);
                } else if (_cue == 3) {
                  _playModel();
                }
              },
            ),
          ),
        ],
        const Gap(AphSpace.lg),
        if (_handsFreeOn) ...[
          if (_noisyRoom) ...[
            FeedbackBanner(
              tone: FeedbackTone.warning,
              title: tr('It is noisy here', 'இங்கே சத்தமாக இருக்கிறது'),
              message: tr('Hold the phone close to your child, or use a headset with a mic.',
                  'போனை குழந்தைக்கு அருகில் வையுங்கள், அல்லது மைக் உள்ள ஹெட்செட் பயன்படுத்துங்கள்.'),
            ),
            // Quick switch on the spot, same as Settings > "We are in a noisy place".
            ValueListenableBuilder<bool>(
              valueListenable: ComfortSettings.instance.noisyPlace,
              builder: (_, on, _) => SwitchListTile(
                key: const ValueKey('noisy_place_quick'),
                contentPadding: EdgeInsets.zero,
                title: Text(tr('Keep going in the noise', 'சத்தத்திலும் தொடர்')),
                value: on,
                onChanged: (v) => ComfortSettings.instance.noisyPlace.value = v,
              ),
            ),
            const Gap(AphSpace.md),
          ],
          if (_paused) ...[
            FeedbackBanner(
              tone: _error != null ? FeedbackTone.warning : FeedbackTone.info,
              title: tr('Paused', 'நிறுத்தப்பட்டது'),
              message: _error ??
                  tr('Tap Continue when you are both ready.', 'இருவரும் தயாரானதும் தொடரவும்.'),
            ),
            const Gap(AphSpace.md),
            AphButton(
              key: const ValueKey('hands_free_continue'),
              label: tr('Continue', 'தொடரவும்'),
              icon: Icons.play_arrow_rounded,
              onPressed: _resume,
            ),
          ] else ...[
            if (answered) ...[
              if (kid)
                ...[
                  KidRewardCard(
                    key: ValueKey('reward_${item.id}_${identityHashCode(r)}'),
                    correct: PracticeRewards.isCorrect(r.score),
                    newStar: _newStar,
                  ),
                  const Gap(AphSpace.sm),
                  if (ComfortSettings.instance.showTryScore.value)
                    _TryScore(score: r.score, tryNo: _tryNo),
                ]
              else
                _ResultCard(result: r, item: item, praise: _praise(ScoreBand.of(r.score), r.score)),
              if (_child) ?mismatchHintFor(item, r.score, r.mismatch),
              const Gap(AphSpace.md),
            ],
            if (_undoVisible) ...[
              const Gap(AphSpace.sm),
              FeedbackBanner(
                tone: FeedbackTone.success,
                title: tr('Marked correct', 'சரி என்று குறிக்கப்பட்டது'),
                message: tr('Saved in a few seconds.', 'சில விநாடிகளில் சேமிக்கப்படும்.'),
              ),
              Align(
                child: AphButton.ghost(
                  key: const ValueKey('hands_free_undo'),
                  label: tr('Undo', 'திரும்பப் பெறு'),
                  icon: Icons.undo_rounded,
                  onPressed: () {
                    final u = _undo;
                    if (u != null && !u.isCompleted) u.complete(true);
                  },
                ),
              ),
            ],
            const Gap(AphSpace.sm),
            ValueListenableBuilder<bool>(
              valueListenable: _commands.listening,
              builder: (_, open, _) => open
                  ? Text(
                      tr('You can say: next · again · correct · pause',
                          'சொல்லலாம்: அடுத்தது · மறுபடி · கரெக்ட் · நிறுத்து'),
                      textAlign: TextAlign.center,
                      style: t.bodyMedium?.copyWith(color: AphColors.primary),
                    )
                  : const SizedBox.shrink(),
            ),
            ValueListenableBuilder<bool>(
              valueListenable: _commands.available,
              builder: (_, on, _) => on
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.only(top: AphSpace.xs),
                      child: Text(
                        tr('Voice commands are off. Use the buttons below.',
                            'குரல் கட்டளைகள் இயங்கவில்லை. கீழே உள்ள பட்டன்களைப் பயன்படுத்துங்கள்.'),
                        textAlign: TextAlign.center,
                        style: t.bodySmall,
                      ),
                    ),
            ),
          ],
        ] else if (!answered) ...[
          if (_mic == MicState.listening && !_useAcoustic)
            ValueListenableBuilder<String>(
              valueListenable: _speech.partial,
              builder: (_, text, _) => text.isEmpty
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.only(top: AphSpace.sm),
                      child: Text(
                        '“$text”',
                        textAlign: TextAlign.center,
                        style: t.bodyLarge?.copyWith(
                          fontStyle: FontStyle.italic,
                          color: AphColors.inkMuted,
                        ),
                      ),
                    ),
            ),
          if (_error != null) ...[
            const Gap(AphSpace.md),
            FeedbackBanner(
              tone: FeedbackTone.warning,
              title: tr('Let’s try that again', 'மீண்டும் முயலலாம்'),
              message: _error,
            ),
          ],
          const Gap(AphSpace.md),
          if (_typing)
            _TypeAnswer(controller: _typed, onSubmit: _submitTyped)
          else
            Wrap(
              alignment: WrapAlignment.center,
              spacing: AphSpace.sm,
              children: [
                // Kept in parent mode too: phone speech recognition often
                // mishears children, so the parent types what the child said.
                AphButton.ghost(
                  label: tr('Type instead', 'தட்டச்சு செய்'),
                  icon: Icons.keyboard_rounded,
                  onPressed: _mic == MicState.idle
                      ? () => setState(() => _typing = true)
                      : null,
                ),
                AphButton.ghost(
                  label: tr('Skip', 'தவிர்'),
                  icon: Icons.skip_next_rounded,
                  onPressed: _mic == MicState.idle ? _skip : null,
                ),
              ],
            ),
        ] else if (kid)
          KidRewardCard(
            key: ValueKey('reward_${item.id}_${identityHashCode(r)}'),
            correct: PracticeRewards.isCorrect(r.score),
            newStar: _newStar,
          )
        else if (_selfBaseline)
          _SelfBaselineCard(
            key: ValueKey('band_${item.id}_${identityHashCode(r)}'),
            band: _measure ? null : _band,
          )
        else ...[
          if (_newStar && _child) ...[
            Center(child: StarBurst(key: ValueKey('burst_${identityHashCode(r)}'), size: 96)),
            const Gap(AphSpace.sm),
          ],
          _ResultCard(result: r, item: item, praise: _praise(ScoreBand.of(r.score), r.score)),
        ],
        if (answered && _child) ?mismatchHintFor(item, r.score, r.mismatch),
      ],
    );
  }

  Widget _buildSummary(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final avg = _average;
    final band = ScoreBand.of(avg);
    final focus = PracticeCatalog.focusFor(avg);
    final level = StartLevel.fromLegacyFocus(focus) ?? 2;
    final tricky = _trickyAll.take(3).toList();
    final hintsAvg = HintStats.average(_hintsUsed.values);

    return AphScaffold(
      title: tr('Session complete', 'அமர்வு முடிந்தது'),
      showBack: false,
      bottom: AphButton(
        label: tr('Done', 'முடிந்தது'),
        icon: Icons.check_rounded,
        loading: _saving,
        onPressed: () async {
          if (!_saved) await _saveSession();
          if (context.mounted) Navigator.of(context).pop();
        },
      ),
      children: [
        const Gap(AphSpace.md),
        if (_selfBaseline)
          _SelfBaselineCard(
            key: const ValueKey('summary_band'),
            band: _measure
                ? _clarityBand
                : _best.isEmpty
                    ? null
                    : BaselineScoring.summarise(_history, since: _started).band,
            measured: _measure,
          )
        else if (_assisted && _child)
          StarsEarned(stars: _stars)
        else ...[
          Center(child: ScoreRing(score: avg, size: 160)),
          const Gap(AphSpace.md),
          Text(
            band.label,
            textAlign: TextAlign.center,
            style: t.headlineMedium?.copyWith(color: band.color),
          ),
          if (_child) ...[
            const Gap(AphSpace.xs),
            Text(
              _stars == 1
                  ? tr('⭐ 1 star earned', '⭐ 1 நட்சத்திரம் கிடைத்தது')
                  : tr('⭐ $_stars stars earned', '⭐ $_stars நட்சத்திரங்கள் கிடைத்தன'),
              key: const ValueKey('summary_stars'),
              textAlign: TextAlign.center,
              style: t.titleMedium?.copyWith(color: AphColors.accent),
            ),
          ],
        ],
        const Gap(AphSpace.xs),
        Text(
          _best.isEmpty
              ? tr('No answers this time — that’s okay.', 'இந்த முறை பதில்கள் இல்லை — பரவாயில்லை.')
              : _selfBaseline
                  ? tr('You practised ${_best.length} items today. Every attempt helps.',
                      'இன்று ${_best.length} பயிற்சிகள் செய்தீர்கள். ஒவ்வொரு முயற்சியும் உதவும்.')
                  : _child
                  ? tr(
                      '${_best.length} of ${_items.length} answered. Every try counts — well done for practising together!',
                      '${_items.length} இல் ${_best.length} பதில்கள். ஒவ்வொரு முயற்சியும் முக்கியம் — சேர்ந்து பயிற்சி செய்ததற்கு பாராட்டுகள்!',
                    )
                  : tr(
                      '${_best.length} of ${_items.length} answered. Well done — a little practice every day helps.',
                      '${_items.length} இல் ${_best.length} பதில்கள். நன்றாகச் செய்தீர்கள் — தினமும் கொஞ்சம் பயிற்சி உதவும்.',
                    ),
          textAlign: TextAlign.center,
          style: t.bodyLarge,
        ),
        if (hintsAvg != null) ...[
          const Gap(AphSpace.xs),
          Text(
            tr('Hints per word: ${HintStats.format(hintsAvg)} (fewer = more on their own)',
                'ஒரு சொல்லுக்குக் குறிப்புகள்: ${HintStats.format(hintsAvg)} (குறைவு = தானாகச் சொல்கிறது)'),
            key: const ValueKey('summary_hints'),
            textAlign: TextAlign.center,
            style: t.bodyMedium,
          ),
        ],
        if (_isAssessment && !_measure) ...[
          const Gap(AphSpace.lg),
          FeedbackBanner(
            tone: FeedbackTone.info,
            title: tr('Recommended start', 'பரிந்துரைக்கப்பட்ட தொடக்கம்'),
            message: _pack.checkUpAdvice(level),
          ),
        ],
        if (tricky.isNotEmpty &&
            widget.kind != PracticeKind.drill &&
            _pack.offersSoundDrill) ...[
          const Gap(AphSpace.lg),
          ActionTile(
            icon: Icons.track_changes_rounded,
            title: tr('Practise tricky sounds', 'கடினமான ஒலிகளைப் பயிற்சி செய்'),
            subtitle: tricky.join('  ·  '),
            color: AphColors.accent,
            softColor: AphColors.accentSoft,
            onTap: () => Navigator.of(context).pushReplacement(
              MaterialPageRoute(
                builder: (_) => PracticeSessionPage(
                  kind: PracticeKind.drill,
                  items: PracticeCatalog.drill(tricky),
                  pack: widget.pack,
                ),
              ),
            ),
          ),
        ],
        if (_best.isNotEmpty) ...[
          SectionHeader(tr('Your answers', 'உங்கள் பதில்கள்')),
          AphCard(
            padding: const EdgeInsets.symmetric(
              horizontal: AphSpace.md,
              vertical: AphSpace.xs,
            ),
            child: Column(
              children: [
                for (final e in _best.entries) ...[
                  if (e.key != _best.keys.first) const Divider(),
                  Padding(
                    padding:
                        const EdgeInsets.symmetric(vertical: AphSpace.sm),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(_items[e.key].target, style: t.titleMedium),
                        ),
                        if (_selfBaseline)
                          const Icon(Icons.check_circle_rounded,
                              color: AphColors.success, semanticLabel: 'Practised')
                        else
                          ScoreBadge(score: e.value.score),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
        if (_best.isNotEmpty && _sessionId.isNotEmpty)
          VoiceNoteCard(sessionId: _sessionId, sessionTitle: _title),
        if (_best.isNotEmpty)
          TherapistSummaryCard(
            condition: _pack.condition.english,
            exercise: _pack.title(widget.kind),
            items: _summaryItems,
            note: () => _note.text,
            onSave: _saveSummary,
            // In assisted mode the helper log below is the note.
            noteField: _assisted
                ? null
                : AphTextField(
                    key: const ValueKey('summary_note'),
                    controller: _note,
                    label: tr('Anything you noticed? (optional)',
                        'ஏதாவது கவனித்தீர்களா? (விருப்பம்)'),
                    hint: tr('e.g. tired today, liked the animal words',
                        'எ.கா. இன்று சோர்வு, விலங்குச் சொற்கள் பிடித்தன'),
                    maxLines: 3,
                    textInputAction: TextInputAction.done,
                    textCapitalization: TextCapitalization.sentences,
                  ),
          ),
        if (_assisted) ...[
          SectionHeader(
            tr('Helper log', 'உதவியாளர் குறிப்பு'),
            subtitle: tr(
              'Shared with the therapist. What did you notice?',
              'சிகிச்சையாளருடன் பகிரப்படும்.',
            ),
          ),
          AphTextField(
            controller: _note,
            label: tr('Note (optional)', 'குறிப்பு (விருப்பம்)'),
            hint: tr('e.g. tired today, needed hints for food words',
                'எ.கா. இன்று சோர்வு'),
            maxLines: 3,
            textInputAction: TextInputAction.done,
            textCapitalization: TextCapitalization.sentences,
          ),
        ],
      ],
    );
  }
}

class _PromptCard extends StatelessWidget {
  const _PromptCard({
    required this.item,
    required this.wordVisible,
    required this.cue,
    required this.onPlay,
    this.familyVoice = false,
    this.sampleVoice = false,
    this.big = false,
    this.child = true,
    this.noModel = false,
  });

  final PracticeItem item;
  final bool wordVisible;

  /// Measuring: no "Hear it" model.
  final bool noModel;
  final int cue;
  final VoidCallback onPlay;

  /// Amma/Appa recorded this word — the listen button plays them.
  final bool familyVoice;

  /// The family voice is a bundled sample, not the parent's own recording.
  final bool sampleVoice;

  /// Parent mode: bigger picture and word, no gloss.
  final bool big;

  /// Children's wording ("Amma/Appa's voice").
  final bool child;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final long = item.target.length > 14;
    final pictureHeight = big ? 260.0 : 200.0;
    return AphCard(
      padding: const EdgeInsets.all(AphSpace.lg),
      child: Column(
        children: [
          if (item.imagePath != null) ...[
            ClipRRect(
              borderRadius: BorderRadius.circular(AphRadius.md),
              child: Container(
                color: AphColors.surfaceSunken,
                height: 200,
                width: double.infinity,
                padding: const EdgeInsets.all(AphSpace.sm),
                child: Image.asset(
                  item.imagePath!,
                  fit: BoxFit.contain,
                  semanticLabel: wordVisible
                      ? 'Picture of ${item.meaning ?? item.target}'
                      : 'Picture to name',
                  errorBuilder: (_, _, _) => const Icon(
                    Icons.image_not_supported_rounded,
                    size: 64,
                    color: AphColors.inkSubtle,
                  ),
                ),
              ),
            ),
            const Gap(AphSpace.md),
          ],
          if (item.icon != null && item.imagePath == null) ...[
            ClipRRect(
              borderRadius: BorderRadius.circular(AphRadius.md),
              child: Container(
                color: AphColors.surfaceSunken,
                height: 200,
                width: double.infinity,
                alignment: Alignment.center,
                child: Icon(
                  item.icon,
                  size: 132,
                  color: AphColors.inkMuted,
                  semanticLabel: wordVisible
                      ? 'Picture of ${item.meaning ?? item.target}'
                      : 'Picture to name',
                ),
              ),
            ),
            const Gap(AphSpace.md),
          ],
          if (item.prompt != null) ...[
            Text(
              item.prompt!,
              textAlign: TextAlign.center,
              style: t.headlineSmall?.copyWith(color: AphColors.ink),
            ),
            const Gap(AphSpace.sm),
          ],
          if (item.emoji != null) ...[
            ClipRRect(
              borderRadius: BorderRadius.circular(AphRadius.md),
              child: Container(
                color: AphColors.surfaceSunken,
                height: pictureHeight,
                width: double.infinity,
                alignment: Alignment.center,
                child: Semantics(
                  label: wordVisible
                      ? 'Picture of ${item.meaning ?? item.target}'
                      : 'Picture to name',
                  excludeSemantics: true,
                  child: Text(
                    item.emoji!,
                    style: TextStyle(fontSize: big ? 180 : 128, height: 1.1),
                  ),
                ),
              ),
            ),
            const Gap(AphSpace.md),
          ],
          if (wordVisible && item.chunks != null) ...[
            PacedWords(key: ValueKey('paced_${item.id}'), words: item.chunks!),
            if (item.meaning != null) ...[
              const Gap(AphSpace.xs),
              Text(item.meaning!, textAlign: TextAlign.center, style: t.bodyLarge),
            ],
          ] else if (wordVisible) ...[
            Text(
              item.target,
              textAlign: TextAlign.center,
              style: (long
                      ? t.headlineLarge
                      : big
                          ? t.displayLarge
                          : t.displayMedium)
                  ?.copyWith(color: AphColors.ink),
            ),
            if (item.meaning != null && !big) ...[
              const Gap(AphSpace.xs),
              Text(item.meaning!,
                  textAlign: TextAlign.center, style: t.bodyLarge),
            ],
          ] else ...[
            if (cue >= 1 && item.semanticCue != null)
              Text(
                '${tr('Hint', 'குறிப்பு')}: ${item.semanticCue}',
                textAlign: TextAlign.center,
                style: t.titleMedium?.copyWith(color: AphColors.accent),
              ),
            if (cue >= 2) ...[
              const Gap(AphSpace.xs),
              Text(
                '${tr('It starts with', 'இது இப்படித் தொடங்குகிறது')}  ${item.firstSound}…',
                textAlign: TextAlign.center,
                style: t.headlineSmall,
              ),
            ],
          ],
          const Gap(AphSpace.md),
          if (noModel)
            const SizedBox.shrink()
          else if (familyVoice && wordVisible) ...[
            if (sampleVoice)
              const Center(child: SampleVoiceTag())
            else
              StatusPill(
                label: tr('Family voice', 'குடும்பக் குரல்'),
                icon: Icons.favorite_rounded,
                color: AphColors.accent,
                soft: AphColors.accentSoft,
              ),
            const Gap(AphSpace.xs),
            AphButton.secondary(
              key: const ValueKey('play_family_voice'),
              label: sampleVoice
                  ? tr('Hear the word', 'சொல்லைக் கேளுங்கள்')
                  : child
                      ? tr('Amma/Appa’s voice', 'அம்மா/அப்பா குரல்')
                      : tr('Family voice', 'குடும்பக் குரல்'),
              icon: Icons.record_voice_over_rounded,
              onPressed: onPlay,
            ),
          ] else if (item.referenceAudio != null && wordVisible)
            AphButton.secondary(
              label: tr('Hear a speaker', 'பேச்சாளரைக் கேளுங்கள்'),
              icon: Icons.volume_up_rounded,
              onPressed: onPlay,
            )
          else if (wordVisible)
            ReadAloudButton(
              text: item.chunks?.join(', ') ?? item.target,
              language: item.locale,
              label: tr('Hear it', 'கேளுங்கள்'),
            ),
        ],
      ),
    );
  }
}

/// "One word at a time": the phrase as separate words; each lights up in
/// turn with a pause, once, and again on "Show the pace".
class PacedWords extends StatefulWidget {
  const PacedWords({super.key, required this.words});
  final List<String> words;

  /// Time per word (word + pause).
  static const step = Duration(milliseconds: 1100);

  @override
  State<PacedWords> createState() => _PacedWordsState();
}

class _PacedWordsState extends State<PacedWords> {
  Timer? _timer;
  int _at = -1;

  @override
  void initState() {
    super.initState();
    _start();
  }

  void _start() {
    _timer?.cancel();
    setState(() => _at = 0);
    _timer = Timer.periodic(PacedWords.step, (t) {
      if (!mounted) return;
      setState(() => _at++);
      if (_at >= widget.words.length) t.cancel();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      children: [
        Semantics(
          label: widget.words.join(', '),
          excludeSemantics: true,
          child: Wrap(
            alignment: WrapAlignment.center,
            spacing: AphSpace.xs,
            runSpacing: AphSpace.xs,
            children: [
              for (final (i, w) in widget.words.indexed)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  padding: const EdgeInsets.symmetric(
                      horizontal: AphSpace.sm, vertical: AphSpace.xxs),
                  decoration: BoxDecoration(
                    color: i == _at ? AphColors.primarySoft : Colors.transparent,
                    borderRadius: BorderRadius.circular(AphRadius.sm),
                    border: Border.all(
                      color: i == _at ? AphColors.primary : AphColors.border,
                    ),
                  ),
                  child: Text(
                    w,
                    style: t.headlineMedium?.copyWith(
                      color: i == _at ? AphColors.primary : AphColors.ink,
                    ),
                  ),
                ),
            ],
          ),
        ),
        TextButton.icon(
          onPressed: _start,
          icon: const Icon(Icons.replay_rounded),
          label: Text(tr('Show the pace', 'வேகத்தைக் காட்டு')),
        ),
      ],
    );
  }
}

/// Oral-cancer pack feedback: only the progress band, never a number or
/// "wrong". [band] null = no message (the clarity check measures
/// silently, item by item).
class _SelfBaselineCard extends StatelessWidget {
  const _SelfBaselineCard({super.key, required this.band, this.measured = false});
  final ProgressBand? band;

  /// Summary of the monthly clarity check.
  final bool measured;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final b = band;
    final m = b == null
        ? (
            title: measured
                ? tr('Check saved', 'பரிசோதனை சேமிக்கப்பட்டது')
                : tr('Thank you — saved', 'நன்றி — சேமிக்கப்பட்டது'),
            detail: tr('Go on to the next one when you are ready.',
                'தயாரானதும் அடுத்ததுக்குச் செல்லுங்கள்.'),
          )
        : SelfBaselineFeedback.messageFor(b, LanguageService.currentLanguage);
    final (icon, color, soft) = switch (b) {
      ProgressBand.clearer => (Icons.trending_up_rounded, AphColors.success, AphColors.successSoft),
      ProgressBand.harderToday => (Icons.bedtime_rounded, AphColors.info, AphColors.infoSoft),
      ProgressBand.settingStartingPoint => (Icons.flag_rounded, AphColors.primary, AphColors.primarySoft),
      _ => (Icons.check_circle_rounded, AphColors.primary, AphColors.primarySoft),
    };
    return Semantics(
      liveRegion: true,
      child: AphCard(
        color: soft,
        borderColor: color.withValues(alpha: 0.35),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: color, size: 32),
            const Gap(AphSpace.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(m.title, style: t.titleLarge?.copyWith(color: color)),
                  const Gap(AphSpace.xxs),
                  Text(m.detail, style: t.bodyLarge),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Buttons for every spoken command, so a noisy room never blocks practice.
/// The microphone, kept in the fixed bottom bar so it is always on screen:
/// a round button and what it is doing now.
class _MicStrip extends StatelessWidget {
  const _MicStrip({
    required this.state,
    required this.onPressed,
    required this.idleLabel,
    required this.listeningLabel,
    required this.processingLabel,
  });

  final MicState state;
  final VoidCallback? onPressed;
  final String idleLabel;
  final String listeningLabel;
  final String processingLabel;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final listening = state == MicState.listening;
    final busy = state == MicState.processing;
    final label = listening ? listeningLabel : busy ? processingLabel : idleLabel;
    return Padding(
      padding: const EdgeInsets.fromLTRB(AphSpace.md, AphSpace.xs, AphSpace.md, AphSpace.xs),
      child: Row(
        children: [
          SizedBox(
            width: 56,
            height: 56,
            child: busy
                ? const Padding(
                    padding: EdgeInsets.all(14),
                    child: CircularProgressIndicator(strokeWidth: 3),
                  )
                : IconButton.filled(
                    key: const ValueKey('mic_strip'),
                    tooltip: label,
                    style: IconButton.styleFrom(
                      backgroundColor: listening ? AphColors.danger : AphColors.primary,
                      foregroundColor: Colors.white,
                    ),
                    iconSize: 28,
                    icon: Icon(listening ? Icons.stop_rounded : Icons.mic_rounded),
                    onPressed: onPressed,
                  ),
          ),
          const Gap(AphSpace.sm),
          Expanded(
            child: Semantics(
              liveRegion: true,
              child: Text(label, style: t.titleSmall),
            ),
          ),
        ],
      ),
    );
  }
}

/// The score of this try, under the child's star: the number, its band and
/// which try it was, so the parent sees how close each try came.
class _TryScore extends StatelessWidget {
  const _TryScore({required this.score, required this.tryNo});

  final double score;
  final int tryNo;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final band = ScoreBand.of(score);
    return Center(
      child: Container(
        key: const ValueKey('try_score'),
        padding: const EdgeInsets.symmetric(horizontal: AphSpace.md, vertical: AphSpace.xs),
        decoration: BoxDecoration(
          color: band.soft,
          borderRadius: BorderRadius.circular(999),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(band.icon, color: band.color, size: 20),
            const Gap(AphSpace.xs),
            Text('${score.round()} / 100',
                style: t.titleMedium?.copyWith(color: band.color)),
            const Gap(AphSpace.xs),
            Text('· ${band.label}', style: t.bodyMedium?.copyWith(color: band.color)),
            if (tryNo > 0) ...[
              const Gap(AphSpace.xs),
              Text(tr('· try $tryNo', '· முயற்சி $tryNo'), style: t.bodySmall),
            ],
          ],
        ),
      ),
    );
  }
}

class _CommandBar extends StatelessWidget {
  const _CommandBar({required this.answered, required this.paused, required this.onTap});

  final bool answered;
  final bool paused;
  final void Function(SessionCommand) onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(AphSpace.sm, 0, AphSpace.sm, AphSpace.xs),
      child: Row(
        children: [
          _CommandButton(SessionCommand.again, tr('Again', 'மறுபடி'), Icons.replay_rounded,
              enabled: !paused, onTap: onTap),
          _CommandButton(SessionCommand.correct, tr('Correct', 'கரெக்ட்'), Icons.check_rounded,
              enabled: answered && !paused, onTap: onTap),
          _CommandButton(SessionCommand.pause, tr('Pause', 'நிறுத்து'), Icons.pause_rounded,
              enabled: !paused, onTap: onTap),
          _CommandButton(SessionCommand.next, tr('Next', 'அடுத்து'), Icons.skip_next_rounded,
              onTap: onTap),
        ],
      ),
    );
  }
}

/// Icon above a one-line label, so four fit across a phone in Tamil too.
class _CommandButton extends StatelessWidget {
  const _CommandButton(this.command, this.label, this.icon,
      {required this.onTap, this.enabled = true});

  final SessionCommand command;
  final String label;
  final IconData icon;
  final bool enabled;
  final void Function(SessionCommand) onTap;

  @override
  Widget build(BuildContext context) {
    final color = enabled ? AphColors.primary : AphColors.borderStrong;
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 3),
        child: Material(
          color: AphColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AphRadius.md),
            side: BorderSide(color: enabled ? AphColors.borderStrong : AphColors.border),
          ),
          child: InkWell(
            key: ValueKey('cmd_${command.name}'),
            borderRadius: BorderRadius.circular(AphRadius.md),
            onTap: enabled ? () => onTap(command) : null,
            child: Semantics(
              button: true,
              enabled: enabled,
              label: label,
              excludeSemantics: true,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 64),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, color: color, size: 26),
                      const SizedBox(height: 4),
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          label,
                          maxLines: 1,
                          style: Theme.of(context)
                              .textTheme
                              .labelLarge
                              ?.copyWith(color: color, fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({
    required this.result,
    required this.item,
    required this.praise,
  });

  final _Result result;
  final PracticeItem item;
  final String praise;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final band = ScoreBand.of(result.score);
    return Semantics(
      liveRegion: true,
      child: AphCard(
        color: band.soft,
        borderColor: band.color.withValues(alpha: 0.35),
        child: Column(
          children: [
            Row(
              children: [
                ScoreRing(score: result.score, size: 104),
                const Gap(AphSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(band.icon, color: band.color, size: 26),
                          const Gap(AphSpace.xs),
                          Flexible(
                            child: Text(
                              band.label,
                              style: t.headlineSmall
                                  ?.copyWith(color: band.color),
                            ),
                          ),
                        ],
                      ),
                      const Gap(AphSpace.xxs),
                      Text(praise, style: t.bodyLarge),
                    ],
                  ),
                ),
              ],
            ),
            if (result.spoken.isNotEmpty) ...[
              const Gap(AphSpace.md),
              _Line(
                label: tr('We heard', 'நாங்கள் கேட்டது'),
                value: result.spoken,
              ),
            ],
            if (!item.hideTarget || result.score < 70) ...[
              const Gap(AphSpace.xs),
              _Line(label: tr('Target', 'இலக்கு'), value: item.target),
            ],
            if (result.tricky.isNotEmpty) ...[
              const Gap(AphSpace.xs),
              _Line(
                label: tr('Sounds to practise', 'பயிற்சிக்கான ஒலிகள்'),
                value: result.tricky.take(4).join('  ·  '),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(width: 120, child: Text(label, style: t.bodyMedium)),
        Expanded(child: Text(value, style: t.titleMedium)),
      ],
    );
  }
}

class _TypeAnswer extends StatelessWidget {
  const _TypeAnswer({required this.controller, required this.onSubmit});
  final TextEditingController controller;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        AphTextField(
          controller: controller,
          label: tr('Type what you would say', 'நீங்கள் சொல்வதைத் தட்டச்சு செய்யுங்கள்'),
          helper: tr(
            'Tamil or English letters are both fine.',
            'தமிழ் அல்லது ஆங்கில எழுத்துகள் இரண்டும் சரி.',
          ),
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => onSubmit(),
        ),
        const Gap(AphSpace.sm),
        AphButton(
          label: tr('Check', 'சரிபார்'),
          icon: Icons.check_rounded,
          onPressed: onSubmit,
        ),
      ],
    );
  }
}
