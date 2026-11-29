// Session summary (parent view): numbers live here, never on the child's screen.
// Then the spoken note: how_today → dictation + free recording in parallel →
// transcript → send_ask → yes/no (spoken or tapped) → upload → sent.

import { useEffect, useRef, useState } from 'react';
import { weeklyGoal, markSessionSent, saveOutbox } from '../store/db.js';
import { postSession } from '../api.js';
import { encodeWav, toBase64 } from '../audio/wav.js';
import { playPcm, stopPlayback } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { listenForCommand, dictate, speechSupported } from '../voice/commands.js';
import * as voiceCommands from '../voice/commands.js';
import { Phrase, LevelMeter, useLevel, useAnswer, stopListeningIfPossible, WordName, ScoreStars } from './Practice.jsx';
import { TX } from '../data/ui-text-parent.js';
import { T, t, label, useLang } from '../data/ui-text.js';
import { wordById } from '../data/words.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wavB64 = (pcm) => toBase64(encodeWav(pcm, 16000));
// The note never ends on a pause before this: a parent stopping to think is not done.
const NOTE_MIN_MS = 8000;
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function stopDictationIfPossible() {
  try {
    voiceCommands.stopDictation?.();
  } catch {
    /* ignore */
  }
}

export default function Summary({ session, family, settings, mic, ensureMic, onHome }) {
  const lang = useLang();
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
  const noteBox = useRef(null);
  const [recStart, setRecStart] = useState(0);
  const [now, setNow] = useState(0);
  const [playingNote, setPlayingNote] = useState(false);

  // Recording: bring the note into view and run the timer.
  useEffect(() => {
    if (step !== 'recording' && step !== 'asking') return undefined;
    try {
      noteBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch {
      /* old browsers */
    }
    if (step !== 'recording') return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [step]);

  const playNote = async () => {
    if (playingNote) {
      stopPlayback();
      return;
    }
    if (!noteRef.current?.length) return;
    stopListeningIfPossible(); // the spoken yes/no would hear the playback; the buttons stay
    setPlayingNote(true);
    try {
      await playPcm(noteRef.current);
    } catch {
      /* ignore */
    }
    if (alive.current) setPlayingNote(false);
  };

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
    const payload = {
      family,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      results: session.results,
      ...(session.sample ? { sample: true } : {}),
      transcript: text || '',
      ...(noteRef.current?.length ? { noteWav: wavB64(noteRef.current) } : {}),
      bestClips: clips,
    };
    const res = await postSession(payload);
    if (res?.id) {
      markSessionSent(session.id).catch(() => {});
      if (!alive.current) return;
      setStep('sent');
      await speak('sent');
    } else {
      // The parent asked to send it: keep the upload; Home sends it when the phone is online.
      saveOutbox(session.id, payload).catch(() => {});
      if (!alive.current) return;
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
    setRecStart(Date.now());
    setStep('recording');
    setPartial('');
    let latest = '';
    const dictation = speechSupported()
      ? dictate({ maxMs: 60000, onPartial: (t) => setPartial((latest = t || '')) }).catch(() => '') // app language
      : Promise.resolve('');
    const pcm = await m.recordFree({ maxMs: 60000, endSilenceMs: 3000, minMs: NOTE_MIN_MS, onLevel });
    stopDictationIfPossible();
    const text = await Promise.race([dictation, sleep(2000).then(() => latest)]);
    if (!alive.current) return;
    noteRef.current = pcm;
    setTranscript((text || latest || '').trim());
    await askToSend((text || latest || '').trim());
  };

  // Hands-free: the note flow starts by itself once the summary is up, once per session.
  // A session rebuilt after a reload waits for a tap instead.
  useEffect(() => {
    if (!session || started.current || session.recovered || session.noteStarted) return;
    started.current = true;
    session.noteStarted = true;
    const t = setTimeout(() => recordNote(), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const en = settings.showEnglish;

  if (!session) {
    return (
      <main className="screen summary">
        <p className="hint">
          <T k="nothingPractised" showEnglish={en} />
        </p>
        <button className="btn btn-primary" onClick={onHome}>
          <T k="home" showEnglish={en} />
        </button>
      </main>
    );
  }

  const minutes = Math.max(1, Math.round((session.endedAt - session.startedAt) / 60000));

  return (
    <main className="screen summary">
      <header className="bar">
        <h1>
          <T k="todaysPractice" showEnglish={en} />
        </h1>
        <button className="btn btn-quiet" onClick={onHome}>
          <T k="toHome" showEnglish={en} />
        </button>
      </header>

      <p className="summary-meta">
        <T
          k="summaryMeta"
          showEnglish={en}
          vars={{ n: session.results.length, m: minutes, d: Math.min(goal.days, goal.goal), g: goal.goal }}
        />
      </p>

      <table className="results">
        <thead>
          <tr>
            <th scope="col">
              <T k="colWord" showEnglish={en} />
            </th>
            <th scope="col">
              <T k="colTries" showEnglish={en} />
            </th>
            <th scope="col">
              <T k="colBest" showEnglish={en} />
            </th>
          </tr>
        </thead>
        <tbody>
          {session.results.map((r) => (
            <tr key={r.wordId}>
              <td>
                <span className="res-emoji" aria-hidden="true">
                  {r.emoji}
                </span>{' '}
                <WordName word={wordById(r.wordId) || { ta: r.label }} label={r.label} />
              </td>
              <td>{r.tries}</td>
              <td>
                {(r.best != null || !r.override) && (
                  <ScoreStars score={r.best} showNumbers={Boolean(settings.showNumbers)} showEnglish={en} />
                )}
                {r.override && (
                  <span className="badge" title={label('youMarked', en)}>
                    ✓ <T k="you" showEnglish={en} />
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        {settings.showNumbers ? <T k="scoresGuide" showEnglish={en} /> : <TX k="starsGuide" showEnglish={en} />}
      </p>

      <section className={`note${step === 'recording' ? ' is-recording' : ''}`} ref={noteBox}>
        <h2>
          <T k="voiceNote" showEnglish={en} />
        </h2>
        <Phrase id={phrase} showEnglish={en} />
        {(step === 'recording' || step === 'asking') && <LevelMeter meterRef={meterRef} />}
        {step === 'recording' && (
          <>
            <p className="rec-state" role="status">
              <span className="rec-dot" aria-hidden="true" />
              <TX k="recordingNow" showEnglish={en} vars={{ t: clock(now - recStart) }} />
            </p>
            <p className="transcript live" lang={lang}>
              {partial || '…'}
            </p>
            <button className="btn btn-secondary" onClick={() => micRef.current?.stop()}>
              <span aria-hidden="true">■</span> <T k="doneTalking" showEnglish={en} />
            </button>
          </>
        )}
        {['review', 'sending', 'sent', 'failed', 'skipped'].includes(step) && (
          <label className="field">
            <span>
              <T k="whatWeHeard" showEnglish={en} />
            </span>
            <textarea
              lang={lang}
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={speechSupported() ? '' : t('typingOptional')}
              disabled={step === 'sending' || step === 'sent'}
            />
          </label>
        )}
        {['review', 'failed', 'skipped'].includes(step) && noteRef.current?.length > 0 && (
          <button className="btn btn-quiet btn-play-note" onClick={playNote}>
            <span aria-hidden="true">{playingNote ? '■' : '▶'}</span>{' '}
            <TX k={playingNote ? 'stopNote' : 'playNote'} showEnglish={en} />
          </button>
        )}
        {step === 'review' && (
          <div className="row yes-no">
            <button className="btn btn-yes" onClick={() => answer('yes')}>
              <span aria-hidden="true">✓</span> <T k="yesSend" showEnglish={en} />
            </button>
            <button className="btn btn-no" onClick={() => answer('no')}>
              <span aria-hidden="true">✗</span> <T k="noDontSend" showEnglish={en} />
            </button>
          </div>
        )}
        {step === 'sending' && (
          <p className="hint">
            <T k="sending" showEnglish={en} />
          </p>
        )}
        {step === 'sent' && (
          <p className="ok">
            <T k="sentToTherapist" showEnglish={en} />
          </p>
        )}
        {step === 'failed' && (
          <div className="row">
            <p className="error">
              <TX k="sendQueued" showEnglish={en} />
            </p>
            <button className="btn btn-primary" onClick={() => send(transcript)}>
              <T k="tryAgain" showEnglish={en} />
            </button>
          </div>
        )}
        {step === 'skipped' && (
          <div className="row">
            <button className="btn btn-secondary" onClick={() => send(transcript)}>
              <T k="sendAfterAll" showEnglish={en} />
            </button>
          </div>
        )}
        {step === 'idle' && (
          <button className="btn btn-primary" onClick={recordNote}>
            <span aria-hidden="true">🎙️</span> <T k="recordNote" showEnglish={en} />
          </button>
        )}
      </section>

      <button className="btn btn-secondary btn-wide btn-summary-done" onClick={onHome}>
        <T k="done" showEnglish={en} />
      </button>
    </main>
  );
}
