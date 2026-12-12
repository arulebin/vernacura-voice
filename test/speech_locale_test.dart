import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/logic/speech_service.dart';

void main() {
  // What an Android phone lists: underscores, sorted, en_AU before en_IN.
  const android = ['de_DE', 'en_AU', 'en_GB', 'en_IN', 'en_US', 'hi_IN', 'ta_IN'];

  group('pickLocale', () {
    test('en-IN finds en_IN, not the first English (en_AU)', () {
      expect(pickLocale('en-IN', android), 'en_IN');
    });

    test('ta-IN finds ta_IN', () {
      expect(pickLocale('ta-IN', android), 'ta_IN');
    });

    test('an exact match with a hyphen is kept as listed', () {
      expect(pickLocale('en-IN', ['en-AU', 'en-IN']), 'en-IN');
    });

    test('no India variant: any country of the same language', () {
      expect(pickLocale('en-IN', ['en_AU', 'fr_FR']), 'en_AU');
    });

    test('a bare language code counts as that language', () {
      expect(pickLocale('ta-IN', ['en_US', 'ta']), 'ta');
    });

    test('the language is missing: ask for the wanted locale as it is', () {
      expect(pickLocale('ta-IN', ['en_US']), 'ta-IN');
    });

    test('an empty list (web, tests): the wanted locale', () {
      expect(pickLocale('en-IN', const []), 'en-IN');
    });

    test('does not confuse a longer code with the same prefix', () {
      expect(pickLocale('ta-IN', ['tay_TW', 'ta_LK']), 'ta_LK');
    });
  });
}
