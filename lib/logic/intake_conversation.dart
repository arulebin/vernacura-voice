import 'dart:convert';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:vernacura/data/intake/intake_questions.dart';
import 'package:vernacura/logic/claude_client.dart';
import 'package:vernacura/logic/family_style.dart' show scrubPhrase, tamilShare;
import 'package:vernacura/logic/intake_engine.dart';

// The spoken intake: a kind helper asks the questionnaire as a conversation.
//
// The online helper only (a) says the next line and (b) proposes answers as
// question id -> option value. Every proposal is checked here against the
// questionnaire before it counts, and the deterministic [IntakeEngine] still
// decides the pack, level, focus and red flags. Pure Dart: no widgets.

/// One line of the conversation.
class IntakeTurn {
  const IntakeTurn({required this.fromHelper, required this.text});
  final bool fromHelper;
  final String text;
}

/// One proposed answer that passed the checks.
class IntakeProposal {
  const IntakeProposal(this.id, this.value, {required this.high});
  final String id;
  final String value;

  /// "high" confidence. Low ones are only suggestions for the buttons.
  final bool high;

  @override
  String toString() => '$id=$value${high ? '' : '?'}';
}

/// The helper's reply after the checks.
class IntakeReply {
  const IntakeReply({
    required this.say,
    required this.proposals,
    required this.askId,
    required this.confirm,
    required this.done,
  });

  final String say;

  /// Valid proposals, in questionnaire order.
  final List<IntakeProposal> proposals;

  /// The visible question the helper is asking now, or null.
  final String? askId;
  final bool confirm;
  final bool done;

  List<IntakeProposal> get sure => [for (final p in proposals) if (p.high) p];
  List<IntakeProposal> get unsure => [for (final p in proposals) if (!p.high) p];
}

/// Upper limit on one helper line (characters).
const maxSayLength = 320;

/// How many recent turns go with each request.
const historyTurns = 6;

/// After this many helper turns the app finishes with the buttons.
const maxHelperTurns = 30;

const intakeConversationSystemPrompt = '''
You are the Vernacura helper: a kind, patient speech-therapy helper (not a doctor) who asks a family the first questions about a person's speech, by voice. You talk with a parent about their child, a family member about an adult, or an adult about themself.

How you talk:
- Use the session language. Tamil: everyday spoken Tamil in Tamil script, the way a warm relative talks (common English words like "school" are fine written in Tamil script). English: simple, plain English.
- Short sentences. One question at a time. At most 2 or 3 sentences per turn, under 250 characters. No jargon: say "first words", not "expressive language".
- Start with open questions and take several answers from one reply; then ask only what is still missing.
- Before moving on, reflect back what you understood in plain words and ask "did I get that right?" (set confirm to true and list those answers in proposed).
- Acknowledge feelings briefly ("That sounds hard. You are doing the right thing by starting.").
- When a question may feel odd or sensitive (hearing, losing words, coughing while eating, sudden changes), say briefly why you ask.
- "I don't know" is a fine answer: use the value "unsure" when the question has it.
- Never give a diagnosis, never name or guess a condition, never give medical advice, never mention scores, levels or results. If asked a medical question, say kindly that a doctor or speech therapist can answer that, and continue.
- Refer to the person as "your child" or "you". Never use or ask for names or phone numbers.

What you return (JSON only):
- say: your next line, in the session language.
- proposed: answers you understood from what the family said, as question id and option value, taken ONLY from questions_now. Use confidence "high" only when the family clearly said it; use "low" when you are guessing or it is ambiguous. Information from earlier turns can be proposed once its question appears in questions_now. Do not repeat answers already in answers_so_far unless the family corrected one.
- ask_id: the id of the question your line asks now, or "" if none.
- confirm: true when your line reflects back the proposed answers and asks if that is right.
- done: true only when every question in questions_now has an answer.
''';

/// Structured-output schema for one turn.
Map<String, dynamic> intakeTurnSchema() => {
      'type': 'object',
      'properties': {
        'say': {'type': 'string'},
        'proposed': {
          'type': 'array',
          'items': {
            'type': 'object',
            'properties': {
              'id': {'type': 'string'},
              'value': {'type': 'string'},
              'confidence': {
                'type': 'string',
                'enum': ['high', 'low'],
              },
            },
            'required': ['id', 'value', 'confidence'],
            'additionalProperties': false,
          },
        },
        'ask_id': {'type': 'string'},
        'confirm': {'type': 'boolean'},
        'done': {'type': 'boolean'},
      },
      'required': ['say', 'proposed', 'ask_id', 'confirm', 'done'],
      'additionalProperties': false,
    };

