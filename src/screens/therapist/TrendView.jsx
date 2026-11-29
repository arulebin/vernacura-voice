// Per family: sessions per week, each word's best score session by session, the latest note.
import { useRef } from 'react';
import { familyTrend, sessionsPerWeek, latestNote, sparklinePath } from '../progress-lib.js';
import {
  BAND_COLOUR,
  bandOf,
  EXPLAINER,
  FLAGS_EXPLAINER,
  fmtDateTime,
  fmtDay,
  isMatchedExtra,
  isOverride,
  isSampleResult,
  plural,
  resultFor,
  SAMPLE_LABEL,
  wordInfo,
} from './lib.js';
import { SampleTag } from './Flags.jsx';
import { ChartLegend, diamond, useWidth } from './charts.jsx';
import AuthAudio from './AuthAudio.jsx';

export default function TrendView({ sessions, pin, onOpen, onAuthFail }) {
  const wrapRef = useRef(null);
  const W = useWidth(wrapRef);
  const trend = familyTrend(sessions);
  const weeks = sessionsPerWeek(sessions, { weeks: 8 });
  const note = latestNote(sessions);
  const n = trend.sessions.length;
  const inner = W - 34; // card padding and border
  const byId = new Map(sessions.filter((s) => s && s.id).map((s) => [s.id, s]));
  // The flags of one word's result in the i-th session of the trend (oldest first).
  const flagsAt = (wordId, i) => {
    const session = byId.get(trend.sessions[i] && trend.sessions[i].id);
    const r = session ? resultFor(session, wordId) : null;
    return {
      sample: Boolean(r && isSampleResult(r, session)),
      override: isOverride(r),
      matched: isMatchedExtra(r),
    };
  };
  const anyAt = (pred) => trend.words.some((w) => trend.sessions.some((_, i) => pred(flagsAt(w.wordId, i))));
  const anySample = trend.words.some((w) => w.points.some((p) => flagsAt(w.wordId, p.i).sample));
  const anyOverride = anyAt((f) => f.override);
  const anyMatched = anyAt((f) => f.matched);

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
            {anySample ? (
              <p className="th-muted th-trend__key">
                Hollow, faded dots: {SAMPLE_LABEL.charAt(0).toLowerCase() + SAMPLE_LABEL.slice(1)}. They are left out of
                the latest score and the change since first.
              </p>
            ) : null}
            {anyOverride || anyMatched ? (
              <p className="th-muted th-trend__key">
                {anyOverride ? 'A ring on the top line: the parent marked a try correct in that session. ' : ''}
                {anyMatched ? 'A diamond: that best score matched an earlier approved attempt, not the parent recording.' : ''}
              </p>
            ) : null}
            <ul className="th-trend">
              {trend.words.map((w) => (
                <WordTrend
                  key={w.wordId}
                  w={w}
                  sessions={trend.sessions}
                  flagsAt={(i) => flagsAt(w.wordId, i)}
                  width={inner}
                  onOpen={onOpen}
                />
              ))}
            </ul>
            <ChartLegend ring={anyOverride} matched={anyMatched} sample={anySample} />
            {anyOverride || anyMatched ? <p className="th-flags-note">{FLAGS_EXPLAINER}</p> : null}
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
                Open session ›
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

function WordTrend({ w, sessions, flagsAt, width, onOpen }) {
  const info = wordInfo({ wordId: w.wordId, label: w.label, emoji: w.emoji });
  const W = Math.max(200, width);
  const H = 64;
  const pad = 8;
  const values = Array.from({ length: Math.max(1, sessions.length) }, () => null);
  for (const p of w.points) values[p.i] = p.best;
  const points = sparklinePath(values, { width: W, height: H, pad }).points.map((p) => ({ ...p, ...flagsAt(p.i) }));
  // Sample-voice sessions say little about progress: the line and the stats use the parent-voice
  // sessions when there are any, and fall back to all sessions (shown faded) when there are none.
  const real = points.filter((p) => !p.sample);
  const used = real.length ? real : points;
  const allSample = points.length > 0 && !real.length;
  const sampleCount = points.length - real.length;
  // One line through every scored session; a gap is "not practised", not a zero, so it is bridged.
  const line = used.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const y = (v) => pad + (H - 2 * pad) * (1 - v / 100);
  const first = used.length ? used[0].v : null;
  const latest = used.length ? used[used.length - 1].v : null;
  const delta = used.length > 1 ? Math.round(latest - first) : null;
  const desc =
    points.map((p) => `${fmtDay(sessions[p.i] && sessions[p.i].t)}: ${Math.round(p.v)}${p.sample ? ' (sample voice)' : ''}`).join('; ') ||
    'no scored session';
  const lastI = points.length ? points[points.length - 1].i : -1;
  const n = Math.max(1, sessions.length);
  const xAt = (i) => (n <= 1 ? W / 2 : pad + ((W - 2 * pad) * i) / (n - 1)); // same spacing as sparklinePath
  const overrideAt = sessions.map((_, i) => i).filter((i) => flagsAt(i).override);
  const matchedCount = points.filter((p) => p.matched).length;
  const dayOf = (i) => fmtDay(sessions[i] && sessions[i].t);
  const openOnKey = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(id);
    }
  };
  // One mark per session: a dot (or a diamond when the best matched an approved attempt), and a
  // ring on the top line where the parent marked a try correct. Each mark is a labelled button
  // that opens its session; a ring beside a dot is folded into the dot's label.
  const pointAt = new Map(points.map((p) => [p.i, p]));
  const marks = [];
  for (const i of overrideAt) {
    const sp = sessions[i];
    const alone = !pointAt.has(i);
    marks.push({
      key: `o${i}`,
      sessionId: alone && sp ? sp.id : null,
      label: `${dayOf(i)}: parent marked correct${alone ? ', no scored try' : ''}`,
      shape: <circle cx={xAt(i)} cy={y(100)} r={4} className="th-chart__override th-trend__ring" />,
      decorative: !alone,
    });
  }
  for (const p of points) {
    const sp = sessions[p.i];
    const flags = [
      p.override ? 'parent marked correct' : '',
      p.matched ? 'matched an earlier approved attempt' : '',
      p.sample ? 'sample voice (synthetic)' : '',
    ].filter(Boolean);
    const fill = p.sample ? '#ffffff' : BAND_COLOUR[bandOf(p.v)];
    const stroke = p.sample ? BAND_COLOUR[bandOf(p.v)] : undefined;
    const cls = `th-trend__dot${p.matched ? ' th-trend__dot--matched' : ''}${p.sample ? ' th-trend__dot--sample' : ''}`;
    marks.push({
      key: `p${p.i}`,
      sessionId: sp ? sp.id : null,
      label: `${dayOf(p.i)}: best ${Math.round(p.v)}${flags.length ? `, ${flags.join(', ')}` : ''}. Open the session`,
      shape: p.matched ? (
        <path d={diamond(p.x, p.y, p.i === lastI ? 6.5 : 5.5)} fill={fill} stroke={stroke} className={cls} />
      ) : (
        <circle cx={p.x} cy={p.y} r={p.i === lastI ? 5 : 4} fill={fill} stroke={stroke} className={cls} />
      ),
    });
  }
  const groupNote = points.length
    ? `${plural(points.length, 'scored session')}; each one is a button that opens the session.`
    : 'No scored session.';

  return (
    <li className="th-trend__row">
      <div className="th-trend__head">
        <span className="th-word">
          <span aria-hidden="true">{info.emoji}</span> {info.label}
        </span>
        {info.en ? <span className="th-word__en">{info.en}</span> : null}
        {allSample ? <SampleTag short /> : null}
        {sampleCount && !allSample ? (
          <span className="th-tag th-tag--sample" title={SAMPLE_LABEL}>
            sample voice in {sampleCount} of {points.length}
          </span>
        ) : null}
        {overrideAt.length ? (
          <span className="th-tag th-tag--override" title="The parent said a try was right">
            parent marked correct{overrideAt.length > 1 ? ` ×${overrideAt.length}` : ''}
          </span>
        ) : null}
        {matchedCount ? (
          <span
            className="th-tag th-tag--matched"
            title="Best score matched an earlier approved attempt, not the parent recording"
          >
            ◇ matched an earlier approved attempt{matchedCount > 1 ? ` ×${matchedCount}` : ''}
          </span>
        ) : null}
        <span className="th-trend__stats">
          <span
            className={`th-chip th-chip--${bandOf(latest)}${allSample ? ' th-chip--sample' : ''}`}
            title="Latest best score"
          >
            <span className="th-sr">Latest best score </span>
            {latest == null ? '—' : Math.round(latest)}
          </span>
          {delta != null ? (
            <span className={`th-trend__delta${delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''}`}>
              <span aria-hidden="true">{delta > 0 ? `▲ ${delta}` : delta < 0 ? `▼ ${-delta}` : '= 0'}</span>
              <span className="th-sr">
                {delta > 0 ? `up ${plural(delta, 'point')}` : delta < 0 ? `down ${plural(-delta, 'point')}` : 'no change'}
              </span>{' '}
              since first
            </span>
          ) : null}
          <span className="th-trend__count">
            {w.count} session{w.count === 1 ? '' : 's'}
          </span>
        </span>
      </div>
      <div className={`th-chart${allSample ? ' is-sample' : ''}`}>
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={`${info.label}, best score per session, oldest first. ${groupNote}`}
        >
          <title>{`${info.label}, best score per session. ${desc}`}</title>
          <g aria-hidden="true">
            <line x1={0} x2={W} y1={y(75)} y2={y(75)} className="th-chart__threshold" />
            <line x1={0} x2={W} y1={y(50)} y2={y(50)} className="th-chart__threshold" />
            <text x={W} y={y(75) - 2} textAnchor="end" className="th-chart__tick">
              75
            </text>
            <text x={W} y={y(50) - 2} textAnchor="end" className="th-chart__tick">
              50
            </text>
            {used.length > 1 ? (
              <path d={line} className={`th-trend__line${allSample ? ' th-trend__line--sample' : ''}`} />
            ) : null}
          </g>
          {marks
            .filter((m) => m.decorative)
            .map((m) => (
              <g key={m.key} aria-hidden="true">
                <title>{m.label}</title>
                {m.shape}
              </g>
            ))}
          {marks.filter((m) => !m.decorative).map((m) => (
            <g
              key={m.key}
              className="th-trend__mark"
              role={m.sessionId ? 'button' : 'img'}
              tabIndex={m.sessionId ? 0 : undefined}
              aria-label={m.label}
              onClick={m.sessionId ? () => onOpen(m.sessionId) : undefined}
              onKeyDown={m.sessionId ? (e) => openOnKey(e, m.sessionId) : undefined}
            >
              <title>{m.label}</title>
              {m.shape}
            </g>
          ))}
        </svg>
      </div>
    </li>
  );
}
