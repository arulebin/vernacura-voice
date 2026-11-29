// First-run setup, spoken in the app language, shown once (src/data/sample.js keeps the answers):
//   0 language: தமிழ் or English (settings.lang), with a tip for people who don't speak Tamil
//   1 welcome: what the app does
//   2 the child's name: asked aloud, heard by dictation (Chrome), or typed
//   3 consent: read aloud; the parent says "சரி" or taps ✓ (India's DPDP Act asks for a
//     parent's verifiable consent before a child's data is processed)
//   4 start: record our own words, or try the sample family
// Skip is always on screen. mode="consent" shows only step 3; App opens it when a
// recording screen is asked for without consent, and continues there on a yes.

import { useCallback, useEffect, useRef, useState } from 'react';
import { say } from '../voice/speak.js';
import { stopPlayback } from '../audio/player.js';
import { dictate, stopDictation, listenForCommand, stopListening, speechSupported } from '../voice/commands.js';
import { PHRASES } from '../data/phrases.js';
import { T, t, label, Pair, useLang } from '../data/ui-text.js';
import { cleanName, saveChild, saveConsent } from '../data/sample.js';

const FULL_STEPS = ['lang', 'welcome', 'name', 'consent', 'choose'];
const AGES = [2, 3, 4, 5, 6, 7];

function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

function stopVoice() {
  try {
    stopPlayback();
    stopDictation();
    stopListening();
  } catch {
    /* ignore */
  }
}

/** A spoken line on screen: the line as said, large, and the other language under it. */
function Spoken({ id, showEnglish, big = false }) {
  const p = PHRASES[id];
  if (!p) return null;
  return (
    <Pair
      as="div"
      className={`ob-spoken${big ? ' ob-spoken-big' : ''}`}
      ta={p.ta}
      en={p.en}
      showEnglish={showEnglish}
      mainAs="p"
      mainClass="ob-say"
      subAs="p"
      subClass="ob-say-en"
    />
  );
}

/** Step 0: the app language. Both languages always show here, whatever is chosen. */
function LangStep({ lang, onPick }) {
  return (
    <>
      <div className="ob-hero" aria-hidden="true">
        🗣️
      </div>
      <h1 className="ob-title">
        <T k="obLangTitle" showEnglish />
      </h1>
      <div className="ob-langs" role="group" aria-label="App language, ஆப் மொழி">
        <button
          type="button"
          className={`ob-lang-btn${lang === 'ta' ? ' is-on' : ''}`}
          aria-pressed={lang === 'ta'}
          lang="ta"
          onClick={() => onPick('ta')}
        >
          தமிழ்
        </button>
        <button
          type="button"
          className={`ob-lang-btn${lang === 'en' ? ' is-on' : ''}`}
          aria-pressed={lang === 'en'}
          lang="en"
          onClick={() => onPick('en')}
        >
          English
        </button>
      </div>
      <p className="ob-note ob-lang-tip">
        {/* For people who don't read Tamil: English first here, whatever is chosen. */}
        <T k="obLangTip" showEnglish lang="en" />
      </p>
    </>
  );
}

function ListenAgain({ onClick, busy, showEnglish }) {
  return (
    <button type="button" className="btn btn-quiet ob-listen" onClick={onClick} disabled={busy}>
      <span aria-hidden="true">🔊</span> <T k="obListen" showEnglish={showEnglish} />
    </button>
  );
}