/// Removes emails, phone numbers and the person's name (-> "your child").
String scrubReply(String text, {String name = ''}) {
  var s = scrubPhrase(text);
  final n = name.trim();
  if (n.length >= 2) {
    s = s.replaceAll(RegExp(RegExp.escape(n), caseSensitive: false), 'your child');
  }
  return s;
}

/// Answer keys that are never sent (hidden inputs other than the age).
const _neverSent = {'name'};

/// The user message for one turn: language, the questions visible now with
/// their options, the answers so far, the last [historyTurns] turns and the
/// family's latest reply. No names, phone numbers or ids.
String buildIntakeTurnRequest({
  required Answers answers,
  required bool tamil,
  required List<IntakeTurn> history,
  required String reply,
  String name = '',
  String? note,
}) {
  final visible = IntakeEngine.visible(answers);
  final age = int.tryParse(answers['age'] ?? '');
  final data = <String, dynamic>{
    'language': tamil ? 'Tamil' : 'English',
    if (age != null && age > 0) 'age_years': age,
    'questions_now': [
      for (final q in visible)
        {
          'id': q.id,
          'question': q.prompt.en,
          if (tamil) 'question_ta': q.prompt.ta,
          'options': [
            for (final o in q.options) {'value': o.value, 'label': o.label.en},
          ],
          'answer': answers[q.id],
        },
    ],
    'answers_so_far': {
      for (final e in answers.entries)
        if (!_neverSent.contains(e.key) && e.key != 'age') e.key: e.value,
    },
    'still_to_ask': [
      for (final q in visible)
        if (!answers.containsKey(q.id)) q.id,
    ],
    'recent_turns': [
      for (final t in history.length > historyTurns
          ? history.sublist(history.length - historyTurns)
          : history)
        {
          'speaker': t.fromHelper ? 'helper' : 'family',
          'text': t.fromHelper ? t.text : scrubReply(t.text, name: name),
        },
    ],
    'family_reply': scrubReply(reply, name: name),
    if (note != null) 'note': note,
  };
  return const JsonEncoder.withIndent(' ').convert(data);
}

const _clinical = [
  'diagnos', 'disorder', 'autis', 'apraxia', 'dysarthria', 'aphasia',
  'medicine', 'medication', 'tablet', 'score', 'ஆட்டிசம்', 'மருந்து', 'மாத்திரை',
];

/// Checks the helper's raw answer against the questionnaire. Null rejects
/// the whole reply (the app then finishes with the buttons).
///
/// A proposal counts only if the id is a questionnaire question, the value
/// is one of its options, and the question is visible given the answers so
/// far (including the proposals before it in the same reply).
IntakeReply? validateIntakeReply(
  Map<String, dynamic> raw, {
  required Answers answers,
  required bool tamil,
}) {
  final sayRaw = raw['say'];
  if (sayRaw is! String) return null;
  final say = sayRaw.trim().replaceAll(RegExp(r'\s*\n\s*'), ' ');
  if (say.isEmpty || say.length > maxSayLength) return null;
  final share = tamilShare(say);
  if (tamil ? share < 0.5 : share > 0.2) return null;
  final lower = say.toLowerCase();
  if (_clinical.any(lower.contains)) return null;

  final list = raw['proposed'];
  if (list is! List) return null;
  final byId = <String, IntakeProposal>{};
  for (final p in list) {
    if (p is! Map) continue;
    final id = p['id'], value = p['value'], conf = p['confidence'];
    if (id is! String || value is! String) continue;
    final q = IntakeQuestionnaire.byId(id);
    if (q == null || q.option(value) == null) continue;
    byId[id] = IntakeProposal(id, value, high: conf == 'high');
  }
  // Questionnaire order, so an answer that opens a branch comes first.
  final scratch = Map<String, String>.of(answers);
  final proposals = <IntakeProposal>[];
  for (final q in IntakeQuestionnaire.questions) {
    final p = byId[q.id];
    if (p == null || !q.visible(scratch)) continue;
    if (scratch[q.id] == p.value) continue; // already known
    proposals.add(p);
    if (p.high) scratch[q.id] = p.value;
  }

  final ask = raw['ask_id'];
  String? askId;
  if (ask is String && ask.isNotEmpty) {
    final q = IntakeQuestionnaire.byId(ask);
    if (q != null && q.visible(scratch)) askId = ask;
  }
  return IntakeReply(
    say: say,
    proposals: proposals,
    askId: askId,
    confirm: raw['confirm'] == true,
    done: raw['done'] == true,
  );
}

