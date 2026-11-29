// The first screen after the PIN: every family with its sessions, newest first.
import {
  averageBest,
  bandOf,
  durationLabel,
  EXPLAINER,
  FAMILY_RE,
  fmtDateTime,
  groupByFamily,
  hasReply,
  isMatchedExtra,
  isOverride,
  resultsOf,
  SAMPLE_LABEL,
  sampleState,
} from './lib.js';
import { SampleTag } from './Flags.jsx';

export default function FamilyList({ sessions, loading, error, onRefresh, onOpen, onFamily }) {
  const groups = groupByFamily(sessions.filter(Boolean));
  return (
    <section className="th-list">
      <div className="th-toolbar">
        <h2>All families</h2>
        <button type="button" className="th-btn" onClick={onRefresh} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {error ? (
        <p className="th-alert th-alert--error" role="alert">
          {error}
        </p>
      ) : null}
      {!groups.length ? (
        <div className="th-card th-center">
          <p className="th-muted">No sessions yet. They appear here after a parent sends one from home.</p>
        </div>
      ) : (
        groups.map((g) => {
          const allSample = g.sessions.every((s) => sampleState(s) === 'all');
          return (
            <div key={g.family} className="th-family">
              <h3 className="th-family__title">
                Family <span className="th-mono">{g.family}</span>
                <span className="th-family__count">
                  {g.sessions.length} session{g.sessions.length === 1 ? '' : 's'}
                </span>
                {allSample ? <SampleTag short /> : null}
                {onFamily ? (
                  <span className="th-family__actions">
                    <button type="button" className="th-btn th-btn--sm" onClick={() => onFamily(g.family, 'trend')}>
                      Trend
                    </button>
                    {FAMILY_RE.test(g.family) ? (
                      <button type="button" className="th-btn th-btn--sm" onClick={() => onFamily(g.family, 'words')}>
                        Word list
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </h3>
              <ul className="th-rows">
                {g.sessions.map((s) => (
                  <SessionRow key={s.id} session={s} onOpen={onOpen} />
                ))}
              </ul>
            </div>
          );
        })
      )}
      <p className="th-explainer">{EXPLAINER}</p>
    </section>
  );
}

export function SessionRow({ session, onOpen }) {
  const results = resultsOf(session);
  const avg = averageBest(results);
  const sample = sampleState(session);
  const dur = durationLabel(session.startedAt, session.endedAt);
  const overrides = results.filter(isOverride).length;
  const matched = results.filter(isMatchedExtra).length;
  return (
    <li>
      <button type="button" className={`th-row${sample === 'all' ? ' is-sample' : ''}`} onClick={() => onOpen(session.id)}>
        <span className="th-row__main">
          <span className="th-row__date">{fmtDateTime(session.startedAt)}</span>
          <span className="th-row__meta">
            {results.length} word{results.length === 1 ? '' : 's'}
            {dur ? ` · ${dur}` : ''}
          </span>
          {sample !== 'none' ? (
            <span className="th-row__sample">{sample === 'all' ? SAMPLE_LABEL : `Some words: ${SAMPLE_LABEL}`}</span>
          ) : null}
        </span>
        <span className="th-row__side">
          <span
            className={`th-score th-score--${bandOf(avg)}${sample === 'all' ? ' th-score--sample' : ''}`}
            title="Average best score"
          >
            <span className="th-sr">Average best score </span>
            {avg == null ? '—' : avg}
            <small aria-hidden="true">avg</small>
          </span>
          <span className="th-badges">
            {session.hasNote ? <span className="th-badge th-badge--note">Note</span> : null}
            {hasReply(session) ? <span className="th-badge th-badge--reply">Replied</span> : null}
            {overrides ? <span className="th-badge th-badge--override">{overrides} parent marked correct</span> : null}
            {matched ? <span className="th-badge th-badge--matched">◇ {matched} matched an approved attempt</span> : null}
          </span>
        </span>
        <span className="th-row__chev" aria-hidden="true">
          ›
        </span>
      </button>
    </li>
  );
}
