// The intake screening step of the first-run setup (Onboarding.jsx): a short intro, then
// 5 to 7 questions about the child, one per screen, each spoken in the app language with big
// answer buttons. Yes/no questions also take a spoken "சரி / ஆமா / yes" or "இல்ல / no".
// The last screen shows the route from routeIntake() (src/data/intake.js): "please see a
// doctor first", "get a hearing test", and the suggested starting point. It is a screening,
// not a diagnosis, and the screen says so. The result is saved to localStorage
// 'vernacura.intake'; the answers so far survive a reload (sessionStorage).

import { useCallback, useEffect, useRef, useState } from 'react';
import { say } from '../voice/speak.js';
import { stopPlayback } from '../audio/player.js';
import { listenForCommand, stopListening, speechSupported } from '../voice/commands.js';
import { PHRASES } from '../data/phrases.js';
import { Pair, T, label } from '../data/ui-text.js';
import { appLang } from '../data/lang.js';
import {
  visibleQuestions,
  pruneAnswers,
  answerFromCommand,
  saveIntake,
  startLine,
  it,
} from '../data/intake.js';
import './intake.css';

const DRAFT_KEY = 'vernacura.intakeDraft';

function readDraft() {
  try {
    const d = JSON.parse(globalThis.sessionStorage?.getItem(DRAFT_KEY) || 'null');
    if (d && typeof d.answers === 'object' && (d.pos === 'intro' || Number.isInteger(d.pos))) return d;
  } catch {
    /* ignore */
  }
  return null;
}

function writeDraft(d) {
  try {
    if (d) globalThis.sessionStorage?.setItem(DRAFT_KEY, JSON.stringify(d));
    else globalThis.sessionStorage?.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked: a reload starts the questions again */
  }
}

/** Forget the unfinished answers (when the setup is skipped or finished). */
export function clearIntakeDraft() {
  writeDraft(null);
}

function stopVoice() {
  try {
    stopPlayback();
    stopListening();
  } catch {
    /* ignore */
  }
}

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

/** An INTAKE_UI entry as the two-line Pair. */
function I({ k, en, vars }) {
  return <Pair ta={it(k, 'ta', vars)} en={it(k, 'en', vars)} showEnglish={en} />;
}

function Spoken({ id, en }) {
  const p = PHRASES[id];
  if (!p) return null;
  return (
    <Pair
      as="div"
      className="ob-spoken in-spoken"
      ta={p.ta}
      en={p.en}
      showEnglish={en}
      mainAs="p"
      mainClass="ob-say"
      subAs="p"
      subClass="ob-say-en"
    />
  );
}

function HearAgain({ en, onClick, busy }) {
  return (
    <button type="button" className="btn btn-quiet in-again" onClick={onClick} disabled={busy}>
      <span aria-hidden="true">🔊</span> <T k="obListen" showEnglish={en} />
    </button>
  );
}

function Intro({ en, after, onBegin, onSkip }) {
  const [speaking, setSpeaking] = useState(false);
  const alive = useAlive();
  const speak = useCallback(async () => {
    setSpeaking(true);
    await say('intake_intro');
    if (alive.current) setSpeaking(false);
  }, [alive]);

  useEffect(() => {
    let live = true;
    // Let the consent "thank you" finish first, then ask.
    Promise.resolve(after)
      .catch(() => {})
      .then(() => {
        if (live) speak();
      });
    return () => {
      live = false;
      stopVoice();
    };
  }, [after, speak]);

  return (
    <>
      <div className="ob-hero in-hero" aria-hidden="true">
        📝
      </div>
      <h1 className="ob-title">
        <I k="title" en={en} />
      </h1>
      <Spoken id="intake_intro" en={en} />
      <p className="hint in-note">
        <I k="notDiagnosis" en={en} />
      </p>
      <HearAgain en={en} onClick={speak} busy={speaking} />
      <div className="ob-actions">
        <button type="button" className="btn btn-primary btn-wide" onClick={onBegin}>
          <I k="begin" en={en} /> <span aria-hidden="true">→</span>
        </button>
        <button type="button" className="btn btn-quiet btn-wide in-skip" onClick={onSkip}>
          <I k="skipQuestions" en={en} />
        </button>
      </div>
    </>
  );
}

