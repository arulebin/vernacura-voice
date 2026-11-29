// Parent progress screen: a 5-week practice calendar (weekly goal 5 of 7 days) and one
// card per word with a sparkline of the best score in each session. Words the therapist
// suggested come first. Everything is read from this device's IndexedDB; the only network
// call is the therapist's word list, and the screen works without it.

import { useEffect, useMemo, useState } from 'react';
import { progressByWord, practiceDays, wordLabels } from '../store/db.js';
import { getWordList } from '../api.js';
import { WORDS } from '../data/words.js';
import { T, Pair, useLang } from '../data/ui-text.js';
import { WordName, ScoreStars, starsFor } from './Practice.jsx';
import { TX, tx } from '../data/ui-text-parent.js';
import { TP, tp, labelP, WEEKDAYS, MONTHS } from '../data/ui-text-progress.js';
import { calendarWeeks, orderWithSuggested, sparklinePath, WEEKLY_GOAL } from './progress-lib.js';
import { practiseNext } from './next-lib.js';
import './progress.css';

const FAMILY_KEY = 'vernacura.family';
const WEEKS = 5;

function storedFamily() {
  try {
    const code = localStorage.getItem(FAMILY_KEY);
    return /^\d{6}$/.test(code || '') ? code : null;
  } catch {
    return null;
  }
}

function wordInfo(wordId, labels) {
  const w = WORDS.find((x) => x.id === wordId);
  return {
    label: labels.get(wordId) || w?.ta || wordId,
    emoji: w?.emoji || '🔤',
    en: w?.en || '',
  };
}

export default function Progress({ go, settings, family, words = [] }) {
  const en = Boolean(settings?.showEnglish);
  const [state, setState] = useState({ status: 'loading', progress: [], days: new Set(), labels: new Map() });
  const [suggested, setSuggested] = useState([]);
  const now = useMemo(() => Date.now(), []);
  const weeksShell = useMemo(() => calendarWeeks({ now, weeks: WEEKS }), [now]);
  const code = family || storedFamily();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [progress, days, labels] = await Promise.all([
          progressByWord(),
          practiceDays(weeksShell[0].start),
          wordLabels().catch(() => new Map()),
        ]);
        if (alive) setState({ status: 'ready', progress, days, labels });
      } catch {
        if (alive) setState((s) => ({ ...s, status: 'failed' }));
      }
    })();
    if (code) {
      getWordList(code).then((ids) => {
        if (alive && Array.isArray(ids)) setSuggested(ids);
      });
    }
    return () => {
      alive = false;
    };
  }, [code, weeksShell]);

  const weeks = useMemo(() => calendarWeeks({ now, weeks: WEEKS, practised: state.days }), [now, state.days]);
  const cards = useMemo(() => orderWithSuggested(state.progress, suggested), [state.progress, suggested]);
  const practisedAny = state.progress.some((p) => p.sessions > 0);
  const thisWeek = weeks[weeks.length - 1];
  const recordedIds = useMemo(() => new Set(words.filter((w) => w.refs?.length > 0).map((w) => w.id)), [words]);
  const next = useMemo(
    () => practiseNext({ progress: state.progress, suggested, recordedIds }),
    [state.progress, suggested, recordedIds],
  );
  const anyUnsure = state.progress.some((p) => p.uncertain > 0);

  return (
    <main className="screen progress">
      <header className="bar">
        <h1>
          <TP k="progress" showEnglish={en} />
        </h1>
        <button className="btn btn-quiet" onClick={() => go('home')}>
          <T k="backHome" showEnglish={en} />
        </button>
      </header>

      {state.status === 'loading' && (
        <p className="hint">
          <TP k="loading" showEnglish={en} />
        </p>
      )}
      {state.status === 'failed' && (
        <p className="error">
          <TP k="loadFailed" showEnglish={en} />
        </p>
      )}

      {state.status === 'ready' && !practisedAny && (
        <section className="pg-empty">
          <span className="pg-empty__icon" aria-hidden="true">
            🌱
          </span>
          <h2>
            <TP k="emptyTitle" showEnglish={en} />
          </h2>
          <p className="hint">
            <TP k="emptyBody" showEnglish={en} />
          </p>
        </section>
      )}

      {state.status === 'ready' && (next.toRecord.length > 0 || next.lowest.length > 0) && (
        <NextCard next={next} labels={state.labels} go={go} showEnglish={en} />
      )}

      {state.status === 'ready' && practisedAny && (
        <Calendar weeks={weeks} thisWeek={thisWeek} showEnglish={en} />
      )}

      {state.status === 'ready' && cards.length > 0 && (
        <section className="pg-words">
          <h2>
            <TP k="wordsTitle" showEnglish={en} />
          </h2>
          {practisedAny && (
            <p className="hint">
              <TP k="wordsHint" showEnglish={en} />
            </p>
          )}
          <ul className="pg-cards">
            {cards.map((p) => (
              <WordCard
                key={p.wordId}
                p={p}
                info={wordInfo(p.wordId, state.labels)}
                showEnglish={en}
                showNumbers={Boolean(settings?.showNumbers)}
              />
            ))}
          </ul>
          {anyUnsure && (
            <p className="hint pg-unsure-note">
              <TX k="unsureExplain" showEnglish={en} />
            </p>
          )}
          {practisedAny && (
            <p className="hint">
              {settings?.showNumbers ? <TP k="scoresGuide" showEnglish={en} /> : <TX k="starsGuide" showEnglish={en} />}
            </p>
          )}
        </section>
      )}
    </main>
  );
}

