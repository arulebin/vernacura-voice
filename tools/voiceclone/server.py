"""Local voice server for the Vernacura web app on this laptop.

  run_server.cmd        (http://127.0.0.1:8765, this machine only)

GET  /health  -> {"ok": true, "device": "cuda"}
POST /clone   {"refs": [{"text": "அம்மா", "wav": "<base64 WAV>"}, ...], "word": "தண்ணீர்"}
              -> audio/wav, 16 kHz mono PCM16: the word in the refs' voice

The parent's recordings are joined into one reference clip (silence trimmed,
short pauses between). Nothing is stored except a temporary reference file
per voice, so a second word in the same voice reuses it. Clone only the
voice of the person using the app, with their consent; the app asks the
parent to approve every word.
"""
import base64
import hashlib
import io
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import soundfile as sf
import torch

import clone_words  # loads torch + IndicF5 code (slow)

HOST, PORT = "127.0.0.1", 8765
RATE = 16000
MAX_REFS = 30  # the app sends all the parent's own words (up to 30)
MAX_REF_SECONDS = 12.0  # IndicF5 works best with ~5-12 s of reference
MAX_BODY = 16 * 1024 * 1024
REF_DIR = os.path.join(tempfile.gettempdir(), "vernacura-voice-refs")

_model = None
_device = "cuda" if torch.cuda.is_available() else "cpu"
_lock = threading.Lock()


def _trim(audio):
    frame = int(RATE * 0.02)
    n = len(audio) // frame
    if n == 0:
        return audio
    energy = np.sqrt((audio[: n * frame].reshape(n, frame) ** 2).mean(1))
    voiced = np.where(energy > max(0.005, energy.max() * 0.08))[0]
    if len(voiced) == 0:
        return audio[:0]
    pad = int(RATE * 0.1)
    return audio[max(0, voiced[0] * frame - pad): (voiced[-1] + 1) * frame + pad]


def _highpass(audio, cutoff=70.0):
    """Removes rumble and DC below ~70 Hz (handling and fan noise), which
    the model would otherwise copy into every word."""
    if len(audio) < 2:
        return audio
    rc = 1.0 / (2 * np.pi * cutoff)
    alpha = rc / (rc + 1.0 / RATE)
    out = np.empty_like(audio)
    prev_x = prev_y = 0.0
    for i, x in enumerate(audio):
        prev_y = alpha * (prev_y + x - prev_x)
        prev_x = x
        out[i] = prev_y
    return out


def _decode(b64):
    audio, rate = sf.read(io.BytesIO(base64.b64decode(b64)), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(1)
    if rate != RATE:
        x = np.linspace(0, len(audio) - 1, int(len(audio) * RATE / rate))
        audio = np.interp(x, np.arange(len(audio)), audio).astype(np.float32)
    return audio


def _letters(text):
    """Tamil letters (consonant/vowel code points) in text, for matching sounds."""
    return {c for c in text if "\u0b80" <= c <= "\u0bff" and c not in "\u0bcd"}


def _quality(audio):
    """Rough recording quality, higher is better: a clean, unclipped,
    normal-length word scores well; noisy, clipped or odd lengths lose."""
    frame = int(RATE * 0.02)
    n = len(audio) // frame
    if n < 5:
        return -10.0
    e = np.sqrt((audio[: n * frame].reshape(n, frame) ** 2).mean(1)) + 1e-6
    snr = 20 * np.log10(np.percentile(e, 95) / np.percentile(e, 10))  # speech vs floor
    clipped = float(np.mean(np.abs(audio) > 0.98))
    dur = len(audio) / RATE
    q = min(snr, 40.0) / 10.0                       # 0..4
    q -= 20.0 * clipped                             # clipping is very bad
    if dur < 0.3 or dur > 2.5:
        q -= 1.5                                    # mis-tap or a long ramble
    return q


_decoded = {}


def _reference(refs, word=""):
    """Builds the reference clip for one word from the parent's recordings.

    The more words the parent has recorded, the better this gets: from all
    of them we pick, for this word, the cleanest recordings and the ones
    that share sounds with it (so the model hears the parent say those
    letters), up to MAX_REF_SECONDS. The clip is cached per chosen set.
    """
    refs = [r for r in refs if r.get("text") and r.get("wav")][:MAX_REFS]
    if not refs:
        raise ValueError("no reference recordings")
    cands = []
    for r in refs:
        h = hashlib.sha1(r["wav"].encode()).hexdigest()
        if h not in _decoded:
            a = _highpass(_trim(_decode(r["wav"])))
            if len(a):
                a = a / (np.max(np.abs(a)) or 1) * 0.9
            _decoded[h] = (a, _quality(a))
        a, q = _decoded[h]
        if len(a) < RATE * 0.15:
            continue  # a mis-tap: skip it
        cands.append((r["text"].strip(), h, a, q))
    if not cands:
        raise ValueError("the recordings are too short")
    want = _letters(word)

    def rank(c):
        shared = len(want & _letters(c[0]))
        return c[3] + 1.5 * shared

    chosen, total = [], 0.0
    for c in sorted(cands, key=rank, reverse=True):
        if chosen and total + len(c[2]) / RATE > MAX_REF_SECONDS:
            continue
        chosen.append(c)
        total += len(c[2]) / RATE + 0.35
    key = "v3-" + hashlib.sha1("|".join(c[1] for c in chosen).encode()).hexdigest()[:16]
    os.makedirs(REF_DIR, exist_ok=True)
    path = os.path.join(REF_DIR, f"{key}.wav")
    if not os.path.exists(path):
        parts = []
        for c in chosen:
            parts += [c[2], np.zeros(int(RATE * 0.35), np.float32)]
        sf.write(path, np.concatenate(parts).astype(np.float32), RATE, subtype="PCM_16")
    print(f"  {word}: reference from {len(chosen)} of {len(cands)} recordings, {total:.1f}s", flush=True)
    return path, " ".join(c[0] for c in chosen)


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome's Private Network Access preflight for localhost.
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/") == "/health":
            self._json(200, {"ok": _model is not None, "device": _device})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/clone":
            return self._json(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length <= 0 or length > MAX_BODY:
                return self._json(413, {"error": "request too large or empty"})
            req = json.loads(self.rfile.read(length))
            word = str(req.get("word", "")).strip()
            if not word or len(word) > 40:
                return self._json(400, {"error": "word missing or too long"})
            ref, ref_text = _reference(req.get("refs") or [], word)
        except (ValueError, KeyError, json.JSONDecodeError) as e:
            return self._json(400, {"error": str(e)})
        except Exception as e:  # unreadable audio etc.
            return self._json(400, {"error": f"could not read recordings: {e}"})
        try:
            t = time.time()
            with _lock:  # one GPU job at a time
                audio = clone_words.generate(_model, word, ref, ref_text)
            buf = io.BytesIO()
            sf.write(buf, audio, RATE, format="WAV", subtype="PCM_16")
            body = buf.getvalue()
            print(f"  made {word} in {time.time() - t:.1f}s", flush=True)
        except Exception as e:
            print(f"  failed {word}: {e}", flush=True)
            return self._json(500, {"error": "the voice model failed on this word"})
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass  # quiet; we print our own lines


def main():
    global _model
    sys.stdout.reconfigure(encoding="utf-8")
    _model = clone_words.load_model()
    print(f"Voice server ready on http://{HOST}:{PORT}  (Ctrl+C to stop)", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