function WelcomeStep({ en, onNext }) {
  const [speaking, setSpeaking] = useState(false);
  const alive = useAlive();
  const speak = useCallback(async () => {
    setSpeaking(true);
    await say('welcome');
    if (alive.current) setSpeaking(false);
  }, [alive]);

  // Plays if the browser allows sound before the first tap; "Hear it again" otherwise.
  useEffect(() => {
    speak();
    return stopVoice;
  }, [speak]);

  return (
    <>
      <div className="ob-hero" aria-hidden="true">
        👩‍👧
      </div>
      <h1 className="ob-title">
        <T k="obWelcomeTitle" showEnglish={en} />
      </h1>
      <ul className="ob-points">
        <li>
          <span className="ob-icon" aria-hidden="true">
            🏠
          </span>
          <T k="obPoint1" showEnglish={en} />
        </li>
        <li>
          <span className="ob-icon" aria-hidden="true">
            📱
          </span>
          <T k="obPoint2" showEnglish={en} />
        </li>
        <li>
          <span className="ob-icon" aria-hidden="true">
            💌
          </span>
          <T k="obPoint3" showEnglish={en} />
        </li>
      </ul>
      <ListenAgain onClick={speak} busy={speaking} showEnglish={en} />
      <button type="button" className="btn btn-primary btn-wide ob-next" onClick={onNext}>
        <T k="obNext" showEnglish={en} /> <span aria-hidden="true">→</span>
      </button>
    </>
  );
}

