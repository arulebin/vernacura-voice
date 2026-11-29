// Microphone capture with voice-onset detection (browser only).
// Raw PCM comes from an AudioWorklet (inlined as a Blob URL module) or, where audioWorklet is
// missing, a ScriptProcessorNode. Audio is cut into 20 ms frames; a rolling 200 ms pre-roll is kept
// so the first consonant of a word is never clipped. Every result is mono 16 kHz Float32Array.
import { resample, concat, TARGET_RATE } from './dsp.js';

const FRAME_MS = 20;
const PREROLL_FRAMES = 200 / FRAME_MS; // 10
const ONSET_FRAMES = 100 / FRAME_MS; // 5 consecutive loud frames = ~100 ms of voice
const POSTROLL_FRAMES = 200 / FRAME_MS; // trailing silence kept after speech
const HISTORY_FRAMES = 150; // ~3 s of frame levels for the running noise-floor estimate
const MIN_ONSET_DB = -50;
const ONSET_ABOVE_FLOOR_DB = 10;
const LEVEL_EVERY_MS = 50;
const NOISE_FRESH_MS = 20000; // a measureNoise() result is trusted this long
const NOISE_PERCENTILE = 0.3; // measureNoise reports the 30th-percentile frame level

const WORKLET_SOURCE = `
class VernacuraTap extends AudioWorkletProcessor {
  constructor() { super(); this.size = 1024; this.buf = new Float32Array(this.size); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.size) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('vernacura-tap', VernacuraTap);
`;

function frameDb(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return 10 * Math.log10(sum / Math.max(1, frame.length) + 1e-18);
}

function percentile(values, p) {
  if (!values.length) return -90;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

// Windowed-sinc low-pass (Blackman) at ~0.45 × 16 kHz, applied before downsampling so that
// 8–24 kHz content does not alias into the band the scorer's MFCCs look at.
const firCache = new Map();
function lowpassTaps(fromRate, cutoffHz = 7200, taps = 63) {
  const key = `${fromRate}:${cutoffHz}:${taps}`;
  if (firCache.has(key)) return firCache.get(key);
  const fc = cutoffHz / fromRate;
  const m = taps - 1;
  const h = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - m / 2;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / m) + 0.08 * Math.cos((4 * Math.PI * i) / m);
    h[i] = sinc * w;
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  firCache.set(key, h);
  return h;
}

function lowpass(input, h) {
  const n = input.length;
  const half = (h.length - 1) / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k < h.length; k++) {
      const j = i + k - half;
      if (j >= 0 && j < n) acc += input[j] * h[k];
    }
    out[i] = acc;
  }
  return out;
}

/** Native-rate frames → 16 kHz mono. */
function to16k(frames, fromRate) {
  const pcm = concat(frames);
  if (fromRate === TARGET_RATE) return pcm;
  const filtered = fromRate > TARGET_RATE ? lowpass(pcm, lowpassTaps(fromRate)) : pcm;
  return resample(filtered, fromRate, TARGET_RATE);
}

