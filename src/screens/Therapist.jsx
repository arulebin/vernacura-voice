// Therapist screen (module E). PIN gate -> sessions grouped by family -> session detail with a
// per-word score chart, the parent's note, best-attempt clips and a recorded voice reply.
// Per family there is also a Trend view (best score per word across sessions, sessions per
// week, latest note) and a Word list picker (the words suggested to that family).
// Talks to the server API directly with fetch; every PIN-protected call sends x-therapist-pin.
import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { Mic } from '../audio/recorder.js';
import { encodeWav, toBase64 } from '../audio/wav.js';
import { WORDS } from '../data/words.js';
import { getWordList } from '../api.js';
import { familyTrend, sessionsPerWeek, latestNote, sparklinePath } from './progress-lib.js';
import './therapist.css';

const PIN_KEY = 'vernacura.pin';
const FAMILY_RE = /^\d{6}$/;
const MAX_WORD_LIST = 80;
const REPLY_MAX_MS = 60000;
const EXPLAINER =
  "Scores compare the child's attempt with the parent's own recording. They support, not replace, your clinical judgement.";

// ---------- small helpers ----------

function readPin() {
  try {
    return sessionStorage.getItem(PIN_KEY) || '';
  } catch {
    return '';
  }
}
function writePin(pin) {
  try {
    if (pin) sessionStorage.setItem(PIN_KEY, pin);
    else sessionStorage.removeItem(PIN_KEY);
  } catch {
    /* storage blocked: the PIN just won't survive a reload */
  }
}

class AuthError extends Error {
  constructor() {
    super('Wrong PIN');
    this.code = 401;
  }
}

function networkMessage(err) {
  if (err instanceof AuthError) return 'Wrong PIN';
  if (err && err.name === 'TypeError') return 'Could not reach the server. Check the connection and try again.';
  return (err && err.message) || 'Something went wrong. Please try again.';
}

async function apiFetch(path, pin, opts = {}) {
  const headers = { 'x-therapist-pin': pin, ...(opts.headers || {}) };
  if (opts.body) headers['content-type'] = 'application/json';
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) throw new AuthError();
  if (res.status === 404) {
    const e = new Error('Not found on the server.');
    e.code = 404;
    throw e;
  }
  if (!res.ok) throw new Error(`Server error (${res.status}). Please try again.`);
  return res;
}

