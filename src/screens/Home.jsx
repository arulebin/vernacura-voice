// Home: one big Start (the tap that opens the mic and unlocks audio), the week's
// goal ring, the sticker shelf, and the therapist's reply when there is one.

import { useCallback, useEffect, useState } from 'react';
import { weeklyGoal, stickers as countStickers } from '../store/db.js';
import { getReplies, replyUrl, markHeard } from '../api.js';
import { tryPlayUrl } from '../audio/player.js';
import { say } from '../voice/speak.js';
import { Phrase } from './Practice.jsx';

const STICKERS = ['🦁', '🐘', '🦜', '🐢', '🐠', '🦋', '🐞', '🐯', '🐒', '🦚', '🐬', '🐝'];
const SHELF_MAX = 24;

function GoalRing({ days, goal }) {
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
        <span>days</span>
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

  const canStart = recordedCount > 0;
  const shown = Math.min(stickerCount, SHELF_MAX);

  return (
    <main className="screen home">
      <header className="home-top">
        <h1 className="brand">
          Vernacura <span lang="ta">வெர்னகுரா</span>
        </h1>
        <nav className="links">
          <button className="link" onClick={() => go('therapist')}>
            Therapist
          </button>
          <button className="link" onClick={() => go('settings')}>
            Settings
          </button>
        </nav>
      </header>

      {reply && (
        <button className="reply-banner" onClick={playReply} disabled={playing}>
          <span className="reply-icon" aria-hidden="true">
            {playing ? '🔊' : '💌'}
          </span>
          <span className="reply-body">
            <Phrase id="new_reply" showEnglish={settings.showEnglish} live={false} />
            <span className="reply-hint">
              {playing ? 'Playing…' : playFailed ? "Couldn't play, tap to retry" : 'Tap to listen'}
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
            ஆரம்பிக்கலாம்
          </span>
          {settings.showEnglish && <span className="start-en">Start practice</span>}
        </button>
        {!canStart && <p className="hint">Record a few words first. It takes a minute per word.</p>}
        {micError && <p className="error">Microphone: {micError}. Allow the mic and tap Start again.</p>}
      </section>

      <button className="btn btn-secondary btn-wide" onClick={() => go('words')}>
        <span aria-hidden="true">＋</span> Add words <small>({recordedCount}/20 recorded)</small>
      </button>

      <section className="week">
        <GoalRing days={goal.days} goal={goal.goal} />
        <div className="shelf">
          <h2>Sticker shelf</h2>
          {shown === 0 ? (
            <p className="hint">Every finished session adds a sticker.</p>
          ) : (
            <div className="stickers" aria-label={`${stickerCount} stickers`}>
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
        Family code <strong className="code">{family}</strong>
        <span className="hint">Give this to your therapist.</span>
      </footer>
    </main>
  );
}
