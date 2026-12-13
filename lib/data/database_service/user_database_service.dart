import 'package:vernacura/data/intake/condition.dart';
import 'package:vernacura/data/intake/intake_record.dart';
import 'package:vernacura/data/models/oral_records.dart';
import 'package:vernacura/data/models/practice_record.dart';
import 'package:vernacura/logic/intake_engine.dart';
import 'package:vernacura/data/models/therapist_model.dart';
import 'package:vernacura/data/models/usermodel.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/video_room.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

/// Thrown with a message that is safe to show to the user.
class AuthFailure implements Exception {
  AuthFailure(this.message);
  final String message;
  @override
  String toString() => message;
}

class UserDatabaseService {
  final FirebaseAuth _auth = FirebaseAuth.instance;
  final FirebaseFirestore _db = FirebaseFirestore.instance;
  final ValueNotifier<UserModel?> currentUser = ValueNotifier(null);
  final ValueNotifier<TherapistModel?> currentTherapist = ValueNotifier(null);

  final String userCollection = 'users';
  final String therapistCollection = 'therapists';

  // Phone numbers are mapped to synthetic e-mails so Firebase email/password
  // auth can be used without SMS costs. Patients and therapists live in
  // separate e-mail domains so one phone can hold both roles.
  String _phoneToEmail(String phone) => '$phone@aphora.com';
  String _therapistEmail(String phone) => '$phone@aphorat.com';

  static String _authMessage(FirebaseAuthException e) => switch (e.code) {
        'email-already-in-use' =>
          'An account with this phone number already exists. Please sign in.',
        'invalid-credential' ||
        'wrong-password' ||
        'user-not-found' ||
        'invalid-email' =>
          'Phone number or password is incorrect.',
        'weak-password' => 'Please choose a password of at least 6 characters.',
        'network-request-failed' =>
          'No internet connection. Please check and try again.',
        'too-many-requests' =>
          'Too many attempts. Please wait a minute and try again.',
        _ => 'Could not sign in (${e.code}). Please try again.',
      };

  // ── Patients ──────────────────────────────────────────────────────────

  /// Creates the Auth user and the Firestore profile. If the profile write
  /// fails the Auth user is deleted again, so no orphan accounts remain.
  /// Duplicate phones are caught by Auth (`email-already-in-use`) rather
  /// than an unauthenticated Firestore query, which security rules block.
  Future<UserModel> signUp({
    required String phone,
    required String password,
    required String name,
    required int age,
    required String gender,
    required String aphasiaType,
    required String severityLevel,
    Condition condition = Condition.unknown,
    String role = 'patient',
  }) async {
    UserCredential cred;
    try {
      cred = await _auth.createUserWithEmailAndPassword(
        email: _phoneToEmail(phone),
        password: password,
      );
    } on FirebaseAuthException catch (e) {
      throw AuthFailure(_authMessage(e));
    }
    final firebaseUser = cred.user!;
    final now = DateTime.now();
    final lang = ComfortSettings.instance.language.value.name == 'english'
        ? 'English'
        : 'Tamil';
    final newUser = UserModel(
      uid: firebaseUser.uid,
      name: name,
      email: _phoneToEmail(phone),
      phoneNumber: phone,
      role: role,
      age: age,
      gender: gender,
      languagePreference: lang,
      aphasiaType: aphasiaType,
      severityLevel: severityLevel,
      goals: const [],
      sessionsCompleted: 0,
      progressScore: 0,
      completedExercises: const [],
      linkedCaregiverId: '',
      condition: condition,
      createdAt: now,
      updatedAt: now,
    );
    try {
      await _db
          .collection(userCollection)
          .doc(firebaseUser.uid)
          .set(newUser.toMap());
    } catch (e) {
      try {
        await firebaseUser.delete();
      } catch (_) {}
      throw AuthFailure(
        'Your account could not be saved. Please check your connection and try again.',
      );
    }
    currentUser.value = newUser;
    return newUser;
  }