/// Red flags that put practice on hold (emergency or doctor first) for the
/// answers so far. `stroke_followup` fires on a missing follow-up answer, so
/// it only counts once that question has been answered.
List<String> holdFlagsSoFar(Answers answers) {
  final r = IntakeEngine.evaluate(answers);
  return [
    for (final id in r.redFlags)
      if (RedFlag.byId(id)?.level != RedFlagLevel.referral &&
          (id != 'stroke_followup' || answers.containsKey('a_followup')))
        id,
  ];
}

/// The fixed first line (no network needed): who the helper is, that it is
/// not a doctor, and an open question.
String openingLine(Answers answers, {required bool tamil}) {
  String t(String en, String ta) => tamil ? ta : en;
  final hello = t(
    "Vanakkam! I'm the Vernacura helper, not a doctor. I'll ask a few questions, about 5 minutes. There are no wrong answers, and 'I don't know' is fine.",
    'வணக்கம்! நான் Vernacura உதவியாளர், டாக்டர் இல்லை. சில கேள்விகள் கேட்பேன், சுமார் 5 நிமிடம். தவறான பதில் எதுவும் இல்லை; "தெரியலை" என்றும் சொல்லலாம்.',
  );
  final open = switch (answers['who']) {
    'child' => t('Tell me a little about how your child talks now.',
        'உங்க குழந்தை இப்போ எப்படிப் பேசுறாங்கன்னு கொஞ்சம் சொல்லுங்க.'),
    'adult' => t('Tell me a little about the speech difficulty and what led to it.',
        'பேச்சுச் சிரமம் பற்றியும், அது எதனால் வந்ததுன்னும் கொஞ்சம் சொல்லுங்க.'),
    'self' => t('Tell me a little about how your speech is now and what happened.',
        'இப்போ உங்க பேச்சு எப்படி இருக்கு, என்ன நடந்ததுன்னு கொஞ்சம் சொல்லுங்க.'),
    _ => t('Who are these questions for: your child, an adult in your family, or yourself?',
        'இந்தக் கேள்விகள் யாருக்காக: உங்க குழந்தைக்கா, குடும்பத்தில் ஒரு பெரியவருக்கா, இல்லை உங்களுக்கேவா?'),
  };
  return '$hello $open';
}

/// What the screen should do after a turn.
enum IntakeStep {
  /// Show the helper's line and wait for the family.
  talk,

  /// Show the line with Yes / No for the answers in [IntakeConversation.pending].
  confirm,

  /// Every visible question is answered: show the read-back.
  readBack,

  /// An emergency / doctor-first answer: stop and show the app's own
  /// safety message.
  safetyStop,

  /// Something failed: continue with the tap questionnaire.
  fallback,
}

/// The conversation state: answers, pending confirmations and history.
class IntakeConversation {
  IntakeConversation({
    required this.client,
    required Answers initial,
    required this.tamil,
    this.name = '',
  }) : answers = Map<String, String>.of(initial) {
    final first = openingLine(answers, tamil: tamil);
    history.add(IntakeTurn(fromHelper: true, text: first));
    lastSay = first;
    _setAsk(null);
  }

  final ClaudeClient client;
  final bool tamil;

  /// Only used to remove the name from the family's replies.
  final String name;

  Answers answers;
  final history = <IntakeTurn>[];

  /// Proposed answers waiting for Yes / No.
  List<IntakeProposal> pending = const [];

  /// Low-confidence guesses: highlighted on the buttons, never applied.
  Map<String, String> suggested = const {};

  /// The question whose buttons are shown.
  String? askId;
  String lastSay = '';
  IntakeStep step = IntakeStep.talk;
  List<String> holdFlags = const [];
  int _helperTurns = 0;

