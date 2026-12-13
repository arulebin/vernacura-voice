import 'package:vernacura/logic/comfort_settings.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('score after each try and the pitch check: on by default, remembered', () async {
    final c = ComfortSettings.instance;
    expect(c.showTryScore.value, isTrue);
    expect(c.pitchCheck.value, isTrue);

    // Saved choices are read back...
    SharedPreferences.setMockInitialValues({'showTryScore': false, 'pitchCheck': false});
    await c.load();
    expect(c.showTryScore.value, isFalse);
    expect(c.pitchCheck.value, isFalse);

    // ...and changes are saved.
    c.showTryScore.value = true;
    c.pitchCheck.value = true;
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getBool('showTryScore'), isTrue);
    expect(prefs.getBool('pitchCheck'), isTrue);
  });
}