  Future<UserModel> login({
    required String phone,
    required String password,
  }) async {
    UserCredential cred;
    try {
      cred = await _auth.signInWithEmailAndPassword(
        email: _phoneToEmail(phone),
        password: password,
      );
    } on FirebaseAuthException catch (e) {
      throw AuthFailure(_authMessage(e));
    }
    final doc =
        await _db.collection(userCollection).doc(cred.user!.uid).get();
    if (!doc.exists) {
      await _auth.signOut();
      throw AuthFailure(
        'We found your login but not your profile. Please create the account again.',
      );
    }
    final user = UserModel.fromMap(doc.data()!);
    currentUser.value = user;
    return user;
  }

  Future<bool> restoreSession() async {
    final firebaseUser = await _auth.authStateChanges().first;
    if (firebaseUser == null) return false;
    try {
      final userDoc =
          await _db.collection(userCollection).doc(firebaseUser.uid).get();
      if (userDoc.exists) {
        currentUser.value = UserModel.fromMap(userDoc.data()!);
        return true;
      }
      final therapistDoc = await _db
          .collection(therapistCollection)
          .doc(firebaseUser.uid)
          .get();
      if (therapistDoc.exists) {
        currentTherapist.value =
            TherapistModel.fromMap(therapistDoc.data()!, therapistDoc.id);
        return true;
      }
    } catch (e) {
      debugPrint('Error restoring session: $e');
    }
    return false;
  }

  Future<UserModel?> refreshCurrentUser() async {
    final uid = _auth.currentUser?.uid;
    if (uid == null) return null;
    final doc = await _db.collection(userCollection).doc(uid).get();
    if (!doc.exists) return null;
    final user = UserModel.fromMap(doc.data()!);
    currentUser.value = user;
    return user;
  }

  Future<void> updateUser(UserModel user) async {
    // Therapist-owned fields are left alone (see UserModel.therapistFields).
    final data = user.toMap()
      ..removeWhere((k, _) => UserModel.therapistFields.contains(k));
    await _db.collection(userCollection).doc(user.uid).update(data);
    if (currentUser.value?.uid == user.uid) currentUser.value = user;
  }

  /// Links the signed-in patient to a therapist by code. Returns the
  /// therapist, or null when the code doesn't exist.
  Future<TherapistModel?> linkTherapist(String rawCode) async {
    final code = rawCode.trim().toUpperCase();
    final user = currentUser.value;
    if (user == null || code.isEmpty) return null;
    final therapist = await getTherapistByCode(code);
    if (therapist == null) return null;
    await updateUser(user.copyWith(linkedCaregiverId: code));
    return therapist;
  }

  Future<void> unlinkTherapist() async {
    final user = currentUser.value;
    if (user == null) return;
    await _db
        .collection(userCollection)
        .doc(user.uid)
        .update({
      'linkedCaregiverId': '',
      // The old therapist knew this room; a new link gets a new one.
      'videoRoom': FieldValue.delete(),
      'videoRoomFor': FieldValue.delete(),
    });
    final updated = user.copyWith(updatedAt: DateTime.now());
    updated.linkedCaregiverId = '';
    currentUser.value = updated;
  }

  /// Stores that a parent/guardian agreed to the data notice shown at
  /// sign-up (India's DPDP Act 2023 requires verifiable parental consent
  /// for children's data). [version] identifies the notice text.
  Future<void> recordParentConsent(String uid, {required String version}) async {
    await _db.collection(userCollection).doc(uid).update({
      'parentConsentAt': FieldValue.serverTimestamp(),
      'consentVersion': version,
    });
  }

  /// Saves a completed intake questionnaire: `condition`, the `intake` map,
  /// and the legacy fields older screens read (`aphasiaType`,
  /// `severityLevel`, and `recommendedFocus` unless a sound check already
  /// set it — a measured placement beats a questionnaire).
  Future<void> saveIntake(IntakeRecord record, IntakeResult result) async {
    final user = currentUser.value;
    if (user == null) return;
    final keepFocus = user.preAssessmentScore != null;
    final now = DateTime.now();
    await _db.collection(userCollection).doc(user.uid).update({
      'condition': record.condition.id,
      'intake': record.toMap(),
      'aphasiaType': result.concern,
      'severityLevel': result.severity,
      if (!keepFocus) 'recommendedFocus': result.recommendedFocus,
      'updatedAt': now.toIso8601String(),
    });
    currentUser.value = user.copyWith(
      condition: record.condition,
      intake: record,
      aphasiaType: result.concern,
      severityLevel: result.severity,
      recommendedFocus: keepFocus ? null : result.recommendedFocus,
      updatedAt: now,
    );
  }

