import 'dart:convert' show base64Decode;
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';

/// Size and length limits for voice clips. The audio is kept inside the
/// Firestore document itself (the project has no Cloud Storage), and a
/// document may not exceed 1 MiB, so every clip is capped well below that.
abstract final class VoiceLimits {
  /// Longest clip anyone can record: one minute.
  static const maxDuration = Duration(seconds: 60);

  /// A parent's note never ends on a pause before this point: someone who
  /// stops to think is not finished.
  static const minBeforeSilenceStop = Duration(seconds: 8);

  /// After [minBeforeSilenceStop], this much quiet ends the note.
  static const endSilence = Duration(seconds: 4);

  /// Largest audio payload stored in one document (bytes). Leaves about a
  /// quarter of the 1 MiB document limit for the transcript and the other
  /// fields. 60 s of AAC at 32 kbit/s is about 240 KB.
  static const maxAudioBytes = 800000;

  /// Firestore's own per-document limit, for reference in checks.
  static const firestoreDocLimit = 1048576;

  /// Longest transcript kept (characters). Tamil letters take up to three
  /// bytes in UTF-8, so this stays under 12 KB.
  static const maxTranscriptChars = 4000;

  static bool audioFits(int bytes) => bytes > 0 && bytes <= maxAudioBytes;

  /// The longest recording that still fits [maxAudioBytes] at
  /// [bytesPerSecond], never more than [maxDuration]. [headerBytes] covers
  /// a file header such as the 44-byte WAV header.
  static Duration maxDurationFor(int bytesPerSecond, {int headerBytes = 0}) {
    if (bytesPerSecond <= 0) return maxDuration;
    final seconds = (maxAudioBytes - headerBytes) ~/ bytesPerSecond;
    final fit = Duration(seconds: seconds);
    return fit < maxDuration ? fit : maxDuration;
  }

  /// Trims a transcript to [maxTranscriptChars] without splitting a
  /// surrogate pair.
  static String clipTranscript(String text) {
    final t = text.trim();
    if (t.length <= maxTranscriptChars) return t;
    var end = maxTranscriptChars;
    final unit = t.codeUnitAt(end - 1);
    if (unit >= 0xD800 && unit <= 0xDBFF) end--;
    return t.substring(0, end);
  }
}

/// Recognises the audio container from the first bytes, so playback can
/// be given the right MIME type (the web player needs it to build a data
/// URI; phones ignore it).
abstract final class VoiceAudio {
  static String sniffMimeType(Uint8List bytes, {String fallback = 'audio/mp4'}) {
    bool at(int offset, List<int> sig) {
      if (bytes.length < offset + sig.length) return false;
      for (var i = 0; i < sig.length; i++) {
        if (bytes[offset + i] != sig[i]) return false;
      }
      return true;
    }

    if (at(0, const [0x52, 0x49, 0x46, 0x46]) && at(8, const [0x57, 0x41, 0x56, 0x45])) {
      return 'audio/wav'; // RIFF....WAVE
    }
    if (at(0, const [0x4F, 0x67, 0x67, 0x53])) return 'audio/ogg'; // OggS
    if (at(0, const [0x1A, 0x45, 0xDF, 0xA3])) return 'audio/webm'; // EBML
    if (at(4, const [0x66, 0x74, 0x79, 0x70])) return 'audio/mp4'; // ....ftyp
    if (bytes.length >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xF6) == 0xF0) {
      return 'audio/aac'; // ADTS frame header
    }
    return fallback;
  }

  /// Reads stored audio: a Firestore Blob, raw bytes, or (for tolerance)
  /// a base64 string. Empty when missing or unreadable.
  static Uint8List read(Object? raw) {
    if (raw is Blob) return raw.bytes;
    if (raw is Uint8List) return raw;
    if (raw is List<int>) return Uint8List.fromList(raw);
    if (raw is String && raw.isNotEmpty) {
      try {
        return base64Decode(raw);
      } catch (_) {
        return Uint8List(0);
      }
    }
    return Uint8List(0);
  }
}

/// A parent's spoken note after a practice session. Stored at
/// `users/{uid}/voiceNotes/{autoId}`; readable by the parent and the
/// linked therapist (see firestore.rules).
class VoiceNote {
  VoiceNote({
    required this.sessionId,
    required this.audio,
    required this.mimeType,
    required this.durationMs,
    required this.createdAt,
    this.sessionTitle = '',
    this.transcript = '',
    this.language = '',
    this.id = '',
  });

  final String id;

  /// The `users/{uid}/sessions` document this note belongs to.
  final String sessionId;

  /// The exercise name, so the therapist knows which session it was.
  final String sessionTitle;
  final Uint8List audio;
  final String mimeType;
  final int durationMs;

  /// What the speech recogniser heard, edited by the parent. May be empty.
  final String transcript;

