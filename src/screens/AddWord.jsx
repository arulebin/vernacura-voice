// Add words: a grid of everything a parent can record (✓ on recorded ones), in
// three tabs (sounds, picture words, little sentences) with level chips. Words the
// therapist suggested for this family carry a badge and come first. Tapping one
// opens the record flow: say_now → beep → take 1 → say_again → beep → take 2 →
// play take 1 back → ask_ok → spoken yes/no (or the ✓/✗ buttons) → save.

import { useEffect, useRef, useState } from 'react';
import { saveWord, renameWord, deleteWord, removeExtraRef } from '../store/db.js';
import { playPcm, beep, stopPlayback } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { listenForCommand } from '../voice/commands.js';
import { Phrase, LevelMeter, useLevel, useAnswer, stopListeningIfPossible } from './Practice.jsx';
import { T, t, label as ariaLabel, useLang } from '../data/ui-text.js';
import { isTamil, wordParts } from '../data/lang.js';
import { TC, labelC } from '../data/ui-text-content.js';
import { CATEGORIES, LEVELS, categoryOf, suggestedFirst } from '../data/words.js';
import * as api from '../api.js';
import { TX, labelX } from '../data/ui-text-parent.js';
import { askPersistentStorage } from '../store/persist.js';
import { sampleIdsInUse } from '../data/sample.js';

/** "மாதிரி குரல் / sample voice": both languages always, so nobody mistakes it for their own voice. */
function SampleTag() {
  return (
    <span className="aw-sample-tag">
      <span aria-hidden="true">🔈 </span>
      <span lang="ta">மாதிரி குரல்</span> / <span lang="en">sample voice</span>
    </span>
  );
}
import './addword.css';

const FAMILY_KEY = 'vernacura.family';
const LIST_FN = 'getWordList'; // getWordList(family) → Promise<string[]|null>; may be absent in older builds

// The grid's tab and level survive going into a word and back (the grid remounts).
const view = { cat: 'words', level: 0 };

/** Opens the grid on a tab and level next time it shows (Home's suggested start). */
export function openGridAt(category, level = 0) {
  if (CATEGORIES.some((c) => c.id === category)) view.cat = category;
  view.level = LEVELS.includes(level) ? level : 0;
}

function familyCode() {
  try {
    return localStorage.getItem(FAMILY_KEY) || '';
  } catch {
    return '';
  }
}

/** The therapist's suggested word ids for this family, or null (none, offline, no server support). */
async function loadSuggested() {
  const fn = api[LIST_FN];
  const family = familyCode();
  if (typeof fn !== 'function' || !family) return null;
  try {
    const ids = await fn(family);
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : null;
  } catch {
    return null;
  }
}

const HINT_KEY = { sounds: 'soundsHint', sentences: 'sentencesHint' };

