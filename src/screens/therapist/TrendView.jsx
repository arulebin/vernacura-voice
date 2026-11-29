// Per family: sessions per week, each word's best score session by session, the latest note.
import { useRef } from 'react';
import { familyTrend, sessionsPerWeek, latestNote, sparklinePath } from '../progress-lib.js';
import { BAND_COLOUR, bandOf, EXPLAINER, fmtDateTime, fmtDay, wordInfo } from './lib.js';
import { ChartLegend, useWidth } from './charts.jsx';
import AuthAudio from './AuthAudio.jsx';

export default function TrendView({ sessions, pin, onOpen, onAuthFail }) {
  const wrapRef = useRef(null);
  const W = useWidth(wrapRef);
  const trend = familyTrend(sessions);
  const weeks = sessionsPerWeek(sessions, { weeks: 8 });
  const note = latestNote(sessions);
  const n = trend.sessions.length;
  const inner = W - 34; // card padding and border

  return (
    <div ref={wrapRef}>
      <div className="th-card">
        <h3 className="th-card__title">Sessions per week</h3>
        <WeekBars weeks={weeks} width={inner} />
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Best score per word, session by session</h3>
        <p className="th-explainer">{EXPLAINER}</p>
        {!trend.words.length ? (
          <p className="th-muted">No scored words yet.</p>
        ) : (
          <>
            <p className="th-muted">
              Each dot is one session ({n} so far, oldest on the left). A gap means the word was not practised in that
              session, or only the parent marked it correct.
            </p>
            <ul className="th-trend">
              {trend.words.map((w) => (
                <WordTrend key={w.wordId} w={w} sessions={trend.sessions} width={inner} onOpen={onOpen} />
              ))}
            </ul>
            <ChartLegend ring={false} />
          </>
        )}
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Latest note from the family</h3>
        {note ? (
          <>
            <p className="th-muted">{fmtDateTime(note.startedAt || note.createdAt)}</p>
            {note.hasNote ? (
              <AuthAudio
                src={`/api/sessions/${encodeURIComponent(note.id)}/note.wav`}
                pin={pin}
                label="Latest voice note"
                onAuthFail={onAuthFail}
              />
            ) : null}
            {typeof note.transcript === 'string' && note.transcript.trim() ? (
              <div className="th-transcript">
                <div className="th-transcript__label">Transcript (automatic, may contain errors)</div>
                <p lang="ta" className="th-transcript__text">
                  {note.transcript.trim()}
                </p>
              </div>
            ) : null}
            <div className="th-actions">
              <button type="button" className="th-btn" onClick={() => onOpen(note.id)}>
                Open this session ›
              </button>
            </div>
          </>
        ) : (
          <p className="th-muted">No voice note or transcript from this family yet.</p>
        )}
      </div>
    </div>
  );
}

function WeekBars({ weeks, width }) {
  const W = Math.max(220, width);
  const H = 96;
  const top = 16;
  const bottom = 20;
  const max = Math.max(3, ...weeks.map((w) => w.count));
  const slot = W / weeks.length;
  const barW = Math.min(36, slot * 0.6);
  const total = weeks.reduce((a, w) => a + w.count, 0);
  const desc = weeks.map((w) => `week of ${fmtDay(w.start)}: ${w.count}`).join('; ');
  return (
    <div className="th-chart">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Sessions per week. ${desc}`}>
        <title>{`Sessions per week. ${desc}`}</title>
        <line x1={0} x2={W} y1={H - bottom} y2={H - bottom} className="th-chart__grid" />
        {weeks.map((w, i) => {
          const h = ((H - top - bottom) * w.count) / max;
          const cx = slot * i + slot / 2;
          const last = i === weeks.length - 1;
          return (
            <g key={w.start}>
              {w.count > 0 ? (
                <rect
                  x={cx - barW / 2}
                  y={H - bottom - h}
                  width={barW}
                  height={h}
                  rx={4}
                  className={last ? 'th-bars__bar th-bars__bar--now' : 'th-bars__bar'}
                />
              ) : null}
              <text x={cx} y={H - bottom - h - 4} textAnchor="middle" className="th-chart__value">
                {w.count}
              </text>
              <text x={cx} y={H - 5} textAnchor="middle" className="th-chart__tick">
                {fmtDay(w.start)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="th-muted th-bars__note">
        {total} session{total === 1 ? '' : 's'} in the last {weeks.length} weeks · about{' '}
        {(total / weeks.length).toFixed(1)} a week
      </p>
    </div>
  );
}

function WordTrend({ w, sessions, width, onOpen }) {
  const info = wordInfo({ wordId: w.wordId, label: w.label, emoji: w.emoji });
  const W = Math.max(200, width);
  const H = 64;
  const pad = 8;
  const values = Array.from({ length: Math.max(1, sessions.length) }, () => null);
  for (const p of w.points) values[p.i] = p.best;
  const { points } = sparklinePath(values, { width: W, height: H, pad });
  // One line through every scored session; a gap is "not practised", not a zero, so it is bridged.
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const y = (v) => pad + (H - 2 * pad) * (1 - v / 100);
  const delta = w.first != null && w.latest != null && w.points.length > 1 ? Math.round(w.latest - w.first) : null;
  const desc = w.points.map((p) => `${fmtDay(p.t)}: ${Math.round(p.best)}`).join('; ') || 'no scored session';
  const lastI = points.length ? points[points.length - 1].i : -1;

  return (
    <li className="th-trend__row">
      <div className="th-trend__head">
        <span className="th-word">
          <span aria-hidden="true">{info.emoji}</span> {info.label}
        </span>
        {info.en ? <span className="th-word__en">{info.en}</span> : null}
        <span className="th-trend__stats">
          <span className={`th-chip th-chip--${bandOf(w.latest)}`} title="Latest best score">
            {w.latest == null ? '—' : Math.round(w.latest)}
          </span>
          {delta != null ? (
            <span className={`th-trend__delta${delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''}`}>
              {delta > 0 ? `▲ ${delta}` : delta < 0 ? `▼ ${-delta}` : '= 0'} since first
            </span>
          ) : null}
          <span className="th-trend__count">
            {w.count} session{w.count === 1 ? '' : 's'}
          </span>
        </span>
      </div>
      <div className="th-chart">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${info.label}, best score per session. ${desc}`}
        >
          <title>{`${info.label}, best score per session. ${desc}`}</title>
          <line x1={0} x2={W} y1={y(75)} y2={y(75)} className="th-chart__threshold" />
          <line x1={0} x2={W} y1={y(50)} y2={y(50)} className="th-chart__threshold" />
          <text x={W} y={y(75) - 2} textAnchor="end" className="th-chart__tick">
            75
          </text>
          <text x={W} y={y(50) - 2} textAnchor="end" className="th-chart__tick">
            50
          </text>
          {points.length > 1 ? <path d={line} className="th-trend__line" /> : null}
          {points.map((p) => {
            const sp = sessions[p.i];
            return (
              <circle
                key={p.i}
                cx={p.x}
                cy={p.y}
                r={p.i === lastI ? 5 : 4}
                fill={BAND_COLOUR[bandOf(p.v)]}
                className="th-trend__dot"
                onClick={sp ? () => onOpen(sp.id) : undefined}
              >
                <title>{`${fmtDay(sp && sp.t)}: ${Math.round(p.v)} (click to open the session)`}</title>
              </circle>
            );
          })}
        </svg>
      </div>
    </li>
  );
}
