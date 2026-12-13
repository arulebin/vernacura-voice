// Where-to-go by voice on the patient app: the intents, their spoken
// phrases (Tamil, English, Tanglish), and pure helpers. The screen side is
// lib/ui/home/voice_nav_button.dart.

import 'package:vernacura/logic/voice_commands.dart' show normaliseCommandText;
import 'package:vernacura/logic/voice_intent.dart';

/// Something the "Say where to go" button can do. None of them sends,
/// deletes, calls or pays: they open a tab or a screen, or speak.
enum NavIntent {
  /// "ழ practice பண்ணணும்": practice items with that letter or word.
  practiseSound,

  /// Today's primary action: start the next exercise of today's plan.
  startPlan,

  videoCall,
  voiceNote,
  familyVoice,

  /// The exercises for this person's condition pack (Practice tab, with
  /// what is recommended for them).
  exercises,
  help,
  readScreen,
  settings,
  today,
  practice,
  progress,
  care,
  me,
}

/// Longer sentences are fine here: the person tapped the button to talk to
/// the app, so this is not room chatter.
const int navMaxWords = 9;

/// The id sent to the online helper for each intent.
String navIntentId(NavIntent i) => switch (i) {
      NavIntent.practiseSound => 'practise_a_letter_or_word',
      NavIntent.startPlan => 'start_todays_practice_now',
      NavIntent.exercises => 'show_exercises_for_my_child_or_family_member',
      NavIntent.videoCall => 'open_video_call_with_therapist_screen',
      NavIntent.voiceNote => 'send_voice_note_to_therapist',
      NavIntent.familyVoice => 'record_family_voice',
      NavIntent.help => 'what_can_i_say_help',
      NavIntent.readScreen => 'read_this_screen_aloud',
      NavIntent.settings => 'open_settings',
      NavIntent.today => 'go_today_tab',
      NavIntent.practice => 'go_practice_tab',
      NavIntent.progress => 'go_progress_tab',
      NavIntent.care => 'go_care_team_tab',
      NavIntent.me => 'go_me_profile_tab',
    };