  /// Oral-cancer pack: details for the personal phrase templates.
  Future<void> saveOralPersonal(Map<String, String> details) async {
    final user = currentUser.value;
    if (user == null) return;
    final clean = {
      for (final e in details.entries)
        if (e.value.trim().isNotEmpty) e.key: e.value.trim(),
    };
    await _db.collection(userCollection).doc(user.uid).update({'oralPersonal': clean});
    currentUser.value = user.copyWith(oralPersonal: clean);
  }

  /// Oral-cancer pack: the person confirmed the safety line ([hold]: their
  /// surgeon / care team said they may start). Stored with the time.
  Future<void> confirmOralSafety({required bool hold}) async {
    final user = currentUser.value;
    if (user == null) return;
    final c = SafetyConfirmation(at: DateTime.now(), hold: hold);
    // Local first: offline, Firestore queues the write and practice opens.
    currentUser.value = user.copyWith(oralSafety: c);
    await _db.collection(userCollection).doc(user.uid).update({'oralSafety': c.toMap()});
  }

  /// Oral-cancer pack: one monthly clarity check result.
  Future<void> saveClarityTest(ClarityTest test) async {
    final user = currentUser.value;
    if (user == null) return;
    await _db.collection(userCollection).doc(user.uid).update({
      'oralClarityTests': FieldValue.arrayUnion([test.toMap()]),
    });
    currentUser.value =
        user.copyWith(oralClarityTests: [...user.oralClarityTests, test]);
  }

  Future<void> setLanguagePreference(String language) async {
    final user = currentUser.value;
    if (user == null) return;
    await updateUser(user.copyWith(languagePreference: language));
  }

  /// Records one scored answer: rolling averages, daily activity and an
  /// attempt document for the therapist. Does NOT count a session — call
  /// [recordSession] once when the patient finishes (previously every
  /// attempt, even an empty one, bumped `sessionsCompleted`).
  Future<UserModel?> recordExerciseResult({
    required String taskId,
    required double accuracy,
    double? fluency,
    String category = 'practice',
    String target = '',
    String spoken = '',
    String method = 'device',
    bool assisted = false,
    int hintsUsed = 0,
    double? cer,
  }) async {
    final user = currentUser.value;
    if (user == null) return null;

    final acc = accuracy.clamp(0.0, 100.0).toDouble();
    final flu = (fluency ?? acc).clamp(0.0, 100.0).toDouble();
    final prior = user.totalAttempts;
    final n = prior + 1;
    double rolling(double old, double next) =>
        prior <= 0 ? next : ((old * prior) + next) / n;

    final key = dayKey(DateTime.now());
    final activity = Map<String, int>.from(user.dailyActivity)
      ..update(key, (v) => v + 1, ifAbsent: () => 1);
    final exercises = {...user.completedExercises, taskId}.toList();

    final updated = user.copyWith(
      totalAttempts: n,
      averageAccuracy: rolling(user.averageAccuracy, acc),
      averageFluency: rolling(user.averageFluency, flu),
      progressScore:
          ((user.progressScore * 0.8) + (acc * 0.2)).clamp(0.0, 100.0),
      dailyActivity: activity,
      completedExercises: exercises,
    );

    final ref = _db.collection(userCollection).doc(user.uid);
    final batch = _db.batch()
      ..update(ref, {
        'totalAttempts': updated.totalAttempts,
        'averageAccuracy': updated.averageAccuracy,
        'averageFluency': updated.averageFluency,
        'progressScore': updated.progressScore,
        'dailyActivity': updated.dailyActivity,
        'completedExercises': updated.completedExercises,
        'updatedAt': DateTime.now().toIso8601String(),
      })
      ..set(
        ref.collection('attempts').doc(),
        AttemptRecord(
          taskId: taskId,
          category: category,
          target: target,
          spoken: spoken,
          score: acc,
          method: method,
          assisted: assisted,
          hintsUsed: hintsUsed,
          createdAt: DateTime.now(),
          cer: cer,
        ).toMap(),
      );
    await batch.commit();
    currentUser.value = updated;
    return updated;
  }

