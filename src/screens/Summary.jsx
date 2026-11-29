// Session summary (parent view): numbers live here, never on the child's screen.
// Then the spoken note: how_today → dictation + free recording in parallel →
// transcript → send_ask → yes/no (spoken or tapped) → upload → sent.

import { useEffect, useRef, useState } from 'react';
import { weeklyGoal, markSessionSent } from '../store/db.js';
import { postSession } from '../api.js';
import { encodeWav, toBase64 } from '../audio/wav.js';
import { say } from '../voice/speak.js';
import { listenForCommand, dictate, speechSupported } from '../voice/commands.js';
import * as voiceCommands from '../voice/commands.js';
import { Phrase, LevelMeter, useLevel, useAnswer, stopListeningIfPossible } from './Practice.jsx';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wavB64 = (pcm) => toBase64(encodeWav(pcm, 16000));

function stopDictationIfPossible() {
  try {
    voiceCommands.stopDictation?.();
  } catch {
    /* ignore */
  }
}

export default function Summary({ session, family, settings, mic, ensureMic, onHome }) {
  const [goal, setGoal] = useState({ days: 0, goal: 5 });
  const [step, setStep] = useState('idle'); // idle | asking | recording | review | sending | sent | failed | skipped
  const [phrase, setPhrase] = useState(null);
  const [transcript, setTranscript] = useState('');
  const [partial, setPartial] = useState('');
  const transcriptRef = useRef('');
  transcriptRef.current = transcript;
  const [meterRef, onLevel] = useLevel();
  const [waitTap, answer] = useAnswer();
  const micRef = useRef(mic);
  const noteRef = useRef(null);
  const alive = useRef(true);
  const started = useRef(false);
  const busy = useRef(false); // one note flow at a time (auto-start vs. a tap)

  useEffect(() => {
    weeklyGoal().then(setGoal).catch(() => {});
  }, []);

  useEffect(
    () => () => {
      alive.current = false;
      micRef.current?.stop();
      stopDictationIfPossible();
      answer(null);
    },
    [answer],
  );

  const speak = async (id) => {
    setPhrase(id);
    await say(id);
  };

  const send = async (text) => {
    setStep('sending');
    const clips = {};
    for (const [wordId, pcm] of Object.entries(session.bestClips || {})) {
      if (pcm?.length) clips[wordId] = wavB64(pcm);
    }
    const res = await postSession({
      family,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      results: session.results,
      transcript: text || '',
      ...(noteRef.current?.length ? { noteWav: wavB64(noteRef.current) } : {}),
      bestClips: clips,
    });
    if (!alive.current) return;
    if (res?.id) {
      markSessionSent(session.id).catch(() => {});
      setStep('sent');
      await speak('sent');
    } else {
      setStep('failed');
    }
  };

  const askToSend = async (text) => {
    setStep('review');
    await speak('send_ask');
    if (!alive.current) return;
    const tap = waitTap();
    const spoken = listenForCommand(['yes', 'no'], { ms: 5000 })
      .then((r) => r?.command || null)
      .catch(() => null);
    let choice = await Promise.race([spoken, tap]);
    if (!choice) choice = await tap;
    stopListeningIfPossible();
    if (!alive.current || !choice) return;
    if (choice === 'yes') await send(transcriptRef.current || text);
    else setStep('skipped');
  };

  const recordNote = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await recordNoteFlow();
    } finally {
      busy.current = false;
    }
  };

  const recordNoteFlow = async () => {
    setStep('asking'); // hides "Record a note" before the mic is even open
    const m = micRef.current || (await ensureMic());
    if (!alive.current) return;
    if (!m) {
      setStep('idle');
      return;
    }
    micRef.current = m;
    await speak('how_today');
    if (!alive.current) return;
    setStep('recording');
    setPartial('');
    let latest = '';
    const dictation = speechSupported()
      ? dictate({ lang: 'ta-IN', maxMs: 60000, onPartial: (t) => setPartial((latest = t || '')) }).catch(() => '')
      : Promise.resolve('');
    const pcm = await m.recordFree({ maxMs: 60000, endSilenceMs: 3000, onLevel });
    stopDictationIfPossible();
    const text = await Promise.race([dictation, sleep(2000).then(() => latest)]);
    if (!alive.current) return;
    noteRef.current = pcm;
    setTranscript((text || latest || '').trim());
    await askToSend((text || latest || '').trim());
  };

  // Hands-free: the note flow starts by itself once the summary is up.
  useEffect(() => {
    if (!session || started.current) return;
    started.current = true;
    const t = setTimeout(() => recordNote(), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  if (!session) {
    return (
      <main className="screen summary">
        <p className="hint">No words were practised this time.</p>
        <button className="btn btn-primary" onClick={onHome}>
          Home
        </button>
      </main>
    );
  }

  const minutes = Math.max(1, Math.round((session.endedAt - session.startedAt) / 60000));

  return (
    <main className="screen summary">
      <header className="bar">
        <h1>Today's practice</h1>
        <button className="btn btn-quiet" onClick={onHome}>
          Home →
        </button>
      </header>

      <p className="summary-meta">
        {session.results.length} words · about {minutes} min · this week {Math.min(goal.days, goal.goal)}/{goal.goal} days
      </p>

      <table className="results">
        <thead>
          <tr>
            <th scope="col">Word</th>
            <th scope="col">Tries</th>
            <th scope="col">Best</th>
          </tr>
        </thead>
        <tbody>
          {session.results.map((r) => (
            <tr key={r.wordId}>
              <td>
                <span className="res-emoji" aria-hidden="true">
                  {r.emoji}
                </span>{' '}
                <span lang="ta">{r.label}</span>
              </td>
              <td>{r.tries}</td>
              <td>
                {r.best == null ? '—' : r.best}
                {r.override && <span className="badge" title="You marked an attempt correct">✓ you</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">Scores compare your child's voice with your own recording. They are a guide, not a test.</p>

      <section className="note">
        <h2>Voice note for the therapist</h2>
        <Phrase id={phrase} showEnglish={settings.showEnglish} />
        {(step === 'recording' || step === 'asking') && <LevelMeter meterRef={meterRef} />}
        {step === 'recording' && (
          <>
            <p className="transcript live" lang="ta">
              {partial || '…'}
            </p>
            <button className="btn btn-secondary" onClick={() => micRef.current?.stop()}>
              ■ Done talking
            </button>
          </>
        )}
        {['review', 'sending', 'sent', 'failed', 'skipped'].includes(step) && (
          <label className="field">
            <span>What we heard (you can fix it)</span>
            <textarea
              lang="ta"
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={speechSupported() ? '' : 'Typing is optional; your voice note is attached.'}
              disabled={step === 'sending' || step === 'sent'}
            />
          </label>
        )}
        {step === 'review' && (
          <div className="row yes-no">
            <button className="btn btn-yes" onClick={() => answer('yes')}>
              ✓ <span lang="ta">அனுப்பு</span> {settings.showEnglish && <small>Send</small>}
            </button>
            <button className="btn btn-no" onClick={() => answer('no')}>
              ✗ <span lang="ta">வேண்டாம்</span> {settings.showEnglish && <small>Don't send</small>}
            </button>
          </div>
        )}
        {step === 'sending' && <p className="hint">Sending…</p>}
        {step === 'sent' && <p className="ok">Sent to the therapist ✓</p>}
        {step === 'failed' && (
          <div className="row">
            <p className="error">Couldn't reach the server.</p>
            <button className="btn btn-primary" onClick={() => send(transcript)}>
              Try again
            </button>
          </div>
        )}
        {step === 'skipped' && (
          <div className="row">
            <button className="btn btn-secondary" onClick={() => send(transcript)}>
              Send after all
            </button>
          </div>
        )}
        {step === 'idle' && (
          <button className="btn btn-primary" onClick={recordNote}>
            🎙️ Record a note
          </button>
        )}
      </section>

      <button className="btn btn-primary btn-wide" onClick={onHome}>
        Done
      </button>
    </main>
  );
}