function WordGrid({ words, go, showEnglish: en }) {
  const lang = useLang();
  const [cat, setCat] = useState(view.cat);
  const [level, setLevel] = useState(view.level);
  const [suggested, setSuggested] = useState(null);

  useEffect(() => {
    let alive = true;
    loadSuggested().then((ids) => alive && setSuggested(ids));
    return () => {
      alive = false;
    };
  }, []);

  const pickCat = (id) => {
    view.cat = id;
    setCat(id);
  };
  const pickLevel = (n) => {
    view.level = n;
    setLevel(n);
  };

  const suggestedSet = new Set(suggested || []);
  const sampleSet = new Set(sampleIdsInUse(words));
  const inCat = (id) => words.filter((w) => categoryOf(w) === id);
  const shown = suggestedFirst(
    inCat(cat).filter((w) => !level || (w.level ?? 1) === level),
    suggested,
  );
  const hintKey = HINT_KEY[cat];

  return (
    <main className="screen words">
      <header className="bar">
        <button className="btn btn-quiet" onClick={() => go('home')}>
          <T k="backHome" showEnglish={en} />
        </button>
        <h1>
          <T k="yourWords" showEnglish={en} />
        </h1>
      </header>

      <div className="aw-tabs" role="tablist" aria-label={labelC('categories', en)}>
        {CATEGORIES.map((c) => {
          const all = inCat(c.id);
          const n = all.filter((w) => w.refs.length > 0).length;
          const tips = all.filter((w) => suggestedSet.has(w.id)).length;
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={cat === c.id}
              className={`aw-tab ${cat === c.id ? 'on' : ''}`}
              onClick={() => pickCat(c.id)}
            >
              <TC k={`cat_${c.id}`} showEnglish={en} />
              <span className="aw-count" aria-label={labelC('catCount', en, { n, total: all.length })}>
                {n}/{all.length}
              </span>
              {tips > 0 && (
                <span className="aw-tips" role="img" aria-label={labelC('suggestedCount', en, { n: tips })}>
                  ★ {tips}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="aw-chips" role="group" aria-label={labelC('levels', en)}>
        {[0, ...LEVELS].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={level === n}
            className={`aw-chip ${level === n ? 'on' : ''}`}
            onClick={() => pickLevel(n)}
          >
            <TC k={n ? `level${n}` : 'levelAll'} showEnglish={en} />
          </button>
        ))}
      </div>

      <p className="hint">{hintKey ? <TC k={hintKey} showEnglish={en} /> : <T k="wordsHint" showEnglish={en} />}</p>
      {lang === 'en' && (
        // English mode only, for people who don't speak Tamil: one English line is enough.
        <p className="hint aw-any-lang" lang="en">
          {t('anyLanguage', 'en')}
        </p>
      )}

      {shown.length === 0 && (
        <p className="hint">
          <TC k="emptyFilter" showEnglish={en} />
        </p>
      )}
      <div className={`grid aw-grid-${cat}`} role="tabpanel">
        {shown.map((w) => {
          const done = w.refs.length > 0;
          const tip = suggestedSet.has(w.id);
          // A sound's big letter already says it: its label is only for screen readers, unless renamed.
          const quietLabel = Boolean(w.glyph) && w.label === w.glyph;
          return (
            <button
              key={w.id}
              className={`tile ${done ? 'done' : ''} ${tip ? 'suggested' : ''}`}
              onClick={() => go(`add:${w.id}`)}
            >
              {tip && (
                <span className="aw-badge">
                  <TC k="suggested" showEnglish={en} />
                </span>
              )}
              {w.glyph ? (
                <span className="aw-glyph" lang="ta" aria-hidden="true">
                  {w.glyph}
                </span>
              ) : (
                <span className="tile-emoji" aria-hidden="true">
                  {w.emoji}
                </span>
              )}
              <span className={`tile-label ${quietLabel ? 'aw-sr-only' : ''}`} lang={isTamil(w.label) ? 'ta' : 'en'}>
                {w.label}
              </span>
              {lang === 'en' ? (
                <TileEnglish word={w} />
              ) : (
                en && (
                  <span className="tile-en gloss" lang="en">
                    {w.en}
                  </span>
                )
              )}
              {done && (
                <span className="tick" role="img" aria-label={ariaLabel('recorded', en)}>
                  ✓
                </span>
              )}
              {sampleSet.has(w.id) && <SampleTag />}
            </button>
          );
        })}
      </div>
    </main>
  );
}

/** English mode: how to say a Tamil starter word and what it means ("paal · milk"), set larger. */
function TileEnglish({ word }) {
  const p = wordParts(word, word.label);
  const text = [p.roman, p.en].filter(Boolean).join(' · ');
  if (!text) return null;
  return (
    <span className="tile-en tile-en-main" lang="en">
      {text}
    </span>
  );
}

function Recorder({ word, settings, mic, ensureMic, onSaved, go }) {
  const lang = useLang();
  const [label, setLabel] = useState(word.label);
  const [step, setStep] = useState('ready'); // ready | opening | take1 | take2 | review | ask | saving | saved | error
  const [phrase, setPhrase] = useState(null);
  const [msg, setMsg] = useState(''); // a UI-text key
  const [meterRef, onLevel] = useLevel();
  const [waitTap, answer] = useAnswer();
  const micRef = useRef(mic);
  const alive = useRef(true);
  const busyRef = useRef(false); // one record flow at a time, even for a double tap
  const labelRef = useRef(label);
  labelRef.current = label;

  useEffect(
    () => () => {
      alive.current = false;
      micRef.current?.stop();
      answer(null);
    },
    [answer],
  );

  const speak = async (id) => {
    if (!alive.current) throw new Error('left');
    setPhrase(id);
    await say(id);
    if (!alive.current) throw new Error('left');
  };

  const takeOne = async (m, promptId, stepName) => {
    for (let i = 0; i < 3; i++) {
      setStep(stepName);
      await speak(i === 0 ? promptId : 'didnt_get');
      await beep(200);
      const rec = await m.recordUtterance({ waitMs: 6000, maxSpeechMs: 4000, endSilenceMs: 1000, onLevel });
      if (!alive.current) throw new Error('left');
      if (rec.status === 'ok' && rec.pcm?.length) return rec.pcm;
    }
    throw new Error('silence');
  };

  const flow = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await recordFlow();
    } finally {
      busyRef.current = false;
    }
  };

  const recordFlow = async () => {
    setMsg('');
    setStep('opening'); // hides the start button while the mic opens
    const m = micRef.current || (await ensureMic());
    if (!alive.current) return;
    if (!m) {
      setStep('error');
      setMsg('micBlocked');
      return;
    }
    micRef.current = m;
    try {
      for (;;) {
        const take1 = await takeOne(m, 'say_now', 'take1');
        const take2 = await takeOne(m, 'say_again', 'take2');
        setStep('review');
        await playPcm(take1);
        setStep('ask');
        await speak('ask_ok');
        const tap = waitTap();
        const spoken = listenForCommand(['yes', 'no'], { ms: 5000 })
          .then((r) => r?.command || null)
          .catch(() => null);
        let choice = await Promise.race([spoken, tap]);
        if (!choice) choice = await tap; // nothing heard: wait for a tap
        stopListeningIfPossible();
        if (!alive.current) return;
        if (choice === 'yes') {
          setStep('saving');
          await saveWord(word.id, labelRef.current.trim() || word.ta, [take1, take2]);
          askPersistentStorage(); // once, after the first recording
          await onSaved();
          setStep('saved');
          setPhrase(null);
          return;
        }
        // 'no': record both takes again
      }
    } catch (e) {
      if (!alive.current) return;
      setStep('error');
      setMsg(e?.message === 'silence' ? 'notHeard' : 'somethingWrong');
    }
  };

  const saveName = async () => {
    await renameWord(word.id, label.trim() || word.ta);
    await onSaved();
    setMsg('nameSaved');
  };

  const remove = async () => {
    await deleteWord(word.id);
    await onSaved();
    go('words');
  };

  // Child tries the parent marked correct (extra references): play one, or remove it.
  const approved = word.refs
    .map((pcm, i) => ({ pcm, extra: Boolean(word.extras?.[i]), slot: word.slots?.[i] ?? i }))
    .filter((r) => r.extra);
  const [playingSlot, setPlayingSlot] = useState(null);
  const playApproved = async (r) => {
    if (playingSlot != null) {
      stopPlayback();
      return;
    }
    setPlayingSlot(r.slot);
    try {
      await playPcm(r.pcm);
    } catch {
      /* ignore */
    }
    if (alive.current) setPlayingSlot(null);
  };
  const removeApproved = async (r) => {
    stopPlayback();
    try {
      await removeExtraRef(word.id, r.slot);
      await onSaved();
    } catch {
      setMsg('somethingWrong');
    }
  };

  const busy = ['opening', 'take1', 'take2', 'review', 'ask', 'saving'].includes(step);
  const recorded = word.refs.length > 0;
  // Still the sample family's synthetic voice (until the parent records their own).
  const isSample = step !== 'saved' && sampleIdsInUse([word]).length > 0;
  const en = settings.showEnglish;
  const stepClass = (now, done) => (now.includes(step) ? 'now' : done.includes(step) ? 'done' : '');

  return (
    <main className="screen add">
      <header className="bar">
        <button className="btn btn-quiet" onClick={() => go('words')}>
          <T k="backWords" showEnglish={en} />
        </button>
        <h1>
          <T k="recordWord" showEnglish={en} />
        </h1>
      </header>

      {isSample && (
        <p className="aw-sample-note">
          <SampleTag />
        </p>
      )}

      <div className="picture picture-small">
        {word.glyph ? (
          <span className="aw-picture-glyph" lang="ta" aria-hidden="true">
            {word.glyph}
          </span>
        ) : (
          <span className="picture-emoji" aria-hidden="true">
            {word.emoji}
          </span>
        )}
      </div>

      {HINT_KEY[categoryOf(word)] && (
        <p className="hint">
          <TC k={HINT_KEY[categoryOf(word)]} showEnglish={en} />
        </p>
      )}

      {lang === 'en' && (
        // English mode only, for people who don't speak Tamil: one English line is enough.
        <p className="hint aw-any-lang" lang="en">
          {t('anyLanguage', 'en')}
        </p>
      )}

      <label className={`field${lang === 'en' ? ' aw-own-word' : ''}`}>
        <span>
          <T k="familyWord" showEnglish={en} />
        </span>
        <input
          lang={isTamil(label) ? 'ta' : 'en'}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onFocus={(e) => lang === 'en' && e.target.select()}
          maxLength={40}
          disabled={busy}
          placeholder={lang === 'en' ? 'apple' : undefined}
        />
        <small>
          {lang === 'en' && (
            <span className="aw-own-hint" lang="en">
              {t('ownWordHint', 'en')}
            </span>
          )}
          <T k="starterWord" showEnglish={en} vars={{ ta: word.ta, en: word.en }} />
        </small>
      </label>

      <Phrase id={phrase} showEnglish={en} />

      <ol className="steps" aria-label={ariaLabel('steps', en)}>
        <li className={stepClass(['take1'], ['take2', 'review', 'ask', 'saving', 'saved'])}>
          <T k="step1" showEnglish={en} />
        </li>
        <li className={stepClass(['take2'], ['review', 'ask', 'saving', 'saved'])}>
          <T k="step2" showEnglish={en} />
        </li>
        <li className={stepClass(['review', 'ask'], ['saving', 'saved'])}>
          <T k="step3" showEnglish={en} />
        </li>
      </ol>

      <LevelMeter meterRef={meterRef} />

      {/* The record button, yes/no and "Saved ✓" stay on screen: a bar stuck to the bottom. */}
      <div className="aw-actions">
      {step === 'ask' && (
        <div className="row yes-no">
          <button className="btn btn-yes" onClick={() => answer('yes')}>
            <span aria-hidden="true">✓</span> <T k="yesSave" showEnglish={en} />
          </button>
          <button className="btn btn-no" onClick={() => answer('no')}>
            <span aria-hidden="true">✗</span> <T k="noAgain" showEnglish={en} />
          </button>
        </div>
      )}

      {(step === 'ready' || step === 'error' || step === 'saved') && (
        <div className="row">
          <button className="btn btn-primary" onClick={flow}>
            <span aria-hidden="true">🎙️</span>{' '}
            {isSample ? (
              <TX k="recordInYourVoice" showEnglish={en} />
            ) : (
              <T k={step === 'saved' || recorded ? 'recordAgain' : 'startRecording'} showEnglish={en} />
            )}
          </button>
          {step === 'saved' && (
            <button className="btn btn-secondary" onClick={() => go('words')}>
              <T k="nextWord" showEnglish={en} />
            </button>
          )}
        </div>
      )}

      {step === 'saved' && (
        <p className="ok">
          <T k="saved" showEnglish={en} />
        </p>
      )}
      {msg && (
        <p className={step === 'error' ? 'error' : 'ok'}>
          <T k={msg} showEnglish={en} />
        </p>
      )}
      </div>

      {approved.length > 0 && !busy && (
        <section className="aw-approved" aria-labelledby="aw-approved-title">
          <h2 id="aw-approved-title">
            <TX k="approvedTitle" showEnglish={en} />
          </h2>
          <p className="hint">
            <TX k="approvedHint" showEnglish={en} />
          </p>
          <ul className="aw-approved-list">
            {approved.map((r, n) => (
              <li key={r.slot}>
                <span className="aw-approved-name">
                  <TX k="approvedN" showEnglish={en} vars={{ n: n + 1 }} />
                </span>
                <button
                  className="btn btn-quiet"
                  onClick={() => playApproved(r)}
                  aria-label={`${labelX('play', en)} ${n + 1}`}
                  disabled={playingSlot != null && playingSlot !== r.slot}
                >
                  <span aria-hidden="true">{playingSlot === r.slot ? '■' : '▶'}</span>
                </button>
                <button className="btn btn-quiet danger" onClick={() => removeApproved(r)}>
                  <TX k="remove" showEnglish={en} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recorded && !busy && (
        <div className="row row-small">
          <button className="btn btn-quiet" onClick={saveName} disabled={label === word.label}>
            <T k="saveNameOnly" showEnglish={en} />
          </button>
          <button className="btn btn-quiet danger" onClick={remove}>
            <T k="deleteRecording" showEnglish={en} />
          </button>
        </div>
      )}
    </main>
  );
}

export default function AddWord({ wordId, words, settings, mic, ensureMic, onSaved, go }) {
  const word = wordId && words.find((w) => w.id === wordId);
  if (!word) return <WordGrid words={words} go={go} showEnglish={settings.showEnglish} />;
  return <Recorder word={word} settings={settings} mic={mic} ensureMic={ensureMic} onSaved={onSaved} go={go} />;
}
