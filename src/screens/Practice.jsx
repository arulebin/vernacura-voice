// Practice screen: the child sees a big picture and stars; the parent sees the
// spoken Tamil line, an ear while a command is being listened for, and four
// small command buttons. The flow itself lives in src/session/runner.js.

import { useCallback, useEffect, useRef, useState } from 'react';
import { runSession } from '../session/runner.js';
import { prepareReference, scoreAttempt, looksLikeParent } from '../audio/score.js';
import { playPcm, beep } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { listenForCommand } from '../voice/commands.js';
import * as voiceCommands from '../voice/commands.js';
import { PHRASES } from '../data/phrases.js';
import { addAttempts, addRef, prevBest, saveSession } from '../store/db.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- small shared pieces (also used by AddWord and Summary) ----------

/** The spoken line, large Tamil with the English gloss underneath. */
export function Phrase({ id, showEnglish, live = true }) {
  const p = id && PHRASES[id];
  return (
    <div className="phrase" aria-live={live ? 'polite' : undefined}>
      <p className="phrase-ta" lang="ta">
        {p ? p.ta : ' '}
      </p>
      {showEnglish && <p className="phrase-en">{p ? p.en : ' '}</p>}
    </div>
  );
}

/** Live mic level: returns [ref for <LevelMeter>, onLevel(db) callback]. No re-renders. */
export function useLevel() {
  const ref = useRef(null);
  const onLevel = useCallback((db) => {
    const el = ref.current;
    if (!el) return;
    const v = Math.max(0, Math.min(1, (db + 60) / 50));
    el.style.setProperty('--lvl', v.toFixed(3));
  }, []);
  return [ref, onLevel];
}

export function LevelMeter({ meterRef, label = 'Mic' }) {
  return (
    <div className="meter" title={label}>
      <span className="meter-mic" aria-hidden="true">🎙️</span>
      <div className="meter-track" ref={meterRef} aria-hidden="true">
        <div className="meter-fill" />
      </div>
    </div>
  );
}

/** A tap-answer that can race a spoken one: [wait() → Promise, answer(value)]. */
export function useAnswer() {
  const pending = useRef(null);
  // The yes/no buttons appear while the question is still being spoken, so a
  // tap can arrive before wait() is called. Keep it instead of dropping it.
  const early = useRef(null);
  const wait = useCallback(() => {
    if (early.current != null) {
      const v = early.current;
      early.current = null;
      return Promise.resolve(v);
    }
    return new Promise((res) => (pending.current = res));
  }, []);
  const answer = useCallback((v) => {
    const f = pending.current;
    pending.current = null;
    if (f) f(v);
    else if (v != null) early.current = v;
    else early.current = null; // cleanup call: forget any stale tap
  }, []);
  return [wait, answer];
}

/** Ends a speech-recognition window early, when commands.js offers it. */
export function stopListeningIfPossible() {
  try {
    voiceCommands.stopListening?.();
  } catch {
    /* ignore */
  }
}

export function Stars({ n, size = 'big' }) {
  return (
    <div className={`stars stars-${size}`} aria-label={`${n} stars`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < n ? 'star on' : 'star'} style={{ '--i': i }}>
          ★
        </span>
      ))}
    </div>
  );
}

const CONFETTI_COLORS = ['#f2b51c', '#d9572b', '#2f8f5b', '#2e7fb8', '#e86a9a'];
export function Confetti({ burst }) {
  if (!burst) return null;
  return (
    <div className="confetti" key={burst} aria-hidden="true">
      {Array.from({ length: 28 }, (_, i) => (
        <i
          key={i}
          style={{
            '--x': `${(i * 37) % 100}%`,
            '--d': `${(i % 7) * 60}ms`,
            '--r': `${(i * 53) % 360}deg`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          }}
        />
      ))}
    </div>
  );
}

// ---------- the screen ----------

const COMMAND_BUTTONS = [
  { cmd: 'next', ta: 'அடுத்தது', en: 'Next', icon: '⏭' },
  { cmd: 'again', ta: 'மறுபடி', en: 'Again', icon: '🔁' },
  { cmd: 'correct', ta: 'கரெக்ட்', en: 'Correct', icon: '✔' },
  { cmd: 'pause', ta: 'நிறுத்து', en: 'Pause', icon: '⏸' },
];

const PHASE_TEXT = {
  intro: 'Getting ready',
  word: 'Look at the picture',
  noise: 'Checking the room…',
  noisy: 'Too noisy',
  model: 'Listen to the word',
  cue: 'A little help',
  listening: 'Your turn, little one!',
  scoring: '…',
  feedback: '',
  command: 'Listening for a command',
  paused: 'Paused',
  done: 'All done',
};

