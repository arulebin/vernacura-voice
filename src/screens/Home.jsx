// Home: one big Start (the tap that opens the mic and unlocks audio), the week's
// goal ring, the sticker shelf, and the therapist's reply when there is one.

import { useCallback, useEffect, useState } from 'react';
import { weeklyGoal, stickers as countStickers } from '../store/db.js';
import { getReplies, replyUrl, markHeard } from '../api.js';
import { tryPlayUrl } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { Phrase } from './Practice.jsx';
import { T, t, label } from '../data/ui-text.js';

const STICKERS = ['🦁', '🐘', '🦜', '🐢', '🐠', '🦋', '🐞', '🐯', '🐒', '🦚', '🐬', '🐝'];
const SHELF_MAX = 24;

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

export default function Home({ recordedCount, family, settings, micError, go, onStart }) {
  const [goal, setGoal] = useState({ days: 0, goal: 5 });
  const [stickerCount, setStickerCount] = useState(0);
  const [replies, setReplies] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);
  const [starting, setStarting] = useState(false);

  const refreshReplies = useCallback(async () => {
    setReplies(await getReplies(family));
  }, [family]);

  useEffect(() => {
    weeklyGoal().then(setGoal).catch(() => {});
    countStickers().then(setStickerCount).catch(() => {});
    refreshReplies();
  }, [refreshReplies]);

  const unheard = replies.filter((r) => !r.heard);
  const reply = unheard[0];

  const playReply = async () => {
    if (!reply || playing) return;
    setPlaying(true);
    setPlayFailed(false);
    let played = false;
    try {
      await say('new_reply');
      played = await tryPlayUrl(replyUrl(reply.sessionId, family));
      // Only a reply that actually played counts as heard; otherwise the banner stays.
      if (played) await markHeard(reply.sessionId, family);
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

  return (
    <main className="screen home">
      <header className="home-top">
        <h1 className="brand">
          <T k="brand" showEnglish={en} />
        </h1>
        <nav className="links">
          <button className="link" onClick={() => go('therapist')}>
            <T k="therapist" showEnglish={en} />
          </button>
          <button className="link" onClick={() => go('settings')}>
            <T k="settings" showEnglish={en} />
          </button>
        </nav>
      </header>

      {reply && (
        <button className="reply-banner" onClick={playReply} disabled={playing}>
          <span className="reply-icon" aria-hidden="true">
            {playing ? '🔊' : '💌'}
          </span>
          <span className="reply-body">
            <Phrase id="new_reply" showEnglish={en} live={false} />
            <span className="reply-hint">
              <T k={playing ? 'replyPlaying' : playFailed ? 'replyRetry' : 'replyTap'} showEnglish={en} />
            </span>
          </span>
        </button>
      )}

      <section className="start-wrap">
        <button className="btn-start" onClick={start} disabled={!canStart || starting}>
          <span className="start-icon" aria-hidden="true">
            ▶
          </span>
          <span className="start-ta" lang="ta">
            {t('startPractice')}
          </span>
          {en && (
            <span className="start-en" lang="en">
              {t('startPractice', 'en')}
            </span>
          )}
        </button>
        {!canStart && (
          <p className="hint">
            <T k="needWords" showEnglish={en} />
          </p>
        )}
        {micError && (
          <p className="error">
            <T k="micError" showEnglish={en} vars={{ err: micError }} />
          </p>
        )}
      </section>

      <button className="btn btn-secondary btn-wide" onClick={() => go('words')}>
        <span aria-hidden="true">＋</span>
        <span className="add-words">
          <T k="addWords" showEnglish={en} />
          <small className="count">
            <T k="recordedCount" showEnglish={en} vars={{ n: recordedCount }} />
          </small>
        </span>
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