function Question({ en, q, n, total, value, onAnswer }) {
  const [phase, setPhase] = useState('speaking'); // speaking | listening | waiting
  const alive = useAlive();
  const answered = useRef(false);
  const canListen = !!q.voice && speechSupported();
  // The parent's callback changes on every render; the question must not be asked again.
  const answerRef = useRef(onAnswer);
  answerRef.current = onAnswer;

  const ask = useCallback(async () => {
    answered.current = false;
    stopVoice();
    setPhase('speaking');
    await say(q.phrase);
    if (answered.current || !alive.current) return;
    if (!canListen) {
      setPhase('waiting');
      return;
    }
    setPhase('listening');
    const r = await listenForCommand(['yes', 'no'], { ms: 6000 });
    if (answered.current || !alive.current) return;
    const v = answerFromCommand(q, r?.command);
    if (v) {
      answered.current = true;
      answerRef.current(v, 'voice');
    } else {
      setPhase('waiting'); // nothing heard: the buttons stay
    }
  }, [alive, canListen, q]);

  useEffect(() => {
    ask();
    return () => {
      answered.current = true;
      stopVoice();
    };
  }, [ask]);

  const tap = (v) => {
    if (answered.current) return;
    answered.current = true;
    stopVoice();
    answerRef.current(v, 'tap');
  };

  return (
    <>
      <div className="in-progress">
        <div className="in-progress-text">
          <p className="in-count">
            <I k="question" en={en} vars={{ n, total }} />
          </p>
          <div
            className="in-bar"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={total}
            aria-valuenow={n}
            aria-label={it('question', appLang(), { n, total })}
          >
            <span style={{ width: `${Math.round((n / total) * 100)}%` }} />
          </div>
        </div>
        <button
          type="button"
          className="btn btn-quiet in-again-icon"
          onClick={ask}
          disabled={phase === 'speaking'}
          aria-label={label('obListen', en)}
          title={label('obListen', en)}
        >
          <span aria-hidden="true">🔊</span>
        </button>
      </div>
      <h1 className="in-q">
        <Pair ta={q.ta} en={q.en} showEnglish={en} mainClass="in-q-main" subClass="in-q-sub" />
      </h1>
      <div className={`in-options${q.options.length > 4 ? ' is-many' : ''}`} role="group">
        {q.options.map((o) => (
          <button
            type="button"
            key={o.value}
            className={`in-option${value === o.value ? ' is-on' : ''}`}
            aria-pressed={value === o.value}
            onClick={() => tap(o.value)}
          >
            <Pair ta={o.ta} en={o.en} showEnglish={en} />
          </button>
        ))}
      </div>
      {canListen && (
        <p className="in-prompt" aria-live="polite">
          {phase === 'listening' && (
            <span className="ob-ear" aria-hidden="true">
              👂{' '}
            </span>
          )}
          <I k="sayYesNo" en={en} />
        </p>
      )}
    </>
  );
}