function median(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return 0;
  return v[Math.floor(v.length / 2)];
}

function prepareWords(words) {
  return words.map((w) => {
    const refs = w.refs.map((pcm) => prepareReference(pcm));
    return {
      ...w,
      refs,
      parentPitch: median(refs.map((r) => r.pitch)),
      modelPcm: refs[0]?.pcm,
    };
  });
}

export default function Practice({ words, mic, ensureMic, settings, onDone }) {
  const [view, setView] = useState({ phase: 'intro', stars: 0 });
  const [status, setStatus] = useState('starting'); // starting | running | paused | saving | nomic
  const [burst, setBurst] = useState(0);
  const [meterRef, onLevel] = useLevel();

  const micRef = useRef(mic);
  const ctlRef = useRef(null);
  const pendingRef = useRef(null);
  const windowRef = useRef(null); // resolver of the open command window
  const startedRef = useRef(false);
  const prepared = useRef(null);
  const acc = useRef({ sessionId: `s${Date.now()}`, startedAt: Date.now(), results: [], attempts: [], newRefs: {}, bestClips: {}, selected: [] });

  const sendCommand = useCallback((cmd) => {
    if (windowRef.current) {
      const f = windowRef.current;
      windowRef.current = null;
      stopListeningIfPossible();
      f({ command: cmd, heard: '' });
      return;
    }
    pendingRef.current = cmd;
    if (cmd === 'pause' || cmd === 'next') micRef.current?.stop(); // end a recording early
  }, []);

  const finish = useCallback(
    async (finalStatus) => {
      setStatus('saving');
      const a = acc.current;
      const endedAt = Date.now();
      try {
        if (a.attempts.length) await addAttempts(a.attempts.map((x) => ({ ...x, sessionId: a.sessionId })));
        for (const [wordId, pcms] of Object.entries(a.newRefs)) {
          for (const pcm of pcms) await addRef(wordId, pcm);
        }
        if (a.results.length) {
          await saveSession({ id: a.sessionId, startedAt: a.startedAt, endedAt, results: a.results, sent: false });
        }
      } catch {
        /* storage failures must not trap the family on this screen */
      }
      onDone(
        a.results.length
          ? { id: a.sessionId, startedAt: a.startedAt, endedAt, results: a.results, bestClips: a.bestClips, status: finalStatus }
          : null,
      );
    },
    [onDone],
  );

  const runPart = useCallback(
    async (resume) => {
      const m = micRef.current;
      if (!m) {
        setStatus('nomic');
        return;
      }
      if (!prepared.current) prepared.current = prepareWords(words);
      const a = acc.current;
      const done = new Set(a.results.map((r) => r.wordId));
      const list = resume
        ? a.selected.map((id) => prepared.current.find((w) => w.id === id)).filter((w) => w && !done.has(w.id))
        : prepared.current;
      const ctl = new AbortController();
      ctlRef.current = ctl;
      pendingRef.current = null;
      setStatus('running');

      const deps = {
        say: (id) => say(id),
        playRef: async (w, { mode }) => {
          const pcm = w.modelPcm;
          if (!pcm) return;
          if (mode === 'slow') await playPcm(pcm, { rate: 0.8 });
          else if (mode === 'first') {
            await playPcm(pcm, { durationMs: 300 });
            await sleep(400);
            await playPcm(pcm);
          } else await playPcm(pcm);
        },
        beep: (ms) => beep(ms),
        measureNoise: (ms) => m.measureNoise(ms),
        record: () => m.recordUtterance({ waitMs: 6000, maxSpeechMs: 4000, endSilenceMs: 1000, onLevel }),
        score: (pcm, refs) => scoreAttempt(pcm, refs),
        prepareRef: (pcm) => prepareReference(pcm),
        listenForCommand: (allowed, opts) => {
          const p = pendingRef.current;
          if (p && allowed.includes(p)) {
            pendingRef.current = null;
            return Promise.resolve({ command: p, heard: '' });
          }
          return new Promise((resolve) => {
            windowRef.current = resolve;
            listenForCommand(allowed, opts)
              .catch(() => ({ command: null, heard: '' }))
              .then((r) => {
                if (windowRef.current === resolve) {
                  windowRef.current = null;
                  resolve(r);
                }
              });
          });
        },
        takeCommand: () => {
          const p = pendingRef.current;
          if (p === 'pause' || p === 'next') {
            pendingRef.current = null;
            return p;
          }
          return null;
        },
        looksLikeParent: (pitch, parentPitch) => looksLikeParent(pitch, parentPitch),
        prevBest: (id) => prevBest(id, a.sessionId).catch(() => null),
        sleep,
      };

      let out;
      try {
        out = await runSession({
          words: list,
          deps,
          settings: { ...settings, skipIntro: resume },
          signal: ctl.signal,
          preselected: resume,
          onState: (s) => {
            setView(s);
            if (s.phase === 'feedback' && s.band === 'great') setBurst((b) => b + 1);
          },
        });
      } catch {
        out = { status: 'ended_early', results: [], attempts: [], newRefs: {}, bestClips: {}, selected: [] };
      }
      a.results.push(...out.results);
      a.attempts.push(...out.attempts);
      for (const [k, v] of Object.entries(out.newRefs)) (a.newRefs[k] ||= []).push(...v);
      Object.assign(a.bestClips, out.bestClips);
      if (!resume) a.selected = out.selected;

      if (out.status === 'paused') setStatus('paused');
      else finish(out.status);
    },
    [words, settings, onLevel, finish],
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    runPart(false);
  }, [runPart]);

  useEffect(
    () => () => {
      ctlRef.current?.abort();
      micRef.current?.stop();
    },
    [],
  );

  const end = () => {
    if (status === 'paused') return finish('ended_early');
    ctlRef.current?.abort();
    micRef.current?.stop();
    const f = windowRef.current;
    windowRef.current = null;
    f?.({ command: null, heard: '' });
  };

  const retryMic = async () => {
    const m = await ensureMic();
    if (m) {
      micRef.current = m;
      runPart(false);
    }
  };

  const w = view.word;
  const ear = view.listening;
  const phaseText = view.phase === 'feedback' ? '' : PHASE_TEXT[view.phase] || '';

  return (
    <main className={`screen practice phase-${view.phase} band-${view.band || 'none'}`}>
      <Confetti burst={view.phase === 'feedback' && view.band === 'great' ? burst : 0} />
      <header className="practice-top">
        <div className="progress" aria-label="Progress">
          {Array.from({ length: Math.max(1, view.total || 0) }, (_, i) => (
            <span key={i} className={i < (view.index || 0) ? 'dot done' : i === view.index ? 'dot now' : 'dot'} />
          ))}
        </div>
        <button className="btn btn-quiet btn-end" onClick={end} disabled={status === 'saving'}>
          ✕ <span>End</span>
        </button>
      </header>

      <section className="stage">
        <div className={`picture ${view.phase === 'listening' ? 'is-listening' : ''}`} aria-live="polite">
          <span className="picture-emoji" role="img" aria-label={w?.en || 'picture'}>
            {w?.emoji || '🌼'}
          </span>
          {w && (
            <span className="picture-label" lang="ta">
              {w.label}
            </span>
          )}
        </div>
        <Stars n={view.phase === 'feedback' ? view.stars || 0 : 0} />
        <p className="phase-text">
          {ear && (
            <span className="ear" role="img" aria-label="listening for a command">
              👂
            </span>
          )}
          {phaseText}
        </p>
      </section>

      <Phrase id={view.phraseId} showEnglish={settings.showEnglish} />

      {status === 'nomic' && (
        <div className="notice">
          <p>The microphone is not open.</p>
          <button className="btn btn-primary" onClick={retryMic}>
            🎙️ Open the mic
          </button>
        </div>
      )}

      {status === 'paused' && (
        <div className="pause-sheet" role="dialog" aria-label="Paused">
          <Phrase id="paused" showEnglish={settings.showEnglish} live={false} />
          <div className="row">
            <button className="btn btn-primary" onClick={() => runPart(true)}>
              ▶ Continue
            </button>
            <button className="btn btn-secondary" onClick={() => finish('paused')}>
              Finish
            </button>
          </div>
        </div>
      )}

      <footer className="practice-bottom">
        <LevelMeter meterRef={meterRef} />
        <div className="commands" role="group" aria-label="Parent commands">
          {COMMAND_BUTTONS.map((b) => (
            <button
              key={b.cmd}
              className={`btn-cmd ${ear ? 'open' : ''}`}
              onClick={() => sendCommand(b.cmd)}
              disabled={status !== 'running'}
            >
              <span className="cmd-icon" aria-hidden="true">
                {b.icon}
              </span>
              <span className="cmd-ta" lang="ta">
                {b.ta}
              </span>
              {settings.showEnglish && <span className="cmd-en">{b.en}</span>}
            </button>
          ))}
        </div>
      </footer>
    </main>
  );
}