function fmtDateTime(v) {
  if (v == null || v === '') return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function timeOf(v) {
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function durationLabel(start, end) {
  const ms = timeOf(end) - timeOf(start);
  if (!(ms > 0) || !timeOf(start)) return '';
  const min = Math.round(ms / 60000);
  return min < 1 ? 'under 1 min' : `${min} min`;
}

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function bandOf(score) {
  if (!isNum(score)) return 'none';
  if (score >= 75) return 'high';
  if (score >= 50) return 'mid';
  return 'low';
}

const BAND_COLOUR = { high: '#2f8f5b', mid: '#d4900f', low: '#d1483f', none: '#b9b3aa' };

function resultsOf(session) {
  return Array.isArray(session && session.results) ? session.results.filter(Boolean) : [];
}

function averageBest(results) {
  const bests = results.map((r) => r.best).filter(isNum);
  if (!bests.length) return null;
  return Math.round(bests.reduce((a, b) => a + b, 0) / bests.length);
}

function wordInfo(r) {
  const w = WORDS.find((x) => x.id === r.wordId);
  return {
    label: r.label || (w && w.ta) || r.wordId || 'word',
    emoji: r.emoji || (w && w.emoji) || '',
    en: w ? w.en : '',
  };
}

function groupByFamily(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const fam = s && s.family ? String(s.family) : 'unknown';
    if (!map.has(fam)) map.set(fam, []);
    map.get(fam).push(s);
  }
  const groups = [...map.entries()].map(([family, list]) => {
    const sorted = [...list].sort((a, b) => timeOf(b.startedAt) - timeOf(a.startedAt));
    return { family, sessions: sorted, latest: timeOf(sorted[0] && sorted[0].startedAt) };
  });
  return groups.sort((a, b) => b.latest - a.latest);
}

function hasReply(s) {
  return Boolean(s && s.reply);
}

// ---------- error boundary so a bad record never blanks the whole screen ----------

class ThBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err) {
    console.error('Therapist screen error', err);
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="th-alert th-alert--error" role="alert">
          This part could not be shown.{' '}
          <button type="button" className="th-link" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------- root ----------

export default function Therapist({ onBack }) {
  const [pin, setPin] = useState(''); // only set after the server accepted it
  const [booting, setBooting] = useState(() => Boolean(readPin()));
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [familyView, setFamilyView] = useState(null); // { family, tab: 'trend' | 'words' } | null

  const lock = useCallback((message = '') => {
    writePin('');
    setPin('');
    setSessions([]);
    setSelectedId(null);
    setFamilyView(null);
    setPinError(message);
  }, []);

  const tryPin = useCallback(
    async (candidate) => {
      setPinBusy(true);
      setPinError('');
      try {
        const res = await apiFetch('/api/sessions', candidate);
        const data = await res.json().catch(() => []);
        writePin(candidate);
        setSessions(Array.isArray(data) ? data : []);
        setListError('');
        setPin(candidate);
      } catch (err) {
        if (err instanceof AuthError) {
          writePin('');
          setPinError('Wrong PIN');
        } else {
          setPinError(networkMessage(err));
        }
      } finally {
        setPinBusy(false);
        setBooting(false);
      }
    },
    [],
  );

  // A PIN remembered for this tab: re-check it once on open.
  useEffect(() => {
    const saved = readPin();
    if (saved) tryPin(saved);
  }, [tryPin]);

  const refresh = useCallback(async () => {
    if (!pin) return;
    setLoading(true);
    setListError('');
    try {
      const res = await apiFetch('/api/sessions', pin);
      const data = await res.json().catch(() => []);
      setSessions(Array.isArray(data) ? data : []);
    } catch (err) {
      if (err instanceof AuthError) lock('Your PIN is no longer accepted. Enter it again.');
      else setListError(networkMessage(err));
    } finally {
      setLoading(false);
    }
  }, [pin, lock]);

  const onAuthFail = useCallback(() => lock('Your PIN is no longer accepted. Enter it again.'), [lock]);

  const markReplied = useCallback((id) => {
    setSessions((list) =>
      list.map((s) => (s && s.id === id ? { ...s, reply: s.reply || { createdAt: new Date().toISOString() } } : s)),
    );
  }, []);

  const selected = selectedId ? sessions.find((s) => s && s.id === selectedId) : null;

  let body;
  if (!pin) {
    body = booting ? (
      <div className="th-card th-center">
        <p className="th-muted">Checking PIN…</p>
      </div>
    ) : (
      <PinScreen busy={pinBusy} error={pinError} onSubmit={tryPin} />
    );
  } else if (selected) {
    body = (
      <ThBoundary key={selected.id}>
        <SessionDetail
          session={selected}
          pin={pin}
          onClose={() => setSelectedId(null)}
          onAuthFail={onAuthFail}
          onReplied={markReplied}
        />
      </ThBoundary>
    );
  } else if (familyView) {
    body = (
      <ThBoundary key={`fam-${familyView.family}`}>
        <FamilyPanel
          family={familyView.family}
          tab={familyView.tab}
          sessions={sessions.filter((s) => s && String(s.family || 'unknown') === familyView.family)}
          pin={pin}
          onTab={(tab) => setFamilyView((v) => (v ? { ...v, tab } : v))}
          onClose={() => setFamilyView(null)}
          onOpen={setSelectedId}
          onAuthFail={onAuthFail}
        />
      </ThBoundary>
    );
  } else {
    body = (
      <ThBoundary>
        <SessionList
          sessions={sessions}
          loading={loading}
          error={listError}
          onRefresh={refresh}
          onOpen={setSelectedId}
          onFamily={(family, tab) => setFamilyView({ family, tab })}
        />
      </ThBoundary>
    );
  }

  return (
    <div className="th-root">
      <header className="th-header">
        <button type="button" className="th-btn th-btn--ghost" onClick={() => onBack && onBack()}>
          ← Back
        </button>
        <div className="th-header__title">
          <h1>Therapist</h1>
          <span className="th-header__sub">Home practice review</span>
        </div>
        {pin ? (
          <button type="button" className="th-btn th-btn--ghost" onClick={() => lock('')}>
            Lock
          </button>
        ) : (
          <span className="th-header__spacer" />
        )}
      </header>
      <main className="th-main">{body}</main>
    </div>
  );
}

// ---------- PIN ----------

function PinScreen({ busy, error, onSubmit }) {
  const [value, setValue] = useState('');
  const submit = (e) => {
    e.preventDefault();
    if (value && !busy) onSubmit(value);
  };
  return (
    <form className="th-card th-pin" onSubmit={submit}>
      <h2>Enter your PIN</h2>
      <p className="th-muted">Session results are only shown to the family's therapist.</p>
      <label className="th-pin__label" htmlFor="th-pin-input">
        PIN
      </label>
      <input
        id="th-pin-input"
        className="th-pin__input"
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={12}
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby="th-pin-note"
        autoFocus
      />
      {error ? (
        <p className="th-alert th-alert--error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="th-btn th-btn--primary th-btn--wide" disabled={!value || busy}>
        {busy ? 'Checking…' : 'Open sessions'}
      </button>
      <p id="th-pin-note" className="th-pin__note">
        Demo PIN: 1234 (if THERAPIST_PIN is not set)
      </p>
    </form>
  );
}

// ---------- sessions list ----------

function SessionList({ sessions, loading, error, onRefresh, onOpen, onFamily }) {
  const groups = groupByFamily(sessions.filter(Boolean));
  return (
    <section className="th-list">
      <div className="th-toolbar">
        <h2>Sessions</h2>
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
        groups.map((g) => (
          <div key={g.family} className="th-family">
            <h3 className="th-family__title">
              Family <span className="th-mono">{g.family}</span>
              <span className="th-family__count">
                {g.sessions.length} session{g.sessions.length === 1 ? '' : 's'}
              </span>
              {onFamily ? (
                <span className="th-family__actions">
                  <button type="button" className="th-btn th-btn--sm" onClick={() => onFamily(g.family, 'trend')}>
                    📈 Trend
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
        ))
      )}
      <p className="th-explainer">{EXPLAINER}</p>
    </section>
  );
}

function SessionRow({ session, onOpen }) {
  const results = resultsOf(session);
  const avg = averageBest(results);
  return (
    <li>
      <button type="button" className="th-row" onClick={() => onOpen(session.id)}>
        <span className="th-row__main">
          <span className="th-row__date">{fmtDateTime(session.startedAt)}</span>
          <span className="th-row__meta">
            {results.length} word{results.length === 1 ? '' : 's'}
            {durationLabel(session.startedAt, session.endedAt)
              ? ` · ${durationLabel(session.startedAt, session.endedAt)}`
              : ''}
          </span>
        </span>
        <span className="th-row__side">
          <span className={`th-score th-score--${bandOf(avg)}`} title="Average best score">
            {avg == null ? '—' : avg}
            <small>avg</small>
          </span>
          <span className="th-badges">
            {session.hasNote ? <span className="th-badge th-badge--note">Note</span> : null}
            {hasReply(session) ? <span className="th-badge th-badge--reply">Replied</span> : null}
          </span>
        </span>
        <span className="th-row__chev" aria-hidden="true">
          ›
        </span>
      </button>
    </li>
  );
}

// ---------- session detail ----------

function SessionDetail({ session, pin, onClose, onAuthFail, onReplied }) {
  const results = resultsOf(session);
  const avg = averageBest(results);
  const clips = new Set(Array.isArray(session.clips) ? session.clips : []);
  const sid = encodeURIComponent(session.id);
  const transcript = typeof session.transcript === 'string' ? session.transcript.trim() : '';
  const reply = session.reply && typeof session.reply === 'object' ? session.reply : null;

  return (
    <section className="th-detail">
      <div className="th-toolbar">
        <button type="button" className="th-btn" onClick={onClose}>
          ← All sessions
        </button>
      </div>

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
        <div className={`th-score th-score--lg th-score--${bandOf(avg)}`} title="Average best score">
          {avg == null ? '—' : avg}
          <small>avg best</small>
        </div>
      </div>

      <div className="th-card">
        <h3 className="th-card__title">Best score per word</h3>
        <p className="th-explainer">{EXPLAINER}</p>
        {results.length ? <ScoreChart results={results} /> : <p className="th-muted">No words in this session.</p>}
        <ChartLegend />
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
                    <tr key={`${r.wordId}-${i}`}>
                      <td>
                        <span className="th-word">
                          <span aria-hidden="true">{w.emoji}</span> {w.label}
                        </span>
                        {w.en ? <span className="th-word__en">{w.en}</span> : null}
                        {r.override ? <span className="th-tag-override">parent marked correct</span> : null}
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
                  <li key={`${r.wordId}-${i}`} className="th-clip">
                    <div className="th-clip__head">
                      <span className="th-word">
                        <span aria-hidden="true">{w.emoji}</span> {w.label}
                      </span>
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

// ---------- score chart (inline SVG, sized to its container in pixels so text stays readable) ----------

function useWidth(ref, fallback = 560) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setWidth(Math.max(240, w));
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

function truncate(text, maxChars) {
  const chars = Array.from(String(text));
  return chars.length > maxChars ? `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…` : chars.join('');
}

function ScoreChart({ results }) {
  const wrapRef = useRef(null);
  const W = useWidth(wrapRef);
  const labelW = clamp(Math.round(W * 0.3), 92, 170);
  const valueW = 40;
  const padR = 6;
  const plotX = labelW;
  const plotW = Math.max(60, W - labelW - valueW - padR);
  const axisH = 20;
  const barH = 16;
  const baseRow = 34;
  const overrideExtra = 16;
  const x = (score) => plotX + (plotW * clamp(score, 0, 100)) / 100;

  let y = axisH;
  const rows = results.map((r) => {
    const top = y;
    const h = baseRow + (r.override ? overrideExtra : 0);
    y += h;
    return { r, top, w: wordInfo(r) };
  });
  const H = y + 4;
  const maxChars = Math.max(4, Math.floor((labelW - 10) / 8.5));

  const desc = results
    .map((r) => {
      const w = wordInfo(r);
      return `${w.label}: ${isNum(r.best) ? Math.round(r.best) : 'no score'}${r.override ? ', parent marked correct' : ''}`;
    })
    .join('; ');

  return (
    <div ref={wrapRef} className="th-chart">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Best score per word. ${desc}`}>
        <title>{`Best score per word. ${desc}`}</title>
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={t}>
            <line
              x1={x(t)}
              x2={x(t)}
              y1={axisH - 4}
              y2={H - 4}
              className={t === 50 || t === 75 ? 'th-chart__threshold' : 'th-chart__grid'}
            />
            <text x={x(t)} y={12} textAnchor={t === 0 ? 'start' : t === 100 ? 'end' : 'middle'} className="th-chart__tick">
              {t}
            </text>
          </g>
        ))}
        {rows.map(({ r, top, w }, i) => {
          const cy = top + barH / 2 + 6;
          const barTop = top + 6;
          const score = isNum(r.best) ? clamp(r.best, 0, 100) : null;
          const colour = BAND_COLOUR[bandOf(score)];
          return (
            <g key={`${r.wordId}-${i}`}>
              <text x={0} y={cy + 4} className="th-chart__label">
                {w.emoji ? `${w.emoji} ` : ''}
                {truncate(w.label, maxChars)}
              </text>
              <rect x={plotX} y={barTop} width={plotW} height={barH} rx={4} className="th-chart__track" />
              {score != null && score > 0 ? (
                <rect x={plotX} y={barTop} width={Math.max(3, x(score) - plotX)} height={barH} rx={4} fill={colour} />
              ) : null}
              {r.override ? (
                <>
                  <circle cx={x(100) - 8} cy={cy} r={6} className="th-chart__override" />
                  <text x={plotX} y={barTop + barH + 13} className="th-chart__note">
                    ○ parent marked correct
                  </text>
                </>
              ) : null}
              <text x={W - padR} y={cy + 4} textAnchor="end" className="th-chart__value">
                {score == null ? '—' : Math.round(score)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function ChartLegend({ ring = true }) {
  return (
    <ul className="th-legend" aria-label="Chart legend">
      <li>
        <span className="th-legend__sw th-legend__sw--high" /> 75 and above
      </li>
      <li>
        <span className="th-legend__sw th-legend__sw--mid" /> 50–74
      </li>
      <li>
        <span className="th-legend__sw th-legend__sw--low" /> below 50
      </li>
      {ring ? (
        <li>
          <span className="th-legend__ring" /> parent marked correct (not counted in best)
        </li>
      ) : null}
    </ul>
  );
}

// ---------- audio behind the PIN header: fetch -> blob URL -> <audio controls> ----------

function AuthAudio({ src, pin, label, onAuthFail }) {
  const [state, setState] = useState({ status: 'loading', url: '', error: '' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setState({ status: 'loading', url: '', error: '' });
    (async () => {
      try {
        const res = await apiFetch(src, pin, ctrl ? { signal: ctrl.signal } : {});
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'audio/wav' }));
        setState({ status: 'ready', url: objectUrl, error: '' });
      } catch (err) {
        if (cancelled || (err && err.name === 'AbortError')) return;
        if (err instanceof AuthError) {
          if (onAuthFail) onAuthFail();
          return;
        }
        setState({
          status: 'error',
          url: '',
          error: err && err.code === 404 ? 'Audio not found on the server.' : networkMessage(err),
        });
      }
    })();
    return () => {
      cancelled = true;
      if (ctrl) ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // onAuthFail is stable (useCallback in the root); leaving it out avoids refetching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, pin, attempt]);

  if (state.status === 'loading') return <p className="th-muted th-audio-status">Loading audio…</p>;
  if (state.status === 'error') {
    return (
      <p className="th-alert th-alert--error th-audio-status" role="alert">
        {state.error}{' '}
        <button type="button" className="th-link" onClick={() => setAttempt((n) => n + 1)}>
          Retry
        </button>
      </p>
    );
  }
  return <audio className="th-audio" controls preload="metadata" src={state.url} aria-label={label} />;
}

// ---------- record a voice reply ----------

function micMessage(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Microphone access was blocked. Allow the microphone for this site and try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (name === 'NotReadableError') return 'The microphone is being used by another app. Close it and try again.';
  return `Could not record: ${(err && err.message) || 'unknown error'}.`;
}

function ReplyRecorder({ sessionId, pin, onAuthFail, onSent }) {
  // idle | opening | recording | preview | sending | sent
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [seconds, setSeconds] = useState(0);
  const micRef = useRef(null);
  const wavRef = useRef(null);
  const lengthRef = useRef(0);
  const meterRef = useRef(null);
  const mountedRef = useRef(true);
  const urlRef = useRef('');

  const closeMic = () => {
    const mic = micRef.current;
    micRef.current = null;
    if (mic) {
      try {
        mic.close();
      } catch {
        /* already closed */
      }
    }
  };

  const clearPreview = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = '';
    wavRef.current = null;
    setPreviewUrl('');
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const mic = micRef.current;
      if (mic) {
        try {
          mic.stop();
        } catch {
          /* ignore */
        }
      }
      closeMic();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  // Elapsed-time counter while recording.
  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const started = Date.now();
    setSeconds(0);
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(id);
  }, [phase]);

  const onLevel = (level) => {
    const el = meterRef.current;
    if (!el || !isNum(level)) return;
    // Accept either dBFS (negative) or a 0..1 linear level.
    const frac = level <= 0 ? clamp((level + 60) / 60, 0, 1) : clamp(level, 0, 1);
    el.style.transform = `scaleX(${frac.toFixed(3)})`;
  };

  const start = async () => {
    setError('');
    clearPreview();
    setPhase('opening');
    try {
      const mic = await Mic.open();
      if (!mountedRef.current) {
        mic.close();
        return;
      }
      micRef.current = mic;
      setPhase('recording');
      const pcm = await mic.recordFree({ maxMs: REPLY_MAX_MS, onLevel });
      closeMic();
      if (!mountedRef.current) return;
      if (!pcm || !pcm.length) {
        setError('Nothing was recorded. Check the microphone and try again.');
        setPhase('idle');
        return;
      }
      const wav = encodeWav(pcm);
      wavRef.current = wav;
      lengthRef.current = pcm.length / 16000;
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      urlRef.current = url;
      setPreviewUrl(url);
      setPhase('preview');
    } catch (err) {
      closeMic();
      if (!mountedRef.current) return;
      setError(micMessage(err));
      setPhase('idle');
    }
  };

  const stop = () => {
    const mic = micRef.current;
    if (mic) {
      try {
        mic.stop();
      } catch {
        closeMic();
      }
    }
  };

  const send = async () => {
    if (!wavRef.current) return;
    setError('');
    setPhase('sending');
    try {
      await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/reply`, pin, {
        method: 'POST',
        body: JSON.stringify({ wav: toBase64(wavRef.current) }),
      });
      if (!mountedRef.current) return;
      setPhase('sent');
      if (onSent) onSent();
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof AuthError) {
        if (onAuthFail) onAuthFail();
        return;
      }
      setError(`Reply not sent. ${networkMessage(err)}`);
      setPhase('preview');
    }
  };

  const discard = () => {
    clearPreview();
    setPhase('idle');
  };

  return (
    <div className="th-reply">
      {error ? (
        <p className="th-alert th-alert--error" role="alert">
          {error}
        </p>
      ) : null}

      {phase === 'idle' ? (
        <>
          <p className="th-muted">
            Speak to the parent in your own voice (up to 1 minute). They see a banner at home and hear it with one tap.
          </p>
          <button type="button" className="th-btn th-btn--primary" onClick={start}>
            🎙 Record voice reply
          </button>
        </>
      ) : null}

      {phase === 'opening' ? <p className="th-muted">Starting the microphone…</p> : null}

      {phase === 'recording' ? (
        <div className="th-rec" aria-live="polite">
          <div className="th-rec__status">
            <span className="th-rec__dot" aria-hidden="true" /> Recording… {seconds}s / 60s
          </div>
          <div className="th-meter" aria-hidden="true">
            <div ref={meterRef} className="th-meter__fill" />
          </div>
          <button type="button" className="th-btn th-btn--stop" onClick={stop}>
            ■ Stop
          </button>
        </div>
      ) : null}

      {phase === 'preview' || phase === 'sending' ? (
        <div className="th-preview">
          <div className="th-muted">Listen before sending ({Math.round(lengthRef.current)}s):</div>
          {previewUrl ? <audio className="th-audio" controls src={previewUrl} aria-label="Your reply preview" /> : null}
          <div className="th-actions">
            <button type="button" className="th-btn th-btn--primary" onClick={send} disabled={phase === 'sending'}>
              {phase === 'sending' ? 'Sending…' : 'Send to family'}
            </button>
            <button type="button" className="th-btn" onClick={start} disabled={phase === 'sending'}>
              Record again
            </button>
            <button type="button" className="th-btn th-btn--ghost" onClick={discard} disabled={phase === 'sending'}>
              Discard
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'sent' ? (
        <div className="th-alert th-alert--ok" role="status">
          <strong>Reply sent.</strong> The family will see it on their home screen.
          {previewUrl ? <audio className="th-audio" controls src={previewUrl} aria-label="Sent reply" /> : null}
          <div className="th-actions">
            <button type="button" className="th-btn" onClick={discard}>
              Record another reply
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------- per family: trend and word list ----------

function FamilyPanel({ family, tab, sessions, pin, onTab, onClose, onOpen, onAuthFail }) {
  const canPick = FAMILY_RE.test(family);
  const current = tab === 'words' && canPick ? 'words' : 'trend';
  return (
    <section className="th-familyview">
      <div className="th-toolbar">
        <button type="button" className="th-btn" onClick={onClose}>
          ← All families
        </button>
      </div>
      <div className="th-card th-summary">
        <div>
          <div className="th-summary__fam">Family</div>
          <h2 className="th-summary__date th-mono">{family}</h2>
          <div className="th-muted">
            {sessions.length} session{sessions.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>
      <div className="th-tabs" role="tablist" aria-label="Family views">
        <button
          type="button"
          role="tab"
          aria-selected={current === 'trend'}
          className={`th-tab${current === 'trend' ? ' is-on' : ''}`}
          onClick={() => onTab('trend')}
        >
          Trend
        </button>
        {canPick ? (
          <button
            type="button"
            role="tab"
            aria-selected={current === 'words'}
            className={`th-tab${current === 'words' ? ' is-on' : ''}`}
            onClick={() => onTab('words')}
          >
            Word list
          </button>
        ) : null}
      </div>
      {current === 'trend' ? (
        <TrendView sessions={sessions} pin={pin} onOpen={onOpen} onAuthFail={onAuthFail} />
      ) : (
        <WordPicker key={family} family={family} pin={pin} onAuthFail={onAuthFail} />
      )}
    </section>
  );
}

function fmtDay(t) {
  if (!t) return '—';
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function TrendView({ sessions, pin, onOpen, onAuthFail }) {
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

const CATEGORY_ORDER = ['sounds', 'words', 'sentences'];
const CATEGORY_LABEL = { sounds: 'Sounds', words: 'Words', sentences: 'Sentences' };

function wordGroups() {
  const groups = new Map();
  for (const w of WORDS) {
    if (!w || typeof w.id !== 'string') continue;
    const cat = typeof w.category === 'string' && w.category ? w.category : 'words';
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(w);
  }
  const rank = (c) => (CATEGORY_ORDER.includes(c) ? CATEGORY_ORDER.indexOf(c) : CATEGORY_ORDER.length);
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([cat, words]) => ({
      cat,
      label: CATEGORY_LABEL[cat] || cat.charAt(0).toUpperCase() + cat.slice(1),
      words: [...words].sort((a, b) => (Number(a.level) || 0) - (Number(b.level) || 0)),
    }));
}

function WordPicker({ family, pin, onAuthFail }) {
  const [status, setStatus] = useState('loading'); // loading | ready | failed
  const [selected, setSelected] = useState(() => new Set());
  const [savedList, setSavedList] = useState([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text }
  const [attempt, setAttempt] = useState(0);
  const groups = wordGroups();
  const known = new Set(WORDS.map((w) => w && w.id));

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    getWordList(family).then((ids) => {
      if (!alive) return;
      if (!Array.isArray(ids)) {
        setStatus('failed');
        return;
      }
      setSavedList(ids);
      setSelected(new Set(ids));
      setStatus('ready');
    });
    return () => {
      alive = false;
    };
  }, [family, attempt]);

  const dirty = selected.size !== savedList.length || savedList.some((id) => !selected.has(id));
  const unknown = [...selected].filter((id) => !known.has(id));
  const full = selected.size >= MAX_WORD_LIST;

  const toggle = (id) => {
    setMessage(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_WORD_LIST) next.add(id);
      return next;
    });
  };

  const setGroup = (words, on) => {
    setMessage(null);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const w of words) {
        if (!on) next.delete(w.id);
        else if (next.size < MAX_WORD_LIST) next.add(w.id);
      }
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    // Keep the saved order, then add new picks in the app's word order.
    const order = [...WORDS.map((w) => w && w.id), ...unknown];
    const ids = [
      ...savedList.filter((id) => selected.has(id)),
      ...order.filter((id) => selected.has(id) && !savedList.includes(id)),
    ];
    try {
      const res = await apiFetch(`/api/families/${encodeURIComponent(family)}/words`, pin, {
        method: 'PUT',
        body: JSON.stringify({ words: [...new Set(ids)] }),
      });
      const data = await res.json().catch(() => null);
      const words = Array.isArray(data && data.words) ? data.words : ids;
      setSavedList(words);
      setSelected(new Set(words));
      setMessage({
        kind: 'ok',
        text: `Saved. The family now sees ${words.length} suggested word${words.length === 1 ? '' : 's'}.`,
      });
    } catch (err) {
      if (err instanceof AuthError) {
        if (onAuthFail) onAuthFail();
        return;
      }
      setMessage({ kind: 'error', text: `Not saved. ${networkMessage(err)}` });
    } finally {
      setSaving(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="th-card">
        <p className="th-muted">Loading the word list…</p>
      </div>
    );
  }
  if (status === 'failed') {
    return (
      <div className="th-card">
        <p className="th-alert th-alert--error" role="alert">
          Could not load this family's word list.{' '}
          <button type="button" className="th-link" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="th-card th-picker">
      <h3 className="th-card__title">Suggested words for this family</h3>
      <p className="th-muted">
        Ticked words are marked as suggested in the parent's word list and come first on their progress screen. The
        parent still records each word in their own voice.
      </p>
      {groups.map((g) => {
        const allOn = g.words.length > 0 && g.words.every((w) => selected.has(w.id));
        return (
          <fieldset key={g.cat} className="th-picker__group">
            <legend>
              {g.label}
              <button type="button" className="th-link th-picker__all" onClick={() => setGroup(g.words, !allOn)}>
                {allOn ? 'Clear these' : 'Tick all'}
              </button>
            </legend>
            <div className="th-picker__grid">
              {g.words.map((w) => {
                const on = selected.has(w.id);
                return (
                  <label key={w.id} className={`th-pick${on ? ' is-on' : ''}`}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(w.id)} />
                    <span className="th-pick__emoji" aria-hidden="true">
                      {w.emoji || '🔤'}
                    </span>
                    <span className="th-pick__text">
                      <span lang="ta">{w.ta || w.label || w.id}</span>
                      {w.en ? <small>{w.en}</small> : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {unknown.length ? (
        <p className="th-muted">
          Also kept: {unknown.length} word{unknown.length === 1 ? '' : 's'} not in this app's list ({unknown.join(', ')}).
        </p>
      ) : null}
      {message ? (
        <p
          className={`th-alert th-alert--${message.kind === 'ok' ? 'ok' : 'error'}`}
          role={message.kind === 'ok' ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      ) : null}
      <div className="th-picker__bar">
        <span className="th-muted th-picker__count">
          {selected.size} of {MAX_WORD_LIST} max{dirty ? ' · not saved yet' : ''}
        </span>
        <div className="th-actions">
          <button
            type="button"
            className="th-btn th-btn--ghost"
            onClick={() => {
              setSelected(new Set(savedList));
              setMessage(null);
            }}
            disabled={!dirty || saving}
          >
            Undo changes
          </button>
          <button type="button" className="th-btn th-btn--primary" onClick={save} disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save word list'}
          </button>
        </div>
      </div>
    </div>
  );
}