/// Offline phrases per intent. When a sentence holds phrases of several
/// intents, the one listed first in [NavIntent] wins ("start practice" is
/// [NavIntent.startPlan], not the Practice tab).
const Map<NavIntent, List<String>> navLexicon = {
  NavIntent.practiseSound: [], // found by [practiceTargets]
  NavIntent.startPlan: [
    'start practice',
    'start practising',
    'start practicing',
    'start today',
    "start today's plan",
    'start the plan',
    'begin practice',
    'let us start',
    "let's start",
    'start',
    'பயிற்சி ஆரம்பி',
    'பயிற்சியை ஆரம்பி',
    'பயிற்சி தொடங்கு',
    'பயிற்சியைத் தொடங்கு',
    'ஆரம்பிக்கலாம்',
    'ஆரம்பி',
    'தொடங்கு',
    'தொடங்கலாம்',
    'ஸ்டார்ட்',
    'start pannu',
    'aarambi',
  ],
  NavIntent.exercises: [
    'train my child',
    'help my child',
    'my child',
    'my son',
    'my daughter',
    'for my mother',
    'for my father',
    'for my mom',
    'for my dad',
    'for amma',
    'for appa',
    'exercises',
    'exercise',
    'all exercises',
    'குழந்தைக்கு',
    'குழந்தை',
    'பையனுக்கு',
    'பொண்ணுக்கு',
    'அம்மாவுக்கு',
    'அப்பாவுக்கு',
    'பயிற்சி குடு',
    'பயிற்சி கொடு',
    'பயிற்சிகள்',
    'எக்ஸர்சைஸ்',
    'kuzhandhai',
    'kozhandhai',
  ],
  NavIntent.videoCall: [
    'video call',
    'call the therapist',
    'call therapist',
    'call the doctor',
    'call doctor',
    'call',
    'வீடியோ கால்',
    'வீடியோ அழைப்பு',
    'கால் பண்ணு',
    'கூப்பிடு',
    'அழை',
    'call pannu',
  ],
  NavIntent.voiceNote: [
    'voice note',
    'voice message',
    'send a message',
    'message the therapist',
    'குரல் குறிப்பு',
    'வாய்ஸ் நோட்',
    'வாய்ஸ் மெசேஜ்',
    'மெசேஜ்',
  ],
  NavIntent.familyVoice: [
    'family voice',
    'record voice',
    'record my voice',
    'record',
    'my voice',
    'குடும்பக் குரல்',
    'குடும்ப குரல்',
    'என் குரல்',
    'குரல் பதிவு',
    'ரெக்கார்ட்',
    'பதிவு',
  ],
  NavIntent.help: [
    'help',
    'what can i say',
    'what to say',
    'commands',
    'உதவி',
    'என்ன சொல்லலாம்',
    'என்ன சொல்லணும்',
    'ஹெல்ப்',
  ],
  NavIntent.readScreen: [
    'read this screen',
    'read the screen',
    'read screen',
    'read this',
    'read aloud',
    'read',
    'படி',
    'படிச்சு காட்டு',
    'வாசி',
    'திரையைப் படி',
  ],
  NavIntent.settings: [
    'settings',
    'setting',
    'text size',
    'language',
    'அமைப்புகள்',
    'செட்டிங்ஸ்',
    'செட்டிங்',
    'மொழி',
  ],
  NavIntent.today: [
    'today',
    'home',
    'home page',
    "today's plan",
    'இன்று',
    'இன்னைக்கு',
    'இன்றைய திட்டம்',
    'முகப்பு',
    'ஹோம்',
    'innaiku',
  ],
  NavIntent.practice: [
    'practice',
    'practise',
    'பயிற்சி',
    'பிராக்டிஸ்',
    'ப்ராக்டிஸ்',
    'payirchi',
  ],
  NavIntent.progress: [
    'progress',
    'my progress',
    'how am i doing',
    'report',
    'வளர்ச்சி',
    'முன்னேற்றம்',
    'ப்ராக்ரஸ்',
    'ப்ரோக்ரஸ்',
    'valarchi',
  ],
  NavIntent.care: [
    'care team',
    'therapist',
    'doctor',
    'சிகிச்சை',
    'சிகிச்சையாளர்',
    'டாக்டர்',
    'தெரபிஸ்ட்',
    'மருத்துவர்',
  ],
  NavIntent.me: [
    'me',
    'profile',
    'my profile',
    'account',
    'நான்',
    'என் விவரம்',
    'ப்ரொஃபைல்',
  ],
};

/// The intents as options for [VoiceIntentResolver], in priority order.
final List<IntentOption> navOptions = [
  for (final i in NavIntent.values) IntentOption(navIntentId(i), navLexicon[i]!),
];

NavIntent? _byId(String id) {
  for (final i in NavIntent.values) {
    if (navIntentId(i) == id) return i;
  }
  return null;
}

// Words that say "practise" in a sentence such as "ழ practice பண்ணணும்".
const _practiceWords = [
  'practice', 'practise', 'practising', 'practicing', 'train', 'பயிற்சி',
  'பிராக்டிஸ்', 'ப்ராக்டிஸ்', 'பழகு', 'பழக', 'சொல்லிப்', 'payirchi',
];

final _tamilLetter = RegExp(r'^[஀-௿]+$');
final _tamilBase = RegExp(r'[அ-ஹ]'); // vowels and consonants

/// Tamil words or letters named in a "practise X" sentence ("ழ practice
/// பண்ணணும்" -> ['ழ']). Empty unless the sentence says practise. Single
/// letters come first. The caller keeps only targets that some practice
/// item contains.
List<String> practiceTargets(String heard) {
  final text = normaliseCommandText(heard);
  if (text.isEmpty) return const [];
  final words = text.split(' ');
  bool isPracticeWord(String w) => _practiceWords.any(w.startsWith);
  if (!words.any(isPracticeWord)) return const [];
  final letters = <String>[];
  final others = <String>[];
  for (final w in words) {
    if (isPracticeWord(w) || !_tamilLetter.hasMatch(w)) continue;
    final bases = _tamilBase.allMatches(w).length;
    if (bases == 1) {
      // One letter, maybe with a vowel sign or pulli ("ழ", "ழ்", "ழா").
      letters.add(w.replaceAll('்', ''));
    } else if (bases > 1) {
      others.add(w);
    }
  }
  return [...letters, ...others];
}

