import 'family_voice_storage.dart';

/// No file system (the web build): the store uses
/// [PrefsFamilyVoiceStorage] there instead.
FamilyVoiceStorage defaultFileStorage() => PrefsFamilyVoiceStorage();