export class Mic {
  /** Ask for the microphone (call from a user tap). Rejects if permission is denied. */
  static async open() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone not available (needs HTTPS or localhost)');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    const mic = new Mic(stream, ctx);
    try {
      await mic._init();
    } catch (e) {
      mic.close();
      throw e;
    }
    return mic;
  }

  constructor(stream, ctx) {
    this.stream = stream;
    this.ctx = ctx;
    this.sampleRate = ctx.sampleRate;
    this.frameSize = Math.round((ctx.sampleRate * FRAME_MS) / 1000);
    this._pending = new Float32Array(this.frameSize);
    this._pendingN = 0;
    this._ring = []; // last PREROLL_FRAMES frames (Float32Array, native rate)
    this._levels = []; // last HISTORY_FRAMES frame levels (dBFS)
    this._job = null;
    this._noise = null; // { db, at }
    this._closed = false;
    this._nodes = [];
  }

  async _init() {
    const ctx = this.ctx;
    // Mic.open() runs inside the user's tap, so resuming here satisfies the autoplay policy.
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(this.stream);
    const sink = ctx.createGain();
    sink.gain.value = 0; // nodes must reach the destination to be pulled; keep them silent
    sink.connect(ctx.destination);
    let tap = null;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
        tap = new AudioWorkletNode(ctx, 'vernacura-tap', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          channelCount: 1,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
        tap.port.onmessage = (e) => this._onSamples(e.data);
      } catch (e) {
        console.warn('[mic] AudioWorklet failed, using ScriptProcessor', e);
        tap = null;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!tap) {
      tap = ctx.createScriptProcessor(2048, 1, 1);
      tap.onaudioprocess = (e) => this._onSamples(Float32Array.from(e.inputBuffer.getChannelData(0)));
    }
    source.connect(tap);
    tap.connect(sink);
    this._nodes = [source, tap, sink];
    for (const track of this.stream.getAudioTracks()) {
      track.addEventListener('ended', () => this._endJob('track-ended'));
    }
  }

  _onSamples(chunk) {
    if (this._closed) return;
    let i = 0;
    while (i < chunk.length) {
      const take = Math.min(this.frameSize - this._pendingN, chunk.length - i);
      this._pending.set(chunk.subarray(i, i + take), this._pendingN);
      this._pendingN += take;
      i += take;
      if (this._pendingN === this.frameSize) {
        const frame = this._pending;
        this._pending = new Float32Array(this.frameSize);
        this._pendingN = 0;
        this._onFrame(frame);
      }
    }
  }

  _onFrame(frame) {
    const db = frameDb(frame);
    this._levels.push(db);
    if (this._levels.length > HISTORY_FRAMES) this._levels.shift();
    if (this._job) {
      try {
        this._job.onFrame(frame, db);
      } catch (e) {
        console.error('[mic] frame handler failed', e);
        this._endJob('error');
      }
    }
    this._ring.push(frame);
    if (this._ring.length > PREROLL_FRAMES) this._ring.shift();
  }

  /** Noise floor used for onset: a fresh measureNoise() result, else the quiet end of recent frames. */
  _floorDb() {
    if (this._noise && Date.now() - this._noise.at < NOISE_FRESH_MS) return this._noise.db;
    return percentile(this._levels, 0.2);
  }

  _threshold(onsetDb) {
    if (Number.isFinite(onsetDb)) return onsetDb;
    return Math.max(this._floorDb() + ONSET_ABOVE_FLOOR_DB, MIN_ONSET_DB);
  }

  _levelReporter(onLevel) {
    if (typeof onLevel !== 'function') return () => {};
    const every = Math.max(1, Math.round(LEVEL_EVERY_MS / FRAME_MS)) * FRAME_MS;
    let elapsed = 0;
    let peak = -120;
    return (db) => {
      peak = Math.max(peak, db);
      elapsed += FRAME_MS;
      if (elapsed >= every - FRAME_MS / 2) {
        try {
          onLevel(peak);
        } catch {
          /* UI errors must not break capture */
        }
        elapsed = 0;
        peak = -120;
      }
    };
  }

  /** Start a job; a job in progress is ended first. `make(finish)` returns { onFrame, end(reason) }. */
  _startJob(make, safetyMs) {
    this._endJob('replaced');
    if (this._closed) return Promise.reject(new Error('Mic is closed'));
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return new Promise((resolve) => {
      let timer = null;
      const job = make((value) => {
        if (this._job === job) this._job = null;
        clearTimeout(timer);
        resolve(value);
      });
      this._job = job;
      // If audio stops flowing (tab hidden, device lost), end on wall-clock time anyway.
      timer = setTimeout(() => this._endJob('timeout'), safetyMs);
    });
  }

  _endJob(reason) {
    const job = this._job;
    if (job) {
      this._job = null;
      job.end(reason);
    }
  }

  /**
   * Background noise over the next `ms` of input, in dBFS. Also becomes the floor for onset
   * detection. Room noise is what stays loud the whole time (a fan, a TV), so this reports the
   * quiet end of the 20 ms frame levels instead of the mean: a parent or child speaking during
   * the check must not make the room count as noisy.
   */
  measureNoise(ms = 1000) {
    const need = Math.max(1, Math.round(ms / FRAME_MS));
    return this._startJob((finish) => {
      const levels = [];
      const done = () => {
        const db = levels.length ? percentile(levels, NOISE_PERCENTILE) : percentile(this._levels, 0.5);
        this._noise = { db, at: Date.now() };
        finish(db);
      };
      return {
        onFrame: (frame) => {
          levels.push(frameDb(frame));
          if (levels.length >= need) done();
        },
        end: done,
      };
    }, ms + 2000);
  }

  /**
   * Wait up to waitMs for a voice onset, then record until endSilenceMs of quiet or maxSpeechMs.
   * Resolves { status:'ok', pcm } (16 kHz, with 200 ms pre-roll) or { status:'silence', pcm: empty }.
   */
  recordUtterance({ waitMs = 6000, maxSpeechMs = 4000, endSilenceMs = 1000, onsetDb, onLevel } = {}) {
    const threshold = this._threshold(onsetDb);
    const level = this._levelReporter(onLevel);
    const waitFrames = Math.ceil(waitMs / FRAME_MS);
    const maxFrames = Math.ceil(maxSpeechMs / FRAME_MS);
    const silenceFrames = Math.max(1, Math.ceil(endSilenceMs / FRAME_MS));
    const rate = this.sampleRate;
    const history = this._ring.slice(); // frames from just before the call count as pre-roll
    return this._startJob((finish) => {
      let seen = 0;
      let loudRun = 0;
      let speaking = false;
      let captured = null;
      let spoken = 0;
      let quiet = 0;
      const done = () => {
        if (!speaking) return finish({ status: 'silence', pcm: new Float32Array(0) });
        const keep = Math.max(0, quiet - POSTROLL_FRAMES); // drop trailing silence beyond 200 ms
        const frames = keep ? captured.slice(0, captured.length - keep) : captured;
        finish({ status: 'ok', pcm: to16k(frames, rate) });
      };
      return {
        onFrame: (frame, db) => {
          level(db);
          const loud = db >= threshold;
          if (!speaking) {
            seen++;
            history.push(frame);
            if (history.length > PREROLL_FRAMES + ONSET_FRAMES) history.shift();
            loudRun = loud ? loudRun + 1 : 0;
            if (loudRun >= ONSET_FRAMES) {
              speaking = true;
              captured = history.slice(); // 200 ms pre-roll + the onset frames
              spoken = loudRun;
            } else if (seen >= waitFrames) {
              done();
            }
            return;
          }
          captured.push(frame);
          spoken++;
          quiet = loud ? 0 : quiet + 1;
          if (quiet >= silenceFrames || spoken >= maxFrames) done();
        },
        end: done,
      };
    }, waitMs + maxSpeechMs + 3000);
  }

  /**
   * Free recording (parent note, therapist reply) until stop(), maxMs, or endSilenceMs of quiet
   * after some speech. If nobody speaks at all it gives up after max(endSilenceMs, 8 s).
   * Pass endSilenceMs: 0 (or Infinity) to end only on stop()/maxMs. minMs: quiet never ends
   * the recording before this much time (a parent pausing to think is not done). Returns 16 kHz PCM.
   */
  recordFree({ maxMs = 60000, endSilenceMs = 3000, minMs = 0, onLevel } = {}) {
    const threshold = this._threshold();
    const level = this._levelReporter(onLevel);
    const maxFrames = Math.ceil(maxMs / FRAME_MS);
    const autoEnd = Number.isFinite(endSilenceMs) && endSilenceMs > 0;
    const silenceFrames = autoEnd ? Math.ceil(endSilenceMs / FRAME_MS) : Infinity;
    const noSpeechFrames = autoEnd ? Math.ceil(Math.max(endSilenceMs, 8000, minMs) / FRAME_MS) : Infinity;
    const minFrames = Math.ceil(Math.max(0, minMs) / FRAME_MS);
    const rate = this.sampleRate;
    const captured = this._ring.slice();
    return this._startJob((finish) => {
      let frames = 0;
      let loudRun = 0;
      let heard = false;
      let quiet = 0;
      const done = () => {
        const keep = heard ? Math.max(0, quiet - POSTROLL_FRAMES) : 0;
        const out = keep ? captured.slice(0, captured.length - keep) : captured;
        finish(to16k(out, rate));
      };
      return {
        onFrame: (frame, db) => {
          level(db);
          captured.push(frame);
          frames++;
          const loud = db >= threshold;
          loudRun = loud ? loudRun + 1 : 0;
          if (loudRun >= ONSET_FRAMES) heard = true;
          quiet = loud ? 0 : quiet + 1;
          if (frames >= maxFrames) return done();
          if (frames >= minFrames && (heard ? quiet >= silenceFrames : frames >= noSpeechFrames)) done();
        },
        end: done,
      };
    }, maxMs + 3000);
  }

  /** End the recording in progress now; its promise resolves with what was captured. */
  stop() {
    this._endJob('stop');
  }

  close() {
    if (this._closed) return;
    this._endJob('close');
    this._closed = true;
    for (const node of this._nodes) {
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
      if (node.port) node.port.onmessage = null;
      if ('onaudioprocess' in node) node.onaudioprocess = null;
    }
    this._nodes = [];
    for (const track of this.stream.getTracks()) {
      try {
        track.stop();
      } catch {
        /* ignore */
      }
    }
    if (this.ctx.state !== 'closed') this.ctx.close().catch(() => {});
  }
}