  /// A fresh id for a session document, made on the phone (works offline).
  /// A screen can take one when the session starts, attach a voice note to
  /// it, and pass the same id to [recordSession] later.
  String newSessionId() => _db.collection(userCollection).doc().id;

  /// Saves a finished session and returns its document id (null when no
  /// one is signed in). With [id] the document gets that id (see
  /// [newSessionId]); without it an automatic id is used, as before.
  Future<String?> recordSession(SessionRecord session, {String? id}) async {
    final user = currentUser.value;
    if (user == null) return null;
    final ref = _db.collection(userCollection).doc(user.uid);
    final sessionRef = ref.collection('sessions').doc(id);
    final batch = _db.batch()
      ..set(sessionRef, session.toMap())
      ..update(ref, {'sessionsCompleted': FieldValue.increment(1)});
    await batch.commit();
    currentUser.value =
        user.copyWith(sessionsCompleted: user.sessionsCompleted + 1);
    return sessionRef.id;
  }

  /// Adds the therapist summary (and the parent's note) to a session that
  /// is already saved. [full] is the whole session with them, used only if
  /// the deployed rules still allow sessions to be created and deleted but
  /// not updated: the document is then written again under the same id.
  Future<void> addSessionSummary(String id, SessionRecord full) async {
    final user = currentUser.value;
    if (user == null || id.isEmpty) return;
    final ref = _db
        .collection(userCollection)
        .doc(user.uid)
        .collection('sessions')
        .doc(id);
    // Needs the `update` rule for summary/summaryTa/note in firestore.rules.
    // A failure is reported to the caller; the session itself is never
    // deleted or rewritten here.
    await ref.update({
      'summary': full.summary,
      'summaryTa': full.summaryTamil,
      'note': full.note,
    });
  }

  Future<void> savePreAssessment({
    required double score,
    required String recommendedFocus,
  }) async {
    final user = currentUser.value;
    if (user == null) return;
    final now = DateTime.now();
    await _db.collection(userCollection).doc(user.uid).update({
      'preAssessmentScore': score,
      'preAssessmentDate': now.toIso8601String(),
      'recommendedFocus': recommendedFocus,
    });
    currentUser.value = user.copyWith(
      preAssessmentScore: score,
      preAssessmentDate: now,
      recommendedFocus: recommendedFocus,
    );
  }

  Future<List<AttemptRecord>> getRecentAttempts(
    String uid, {
    int limit = 30,
  }) async {
    final snap = await _db
        .collection(userCollection)
        .doc(uid)
        .collection('attempts')
        .orderBy('createdAt', descending: true)
        .limit(limit)
        .get();
    return snap.docs
        .map((d) => AttemptRecord.fromMap(d.id, d.data()))
        .toList()
        .reversed
        .toList();
  }

  Future<List<SessionRecord>> getRecentSessions(
    String uid, {
    int limit = 20,
  }) async {
    final snap = await _db
        .collection(userCollection)
        .doc(uid)
        .collection('sessions')
        .orderBy('createdAt', descending: true)
        .limit(limit)
        .get();
    return snap.docs
        .map((d) => SessionRecord.fromMap(d.id, d.data()))
        .toList();
  }

  Future<void> logout() async {
    await _auth.signOut();
    currentUser.value = null;
    currentTherapist.value = null;
  }

  Future<void> deleteUser() async {
    final user = _auth.currentUser;
    if (user == null) return;
    final ref = _db.collection(userCollection).doc(user.uid);
    // Firestore does not delete subcollections with their parent: remove
    // the child's attempts, sessions and voice messages explicitly, in
    // batches of 400 (voice documents carry audio, so they go 20 at a time).
    for (final sub in ['attempts', 'sessions', 'voiceNotes', 'voiceReplies']) {
      final pageSize = sub.startsWith('voice') ? 20 : 400;
      while (true) {
        final page = await ref.collection(sub).limit(pageSize).get();
        if (page.docs.isEmpty) break;
        final batch = _db.batch();
        for (final d in page.docs) {
          batch.delete(d.reference);
        }
        await batch.commit();
      }
    }
    await ref.delete();
    await user.delete();
    currentUser.value = null;
  }

  // ── Therapists ────────────────────────────────────────────────────────

