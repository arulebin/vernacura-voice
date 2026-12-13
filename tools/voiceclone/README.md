# Voice server: new practice words in the parent's own voice

A small local server that makes a practice word the parent never recorded, in the parent's own voice, from a few of the words they did record. It runs on a laptop with an NVIDIA GPU next to the app. It is a demo of the next step for Family Voice, not part of the phone app: the phone app works without it.

It uses **IndicF5** by AI4Bharat, an open-source text-to-speech model for Indian languages that copies the voice of a short reference recording.

| File | What it is |
|---|---|
| `server.py` | The HTTP server the app talks to (`GET /health`, `POST /clone`), on `http://127.0.0.1:8765`, this machine only |
| `clone_words.py` | Loads the model from `model/` and makes one word (`generate`); also a command-line tool that writes two takes per word |
| `demo.py` | Stand-alone live demo: record one sentence from the laptop mic, then hear six new words in that voice |
| `run_server.cmd`, `run_demo.cmd` | Windows launchers: UTF-8 console, offline Hugging Face mode, the `.venv` Python |

The model weights (`model/`), the virtual environment (`.venv/`) and the demo's recordings (`live/`, `test/`) are not in the repository (see `.gitignore`).

## Setup (Windows, NVIDIA GPU)

1. **Accept the model's terms.** IndicF5 is released under the MIT licence, but the weights are gated on Hugging Face: open [ai4bharat/IndicF5](https://huggingface.co/ai4bharat/IndicF5), sign in and accept the terms. Then sign in from the command line:

   ```
   pip install -U huggingface_hub
   hf auth login
   ```

2. **Make a Python 3.10 environment with uv** in this folder:

   ```
   cd tools/voiceclone
   uv venv --python 3.10 .venv
   .venv\Scripts\activate
   ```

3. **Install the pinned packages.** The model code needs older versions of several libraries:

   ```
   uv pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
   uv pip install "transformers<4.50" "datasets<3.3" "numpy<=1.26.4" soundfile sounddevice
   ```

4. **Install the IndicF5 code** from a clone of the repository:

   ```
   git clone https://github.com/AI4Bharat/IndicF5 src
   uv pip install ./src
   ```

5. **Download the weights** to `tools/voiceclone/model` (gitignored):

   ```
   hf download ai4bharat/IndicF5 --local-dir model
   ```

   `clone_words.py` loads the model from `model/` and serves the model code's own file downloads from that folder, so the launchers can run with `HF_HUB_OFFLINE=1` and nothing is downloaded again.

6. **Start the server:**

   ```
   run_server.cmd
   ```

   It prints `Voice server ready on http://127.0.0.1:8765` once the model has loaded. Without a GPU it falls back to the CPU, which is much slower.

## API

`GET /health`

```
{"ok": true, "device": "cuda"}
```

`ok` is true once the model has loaded.

`POST /clone` (JSON, at most 8 MB)

```
{
  "refs": [ {"text": "அம்மா", "wav": "<base64 WAV>"}, ... ],
  "word": "தண்ணீர்"
}
```

- `refs`: the parent's own recordings with their text, up to 5 are used. Each is trimmed of silence, peak-normalised and joined into one reference clip with short pauses between; the texts are joined the same way. A recording shorter than 0.15 s of speech is refused. The joined clip is cached in the system temp folder by content, so a second word in the same voice reuses it.
- `word`: the word to make, at most 40 characters.
- Answer: `audio/wav`, 16 kHz mono 16-bit PCM, the same format as a Family Voice recording.
- Errors: 400 with `{"error": "..."}` for bad input or unreadable audio, 413 for an empty or oversized body, 500 when the model fails on the word. One word is made at a time (a lock around the GPU).

The server sends CORS headers (including Chrome's private-network header), so the web build of the app in Chrome can call it on `localhost`.

## The short-word speed fix

IndicF5 decides how long the new speech should be from the reference: the reference's length times (UTF-8 bytes of the new text / bytes of the reference text), divided by a speed setting. For a one-syllable word such as "பூ" that gives about 0.4 s, and the result comes out garbled. `generate()` in `clone_words.py` therefore lowers the speed for short words so that each lasts at least 0.7 s (`min_seconds`). Longer words are made at normal speed. The seed is fixed per word, so the same word comes out the same way each time.

## How we checked it

We scored the made words with the app's own child scorer (MFCC + vocal-tract warps + DTW, see the main README). A cloned "அம்மா" scored 100 against the speaker's real "அம்மா" and 0 to 39 against their other words; a cloned "மீன்" scored 100 against the real "மீன்" and 0 against a different word. That shows the made word sounds like the same word in the same voice to our scorer. It is a check on a handful of words in our own voices, not a listening test with families.

A word takes about 15 seconds on the laptop GPU we used.

## In the app

The Family Voice page (`lib/ui/practice/voice_clone_card.dart`, client in `lib/logic/voice_clone_client.dart`) checks `GET /health` quietly when it opens, at `VOICE_CLONE_URL` (default `http://127.0.0.1:8765`; change it with `--dart-define=VOICE_CLONE_URL=...`). Only when the server answers does it show **"Make more words in my voice"**.

- It needs at least 3 words recorded in the parent's own voice. Sample voices and made words do not count as references.
- It sends take 1 and the text of up to 5 of those words, and lists the words not recorded yet; the parent picks up to 10.
- The words are made one by one, with progress and a "Stop after this word" button. Each request waits up to 60 seconds.
- The parent listens to every made word and chooses to keep it or not. A kept word is saved as take 1 and labelled "made from your voice".
- If the server stops answering, times out or returns something that is not usable audio, the card says so; nothing is saved.

## Consent rules

- **Own voice only.** Make words only in the voice of the person using the app, with their agreement. Never clone someone else's voice.
- **The parent approves every word.** Nothing a model makes is used until the parent has heard it and chosen to keep it.
- **Labelled.** Made words are marked "made from your voice" in the app, so the parent and the therapist know which recordings are real.
- **For their own child's practice.** The recordings stay on the device; the server keeps only a temporary reference clip in the system temp folder and no copy of the made words.

AI4Bharat's model terms also apply.