/// The intent for [heard]: a "practise X" sentence first, then keywords
/// (first listed intent wins), then the online helper when it is set up.
/// Null when nothing fits.
Future<NavIntent?> understandNavigation(
  String heard, {
  VoiceIntentResolver? resolver,
}) async {
  if (heard.trim().isEmpty) return null;
  final hasLetter = practiceTargets(heard)
      .any((t) => _tamilBase.allMatches(t).length == 1);
  if (hasLetter) return NavIntent.practiseSound;
  final intent = await (resolver ?? voiceIntents).understand(
    heard,
    navOptions,
    maxKeywordWords: navMaxWords,
    preferFirst: true,
  );
  if (intent == null) return null;
  return _byId(intent.id);
}

/// One line of the "What can I say?" list.
typedef VoicePhrase = ({String english, String tamil});

/// What can be said on the patient screens (shown in the help sheet and
/// read by "help").
const List<({String place, String placeTamil, List<VoicePhrase> phrases})>
    voicePhraseGuide = [
  (
    place: 'Anywhere (tap "Say where to go")',
    placeTamil: 'எங்கும் ("எங்கே போகணும்னு சொல்லுங்க" தட்டி)',
    phrases: [
      (english: 'Today / Practice / Progress / Care team / Me', tamil: 'இன்று / பயிற்சி / வளர்ச்சி / சிகிச்சை / நான்'),
      (english: "Start practice (today's plan)", tamil: 'பயிற்சி ஆரம்பி'),
      (english: 'Train my child / exercises', tamil: 'குழந்தைக்கு பயிற்சி குடு'),
      (english: 'Practise ழ (a letter or word)', tamil: 'ழ பயிற்சி பண்ணணும்'),
      (english: 'Family voice / record voice', tamil: 'குடும்பக் குரல் / குரல் பதிவு'),
      (english: 'Video call the therapist (opens the screen)', tamil: 'டாக்டருக்கு வீடியோ கால்'),
      (english: 'Voice note to the therapist', tamil: 'தெரபிஸ்டுக்கு வாய்ஸ் நோட்'),
      (english: 'Settings', tamil: 'செட்டிங்ஸ்'),
      (english: 'Read this screen', tamil: 'படிச்சு காட்டு'),
      (english: 'What can I say?', tamil: 'என்ன சொல்லலாம்?'),
    ],
  ),
  (
    place: 'During practice (after each try)',
    placeTamil: 'பயிற்சியின் போது (ஒவ்வொரு முயற்சிக்கும் பின்)',
    phrases: [
      (english: 'Next / skip', tamil: 'அடுத்தது / அடுத்ததுக்கு போ'),
      (english: 'Again / once more', tamil: 'மறுபடி / இன்னொரு தடவ கேளு'),
      (english: 'Correct (keeps this try as a good example)', tamil: 'கரெக்ட்'),
      (english: 'Stop / enough for today', tamil: 'நிறுத்து / இன்னைக்கு போதும்'),
    ],
  ),
  (
    place: 'When the app asks a question',
    placeTamil: 'ஆப் கேள்வி கேட்கும்போது',
    phrases: [
      (english: 'Yes / ok', tamil: 'ஆமா / சரி'),
      (english: 'No', tamil: 'இல்ல / வேண்டாம்'),
    ],
  ),
  (
    place: 'Sign in',
    placeTamil: 'உள்நுழைவு',
    phrases: [
      (english: 'Say your mobile number digits (never the password)', tamil: 'மொபைல் எண்ணைச் சொல்லுங்கள் (கடவுச்சொல் வேண்டாம்)'),
    ],
  ),
];
