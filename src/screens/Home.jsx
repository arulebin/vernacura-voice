// Home: one big Start (the tap that opens the mic and unlocks audio), the week's
// goal ring, the sticker shelf, and the therapist's reply when there is one.
// With no words recorded yet it offers the sample family (a synthetic sample voice
// for 5 words) so a first session can be tried at once; sample words are labelled.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  weeklyGoal,
  stickers as countStickers,
  progressByWord,
  interruptedSessions,
  saveSession,
  listSessions,
  markSessionSent,
} from '../store/db.js';
import { getReplies, replyUrl, markHeard, getWordList, postSession } from '../api.js';
import { getFamilyCode } from '../store/family.js';
import { sessionFromAttempts, flushOutboxOnce } from '../session/recover.js';
import { practiseNext } from './next-lib.js';
import { TX } from '../data/ui-text-parent.js';
import { getIntake, startLine } from '../data/intake.js';
import { openGridAt } from './AddWord.jsx';
import { tryPlayUrl } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { Phrase } from './Practice.jsx';
import { T, t, label, Pair } from '../data/ui-text.js';
import LangToggle from './LangToggle.jsx';
import { sampleIdsInUse } from '../data/sample.js';
import { WORDS } from '../data/words.js';

const STICKERS = ['🦁', '🐘', '🦜', '🐢', '🐠', '🦋', '🐞', '🐯', '🐒', '🦚', '🐬', '🐝'];
const SHELF_MAX = 24;
const REPLY_RECENT_MS = 7 * 24 * 3600 * 1000; // a heard reply stays on Home this long

function GoalRing({ days, goal, showEnglish }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, days / goal);
  return (
    <div className="goal">
      <svg viewBox="0 0 100 100" className="goal-ring" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="goal-track" />
        {frac > 0 && (
        <circle
          cx="50"
          cy="50"
          r={r}
          className="goal-fill"
          strokeDasharray={`${c * frac} ${c}`}
          transform="rotate(-90 50 50)"
        />
        )}
      </svg>
      <div className="goal-text">
        <strong>
          {Math.min(days, goal)}/{goal}
        </strong>
        <T k="days" showEnglish={showEnglish} />
      </div>
    </div>
  );
}

function SampleCard({ onLoad, showEnglish: en }) {
  const [state, setState] = useState('idle'); // idle | loading | failed
  const alive = useRef(true);
  useEffect(() => () => (alive.current = false), []);
  const load = async () => {
    if (state === 'loading') return;
    setState('loading');
    try {
      await onLoad();
    } catch {
      if (alive.current) setState('failed');
    }
  };
  return (
    <button type="button" className="sample-card" onClick={load} disabled={state === 'loading'} aria-busy={state === 'loading'}>
      <span className="sample-card-icon" aria-hidden="true">
        👨‍👩‍👧
      </span>
      <span className="sample-card-body">
        <strong>
          <T k="trySample" showEnglish={en} />
        </strong>
        <small>
          <T k={state === 'loading' ? 'sampleLoading' : state === 'failed' ? 'sampleFailed' : 'trySampleDetail'} showEnglish={en} />
        </small>
        <small className="sample-check-off">
          <T k="sampleCheckOff" showEnglish={en} />
        </small>
      </span>
    </button>
  );
}