/** Therapist-suggested words still to record (one tap opens the recorder) and the weakest practised ones. */
function NextCard({ next, labels, go, showEnglish: en }) {
  const chip = (id) => {
    const info = wordInfo(id, labels);
    return (
      <>
        <span aria-hidden="true">{info.emoji}</span> <span lang="ta">{info.label}</span>
        {en && info.en && <small className="gloss">{info.en}</small>}
      </>
    );
  };
  return (
    <section className="pg-next" aria-labelledby="pg-next-title">
      <h2 id="pg-next-title">
        <TX k="nextTitle" showEnglish={en} />
      </h2>
      {next.toRecord.length > 0 && (
        <>
          <p className="hint">
            <TX k="nextRecord" showEnglish={en} />
          </p>
          <div className="pg-next__list">
            {next.toRecord.map((id) => (
              <button key={id} type="button" className="pg-next__chip is-record" onClick={() => go(`add:${id}`)}>
                <span className="pg-next__mic" aria-hidden="true">
                  🎙️
                </span>
                {chip(id)}
              </button>
            ))}
          </div>
        </>
      )}
      {next.lowest.length > 0 && (
        <>
          <p className="hint">
            <TX k="nextLow" showEnglish={en} />
          </p>
          <ul className="pg-next__list">
            {next.lowest.map((id) => (
              <li key={id} className="pg-next__chip">
                {chip(id)}
              </li>
            ))}
          </ul>
          <p className="hint">
            <TX k="nextLowHint" showEnglish={en} />
          </p>
        </>
      )}
    </section>
  );
}

