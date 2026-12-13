"""Make Family Voice takes for new words in a parent's own voice (IndicF5).

Usage:
  python clone_words.py --ref ref.wav --ref-text "அம்மா அப்பா மீன் பால் பூ" \
      --out out_dir தண்ணீர் பழம் நாய்

Writes <out>/<word>-1.wav and <word>-2.wav (16 kHz mono, 16-bit), two takes
per word, the same shape as a parent's recording. Clone only a voice whose
owner has agreed (AI4Bharat's terms, and ours: the parent's own voice, for
their own child's practice). Every generated word is still played to the
parent for approval before the app uses it.
"""
import argparse
import os
import time

import numpy as np
import soundfile as sf
import torch
import huggingface_hub

MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "model")

# IndicF5's model code fetches its own files with hf_hub_download(<repo>, ...).
# Serve those from the copy already downloaded to MODEL_DIR instead of
# downloading them again into the Hugging Face cache on C:.
_hub_download = huggingface_hub.hf_hub_download


def _local_first(repo_id, filename, *args, **kwargs):
    local = os.path.join(MODEL_DIR, filename)
    if os.path.isfile(local):
        return local
    return _hub_download(repo_id, filename, *args, **kwargs)


huggingface_hub.hf_hub_download = _local_first

from transformers import AutoModel  # noqa: E402  (after the patch above)


def to_16k(audio, rate: int = 24000) -> np.ndarray:
    """Band-limited resample to 16 kHz (a plain linear resample adds
    high-frequency artefacts that make a voice sound harsh), edge silence
    trimmed, peak-normalised."""
    import torchaudio.functional as AF
    audio = np.asarray(audio)
    if audio.dtype == np.int16:
        audio = audio.astype(np.float32) / 32768.0
    x = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32).reshape(-1))
    if rate != 16000:
        x = AF.resample(x, rate, 16000)
    out = x.numpy()
    # trim leading/trailing near-silence (keeps 80 ms)
    frame = 320
    n = len(out) // frame
    if n:
        e = np.sqrt((out[: n * frame].reshape(n, frame) ** 2).mean(1))
        v = np.where(e > max(1e-4, e.max() * 0.05))[0]
        if len(v):
            pad = 1280
            out = out[max(0, v[0] * frame - pad): (v[-1] + 1) * frame + pad]
    peak = float(np.max(np.abs(out))) or 1.0
    return (out / peak * 0.9).astype(np.float32)


def load_model():
    device = "cuda" if torch.cuda.is_available() else "cpu"
    t0 = time.time()
    model = AutoModel.from_pretrained(MODEL_DIR, trust_remote_code=True).to(device)
    print(f"model loaded on {device} in {time.time() - t0:.1f}s", flush=True)
    return model


# Quality settings. F5 refines the speech in NFE_STEPS passes: 32 is the
# model's default, more is slower but cleaner and closer to the reference.
NFE_STEPS = 48
CFG_STRENGTH = 2.0


def generate(model, word, ref, ref_text, min_seconds=0.7, seed=1):
    """One take of `word` (a word or a sentence) in the voice of `ref`,
    as 16 kHz float32 audio.

    IndicF5 sizes the new speech from the reference: its length times
    (UTF-8 bytes of the new text / bytes of the reference text) / speed.
    A one-syllable word like "பூ" then gets ~0.4 s and comes out garbled,
    so short words are slowed down to last at least `min_seconds`.
    """
    from f5_tts.infer.utils_infer import infer_process, preprocess_ref_audio_text

    estimate = sf.info(ref).duration * len(word.encode("utf-8")) / len(ref_text.encode("utf-8"))
    speed = min(1.0, estimate / min_seconds)
    torch.manual_seed(seed * 7919 + len(word))
    ref_audio, ref_txt = preprocess_ref_audio_text(ref, ref_text, show_info=lambda *_: None)
    device = next(model.ema_model.parameters()).device
    audio, rate, _ = infer_process(
        ref_audio, ref_txt, word, model.ema_model, model.vocoder,
        mel_spec_type="vocos", speed=speed, device=device,
        # Sentences (family lines) are long: the default steps keep them
        # under ~25 s; single words get the extra steps.
        nfe_step=NFE_STEPS if len(word) <= 12 else 32, cfg_strength=CFG_STRENGTH, show_info=lambda *_: None,
        progress=None,
    )
    return to_16k(audio, rate)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref", required=True, help="parent's reference recording (a few seconds)")
    ap.add_argument("--ref-text", required=True, help="exactly what is said in --ref")
    ap.add_argument("--out", required=True)
    ap.add_argument("--takes", type=int, default=2)
    ap.add_argument("--min-seconds", type=float, default=0.7,
                    help="slow short words down to at least this long")
    ap.add_argument("words", nargs="+")
    a = ap.parse_args()

    os.makedirs(a.out, exist_ok=True)
    model = load_model()
    for word in a.words:
        for take in range(1, a.takes + 1):
            t = time.time()
            audio = generate(model, word, a.ref, a.ref_text, a.min_seconds, take)
            path = os.path.join(a.out, f"{word}-{take}.wav")
            sf.write(path, audio, 16000, subtype="PCM_16")
            print(f"{word} take {take}: {time.time() - t:.1f}s -> {path}", flush=True)


if __name__ == "__main__":
    main()