export default function Home({
  words = [],
  recordedCount,
  family,
  settings,
  child,
  micError,
  go,
  onStart,
  onLoadSample,
  onLang,
  onShowSession,
}) {
  const [goal, setGoal] = useState({ days: 0, goal: 5 });
  const [stickerCount, setStickerCount] = useState(0);
  const [replies, setReplies] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [next, setNext] = useState({ toRecord: [], lowest: [] });

  // "Practise next": the therapist's suggestions still to record, else the weakest words.
  useEffect(() => {
    let alive = true;
    const recordedIds = new Set(words.filter((w) => w.refs?.length > 0).map((w) => w.id));
    Promise.all([progressByWord().catch(() => []), getWordList(family).catch(() => null)]).then(([progress, suggested]) => {
      if (alive) setNext(practiseNext({ progress, suggested: suggested || [], recordedIds, limit: 2 }));
    });
    return () => {
      alive = false;
    };
  }, [words, family]);
  // A session that stopped early (reload, closed tab): its tries are stored, offer them.
  const [interrupted, setInterrupted] = useState(null);
  useEffect(() => {
    let alive = true;
    interruptedSessions()
      .then((groups) => alive && setInterrupted(groups[0] || null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const keepInterrupted = async (open) => {
    const g = interrupted;
    if (!g) return;
    const s = sessionFromAttempts(g.id, g.attempts, (id) => {
      const w = words.find((x) => x.id === id) || WORDS.find((x) => x.id === id);
      return { label: w?.label || w?.ta, emoji: w?.emoji };
    });
    setInterrupted(null);
    // A session row makes it an ordinary (unsent) session: it is not offered again.
    await saveSession({ id: s.id, startedAt: s.startedAt, endedAt: s.endedAt, results: s.results, sent: false, recovered: true }).catch(
      () => {},
    );
    if (open) onShowSession?.(s);
  };

  // Sessions the parent asked to send that could not go: send them now and when online.
  const [outbox, setOutbox] = useState(null); // { state: 'sending' | 'sent' | 'waiting', n }
  const flush = useCallback(async () => {
    let waiting = 0;
    try {
      waiting = (await listSessions()).filter((r) => !r.sent && r.outbox).length;
    } catch {
      return;
    }
    if (!waiting) return;
    setOutbox({ state: 'sending', n: waiting });
    const r = await flushOutboxOnce({
      list: listSessions,
      post: postSession,
      markSent: markSessionSent,
      family: () => getFamilyCode() || family,
    }).catch(() => ({ failed: waiting, sent: 0 }));
    setOutbox(r.failed ? { state: 'waiting', n: r.failed } : { state: 'sent', n: r.sent });
  }, [family]);
  useEffect(() => {
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [flush]);

  // The setup questions' result: calm advice when a flag was raised, and where to start
  // while nothing is recorded yet.
  const [intake] = useState(() => getIntake());
  const flags = intake?.route?.flags || [];
  const seeDoctor = flags.includes('urgent') || flags.includes('doctor');
  const hearing = flags.includes('hearing');
  const adviceKey = seeDoctor && hearing ? 'adviceBoth' : seeDoctor ? 'adviceDoctor' : hearing ? 'adviceHearing' : null;
  const startId = intake?.route?.start;
  const openStart = () => {
    const lv = intake?.route?.level;
    if (lv) openGridAt(lv.category, lv.level);
    go('words');
  };

  const nameOf = (id) => words.find((w) => w.id === id)?.label || WORDS.find((w) => w.id === id)?.ta || id;

  const refreshReplies = useCallback(async () => {
    setReplies(await getReplies(family));
  }, [family]);

  useEffect(() => {
    weeklyGoal().then(setGoal).catch(() => {});
    countStickers().then(setStickerCount).catch(() => {});
    refreshReplies();
  }, [refreshReplies]);

  // The banner: an unheard reply first; else the one just played, or the newest heard one
  // from the last week, shown as "heard" and still replayable.
  const [heardId, setHeardId] = useState(null);
  const unheard = replies.filter((r) => !r.heard);
  const latestHeard = replies
    .filter((r) => r.heard)
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0];
  const recent = latestHeard && Date.now() - (Date.parse(latestHeard.createdAt) || 0) < REPLY_RECENT_MS;
  const reply = unheard[0] || replies.find((r) => r.sessionId === heardId) || (recent ? latestHeard : null);
  const isHeard = Boolean(reply?.heard);

  const playReply = async () => {
    if (!reply || playing) return;
    setPlaying(true);
    setPlayFailed(false);
    let played = false;
    try {
      if (!reply.heard) await say('new_reply');
      played = await tryPlayUrl(replyUrl(reply.sessionId, family));
      // Only a reply that actually played counts as heard; otherwise the banner stays.
      if (played) {
        setHeardId(reply.sessionId);
        if (!reply.heard) await markHeard(reply.sessionId, family);
      }
    } catch {
      /* the banner stays until it plays */
    }
    setPlayFailed(!played);
    setPlaying(false);
    refreshReplies();
  };

  const start = async () => {
    setStarting(true);
    try {
      await onStart();
    } finally {
      setStarting(false);
    }
  };

  const en = settings.showEnglish;
  const canStart = recordedCount > 0;
  const shown = Math.min(stickerCount, SHELF_MAX);
  const sampleCount = sampleIdsInUse(words).length;

  return (
    <main className="screen home">
      <header className="home-top">
        <h1 className="brand">
          <T k="brand" showEnglish={en} />
        </h1>
        <nav className="links">
          {onLang && <LangToggle lang={settings.lang} onChange={onLang} />}
          <button className="link" onClick={() => go('therapist')}>
            <T k="therapist" showEnglish={en} />
          </button>
          <button className="link" onClick={() => go('settings')}>
            <T k="settings" showEnglish={en} />
          </button>
        </nav>
      </header>

      {child?.name && (
        <p className="sample-greeting">
          <span aria-hidden="true">🌟 </span>
          <T k="greeting" showEnglish={en} vars={{ name: child.name }} />
        </p>
      )}

      {reply && (
        <button className={`reply-banner${isHeard ? ' is-heard' : ''}`} onClick={playReply} disabled={playing}>
          <span className="reply-icon" aria-hidden="true">
            {playing ? '🔊' : isHeard ? '✅' : '💌'}
          </span>
          <span className="reply-body">
            <Phrase id="new_reply" showEnglish={en} live={false} />
            <span className="reply-hint">
              {!playing && !playFailed && isHeard ? (
                <TX k="replyHeard" showEnglish={en} />
              ) : (
                <T k={playing ? 'replyPlaying' : playFailed ? 'replyRetry' : 'replyTap'} showEnglish={en} />
              )}
            </span>
          </span>
        </button>
      )}

      {adviceKey && (
        <p className="home-advice" role="note">
          <span aria-hidden="true">🩺 </span>
          <TX k={adviceKey} showEnglish={en} />
        </p>
      )}

      {interrupted && (
        <div className="home-resume">
          <button type="button" className="home-resume-open" onClick={() => keepInterrupted(true)}>
            <span aria-hidden="true">📋</span>
            <TX k="interrupted" showEnglish={en} />
          </button>
          <button type="button" className="btn btn-quiet home-resume-dismiss" onClick={() => keepInterrupted(false)}>
            <TX k="dismiss" showEnglish={en} />
          </button>
        </div>
      )}

      {outbox && (
        <p className={`hint outbox-status outbox-${outbox.state}`} role="status">
          <TX
            k={outbox.state === 'sending' ? 'outboxSending' : outbox.state === 'sent' ? 'outboxSent' : 'outboxWaiting'}
            showEnglish={en}
            vars={{ n: outbox.n }}
          />
        </p>
      )}

      <section className="start-wrap">
        <button className="btn-start" onClick={start} disabled={!canStart || starting}>
          <span className="start-icon" aria-hidden="true">
            ▶
          </span>
          <Pair
            as={null}
            ta={t('startPractice', 'ta')}
            en={t('startPractice', 'en')}
            showEnglish={en}
            mainClass="start-ta"
            subAs="span"
            subClass="start-en"
          />
        </button>
        {!canStart && (
          <p className="hint">
            <T k="needWords" showEnglish={en} />
          </p>
        )}
        {!canStart && startId && (
          <button type="button" className="home-start-at" onClick={openStart}>
            <span aria-hidden="true">🧭 </span>
            <Pair ta={startLine(startId).ta} en={startLine(startId).en} showEnglish={en} />
          </button>
        )}
        {sampleCount > 0 && (
          <div className="sample-inuse">
            <span className="sample-badge">
              <span aria-hidden="true">🔈 </span>
              <T k="sampleVoice" showEnglish={en} />
            </span>
            <span className="hint">
              <T k="sampleInUse" showEnglish={en} vars={{ n: sampleCount }} />
            </span>
            <span className="hint sample-check-off">
              <T k="sampleCheckOff" showEnglish={en} />
            </span>
            <button type="button" className="link sample-own" onClick={() => go('words')}>
              <T k="recordOwn" showEnglish={en} />
            </button>
          </div>
        )}
        {micError && (
          <p className="error">
            <T k="micError" showEnglish={en} vars={{ err: micError }} />
          </p>
        )}
      </section>

      {next.toRecord.length > 0 ? (
        <button type="button" className="home-next" onClick={() => go(`add:${next.toRecord[0]}`)}>
          <span aria-hidden="true">🎙️</span>
          <TX k="homeNextRecord" showEnglish={en} vars={{ w: next.toRecord.map(nameOf).join(', ') }} />
        </button>
      ) : (
        next.lowest.length > 0 && (
          <p className="hint home-next-low">
            <span aria-hidden="true">🎯 </span>
            <TX k="homeNextLow" showEnglish={en} vars={{ w: next.lowest.map(nameOf).join(', ') }} />
          </p>
        )
      )}

      {recordedCount === 0 && onLoadSample && <SampleCard onLoad={onLoadSample} showEnglish={en} />}

      <button className="btn btn-secondary btn-wide" onClick={() => go('words')}>
        <span aria-hidden="true">＋</span>
        <span className="add-words">
          <T k="addWords" showEnglish={en} />
          <small className="count">
            <T k="recordedCount" showEnglish={en} vars={{ n: recordedCount, total: words.length || WORDS.length }} />
          </small>
        </span>
      </button>

      <button type="button" className="btn btn-quiet sample-progress" onClick={() => go('progress')}>
        <span aria-hidden="true">📈</span> <T k="progress" showEnglish={en} />
      </button>

      <section className="week">
        <GoalRing days={goal.days} goal={goal.goal} showEnglish={en} />
        <div className="shelf">
          <h2>
            <T k="stickerShelf" showEnglish={en} />
          </h2>
          {shown === 0 ? (
            <p className="hint">
              <T k="stickerEmpty" showEnglish={en} />
            </p>
          ) : (
            <div className="stickers" role="img" aria-label={label('stickerCount', en, { n: stickerCount })}>
              {Array.from({ length: shown }, (_, i) => (
                <span key={i} className="sticker" style={{ '--i': i }}>
                  {STICKERS[i % STICKERS.length]}
                </span>
              ))}
              {stickerCount > SHELF_MAX && <span className="sticker more">+{stickerCount - SHELF_MAX}</span>}
            </div>
          )}
        </div>
      </section>

      <footer className="family">
        <T k="familyCode" showEnglish={en} />
        <strong className="code">{family}</strong>
        <span className="hint">
          <T k="familyGive" showEnglish={en} />
        </span>
      </footer>
    </main>
  );
}