function Calendar({ weeks, thisWeek, showEnglish }) {
  // `en` shows the English gloss (Tamil mode); `inEn` = the app speaks English (English mode).
  const en = showEnglish;
  const inEn = useLang() === 'en' || en;
  const total = weeks.reduce((n, w) => n + w.count, 0);
  return (
    <section className="pg-cal-wrap">
      <div className="pg-cal-head">
        <h2>
          <TP k="calendar" showEnglish={en} />
        </h2>
        <span className={`pg-week-now${thisWeek.goalMet ? ' is-met' : ''}`}>
          <TP k="thisWeek" showEnglish={en} vars={{ d: Math.min(thisWeek.count, WEEKLY_GOAL), g: WEEKLY_GOAL }} />
        </span>
      </div>
      <div className="pg-cal" role="table" aria-label={labelP('calendarLabel', en, { n: total })}>
        <div className="pg-cal__row pg-cal__row--head" role="row">
          {WEEKDAYS.map((d) => (
            <span key={d.en} className="pg-cal__dow" role="columnheader">
              <Pair as={null} ta={d.ta} en={d.en} showEnglish={en} mainClass="" subClass="" />
            </span>
          ))}
          <span className="pg-cal__dow pg-cal__dow--goal" role="columnheader" aria-label={`${WEEKLY_GOAL}/7`}>
            🎯
          </span>
        </div>
        {weeks.map((w) => (
          <div key={w.start} className="pg-cal__row" role="row">
            {w.days.map((d, i) => {
              const showMonth = d.day === 1 || (i === 0 && w === weeks[0]);
              const month = MONTHS[d.month];
              const state = d.practised ? tp('dayPractised', inEn ? 'en' : 'ta') : tp('dayNot', inEn ? 'en' : 'ta');
              const cls = ['pg-day', d.practised && 'is-done', d.today && 'is-today', d.future && 'is-future']
                .filter(Boolean)
                .join(' ');
              return (
                <span
                  key={d.key}
                  className={cls}
                  role="cell"
                  aria-label={d.future ? `${d.day} ${inEn ? month.en : month.ta}` : `${d.day} ${inEn ? month.en : month.ta}: ${state}`}
                >
                  {showMonth && (
                    <small className="pg-day__month" lang={inEn ? 'en' : 'ta'} aria-hidden="true">
                      {inEn ? month.en : month.ta}
                    </small>
                  )}
                  <span aria-hidden="true">{d.day}</span>
                  {d.practised && (
                    <span className="pg-day__tick" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </span>
              );
            })}
            <span className={`pg-cal__goal${w.goalMet ? ' is-met' : ''}`} role="cell">
              {w.goalMet ? '⭐' : `${Math.min(w.count, WEEKLY_GOAL)}/${WEEKLY_GOAL}`}
            </span>
          </div>
        ))}
      </div>
      <p className="hint">
        <TP k="calendarHint" showEnglish={en} />
      </p>
    </section>
  );
}

function Sparkline({ points, label }) {
  const W = 132;
  const H = 44;
  const { d, points: pts } = sparklinePath(
    points.map((p) => p.best),
    { width: W, height: H, pad: 5 },
  );
  const mid = sparklinePath([50, 50], { width: W, height: H, pad: 5 });
  const last = pts[pts.length - 1];
  // Colour the latest dot by its score band, the same bands the therapist chart uses.
  const lastBest = points[points.length - 1]?.best ?? 0;
  const lastBand = lastBest >= 75 ? 'good' : lastBest >= 50 ? 'mid' : 'low';
  return (
    <svg className="pg-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
      <title>{label}</title>
      <path d={mid.d} className="pg-spark__mid" />
      {pts.length > 1 && <path d={d} className="pg-spark__line" />}
      {pts.map((p) => (
        <circle key={p.i} cx={p.x} cy={p.y} r={p === last ? 4 : 2.5} className={p === last ? `pg-spark__last pg-spark__last--${lastBand}` : 'pg-spark__dot'} />
      ))}
    </svg>
  );
}

function band(score) {
  if (score == null) return 'none';
  if (score >= 75) return 'high';
  if (score >= 50) return 'mid';
  return 'low';
}

const BAND_WORD = { 3: 'bandGreat', 2: 'bandMid', 1: 'bandLow' };

function WordCard({ p, info, showEnglish, showNumbers }) {
  const en = showEnglish;
  const inEn = useLang() === 'en';
  const lang = en || inEn ? 'en' : 'ta';
  // Numbers only when the parent switched them on; otherwise each session's band.
  const list =
    p.points.map((x) => (showNumbers ? Math.round(x.best) : tx(BAND_WORD[starsFor(x.best)], lang))).join(', ') ||
    tp('noScore', lang);
  const sparkLabel = tp('sparkLabel', lang, { w: info.label, list });
  return (
    <li className={`pg-card${p.suggested ? ' is-suggested' : ''}`}>
      <div className="pg-card__head">
        <span className="pg-card__emoji" aria-hidden="true">
          {info.emoji}
        </span>
        <span className="pg-card__name">
          {inEn ? (
            <WordName word={WORDS.find((w) => w.id === p.wordId) || { ta: info.label }} label={info.label} />
          ) : (
            <>
              <span lang="ta">{info.label}</span>
              {en && info.en && <small className="gloss">{info.en}</small>}
            </>
          )}
        </span>
        {p.suggested && (
          <span className="pg-badge">
            <TP k="suggested" showEnglish={en} />
          </span>
        )}
      </div>
      {p.sessions === 0 ? (
        <p className="hint pg-card__none">
          <TP k="notYet" showEnglish={en} />
        </p>
      ) : (
        <div className="pg-card__body">
          {p.points.length ? (
            <Sparkline points={p.points} label={sparkLabel} />
          ) : (
            <span className="pg-spark pg-spark--empty" aria-hidden="true" />
          )}
          <div className={`pg-best pg-best--${band(p.latestBest)}`}>
            <ScoreStars score={p.latestBest} showNumbers={showNumbers} showEnglish={en} />
            <small>
              <TP k="latestBest" showEnglish={en} />
            </small>
          </div>
        </div>
      )}
      {p.sessions > 0 && (
        <div className="pg-card__meta">
          <span>
            <TP k={p.sessions === 1 ? 'sessions1' : 'sessionsN'} showEnglish={en} vars={{ n: p.sessions }} />
          </span>
          {p.points.length === 1 && (
            <span className="pg-card__soft">
              <TP k="oneSession" showEnglish={en} />
            </span>
          )}
          {p.uncertain > 0 && (
            <span className="pg-card__unsure">
              <TP k="uncertainN" showEnglish={en} vars={{ n: p.uncertain }} />
            </span>
          )}
        </div>
      )}
    </li>
  );
}