  /// Signs in an existing therapist. Never creates accounts — the old
  /// behaviour auto-created a therapist on any failed login, so anyone
  /// could become a "therapist" and read linked patients.
  Future<TherapistModel> loginTherapist({
    required String phone,
    required String password,
  }) async {
    UserCredential cred;
    try {
      cred = await _auth.signInWithEmailAndPassword(
        email: _therapistEmail(phone),
        password: password,
      );
    } on FirebaseAuthException catch (e) {
      throw AuthFailure(_authMessage(e));
    }
    final doc = await _db
        .collection(therapistCollection)
        .doc(cred.user!.uid)
        .get();
    if (!doc.exists) {
      await _auth.signOut();
      throw AuthFailure('No therapist profile found for this number.');
    }
    final therapist = TherapistModel.fromMap(doc.data()!, doc.id);
    currentTherapist.value = therapist;
    return therapist;
  }

  /// Explicit therapist registration.
  Future<TherapistModel> registerTherapist({
    required String phone,
    required String password,
    required String name,
  }) async {
    UserCredential cred;
    try {
      cred = await _auth.createUserWithEmailAndPassword(
        email: _therapistEmail(phone),
        password: password,
      );
    } on FirebaseAuthException catch (e) {
      throw AuthFailure(_authMessage(e));
    }
    final uid = cred.user!.uid;
    final therapist = TherapistModel(
      id: uid,
      name: name,
      phone: phone,
      code: uid.substring(0, 6).toUpperCase(),
    );
    try {
      await _db
          .collection(therapistCollection)
          .doc(uid)
          .set(therapist.toMap());
    } catch (_) {
      try {
        await cred.user!.delete();
      } catch (_) {}
      throw AuthFailure('Your account could not be saved. Please try again.');
    }
    currentTherapist.value = therapist;
    return therapist;
  }

  Future<List<UserModel>> getTherapistPatients(String code) async {
    final snapshot = await _db
        .collection(userCollection)
        .where('linkedCaregiverId', isEqualTo: code)
        .get();
    final list =
        snapshot.docs.map((doc) => UserModel.fromMap(doc.data())).toList();
    list.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
    return list;
  }

  Future<void> setTherapistNote(String patientUid, String note) async {
    await _db.collection(userCollection).doc(patientUid).update({
      'therapistNote': note.trim(),
    });
  }

  /// The linked therapist's choice of pack and level for a patient. Null
  /// clears it, so the app follows the intake again. Only these two fields
  /// change (the Firestore rules allow nothing else for a therapist).
  Future<void> setTherapistPlan(
    String patientUid, {
    required Condition? condition,
    required int? level,
  }) async {
    await _db.collection(userCollection).doc(patientUid).update({
      'therapistCondition': condition?.id,
      'therapistLevel': level,
    });
  }

  /// The private Jitsi room for [patientUid] and the therapist with
  /// [therapistCode]. Created once by whichever side calls first, in a
  /// transaction so both sides always agree, and stored on the patient doc
  /// as `videoRoom` + `videoRoomFor`. A room made for another therapist
  /// code is replaced. Either the patient or the linked therapist may call
  /// this (see firestore.rules).
  Future<String> ensureVideoRoom({
    required String patientUid,
    required String therapistCode,
  }) {
    final ref = _db.collection(userCollection).doc(patientUid);
    return _db.runTransaction((tx) async {
      final data = (await tx.get(ref)).data() ?? const <String, dynamic>{};
      final existing = data['videoRoom'];
      if (data['videoRoomFor'] == therapistCode &&
          existing is String &&
          VideoRoom.isValid(existing)) {
        return existing;
      }
      final room = VideoRoom.newName();
      tx.update(ref, {'videoRoom': room, 'videoRoomFor': therapistCode});
      return room;
    });
  }

  Future<TherapistModel?> getTherapistByCode(String code) async {
    try {
      final snapshot = await _db
          .collection(therapistCollection)
          .where('code', isEqualTo: code.trim().toUpperCase())
          .limit(1)
          .get();
      if (snapshot.docs.isEmpty) return null;
      return TherapistModel.fromMap(
        snapshot.docs.first.data(),
        snapshot.docs.first.id,
      );
    } catch (e) {
      debugPrint('Error getting therapist by code: $e');
      return null;
    }
  }
}
