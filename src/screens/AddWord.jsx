// Add words: a grid of the 20 picture words (✓ on recorded ones). Tapping one opens
// the record flow: say_now → beep → take 1 → say_again → beep → take 2 → play take 1
// back → ask_ok → spoken yes/no (or the ✓/✗ buttons) → save.

import { useEffect, useRef, useState } from 'react';
import { saveWord, renameWord, deleteWord } from '../store/db.js';
import { playPcm, beep } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { listenForCommand } from '../voice/commands.js';
import { Phrase, LevelMeter, useLevel, useAnswer, stopListeningIfPossible } from './Practice.jsx';

function WordGrid({ words, go }) {
  return (
    <main className="screen words">
      <header className="bar">
        <button className="btn btn-quiet" onClick={() => go('home')}>
          ← Home
        </button>
        <h1>Your words</h1>
      </header>
      <p className="hint">Tap a picture and say the word the way your family says it.</p>
      <div className="grid">
        {words.map((w) => {
          const done = w.refs.length > 0;
          return (
            <button key={w.id} className={`tile ${done ? 'done' : ''}`} onClick={() => go(`add:${w.id}`)}>
              <span className="tile-emoji" aria-hidden="true">
                {w.emoji}
              </span>
              <span className="tile-label" lang="ta">
                {w.label}
              </span>
              <span className="tile-en">{w.en}</span>
              {done && (
                <span className="tick" aria-label="recorded">
                  ✓
                </span>
              )}
            </button>
          );
        })}
      </div>
    </main>
  );
}

function Recorder({ word, settings, mic, ensureMic, onSaved, go }) {
  const [label, setLabel] = useState(word.label);
  const [step, setStep] = useState('ready'); // ready | opening | take1 | take2 | review | ask | saving | saved | error
  const [phrase, setPhrase] = useState(null);
  const [msg, setMsg] = useState('');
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
      setMsg('The microphone is blocked. Allow it in the browser and try again.');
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
      setMsg(e?.message === 'silence' ? "We didn't hear the word. Move closer to the phone and try again." : 'Something went wrong. Try again.');
    }
  };

  const saveName = async () => {
    await renameWord(word.id, label.trim() || word.ta);
    await onSaved();
    setMsg('Name saved.');
  };

  const remove = async () => {
    await deleteWord(word.id);
    await onSaved();
    go('words');
  };

  const busy = ['opening', 'take1', 'take2', 'review', 'ask', 'saving'].includes(step);
  const recorded = word.refs.length > 0;

  return (
    <main className="screen add">
      <header className="bar">
        <button className="btn btn-quiet" onClick={() => go('words')}>
          ← Words
        </button>
        <h1>Record a word</h1>
      </header>

      <div className="picture picture-small">
        <span className="picture-emoji" aria-hidden="true">
          {word.emoji}
        </span>
      </div>

      <label className="field">
        <span>Your family's word for this picture</span>
        <input lang="ta" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} disabled={busy} />
        <small>
          Starter word: <span lang="ta">{word.ta}</span> ({word.en})
        </small>
      </label>

      <Phrase id={phrase} showEnglish={settings.showEnglish} />

      <ol className="steps" aria-label="Steps">
        <li className={step === 'take1' ? 'now' : ['take2', 'review', 'ask', 'saving', 'saved'].includes(step) ? 'done' : ''}>Say it after the beep</li>
        <li className={step === 'take2' ? 'now' : ['review', 'ask', 'saving', 'saved'].includes(step) ? 'done' : ''}>Say it once more</li>
        <li className={['review', 'ask'].includes(step) ? 'now' : ['saving', 'saved'].includes(step) ? 'done' : ''}>Check it sounds right</li>
      </ol>

      <LevelMeter meterRef={meterRef} />

      {step === 'ask' && (
        <div className="row yes-no">
          <button className="btn btn-yes" onClick={() => answer('yes')}>
            ✓ <span lang="ta">சரி</span> {settings.showEnglish && <small>Yes, save</small>}
          </button>
          <button className="btn btn-no" onClick={() => answer('no')}>
            ✗ <span lang="ta">வேண்டாம்</span> {settings.showEnglish && <small>No, again</small>}
          </button>
        </div>
      )}

      {(step === 'ready' || step === 'error' || step === 'saved') && (
        <div className="row">
          <button className="btn btn-primary" onClick={flow}>
            🎙️ {step === 'saved' || recorded ? 'Record again' : 'Start recording'}
          </button>
          {step === 'saved' && (
            <button className="btn btn-secondary" onClick={() => go('words')}>
              Next word
            </button>
          )}
        </div>
      )}

      {step === 'saved' && <p className="ok">Saved ✓</p>}
      {msg && <p className={step === 'error' ? 'error' : 'ok'}>{msg}</p>}

      {recorded && !busy && (
        <div className="row row-small">
          <button className="btn btn-quiet" onClick={saveName} disabled={label === word.label}>
            Save name only
          </button>
          <button className="btn btn-quiet danger" onClick={remove}>
            Delete recording
          </button>
        </div>
      )}
    </main>
  );
}

export default function AddWord({ wordId, words, settings, mic, ensureMic, onSaved, go }) {
  const word = wordId && words.find((w) => w.id === wordId);
  if (!word) return <WordGrid words={words} go={go} />;
  return <Recorder word={word} settings={settings} mic={mic} ensureMic={ensureMic} onSaved={onSaved} go={go} />;
}
