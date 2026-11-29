// Practice screen: the child sees a big picture and stars; the parent sees the
// spoken Tamil line, an ear while a command is being listened for, and four
// small command buttons. The flow itself lives in src/session/runner.js.

import { useCallback, useEffect, useRef, useState } from 'react';
import { runSession, createCommandChannel } from '../session/runner.js';
import { prepareReference, scoreAttempt, looksLikeParent, looksLikeSameVoice } from '../audio/score.js';
import { playPcm, beep, stopPlayback } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { listenForCommand } from '../voice/commands.js';
import * as voiceCommands from '../voice/commands.js';
import { PHRASES } from '../data/phrases.js';
import { addAttempts, addRef, prevBest, saveSession } from '../store/db.js';
import { Pair, t, useLang } from '../data/ui-text.js';
import { appLang, isTamil, wordParts } from '../data/lang.js';
import { samplePlan } from '../data/sample.js';
import { TX } from '../data/ui-text-parent.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- small shared pieces (also used by AddWord and Summary) ----------

/**
 * The spoken line: large, with the other language underneath (Tamil mode: Tamil, then the
 * English gloss when showEnglish is on; English mode: English, then the Tamil). The class
 * names are positional: phrase-ta is the large line, phrase-en the small one.
 */
export function Phrase({ id, showEnglish, live = true }) {
  const p = id && PHRASES[id];
  return (
    <Pair
      as="div"
      className="phrase"
      aria-live={live ? 'polite' : undefined}
      ta={p ? p.ta : ' '}
      en={p ? p.en : ' '}
      showEnglish={showEnglish}
      mainAs="p"
      mainClass="phrase-ta"
      subAs="p"
      subClass="phrase-en"
    />
  );
}

/**
 * A practice item's name. Tamil mode: the parent's label. English mode: the label, how to
 * say a Tamil starter word, and its meaning, e.g. "பால் · paal · milk".
 */
