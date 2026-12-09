# Vernacura

Speech practice at home, in Tamil and English, guided by a family member and reviewed by a speech therapist.

Team: Ebin A, Akash Roshan S, Jeswin A H (Code Guardians, St. Xavier's Catholic College of Engineering, Nagercoil).

## What this repository holds

| Where | What |
|---|---|
| `main` | The Vernacura Flutter app (Android, with web and desktop targets). This is the product we are taking forward. |
| `web-prototype` branch | The voice-first web prototype built for the Scaler x Wispr "India Runs on Voice" hackathon, Round 2: hands-free practice by the parent's voice, scored on the device against the parent's own recording. |
| `round2-submission` tag | The web prototype exactly as submitted for Round 2. |

## History

- **29 to 30 November 2026:** the web prototype for Round 2 (branch `web-prototype`).
- **December 2026:** built the **Vernacura** Flutter app on `main` — featuring the accessible design, Tamil and English content, the intake questionnaire, the children's, aphasia, and oral-cancer packs, Family Voice, and Jitsi therapist video calls — with the web prototype's voice-first features coming in next.

## Running the app

Needs the Flutter SDK (Dart 3).

```
flutter pub get
flutter run
```

- Sign-in and data use Firebase (Auth and Firestore). `firestore.rules` holds the access rules.
- Video calls use Jitsi Meet. The server can be changed with `--dart-define=JITSI_SERVER_URL=...`; see `docs/video-calls.md`.
- Server-side scoring is optional. Point the app at it with `--dart-define=API_BASE_URL=...`.

## Tests

```
flutter test
```

## License

MIT
