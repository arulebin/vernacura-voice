// Pure helpers for the parent progress screen and the therapist trend view. No browser
// APIs and no imports, so test/progress.test.js runs them in Node.
//
// Dates are bucketed by the device's local calendar day (a session at 23:30 counts for
// that evening, not for the UTC date). Weeks start on Monday, like weeklyGoal() in db.js.

export const DAY_MS = 24 * 3600 * 1000;
export const WEEKLY_GOAL = 5;

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const pad2 = (n) => String(n).padStart(2, '0');

/** Milliseconds for a timestamp given as ms, a Date or an ISO string; null when unreadable. */
export function toMs(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (isNum(v)) return v;
  if (typeof v === 'string' && v) {
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

/** 'YYYY-MM-DD' of the local calendar day that contains ts. */
export function localDayKey(ts) {
  const d = new Date(toMs(ts) ?? 0);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local midnight at the start of the day containing ts (ms). */
export function startOfLocalDay(ts) {
  const d = new Date(toMs(ts) ?? 0);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local midnight of the Monday of the week containing ts (ms). */
export function startOfLocalWeek(ts) {
  const d = new Date(startOfLocalDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Adds whole calendar days in local time (DST-safe, unlike adding 24 h). */
export function addLocalDays(ts, n) {
  const d = new Date(startOfLocalDay(ts));
  d.setDate(d.getDate() + n);
  return d.getTime();
}

const scored = (a) => a && isNum(a.score) && isNum(toMs(a.ts));

/** Set of local day keys with at least one scored attempt at or after `since` (ms, optional). */
export function practiceDaySet(attempts, since = null) {
  const from = toMs(since);
  const days = new Set();
  for (const a of attempts || []) {
    if (!scored(a)) continue;
    const t = toMs(a.ts);
    if (from != null && t < from) continue;
    days.add(localDayKey(t));
  }
  return days;
}

/**
 * The last `weeks` Monday-to-Sunday weeks ending with the week of `now`, oldest first:
 * [{ start, days: [{ key, ts, day, month, practised, today, future }], count, goalMet }].
 * `practised` is a Set (or array) of local day keys.
 */
export function calendarWeeks({ now = Date.now(), weeks = 5, practised = [], goal = WEEKLY_GOAL } = {}) {
  const set = practised instanceof Set ? practised : new Set(practised);
  const todayKey = localDayKey(now);
  const todayStart = startOfLocalDay(now);
  const first = addLocalDays(startOfLocalWeek(now), -7 * (weeks - 1));
  const out = [];
  for (let w = 0; w < weeks; w++) {
    const start = addLocalDays(first, 7 * w);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const ts = addLocalDays(start, i);
      const d = new Date(ts);
      const key = localDayKey(ts);
      days.push({
        key,
        ts,
        day: d.getDate(),
        month: d.getMonth(),
        practised: set.has(key),
        today: key === todayKey,
        future: ts > todayStart,
      });
    }
    const count = days.filter((d) => d.practised).length;
    out.push({ start, days, count, goalMet: count >= goal });
  }
  return out;
}

/**
 * Per-word progress from device attempts ({ sessionId, wordId, score, override, uncertain?, ts }).
 * Best per session ignores parent overrides (they are a forced 100, not the child's score).
 * Returns [{ wordId, points: [{ sessionId, ts, best }], latestBest, sessions, attempts,
 * uncertain, lastTs }], most recently practised first. `points` is oldest first and only
 * holds sessions with a real score; `sessions` counts every session the word was in.
 */
export function wordProgress(attempts) {
  const byWord = new Map();
  for (const a of attempts || []) {
    if (!a || typeof a.wordId !== 'string' || !a.wordId) continue;
    const t = toMs(a.ts);
    let w = byWord.get(a.wordId);
    if (!w) {
      w = { wordId: a.wordId, bySession: new Map(), attempts: 0, uncertain: 0, lastTs: 0 };
      byWord.set(a.wordId, w);
    }
    const sid = a.sessionId ?? `t${t}`;
    let s = w.bySession.get(sid);
    if (!s) {
      s = { sessionId: sid, ts: t ?? 0, best: null };
      w.bySession.set(sid, s);
    }
    if (t != null && (s.ts === 0 || t < s.ts)) s.ts = t;
    if (t != null && t > w.lastTs) w.lastTs = t;
    if (isNum(a.score)) w.attempts++;
    if (a.uncertain) w.uncertain++;
    if (!a.override && isNum(a.score) && (s.best == null || a.score > s.best)) s.best = a.score;
  }
  const out = [];
  for (const w of byWord.values()) {
    const all = [...w.bySession.values()].sort((a, b) => a.ts - b.ts);
    const points = all.filter((s) => s.best != null);
    out.push({
      wordId: w.wordId,
      points,
      latestBest: points.length ? points[points.length - 1].best : null,
      sessions: all.length,
      attempts: w.attempts,
      uncertain: w.uncertain,
      lastTs: w.lastTs,
    });
  }
  return out.sort((a, b) => b.lastTs - a.lastTs);
}

/**
 * Therapist-suggested words first (in the therapist's order), then the rest as given.
 * Suggested words with no progress yet get an empty entry so the parent sees them.
 * Every item gains `suggested: boolean`.
 */
export function orderWithSuggested(progress, suggestedIds) {
  const list = Array.isArray(progress) ? progress : [];
  const ids = Array.isArray(suggestedIds) ? [...new Set(suggestedIds.filter((x) => typeof x === 'string'))] : [];
  const byId = new Map(list.map((p) => [p.wordId, p]));
  const empty = (wordId) => ({ wordId, points: [], latestBest: null, sessions: 0, attempts: 0, uncertain: 0, lastTs: 0 });
  const first = ids.map((id) => ({ ...(byId.get(id) || empty(id)), suggested: true }));
  const chosen = new Set(ids);
  const rest = list.filter((p) => !chosen.has(p.wordId)).map((p) => ({ ...p, suggested: false }));
  return [...first, ...rest];
}

/**
 * SVG geometry for a small line chart. values: numbers (null = gap). x is evenly spaced by
 * index; y maps [min, max] onto [height - pad, pad]. Returns { d, points: [{ x, y, v, i }] };
 * d is '' when there is no value. A single value yields a single 'M' (draw it as a dot).
 */
export function sparklinePath(values, { width = 120, height = 36, pad = 4, min = 0, max = 100 } = {}) {
  const vals = Array.isArray(values) ? values : [];
  const n = vals.length;
  const span = max - min || 1;
  const innerW = Math.max(0, width - 2 * pad);
  const innerH = Math.max(0, height - 2 * pad);
  const xOf = (i) => (n <= 1 ? width / 2 : pad + (innerW * i) / (n - 1));
  const yOf = (v) => pad + innerH * (1 - (Math.min(max, Math.max(min, v)) - min) / span);
  const r = (x) => Math.round(x * 10) / 10;
  const points = [];
  const parts = [];
  let penDown = false;
  vals.forEach((v, i) => {
    if (!isNum(v)) {
      penDown = false;
      return;
    }
    const x = r(xOf(i));
    const y = r(yOf(v));
    points.push({ x, y, v, i });
    parts.push(`${penDown ? 'L' : 'M'}${x} ${y}`);
    penDown = true;
  });
  return { d: parts.join(' '), points };
}

// ---------- therapist: trends over the server's session list ----------

const sessionTime = (s) => toMs(s?.startedAt) ?? toMs(s?.createdAt) ?? 0;

function resultBest(r) {
  if (isNum(r.best)) return r.best;
  return null; // override-only or unscored: no point on the line
}

/**
 * One family's sessions (any order) → { sessions: [{ id, t }] oldest first, words: [{ wordId,
 * label, emoji, points: [{ i, sessionId, t, best }], latest, first, count }] }. `i` is the
 * session's index on the shared x axis; words are sorted by most recently practised.
 */
export function familyTrend(sessions) {
  const list = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({ s, t: sessionTime(s) }))
    .sort((a, b) => a.t - b.t);
  const words = new Map();
  list.forEach(({ s, t }, i) => {
    const results = Array.isArray(s.results) ? s.results : [];
    for (const r of results) {
      if (!r || typeof r.wordId !== 'string' || !r.wordId) continue;
      let w = words.get(r.wordId);
      if (!w) {
        w = { wordId: r.wordId, label: '', emoji: '', points: [], count: 0, lastI: -1 };
        words.set(r.wordId, w);
      }
      if (w.lastI === i) continue; // same word twice in one session: keep the first
      w.lastI = i;
      w.count++;
      if (typeof r.label === 'string' && r.label) w.label = r.label;
      if (typeof r.emoji === 'string' && r.emoji) w.emoji = r.emoji;
      const best = resultBest(r);
      if (best != null) w.points.push({ i, sessionId: s.id, t, best });
    }
  });
  const out = [...words.values()].map(({ lastI, ...w }) => ({
    ...w,
    lastI,
    first: w.points.length ? w.points[0].best : null,
    latest: w.points.length ? w.points[w.points.length - 1].best : null,
  }));
  out.sort((a, b) => b.lastI - a.lastI || a.wordId.localeCompare(b.wordId));
  return {
    sessions: list.map(({ s, t }) => ({ id: s.id, t })),
    words: out.map(({ lastI, ...w }) => w),
  };
}

/** Sessions per local week for the last `weeks` weeks ending with the week of `now`, oldest first. */
export function sessionsPerWeek(sessions, { now = Date.now(), weeks = 8 } = {}) {
  const first = addLocalDays(startOfLocalWeek(now), -7 * (weeks - 1));
  const out = Array.from({ length: weeks }, (_, w) => ({ start: addLocalDays(first, 7 * w), count: 0 }));
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const t = sessionTime(s);
    if (!t || t < first) continue;
    const start = startOfLocalWeek(t);
    const slot = out.find((w) => w.start === start);
    if (slot) slot.count++;
  }
  return out;
}

/** The newest session that carries a voice note or a transcript, or null. */
export function latestNote(sessions) {
  let best = null;
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s) continue;
    const hasText = typeof s.transcript === 'string' && s.transcript.trim() !== '';
    if (!s.hasNote && !hasText) continue;
    if (!best || sessionTime(s) > sessionTime(best)) best = s;
  }
  return best;
}