export function WordName({ word, label = word?.label, className = '' }) {
  const lang = useLang();
  if (!word) return null;
  const name = label ?? word.ta;
  if (lang !== 'en') {
    return (
      <span className={className || undefined} lang="ta">
        {name}
      </span>
    );
  }
  const p = wordParts(word, name);
  return (
    <span className={`${className} word-name-en`.trim()}>
      <span lang={isTamil(p.label) ? 'ta' : 'en'}>{p.label}</span>
      {p.roman && <span className="word-roman"> · {p.roman}</span>}
      {p.en && <span className="word-meaning"> · {p.en}</span>}
    </span>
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

/** A 0–100 score as stars, the same bands as the spoken feedback: 75+ three, 50+ two, else one. */
export const starsFor = (score) => (score == null ? 0 : score >= 75 ? 3 : score >= 50 ? 2 : 1);
const BAND_KEY = { 3: 'bandGreat', 2: 'bandMid', 1: 'bandLow' };

/**
 * A score for the parent: stars and a one-word band by default; the number too when
 * settings.showNumbers is on. null → a dash.
 */
export function ScoreStars({ score, showNumbers = false, showEnglish = false, band = true }) {
  if (score == null) return <span className="score-none">—</span>;
  const n = starsFor(score);
  return (
    <span className={`score-stars score-${n}`}>
      <Stars n={n} size="small" />
      {band && (
        <span className="score-band">
          <TX k={BAND_KEY[n]} showEnglish={showEnglish} />
        </span>
      )}
      {showNumbers && <span className="score-num">{Math.round(score)}</span>}
    </span>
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

// Status line under the picture: Tamil first, English gloss when showEnglish is on.
const PHASE_TEXT = {
  intro: { ta: 'தயாராகுது', en: 'Getting ready' },
  word: { ta: 'படத்தைப் பாரு', en: 'Look at the picture' },
  noise: { ta: 'சத்தம் பாக்குது…', en: 'Checking the room…' },
  noisy: { ta: 'சத்தம் அதிகம்', en: 'Too noisy' },
  model: { ta: 'வார்த்தையைக் கேளு', en: 'Listen to the word' },
  cue: { ta: 'கொஞ்சம் உதவி', en: 'A little help' },
  listening: { ta: 'இப்போ நீ சொல்லு!', en: 'Your turn, little one!' },
  scoring: { ta: '…', en: '' },
  feedback: { ta: '', en: '' },
  command: { ta: 'அம்மா/அப்பா சொல்லலாம்', en: 'Listening for a command' },
  paused: { ta: 'நிறுத்தியிருக்கு', en: 'Paused' },
  done: { ta: 'முடிஞ்சது', en: 'All done' },
};

function median(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return 0;
  return v[Math.floor(v.length / 2)];
}

// Prepared references (trimmed audio, MFCCs, pitch) for this page load, keyed by a
// fingerprint of the recording: a second session starts without preparing them again
// (the word list is decoded afresh after each session, so the arrays are new each time).
const PREPARED = new Map();
const PREPARED_MAX = 400;
function fingerprint(pcm) {
  let h = 2166136261;
  const stride = Math.max(1, Math.floor(pcm.length / 97));
  for (let i = 0; i < pcm.length; i += stride) {
    h ^= Math.round(pcm[i] * 32767) & 0xffff;
    h = Math.imul(h, 16777619);
  }
  return `${pcm.length}:${h >>> 0}`;
}
function preparedRef(pcm) {
  const key = fingerprint(pcm);
  let r = PREPARED.get(key);
  if (!r) {
    r = prepareReference(pcm);
    PREPARED.set(key, r);
    if (PREPARED.size > PREPARED_MAX) PREPARED.delete(PREPARED.keys().next().value);
  }
  return r;
}

function prepareWords(words, sampleIds = new Set()) {
  return words.map((w) => {
    // Approved child attempts are marked `extra`, so the scorer never mistakes
    // a match against the child's own earlier voice for the parent talking.
    const refs = w.refs.map((pcm, i) => ({ ...preparedRef(pcm), extra: Boolean(w.extras?.[i]) }));
    const parentRefs = refs.filter((r) => !r.extra);
    return {
      ...w,
      refs,
      // Sample-voice references are not the parent: the runner skips the parent-voice checks.
      sample: sampleIds.has(w.id),
      parentPitch: median(parentRefs.map((r) => r.pitch)),
      modelPcm: (parentRefs[0] || refs[0])?.pcm,
    };
  });
}

/** The parent's other recorded words, as scoreAttempt's `cohort` option (parent takes only). */
function cohortFor(prepared, wordId) {
  return prepared.filter((w) => w.id !== wordId).map((w) => w.refs.filter((r) => !r.extra)).filter((r) => r.length);
}

export default function Practice({ words, mic, ensureMic, settings, onDone, registerLeave }) {
  const [view, setView] = useState({ phase: 'intro', stars: 0 });
  const [status, setStatus] = useState('starting'); // starting | running | paused | saving | nomic
  const [leaving, setLeaving] = useState(false); // the in-page "end the practice here?" sheet
  const statusRef = useRef(status);
  statusRef.current = status;
  const leftRef = useRef(false); // the parent chose to end the session early
  // The Undo after "correct": settle(true | false) while it is on offer.
  const undoRef = useRef(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const offerUndo = useCallback(
    (ms) =>
      new Promise((resolve) => {
        let settled = false;
        const settle = (v) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (undoRef.current === settle) undoRef.current = null;
          setUndoOpen(false);
          resolve(v);
        };
        const timer = setTimeout(() => settle(false), ms);
        undoRef.current = settle;
        setUndoOpen(true);
      }),
    [],
  );
  const [burst, setBurst] = useState(0);
  const [meterRef, onLevel] = useLevel();
  // Sample-family words skip the parent-voice checks; a sample-only session is 3 words.
  const [plan] = useState(() => samplePlan(words));

  const micRef = useRef(mic);
  const ctlRef = useRef(null);
  // Spoken commands + button taps. The window lasts the full 4 s even without Web Speech;
  // again/correct tapped outside a window are dropped, pause/next are kept for the runner.
  const channelRef = useRef(null);
  if (!channelRef.current) {
    channelRef.current = createCommandChannel((allowed, opts) => listenForCommand(allowed, opts), {
      stopRecognising: stopListeningIfPossible,
    });
  }
  const startedRef = useRef(false);
  const prepared = useRef(null);
  // Each final try is stored at once (a reload loses at most the try in progress).
  const savedAttempts = useRef(new WeakSet());
  const saving = useRef(Promise.resolve());
  const acc = useRef({ sessionId: `s${Date.now()}`, startedAt: Date.now(), results: [], attempts: [], newRefs: {}, bestClips: {}, selected: [], oddSounds: 0 });

  const sendCommand = useCallback((cmd) => {
    if (channelRef.current.tap(cmd)) return;
    if (cmd === 'pause' || cmd === 'next') {
      // Act now: end the model / spoken line / recording in progress so the runner sees the tap.
      stopPlayback();
      micRef.current?.stop();
    }
  }, []);

  const finish = useCallback(
    async (finalStatus) => {
      setStatus('saving');
      setLeaving(false);
      registerLeave?.(null);
      const a = acc.current;
      // Ended by the parent: keep only the words with a scored try.
      if (leftRef.current) a.results = a.results.filter((r) => r.tries > 0);
      const endedAt = Date.now();
      // Only words that made it into the results keep new references. Tries already stored as
      // they happened are not stored again.
      const kept = new Set(a.results.map((r) => r.wordId));
      try {
        await saving.current;
        const attempts = a.attempts.filter((x) => kept.has(x.wordId) && !savedAttempts.current.has(x));
        if (attempts.length) await addAttempts(attempts.map((x) => ({ ...x, sessionId: a.sessionId })));
        for (const [wordId, pcms] of Object.entries(a.newRefs)) {
          if (!kept.has(wordId)) continue;
          for (const pcm of pcms) await addRef(wordId, pcm);
        }
        if (a.results.length) {
          await saveSession({ id: a.sessionId, startedAt: a.startedAt, endedAt, results: a.results, sent: false });
        }
      } catch {
        /* storage failures must not trap the family on this screen */
      }
      // Every word in the sample voice: the therapist screen labels the session a sample.
      const sample = a.results.length > 0 && a.results.every((r) => r.sampleVoice);
      onDone(
        a.results.length
          ? {
              id: a.sessionId,
              startedAt: a.startedAt,
              endedAt,
              results: a.results,
              bestClips: a.bestClips,
              status: finalStatus,
              ...(sample ? { sample: true } : {}),
            }
          : null,
      );
    },
    [onDone, registerLeave],
  );

  const runPart = useCallback(
    async (resume) => {
      const m = micRef.current;
      if (!m) {
        setStatus('nomic');
        return;
      }
      if (!prepared.current) prepared.current = prepareWords(words, plan.sampleIds);
      const a = acc.current;
      const done = new Set(a.results.map((r) => r.wordId));
      const list = resume
        ? a.selected.map((id) => prepared.current.find((w) => w.id === id)).filter((w) => w && !done.has(w.id))
        : prepared.current;
      const ctl = new AbortController();
      ctlRef.current = ctl;
      channelRef.current.close(); // no stale tap carries into this run
      setStatus('running');
      // A resumed run keeps the session's odd-sound count and its place in the progress dots.
      const carry = resume
        ? { oddSounds: a.oddSounds, offset: a.selected.filter((id) => done.has(id)).length, total: a.selected.length }
        : {};
      const channel = channelRef.current;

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
        // The parent's other recorded words make the score relative (see score.js, cohort).
        score: (pcm, refs, word) => scoreAttempt(pcm, refs, 16000, { cohort: cohortFor(prepared.current || [], word?.id) }),
        prepareRef: (pcm) => ({ ...prepareReference(pcm), extra: true }),
        looksLikeSameVoice: (result) => looksLikeSameVoice(result),
        listenForCommand: (allowed, opts) => channel.listen(allowed, opts),
        takeCommand: () => channel.take(),
        looksLikeParent: (pitch, parentPitch) => looksLikeParent(pitch, parentPitch),
        prevBest: (id) => prevBest(id, a.sessionId).catch(() => null),
        offerUndo,
        onAttempt: (x) => {
          savedAttempts.current.add(x);
          const row = { ...x, sessionId: a.sessionId };
          saving.current = saving.current.then(() => addAttempts([row])).catch(() => {});
        },
        sleep,
      };

      let out;
      try {
        out = await runSession({
          words: list,
          deps,
          settings: {
            ...settings,
            skipIntro: resume,
            ...(plan.wordsPerSession ? { wordsPerSession: plan.wordsPerSession } : {}),
          },
          signal: ctl.signal,
          preselected: resume,
          carry,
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
      if (Number.isFinite(out.oddSounds)) a.oddSounds = out.oddSounds;
      if (!resume) a.selected = out.selected;

      if (out.status === 'paused') setStatus('paused');
      else finish(out.status);
    },
    [words, settings, onLevel, finish, plan, offerUndo],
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
      channelRef.current?.close();
      undoRef.current?.(false);
    },
    [],
  );

  const end = () => {
    leftRef.current = true;
    setLeaving(false);
    if (statusRef.current === 'paused') return finish('ended_early');
    undoRef.current?.(false);
    ctlRef.current?.abort();
    micRef.current?.stop();
    stopPlayback();
    channelRef.current.close();
  };

  // End, the phone's Back button and leaving from elsewhere all ask first (in-page).
  const askLeave = useCallback(() => {
    const s = statusRef.current;
    if (s === 'saving') return;
    if (s === 'nomic') {
      registerLeave?.(null);
      onDone(null);
      return;
    }
    setLeaving(true);
  }, [onDone, registerLeave]);

  useEffect(() => {
    registerLeave?.(askLeave);
    return () => registerLeave?.(null);
  }, [registerLeave, askLeave]);

  const retryMic = async () => {
    const m = await ensureMic();
    if (m) {
      micRef.current = m;
      runPart(false);
    }
  };

  const w = view.word;
  const ear = view.listening;
  const pt = view.phase === 'feedback' ? null : PHASE_TEXT[view.phase];
  const phaseText = pt ? (
    <Pair as={null} ta={pt.ta} en={pt.en} showEnglish={settings.showEnglish && Boolean(pt.en)} mainClass="" />
  ) : '';
  // One short line in the app language: the practice screen has little room.
  const sampleWord = Boolean(w && plan.sampleIds.has(w.id));
  const lang = appLang();

  return (
    <main className={`screen practice phase-${view.phase} band-${view.band || 'none'}`}>
      <Confetti burst={view.phase === 'feedback' && view.band === 'great' ? burst : 0} />
      <header className="practice-top">
        <div className="progress" aria-label="Progress">
          {Array.from({ length: Math.max(1, view.total || 0) }, (_, i) => (
            <span key={i} className={i < (view.index || 0) ? 'dot done' : i === view.index ? 'dot now' : 'dot'} />
          ))}
        </div>
        <button className="btn btn-quiet btn-end" onClick={askLeave} disabled={status === 'saving'}>
          ✕ <span>End</span>
        </button>
      </header>

      <section className="stage">
        <div className={`picture ${view.phase === 'listening' ? 'is-listening' : ''}`} aria-live="polite">
          <span className={`picture-emoji ${w?.glyph ? 'picture-glyph' : ''}`} role="img" aria-label={w?.en || 'picture'} lang={w?.glyph ? 'ta' : undefined}>
            {w?.glyph || w?.emoji || '🌼'}
          </span>
          {w && <WordName word={w} className="picture-label" />}
        </div>
        <Stars n={view.phase === 'feedback' || view.phase === 'command' ? view.stars || 0 : 0} />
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

      {sampleWord && (
        <p className="hint sample-check-off" lang={lang}>
          <span aria-hidden="true">🔈 </span>
          {t('sampleCheckOff', lang)}
        </p>
      )}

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

      {leaving && (
        <div className="pause-sheet leave-sheet" role="alertdialog" aria-modal="true" aria-labelledby="leave-title">
          <p id="leave-title" className="leave-title">
            <TX k="leaveTitle" showEnglish={settings.showEnglish} />
          </p>
          <p className="hint">
            <TX k="leaveBody" showEnglish={settings.showEnglish} />
          </p>
          <div className="row">
            <button className="btn btn-primary" onClick={() => setLeaving(false)} autoFocus>
              <TX k="leaveNo" showEnglish={settings.showEnglish} />
            </button>
            <button className="btn btn-secondary" onClick={end}>
              <TX k="leaveYes" showEnglish={settings.showEnglish} />
            </button>
          </div>
        </div>
      )}

      <footer className="practice-bottom">
        {undoOpen && (
          <div className="undo-bar" role="status">
            <span className="undo-text">
              <span aria-hidden="true">✔ </span>
              <TX k="markedCorrect" showEnglish={settings.showEnglish} />
            </span>
            <button className="btn btn-secondary btn-undo" onClick={() => undoRef.current?.(true)}>
              <span aria-hidden="true">↶</span> <TX k="undo" showEnglish={settings.showEnglish} />
            </button>
            <span className="undo-timer" aria-hidden="true" />
          </div>
        )}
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
              <Pair as={null} ta={b.ta} en={b.en} showEnglish={settings.showEnglish} mainClass="cmd-ta" subAs="span" subClass="cmd-en" />
            </button>
          ))}
        </div>
      </footer>
    </main>
  );
}