function Result({ en, record, onContinue }) {
  const { route } = record;
  const hearing = route.flags.includes('hearing');
  const phrase = route.doctorFirst ? 'intake_doctor' : hearing ? 'intake_hearing_test' : 'intake_done';
  const [speaking, setSpeaking] = useState(false);
  const alive = useAlive();
  const speak = useCallback(async () => {
    setSpeaking(true);
    await say(phrase);
    if (alive.current) setSpeaking(false);
  }, [alive, phrase]);

  useEffect(() => {
    speak();
    return stopVoice;
  }, [speak]);

  const title = route.doctorFirst ? 'doctorTitle' : hearing ? 'hearingTitle' : 'doneTitle';
  const start = startLine(route.start);
  const tone = route.doctorFirst ? 'is-doctor' : hearing ? 'is-hearing' : 'is-ok';
  return (
    <>
      <div className="ob-hero in-hero" aria-hidden="true">
        {route.doctorFirst ? '🩺' : hearing ? '👂' : '🌟'}
      </div>
      <h1 className={`ob-title in-result-title ${tone}`} role="status">
        <I k={title} en={en} />
      </h1>
      <p className="hint in-note">
        <I k="notDiagnosis" en={en} />
      </p>
      {route.advice.length > 0 && (
        <ul className={`in-advice ${tone}`}>
          {route.advice.map((a, i) => (
            <li key={a.flag}>
              {i > 0 && route.doctorFirst && (
                <strong className="in-also">
                  <I k="alsoCheck" en={en} />
                </strong>
              )}
              <Pair ta={a.ta} en={a.en} showEnglish={en} />
            </li>
          ))}
        </ul>
      )}
      <p className="in-start">
        <Pair ta={start.ta} en={start.en} showEnglish={en} />
      </p>
      {route.doctorFirst && (
        <p className="hint in-note">
          <I k="stillPractise" en={en} />
        </p>
      )}
      <HearAgain en={en} onClick={speak} busy={speaking} />
      <div className="ob-actions">
        <button type="button" className="btn btn-primary btn-wide" onClick={onContinue}>
          <I k={route.doctorFirst ? 'practiseAnyway' : 'continue'} en={en} /> <span aria-hidden="true">→</span>
        </button>
      </div>
    </>
  );
}

/**
 * Props: en (show both languages), ageYears (from the name step, or undefined), after (a
 * promise to wait for before the first spoken line), onDone(record) once the result is read,
 * onSkip() to skip the questions, onBack() to leave from the intro.
 */
export default function Intake({ en, ageYears, after, onDone, onSkip, onBack }) {
  const base = ageYears != null ? { ageYears } : {};
  const [draft] = useState(readDraft);
  const [answers, setAnswers] = useState(() => pruneAnswers({ ...(draft?.answers || {}), ...base }));
  const [pos, setPos] = useState(() => draft?.pos ?? 'intro'); // 'intro' | question index | 'result'
  const [record, setRecord] = useState(null);
  const list = visibleQuestions(answers);

  // Keep the answers so far, so a reload comes back to the same question.
  useEffect(() => {
    if (pos !== 'result') writeDraft({ answers, pos });
  }, [answers, pos]);

  const answer = useCallback(
    (q, value) => {
      const next = pruneAnswers({ ...answers, [q.id]: value });
      const qs = visibleQuestions(next);
      const at = qs.findIndex((x) => x.id === q.id) + 1;
      setAnswers(next);
      if (at >= qs.length) {
        writeDraft(null);
        setRecord(saveIntake(next));
        setPos('result');
      } else {
        setPos(at);
      }
    },
    [answers],
  );

  const skip = () => {
    stopVoice();
    writeDraft(null);
    onSkip();
  };

  let body;
  let back = null;
  if (pos === 'result' && record) {
    body = (
      <Result
        en={en}
        record={record}
        onContinue={() => {
          stopVoice();
          onDone(record);
        }}
      />
    );
    back = () => setPos(list.length - 1);
  } else if (pos === 'intro' || !list[pos]) {
    body = <Intro en={en} after={after} onBegin={() => setPos(0)} onSkip={skip} />;
    back = onBack;
  } else {
    const q = list[pos];
    body = (
      <Question
        key={q.id}
        en={en}
        q={q}
        n={pos + 1}
        total={list.length}
        value={answers[q.id]}
        onAnswer={(v) => answer(q, v)}
      />
    );
    back = () => setPos(pos === 0 ? 'intro' : pos - 1);
  }

  return (
    <div className="in" data-pos={String(pos)}>
      <section className="ob-body in-body" key={String(pos)}>
        {body}
      </section>
      <div className="in-foot">
        {back && (
          <button
            type="button"
            className="btn btn-quiet ob-back"
            onClick={() => {
              stopVoice();
              back();
            }}
          >
            <T k="obBack" showEnglish={en} />
          </button>
        )}
        {typeof pos === 'number' && (
          <button type="button" className="btn btn-quiet in-skip-q" onClick={skip}>
            <I k="skipQuestions" en={en} />
          </button>
        )}
      </div>
    </div>
  );
}

