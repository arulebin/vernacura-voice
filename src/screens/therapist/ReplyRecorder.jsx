// Record a voice reply with the microphone, preview it, then send it to the family.
import { useEffect, useRef, useState } from 'react';
import { Mic } from '../../audio/recorder.js';
import { encodeWav, toBase64 } from '../../audio/wav.js';
import { apiFetch, AuthError, clamp, isNum, networkMessage, REPLY_MAX_MS } from './lib.js';

function micMessage(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Microphone access was blocked. Allow the microphone for this site and try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (name === 'NotReadableError') return 'The microphone is being used by another app. Close it and try again.';
  return `Could not record: ${(err && err.message) || 'unknown error'}.`;
}

const maxSeconds = Math.round(REPLY_MAX_MS / 1000);

export default function ReplyRecorder({ sessionId, pin, onAuthFail, onSent }) {
  // idle | opening | recording | preview | sending | sent
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [seconds, setSeconds] = useState(0);
  const micRef = useRef(null);
  const wavRef = useRef(null);
  const lengthRef = useRef(0);
  const meterRef = useRef(null);
  const mountedRef = useRef(true);
  const urlRef = useRef('');

  const closeMic = () => {
    const mic = micRef.current;
    micRef.current = null;
    if (mic) {
      try {
        mic.close();
      } catch {
        /* already closed */
      }
    }
  };

  const clearPreview = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = '';
    wavRef.current = null;
    setPreviewUrl('');
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const mic = micRef.current;
      if (mic) {
        try {
          mic.stop();
        } catch {
          /* ignore */
        }
      }
      closeMic();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  // Elapsed-time counter while recording.
  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const started = Date.now();
    setSeconds(0);
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(id);
  }, [phase]);

  const onLevel = (level) => {
    const el = meterRef.current;
    if (!el || !isNum(level)) return;
    // Accept either dBFS (negative) or a 0..1 linear level.
    const frac = level <= 0 ? clamp((level + 60) / 60, 0, 1) : clamp(level, 0, 1);
    el.style.transform = `scaleX(${frac.toFixed(3)})`;
  };

  const start = async () => {
    setError('');
    clearPreview();
    setPhase('opening');
    try {
      const mic = await Mic.open();
      if (!mountedRef.current) {
        mic.close();
        return;
      }
      micRef.current = mic;
      setPhase('recording');
      const pcm = await mic.recordFree({ maxMs: REPLY_MAX_MS, onLevel });
      closeMic();
      if (!mountedRef.current) return;
      if (!pcm || !pcm.length) {
        setError('Nothing was recorded. Check the microphone and try again.');
        setPhase('idle');
        return;
      }
      const wav = encodeWav(pcm);
      wavRef.current = wav;
      lengthRef.current = pcm.length / 16000;
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      urlRef.current = url;
      setPreviewUrl(url);
      setPhase('preview');
    } catch (err) {
      closeMic();
      if (!mountedRef.current) return;
      setError(micMessage(err));
      setPhase('idle');
    }
  };

  const stop = () => {
    const mic = micRef.current;
    if (mic) {
      try {
        mic.stop();
      } catch {
        closeMic();
      }
    }
  };

  const send = async () => {
    if (!wavRef.current) return;
    setError('');
    setPhase('sending');
    try {
      await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/reply`, pin, {
        method: 'POST',
        body: JSON.stringify({ wav: toBase64(wavRef.current) }),
      });
      if (!mountedRef.current) return;
      setPhase('sent');
      if (onSent) onSent();
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof AuthError) {
        if (onAuthFail) onAuthFail();
        return;
      }
      setError(`Reply not sent. ${networkMessage(err)}`);
      setPhase('preview');
    }
  };

  const discard = () => {
    clearPreview();
    setPhase('idle');
  };

  return (
    <div className="th-reply">
      {error ? (
        <p className="th-alert th-alert--error" role="alert">
          {error}
        </p>
      ) : null}

      {phase === 'idle' ? (
        <>
          <p className="th-muted">
            Speak to the parent in your own voice (up to 1 minute). They see a banner at home and hear it with one tap.
          </p>
          <button type="button" className="th-btn th-btn--primary" onClick={start}>
            🎙 Record voice reply
          </button>
        </>
      ) : null}

      {phase === 'opening' ? (
        <p className="th-muted" role="status">
          Starting the microphone…
        </p>
      ) : null}

      {phase === 'recording' ? (
        <div className="th-rec">
          <div className="th-rec__status">
            <span className="th-rec__dot" aria-hidden="true" /> <span role="status">Recording…</span>{' '}
            <span aria-hidden="true">
              {seconds}s / {maxSeconds}s
            </span>
          </div>
          <div
            className="th-rec__time"
            role="progressbar"
            aria-label="Recording time"
            aria-valuemin={0}
            aria-valuemax={maxSeconds}
            aria-valuenow={Math.min(seconds, maxSeconds)}
            aria-valuetext={`${seconds} of ${maxSeconds} seconds`}
          >
            <div className="th-rec__timefill" style={{ width: `${Math.min(100, (100 * seconds) / maxSeconds)}%` }} />
          </div>
          <div className="th-meter" aria-hidden="true">
            <div ref={meterRef} className="th-meter__fill" />
          </div>
          <button type="button" className="th-btn th-btn--stop" onClick={stop}>
            ■ Stop
          </button>
        </div>
      ) : null}

      {phase === 'preview' || phase === 'sending' ? (
        <div className="th-preview">
          <div className="th-muted">Listen before sending ({Math.round(lengthRef.current)}s):</div>
          {previewUrl ? <audio className="th-audio" controls src={previewUrl} aria-label="Your reply preview" /> : null}
          <div className="th-actions">
            <button type="button" className="th-btn th-btn--primary" onClick={send} disabled={phase === 'sending'}>
              {phase === 'sending' ? 'Sending…' : 'Send to family'}
            </button>
            <button type="button" className="th-btn" onClick={start} disabled={phase === 'sending'}>
              Record again
            </button>
            <button type="button" className="th-btn th-btn--ghost" onClick={discard} disabled={phase === 'sending'}>
              Discard
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'sent' ? (
        <div className="th-alert th-alert--ok" role="status">
          <strong>Reply sent.</strong> The family will see it on their home screen.
          {previewUrl ? <audio className="th-audio" controls src={previewUrl} aria-label="Sent reply" /> : null}
          <div className="th-actions">
            <button type="button" className="th-btn" onClick={discard}>
              Record again
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
