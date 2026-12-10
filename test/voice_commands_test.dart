import 'package:vernacura/logic/voice_commands.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const session = sessionCommands;
  const yesNo = yesNoCommands;
  const all = VoiceCommand.values;

  test('Tamil script', () {
    expect(matchCommand('அடுத்தது', session), VoiceCommand.next);
    expect(matchCommand('அடுத்த', session), VoiceCommand.next);
    expect(matchCommand('மறுபடியும்', session), VoiceCommand.again);
    expect(matchCommand('இன்னொரு தடவை', session), VoiceCommand.again);
    expect(matchCommand('போதும்', session), VoiceCommand.pause);
    expect(matchCommand('சரி', yesNo), VoiceCommand.yes);
    expect(matchCommand('ஆமாம்', yesNo), VoiceCommand.yes);
    expect(matchCommand('வேணாம்', yesNo), VoiceCommand.no);
    expect(matchCommand('இல்லை', yesNo), VoiceCommand.no);
    expect(matchCommand('ஆரம்பிக்கலாம்', [VoiceCommand.start]),
        VoiceCommand.start);
  });

  test('Tamil words may carry a suffix', () {
    expect(matchCommand('அடுத்ததுக்கு', session), VoiceCommand.next);
  });

  test('Tamil-script English from the ta-IN recogniser', () {
    expect(matchCommand('நெக்ஸ்ட்', session), VoiceCommand.next);
    expect(matchCommand('அகெய்ன்', session), VoiceCommand.again);
    expect(matchCommand('கரெக்ட்', session), VoiceCommand.correct);
    expect(matchCommand('ஸ்டார்', session), isNull); // praise, not a command
    expect(matchCommand('ஸ்டாப்', session), VoiceCommand.pause);
    expect(matchCommand('ஓகே', yesNo), VoiceCommand.yes);
    expect(matchCommand('நோ', yesNo), VoiceCommand.no);
    expect(matchCommand('ஸ்டார்ட்', all), VoiceCommand.start);
  });

  test('English, case and punctuation', () {
    expect(matchCommand('Next', session), VoiceCommand.next);
    expect(matchCommand('  NEXT!! ', session), VoiceCommand.next);
    expect(matchCommand('again?', session), VoiceCommand.again);
    expect(matchCommand('Correct.', session), VoiceCommand.correct);
    expect(matchCommand('ok', yesNo), VoiceCommand.yes);
    expect(matchCommand('Okay!', yesNo), VoiceCommand.yes);
    expect(matchCommand('start', all), VoiceCommand.start); // not "star"
    expect(matchCommand('அடுத்தது.', session), VoiceCommand.next);
    // Zero-width space is stripped.
    expect(matchCommand('சரி​!', [VoiceCommand.yes]), VoiceCommand.yes);
    expect(matchCommand('next please', session), VoiceCommand.next);
    expect(matchCommand('one more time', session), VoiceCommand.again);
  });

  test('split Tamil vowel signs are composed before matching', () {
    // "போதும்" with ோ written as ே + ா.
    expect(matchCommand('போதும்', session), VoiceCommand.pause);
  });

  test('English words must be whole words', () {
    expect(matchCommand('nothing', [VoiceCommand.no]), isNull);
    expect(matchCommand('stopped', session), isNull);
    expect(matchCommand('nextdoor', session), isNull);
  });

  test('long sentences are rejected', () {
    expect(matchCommand('அவன் அடுத்தது என்ன சொன்னான்', session), isNull);
    expect(matchCommand('go to the next one', session), isNull);
  });

  test('ambiguous and empty input is rejected', () {
    expect(matchCommand('next again', session), isNull);
    expect(matchCommand('சரி வேண்டாம்', yesNo), isNull);
    expect(matchCommand('', session), isNull);
    expect(matchCommand(null, session), isNull);
    expect(matchCommand('...', session), isNull);
    expect(matchCommand('வாழைப்பழம்', session), isNull);
  });

  test('only allowed commands count', () {
    // சரி is yes/no only, never a session command.
    expect(matchCommand('சரி', session), isNull);
    expect(matchCommand('next', yesNo), isNull);
    expect(matchCommand('next', const []), isNull);
    // With only one of two spoken commands allowed, the other is ignored.
    expect(matchCommand('next again', [VoiceCommand.again]), VoiceCommand.again);
  });

  test('every command has phrases, and they are stored normalised', () {
    for (final command in VoiceCommand.values) {
      final phrases = voiceLexicon[command];
      expect(phrases, isNotNull, reason: command.name);
      expect(phrases, isNotEmpty, reason: command.name);
      for (final p in phrases!) {
        expect(normaliseCommandText(p), p, reason: '${command.name}: $p');
      }
    }
  });
}