  /// App language when recorded: 'ta' or 'en'.
  final String language;
  final DateTime createdAt;

  Duration get duration => Duration(milliseconds: durationMs);

  Map<String, dynamic> toMap() => {
        'sessionId': sessionId,
        'sessionTitle': sessionTitle,
        'audio': Blob(audio),
        'mimeType': mimeType,
        'durationMs': durationMs,
        'transcript': VoiceLimits.clipTranscript(transcript),
        'language': language,
        'createdAt': Timestamp.fromDate(createdAt),
      };

  factory VoiceNote.fromMap(String id, Map<String, dynamic> m) {
    final audio = VoiceAudio.read(m['audio']);
    return VoiceNote(
      id: id,
      sessionId: m['sessionId']?.toString() ?? '',
      sessionTitle: m['sessionTitle']?.toString() ?? '',
      audio: audio,
      mimeType: m['mimeType']?.toString() ?? VoiceAudio.sniffMimeType(audio),
      durationMs: (m['durationMs'] as num? ?? 0).toInt(),
      transcript: m['transcript']?.toString() ?? '',
      language: m['language']?.toString() ?? '',
      createdAt: _date(m['createdAt']),
    );
  }
}

/// The therapist's spoken reply. Stored at
/// `users/{uid}/voiceReplies/{autoId}` so the parent's home screen can
/// find it with one query. The parent only ever sets [heardAt].
class VoiceReply {
  VoiceReply({
    required this.therapistUid,
    required this.therapistCode,
    required this.audio,
    required this.mimeType,
    required this.durationMs,
    required this.createdAt,
    this.noteId = '',
    this.sessionId = '',
    this.heardAt,
    this.id = '',
  });

  final String id;

  /// The voice note this answers, if any.
  final String noteId;
  final String sessionId;

  /// Firebase Auth uid of the therapist who recorded it.
  final String therapistUid;

  /// The therapist's share code (what the patient doc links to).
  final String therapistCode;
  final Uint8List audio;
  final String mimeType;
  final int durationMs;
  final DateTime createdAt;

  /// When the parent first played it; null while unheard.
  final DateTime? heardAt;

  bool get heard => heardAt != null;
  Duration get duration => Duration(milliseconds: durationMs);

  /// The fields a new reply is created with (never `heardAt`).
  Map<String, dynamic> toMap() => {
        'noteId': noteId,
        'sessionId': sessionId,
        'therapistUid': therapistUid,
        'therapistCode': therapistCode,
        'audio': Blob(audio),
        'mimeType': mimeType,
        'durationMs': durationMs,
        'createdAt': Timestamp.fromDate(createdAt),
      };

  factory VoiceReply.fromMap(String id, Map<String, dynamic> m) {
    final audio = VoiceAudio.read(m['audio']);
    return VoiceReply(
      id: id,
      noteId: m['noteId']?.toString() ?? '',
      sessionId: m['sessionId']?.toString() ?? '',
      therapistUid: m['therapistUid']?.toString() ?? '',
      therapistCode: m['therapistCode']?.toString() ?? '',
      audio: audio,
      mimeType: m['mimeType']?.toString() ?? VoiceAudio.sniffMimeType(audio),
      durationMs: (m['durationMs'] as num? ?? 0).toInt(),
      createdAt: _date(m['createdAt']),
      heardAt: m['heardAt'] == null ? null : _date(m['heardAt']),
    );
  }
}

/// Which reply the home banner shows.
abstract final class ReplyBanner {
  /// A reply that was already heard stays on the home screen this long, so
  /// the parent can play it again.
  static const keepHeard = Duration(days: 7);

  /// The oldest unheard reply first (so none is skipped); else the one just
  /// played on this screen ([justPlayedId]); else the newest heard reply
  /// from the last [keepHeard]. Null means no banner.
  static VoiceReply? pick(
    Iterable<VoiceReply> replies, {
    required DateTime now,
    String? justPlayedId,
  }) {
    final usable = replies.where((r) => r.audio.isNotEmpty).toList();
    final unheard = usable.where((r) => !r.heard).toList()
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    if (unheard.isNotEmpty) return unheard.first;
    if (justPlayedId != null) {
      for (final r in usable) {
        if (r.id == justPlayedId) return r;
      }
    }
    final heard = usable.where((r) => r.heard).toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    if (heard.isEmpty) return null;
    final latest = heard.first;
    return now.difference(latest.createdAt) < keepHeard ? latest : null;
  }

  /// How many unheard replies wait (for "1 of 3" style hints).
  static int unheardCount(Iterable<VoiceReply> replies) =>
      replies.where((r) => !r.heard && r.audio.isNotEmpty).length;
}

DateTime _date(Object? v) {
  if (v is Timestamp) return v.toDate();
  if (v is DateTime) return v;
  if (v is String) return DateTime.tryParse(v) ?? DateTime.now();
  return DateTime.now();
}
