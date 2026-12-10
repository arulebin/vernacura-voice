import 'dart:convert';
import 'dart:typed_data';

import 'package:vernacura/data/models/voice_message.dart';
import 'package:vernacura/ui/voice/voice_clip_recorder.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:record/record.dart';

Uint8List _bytes(int n, [int fill = 7]) => Uint8List(n)..fillRange(0, n, fill);

VoiceReply _reply(
  String id, {
  required DateTime at,
  DateTime? heardAt,
  int audio = 10,
}) =>
    VoiceReply(
      id: id,
      therapistUid: 't1',
      therapistCode: 'ABC123',
      audio: _bytes(audio),
      mimeType: 'audio/mp4',
      durationMs: 5000,
      createdAt: at,
      heardAt: heardAt,
    );

void main() {
  group('VoiceLimits size caps', () {
    test('a full minute of AAC at 32 kbit/s fits with room to spare', () {
      const aacBytesPerMinute = 32000 ~/ 8 * 60; // 240 000
      expect(VoiceLimits.audioFits(aacBytesPerMinute), isTrue);
      expect(VoiceLimits.maxAudioBytes, lessThan(VoiceLimits.firestoreDocLimit));
    });

    test('empty and over-cap clips are refused', () {
      expect(VoiceLimits.audioFits(0), isFalse);
      expect(VoiceLimits.audioFits(VoiceLimits.maxAudioBytes), isTrue);
      expect(VoiceLimits.audioFits(VoiceLimits.maxAudioBytes + 1), isFalse);
    });

    test('the largest possible note document stays under 1 MiB', () {
      // Worst case: full audio, a transcript of 4000 Tamil letters at
      // 3 bytes each, long titles and ids, plus field names and overhead.
      const fields = 8 * 32;
      const worst = VoiceLimits.maxAudioBytes +
          VoiceLimits.maxTranscriptChars * 3 +
          200 * 3 +
          128 +
          fields +
          1024;
      expect(worst, lessThan(VoiceLimits.firestoreDocLimit));
    });

    test('base64 of a capped clip would not fit, which is why bytes are stored', () {
      final b64 = base64Encode(_bytes(VoiceLimits.maxAudioBytes));
      expect(b64.length, greaterThan(VoiceLimits.firestoreDocLimit));
    });

    test('maxDurationFor is the byte budget, never over a minute', () {
      expect(VoiceLimits.maxDurationFor(8000), const Duration(seconds: 60));
      expect(VoiceLimits.maxDurationFor(32000, headerBytes: 44), const Duration(seconds: 24));
      expect(VoiceLimits.maxDurationFor(0), VoiceLimits.maxDuration);
    });

    test('clipTranscript trims and keeps surrogate pairs whole', () {
      expect(VoiceLimits.clipTranscript('  hello  '), 'hello');
      final long = 'அ' * (VoiceLimits.maxTranscriptChars + 50);
      expect(VoiceLimits.clipTranscript(long).length, VoiceLimits.maxTranscriptChars);
      final emoji = '${'a' * (VoiceLimits.maxTranscriptChars - 1)}😀tail';
      final clipped = VoiceLimits.clipTranscript(emoji);
      expect(clipped.length, VoiceLimits.maxTranscriptChars - 1);
      expect(clipped.endsWith('a'), isTrue);
    });
  });

  group('VoiceFormat', () {
    test('prefers AAC, then Opus, then WAV', () async {
      expect(await VoiceFormat.choose((e) async => true), VoiceFormat.aac);
      expect(await VoiceFormat.choose((e) async => e != AudioEncoder.aacLc), VoiceFormat.opus);
      expect(await VoiceFormat.choose((e) async => e == AudioEncoder.wav), VoiceFormat.wav);
      expect(await VoiceFormat.choose((e) async => false), isNull);
    });

    test('a failing support check moves on to the next format', () async {
      final f = await VoiceFormat.choose((e) async {
        if (e == AudioEncoder.aacLc) throw StateError('no');
        return true;
      });
      expect(f, VoiceFormat.opus);
    });

    test('16 kHz mono, about 32 kbit/s for compressed formats', () {
      for (final f in [VoiceFormat.aac, VoiceFormat.opus]) {
        expect(f.config.sampleRate, 16000);
        expect(f.config.numChannels, 1);
        expect(f.config.bitRate, inInclusiveRange(24000, 32000));
        expect(f.maxDuration, const Duration(seconds: 60));
      }
    });

    test('WAV is cut short so it still fits one document', () {
      expect(VoiceFormat.wav.config.sampleRate, 16000);
      expect(VoiceFormat.wav.maxDuration, const Duration(seconds: 24));
      final wavBytes = 44 + VoiceFormat.wav.maxDuration.inSeconds * 32000;
      expect(VoiceLimits.audioFits(wavBytes), isTrue);
    });
  });

  group('StopPolicy', () {
    const note = StopPolicy(maxDuration: Duration(seconds: 60));
    Duration s(int n) => Duration(seconds: n);

    test('never stops on silence in the first 8 seconds', () {
      for (var t = 0; t < 8; t++) {
        expect(note.shouldStop(elapsed: s(t), quietFor: s(t)), isFalse, reason: 't=$t');
      }
    });

    test('after 8 s, 4 s of quiet ends the note', () {
      expect(note.shouldStop(elapsed: s(9), quietFor: s(3)), isFalse);
      expect(note.shouldStop(elapsed: s(12), quietFor: s(4)), isTrue);
    });

    test('silence never ends a note before any speech was heard', () {
      expect(note.shouldStop(elapsed: s(40), quietFor: null), isFalse);
    });

    test('the time limit always ends it', () {
      expect(note.shouldStop(elapsed: s(60), quietFor: null), isTrue);
      const reply = StopPolicy(maxDuration: Duration(seconds: 60), stopOnSilence: false);
      expect(reply.shouldStop(elapsed: s(30), quietFor: s(20)), isFalse);
      expect(reply.shouldStop(elapsed: s(60)), isTrue);
    });

    test('speech threshold', () {
      expect(StopPolicy.isSpeech(-20), isTrue);
      expect(StopPolicy.isSpeech(-60), isFalse);
      expect(StopPolicy.isSpeech(double.negativeInfinity), isFalse);
    });
  });

  test('formatClock', () {
    expect(formatClock(Duration.zero), '0:00');
    expect(formatClock(const Duration(milliseconds: 7900)), '0:07');
    expect(formatClock(const Duration(seconds: 60)), '1:00');
    expect(formatClock(const Duration(seconds: -3)), '0:00');
  });

  group('VoiceAudio.sniffMimeType', () {
    Uint8List head(List<int> b) => Uint8List.fromList([...b, ...List.filled(16, 0)]);
    test('recognises the containers the recorder produces', () {
      expect(VoiceAudio.sniffMimeType(head([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])),
          'audio/wav');
      expect(VoiceAudio.sniffMimeType(head([0x4F, 0x67, 0x67, 0x53])), 'audio/ogg');
      expect(VoiceAudio.sniffMimeType(head([0x1A, 0x45, 0xDF, 0xA3])), 'audio/webm');
      expect(VoiceAudio.sniffMimeType(head([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70])), 'audio/mp4');
      expect(VoiceAudio.sniffMimeType(head([0xFF, 0xF1])), 'audio/aac');
    });
    test('falls back when unknown or too short', () {
      expect(VoiceAudio.sniffMimeType(Uint8List(2)), 'audio/mp4');
      expect(VoiceAudio.sniffMimeType(Uint8List(0), fallback: 'audio/wav'), 'audio/wav');
    });
  });

  group('VoiceNote map', () {
    final at = DateTime(2026, 12, 9, 18, 30);
    final note = VoiceNote(
      id: 'n1',
      sessionId: 's1',
      sessionTitle: 'Words',
      audio: _bytes(100),
      mimeType: 'audio/mp4',
      durationMs: 12345,
      transcript: '  இன்னைக்கு நல்லா இருந்தது ',
      language: 'ta',
      createdAt: at,
    );

    test('round-trips through a Firestore map', () {
      final m = note.toMap();
      expect(m['audio'], isA<Blob>());
      expect(m['createdAt'], isA<Timestamp>());
      expect(m.containsKey('id'), isFalse);
      final back = VoiceNote.fromMap('n1', m);
      expect(back.id, 'n1');
      expect(back.sessionId, 's1');
      expect(back.sessionTitle, 'Words');
      expect(back.audio, note.audio);
      expect(back.mimeType, 'audio/mp4');
      expect(back.duration, const Duration(milliseconds: 12345));
      expect(back.transcript, 'இன்னைக்கு நல்லா இருந்தது');
      expect(back.language, 'ta');
      expect(back.createdAt, at);
    });

    test('writes exactly the fields the rules allow', () {
      expect(note.toMap().keys.toSet(), {
        'sessionId', 'sessionTitle', 'audio', 'mimeType',
        'durationMs', 'transcript', 'language', 'createdAt',
      });
    });

    test('reads old or partial documents without crashing', () {
      final wav = Uint8List.fromList([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
      final n = VoiceNote.fromMap('x', {'audio': base64Encode(wav)});
      expect(n.audio, wav);
      expect(n.mimeType, 'audio/wav');
      expect(n.transcript, '');
      expect(n.durationMs, 0);
      expect(VoiceNote.fromMap('y', {'audio': '%%not base64%%'}).audio, isEmpty);
    });
  });

  group('VoiceReply map', () {
    test('round-trips and never writes heardAt', () {
      final at = DateTime(2026, 12, 9, 9);
      final r = VoiceReply(
        noteId: 'n1',
        sessionId: 's1',
        therapistUid: 'uid-t',
        therapistCode: 'ABC123',
        audio: _bytes(50),
        mimeType: 'audio/ogg',
        durationMs: 30000,
        createdAt: at,
        heardAt: at.add(const Duration(hours: 1)),
      );
      final m = r.toMap();
      expect(m.containsKey('heardAt'), isFalse);
      expect(m.keys.toSet(), {
        'noteId', 'sessionId', 'therapistUid', 'therapistCode',
        'audio', 'mimeType', 'durationMs', 'createdAt',
      });
      final back = VoiceReply.fromMap('r1', m);
      expect(back.heard, isFalse);
      expect(back.noteId, 'n1');
      expect(back.audio, r.audio);
      expect(back.createdAt, at);

      final heard = VoiceReply.fromMap('r1', {
        ...m,
        'heardAt': Timestamp.fromDate(at.add(const Duration(hours: 1))),
      });
      expect(heard.heard, isTrue);
      expect(heard.heardAt, at.add(const Duration(hours: 1)));
    });
  });

  group('ReplyBanner.pick', () {
    final now = DateTime(2026, 12, 9, 12);
    DateTime ago(int hours) => now.subtract(Duration(hours: hours));

    test('no replies, no banner', () {
      expect(ReplyBanner.pick(const [], now: now), isNull);
    });

    test('the oldest unheard reply comes first', () {
      final picked = ReplyBanner.pick([
        _reply('new', at: ago(1)),
        _reply('old', at: ago(30)),
        _reply('heard', at: ago(2), heardAt: ago(1)),
      ], now: now);
      expect(picked?.id, 'old');
      expect(ReplyBanner.unheardCount([
        _reply('new', at: ago(1)),
        _reply('old', at: ago(30)),
        _reply('heard', at: ago(2), heardAt: ago(1)),
      ]), 2);
    });

    test('the reply just played stays up after it is marked heard', () {
      final replies = [
        _reply('a', at: ago(5), heardAt: ago(0)),
        _reply('b', at: ago(1), heardAt: ago(0)),
      ];
      expect(ReplyBanner.pick(replies, now: now, justPlayedId: 'a')?.id, 'a');
      expect(ReplyBanner.pick(replies, now: now)?.id, 'b');
    });

    test('a heard reply stays for a week, then goes', () {
      final r = _reply('a', at: now.subtract(const Duration(days: 6)), heardAt: ago(1));
      expect(ReplyBanner.pick([r], now: now)?.id, 'a');
      final old = _reply('a', at: now.subtract(const Duration(days: 8)), heardAt: ago(1));
      expect(ReplyBanner.pick([old], now: now), isNull);
    });

    test('an old unheard reply still shows', () {
      final r = _reply('a', at: now.subtract(const Duration(days: 30)));
      expect(ReplyBanner.pick([r], now: now)?.id, 'a');
    });

    test('replies without audio are ignored', () {
      expect(ReplyBanner.pick([_reply('a', at: ago(1), audio: 0)], now: now), isNull);
      expect(ReplyBanner.unheardCount([_reply('a', at: ago(1), audio: 0)]), 0);
    });
  });
}
