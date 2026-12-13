import 'package:audioplayers/audioplayers.dart';
import 'package:vernacura/logic/family_voice_store.dart';

/// The audioplayers source for a Family Voice model: a bundled sample
/// asset, the parent's take as a file on the phone, or (the web build,
/// where takes live in the browser's storage) the take's WAV bytes.
Source familyModelSource(FamilyModel m) {
  if (m.isAsset) return AssetSource(m.path.replaceFirst('assets/', ''));
  final bytes = m.bytes;
  if (bytes != null) return BytesSource(bytes, mimeType: 'audio/wav');
  return DeviceFileSource(m.path);
}
