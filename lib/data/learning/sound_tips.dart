// TO BE REVIEWED BY A SPEECH THERAPIST before wider use.
//
// Fixed, hand-written tips for parents on common hard Tamil sounds: where
// the tongue or lips go, and a small game to make it fun. Written for the
// app, not generated. They are practice ideas for home, not a diagnosis or
// a treatment plan; any change should go through a speech therapist.

import 'package:vernacura/logic/language_service.dart';

class SoundTip {
  const SoundTip(this.letter, this.en, this.ta);

  /// The base letter (consonant without a vowel sign).
  final String letter;
  final String en;
  final String ta;

  /// The tip in the app language.
  String get text => tr(en, ta);
}

abstract final class SoundTips {
  static const Map<String, SoundTip> table = {
    'ழ': SoundTip(
      'ழ',
      'Curl the tongue tip up and back without touching the roof of the mouth, '
          'then say "zha" softly. Game: "the tongue goes to sleep at the back!"',
      'நாக்கின் நுனியைப் பின்னோக்கி மடித்து, மேலண்ணத்தைத் தொடாமல் மெதுவாக "ழ" '
          'சொல்லுங்கள். விளையாட்டு: "நாக்கு பின்னால் தூங்கப் போகிறது!"',
    ),
    'ள': SoundTip(
      'ள',
      'Curl the tongue tip back and touch the roof of the mouth, further back '
          'than for ல. Game: "the tongue knocks on the back door."',
      'நாக்கின் நுனியைப் பின்னோக்கி மடித்து, ல-வை விடப் பின்னால் மேலண்ணத்தைத் '
          'தொடுங்கள். விளையாட்டு: "நாக்கு பின் கதவைத் தட்டுகிறது!"',
    ),
    'ல': SoundTip(
      'ல',
      'Put the tongue tip just behind the top teeth and let the sound flow '
          'around it. Sing "la la la" together like a song.',
      'நாக்கின் நுனியை மேல் பற்களுக்குச் சற்றுப் பின்னால் வைத்து, "லா லா லா" என்று '
          'பாட்டுப் போலச் சேர்ந்து சொல்லுங்கள்.',
    ),
    'ர': SoundTip(
      'ர',
      'One light, quick tap of the tongue tip behind the top teeth. Game: play '
          'a little drum, "ra ra ra".',
      'நாக்கின் நுனியால் மேல் பற்களுக்குப் பின்னால் லேசாக ஒரு முறை தட்டுங்கள். '
          'விளையாட்டு: சிறு மேளம் போல "ர ர ர".',
    ),
    'ற': SoundTip(
      'ற',
      'A stronger tap than ர, a little further back. Game: start a motorbike '
          'together, "rrr".',
      'ர-வை விடச் சற்றுப் பின்னால், அழுத்தமாகத் தட்டுங்கள். விளையாட்டு: மோட்டார் '
          'பைக் கிளம்புவது போல "ற்ற்ற்".',
    ),
    'ண': SoundTip(
      'ண',
      'Curl the tongue tip back to the roof of the mouth and hum through the '
          'nose. Touch the nose together and feel it buzz.',
      'நாக்கின் நுனியைப் பின்னோக்கி மடித்து மேலண்ணத்தைத் தொட்டு, மூக்கு வழியாக '
          '"ண்ண்" என்று ஒலியுங்கள். மூக்கைத் தொட்டால் அதிர்வது தெரியும்.',
    ),
    'ன': SoundTip(
      'ன',
      'Tongue tip just behind the top teeth, hum "nnn" through the nose. Feel '
          'the buzz on the nose together.',
      'நாக்கின் நுனியை மேல் பற்களுக்குப் பின்னால் வைத்து, மூக்கு வழியாக "ன்ன்ன்" '
          'என்று ஒலியுங்கள். மூக்கின் அதிர்வைச் சேர்ந்து உணருங்கள்.',
    ),
    'ந': SoundTip(
      'ந',
      'Tongue tip touches the back of the top teeth, then say "na". Saying it '
          'in front of a mirror helps the child see the tongue.',
      'நாக்கின் நுனி மேல் பற்களின் பின்புறத்தைத் தொட, "ந" என்று சொல்லுங்கள். '
          'கண்ணாடி முன் சொன்னால் நாக்கைப் பார்க்க எளிது.',
    ),
    'ட': SoundTip(
      'ட',
      'Curl the tongue tip back, touch the roof of the mouth and let go with a '
          'pop. Game: be a clock, "tak tak".',
      'நாக்கின் நுனியைப் பின்னோக்கி மடித்து மேலண்ணத்தில் தொட்டு விடுங்கள். '
          'விளையாட்டு: கடிகாரம் போல "டக் டக்".',
    ),
    'த': SoundTip(
      'த',
      'Keep the tongue flat (not curled), tip on the back of the top teeth, '
          'then let go softly: "tha".',
      'நாக்கை மடிக்காமல், நுனியை மேல் பற்களின் பின்புறம் வைத்து மெதுவாக "த" '
          'சொல்லுங்கள்.',
    ),
    'ச': SoundTip(
      'ச',
      'Lift the middle of the tongue towards the roof of the mouth and say '
          '"sa". Game: be a snake, "sss".',
      'நாக்கின் நடுப்பகுதியை மேலண்ணத்தை நோக்கி உயர்த்தி "ச" சொல்லுங்கள். '
          'விளையாட்டு: பாம்பு போல "ஸ்ஸ்ஸ்".',
    ),
    'க': SoundTip(
      'க',
      'The back of the tongue lifts to the back of the mouth. Game: be a crow, '
          '"kaa kaa".',
      'நாக்கின் பின்பகுதியை மேலே உயர்த்தி "க" சொல்லுங்கள். விளையாட்டு: காகம் போல '
          '"கா கா".',
    ),
    'ப': SoundTip(
      'ப',
      'Press the lips together and pop them open: "pa". Game: make a small '
          'piece of paper move with the puff.',
      'உதடுகளை மூடி, "ப" என்று திறங்கள். விளையாட்டு: உதட்டின் முன் ஒரு சிறிய '
          'காகிதத்தை வைத்து அதை அசைய வையுங்கள்.',
    ),
    'ம': SoundTip(
      'ம',
      'Close the lips and hum "mmm", then open: "ma". Game: "mmm, tasty!"',
      'உதடுகளை மூடி "ம்ம்ம்" என்று ஒலித்து, பிறகு திறந்து "மா" சொல்லுங்கள். '
          'விளையாட்டு: "ம்ம்ம், சுவையாக இருக்கு!"',
    ),
  };

  /// For any sound without its own tip.
  static const generic = SoundTip(
    '',
    'Say the word slowly together, face to face, so the child can see your '
        'mouth. Praise every try.',
    'குழந்தை உங்கள் வாயைப் பார்க்கும்படி நேருக்கு நேராக, மெதுவாகச் சேர்ந்து '
        'சொல்லுங்கள். ஒவ்வொரு முயற்சியையும் பாராட்டுங்கள்.',
  );

  /// The tip for [letter], or [generic].
  static SoundTip forLetter(String letter) => table[letter] ?? generic;

  static bool has(String letter) => table.containsKey(letter);
}
