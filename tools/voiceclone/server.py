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
MAX_REFS = 5
MAX_BODY = 8 * 1024 * 1024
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


def _decode(b64):
    audio, rate = sf.read(io.BytesIO(base64.b64decode(b64)), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(1)
    if rate != RATE:
        x = np.linspace(0, len(audio) - 1, int(len(audio) * RATE / rate))
        audio = np.interp(x, np.arange(len(audio)), audio).astype(np.float32)
    return audio


def _reference(refs):
    """Join the parent's words into one clip; cached by content."""
    refs = [r for r in refs if r.get("text") and r.get("wav")][:MAX_REFS]
    if not refs:
        raise ValueError("no reference recordings")
    key = hashlib.sha1(json.dumps(refs, sort_keys=True).encode()).hexdigest()[:16]
    os.makedirs(REF_DIR, exist_ok=True)
    path = os.path.join(REF_DIR, f"{key}.wav")
    texts = [r["text"].strip() for r in refs]
    if not os.path.exists(path):
        parts = []
        for r in refs:
            a = _trim(_decode(r["wav"]))
            if len(a) < RATE * 0.15:
                raise ValueError(f"recording of {r['text']} is too short")
            parts += [a / (np.max(np.abs(a)) or 1) * 0.9, np.zeros(int(RATE * 0.35), np.float32)]
        sf.write(path, np.concatenate(parts), RATE, subtype="PCM_16")
    return path, " ".join(texts)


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
            ref, ref_text = _reference(req.get("refs") or [])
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