  IntakeQuestion? get askQuestion =>
      askId == null ? null : IntakeQuestionnaire.byId(askId!);

  void _setAsk(String? wanted) {
    final visible = IntakeEngine.visible(answers);
    bool open(String id) =>
        visible.any((q) => q.id == id) && !answers.containsKey(id);
    if (wanted != null && open(wanted)) {
      askId = wanted;
      return;
    }
    for (final s in suggested.keys) {
      if (open(s)) {
        askId = s;
        return;
      }
    }
    askId = null;
    for (final q in visible) {
      if (!answers.containsKey(q.id)) {
        askId = q.id;
        return;
      }
    }
  }

  void _apply(Iterable<IntakeProposal> ps) {
    var a = Map<String, String>.of(answers);
    for (final p in ps) {
      a[p.id] = p.value;
    }
    answers = IntakeEngine.prune(a);
  }

  /// After answers change: safety first, then the read-back when complete.
  bool _afterApply() {
    holdFlags = holdFlagsSoFar(answers);
    if (holdFlags.isNotEmpty) {
      step = IntakeStep.safetyStop;
      return true;
    }
    if (IntakeEngine.isComplete(answers)) {
      step = IntakeStep.readBack;
      return true;
    }
    return false;
  }

  /// The family said or typed [text]. Sends a turn and returns the next step.
  Future<IntakeStep> reply(String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return step;
    String? note;
    if (step == IntakeStep.confirm) {
      note = 'The family answered your check with words instead of yes/no; '
          'your last proposed answers were not saved.';
      pending = const [];
    }
    history.add(IntakeTurn(fromHelper: false, text: clean));
    return _turn(clean, note: note);
  }

  /// Yes / No to the pending answers.
  Future<IntakeStep> confirm(bool yes) async {
    final ps = pending;
    pending = const [];
    final said = yes
        ? (tamil ? 'ஆமா, சரி.' : 'Yes, that is right.')
        : (tamil ? 'இல்ல, அது சரியில்லை.' : 'No, that is not right.');
    history.add(IntakeTurn(fromHelper: false, text: said));
    if (yes) {
      _apply(ps);
      if (_afterApply()) return step;
    }
    return _turn(said,
        note: yes
            ? 'The family confirmed; those answers are saved.'
            : 'The family said that was not right; nothing was saved. Ask again simply.');
  }

  /// A tapped option button: saved at once (a tap is explicit).
  Future<IntakeStep> tap(String id, String value) async {
    final q = IntakeQuestionnaire.byId(id);
    final o = q?.option(value);
    if (q == null || o == null) return step;
    pending = const [];
    _apply([IntakeProposal(id, value, high: true)]);
    final said = tamil ? o.label.ta : o.label.en;
    history.add(IntakeTurn(fromHelper: false, text: said));
    if (_afterApply()) return step;
    return _turn(said, note: 'The family tapped "${o.label.en}" for $id; it is saved.');
  }

  Future<IntakeStep> _turn(String text, {String? note}) async {
    if (_helperTurns >= maxHelperTurns) return step = IntakeStep.fallback;
    final json = await client.json(
      system: intakeConversationSystemPrompt,
      user: buildIntakeTurnRequest(
        answers: answers,
        tamil: tamil,
        history: history,
        reply: text,
        name: name,
        note: note,
      ),
      schema: intakeTurnSchema(),
    );
    if (json == null) return step = IntakeStep.fallback;
    final r = validateIntakeReply(json, answers: answers, tamil: tamil);
    if (r == null) {
      debugPrint('[intake-talk] reply rejected by checks');
      return step = IntakeStep.fallback;
    }
    _helperTurns++;
    lastReply = r;
    lastSay = r.say;
    history.add(IntakeTurn(fromHelper: true, text: r.say));
    if (r.confirm && r.proposals.isNotEmpty) {
      // The line reads these back and asks "did I get that right?": a Yes
      // confirms all of them, guesses included.
      suggested = const {};
      pending = r.proposals;
      _setAsk(r.askId);
      return step = IntakeStep.confirm;
    }
    suggested = {for (final p in r.unsure) p.id: p.value};
    _apply(r.sure);
    if (_afterApply()) return step;
    _setAsk(r.askId);
    return step = IntakeStep.talk;
  }

  /// The last validated reply (for logs and tests).
  IntakeReply? lastReply;
}
