import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/logic/command_listener.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/voice_commands.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late String heard;
  setUp(() {
    heard = '';
    SpeechService.debugListenOverride = () async => heard;
  });
  tearDown(() => SpeechService.debugListenOverride = null);

  test('a keyword still answers without understand', () async {
    heard = 'அடுத்தது';
    final c = await CommandListener().listen(sessionCommands,
        window: const Duration(seconds: 2), locale: 'ta-IN');
    expect(c, VoiceCommand.next);
  });

  test('a free sentence goes to understand when no keyword matched',
      () async {
    heard = 'can we please hear that word one more time';
    final asked = <String>[];
    final c = await CommandListener().listen(
      sessionCommands,
      window: const Duration(seconds: 2),
      locale: 'en-IN',
      understand: (h, allowed) async {
        asked.add(h);
        return VoiceCommand.again;
      },
    );
    expect(c, VoiceCommand.again);
    expect(asked, [heard]);
  });

  test('understand may not return a command that is not allowed', () async {
    heard = 'please say yes to this one now';
    final c = await CommandListener().listen(
      sessionCommands,
      window: const Duration(seconds: 2),
      locale: 'en-IN',
      understand: (h, allowed) async => VoiceCommand.yes,
    );
    expect(c, isNull);
  });

  test('without understand a free sentence gives null', () async {
    heard = 'can we please hear that word one more time';
    final c = await CommandListener().listen(sessionCommands,
        window: const Duration(seconds: 2), locale: 'en-IN');
    expect(c, isNull);
  });
}
