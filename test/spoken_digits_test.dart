import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/logic/spoken_digits.dart';

void main() {
  test('English number words', () {
    expect(spokenDigits('nine eight seven six five four three two one zero'),
        '9876543210');
    expect(spokenDigits('nine double eight triple seven oh one'), '988777 01'.replaceAll(' ', ''));
  });

  test('Tamil and Tanglish number words', () {
    expect(spokenDigits('ஒன்பது எட்டு ஏழு ஆறு அஞ்சு நாலு மூணு ரெண்டு ஒண்ணு பூஜ்ஜியம்'),
        '9876543210');
    expect(spokenDigits('டபுள் ஒன்பது சைபர்'), '990');
    expect(spokenDigits('onnu rendu moonu'), '123');
  });

  test('digits as digits, mixed, and limits', () {
    expect(spokenDigits('98765 43210'), '9876543210');
    expect(spokenDigits('௯௮௭'), '987');
    expect(spokenDigits('my number is nine 8 seven'), '987');
    expect(spokenDigits('1234567890123'), '1234567890');
    expect(spokenDigits('hello'), '');
    expect(spokenDigits(''), '');
  });
}
