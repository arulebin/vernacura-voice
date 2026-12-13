"""Live demo: new practice words in a parent's own voice, from one short recording.

  run_demo.cmd                      record from the laptop mic, then generate
  run_demo.cmd --ref some.wav       skip recording (backup if the mic fails)

1. The parent reads one fixed sentence aloud (about 5 s).
2. An open-source Tamil voice model (IndicF5, AI4Bharat) on the laptop GPU
   makes words the parent never recorded, in that voice, and plays each one.
3. Files land in live/out/<word>.wav (16 kHz, the app's Family Voice format).

Consent: clone only your own voice, for your own child's practice. In the app
every generated word is played to the parent for approval and labelled
"made from your voice".
"""
import argparse
import os
import sys
import time

import numpy as np
import sounddevice as sd
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
LIVE = os.path.join(HERE, "live")
SENTENCE = "அம்மா அப்பா மீன் பால் பூ"
WORDS = ["தண்ணீர்", "பழம்", "நாய்", "பூனை", "பந்து", "சோறு"]
RATE = 16000


def say(msg=""):
    print(msg, flush=True)


def trim(audio, rate=RATE):
    """Cut leading and trailing silence (keeps 150 ms either side)."""
    frame = int(rate * 0.02)
    n = len(audio) // frame
    if n == 0:
        return audio
    energy = np.sqrt((audio[: n * frame].reshape(n, frame) ** 2).mean(1))
    voiced = np.where(energy > max(0.01, energy.max() * 0.08))[0]
    if len(voiced) == 0:
        return audio[:0]
    pad = int(rate * 0.15)
    return audio[max(0, voiced[0] * frame - pad): min(len(audio), (voiced[-1] + 1) * frame + pad)]


def record(seconds=7.0):
    say("\n  Read this aloud, slowly, with a small pause between words:\n")
    say(f"        {SENTENCE}")
    say("        (amma · appa · meen · paal · poo)\n")
    input("  Press Enter, then start speaking after 'GO'...")
    for n in (3, 2, 1):
        say(f"  {n}")
        time.sleep(0.6)
    say("  GO  (recording 7 seconds)")
    audio = sd.rec(int(seconds * RATE), samplerate=RATE, channels=1, dtype="float32")
    sd.wait()
    audio = trim(audio[:, 0])
    peak = float(np.max(np.abs(audio))) if len(audio) else 0.0
    if len(audio) < RATE * 1.5 or peak < 0.02:
        say("  That was too quiet or too short. Let's try once more, closer to the mic.")
        return None
    return audio / peak * 0.9


def play(audio, rate=RATE):
    sd.play(audio, rate)
    sd.wait()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref", help="use this recording of the sentence instead of the mic")
    ap.add_argument("--ref-text", default=SENTENCE)
    ap.add_argument("words", nargs="*", default=WORDS)
    a = ap.parse_args()
    os.makedirs(os.path.join(LIVE, "out"), exist_ok=True)

    say("\n=== Vernacura: new words in the parent's own voice ===")
    say("    (only with the speaker's consent; the parent approves every word)")

    # Load the model first, so the wait happens before anyone speaks.
    say("\n  Loading the voice model on the GPU...")
    import clone_words  # noqa: E402  (slow import: torch + transformers)
    model = clone_words.load_model()

    ref = a.ref
    if not ref:
        audio = None
        for _ in range(3):
            audio = record()
            if audio is not None:
                break
        if audio is None:
            say("  No usable recording. Re-run with --ref test/ref.wav for the sample voice.")
            return
        ref = os.path.join(LIVE, "ref.wav")
        sf.write(ref, audio, RATE, subtype="PCM_16")
        say(f"\n  Got {len(audio) / RATE:.1f} s. Here's what you recorded:")
        play(audio)

    say(f"\n  Making {len(a.words)} words this voice never said...\n")
    made = []
    for word in a.words:
        t = time.time()
        audio = clone_words.generate(model, word, ref, a.ref_text)
        path = os.path.join(LIVE, "out", f"{word}.wav")
        sf.write(path, audio, RATE, subtype="PCM_16")
        made.append((word, audio))
        say(f"    {word:<10} made in {time.time() - t:4.1f} s  > playing")
        play(audio)
        time.sleep(0.3)

    say(f"\n  Saved to {os.path.join(LIVE, 'out')}")
    while True:
        try:
            choice = input("\n  Enter = play all again · a word to play it · q = quit: ").strip()
        except EOFError:
            break
        if choice.lower() == "q":
            break
        for word, audio in made:
            if not choice or choice == word:
                say(f"    > {word}")
                play(audio)
                time.sleep(0.3)


if __name__ == "__main__":
    main()