function NameStep({ en, initial, onNext }) {
  const [draft, setDraft] = useState(initial?.name || '');
  const [age, setAge] = useState(initial?.ageYears ?? null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const alive = useAlive();
  const typed = useRef(false); // once the parent types, dictation stops overwriting
  const canDictate = speechSupported();

  const listen = useCallback(async () => {
    if (!canDictate || !alive.current) return;
    typed.current = false;
    setListening(true);
    let quiet = null;
    const text = await dictate({
      maxMs: 8000,
      onPartial: (s) => {
        if (typed.current) return;
        setDraft(s);
        clearTimeout(quiet);
        quiet = setTimeout(stopDictation, 1400); // a name is short: stop after a pause
      },
    });
    clearTimeout(quiet);
    if (!alive.current) return;
    setListening(false);
    if (text && !typed.current) setDraft(cleanName(text));
  }, [alive, canDictate]);

  const ask = useCallback(async () => {
    stopDictation();
    setSpeaking(true);
    await say('ask_name');
    if (!alive.current) return;
    setSpeaking(false);
    await listen();
  }, [alive, listen]);

  useEffect(() => {
    ask();
    return stopVoice;
  }, [ask]);

  const next = () => {
    stopVoice();
    onNext({ name: draft, ageYears: age });
  };

  return (
    <>
      <div className="ob-hero" aria-hidden="true">
        🧒
      </div>
      <h1 className="ob-title">
        <T k="obNameTitle" showEnglish={en} />
      </h1>
      <Spoken id="ask_name" showEnglish={en} />
      <label className="field ob-name">
        <span>
          <T k="childName" showEnglish={en} />
        </span>
        <input
          value={draft}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="next"
          onChange={(e) => {
            typed.current = true;
            if (listening) stopDictation();
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') next();
          }}
        />
        <small>
          <T k="obNameHint" showEnglish={en} />
        </small>
      </label>
      {canDictate && (
        <div className="row">
          <button
            type="button"
            className={`btn btn-secondary ob-mic${listening ? ' is-listening' : ''}`}
            onClick={listening ? stopDictation : ask}
            disabled={speaking}
            aria-pressed={listening}
          >
            <span aria-hidden="true">🎙️</span> <T k={listening ? 'obListening' : 'obSayName'} showEnglish={en} />
          </button>
        </div>
      )}
      <fieldset className="ob-ages">
        <legend>
          <T k="obAge" showEnglish={en} />
        </legend>
        <div className="ob-age-row">
          {AGES.map((n) => (
            <button
              type="button"
              key={n}
              className={`ob-age${age === n ? ' is-on' : ''}`}
              aria-pressed={age === n}
              aria-label={label('obAgeYears', en, { n: n === 7 ? '7+' : n })}
              onClick={() => setAge(age === n ? null : n)}
            >
              {n === 7 ? '7+' : n}
            </button>
          ))}
        </div>
      </fieldset>
      <button type="button" className="btn btn-primary btn-wide ob-next" onClick={next}>
        <T k="obNext" showEnglish={en} /> <span aria-hidden="true">→</span>
      </button>
    </>
  );
}

function ConsentStep({ en, mode, onAgree, onSkipForNow }) {
  const [phase, setPhase] = useState('speaking'); // speaking | listening | waiting | thanks | declined
  const alive = useAlive();
  const decided = useRef(false);

  const decide = useCallback(
    async (answer, method) => {
      if (decided.current || !alive.current) return;
      decided.current = true;
      stopVoice();
      if (answer !== 'yes') {
        setPhase('declined');
        return;
      }
      saveConsent(method);
      setPhase('thanks');
      await say('consent_thanks');
      if (alive.current) onAgree(method);
    },
    [alive, onAgree],
  );

  const ask = useCallback(async () => {
    decided.current = false;
    stopVoice();
    setPhase('speaking');
    await say('consent');
    if (decided.current || !alive.current) return;
    setPhase('listening');
    const r = await listenForCommand(['yes', 'no'], { ms: 7000 });
    if (decided.current || !alive.current) return;
    if (r?.command) decide(r.command, 'voice');
    else setPhase('waiting'); // nothing heard: the ✓/✗ buttons stay
  }, [alive, decide]);

  useEffect(() => {
    ask();
    return () => {
      decided.current = true;
      stopVoice();
    };
  }, [ask]);

  if (phase === 'declined') {
    return (
      <>
        <div className="ob-hero" aria-hidden="true">
          🔒
        </div>
        <h1 className="ob-title">
          <T k="obConsentTitle" showEnglish={en} />
        </h1>
        <p className="ob-note" role="status">
          <T k="obDeclined" showEnglish={en} />
        </p>
        <button type="button" className="btn btn-secondary btn-wide ob-again" onClick={ask}>
          <T k="obAskAgain" showEnglish={en} />
        </button>
        <button type="button" className="btn btn-primary btn-wide ob-next" onClick={onSkipForNow}>
          <T k="obSkipForNow" showEnglish={en} />
        </button>
      </>
    );
  }

  if (phase === 'thanks') {
    return (
      <>
        <div className="ob-hero" aria-hidden="true">
          🙏
        </div>
        <div role="status">
          <Spoken id="consent_thanks" showEnglish={en} big />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ob-hero" aria-hidden="true">
        🤝
      </div>
      <h1 className="ob-title">
        <T k={mode === 'consent' ? 'obBeforeRecord' : 'obConsentTitle'} showEnglish={en} />
      </h1>
      <Spoken id="consent" showEnglish={en} />
      <p className="hint ob-why">
        <T k="obConsentWhy" showEnglish={en} />
      </p>
      <ListenAgain onClick={ask} busy={phase === 'speaking'} showEnglish={en} />
      <p className="ob-prompt" aria-live="polite">
        {phase === 'listening' && (
          <span className="ob-ear" aria-hidden="true">
            👂{' '}
          </span>
        )}
        <T k="obConsentSay" showEnglish={en} />
      </p>
      <div className="row yes-no ob-yes-no">
        <button type="button" className="btn btn-yes" onClick={() => decide('yes', 'tap')}>
          <span aria-hidden="true">✓</span> <T k="obAgree" showEnglish={en} />
        </button>
        <button type="button" className="btn btn-no" onClick={() => decide('no', 'tap')}>
          <span aria-hidden="true">✗</span> <T k="obDisagree" showEnglish={en} />
        </button>
      </div>
    </>
  );
}

function ChooseStep({ en, onOwn, onSample }) {
  const lang = useLang();
  const [state, setState] = useState('idle'); // idle | loading | failed
  const alive = useAlive();
  const sample = async () => {
    if (state === 'loading') return;
    setState('loading');
    try {
      await onSample();
    } catch {
      if (alive.current) setState('failed');
    }
  };
  return (
    <>
      <div className="ob-hero" aria-hidden="true">
        🌱
      </div>
      <h1 className="ob-title">
        <T k="obChooseTitle" showEnglish={en} />
      </h1>
      <button type="button" className="ob-choice ob-choice-own" onClick={onOwn}>
        <span className="ob-choice-icon" aria-hidden="true">
          🎙️
        </span>
        <span className="ob-choice-body">
          <strong>
            <T k="obRecordOwn" showEnglish={en} />
          </strong>
          <small>
            <T k="obRecordOwnDetail" showEnglish={en} />
          </small>
          {lang === 'en' && (
            <small className="ob-any-lang" lang="en">
              {t('anyLanguage', 'en')}
            </small>
          )}
        </span>
      </button>
      <button
        type="button"
        className="ob-choice ob-choice-sample"
        onClick={sample}
        disabled={state === 'loading'}
        aria-busy={state === 'loading'}
      >
        <span className="ob-choice-icon" aria-hidden="true">
          👨‍👩‍👧
        </span>
        <span className="ob-choice-body">
          <strong>
            <T k="trySample" showEnglish={en} />
          </strong>
          <small>
            <T
              k={state === 'loading' ? 'sampleLoading' : state === 'failed' ? 'sampleFailed' : 'trySampleDetail'}
              showEnglish={en}
            />
          </small>
        </span>
      </button>
    </>
  );
}

export default function Onboarding({
  mode = 'full',
  settings,
  child,
  onProfile,
  onLoadSample,
  onLang = () => {},
  onFinish,
  onConsented,
  onCancel,
}) {
  const steps = mode === 'consent' ? ['consent'] : FULL_STEPS;
  const [step, setStep] = useState(steps[0]);
  const en = settings.showEnglish;
  const index = steps.indexOf(step);
  const nextStep = () => setStep(steps[Math.min(index + 1, steps.length - 1)]);

  const skip = () => {
    stopVoice();
    if (mode === 'consent') onCancel();
    else onFinish('home');
  };

  let body;
  if (step === 'lang') {
    body = (
      <LangStep
        lang={settings.lang}
        onPick={(l) => {
          onLang(l);
          nextStep();
        }}
      />
    );
  } else if (step === 'welcome') {
    body = <WelcomeStep en={en} onNext={nextStep} />;
  } else if (step === 'name') {
    body = (
      <NameStep
        en={en}
        initial={child}
        onNext={(c) => {
          saveChild(c);
          onProfile();
          nextStep();
        }}
      />
    );
  } else if (step === 'consent') {
    body = (
      <ConsentStep
        en={en}
        mode={mode}
        onAgree={() => {
          onProfile();
          if (mode === 'consent') onConsented();
          else nextStep();
        }}
        onSkipForNow={() => {
          if (mode === 'consent') onCancel();
          else nextStep();
        }}
      />
    );
  } else {
    body = (
      <ChooseStep
        en={en}
        onOwn={() => onFinish('words')}
        onSample={async () => {
          await onLoadSample();
          onFinish('home');
        }}
      />
    );
  }

  return (
    <main className={`screen ob ob-${step}`}>
      <header className="ob-top">
        {steps.length > 1 ? (
          <p className="ob-step">
            <span className="ob-dots" aria-hidden="true">
              {steps.map((s, i) => (
                <span key={s} className={`ob-dot${i === index ? ' is-now' : i < index ? ' is-done' : ''}`} />
              ))}
            </span>
            <span className="ob-sr">{label('obStep', en, { n: index + 1, total: steps.length })}</span>
          </p>
        ) : (
          <span />
        )}
        <button type="button" className="btn btn-quiet ob-skip" onClick={skip}>
          <T k={mode === 'consent' ? 'obSkipForNow' : 'obSkip'} showEnglish={en} />
        </button>
      </header>
      <section className="ob-body" key={step}>
        {body}
      </section>
      {index > 0 && step !== 'choose' && mode !== 'consent' && (
        <button type="button" className="btn btn-quiet ob-back" onClick={() => setStep(steps[index - 1])}>
          <T k="obBack" showEnglish={en} />
        </button>
      )}
    </main>
  );
}
