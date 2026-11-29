// One session: summary, per-word chart and table, the parent's note, best-attempt clips and the reply.
import {
  averageBest,
  bandOf,
  durationLabel,
  EXPLAINER,
  fmtDateTime,
  FLAGS_EXPLAINER,
  isMatchedExtra,
  isNum,
  isOverride,
  isSampleResult,
  reRecordWords,
  resultsOf,
  sampleState,
  wordInfo,
} from './lib.js';
import { MatchedTag, OverrideTag, ReRecordCallout, SampleBanner, SampleTag } from './Flags.jsx';
import { ChartLegend, ScoreChart } from './charts.jsx';
import AuthAudio from './AuthAudio.jsx';
import ReplyRecorder from './ReplyRecorder.jsx';

const MATCHED_HINT = 'Best score came from an earlier approved attempt, not the parent recording';

export default function SessionDetail({ session, pin, onClose, onAllFamilies, onAuthFail, onReplied }) {
  const results = resultsOf(session);
  const avg = averageBest(results);
  const clips = new Set(Array.isArray(session.clips) ? session.clips : []);
  const sid = encodeURIComponent(session.id);
  const transcript = typeof session.transcript === 'string' ? session.transcript.trim() : '';
  const reply = session.reply && typeof session.reply === 'object' ? session.reply : null;
  const sample = sampleState(session);
  const isSample = (r) => isSampleResult(r, session);
  const anyOverride = results.some(isOverride);
  const anyMatched = results.some(isMatchedExtra);
  const reRecord = reRecordWords([session]);

  return (
    <section className="th-detail">
      <div className="th-toolbar">
        <button type="button" className="th-btn" onClick={onClose}>
          ← Family
        </button>
        <nav className="th-crumbs" aria-label="You are here">
          {onAllFamilies ? (
            <>
              <button type="button" className="th-link" onClick={onAllFamilies}>
                All families
              </button>
              <span aria-hidden="true"> › </span>
            </>
          ) : null}
          <button type="button" className="th-link" onClick={onClose}>
            Family {session.family || '—'}
          </button>
          <span aria-hidden="true"> › </span>
          <span aria-current="page">Session</span>
        </nav>
      </div>

      <SampleBanner state={sample} />
      <ReRecordCallout words={reRecord} />

      <div className="th-card th-summary">
        <div>
          <div className="th-summary__fam">
            Family <span className="th-mono">{session.family || '—'}</span>
          </div>
          <h2 className="th-summary__date">{fmtDateTime(session.startedAt)}</h2>
          <div className="th-muted">
            {results.length} word{results.length === 1 ? '' : 's'}
            {durationLabel(session.startedAt, session.endedAt)
              ? ` · ${durationLabel(session.startedAt, session.endedAt)}`
              : ''}
          </div>
        </div>
        <div
          className={`th-score th-score--lg th-score--${bandOf(avg)}${sample === 'all' ? ' th-score--sample' : ''}`}
          title="Average best score"
        >
          <span className="th-sr">Average best score </span>
          {avg == null ? '—' : avg}
          <small aria-hidden="true">avg best</small>
        </div>
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Best score per word</h3>
        <p className="th-explainer">{EXPLAINER}</p>
        {results.length ? <ScoreChart results={results} session={session} /> : <p className="th-muted">No words in this session.</p>}
        <ChartLegend sample={sample !== 'none'} matched={anyMatched} />
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Tries and scores</h3>
        {results.length ? (
          <div className="th-table-wrap">
            <table className="th-table">
              <thead>
                <tr>
                  <th scope="col">Word</th>
                  <th scope="col" className="th-num">
                    Tries
                  </th>
                  <th scope="col">All scores</th>
                  <th scope="col" className="th-num">
                    Best
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => {
                  const w = wordInfo(r);
                  const scores = Array.isArray(r.scores) ? r.scores.filter(isNum) : [];
                  const tries = isNum(r.tries) ? r.tries : scores.length;
                  return (
                    <tr key={`${r.wordId}-${i}`} className={isSample(r) ? 'is-sample' : undefined}>
                      <td>
                        <span className="th-word">
                          <span aria-hidden="true">{w.emoji}</span> {w.label}
                        </span>
                        {w.en ? <span className="th-word__en">{w.en}</span> : null}
                        {isSample(r) ? <SampleTag short /> : null}
                        {isOverride(r) ? <OverrideTag /> : null}
                        {isMatchedExtra(r) ? <MatchedTag /> : null}
                      </td>
                      <td className="th-num">{tries}</td>
                      <td>
                        {scores.length ? (
                          <span className="th-chips">
                            {scores.map((s, j) => (
                              <span key={j} className={`th-chip th-chip--${bandOf(s)}`}>
                                {Math.round(s)}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="th-muted">no scored try</span>
                        )}
                      </td>
                      <td className="th-num">
                        <strong>{isNum(r.best) ? Math.round(r.best) : '—'}</strong>
                        {isMatchedExtra(r) ? (
                          <span className="th-best-flag" title={MATCHED_HINT}>
                            {' '}◇
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="th-muted">No words in this session.</p>
        )}
        {anyOverride || anyMatched ? <p className="th-flags-note">{FLAGS_EXPLAINER}</p> : null}
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Parent's note</h3>
        {session.hasNote ? (
          <AuthAudio src={`/api/sessions/${sid}/note.wav`} pin={pin} label="Parent's voice note" onAuthFail={onAuthFail} />
        ) : (
          <p className="th-muted">No voice note was sent with this session.</p>
        )}
        <div className="th-transcript">
          <div className="th-transcript__label">Transcript (automatic, may contain errors)</div>
          {transcript ? (
            <p lang="ta" className="th-transcript__text">
              {transcript}
            </p>
          ) : (
            <p className="th-muted">No transcript. Speech recognition may not have been available on the parent's phone.</p>
          )}
        </div>
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Best attempt per word</h3>
        {clips.size ? (
          <ul className="th-clips">
            {results
              .filter((r) => clips.has(r.wordId))
              .map((r, i) => {
                const w = wordInfo(r);
                return (
                  <li key={`${r.wordId}-${i}`} className={`th-clip${isSample(r) ? ' is-sample' : ''}`}>
                    <div className="th-clip__head">
                      <span className="th-word">
                        <span aria-hidden="true">{w.emoji}</span> {w.label}
                      </span>
                      {isSample(r) ? <SampleTag short /> : null}
                      {isMatchedExtra(r) ? <MatchedTag /> : null}
                      <span className={`th-chip th-chip--${bandOf(r.best)}`}>
                        {isNum(r.best) ? Math.round(r.best) : '—'}
                      </span>
                    </div>
                    <AuthAudio
                      src={`/api/sessions/${sid}/clips/${encodeURIComponent(r.wordId)}.wav`}
                      pin={pin}
                      label={`Best attempt: ${w.label}`}
                      onAuthFail={onAuthFail}
                    />
                  </li>
                );
              })}
          </ul>
        ) : (
          <p className="th-muted">No attempt clips were sent with this session.</p>
        )}
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Voice reply to the family</h3>
        {reply ? (
          <p className="th-muted">
            Reply sent{reply.createdAt ? ` ${fmtDateTime(reply.createdAt)}` : ''}
            {reply.heard ? ' · heard by the family' : ''}. Recording a new one replaces it.
          </p>
        ) : null}
        <ReplyRecorder
          sessionId={session.id}
          pin={pin}
          onAuthFail={onAuthFail}
          onSent={() => onReplied(session.id)}
        />
      </div>
    </section>
  );
}
