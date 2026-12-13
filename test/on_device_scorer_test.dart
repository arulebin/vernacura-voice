import 'dart:io';

import 'package:vernacura/logic/scoring/on_device_scorer.dart';
import 'package:vernacura/logic/scoring/score.dart';
import 'package:vernacura/logic/scoring/wav.dart';
import 'package:flutter_test/flutter_test.dart';

List<int> _wav(String name) => File('test/fixtures/scoring/$name.wav').readAsBytesSync();

void main() {
  test('extra references are scored against, but are not the parent voice', () async {
    final parentPitch = prepareReference(wavToPcm16k(File('test/fixtures/scoring/amma-1.wav').readAsBytesSync())).pitch;

    final plain = await scoreOnDevice(attemptWav: _wav('amma-2'), referenceWavs: [_wav('amma-1')]);
    final withExtra = await scoreOnDevice(
      attemptWav: _wav('amma-2'),
      referenceWavs: [_wav('amma-1')],
      extraWavs: [_wav('amma-2')],
    );

    expect(withExtra.isOk, isTrue);
    // The attempt matches the extra exactly.
    expect(withExtra.score, 100);
    expect(withExtra.score!, greaterThanOrEqualTo(plain.score!));
    // A match on an approved child try never reads as the parent's voice.
    expect(withExtra.sameVoice, isFalse);
    // Pitch comes from the parent's takes only.
    expect(withExtra.referencePitch, parentPitch);
    expect(plain.referencePitch, parentPitch);
  });
}
