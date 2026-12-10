import 'package:vernacura/data/models/voice_message.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Thrown when a clip is empty or too large to store in one document.
class VoiceClipTooLarge implements Exception {
  VoiceClipTooLarge(this.bytes);
  final int bytes;
  @override
  String toString() =>
      'Voice clip of $bytes bytes is over the ${VoiceLimits.maxAudioBytes}-byte limit.';
}

/// Parent voice notes and therapist voice replies, kept next to the
/// existing `attempts` and `sessions` subcollections:
///
///   users/{uid}/voiceNotes/{autoId}    written by the parent
///   users/{uid}/voiceReplies/{autoId}  written by the linked therapist
///
/// The audio sits in the document as bytes (no Cloud Storage), capped by
/// [VoiceLimits.maxAudioBytes]. Lists are short on purpose, because each
/// document carries its audio.
class VoiceMessageDatabaseService {
  VoiceMessageDatabaseService({FirebaseFirestore? db, FirebaseAuth? auth})
      : _dbOverride = db,
        _authOverride = auth;

  /// One app-wide instance. Firebase is only touched on first use.
  static final VoiceMessageDatabaseService shared = VoiceMessageDatabaseService();

  final FirebaseFirestore? _dbOverride;
  final FirebaseAuth? _authOverride;
  FirebaseFirestore get _db => _dbOverride ?? FirebaseFirestore.instance;
  FirebaseAuth get _auth => _authOverride ?? FirebaseAuth.instance;

  static const userCollection = 'users';
  static const notesCollection = 'voiceNotes';
  static const repliesCollection = 'voiceReplies';

  CollectionReference<Map<String, dynamic>> _notes(String uid) =>
      _db.collection(userCollection).doc(uid).collection(notesCollection);
  CollectionReference<Map<String, dynamic>> _replies(String uid) =>
      _db.collection(userCollection).doc(uid).collection(repliesCollection);

  static void _checkSize(int bytes) {
    if (!VoiceLimits.audioFits(bytes)) throw VoiceClipTooLarge(bytes);
  }

  // ── Parent side ───────────────────────────────────────────────────────

  /// Saves the signed-in parent's note and returns its id.
  Future<String> sendVoiceNote(VoiceNote note) async {
    final uid = _auth.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in.');
    _checkSize(note.audio.length);
    final ref = _notes(uid).doc();
    await ref.set(note.toMap());
    return ref.id;
  }

  /// The newest replies for [patientUid], newest first.
  Stream<List<VoiceReply>> watchReplies(String patientUid, {int limit = 5}) =>
      _replies(patientUid)
          .orderBy('createdAt', descending: true)
          .limit(limit)
          .snapshots()
          .map((s) => [for (final d in s.docs) VoiceReply.fromMap(d.id, d.data())]);

  /// The parent played the reply. Only `heardAt` changes (the rules allow
  /// nothing else for the parent), and only the first time.
  Future<void> markReplyHeard(String patientUid, String replyId) =>
      _replies(patientUid).doc(replyId).update({'heardAt': FieldValue.serverTimestamp()});

  // ── Therapist side ────────────────────────────────────────────────────

  /// The newest notes from [patientUid]'s family, newest first.
  Stream<List<VoiceNote>> watchNotes(String patientUid, {int limit = 10}) =>
      _notes(patientUid)
          .orderBy('createdAt', descending: true)
          .limit(limit)
          .snapshots()
          .map((s) => [for (final d in s.docs) VoiceNote.fromMap(d.id, d.data())]);

  /// Saves the signed-in therapist's reply on [patientUid] and returns its
  /// id. The rules check the therapist is linked to this patient.
  Future<String> sendReply({
    required String patientUid,
    required String therapistCode,
    required VoiceReply reply,
  }) async {
    final uid = _auth.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in.');
    _checkSize(reply.audio.length);
    final ref = _replies(patientUid).doc();
    final data = reply.toMap()
      ..['therapistUid'] = uid
      ..['therapistCode'] = therapistCode;
    await ref.set(data);
    return ref.id;
  }
}
